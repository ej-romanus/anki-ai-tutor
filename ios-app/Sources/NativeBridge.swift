// Built-in mode: the Socratic Review page ships inside the app and runs with no server.
//
// - PageSchemeHandler serves the page from the app bundle at socrates://app/ (plus the
//   two small pages that carry your saved data over from the server version).
// - NativeBridge answers the page's window.webkit.messageHandlers.socratesNative calls
//   (see anki-socratic/companion/build/src/native_app.js):
//     http    a request to an AI provider's own host, without CORS. Swift adds that
//             provider's API key from the Keychain; the page never sees it.
//     keys    save / clear an API key, and which providers have one
//     ankimcp AnkiMCP status / connect / disconnect / rpc (AnkiMcpAuth.swift). The sign-in
//             sheet, the tokens and the Authorization header all stay in Swift.
//     chatgpt "Continue with ChatGPT" status / connect / disconnect (ChatGptAuth.swift); an http
//             request with key "chatgpt-plan" then runs on the person's ChatGPT plan.
// - LegacyDataMigration copies the cards and settings the app saved while it opened the
//   page from the server (the Tailscale VM) into the built-in page, once.

import AuthenticationServices
import CryptoKit
import SafariServices
import Security
import UIKit
import WebKit

let pageScheme = "socrates"
let pageURL = URL(string: "socrates://app/")!

// MARK: - Keychain

enum Keychain {
    static func set(_ value: String?, service: String, account: String) -> Bool {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: service,
                                   kSecAttrAccount as String: account]
        guard let value, !value.isEmpty else {
            let status = SecItemDelete(base as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
        let update = [kSecValueData as String: Data(value.utf8)]
        let status = SecItemUpdate(base as CFDictionary, update as CFDictionary)
        guard status == errSecItemNotFound else { return status == errSecSuccess }
        var add = base
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }

    static func get(service: String, account: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account,
                                kSecReturnData as String: true,
                                kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
}

// MARK: - The page, served from the app bundle

final class PageSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        var data: Data?
        var mime = "text/html"
        if path == "/index.html" {
            data = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web").flatMap { try? Data(contentsOf: $0) }
            if data == nil {
                data = Data("<!doctype html><meta charset=utf-8><p style='font:17px -apple-system;padding:40px'>This build of Neurogenesis has no built-in page. Turn on Settings &gt; Neurogenesis &gt; Use a server.</p>".utf8)
            }
        } else if path == "/js/colpkg.wasm.js" {
            data = Bundle.main.url(forResource: "colpkg.wasm", withExtension: "js", subdirectory: "web/js").flatMap { try? Data(contentsOf: $0) }
            mime = "application/javascript"
        } else if path.hasPrefix("/oni/") || path.hasPrefix("/assets/") {
            // The page's content-hashed scripts (web/assets) and the Onigiri art,
            // add-on scripts and game files it loads from web/oni.
            let rel = String(path.dropFirst())
            let parts = rel.split(separator: "/")
            if !parts.contains(where: { $0 == ".." || $0 == "." || $0.hasPrefix(".") }),
               let root = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true) {
                let file = root.appendingPathComponent(rel)
                if file.standardizedFileURL.path.hasPrefix(root.standardizedFileURL.path + "/") {
                    data = try? Data(contentsOf: file)
                    mime = Self.mime(for: file.pathExtension)
                }
            }
        } else if path == "/__migrate.html" {
            data = Data(LegacyDataMigration.restorePage.utf8)
        } else if path.hasPrefix("/__migrate/"), path.hasSuffix(".json") {
            let name = String(path.dropFirst("/__migrate/".count))
            if !name.contains("/"), !name.hasPrefix(".") {
                data = try? Data(contentsOf: LegacyDataMigration.dir.appendingPathComponent(name))
                mime = "application/json"
            }
        }
        guard let body = data else {
            let r = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
            task.didReceive(r)
            task.didReceive(Data("Not found".utf8))
            return task.didFinish()
        }
        let r = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                headerFields: ["Content-Type": mime.hasPrefix("text/") || mime.hasSuffix("javascript") || mime.hasSuffix("json") ? mime + "; charset=utf-8" : mime,
                                               "Content-Length": String(body.count),
                                               "Cache-Control": "no-store"])!
        task.didReceive(r)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    static func mime(for ext: String) -> String {
        switch ext.lowercased() {
        case "js", "mjs": return "application/javascript"
        case "css": return "text/css"
        case "json": return "application/json"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "svg": return "image/svg+xml"
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "ogg": return "audio/ogg"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "html", "htm": return "text/html"
        default: return "application/octet-stream"
        }
    }
}

