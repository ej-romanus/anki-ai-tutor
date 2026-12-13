// Socrates for Mac: a small native window around the Socratic Review page.
//
// On launch it checks whether the companion bridge (socratic-bridge.mjs) answers on
// http://127.0.0.1:18765/. If it does not, it starts the bridge with Node from the
// bridge folder, waits for it, then shows the page in its own window. Because the page
// is served by the bridge from "Socratic Review.html" in that folder, replacing that
// file with a new build is all it takes to update the app (Cmd-R reloads).
//
// Settings (optional, via `defaults write com.socraticreview.mac <key> <value>`):
//   BridgeDirectory  folder holding socratic-bridge.mjs and Socratic Review.html
//   Port             bridge port (default 18765)
//   NodePath         full path to node, if it is not found automatically

import SwiftUI
import AppKit
import WebKit

let appName = "Socrates"
let dataDir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents/Socrates Study Data")
let defaults = UserDefaults.standard

func bridgeDirectory() -> String {
    if let d = defaults.string(forKey: "BridgeDirectory"), !d.isEmpty {
        return (d as NSString).expandingTildeInPath
    }
    let home = NSHomeDirectory()
    let candidates = [
        "\(home)/.gemini/antigravity/scratch/socratic-review-dist",
        "\(home)/Socratic Review",
        "\(home)/socratic-bridge",
        Bundle.main.resourcePath.map { "\($0)/bridge" } ?? "",
    ]
    for c in candidates where !c.isEmpty {
        if FileManager.default.fileExists(atPath: "\(c)/socratic-bridge.mjs") { return c }
    }
    return candidates[0]
}

let port: Int = {
    let p = defaults.integer(forKey: "Port")
    return p > 0 ? p : 18765
}()
let baseURL = URL(string: "http://127.0.0.1:\(port)/")!

func findNode() -> String? {
    if let n = defaults.string(forKey: "NodePath"), FileManager.default.isExecutableFile(atPath: n) { return n }
    let home = NSHomeDirectory()
    var dirs = ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "\(home)/.volta/bin"]
    // nvm installs: pick the newest version folder.
    let nvm = "\(home)/.nvm/versions/node"
    if let vs = try? FileManager.default.contentsOfDirectory(atPath: nvm) {
        dirs += vs.sorted().reversed().map { "\(nvm)/\($0)/bin" }
    }
    for d in dirs {
        let p = "\(d)/node"
        if FileManager.default.isExecutableFile(atPath: p) { return p }
    }
    return nil
}

/// True when the bridge answers HTTP on the port.
func bridgeIsUp(timeout: TimeInterval = 1.5) async -> Bool {
    var req = URLRequest(url: baseURL.appendingPathComponent("api/ai/health"))
    req.timeoutInterval = timeout
    req.cachePolicy = .reloadIgnoringLocalCacheData
    do {
        let (_, resp) = try await URLSession.shared.data(for: req)
        return (resp as? HTTPURLResponse) != nil
    } catch {
        return false
    }
}

enum BridgeError: Error, CustomStringConvertible {
    case noBridge(String), noNode, didNotStart(String)
    var description: String {
        switch self {
        case .noBridge(let d): return "Couldn't find socratic-bridge.mjs in \(d). Set the folder with: defaults write com.socraticreview.mac BridgeDirectory \"/path/to/folder\""
        case .noNode: return "Couldn't find Node.js. Install it, or set its path with: defaults write com.socraticreview.mac NodePath /path/to/node"
        case .didNotStart(let log): return "The bridge didn't start. See the log at \(log)"
        }
    }
}

let logPath = "\(NSHomeDirectory())/Library/Logs/Socratic Review Bridge.log"

