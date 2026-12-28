// Spoken answers, written down on this device while you talk (Mac, iPad and iPhone).
//
// The page (anki-socratic/claude-app/js/speech.js) posts to
// window.webkit.messageHandlers.osrSpeech, and each message is answered:
//   {op:"status",  lang}             -> {state: "ready" | "get" | "none"}
//   {op:"prepare", lang}             -> {} once the language's model is here and loaded
//   {op:"start", id, lang, pause}    -> {} once the microphone is on
//   {op:"stop", id}, {op:"cancel", id}
// Failures are {error, code?}; code "mic" means the microphone isn't allowed. While it
// listens, the app calls window.OSRSpeech(id, kind, text): "partial" replaces the words
// still being worked out, "final" adds finished ones, "state" "idle" ends the turn.
//
// It uses Apple's SpeechAnalyzer (version 26 or later). Older systems, and builds made
// with an older Xcode, answer "none", and the page uses another way to listen.
// The iPad app compiles this same file (ios-app/project.yml).

import AVFoundation
#if os(macOS)
import CoreAudio
#endif
import WebKit
#if compiler(>=6.2)
import Speech
#endif

final class SpeechBridge: NSObject, WKScriptMessageHandlerWithReply {
    private let allowed: (WKScriptMessage) -> Bool
    @MainActor private var listener: AnyObject?

    /// `allowed` says whether a message comes from the app's own page.
    init(allowed: @escaping (WKScriptMessage) -> Bool) { self.allowed = allowed }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, allowed(message),
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return replyHandler(nil, "Not allowed")
        }
        let view = message.webView
        Task { @MainActor in replyHandler(await self.answer(op, body, view), nil) }
    }

    @MainActor private func answer(_ op: String, _ body: [String: Any], _ view: WKWebView?) async -> [String: Any] {
        #if compiler(>=6.2)
        if #available(macOS 26.0, iOS 26.0, *) {
            let lang = body["lang"] as? String ?? "en-GB"
            let id = (body["id"] as? NSNumber)?.intValue ?? 0
            switch op {
            case "status":
                return ["state": await SpeechModel.state(lang)]
            case "prepare":
                do { try await SpeechModel.prepare(lang); return [:] } catch { return ["error": error.localizedDescription] }
            case "start":
                (listener as? MicListener)?.cancel()
                guard await AVCaptureDevice.requestAccess(for: .audio) else {
                    return ["error": "The microphone isn't allowed.", "code": "mic"]
                }
                let pause = min(6, max(1, (body["pause"] as? NSNumber)?.doubleValue ?? 1.8))
                let mic = MicListener(id: id) { [weak view] kind, text in
                    guard let data = try? JSONSerialization.data(withJSONObject: [id, kind, text] as [Any]) else { return }
                    view?.evaluateJavaScript("window.OSRSpeech&&window.OSRSpeech(...\(String(decoding: data, as: UTF8.self)))") { _, _ in }
                }
                listener = mic
                do { try await mic.start(lang: lang, pause: pause); return [:] } catch {
                    mic.cancel()
                    return ["error": error.localizedDescription]
                }
            case "stop":
                if let mic = listener as? MicListener, mic.id == id { mic.stop() }
                return [:]
            case "cancel":
                if let mic = listener as? MicListener, mic.id == id { mic.cancel(); listener = nil }
                return [:]
            default:
                return ["error": "Unknown request"]
            }
        }
        #endif
        return op == "status" ? ["state": "none"] : ["error": "This needs version 26 of the system."]
    }
}

#if compiler(>=6.2)

struct SpeechProblem: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

/// Apple's newer model where the device has it, else the one behind the keyboard's dictation.
@available(macOS 26.0, iOS 26.0, *)
enum SpeechModel {
    case speech(SpeechTranscriber)
    case dictation(DictationTranscriber)

    var module: any SpeechModule {
        switch self { case .speech(let m): return m; case .dictation(let m): return m }
    }

