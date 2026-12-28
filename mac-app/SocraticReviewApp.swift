// Socrates for Mac: opens directly into the bundled HTML app with the Socratic Bridge built in.
//
// Zero Node.js or external scripts required: CompanionServer (Bridge.swift) runs in-process on
// http://127.0.0.1:18765, serves the bundled HTML + WASM assets, auto-pairs this WebView, runs
// signed-in CLIs (Antigravity, Claude, Gemini, ChatGPT) with your normal credits, runs Apple Vision
// OCR (/api/ocr), and proxies AnkiConnect (/api/ankiconnect).
//
// Settings (optional, via `defaults write com.socraticreview.mac <key> <value>`):
//   Port  bridge port (default 18765)
//   LAN   bool: also listen on Wi-Fi / Tailscale for phone & iPad pairing

import AppKit
import WebKit
import UserNotifications

let appName = "Neurogenesis"
let dataDir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents/Socrates Study Data")
let logPath = "\(NSHomeDirectory())/Library/Logs/Socrates Bridge.log"
let defaults = UserDefaults.standard

let port: UInt16 = {
    let p = defaults.integer(forKey: "Port")
    return (p > 1024 && p < 65535) ? UInt16(p) : 18765
}()
let baseURL = URL(string: "http://127.0.0.1:\(port)/")!

