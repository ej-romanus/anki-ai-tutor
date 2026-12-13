import SwiftUI
import WebKit

enum CollectionPage:String,CaseIterable,Identifiable {
    case home,browse,add,notetypes,options,appearance,exam,sources,make,stats,details,settings,packages
    var id:String { rawValue }
    var label:String {
        switch self {
        case .home:return "Decks and full reviewer"
        case .browse:return "Browse and bulk edit"
        case .add:return "Add rich cards"
        case .notetypes:return "Note types and templates"
        case .options:return "Deck options and presets"
        case .appearance:return "Themes and appearance"
        case .exam:return "Exam practice"
        case .sources:return "Deck sources"
        case .make:return "Make cards"
        case .stats:return "Progress and drills"
        case .details:return "Detailed statistics"
        case .packages:return "Import and export"
        case .settings:return "Sync and settings"
        }
    }
}

extension Studio {
    func openTools(_ page:CollectionPage,deck:String? = nil) {
        guard !store.busy else { return }
        showMore = false; editing = nil
        store.toolDeck = deck ?? selected ?? self.deck ?? ""
        store.toolPage = page
    }
    var fullMenu:some View {
        Menu {
            ForEach([SectionID.today,.decks,.types,.options,.filtered,.appearance,.exam,.reading,.mistakes,.progress,.history,.sync,.transfer,.settings],id:\.self) { item in
                Button(item.rawValue) { go(item) }
            }
            Button("Add card") { addCard() }
            Button("Make cards from sources") { go(.reading) }
        } label: { Label("All study tools",systemImage:"square.grid.2x2").font(.pop(13,"Medium")) }
        .disabled(store.busy).padding(.vertical,5)
    }
}