    /// Same settings every time, so each turn reuses the model already in memory.
    static func make(_ lang: String) async -> SpeechModel? {
        let wanted = Locale(identifier: lang)
        if SpeechTranscriber.isAvailable, let l = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) {
            return .speech(SpeechTranscriber(locale: l, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: []))
        }
        if let l = await DictationTranscriber.supportedLocale(equivalentTo: wanted) {
            return .dictation(DictationTranscriber(locale: l, contentHints: [], transcriptionOptions: [.punctuation],
                                                   reportingOptions: [.volatileResults, .frequentFinalization], attributeOptions: []))
        }
        return nil
    }

    static func state(_ lang: String) async -> String {
        guard let model = await make(lang) else { return "none" }
        switch await AssetInventory.status(forModules: [model.module]) {
        case .installed: return "ready"
        case .supported, .downloading: return "get"
        default: return "none"
        }
    }

    static let options = SpeechAnalyzer.Options(priority: .userInitiated, modelRetention: .lingering)

    static func prepare(_ lang: String) async throws {
        guard let model = await make(lang) else { throw SpeechProblem("This language isn't supported on this device.") }
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [model.module]) {
            try await request.downloadAndInstall()
        }
        let analyzer = SpeechAnalyzer(modules: [model.module], options: options)
        try await analyzer.prepareToAnalyze(in: await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [model.module]))
        await analyzer.cancelAndFinishNow()
    }

    /// Each piece of text and whether it is finished, until the turn is over.
    func read(_ on: (String, Bool) async -> Void) async throws {
        switch self {
        case .speech(let m): for try await r in m.results { await on(String(r.text.characters), r.isFinal) }
        case .dictation(let m): for try await r in m.results { await on(String(r.text.characters), r.isFinal) }
        }
    }
}

/// Where the talking is: louder than the room, whose level is the quietest moment of the
/// last three seconds. The same rule as the page's own engine (speech.js).
struct VoiceMeter {
    private var floor = [Float](repeating: 0.001, count: 150)
    private var next = 0
    private var loud = 0
    private(set) var frames = 0
    private var last = -1000
    private(set) var spoke = false
    /// Seconds since the last voice, or since the start.
    var quiet: Double { Double(frames - (spoke ? last : 0)) * 0.02 }

    /// One 20 ms level.
    mutating func add(_ level: Float) {
        frames += 1
        floor[next] = level; next = (next + 1) % floor.count
        let room = floor.min() ?? 0, talking = spoke && frames - last < 15
        loud = level > max(0.004, room * (talking ? 2.2 : 3.5)) ? loud + 1 : 0
        if loud >= (talking ? 1 : 3) { spoke = true; last = frames }
    }
}

/// One spoken answer: takes sound, sends words, and ends itself after a silence.
@available(macOS 26.0, iOS 26.0, *)
final class SpeechTurn: @unchecked Sendable {
    typealias Send = @MainActor (String, String) -> Void
    private let send: Send
    private let pause: Double
    private let analyzer: SpeechAnalyzer
    private let model: SpeechModel
    private let format: AVAudioFormat
    private let sound: AsyncStream<AnalyzerInput>.Continuation
    private let input: AsyncStream<AnalyzerInput>
    private var converter: AVAudioConverter?
    private var meter = VoiceMeter()
    private var spare: [Float] = []
    private var results: Task<Void, Never>?
    private var started: Task<Void, Error>?
    // the last words, and when they last changed, in 20 ms steps of sound
    private var words = "", fresh = -1
    // what the meter's filter remembers
    private var low: (Float, Float, Float, Float) = (0, 0, 0, 0)
    private let lock = NSLock()
    private var closed = false
    /// Called once, when the silence has lasted long enough.
    var onQuiet: (@Sendable () -> Void)?

