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
    private var frames = 0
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
        let send = self.send, model = self.model
        results = Task {
            var open = ""
            do {
                try await model.read { text, done in
                    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    open = done ? "" : words
                    if done && words.isEmpty { return }
                    await send(done ? "final" : "partial", words)
                }
            } catch {}
            // words that never became final are still the student's
            if !open.isEmpty { await send("final", open) }
        }
        try await analyzer.start(inputSequence: input)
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
        if meter.spoke ? meter.quiet >= pause : meter.quiet >= 10 { let quiet = onQuiet; onQuiet = nil; quiet?() }
    }

    private func measure(_ b: AVAudioPCMBuffer) {
        let n = Int(b.frameLength), step = b.stride
        if let p = b.floatChannelData?[0] { for i in 0..<n { spare.append(p[i * step]) } }
        else if let p = b.int16ChannelData?[0] { for i in 0..<n { spare.append(Float(p[i * step]) / 32768) } }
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

    /// Writes down what is left, then says the turn is over.
    func finish() async {
        guard close() else { return }
        do { try await analyzer.finalizeAndFinishThroughEndOfInput() } catch { await analyzer.cancelAndFinishNow() }
        await results?.value
        await send("state", "idle")
    }

    func cancel() {
        guard close() else { return }
        results?.cancel()
        Task { await analyzer.cancelAndFinishNow() }
    }
}

/// The microphone for one spoken answer.
@available(macOS 26.0, iOS 26.0, *)
@MainActor final class MicListener {
    let id: Int
    private let send: SpeechTurn.Send
    private let engine = AVAudioEngine()
    private var turn: SpeechTurn?
    private var watch: NSObjectProtocol?
    private var over = false
    private var running = false

    init(id: Int, send: @escaping SpeechTurn.Send) { self.id = id; self.send = send }

    func start(lang: String, pause: Double) async throws {
        try await SpeechModel.install(lang)
        let turn = try await SpeechTurn(lang: lang, pause: pause, send: send)
        if over { return }
        self.turn = turn
        turn.onQuiet = { [weak self] in Task { @MainActor in self?.stop() } }
        #if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        #endif
        let input = engine.inputNode, format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw SpeechProblem("No microphone was found.") }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in turn.hear(buffer) }
        engine.prepare()
        try engine.start()
        running = true
        // headphones plugged in or out: keep what was said so far
        watch = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.stop() }
        }
        try await turn.begin()
    }

    private func close() {
        over = true
        if let watch { NotificationCenter.default.removeObserver(watch) }
        watch = nil
        guard running else { return }
        running = false
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        #if os(iOS)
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