@MainActor final class ToolSession:NSObject,ObservableObject {
    #if os(macOS)
    static var origin = URL(string:"http://127.0.0.1:18765/")!
    static var prepareBridge:(() async -> Void)?
    #endif
    weak var web:WKWebView?
    let store:StudyStore
    let page:CollectionPage
    var version = ""
    @Published var ready = false
    @Published var busy = false
    @Published var failure:String?
    @Published var pending:ToolChanges?
    @Published var confirmDiscard = false
    init(store:StudyStore,page:CollectionPage) { self.store = store; self.page = page }
    static func install(_ config:WKWebViewConfiguration) -> Bool {
        guard let url = Bundle.main.url(forResource:"CollectionTools",withExtension:"js"),
              let script = try? String(contentsOf:url,encoding:.utf8) else { return false }
        config.userContentController.addUserScript(WKUserScript(source:script,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        return true
    }
    func loaded(_ view:WKWebView) {
        guard web == nil else { return }
        web = view
        Task { [self] in
            do {
                let (revision,raw) = try await store.db.toolInput()
                version = revision
                let options:[String:Any] = ["queue":store.toolQueue,"practice":store.toolPractice,"edit":store.toolEdit,"weights":FSRS.w,"retention":store.retention,"reviewLimit":store.reviewLimit,"newLimit":store.newLimit,"examDays":store.examDays,"specs":store.specs]
                store.toolQueue = []; store.toolPractice = false; store.toolEdit = ""
                view.callAsyncJavaScript("return CollectionTools.open(raw,page,deck,options)",arguments:["raw":raw,"page":page.rawValue,"deck":store.toolDeck,"options":options],in:nil,in:.page) { [weak self] result in
                    switch result {
                    case .success: self?.ready = true
                    case .failure(let error): self?.failure = error.localizedDescription
                    }
                }
            } catch { failure = error.localizedDescription }
        }
    }
    func go(_ destination:CollectionPage) {
        web?.callAsyncJavaScript("CollectionTools.route(page)",arguments:["page":destination.rawValue],in:nil,in:.page) { [weak self] result in
            if case .failure(let e) = result { self?.failure = e.localizedDescription }
        }
    }
    func save() {
        guard let web,ready,!busy else { return }
        busy = true
        Task {
            do {
                guard let packet = try await web.evaluateJavaScript("CollectionTools.snapshot()") as? String else { throw StudyError("Unable to read the current session.") }
                let changes = try await Task.detached { try JSONDecoder().decode(ToolChanges.self,from:Data(packet.utf8)) }.value
                if changes.hasRemovals { busy = false; pending = changes }
                else { try await commit(changes) }
            } catch { busy = false; failure = error.localizedDescription }
        }
    }
    func commit(_ changes:ToolChanges,confirmed:Bool = false) async throws {
        busy = true
        defer { busy = false }
        try await store.db.applyTools(changes,version:version,allowRemoval:confirmed)
        store.toolPage = nil
        do { try await store.refresh() } catch { store.error = error.localizedDescription }
    }
}

struct CollectionTools:View {
    @StateObject var session:ToolSession
    init(store:StudyStore,page:CollectionPage) { _session = StateObject(wrappedValue:ToolSession(store:store,page:page)) }
    var body:some View {
        VStack(spacing:0) {
            HStack {
                Button { session.confirmDiscard = true } label: { Image(systemName:"xmark").frame(width:32,height:32) }.accessibilityLabel("Close without saving")
                Menu("Study tools") {
                    ForEach(CollectionPage.allCases) { page in Button(page.label) { session.go(page) } }
                }.disabled(!session.ready)
                Spacer()
                Button("Save and close") { session.save() }.buttonStyle(Press()).disabled(!session.ready)
            }.padding(.horizontal,12).padding(.vertical,6).disabled(session.busy)
            Divider()
            EmbeddedTools(session:session).allowsHitTesting(!session.busy)
                .overlay { if !session.ready || session.busy { ProgressView().padding().background(.regularMaterial,in:RoundedRectangle(cornerRadius:12)) } }
        }
        .alert("Study tools",isPresented:Binding(get:{session.failure != nil},set:{if !$0 { session.failure = nil }})) {
            Button("OK") { if !session.ready { session.store.toolPage = nil } }
        } message:{ Text(session.failure ?? "") }
        .confirmationDialog("Discard unsaved edits? Changes already sent to another service cannot be undone.",isPresented:$session.confirmDiscard,titleVisibility:.visible) {
            Button("Discard changes",role:.destructive) { session.store.toolPage = nil }
        }
        .confirmationDialog("Remove \(session.pending?.remove.count ?? 0) native cards and \(session.pending?.removeReadings.count ?? 0) sources and save all edits?",isPresented:Binding(get:{session.pending != nil},set:{if !$0 {session.pending = nil}}),titleVisibility:.visible,presenting:session.pending) { changes in
            Button("Remove and save",role:.destructive) {
                Task { do { try await session.commit(changes,confirmed:true) } catch { session.failure = error.localizedDescription } }
            }
        }
    }
}
#if os(macOS)
struct EmbeddedTools:NSViewRepresentable {
    let session:ToolSession
    func makeCoordinator() -> Coordinator { Coordinator(session) }
    func makeNSView(context:Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        let installed = ToolSession.install(config)
        let view = WKWebView(frame:.zero,configuration:config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = NSApp.delegate as? WKUIDelegate
        view.allowsMagnification = true
        guard installed,let url = Bundle.main.url(forResource:"Socratic Review",withExtension:"html",subdirectory:"bridge") else {
            DispatchQueue.main.async { session.failure = "The full study page is missing. Rebuild the app with the companion bundle." }
            return view
        }
        guard let html = try? String(contentsOf:url,encoding:.utf8) else {
            DispatchQueue.main.async { session.failure = "Cannot read the bundled page." }
            return view
        }
        // The page always comes from the signed app. Use the local companion's
        // origin for its authenticated AI and sync requests, including offline launch.
        let base = ToolSession.origin.appendingPathComponent("native-library")
        context.coordinator.allowed = base
        view.loadHTMLString(html,baseURL:base)
        Task { await ToolSession.prepareBridge?() }
        return view
    }
    func updateNSView(_ view:WKWebView,context:Context) {}
    @MainActor final class Coordinator:NSObject,WKNavigationDelegate {
        let session:ToolSession
        var allowed:URL?
        init(_ session:ToolSession) { self.session = session }
        func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
            if webView.url == allowed || webView.url?.absoluteString == "about:blank" { session.loaded(webView) }
        }
        func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
            guard let url = action.request.url else { return decisionHandler(.cancel) }
            if action.shouldPerformDownload { return decisionHandler(.download) }
            if action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
            if session.web == nil && (url == allowed || url.absoluteString == "about:blank") { return decisionHandler(.allow) }
            if ["https","http","mailto"].contains(url.scheme) { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
        func webView(_ webView:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload) {
            download.delegate = NSApp.delegate as? WKDownloadDelegate
        }
        func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) { session.failure = error.localizedDescription }
        func webViewWebContentProcessDidTerminate(_ webView:WKWebView) { session.ready = false; session.failure = "The study page stopped. Your last saved library is intact." }
    }
}
#else
struct EmbeddedTools:UIViewControllerRepresentable {
    let session:ToolSession
    func makeUIViewController(context:Context) -> WebViewController {
        let vc = WebViewController()
        vc.toolSession = session
        return vc
    }
    func updateUIViewController(_ vc:WebViewController,context:Context) {}
    static func dismantleUIViewController(_ vc:WebViewController,coordinator:()) {
        vc.webView?.stopLoading()
        vc.webView?.configuration.userContentController.removeAllScriptMessageHandlers()
    }
}
#endif