    init(lang: String, pause: Double, send: @escaping Send) async throws {
        guard let model = await SpeechModel.make(lang) else { throw SpeechProblem("This language isn't supported on this device.") }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [model.module]) else {
            throw SpeechProblem("The speech model isn't on this device yet.")
        }
        self.model = model; self.format = format; self.pause = pause; self.send = send
        analyzer = SpeechAnalyzer(modules: [model.module], options: SpeechModel.options)
        (input, sound) = AsyncStream.makeStream(of: AnalyzerInput.self)
    }

    func begin() async throws {
        guard let start = opening() else { return }  // stopped before it began
        try await start.value
    }

    private func opening() -> Task<Void, Error>? {
        lock.lock(); defer { lock.unlock() }
        guard !closed else { return nil }
        let send = self.send, model = self.model
        results = Task { [weak self] in
            var open = ""
            do {
                try await model.read { text, done in
                    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    open = done ? "" : words
                    if done && words.isEmpty { return }
                    self?.wrote(words)
                    await send(done ? "final" : "partial", words)
                }
            } catch {}
            // words that never became final are still the student's
            if !open.isEmpty { await send("final", open) }
        }
        let analyzer = self.analyzer, input = self.input
        started = Task { try await analyzer.start(inputSequence: input) }
        return started
    }

    private func wrote(_ text: String) {
        let now = text.lowercased().split { !$0.isLetter && !$0.isNumber }.joined(separator: " ")
        lock.lock(); defer { lock.unlock() }
        if !now.isEmpty, now != words { words = now; fresh = meter.frames }
    }

    /// Sound from the microphone, on its own thread.
    func hear(_ buffer: AVAudioPCMBuffer) {
        lock.lock(); defer { lock.unlock() }
        guard !closed, buffer.frameLength > 0 else { return }
        if converter == nil || converter!.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
            converter?.primeMethod = .none
        }
        let room = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 64
        guard let converter, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return }
        var given = false
        var problem: NSError?
        converter.convert(to: out, error: &problem) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true; status.pointee = .haveData; return buffer
        }
        guard problem == nil, out.frameLength > 0 else { return }
        sound.yield(AnalyzerInput(buffer: out))
        measure(out)
        // Or no new words for a while, though the room isn't quiet.
        let still = fresh >= 0 && Double(meter.frames - fresh) * 0.02 >= pause + 1.2
        if still || (meter.spoke ? meter.quiet >= pause : meter.quiet >= 10) { let quiet = onQuiet; onQuiet = nil; quiet?() }
    }

    private func measure(_ b: AVAudioPCMBuffer) {
        let n = Int(b.frameLength), step = b.stride
        if let p = b.floatChannelData?[0] { for i in 0..<n { spare.append(p[i * step]) } }
        else if let p = b.int16ChannelData?[0] { for i in 0..<n { spare.append(Float(p[i * step]) / 32768) } }
        // Without the lowest sounds: a fan or traffic rises and falls enough to pass for talking.
        let w = 2 * Float.pi * 180 / Float(format.sampleRate), c = cos(w), a = sin(w) / Float(2).squareRoot(), d = 1 + a
        for i in spare.indices.suffix(n) {
            let v = spare[i], y = (1 + c) / 2 / d * (v + low.1) - (1 + c) / d * low.0 + 2 * c / d * low.2 - (1 - a) / d * low.3
            low = (v, low.0, y, low.2); spare[i] = y
        }
        let frame = Int(format.sampleRate / 50)
        var at = 0
        while spare.count - at >= frame {
            var s: Float = 0
            for i in at..<(at + frame) { s += spare[i] * spare[i] }
            meter.add((s / Float(frame)).squareRoot()); at += frame
        }
        spare.removeFirst(at)
    }

    private func close() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if closed { return false }
        closed = true; onQuiet = nil; sound.finish()
        return true
    }

    /// Writes down what is left, then says the turn is over. Never waits long for either.
    func finish() async {
        guard close() else { return }
        if let started {
            let analyzer = self.analyzer, results = self.results
            let late = Task {
                try await Task.sleep(nanoseconds: 2_000_000_000)
                await analyzer.cancelAndFinishNow()
                results?.cancel()
            }
            do {
                try await started.value
                try await analyzer.finalizeAndFinishThroughEndOfInput()
            } catch { await analyzer.cancelAndFinishNow() }
            await results?.value
            late.cancel()
        }
        await send("state", "idle")
    }

    func cancel() {
        guard close() else { return }
        results?.cancel()
        Task { await analyzer.cancelAndFinishNow() }
    }
}