// MARK: - The page's requests

final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply, ASWebAuthenticationPresentationContextProviding, SFSafariViewControllerDelegate {
    weak var controller: UIViewController?
    private var authSession: ASWebAuthenticationSession?

    static let keyService = "com.socraticreview.ios.apikeys"
    static let secretService = "com.socraticreview.ios.secrets"
    static let providers = ["claude", "gemini", "chatgpt"]
    static let providerNames = ["claude": "Claude", "gemini": "Gemini", "chatgpt": "ChatGPT"]
    /// Where each provider's key may be sent, and how.
    static let providerHosts = ["claude": "api.anthropic.com",
                                "gemini": "generativelanguage.googleapis.com",
                                "chatgpt": "api.openai.com"]
    /// AnkiMCP sign-in and tunnel calls; made on first use, on the main actor.
    @MainActor private lazy var ankiWeb = AnkiWebAccount()
    @MainActor private var mcpAuth: AnkiMcpAuth?
    @MainActor private lazy var chatGpt = ChatGptAuth(
        read: { Keychain.get(service: Self.secretService, account: "chatgpt-plan") },
        write: { Keychain.set($0, service: Self.secretService, account: "chatgpt-plan") })
    @MainActor private var chatGptSheet: SFSafariViewController?
    @MainActor private var chatGptClosed: (() -> Void)?

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == pageScheme,
              message.frameInfo.securityOrigin.host == pageURL.host,
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return replyHandler(nil, "Not allowed")
        }
        let reply: ([String: Any]) -> Void = { r in DispatchQueue.main.async { replyHandler(r, nil) } }
        switch op {
        case "shortcut": Task { @MainActor in self.shortcut(body,reply:reply) }
        case "installShortcut": Task { @MainActor in self.installShortcut(body,reply:reply) }
        case "openShortcuts": Task { @MainActor in
            let opened = await UIApplication.shared.open(URL(string:"shortcuts://")!,options:[:])
            reply(opened ? [:] : ["error":"Install Apple Shortcuts first."])
        }
        case "openGemini": Task { @MainActor in
            guard let prompt = body["prompt"] as? String, !prompt.isEmpty else { reply(["error":"Empty prompt."]); return }
            UIPasteboard.general.setItems([["public.utf8-plain-text":prompt]], options:[.localOnly:true,.expirationDate:Date().addingTimeInterval(300)])
            let opened = await UIApplication.shared.open(URL(string:"https://gemini.google.com/app")!,options:[:])
            reply(opened ? [:] : ["error":"Prompt copied. Open Gemini and paste it."])
        }
        case "http": http(body, reply)
        case "chatgpt": Task { @MainActor in reply(await self.chatgpt(body)) }
        case "keys": keys(body, reply)
        case "ankiweb": Task { @MainActor in reply(await self.ankiWeb.handle(body, controller:self.controller)) }
        case "ankimcp": Task { @MainActor in reply(await self.ankimcp(body)) }
        default: replyHandler(nil, "Unknown request")
        }
    }

    // iOS controls the import confirmation. Only offer signed files shipped with the app.
    @MainActor private var shortcutDocument: UIDocumentInteractionController?

    @MainActor private func installShortcut(_ body:[String:Any], reply:@escaping ([String:Any])->Void) {
        guard let provider = body["provider"] as? String, let name = TutorShortcut.names[provider],
              let file = Bundle.main.url(forResource:name, withExtension:"shortcut", subdirectory:"TutorShortcuts"),
              let host = controller, host.presentedViewController == nil else {
            reply(["error":"Couldn’t open the bundled shortcut. Close any other sheet and try again."])
            return
        }
        let anchor = CGRect(x:host.view.bounds.midX, y:host.view.bounds.midY, width:1, height:1)
        if body["save"] as? Bool != true {
            let document = UIDocumentInteractionController(url:file)
            shortcutDocument = document
            if document.presentOpenInMenu(from:anchor, in:host.view, animated:true) {
                reply([:])
                return
            }
        }
        let share = UIActivityViewController(activityItems:[file],applicationActivities:nil)
        share.popoverPresentationController?.sourceView = host.view
        share.popoverPresentationController?.sourceRect = anchor
        host.present(share,animated:true)
        reply([:])
    }

    @MainActor private var pendingShortcut: (request:TutorShortcut, id:String, reply:([String:Any])->Void)?

    @MainActor private func finishShortcut(_ token:String, _ result:[String:String]) {
        guard let pending = pendingShortcut, pending.request.token == token else { return }
        pendingShortcut = nil
        pending.reply(result)
    }

    @MainActor func receiveShortcut(_ url:URL) {
        guard let request = pendingShortcut?.request, let response = request.receive(url) else { return }
        finishShortcut(request.token,response)
    }

    @MainActor private func shortcut(_ body:[String:Any], reply:@escaping ([String:Any])->Void) {
        guard let id = body["id"] as? String else { reply(["error":"Missing request ID."]); return }
        if body["cancel"] as? Bool == true {
            if let pending = pendingShortcut, pending.id == id {
                finishShortcut(pending.request.token, ["cancelled":"yes"])
            }
            reply([:])
            return
        }
        guard pendingShortcut == nil else { reply(["error":"Finish the current shortcut first."]); return }
        guard let provider = body["provider"] as? String, let prompt = body["prompt"] as? String,
              let request = TutorShortcut(provider:provider,prompt:prompt) else {
            reply(["error":"The prompt is too large for Shortcuts. Try a smaller selection."])
            return
        }
        pendingShortcut = (request,id,reply)
        let token = request.token
        UIApplication.shared.open(request.url, options:[:]) { [weak self] opened in
            if !opened { self?.finishShortcut(token,["error":"Couldn’t open Shortcuts. Check that it’s installed."]) }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+180) { [weak self] in
            self?.finishShortcut(token,["error":"Shortcut timed out. Check its output and try again."])
        }
    }

    // MARK: http

    private func http(_ b: [String: Any], _ reply: @escaping ([String: Any]) -> Void) {
        if b["key"] as? String == "chatgpt-plan" {
            Task { @MainActor in reply(await self.chatGptRequest(b)) }
            return
        }
        guard let s = b["url"] as? String, let url = URL(string: s), url.scheme == "https", let host = url.host else {
            return reply(["error": "Only https requests are allowed."])
        }
        // Every request goes to an AI provider with that provider's key; AnkiMCP goes through
        // the ankimcp op, so the page never handles a sign-in token.
        guard let provider = b["key"] as? String, let allowed = Self.providerHosts[provider], host == allowed else {
            return reply(["error": "This app doesn't send requests to \(host)."])
        }
        var req = URLRequest(url: url)
        req.httpMethod = (b["method"] as? String) ?? "GET"
        req.timeoutInterval = TimeInterval((b["timeout"] as? NSNumber)?.doubleValue ?? 120)
        for (k, v) in (b["headers"] as? [String: Any]) ?? [:] {
            let lk = k.lowercased()
            if ["x-api-key", "x-goog-api-key", "authorization", "cookie", "host"].contains(lk) { continue }
            req.setValue("\(v)", forHTTPHeaderField: k)
        }
        if let body = b["body"] as? String { req.httpBody = Data(body.utf8) }
        guard let key = Keychain.get(service: Self.keyService, account: provider), !key.isEmpty else {
            let name = Self.providerNames[provider] ?? provider
            return reply(["error": "No \(name) API key saved on this iPad yet. Add one in Settings \u{203A} AI \u{203A} API keys."])
        }
        switch provider {
        case "claude": req.setValue(key, forHTTPHeaderField: "x-api-key")
        case "gemini": req.setValue(key, forHTTPHeaderField: "x-goog-api-key")
        default: req.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        }
        URLSession.shared.dataTask(with: req) { data, resp, err in
            guard let http = resp as? HTTPURLResponse else {
                return reply(["error": err?.localizedDescription ?? "No answer from \(host)."])
            }
            var headers: [String: String] = [:]
            for (k, v) in http.allHeaderFields { headers["\(k)".lowercased()] = "\(v)" }
            let text = data.map { String(decoding: $0, as: UTF8.self) } ?? ""
            reply(["status": http.statusCode, "headers": headers, "body": text])
        }.resume()
    }

    // MARK: keys and secrets

    private func keys(_ b: [String: Any], _ reply: @escaping ([String: Any]) -> Void) {
        let action = b["action"] as? String ?? "status"
        if action == "status" {
            var have: [String: Bool] = [:]
            for p in Self.providers { have[p] = !(Keychain.get(service: Self.keyService, account: p) ?? "").isEmpty }
            return reply(["providers": have])
        }
        guard let p = b["provider"] as? String, Self.providers.contains(p) else { return reply(["error": "Unknown provider."]) }
        let value = action == "set" ? (b["key"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) : nil
        if action == "set", (value ?? "").isEmpty { return reply(["error": "The key is empty."]) }
        reply(Keychain.set(value, service: Self.keyService, account: p) ? ["ok": true] : ["error": "Couldn't save the key in the Keychain."])
    }

    // MARK: Continue with ChatGPT (tokens never reach the page)

    @MainActor
    private func chatgpt(_ b: [String: Any]) async -> [String: Any] {
        do {
            switch b["action"] as? String ?? "status" {
            case "status":
                return chatGpt.status
            case "disconnect":
                return ["connected": false, "revoked": try await chatGpt.disconnect()]
            case "connect":
                // Keeps the sign-in alive through a short trip to another app, for a code say.
                var background = UIBackgroundTaskIdentifier.invalid
                let end = {
                    if background != .invalid { UIApplication.shared.endBackgroundTask(background) }
                    background = .invalid
                }
                background = UIApplication.shared.beginBackgroundTask(expirationHandler: end)
                defer { end() }
                let ok = try await chatGpt.connect(present: { url, closed in
                    guard let host = self.controller, host.presentedViewController == nil else { return false }
                    let sheet = SFSafariViewController(url: url)
                    sheet.dismissButtonStyle = .cancel
                    sheet.delegate = self
                    // Full screen: no swipe-down that would close it without telling the delegate.
                    sheet.modalPresentationStyle = .fullScreen
                    self.chatGptSheet = sheet
                    self.chatGptClosed = closed
                    host.present(sheet, animated: true)
                    return true
                }, dismiss: {
                    self.chatGptSheet?.dismiss(animated: true)
                    self.chatGptSheet = nil
                    self.chatGptClosed = nil
                })
                return ok ? chatGpt.status : ["cancelled": true]
            default:
                return ["error": "Unknown ChatGPT request."]
            }
        } catch {
            return ["error": error.localizedDescription]
        }
    }

    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        Task { @MainActor in self.chatGptClosed?() }
    }

    @MainActor
    private func chatGptRequest(_ b: [String: Any]) async -> [String: Any] {
        guard let s = b["url"] as? String, let url = URL(string: s) else { return ["error": "No address."] }
        do {
            return try await chatGpt.request(method: b["method"] as? String ?? "GET", url: url, body: b["body"] as? String,
                                             timeout: (b["timeout"] as? NSNumber)?.doubleValue ?? 120)
        } catch {
            return ["error": error.localizedDescription]
        }
    }

    // MARK: AnkiMCP (tokens never reach the page)

    @MainActor
    private func ankimcp(_ b: [String: Any]) async -> [String: Any] {
        let auth = mcpAuth ?? AnkiMcpAuth()
        mcpAuth = auth
        do {
            switch b["action"] as? String ?? "status" {
            case "status":
                return ["connected": auth.connected]
            case "disconnect":
                auth.disconnect()
                return ["ok": true]
            case "connect":
                let ok = try await auth.connect(inApp: b["inApp"] as? Bool ?? false) { args in
                    await withCheckedContinuation { (cont: CheckedContinuation<[String: Any], Never>) in
                        self.oauth(args) { cont.resume(returning: $0) }
                    }
                }
                return ok ? ["connected": true] : ["cancelled": true, "redirect": auth.redirectKind]
            case "rpc":
                guard let body = b["body"] as? String else { return ["error": "No request."] }
                let timeout = (b["timeout"] as? NSNumber)?.doubleValue ?? 60
                return try await auth.rpc(body: body, sessionId: b["session"] as? String, timeout: timeout)
            default:
                return ["error": "Unknown AnkiMCP request."]
            }
        } catch let e as AnkiMcpError {
            return ["error": e.message, "needsLogin": e.needsLogin]
        } catch {
            return ["error": error.localizedDescription]
        }
    }

    // MARK: oauth (PKCE)

    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private static func random(_ n: Int) -> Data {
        var b = [UInt8](repeating: 0, count: n)
        _ = SecRandomCopyBytes(kSecRandomDefault, n, &b)
        return Data(b)
    }

    /// Shows the ankimcp.ai sign-in sheet (PKCE) and hands back the code and verifier to
    /// AnkiMcpAuth on the main thread. Never answers the page directly.
    private func oauth(_ b: [String: Any], _ reply: @escaping ([String: Any]) -> Void) {
        guard let authorize = b["authorizeUrl"] as? String, var comps = URLComponents(string: authorize),
              comps.scheme == "https", comps.host == "auth.ankimcp.ai",
              let clientId = b["clientId"] as? String, let redirect = b["redirectUri"] as? String,
              let redirectURL = URL(string: redirect), let redirectScheme = redirectURL.scheme else {
            return reply(["error": "Sign-in details are missing."])
        }
        let verifier = Self.b64url(Self.random(32))
        let challenge = Self.b64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        let state = Self.b64url(Self.random(16))
        comps.queryItems = (comps.queryItems ?? []) + [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirect),
            URLQueryItem(name: "scope", value: b["scope"] as? String ?? "openid"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "resource", value: b["resource"] as? String),
        ]
        guard let url = comps.url else { return reply(["error": "Couldn't build the sign-in address."]) }

        let finish: (URL?) -> Void = { cb in
            guard let cb = cb, let items = URLComponents(url: cb, resolvingAgainstBaseURL: false)?.queryItems else {
                return reply(["cancelled": true])
            }
            func q(_ n: String) -> String? { items.first(where: { $0.name == n })?.value }
            if let e = q("error") { return reply(["error": "AnkiMCP sign-in: " + (q("error_description") ?? e)]) }
            guard q("state") == state, let code = q("code") else { return reply(["error": "AnkiMCP sign-in didn't return a valid code."]) }
            reply(["code": code, "verifier": verifier])
        }

        if redirectScheme == "http" || redirectScheme == "https" {
            // Fallback when ankimcp.ai won't accept the app's own address: sign in inside the
            // app and stop at the loopback address to read the code.
            let sheet = SignInSheet(start: url, redirectPrefix: redirect, done: finish)
            let nav = UINavigationController(rootViewController: sheet)
            controller?.present(nav, animated: true)
            return
        }
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: redirectScheme) { cb, err in
            self.authSession = nil
            if let err = err as? ASWebAuthenticationSessionError, err.code == .canceledLogin { return reply(["cancelled": true]) }
            if let err = err { return reply(["error": err.localizedDescription]) }
            finish(cb)
        }
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = false
        authSession = session
        if !session.start() { authSession = nil; reply(["error": "Couldn't open the sign-in sheet."]) }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        controller?.view.window ?? ASPresentationAnchor()
    }
}