func bridgeLog(_ line: String) {
    let text = ISO8601DateFormatter().string(from: Date()) + "  " + line + "\n"
    DispatchQueue.global(qos: .utility).async {
        if !FileManager.default.fileExists(atPath: logPath) { FileManager.default.createFile(atPath: logPath, contents: nil) }
        guard let h = FileHandle(forWritingAtPath: logPath) else { return }
        defer { try? h.close() }
        _ = try? h.seekToEnd(); try? h.write(contentsOf: Data(text.utf8))
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    var window: NSWindow!
    var webView: WKWebView!
    private var presented = false
    private var lanMenuItem: NSMenuItem?
    private var statusMenuItem: NSMenuItem?
    private var autoUpdateMenuItem: NSMenuItem?
    private var lanEnabled: Bool {
        get { defaults.bool(forKey: "LAN") }
        set { defaults.set(newValue, forKey: "LAN") }
    }

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()  // keeps IndexedDB collection & media between launches
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "Version/26.0 Safari/605.1.15 SocratesMac/2.0"

        // Study recorder: mirrors study activity to ~/Documents/Socrates Study Data.
        if let js = Bundle.main.url(forResource: "StudyRecorder", withExtension: "js").flatMap({ try? String(contentsOf: $0, encoding: .utf8) }) {
            config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        config.userContentController.add(self, name: "socrates")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "providerSetup")
        // Spoken answers (LiveSpeech.swift), only for the app's own page.
        let speech = SpeechBridge { [weak self] m in
            let o = m.frameInfo.securityOrigin
            return m.webView === self?.webView && o.protocol == "http" && o.host == "127.0.0.1" && o.port == Int(port)
        }
        config.userContentController.addScriptMessageHandler(speech, contentWorld: .page, name: "osrSpeech")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsMagnification = true
        webView.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) { webView.isInspectable = true }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = appName
        let seamlessOn = defaults.bool(forKey: "Seamless")
        window.titlebarAppearsTransparent = seamlessOn
        window.titleVisibility = seamlessOn ? .hidden : .visible
        window.isMovableByWindowBackground = seamlessOn
        window.minSize = NSSize(width: 420, height: 500)
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("SocraticReviewMain")
        // never taller or wider than the screen: the rating buttons would sit under the Dock
        if let room = (window.screen ?? NSScreen.main)?.visibleFrame,
           window.frame.width > room.width || window.frame.height > room.height {
            window.setFrame(NSRect(x: room.minX, y: room.minY, width: min(window.frame.width, room.width),
                                   height: min(window.frame.height, room.height)), display: false)
            window.center()
        }
        window.isReleasedWhenClosed = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.reveal() }
        Task { @MainActor [weak self] in
            guard let self else { return }
            await self.startBuiltInBridge()
            if let pairJS = self.autoPairScript() {
                self.webView.configuration.userContentController.addUserScript(WKUserScript(source: pairJS, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            }
            self.openAppPage()
            AppUpdater.shared.startSchedule { [weak self] info in
                self?.promptUpdate(info)
            }
        }
    }

    @MainActor private func startBuiltInBridge() async {
        var cfg = CompanionServer.Config()
        cfg.port = port
        cfg.lan = lanEnabled
        cfg.webDir = Bundle.main.resourceURL?.appendingPathComponent("web")
        cfg.page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web")
            ?? Bundle.main.url(forResource: "Socratic Review", withExtension: "html")
        cfg.log = bridgeLog
        do {
            try await CompanionServer.shared.start(cfg)
            bridgeLog("Built-in Socratic Bridge started on \(cfg.lan ? "0.0.0.0" : "127.0.0.1"):\(port)")
        } catch {
            bridgeLog("Built-in Socratic Bridge start note: \(error.localizedDescription)")
        }
        updateBridgeMenuStatus()
    }

    private func autoPairScript() -> String? {
        let token = CompanionServer.shared.localAppToken()
        guard let literal = try? JSONSerialization.data(withJSONObject: [token]) else { return nil }
        let arr = String(decoding: literal, as: UTF8.self)
        return "(function(){if(location.origin!=='http://127.0.0.1:\(port)')return;try{var t=\(arr)[0],k='osr.bridgeToken:'+location.origin;if(localStorage.getItem(k)!==t)localStorage.setItem(k,t);}catch(e){}})();"
    }

    private func reveal() {
        guard !presented else { return }
        presented = true
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func openAppPage() {
        if let file = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web"),
           let html = try? String(contentsOf: file, encoding: .utf8) {
            // Keep http://127.0.0.1:<port>/ origin for IndexedDB collection, WASM engine, and same-origin bridge APIs.
            webView.loadHTMLString(html, baseURL: baseURL)
            return
        }
        var req = URLRequest(url: baseURL)
        req.cachePolicy = .reloadRevalidatingCacheData
        webView.load(req)
    }

    private func updateBridgeMenuStatus() {
        let srv = CompanionServer.shared
        let label: String
        if srv.running {
            label = lanEnabled
                ? "Built-in Bridge: Running (Wi-Fi / Tailscale · :\(port))"
                : "Built-in Bridge: Running (Local · :\(port))"
        } else if let err = srv.failure {
            label = "Built-in Bridge: \(err)"
        } else {
            label = "Built-in Bridge: Using existing :\(port)"
        }
        statusMenuItem?.title = label
        lanMenuItem?.state = lanEnabled ? .on : .off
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
        reveal()
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: Menus

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(withTitle: "Check for Updates…", action: #selector(checkForUpdates), keyEquivalent: "")
        let autoUpd = NSMenuItem(title: "Automatically Check for Updates", action: #selector(toggleAutoCheck), keyEquivalent: "")
        autoUpd.state = AppUpdater.shared.autoCheckEnabled ? .on : .off
        autoUpdateMenuItem = autoUpd
        appMenu.addItem(autoUpd)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Open Study Data Folder", action: #selector(openDataFolder), keyEquivalent: "")
        appMenu.addItem(withTitle: "Save Study Data Now", action: #selector(saveNow), keyEquivalent: "s")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let bridgeItem = NSMenuItem()
        let bridgeMenu = NSMenu(title: "Bridge")
        let st = NSMenuItem(title: "Built-in Bridge", action: nil, keyEquivalent: "")
        st.isEnabled = false
        statusMenuItem = st
        bridgeMenu.addItem(st)
        bridgeMenu.addItem(.separator())
        let lanItem = NSMenuItem(title: "Allow Phone / iPad Access (Wi-Fi / Tailscale)", action: #selector(toggleLAN), keyEquivalent: "")
        lanItem.state = lanEnabled ? .on : .off
        lanMenuItem = lanItem
        bridgeMenu.addItem(lanItem)
        bridgeMenu.addItem(withTitle: "Pair Phone / iPad (Copy Code)…", action: #selector(copyPairingCode), keyEquivalent: "")
        bridgeMenu.addItem(.separator())
        bridgeMenu.addItem(withTitle: "Open in Web Browser", action: #selector(openInBrowser), keyEquivalent: "")
        bridgeMenu.addItem(withTitle: "Open Bridge Log", action: #selector(openLog), keyEquivalent: "")
        bridgeItem.submenu = bridgeMenu
        main.addItem(bridgeItem)
        updateBridgeMenuStatus()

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
        let hard = view.addItem(withTitle: "Reload from Built-in Bridge", action: #selector(hardReload), keyEquivalent: "r")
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

    @objc func toggleLAN() {
        lanEnabled.toggle()
        CompanionServer.shared.stop()
        Task { @MainActor [weak self] in await self?.startBuiltInBridge() }
    }

    @objc func toggleAutoCheck() {
        let next = !AppUpdater.shared.autoCheckEnabled
        AppUpdater.shared.autoCheckEnabled = next
        autoUpdateMenuItem?.state = next ? .on : .off
        if next {
            AppUpdater.shared.startSchedule { [weak self] info in self?.promptUpdate(info) }
        }
    }

    @objc func checkForUpdates() {
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let info = try await AppUpdater.shared.check(interactive: true)
                if info.available {
                    self.promptUpdate(info)
                } else {
                    let a = NSAlert()
                    a.messageText = "\(appName) is up to date"
                    let commit = AppUpdater.shared.currentCommit
                    a.informativeText = "Version \(AppUpdater.shared.currentVersion)" + (commit.isEmpty ? "" : " (\(commit))") + " matches the latest release (\(info.tag))."
                    a.addButton(withTitle: "OK")
                    a.addButton(withTitle: "Reinstall Latest…")
                    a.beginSheetModal(for: self.window) { r in
                        if r == .alertSecondButtonReturn { self.runInstall(info) }
                    }
                }
            } catch {
                let a = NSAlert()
                a.messageText = "Couldn't check for updates"
                a.informativeText = error.localizedDescription
                a.beginSheetModal(for: self.window, completionHandler: nil)
            }
        }
    }

    @MainActor private func promptUpdate(_ info: UpdateInfo) {
        reveal()
        let a = NSAlert()
        a.messageText = "Update available: \(info.title)"
        let preview = info.notes.split(separator: "\n").prefix(6).joined(separator: "\n")
        let sizeMB = info.assetSize > 0 ? String(format: "%.1f MB", Double(info.assetSize) / 1_048_576.0) : ""
        a.informativeText = "Release \(info.tag)" + (sizeMB.isEmpty ? "" : " (\(sizeMB))") + "\n\n" + preview
        a.addButton(withTitle: "Install & Relaunch")
        a.addButton(withTitle: "Later")
        a.addButton(withTitle: "Skip This Update")
        a.beginSheetModal(for: window) { [weak self] resp in
            if resp == .alertFirstButtonReturn {
                self?.runInstall(info)
            } else if resp == .alertThirdButtonReturn {
                AppUpdater.shared.skip(info)
            }
        }
    }

    @MainActor private func runInstall(_ info: UpdateInfo) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await AppUpdater.shared.install(info)
            } catch {
                let a = NSAlert()
                a.messageText = "Update failed"
                a.informativeText = error.localizedDescription
                a.beginSheetModal(for: self.window, completionHandler: nil)
            }
        }
    }

    @objc func copyPairingCode() {
        let code = CompanionServer.shared.newCode()
        let addr = CompanionServer.shared.sharedAddress() ?? baseURL.absoluteString
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(code, forType: .string)
        let a = NSAlert()
        a.messageText = "Pairing code copied: \(code)"
        a.informativeText = "Open \(addr) on your phone or iPad and enter \(code) within 10 minutes." +
            (lanEnabled ? "" : "\n\nTip: enable Bridge → Allow Phone / iPad Access so other devices on Wi-Fi or Tailscale can connect.")
        a.beginSheetModal(for: window)
    }

    @objc func openInBrowser() { NSWorkspace.shared.open(baseURL) }
    @objc func openLog() {
        if !FileManager.default.fileExists(atPath: logPath) { FileManager.default.createFile(atPath: logPath, contents: nil) }
        NSWorkspace.shared.open(URL(fileURLWithPath: logPath))
    }
    @objc func reload() { openAppPage() }
    @objc func hardReload() {
        var req = URLRequest(url: baseURL)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        webView.load(req)
    }
    @objc func zoomIn() { webView.pageZoom = min(webView.pageZoom + 0.1, 3) }
    @objc func zoomOut() { webView.pageZoom = max(webView.pageZoom - 0.1, 0.5) }
    @objc func zoomReset() { webView.pageZoom = 1 }
    @objc func openDataFolder() {
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        NSWorkspace.shared.open(dataDir)
    }
    @objc func saveNow() {
        webView.evaluateJavaScript("window.__socratesSaveNow && window.__socratesSaveNow()") { _, _ in }
    }

    // Only the local Mac window can request setup. Never take a command or URL from HTML.
    private var connecting = false
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.webView === webView, message.frameInfo.isMainFrame,
              origin.protocol == "http", origin.host == "127.0.0.1", origin.port == Int(port),
              let body = message.body as? [String:String], let id = body["provider"],
              let tool = MacProvider(rawValue:id) else {
            replyHandler(nil, "Unavailable outside this Mac app.")
            return
        }
        let server = CompanionServer.shared
        if body["action"] == "models" {
            Task { @MainActor in replyHandler(await server.modelChoices(tool), nil) }
            return
        }
        guard body["action"] == "connect", !connecting else {
            replyHandler(nil, "Finish the current connection first.")
            return
        }
        connecting = true
        Task { @MainActor in
            defer { connecting = false }
            var status = await server.authStatus(for:tool.account, refresh:true)
            if !status.installed {
                let prompt = NSAlert()
                prompt.messageText = "Install \(tool.title)?"
                prompt.informativeText = "\(appName) reaches your AI account through this free helper. Download and run the official installer from \(tool.source.host!) for your Mac account, then continue in your browser. The installer may update your shell settings."
                prompt.addButton(withTitle:"Install and continue")
                prompt.addButton(withTitle:"Cancel")
                guard await prompt.beginSheetModal(for:window) == .alertFirstButtonReturn else {
                    replyHandler(false,nil)
                    return
                }
                do {
                    try await server.installCLI(tool)
                    status = await server.authStatus(for:tool.account,refresh:true)
                } catch {
                    replyHandler(nil,"Couldn’t install \(tool.title). Check your internet connection and try again.")
                    return
                }
                guard status.installed else {
                    replyHandler(nil,"Setup finished but \(tool.title) couldn’t be found. Restart the app and try again.")
                    return
                }
            }
            if !status.signedIn {
                do { status = try await server.signIn(provider:tool.account) }
                catch { status = await server.authStatus(for:tool.account,refresh:true) }
            }
            if status.signedIn { replyHandler(true,nil) }
            else { replyHandler(nil,"\(tool.title) sign-in didn’t finish. Click the provider to retry.") }
        }
    }

    // Writes from StudyRecorder.js, WASM engine loader, ready signal, and Mac study reminders.
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "socrates", message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "http", message.frameInfo.securityOrigin.port == Int(port),
              message.frameInfo.securityOrigin.host == "127.0.0.1",
              let body = message.body as? [String: Any] else { return }
        let op = body["op"] as? String ?? ""
        if op == "appIcon" {
            guard let raw = body["png"] as? String, raw.utf8.count <= 512000,
                  let data = Data(base64Encoded: raw),
                  let bitmap = NSBitmapImageRep(data: data), bitmap.pixelsWide == 512,
                  bitmap.pixelsHigh == 512 else { return }
            let image = NSImage(size: NSSize(width: 512, height: 512))
            image.lockFocus()
            bitmap.draw(in: NSRect(x: 50, y: 50, width: 412, height: 412))
            image.unlockFocus()
            NSApp.applicationIconImage = image
            return
        }
        if op == "ready" { reveal(); return }
        if op == "seamless" {
            let on = (body["enabled"] as? Bool) ?? false
            defaults.set(on, forKey: "Seamless")
            DispatchQueue.main.async {
                self.window.titlebarAppearsTransparent = on
                self.window.titleVisibility = on ? .hidden : .visible
                self.window.isMovableByWindowBackground = on
            }
            return
        }
        if op == "status", let st = body["status"] as? [String: Any] {
            updateMacReminders(st)
            return
        }
        if op == "engine" {
            let file = Bundle.main.url(forResource: "colpkg.wasm", withExtension: "js", subdirectory: "web/js")
            let script = file.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
            webView.evaluateJavaScript(script + "\nwindow.dispatchEvent(new Event('osr-engine'));")
            return
        }
        guard op == "write",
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

    private func updateMacReminders(_ st: [String: Any]) {
        let due = (st["due"] as? Int) ?? 0
        let enabled = (st["reminders"] as? Bool) ?? false
        let hour = min(23, max(0, (st["reminderHour"] as? Int) ?? 17))
        DispatchQueue.main.async {
            NSApp.dockTile.badgeLabel = enabled && due > 0 ? "\(due)" : nil
        }
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["socrates.mac.daily"])
        guard enabled, due > 0 else { return }
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = "Time to study"
            content.body = due == 1 ? "1 card is due for review today." : "\(due) cards are due for review today."
            content.sound = .default
            var comps = DateComponents(); comps.hour = hour; comps.minute = 0
            let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: true)
            center.add(UNNotificationRequest(identifier: "socrates.mac.daily", content: content, trigger: trigger))
        }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard webView?.url?.host == "127.0.0.1" else {
            CompanionServer.shared.stop()
            return .terminateNow
        }
        // AppKit waits for terminateLater in a modal run loop. A main-queue
        // callback can stall there, leaving the old bridge listening forever.
        let finish = Timer(timeInterval: 5, repeats: false) { _ in
            CompanionServer.shared.stop()
            sender.reply(toApplicationShouldTerminate: true)
        }
        RunLoop.main.add(finish, forMode: .modalPanel)
        RunLoop.main.add(finish, forMode: .default)
        webView.evaluateJavaScript("window.__socratesSaveNow && window.__socratesSaveNow()") { _, _ in
            // Allow the study recorder's posted messages to drain before exit.
            finish.fireDate = Date().addingTimeInterval(0.6)
        }
        return .terminateLater
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    // MARK: Navigation: keep app URLs in WebView, send external links to default browser

    func isAppURL(_ url: URL) -> Bool {
        if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" { return true }
        return (url.host == "127.0.0.1" || url.host == "localhost") && UInt16(url.port ?? 80) == port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == "osr-app" { decisionHandler(.cancel); openAppPage(); return }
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
        if e.code == NSURLErrorCancelled || e.code == 102 { return }
        showMessage("Couldn't open \(appName)", detail: e.localizedDescription, retry: true)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { openAppPage() }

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