#if os(macOS)
/// A Mac's microphone. A capture session rather than AVAudioEngine, which ties the microphone
/// to the speakers and loses its sound when headphones change between the two.
///
/// AirPods play badly while their microphone is on and take a second or two to change over,
/// every time the tutor stops talking, so the Mac's own microphone is used instead of a
/// Bluetooth one. If it gives nothing (the lid is closed), the chosen one is used after all.
@available(macOS 26.0, *)
final class MacMic: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    private let queue = DispatchQueue(label: "osr.mic")  // everything below happens on it
    private let session = AVCaptureSession()
    private let heard: (AVAudioPCMBuffer) -> Void
    private let failed: () -> Void
    private var left: [AVCaptureDevice] = []
    private var tries = 0, empty = 0.0, alive = false, over = false
    private var watch: [NSObjectProtocol] = []

    init(heard: @escaping (AVAudioPCMBuffer) -> Void, failed: @escaping () -> Void) { self.heard = heard; self.failed = failed }

    /// The microphones to try, best first.
    static func choices() -> [AVCaptureDevice] {
        let all = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified).devices
        func kind(_ d: AVCaptureDevice) -> UInt32 { UInt32(bitPattern: d.transportType) }
        let own = all.first { kind($0) == kAudioDeviceTransportTypeBuiltIn }
        guard let set = AVCaptureDevice.default(for: .audio) else { return own.map { [$0] } ?? all }
        let wireless = [kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE].contains(kind(set))
        guard let own, own.uniqueID != set.uniqueID else { return [set] }
        return wireless ? [own, set] : [set, own]
    }

    func start() async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            queue.async {
                self.left = Self.choices()
                for name in [AVCaptureSession.runtimeErrorNotification, AVCaptureDevice.wasDisconnectedNotification] {
                    self.watch.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in
                        guard let self else { return }
                        self.queue.async {
                            let ours = (self.session.inputs.first as? AVCaptureDeviceInput)?.device
                            if note.object as? AVCaptureSession === self.session || (note.object as? AVCaptureDevice)?.uniqueID == ours?.uniqueID { self.next() }
                        }
                    })
                }
                if self.open() { done.resume() } else { self.shut(); done.resume(throwing: SpeechProblem("No microphone was found.")) }
            }
        }
    }

    func stop() { queue.async { self.shut() } }

    private func shut() {
        over = true
        watch.forEach { NotificationCenter.default.removeObserver($0) }; watch = []
        if session.isRunning { session.stopRunning() }
    }

    /// Opens the next microphone that will open.
    private func open() -> Bool {
        while !over, !left.isEmpty {
            let device = left.removeFirst()
            guard let input = try? AVCaptureDeviceInput(device: device) else { continue }
            if session.isRunning { session.stopRunning() }
            session.beginConfiguration()
            session.inputs.forEach { session.removeInput($0) }
            session.outputs.forEach { session.removeOutput($0) }
            let output = AVCaptureAudioDataOutput()
            // one form of sound, whichever microphone it is
            output.audioSettings = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1,
                                    AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false]
            output.setSampleBufferDelegate(self, queue: queue)
            let fits = session.canAddInput(input) && session.canAddOutput(output)
            if fits { session.addInput(input); session.addOutput(output) }
            session.commitConfiguration()
            guard fits else { continue }
            empty = 0; alive = false; tries += 1
            let this = tries
            session.startRunning()
            queue.asyncAfter(deadline: .now() + 2) { if !self.over, this == self.tries, !self.alive { self.next() } }
            return true
        }
        return false
    }

    /// This microphone gives nothing: on to the next. With none left, a silent one may still wake.
    private func next() {
        guard !over, !open(), !session.isRunning else { return }
        shut(); failed()
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        let n = CMSampleBufferGetNumSamples(sample)
        guard !over, n > 0, let about = CMSampleBufferGetFormatDescription(sample),
              let buffer = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(cmAudioFormatDescription: about), frameCapacity: AVAudioFrameCount(n)) else { return }
        buffer.frameLength = AVAudioFrameCount(n)
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: Int32(n), into: buffer.mutableAudioBufferList) == noErr else { return }
        if !alive, let p = buffer.floatChannelData?[0] {
            // a real microphone always has some noise in it: nothing at all means it's off
            if (0..<n).contains(where: { p[$0] != 0 }) { alive = true } else {
                empty += Double(n) / buffer.format.sampleRate
                if empty > 1, !left.isEmpty { next(); return }
                if empty > 1 { alive = true }
            }
        }
        heard(buffer)
    }
}
#endif