/// An in-app sign-in page that stops at the redirect address and hands back that URL.
final class SignInSheet: UIViewController, WKNavigationDelegate {
    private let start: URL
    private let redirectPrefix: String
    private var done: ((URL?) -> Void)?

    init(start: URL, redirectPrefix: String, done: @escaping (URL?) -> Void) {
        self.start = start
        self.redirectPrefix = redirectPrefix
        self.done = done
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Connect AnkiMCP"
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        view.addSubview(web)
        web.load(URLRequest(url: start))
    }

    private func finish(_ url: URL?) {
        let d = done
        done = nil
        dismiss(animated: true) { d?(url) }
    }
    @objc private func cancel() { finish(nil) }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if let d = done { done = nil; d(nil) }  // swiped down
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = action.request.url, u.absoluteString.hasPrefix(redirectPrefix) {
            decisionHandler(.cancel)
            return finish(u)
        }
        decisionHandler(.allow)
    }
}

// MARK: - Carry saved data over from the server version

/// The app used to open the page from the server, so the cards and settings it saved
/// belong to the server's address. Once, before the built-in page first opens:
///   1. a tiny page loaded with the server as its base URL (no network needed) reads that
///      saved data (localStorage, and the images and sounds kept in IndexedDB) and hands
///      it to the app, which writes it to Application Support/migration/;
///   2. socrates://app/__migrate.html writes it into the built-in page's storage, unless
///      the built-in page already has a collection of its own;
///   3. the files are deleted and the app opens normally.
/// The server copy is left as it was, so turning "Use a server" back on still finds it.
final class LegacyDataMigration: NSObject, WKScriptMessageHandlerWithReply {
    static let doneKey = "MigratedServerData"
    static var dir: URL {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("migration")
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    static var needed: Bool { !UserDefaults.standard.bool(forKey: doneKey) }

    private var mediaFiles = 0
    private var run = 0
    /// Called once: ok is true when the data was copied (or there was none to copy).
    private var onFinished: ((Bool, String) -> Void)?
    private weak var webView: WKWebView?
    private var source: URL?

    func start(in webView: WKWebView, from server: URL, finished: @escaping (Bool, String) -> Void) {
        self.webView = webView
        self.source = server
        onFinished = finished
        mediaFiles = 0
        try? FileManager.default.removeItem(at: Self.dir)
        webView.loadHTMLString(Self.exportPage, baseURL: server)
        // Never leave the app stuck on "Moving your cards": give up after 3 minutes.
        run += 1
        let thisRun = run
        DispatchQueue.main.asyncAfter(deadline: .now() + 180) { [weak self] in
            if let self = self, self.run == thisRun, self.onFinished != nil { self.complete(false, "It took too long.") }
        }
    }

    /// The load of the export page failed: open the app without carrying anything over.
    func abandon(_ why: String) { if onFinished != nil { complete(false, why) } }

    /// Only a copy that worked (or found nothing to copy) is marked done; after a failure
    /// the app asks whether to try again, so the built-in page never quietly starts empty.
    private func complete(_ ok: Bool, _ note: String) {
        NSLog("Socrates migration: \(ok ? "done" : "failed"): \(note)")
        if ok { UserDefaults.standard.set(true, forKey: Self.doneKey) }
        try? FileManager.default.removeItem(at: Self.dir)
        run += 1
        let f = onFinished
        onFinished = nil
        f?(ok, note)
    }

    /// The person chose to open the built-in page without their server data.
    static func skip() { UserDefaults.standard.set(true, forKey: doneKey) }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, onFinished != nil, let b = message.body as? [String: Any],
              let kind = b["kind"] as? String else { return replyHandler(nil, "Not expected") }
        let origin = message.frameInfo.securityOrigin
        let fromServer = origin.host == source?.host
        let fromPage = origin.protocol == pageScheme
        switch kind {
        case "ls" where fromServer:
            let count = (b["count"] as? NSNumber)?.intValue ?? 0
            if count == 0 { replyHandler(["stop": true], nil); return complete(true, "nothing saved under the server address") }
            // A copy that didn't save must stop the move: carrying on would mark it done with
            // your data left behind.
            do { try Data(((b["data"] as? String) ?? "{}").utf8).write(to: Self.dir.appendingPathComponent("ls.json"), options: .atomic) }
            catch { replyHandler(["stop": true], nil); return complete(false, "Couldn't save your data on this device: \(error.localizedDescription)") }
            replyHandler(["ok": true], nil)
        case "media" where fromServer:
            do { try Data(((b["data"] as? String) ?? "[]").utf8).write(to: Self.dir.appendingPathComponent("media-\(mediaFiles).json"), options: .atomic) }
            catch { replyHandler(["stop": true], nil); return complete(false, "Couldn't save your images on this device: \(error.localizedDescription)") }
            mediaFiles += 1
            replyHandler(["ok": true], nil)
        case "done" where fromServer:
            replyHandler(["ok": true], nil)
            var c = URLComponents(url: pageURL.appendingPathComponent("__migrate.html"), resolvingAgainstBaseURL: false)!
            c.queryItems = [URLQueryItem(name: "media", value: String(mediaFiles))]
            webView?.load(URLRequest(url: c.url!))
        case "restored" where fromPage:
            replyHandler(["ok": true], nil)
            complete(true, (b["message"] as? String) ?? "")
        case "error" where fromServer, "restoreError" where fromPage:
            replyHandler(["ok": true], nil)
            complete(false, (b["message"] as? String) ?? kind)
        default:
            replyHandler(nil, "Not expected")
        }
    }

