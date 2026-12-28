// Plays recordings into LiveSpeech.swift at the speed they were spoken, as the
// microphone would, and prints what came back and when. Used by
// .github/workflows/speech-to-text.yml:
//   swiftc -parse-as-library LiveSpeech.swift SpeechHarness.swift && ./SpeechHarness en-GB a.wav b.wav
// Prints one JSON line a file: {file, text, first, end, words}
//   first  ms from the first sound to the first words
//   end    ms from the end of the answer being noticed to the last word being ready
import AVFoundation
import Foundation

#if compiler(>=6.2)
@available(macOS 26.0, *)
@MainActor final class Heard {
    var finals: [String] = [], partials = 0, first: Date?, idle: Date?
}

@main struct SpeechHarness {
    static func main() async throws {
        let args = Array(CommandLine.arguments.dropFirst())
        guard #available(macOS 26.0, *) else { print("needs macOS 26"); exit(2) }
        let lang = args[0]
        let state = await SpeechModel.state(lang)
        let model = await SpeechModel.make(lang)
        FileHandle.standardError.write(Data("state \(state), \(String(describing: model))\n".utf8))
        guard model != nil else { exit(2) }
        let t0 = Date()
        try await SpeechModel.prepare(lang)
        FileHandle.standardError.write(Data("prepared in \(Int(Date().timeIntervalSince(t0) * 1000)) ms\n".utf8))
        for path in args.dropFirst() { try await run(lang, URL(fileURLWithPath: path)) }
    }

    @available(macOS 26.0, *)
    static func run(_ lang: String, _ url: URL) async throws {
        let file = try AVAudioFile(forReading: url), format = file.processingFormat
        let heard = await Heard()
        let turn = try await SpeechTurn(lang: lang, pause: 1) { kind, text in
            if kind == "partial" { heard.partials += 1 }
            if kind == "final" { heard.finals.append(text) }
            if kind != "state", heard.first == nil { heard.first = Date() }
            if kind == "state" { heard.idle = Date() }
        }
        let (over, tell) = AsyncStream.makeStream(of: Date.self)
        turn.onQuiet = { tell.yield(Date()); tell.finish() }
        try await turn.begin()
        let start = Date(), step = AVAudioFrameCount(format.sampleRate / 20)
        var sent = 0.0
        // the recording, then silence until the turn ends by itself
        while sent < Double(file.length) / format.sampleRate + 4 {
            guard let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: step) else { break }
            if file.framePosition < file.length { try file.read(into: b, frameCount: step) }
            else { b.frameLength = step; for c in 0..<Int(format.channelCount) { memset(b.floatChannelData![c], 0, Int(step) * 4) } }
            turn.hear(b)
            sent += Double(b.frameLength) / format.sampleRate
            let wait = sent - Date().timeIntervalSince(start)
            if wait > 0 { try await Task.sleep(nanoseconds: UInt64(wait * 1e9)) }
        }
        tell.finish()
        var quiet: Date?
        for await d in over { quiet = d }
        // The sound after the silence was noticed is still playing above, so time the ending alone.
        let t = Date()
        await turn.finish()
        let row: [String: Any] = await ["file": url.lastPathComponent, "text": heard.finals.joined(separator: " "), "partials": heard.partials,
                                        "first": Int((heard.first ?? start).timeIntervalSince(start) * 1000),
                                        "end": Int((heard.idle ?? t).timeIntervalSince(t) * 1000), "endedItself": quiet != nil]
        print(String(decoding: try JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]), as: UTF8.self))
        fflush(stdout)
    }
}
#else
@main struct SpeechHarness { static func main() { print("needs Xcode 26"); exit(2) } }
#endif