/// The microphone for one spoken answer.
@available(macOS 26.0, iOS 26.0, *)
@MainActor final class MicListener {
    let id: Int
    private let send: SpeechTurn.Send
    private var turn: SpeechTurn?
    private var over = false
    #if os(macOS)
    private var mic: MacMic?
    #else
    private let engine = AVAudioEngine()
    private var watch: NSObjectProtocol?
    private var running = false
    private var changes = 0
    #endif

    init(id: Int, send: @escaping SpeechTurn.Send) { self.id = id; self.send = send }

    func start(lang: String, pause: Double) async throws {
        try await SpeechModel.install(lang)
        let turn = try await SpeechTurn(lang: lang, pause: pause, send: send)
        if over { return }
        self.turn = turn
        turn.onQuiet = { [weak self] in Task { @MainActor in self?.stop() } }
        #if os(macOS)
        let mic = MacMic(heard: { turn.hear($0) }, failed: { [weak self] in Task { @MainActor in self?.stop() } })
        self.mic = mic
        try await mic.start()
        #else
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        // The sound engine stops itself when the microphone changes: headphones plugged in or
        // out, and AirPods as they go from playing to listening, which is just after it starts.
        // Go on listening to whatever is there now.
        watch = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.changed() }
        }
        do { try open(turn) } catch {
            // it can be between the two for a moment
            try await Task.sleep(nanoseconds: 400_000_000)
            if over { return }
            try open(turn)
        }
        #endif
        if over { return }
        try await turn.begin()
    }

    #if !os(macOS)
    private func open(_ turn: SpeechTurn) throws {
        let input = engine.inputNode
        if running { input.removeTap(onBus: 0); engine.stop(); running = false }
        let format = input.inputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw SpeechProblem("No microphone was found.") }
        input.installTap(onBus: 0, bufferSize: 1024, format: nil) { buffer, _ in turn.hear(buffer) }
        running = true
        engine.prepare()
        try engine.start()
    }

    private func changed() {
        guard !over, let turn else { return }
        changes += 1
        let this = changes
        Task { @MainActor in
            // several changes come together: act on the last
            try? await Task.sleep(nanoseconds: 150_000_000)
            guard !self.over, this == self.changes else { return }
            do { try self.open(turn) } catch {
                try? await Task.sleep(nanoseconds: 500_000_000)
                guard !self.over, this == self.changes else { return }
                do { try self.open(turn) } catch { self.stop() }  // keep what was said so far
            }
        }
    }
    #endif

    private func close() {
        over = true
        #if os(macOS)
        mic?.stop(); mic = nil
        #else
        if let watch { NotificationCenter.default.removeObserver(watch) }
        watch = nil
        guard running else { return }
        running = false
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    func stop() {
        guard !over else { return }
        close()
        if let turn { Task { await turn.finish() } } else { send("state", "idle") }
    }

    func cancel() { close(); turn?.cancel() }
}

@available(macOS 26.0, iOS 26.0, *)
extension SpeechModel {
    /// Downloads the language's model if it isn't here. Quick when it is.
    static func install(_ lang: String) async throws {
        if await state(lang) != "ready" { try await prepare(lang) }
    }
}
#endif