/// Starts the bridge as its own process (it keeps running after the app quits, like
/// the old "Start Socratic Review.command" did) and waits until it answers.
func startBridge() async throws {
    let dir = bridgeDirectory()
    let script = "\(dir)/socratic-bridge.mjs"
    guard FileManager.default.fileExists(atPath: script) else { throw BridgeError.noBridge(dir) }
    guard let node = findNode() else { throw BridgeError.noNode }

    FileManager.default.createFile(atPath: logPath, contents: nil)
    let log = FileHandle(forWritingAtPath: logPath)
    log?.seekToEndOfFile()

    // Run through a login shell so the bridge sees the same PATH as Terminal
    // (it calls the claude / codex / gemini command-line tools).
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/zsh")
    p.arguments = ["-lc", "exec \"$OSR_NODE\" \"$OSR_SCRIPT\""]
    var env = ProcessInfo.processInfo.environment
    env["OSR_NODE"] = node
    env["OSR_SCRIPT"] = script
    env["OSR_PORT"] = String(port)
    let extra = ["\(NSHomeDirectory())/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"]
    env["PATH"] = (extra + [env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
    p.environment = env
    p.currentDirectoryURL = URL(fileURLWithPath: dir)
    p.standardInput = FileHandle.nullDevice
    p.standardOutput = log
    p.standardError = log
    try p.run()

    for _ in 0..<40 {  // up to ~20 s
        try await Task.sleep(nanoseconds: 500_000_000)
        if await bridgeIsUp(timeout: 1) { return }
        if !p.isRunning { break }
    }
    throw BridgeError.didNotStart(logPath)
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var classicWindow: NSWindow?

    func applicationDidFinishLaunching(_ note: Notification) {
        ToolSession.origin = baseURL
        ToolSession.prepareBridge = {
            if await !bridgeIsUp() { try? await startBridge() }
        }
        CompanionClient.prepare = ToolSession.prepareBridge
        buildMenu()

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = appName
        window.titlebarAppearsTransparent = false
        window.minSize = NSSize(width: 420, height: 500)
        window.contentView = NSHostingView(rootView: Studio { [weak self] in self?.openClassic() })
        window.center()
        window.setFrameAutosaveName("SocraticReviewMain")
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

    }

    func openClassic() {
        if let existing = classicWindow { existing.makeKeyAndOrderFront(nil); return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()  // keeps the page's saved data between launches
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "Version/26.0 Safari/605.1.15 SocratesMac/1.1"
        // Study recorder: saves a lasting record of study activity to dataDir.
        if let js = Bundle.main.url(forResource: "StudyRecorder", withExtension: "js").flatMap({ try? String(contentsOf: $0, encoding: .utf8) }) {
            config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        config.userContentController.add(self, name: "socrates")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = true
        webView.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) { webView.isInspectable = true }

        let classic = NSWindow(contentRect:NSRect(x:0,y:0,width:1100,height:760),
            styleMask:[.titled,.closable,.miniaturizable,.resizable], backing:.buffered,defer:false)
        classic.title = "Socrates · Classic"
        classic.contentView = webView
        classic.isReleasedWhenClosed = false
        classic.center()
        classic.makeKeyAndOrderFront(nil)
        classicWindow = classic
        showMessage("Starting Socrates…", detail: "Waking up the companion bridge.")
        Task { await self.connect() }
    }

    @MainActor func connect() async {
        if await !bridgeIsUp() {
            do { try await startBridge() } catch {
                showMessage("Couldn't start the bridge", detail: "\(error)", retry: true)
                return
            }
        }
        var req = URLRequest(url: baseURL)
        req.cachePolicy = .reloadRevalidatingCacheData
        webView.load(req)
    }

    func showMessage(_ title: String, detail: String, retry: Bool = false) {
        func esc(_ s: String) -> String {
            s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        }
        let button = retry ? "<p><a href=\"osr-app://retry\">Try again</a></p>" : "<div class=s></div>"
        let html = """
        <!doctype html><meta charset=utf-8><style>
        :root{color-scheme:light dark}
        body{font:15px -apple-system,system-ui;display:flex;height:100vh;margin:0;align-items:center;justify-content:center;text-align:center}
        div.b{max-width:520px;padding:24px}h1{font-size:20px;font-weight:600}p{opacity:.75;line-height:1.45;user-select:text}
        a{display:inline-block;margin-top:8px;padding:8px 16px;border-radius:8px;background:#0a7c86;color:#fff;text-decoration:none}
        .s{margin:16px auto;width:22px;height:22px;border:3px solid #8884;border-top-color:#0a7c86;border-radius:50%;animation:r 1s linear infinite}
        @keyframes r{to{transform:rotate(1turn)}}</style>
        <div class=b><h1>\(esc(title))</h1><p>\(esc(detail))</p>\(button)</div>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: Menus

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Open Study Data Folder", action: #selector(openDataFolder), keyEquivalent: "")
        appMenu.addItem(withTitle: "Save Study Data Now", action: #selector(saveNow), keyEquivalent: "s")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Open Bridge Log", action: #selector(openLog), keyEquivalent: "")
        appMenu.addItem(withTitle: "Show Bridge Folder", action: #selector(showBridgeFolder), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        let find = edit.addItem(withTitle: "Find…", action: #selector(NSTextView.performFindPanelAction(_:)), keyEquivalent: "f")
        find.tag = Int(NSFindPanelAction.showFindPanel.rawValue)
        editItem.submenu = edit
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let view = NSMenu(title: "View")
        view.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r")
        let hard = view.addItem(withTitle: "Reload Latest Build", action: #selector(hardReload), keyEquivalent: "r")
        hard.keyEquivalentModifierMask = [.command, .shift]
        view.addItem(.separator())
        view.addItem(withTitle: "Actual Size", action: #selector(zoomReset), keyEquivalent: "0")
        view.addItem(withTitle: "Zoom In", action: #selector(zoomIn), keyEquivalent: "+")
        let zi2 = view.addItem(withTitle: "Zoom In", action: #selector(zoomIn), keyEquivalent: "=")
        zi2.isHidden = true
        zi2.allowsKeyEquivalentWhenHidden = true
        view.addItem(withTitle: "Zoom Out", action: #selector(zoomOut), keyEquivalent: "-")
        view.addItem(.separator())
        let fs = view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fs.keyEquivalentModifierMask = [.command, .control]
        viewItem.submenu = view
        main.addItem(viewItem)

        let winItem = NSMenuItem()
        let win = NSMenu(title: "Window")
        win.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        win.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winItem.submenu = win
        main.addItem(winItem)
        NSApp.windowsMenu = win

        NSApp.mainMenu = main
    }

    @objc func reload() {
        if classicWindow == nil { openClassic(); return }
        if webView.url?.host == "127.0.0.1" { webView.reload() } else { Task { await connect() } }
    }
    @objc func hardReload() {
        if classicWindow == nil { openClassic(); return }
        if webView.url?.host == "127.0.0.1" { webView.reloadFromOrigin() } else { Task { await connect() } }
    }
    @objc func zoomIn() { guard let webView else { return }; webView.pageZoom = min(webView.pageZoom + 0.1, 3) }
    @objc func zoomOut() { guard let webView else { return }; webView.pageZoom = max(webView.pageZoom - 0.1, 0.5) }
    @objc func zoomReset() { webView?.pageZoom = 1 }
    @objc func openDataFolder() {
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        NSWorkspace.shared.open(dataDir)
    }
    @objc func saveNow() {
        webView?.evaluateJavaScript("window.__socratesSaveNow && window.__socratesSaveNow()") { _, _ in }
    }

    // Writes from StudyRecorder.js. Only plain relative paths inside dataDir are allowed.
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "socrates", message.frameInfo.isMainFrame,
              let host = message.frameInfo.securityOrigin.host as String?, host == "127.0.0.1" || host == "localhost",
              let body = message.body as? [String: Any], body["op"] as? String == "write",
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

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard webView?.url?.host == "127.0.0.1" else { return .terminateNow }
        webView?.evaluateJavaScript("window.__socratesSaveNow && window.__socratesSaveNow()") { _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { sender.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }

    @objc func openLog() { NSWorkspace.shared.open(URL(fileURLWithPath: logPath)) }
    @objc func showBridgeFolder() { NSWorkspace.shared.open(URL(fileURLWithPath: bridgeDirectory())) }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    // MARK: Navigation: keep the app on the bridge, send other links to the browser

    func isAppURL(_ url: URL) -> Bool {
        if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" { return true }
        return (url.host == "127.0.0.1" || url.host == "localhost") && (url.port ?? 80) == port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == "osr-app" { decisionHandler(.cancel); Task { await connect() }; return }
        if action.shouldPerformDownload { return decisionHandler(.download) }
        if action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
        if isAppURL(url) || url.scheme == nil { return decisionHandler(.allow) }
        if ["http", "https", "mailto"].contains(url.scheme ?? "") {
            NSWorkspace.shared.open(url)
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

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code == NSURLErrorCancelled || e.code == 102 { return }  // 102: frame load interrupted (downloads)
        showMessage("Couldn't reach the bridge", detail: e.localizedDescription, retry: true)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // target=_blank / window.open
    func webView(_ webView: WKWebView, createWebViewWith config: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if isAppURL(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    // MARK: Downloads (backups, exported decks)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        panel.beginSheetModal(for: window) { r in
            guard r == .OK, let url = panel.url else { return completionHandler(nil) }
            try? FileManager.default.removeItem(at: url)
            completionHandler(url)
        }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let a = NSAlert(); a.messageText = "Download failed"; a.informativeText = error.localizedDescription
        a.beginSheetModal(for: window)
    }

    // MARK: alert / confirm / prompt / file picker / microphone

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert(); a.messageText = prompt
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.window.initialFirstResponder = field
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith params: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = params.allowsMultipleSelection
        panel.canChooseDirectories = params.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }

    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "127.0.0.1" || origin.host == "localhost" ? .grant : .prompt)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
