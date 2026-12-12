import AVFoundation
import Speech
import SwiftUI

// A tap starts local-only recognition. Students edit the transcript before sending.
@MainActor final class Dictation:ObservableObject {
    @Published var active = false
    @Published var note:String?
    private let engine = AVAudioEngine()
    private var speech:SFSpeechRecognitionTask?
    private var input:SFSpeechAudioBufferRecognitionRequest?
    private var generation = UUID()
    private var tap = false
    func stop() {
        generation = UUID()
        if engine.isRunning { engine.stop() }
        if tap { engine.inputNode.removeTap(onBus:0); tap = false }
        input?.endAudio(); input = nil
        speech?.cancel(); speech = nil
        #if os(iOS)
        if active { try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation) }
        #endif
        active = false
    }
    func toggle(update:@escaping (String)->Void) {
        if active { stop(); return }
        note = nil
        guard let recognizer = SFSpeechRecognizer(),recognizer.isAvailable,recognizer.supportsOnDeviceRecognition else {
            note = "On-device recognition is unavailable. Try keyboard dictation."
            return
        }
        active = true
        let ticket = generation
        Task { [self] in
            let status = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning:$0) }
            }
            guard generation == ticket else { return }
            guard status == .authorized, await AVCaptureDevice.requestAccess(for:.audio) else {
                note = "Allow microphone and speech access in Settings to dictate."; stop(); return
            }
            guard generation == ticket else { return }
            do {
                #if os(iOS)
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playAndRecord,mode:.measurement,options:[.defaultToSpeaker])
                try session.setActive(true)
                #endif
                let node = engine.inputNode, format = node.outputFormat(forBus:0)
                guard format.sampleRate > 0 && format.channelCount > 0 else { throw StudyError("No microphone is available.") }
                let request = SFSpeechAudioBufferRecognitionRequest()
                request.requiresOnDeviceRecognition = true
                request.shouldReportPartialResults = true
                input = request
                node.installTap(onBus:0,bufferSize:1024,format:format) { buffer,_ in request.append(buffer) }
                tap = true
                engine.prepare(); try engine.start()
                speech = recognizer.recognitionTask(with:request) { [weak self] result,error in
                    DispatchQueue.main.async {
                        guard let self, self.generation == ticket else { return }
                        if let result { update(result.bestTranscription.formattedString) }
                        if error != nil || result?.isFinal == true {
                            self.note = error?.localizedDescription
                            self.stop()
                        }
                    }
                }
            } catch { note = error.localizedDescription; stop() }
        }
    }
}
