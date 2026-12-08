// On-device speech to text with Apple's SpeechAnalyzer (macOS 26 or later).
// Built by transcribe.py the first time it is needed (xcrun swiftc).
//
//   socratic-transcribe <audio or video file> [--terms <file>] [--locale <id>]
//
// --terms names a UTF-8 file of words to expect, one per line (the card's
// terms), so that subject vocabulary is spelled right.
// Prints the transcript on stdout. On stderr: "progress <0..1>" lines while
// it works, and "error: <message>" if it fails.
// Exit codes: 0 done, 1 failed, 2 not available on this Mac, 3 no speech.

import AVFoundation
import Foundation
import Speech

func say(_ line: String) {
    FileHandle.standardError.write((line + "\n").data(using: .utf8)!)
}

func fail(_ code: Int32, _ message: String) -> Never {
    say("error: " + message)
    exit(code)
}

func option(_ name: String) -> String? {
    let args = CommandLine.arguments
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}

/// The file as audio; a video (or anything AVAudioFile can't open) is first
/// exported to a temporary .m4a of its sound track.
func openAudio(_ url: URL) async throws -> (AVAudioFile, URL?) {
    if let file = try? AVAudioFile(forReading: url) {
        return (file, nil)
    }
    let asset = AVURLAsset(url: url)
    guard try await !asset.loadTracks(withMediaType: .audio).isEmpty else {
        fail(3, "\(url.lastPathComponent) has no sound track.")
    }
    guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
        fail(1, "\(url.lastPathComponent) can't be read as audio.")
    }
    let out = FileManager.default.temporaryDirectory.appendingPathComponent("socratic-\(UUID().uuidString).m4a")
    try await export.export(to: out, as: .m4a)
    return (try AVAudioFile(forReading: out), out)
}

let args = CommandLine.arguments
guard args.count >= 2, !args[1].hasPrefix("--") else {
    fail(1, "usage: socratic-transcribe <file> [--terms <file>] [--locale <id>]")
}
let input = URL(fileURLWithPath: args[1])

guard SpeechTranscriber.isAvailable else {
    fail(2, "On-device speech recognition isn't available on this Mac.")
}
let wanted = option("--locale").map { Locale(identifier: $0) } ?? Locale.current
var found = await SpeechTranscriber.supportedLocale(equivalentTo: wanted)
if found == nil {
    found = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US"))
}
guard let locale = found else {
    fail(2, "Speech recognition doesn't support \(wanted.identifier) on this Mac.")
}

var terms: [String] = []
if let path = option("--terms"), let text = try? String(contentsOfFile: path, encoding: .utf8) {
    terms = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    terms = Array(terms.prefix(100))
}

do {
    let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [],
                                        attributeOptions: [.audioTimeRange])
    let modules: [any SpeechModule] = [transcriber]
    // The language model is downloaded once, the first time it is needed.
    if let request = try await AssetInventory.assetInstallationRequest(supporting: modules) {
        say("downloading")
        try await request.downloadAndInstall()
    }

    let (file, temp) = try await openAudio(input)
    defer { if let temp { try? FileManager.default.removeItem(at: temp) } }
    let seconds = Double(file.length) / file.processingFormat.sampleRate

    let analyzer = SpeechAnalyzer(modules: modules)
    if !terms.isEmpty {
        let context = AnalysisContext()
        context.contextualStrings[.general] = terms
        try await analyzer.setContext(context)
    }

    let collect = Task { () -> [String] in
        var parts: [String] = []
        for try await result in transcriber.results {
            let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { parts.append(text) }
            if seconds > 0, let range = result.text.runs.compactMap({ $0.audioTimeRange }).last {
                say(String(format: "progress %.3f", min(1, range.end.seconds / seconds)))
            }
        }
        return parts
    }

    if let last = try await analyzer.analyzeSequence(from: file) {
        try await analyzer.finalizeAndFinish(through: last)
    } else {
        await analyzer.cancelAndFinishNow()
    }
    let parts = try await collect.value
    if parts.isEmpty {
        fail(3, "No speech was heard in \(input.lastPathComponent).")
    }
    print(parts.joined(separator: " "))
} catch {
    fail(1, error.localizedDescription)
}
