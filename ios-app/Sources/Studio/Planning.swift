import SwiftUI
import Vision
import UniformTypeIdentifiers

struct DailyPlan:View {
    @ObservedObject var store:StudyStore
    @State private var rescue = false
    @State private var minutes = 20
    @State private var limit = 50
    var body:some View {
        let available = store.visibleDue
        let now = Date()
        let overdue = store.state.cards.filter { $0.phase == 2 && $0.due <= now.timeIntervalSince1970 && !store.isHidden($0.deck) && $0.suspended != true && ($0.buriedUntil ?? 0) <= now.timeIntervalSince1970 }
        let estimate = min(90,max(10,store.state.today > 0 && store.state.minutes > 0 ? 60*store.state.minutes/store.state.today : 30))
        let session = Array(available.sorted { a,b in
            let x = (a.priority ?? 3)+(store.priorities[a.deck] ?? 3)
            let y = (b.priority ?? 3)+(store.priorities[b.deck] ?? 3)
            if a.phase == 1 && b.phase != 1 { return true }
            if b.phase == 1 && a.phase != 1 { return false }
            return x == y ? a.due < b.due : x < y
        }.prefix(max(1,minutes*60/estimate)))
        DisclosureGroup {
            VStack(alignment:.leading,spacing:12) {
                Stepper("I have \(minutes) minutes",value:$minutes,in:5...120,step:5)
                Text("About \(estimate) seconds per answer. Learning cards come first, then priorities.").font(.caption)
                Button("Start · \(session.count) cards") { store.start(session) }.disabled(session.isEmpty)
                if overdue.count > 1 {
                    Stepper("Spread \(min(limit,overdue.count)) due over 7 days",value:$limit,in:1...max(limit,overdue.count))
                    Button("Review schedule change") { rescue = true }
                }
            }.padding(.top,10)
        } label:{
            Text("Daily plan · \(available.count) cards · ~\(max(1,(available.count*estimate+59)/60)) min").font(.pop(13,"Medium"))
        }.padding(.vertical,12)
        .confirmationDialog("Reschedule \(min(limit,overdue.count)) reviews from today over seven days? This changes their due dates. Memory and ratings stay unchanged.",isPresented:$rescue,titleVisibility:.visible) {
            Button("Spread reviews") {
                let cards = overdue.sorted { $0.due < $1.due }.prefix(limit)
                let changes = Practice.spread(Array(cards),today:StudyDay.key(now),exams:store.examDays)
                store.perform { try await store.db.saveNote(changes); try await store.refresh() }
            }
        }
    }
}

struct SourceImport:View {
    @Binding var content:String
    @State private var picking = false
    @State private var working = false
    @State private var error = ""
    var body:some View {
        HStack {
            Button("Import transcript or scan image") { picking = true }.disabled(working)
            if working { ProgressView().controlSize(.small) }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
        }.fileImporter(isPresented:$picking,allowedContentTypes:[.image,.plainText,UTType(filenameExtension:"vtt") ?? .plainText,UTType(filenameExtension:"srt") ?? .plainText]) { result in
            working = true
            Task {
                defer { working = false }
                do {
                    let url = try result.get()
                    let text = try await Task.detached(priority:.userInitiated) { try Self.read(url) }.value
                    if !text.clean.isEmpty { content += (content.isEmpty ? "" : "\n")+text; error = "" }
                    else { error = "No text found." }
                } catch { self.error = error.localizedDescription }
            }
        }
    }
    nonisolated static func read(_ url:URL) throws -> String {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max) <= 12_000_000 else { throw StudyError("Choose a file under 12 MB.") }
        if ["txt","md","srt","vtt"].contains(url.pathExtension.lowercased()) {
            let lines = try String(contentsOf:url,encoding:.utf8).components(separatedBy:.newlines).map(\.clean)
            if ["txt","md"].contains(url.pathExtension.lowercased()) { return lines.joined(separator:"\n") }
            return lines.filter { !$0.isEmpty && !$0.contains("-->") && !$0.hasPrefix("WEBVTT") && Int($0) == nil }.joined(separator:"\n")
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        try VNImageRequestHandler(url:url,options:[:]).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator:"\n")
    }
}

struct FitSettings:View {
    @ObservedObject var store:StudyStore
    @State var result:Optimizer.Result?
    @State var working = false
    @State var message = ""
    @AppStorage("study.monthly") var monthly = false
    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            Text("FSRS-6 optimiser").font(.headline)
            Text("Fit future intervals to your local rating history. Current review dates stay unchanged.").font(.caption)
            Toggle("Calculate a monthly suggestion on launch",isOn:$monthly)
            Button(working ? "Fitting…" : "Optimise") {
                let records = store.state.records
                working = true; result = nil; message = ""
                Task {
                    defer { working = false }
                    do { result = try await Task.detached(priority:.utility) { try Optimizer.fit(records) }.value }
                    catch { message = error.localizedDescription }
                }
            }.disabled(working || store.busy)
            if let fit = result ?? store.suggestion {
                Text(String(format:"%d reviews · Training loss %.4f → %.4f",fit.items,fit.before.loss,fit.after.loss))
                if fit.after.loss < fit.before.loss-0.00001 {
                    Button("Apply fitted weights") {
                        FSRS.use(fit.w)
                        store.suggestion = nil; result = nil; message = "Fitted weights applied to future reviews."
                    }
                } else { Text("No improvement on this history.") }
            }
            if !message.isEmpty { Text(message).font(.caption) }
            Button("Restore default weights") {
                FSRS.use(nil)
                store.suggestion = nil; result = nil; message = "Default weights restored."
            }
        }.tile()
    }
}

struct ShiftReviews:View {
    let cards:[Flash]
    let deck:String
    @ObservedObject var store:StudyStore
    @State private var count = 10
    @State private var pending = [Flash]()
    @State private var confirming = false
    var body:some View {
        DisclosureGroup("Postpone or advance reviews") {
            VStack(alignment:.leading,spacing:8) {
                Stepper("Up to \(count) reviews",value:$count,in:1...1000)
                Text("Postpone the strongest due cards or bring forward upcoming cards with the lowest predicted recall.").font(.caption)
                HStack {
                    Button("Postpone") { preview(false) }
                    Button("Advance") { preview(true) }
                }
            }
        }.confirmationDialog("Change due dates for \(pending.count) reviews in \(deck)? This keeps your ratings.",isPresented:$confirming,titleVisibility:.visible) {
            Button("Apply dates") {
                let changes = pending
                store.perform { try await store.db.saveNote(changes); try await store.refresh() }
            }
        }
    }
    func preview(_ advance:Bool) {
        pending = Practice.shift(cards,today:StudyDay.key(Date()),count:count,advance:advance,exam:store.examDays[deck])
        if pending.isEmpty { store.notice = "No eligible reviews." } else { confirming = true }
    }
}
