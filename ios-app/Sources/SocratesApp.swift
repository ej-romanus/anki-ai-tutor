// Socrates for iPad and iPhone: a native app around the Socratic Review page.
//
// It shows the Socratic Review page, full screen. By default the page is built into the
// app and needs no server: the tutor calls Claude, Gemini or ChatGPT with your own API key
// (kept in the Keychain) and sync signs in to AnkiMCP from the device (NativeBridge.swift).
// With Settings > Socrates > Use a server on, it shows the page your companion bridge
// serves instead (by default the Tailscale cloud VM). Either way it adds what a bare web
// view would drop: alert / confirm / prompt (used by
// pairing), file pickers (Import file), downloads (backups and exports, through the
// share sheet so they can go to Files), microphone permission for voice answers, and
// outside links opening in Safari.
//
// Server mode: if the server can't be reached (Tailscale off, no signal) it shows the last copy of
// the page it loaded, so studying keeps working offline; the page saves your cards on
// the device and syncs when it is back online.
//
// Study data: the same StudyRecorder.js as the Mac app writes study-log.jsonl,
// tutor-log.jsonl, review-history.csv and daily backups into the app's Documents folder,
// which shows in the Files app under On My iPad > Socrates.
//
// Reminders: Reminders.js reports due cards, today's reviews and the daily goal; the
// app schedules local notifications from them (a study reminder at your chosen time,
// a streak nudge in the evening) and shows the due count on the app icon.
//
// Change the mode, server, reminder time and badge in the Settings app > Socrates.

import UIKit
import UserNotifications
import WebKit

let defaultServer = "https://socratic-bridge.tail536ea7.ts.net/"

func serverURL() -> URL {
    let raw = (UserDefaults.standard.string(forKey: "ServerURL") ?? "").trimmingCharacters(in: .whitespaces)
    if !raw.isEmpty {
        let withScheme = raw.contains("://") ? raw : "https://" + raw
        if let u = URL(string: withScheme), u.host != nil { return u }
    }
    return URL(string: defaultServer)!
}

/// Settings > Socrates > Use a server: open the page from the server (the old way).
func useServer() -> Bool { UserDefaults.standard.bool(forKey: "UseServer") }

let dataDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ app: UIApplication, didFinishLaunchingWithOptions opts: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UserDefaults.standard.register(defaults: ["ServerURL": "", "UseServer": false, "Reminders": true, "ReminderHour": 17, "Badge": true])
        UNUserNotificationCenter.current().delegate = Reminders.shared
        return true
    }
    func application(_ app: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: "Default", sessionRole: session.role)
        c.delegateClass = SceneDelegate.self
        return c
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let ws = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: ws)
        let controller = WebViewController()
        w.rootViewController = controller
        controller.loadViewIfNeeded()
        w.makeKeyAndVisible()
        window = w
    }
    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        for context in contexts {
            (window?.rootViewController as? WebViewController)?.bridge.receiveShortcut(context.url)
        }
    }
    func sceneWillEnterForeground(_ scene: UIScene) {
        (window?.rootViewController as? WebViewController)?.retryIfOffline()
    }
    func sceneDidEnterBackground(_ scene: UIScene) {
        (window?.rootViewController as? WebViewController)?.saveStudyData()
    }
}

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    var webView: WKWebView!
    private var loadedServer: URL?
    private var triedCache = false
    private var offline = false
    private var downloadURLs: [ObjectIdentifier: URL] = [:]
    fileprivate let bridge = NativeBridge()
    private let migration = LegacyDataMigration()
    private var builtIn = false
    private var migrating = false

    override var preferredStatusBarStyle: UIStatusBarStyle { .default }
    override var prefersHomeIndicatorAutoHidden: Bool { false }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()   // keeps the page's saved cards between launches
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.applicationNameForUserAgent = "Mobile/15E148 Safari/604.1 SocratesiOS/1.0"
        for name in ["StudyRecorder", "Reminders"] {
            if let js = Bundle.main.url(forResource: name, withExtension: "js").flatMap({ try? String(contentsOf: $0, encoding: .utf8) }) {
                config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
            }
        }
        config.userContentController.add(self, name: "socrates")
        config.setURLSchemeHandler(PageSchemeHandler(), forURLScheme: pageScheme)
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "socratesNative")
        config.userContentController.addScriptMessageHandler(migration, contentWorld: .page, name: "socratesMigrate")
        // Spoken answers (mac-app/LiveSpeech.swift), only for the app's own page.
        let speech = SpeechBridge { [weak self] m in self?.isAppOrigin(m.frameInfo.securityOrigin) ?? false }
        config.userContentController.addScriptMessageHandler(speech, contentWorld: .page, name: "osrSpeech")
        bridge.controller = self

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.backgroundColor = view.backgroundColor
        // The page lays itself out under the status bar and home indicator using
        // env(safe-area-inset-*), like the Home Screen web app.
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        webView.alpha = 0
        view.addSubview(webView)
        // Also expose diagnostics for an old server build or a failed load.
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.webView.alpha = 1 }

        NotificationCenter.default.addObserver(self, selector: #selector(settingsChanged),
                                               name: UserDefaults.didChangeNotification, object: nil)
        load()
    }

    // MARK: Loading

    func load() {
        triedCache = false
        offline = false
        builtIn = !useServer()
        if builtIn {
            loadedServer = pageURL
            if LegacyDataMigration.needed {
                // First launch of the built-in page: bring over what was saved under the server.
                migrating = true
                migration.start(in: webView, from: serverURL()) { [weak self] ok, note in
                    guard let self = self else { return }
                    self.migrating = false
                    if ok { self.webView.load(URLRequest(url: pageURL)); return }
                    self.migrationFailed(note)
                }
            } else {
                webView.load(URLRequest(url: pageURL))
            }
            return
        }
        loadedServer = serverURL()
        var req = URLRequest(url: loadedServer!)
        req.cachePolicy = .reloadRevalidatingCacheData
        req.timeoutInterval = 20
        webView.load(req)
    }

    /// Copying the saved data over didn't work: try again, or open without it. Opening
    /// without it is a choice, since the built-in page then starts a collection of its own.
    func migrationFailed(_ note: String) {
        showMessage("Moving your cards", detail: "Your cards are safe on the server's copy.")
        let a = UIAlertController(title: "Couldn't move your cards into the app",
                                  message: "\(note)\n\nThey're still saved in the server version. Try again, or turn on Settings › Neurogenesis › Use a server to use that version.",
                                  preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Try Again", style: .default) { _ in self.load() })
        a.addAction(UIAlertAction(title: "Open Without Them", style: .destructive) { _ in
            LegacyDataMigration.skip()
            self.load()
        })
        if presentedViewController == nil { present(a, animated: true) }
    }

    /// Where the last good copy of the page is kept for offline use.
    var offlineCopy: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("offline-page.html")
    }

    /// Offline: show the saved copy of the page. It is loaded with the server as its
    /// base URL, so it opens the same saved cards and settings as the online page.
    func loadFromCache() -> Bool {
        guard !triedCache, let u = loadedServer,
              let html = try? String(contentsOf: offlineCopy, encoding: .utf8) else { return false }
        triedCache = true
        offline = true
        webView.loadHTMLString(html, baseURL: u)
        return true
    }

    /// After a good online load, refresh the offline copy (in the background).
    func saveOfflineCopy(from u: URL) {
        var req = URLRequest(url: u)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = 60
        let dest = offlineCopy
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            guard let data = data, (resp as? HTTPURLResponse)?.statusCode == 200, data.count > 10_000,
                  (resp?.mimeType ?? "").contains("html") else { return }
            try? data.write(to: dest, options: .atomic)
        }.resume()
    }

    /// Back from the background: if the server was out of reach, try it again.
    func retryIfOffline() {
        guard !builtIn, offline || webView.url == nil || webView.url?.scheme == "about" else { return }
        // Only reload once the server answers, so studying offline isn't interrupted.
        var req = URLRequest(url: serverURL())
        req.httpMethod = "HEAD"
        req.timeoutInterval = 5
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            guard resp is HTTPURLResponse else { return }
            DispatchQueue.main.async { self.load() }
        }.resume()
    }

    @objc func settingsChanged() {
        DispatchQueue.main.async {
            if self.builtIn == useServer() || (!self.builtIn && self.loadedServer != serverURL()) { self.load() }
        }
    }

    func saveStudyData() {
        webView?.evaluateJavaScript("window.__socratesSaveNow && window.__socratesSaveNow(); window.__socratesReport && window.__socratesReport()") { _, _ in }
    }

    func showMessage(_ title: String, detail: String) {
        func esc(_ s: String) -> String {
            s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: "\"", with: "&quot;")
        }
        let html = """
        <!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>
        :root{color-scheme:light dark;--bg:#eee;--ink:#212121;--acc:#0a7c86}
        @media (prefers-color-scheme:dark){:root{--bg:#171717;--ink:#e0e0e0}}
        body{font:17px -apple-system,system-ui;background:var(--bg);color:var(--ink);display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;text-align:center}
        div.b{max-width:460px;padding:24px;animation:in .4s cubic-bezier(.2,.8,.2,1)}h1{font-size:22px;font-weight:600}p{opacity:.75;line-height:1.45}
        a,button{display:inline-block;margin:8px 4px 0;padding:12px 20px;border-radius:12px;background:var(--acc);color:#fff;text-decoration:none;font:inherit;border:0}
        a.s{background:transparent;color:var(--acc)}input{width:100%;box-sizing:border-box;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid #8886;background:transparent;color:inherit;margin-top:18px}
        @keyframes in{from{opacity:0;transform:translateY(8px)}}</style>
        <div class=b><h1>\(esc(title))</h1><p>\(esc(detail))</p>
        <p><a href="osr-app://retry">Try again</a></p>
        <form action="osr-app://server" onsubmit="location.href='osr-app://server?u='+encodeURIComponent(this.u.value);return false">
        <input name=u type=url autocapitalize=off autocorrect=off value="\(esc(serverURL().absoluteString))"><br><button>Use this server</button></form></div>
        """
        webView.alpha = 1
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: Keyboard shortcuts (iPad with a keyboard)

    override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(title: "Reload", action: #selector(reloadPage), input: "r", modifierFlags: .command),
         UIKeyCommand(title: "Save Study Data", action: #selector(saveNowKey), input: "s", modifierFlags: [.command, .shift])]
    }
    @objc func reloadPage() {
        let onPage = builtIn ? (webView.url?.scheme == pageScheme) : (webView.url?.host == loadedServer?.host)
        if onPage { webView.reload() } else { load() }
    }
    @objc func saveNowKey() { saveStudyData() }

    // MARK: Study data from StudyRecorder.js (plain relative paths inside Documents only)

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "socrates", message.frameInfo.isMainFrame,
              isAppOrigin(message.frameInfo.securityOrigin),
              let body = message.body as? [String: Any] else { return }
        if body["op"] as? String == "ready" { webView.alpha = 1; return }
        if body["op"] as? String == "engine" {
            // Server mode can also open its cached page without a connection.
            let file = Bundle.main.url(forResource: "colpkg.wasm", withExtension: "js", subdirectory: "web/js")
            let script = file.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
            webView.evaluateJavaScript(script + "\nwindow.dispatchEvent(new Event('osr-engine'));")
            return
        }
        if body["op"] as? String == "status", let st = body["status"] as? [String: Any] {
            Reminders.shared.update(with: st)
            return
        }
        guard body["op"] as? String == "write",
              let rel = body["path"] as? String, let content = body["content"] as? String else { return }
        let parts = rel.split(separator: "/").map(String.init)
        guard !parts.isEmpty, parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." && !$0.hasPrefix(".") }) else { return }
        let append = body["append"] as? Bool ?? false
        let url = parts.reduce(dataDir) { $0.appendingPathComponent($1) }
        let data = Data(content.utf8)
        DispatchQueue.global(qos: .utility).async {
            do {
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                if append, let h = try? FileHandle(forWritingTo: url) {
                    defer { try? h.close() }
                    try h.seekToEnd(); try h.write(contentsOf: data)
                } else {
                    try data.write(to: url, options: .atomic)
                }
            } catch { NSLog("Socrates: couldn't save \(rel): \(error)") }
        }
    }

    // MARK: Navigation: keep the app on the server, send other links to Safari

    /// Same scheme, host and port: the host alone would also let in http:// on that name, or
    /// another service on another port of the same machine.
    static func sameOrigin(_ a: URL?, _ b: URL?) -> Bool {
        guard let a = a, let b = b, let ah = a.host?.lowercased(), ah == b.host?.lowercased() else { return false }
        let sa = (a.scheme ?? "").lowercased(), sb = (b.scheme ?? "").lowercased()
        func port(_ u: URL, _ s: String) -> Int { u.port ?? (s == "https" ? 443 : s == "http" ? 80 : 0) }
        return sa == sb && port(a, sa) == port(b, sb)
    }

    func isAppURL(_ url: URL) -> Bool {
        if ["about", "blob", "data"].contains(url.scheme ?? "") { return true }
        if builtIn { return url.scheme == pageScheme || (migrating && Self.sameOrigin(url, serverURL())) }
        return Self.sameOrigin(url, loadedServer)
    }

    func isAppOrigin(_ o: WKSecurityOrigin) -> Bool {
        if builtIn { return o.protocol == pageScheme }
        guard let s = loadedServer else { return false }
        let scheme = (s.scheme ?? "").lowercased()
        let port = s.port ?? (scheme == "https" ? 443 : 80)
        let oport = o.port != 0 ? o.port : (o.protocol == "https" ? 443 : 80)
        return o.protocol == scheme && o.host.lowercased() == (s.host ?? "").lowercased() && oport == port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == "osr-app" {
            decisionHandler(.cancel)
            if url.host == "server", let u = URLComponents(url: url, resolvingAgainstBaseURL: false)?
                .queryItems?.first(where: { $0.name == "u" })?.value {
                let value = u == defaultServer ? "" : u
                if value != (UserDefaults.standard.string(forKey: "ServerURL") ?? "") {
                    UserDefaults.standard.set(value, forKey: "ServerURL")  // settingsChanged() reloads
                    return
                }
            }
            load()
            return
        }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        if action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
        if isAppURL(url) || url.scheme == nil { return decisionHandler(.allow) }
        if ["http", "https", "mailto", "tel"].contains(url.scheme ?? "") {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if !response.canShowMIMEType { return decisionHandler(.download) }
        if let http = response.response as? HTTPURLResponse,
           let cd = http.value(forHTTPHeaderField: "Content-Disposition"), cd.lowercased().hasPrefix("attachment") {
            return decisionHandler(.download)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code == NSURLErrorCancelled || e.code == 102 { return }  // 102: interrupted by a download
        if migrating { return migration.abandon("export page failed: \(e.localizedDescription)") }
        if builtIn {
            showMessage("Couldn't open Neurogenesis", detail: e.localizedDescription)
            return
        }
        if loadFromCache() { return }
        showMessage("Can't reach your Neurogenesis server",
                    detail: "Check that Tailscale is connected on this device, then try again. (\(e.localizedDescription))")
    }

    func webView(_ webView: WKWebView, didFinish nav: WKNavigation!) {
        if builtIn {
            if webView.url?.scheme == pageScheme, webView.url?.path != "/__migrate.html" { Reminders.shared.askPermissionOnce() }
            return
        }
        guard let u = loadedServer, webView.url?.host == u.host else { return }
        if !triedCache { saveOfflineCopy(from: u) }
        triedCache = false
        Reminders.shared.askPermissionOnce()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if builtIn { return load() }
        if webView.url?.host == loadedServer?.host { webView.reload() } else { load() }
    }

    func webView(_ webView: WKWebView, createWebViewWith config: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if isAppURL(url) { webView.load(action.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    // MARK: Downloads: save to a temporary file, then offer the share sheet (Save to Files)

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = suggestedFilename.isEmpty ? "download" : suggestedFilename
        let url = dir.appendingPathComponent(name)
        downloadURLs[ObjectIdentifier(download)] = url
        completionHandler(url)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloadURLs.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        share.popoverPresentationController?.permittedArrowDirections = []
        present(share, animated: true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadURLs.removeValue(forKey: ObjectIdentifier(download))
        let a = UIAlertController(title: "Download failed", message: error.localizedDescription, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default))
        present(a, animated: true)
    }

    // MARK: alert / confirm / prompt / microphone

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presentOr(a) { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presentOr(a) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        presentOr(a) { completionHandler(nil) }
    }

    /// Presents an alert, or calls `fallback` if something else is already on screen
    /// (WebKit requires every completion handler to be called).
    private func presentOr(_ a: UIAlertController, fallback: @escaping () -> Void) {
        if presentedViewController == nil { present(a, animated: true) } else { fallback() }
    }

    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(isAppOrigin(origin) ? .grant : .prompt)
    }
}