    static let exportPage = """
    <!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
    <style>:root{color-scheme:light dark}body{font:15px -apple-system,system-ui;display:grid;place-items:center;height:100vh;margin:0;opacity:.7}</style>
    <p>Moving your cards into the app\u{2026}</p>
    <script>
    (async function () {
      var h = window.webkit.messageHandlers.socratesMigrate;
      try {
        var ls = {};
        for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
        var r = await h.postMessage({ kind: "ls", data: JSON.stringify(ls), count: localStorage.length });
        if (r && r.stop) return;
        // Only open the media database if it exists: opening a missing one would create it empty.
        var names = indexedDB.databases ? (await indexedDB.databases()).map(function (d) { return d.name; }) : [];
        if (names.indexOf("osr-media") >= 0) {
          var db = await new Promise(function (res) { var rq = indexedDB.open("osr-media"); rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { res(null); }; });
          if (db && db.objectStoreNames.contains("m")) {
            var all = await new Promise(function (res) {
              var out = [], tx = db.transaction("m"), cur = tx.objectStore("m").openCursor();
              cur.onsuccess = function () { var c = cur.result; if (c) { out.push([c.key, c.value]); c.continue(); } else res(out); };
              cur.onerror = function () { res(out); };
            });
            var batch = [], size = 0;
            for (var j = 0; j < all.length; j++) {
              batch.push(all[j]); size += String(all[j][1]).length;
              if (size > 4000000) { await h.postMessage({ kind: "media", data: JSON.stringify(batch) }); batch = []; size = 0; }
            }
            if (batch.length) await h.postMessage({ kind: "media", data: JSON.stringify(batch) });
          }
        }
        await h.postMessage({ kind: "done" });
      } catch (e) { h.postMessage({ kind: "error", message: String(e && e.message || e) }); }
    })();
    </script>
    """

