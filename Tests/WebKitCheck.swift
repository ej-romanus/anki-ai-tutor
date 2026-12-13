import SwiftUI
import WebKit
let dataDir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
@main struct WebKitCheck {
    @MainActor static func main() async throws {
        _ = NSApplication.shared
        let store = StudyStore(db:LibraryDB(dataDir.appendingPathComponent("test.sqlite")))
        try await store.db.save(Flash(id:"first",deck:"Biology",front:"What does mitosis produce?",back:"Two daughter cells"))
        try await store.refresh()
        store.toolPage = .notetypes
        let session = ToolSession(store:store,page:.notetypes)
        let frame = CGRect(x:0,y:0,width:1240,height:840)
        let window = NSWindow(contentRect:frame,styleMask:.borderless,backing:.buffered,defer:false)
        let host = NSHostingView(rootView:EmbeddedTools(session:session))
        window.contentView = host
        window.orderBack(nil)
        for _ in 0..<120 where !session.ready && session.failure == nil { try await Task.sleep(nanoseconds:100000000) }
        guard let web = session.web, session.ready else { print("Load failed",session.failure ?? "timeout"); exit(1) }
        try await Task.sleep(nanoseconds:900000000)
        let count = try await web.evaluateJavaScript("OSR.col.d.cards.length") as? Int
        guard count == 1 else { print("Incorrect initial collection"); exit(1) }
        let route = try await web.evaluateJavaScript("OSR.page") as? String
        print("Loaded",route ?? "nil")
        guard route == "notetypes" else { exit(1) }
        for _ in 0..<50 {
            if let text = try await web.evaluateJavaScript("OSR.win?.document.body.innerText || ''") as? String,text.count > 120 { break }
            try await Task.sleep(nanoseconds:100000000)
        }
        let visible = try await web.evaluateJavaScript("OSR.win?.document.body.innerText.slice(0,180) || document.body.innerText.slice(0,120)") as? String
        print(visible ?? "unmounted")
        guard let visible,visible.count > 120 else { exit(1) }
        try await Task.sleep(nanoseconds:600000000)
        // Offscreen WebKit pauses the entry animation while the window is hidden.
        _ = try await web.evaluateJavaScript("for (const doc of new Set([document,OSR.win.document])) for (const a of doc.getAnimations()) if (isFinite(a.effect.getComputedTiming().endTime)) a.finish(); true")
        try await Task.sleep(nanoseconds:300000000)
        let image = try await web.takeSnapshot(configuration:nil)
        if let raw = image.tiffRepresentation,let rep = NSBitmapImageRep(data:raw) {
            try rep.representation(using:.png,properties:[:])?.write(to:URL(fileURLWithPath:"StudyBuild/NativeTools.png"))
        }
        _ = try await web.evaluateJavaScript("OSR.col.answer(OSR.col.d.cards[0],4,500);OSR.col.addNote('basic',['New question','New answer'],1,[]);OSR.save();true")
        session.save()
        for _ in 0..<80 where session.busy { try await Task.sleep(nanoseconds:100000000) }
        if let e = session.failure { print(e); exit(1) }
        let snapshot = try await store.db.snapshot()
        guard snapshot.cards.count == 2, snapshot.records.count == 1,snapshot.cards.contains(where:{$0.id=="first" && $0.phase==2}) else { print("Bad save"); exit(1) }
        print("WebKit to native library passed")
        window.orderOut(nil)
        try? FileManager.default.removeItem(at:dataDir)
    }
}