    static let restorePage = """
    <!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
    <style>:root{color-scheme:light dark}body{font:15px -apple-system,system-ui;display:grid;place-items:center;height:100vh;margin:0;opacity:.7}</style>
    <p>Moving your cards into the app\u{2026}</p>
    <script>
    (async function () {
      var h = window.webkit.messageHandlers.socratesMigrate;
      try {
        var mine = localStorage.getItem("osr-col-v1:docs") || localStorage.getItem("osr-col-v1");
        if (mine) return h.postMessage({ kind: "restored", message: "the built-in page already has its own collection; left as it is" });
        var ls = await (await fetch("/__migrate/ls.json", { cache: "no-store" })).json();
        // The collection's index goes in last and anything written comes out again on a
        // failure (such as the storage quota), so a half copy never looks like a collection.
        var keys = Object.keys(ls).sort(function (a, b) { return (a === "osr-col-v1:docs" || a === "osr-col-v1") - (b === "osr-col-v1:docs" || b === "osr-col-v1"); });
        var written = [];
        try {
          keys.forEach(function (k) { localStorage.setItem(k, ls[k]); written.push(k); });
        } catch (e) {
          written.forEach(function (k) { try { localStorage.removeItem(k); } catch (x) {} });
          throw e;
        }
        var n = Number(new URLSearchParams(location.search).get("media") || 0), moved = 0;
        if (n) {
          var db = await new Promise(function (res, rej) {
            var rq = indexedDB.open("osr-media", 1);
            rq.onupgradeneeded = function () { if (!rq.result.objectStoreNames.contains("m")) rq.result.createObjectStore("m"); };
            rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); };
          });
          for (var i = 0; i < n; i++) {
            var items = await (await fetch("/__migrate/media-" + i + ".json", { cache: "no-store" })).json();
            await new Promise(function (res) {
              var tx = db.transaction("m", "readwrite"), st = tx.objectStore("m");
              items.forEach(function (kv) { st.put(kv[1], kv[0]); moved++; });
              tx.oncomplete = res; tx.onerror = res; tx.onabort = res;
            });
          }
        }
        h.postMessage({ kind: "restored", message: Object.keys(ls).length + " saved items, " + moved + " media files" });
      } catch (e) { h.postMessage({ kind: "restoreError", message: String(e && e.message || e) }); }
    })();
    </script>
    """
}
