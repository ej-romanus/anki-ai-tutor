// AnkiMCP sign-in and tunnel calls, done entirely in Swift.
//
// The page used to read the AnkiMCP OAuth tokens out of the Keychain and send them itself, so
// any script running in the page (a card's own JavaScript, say) could read them. Now the tokens
// never leave this file: the page asks for a sign-in, a sign-out, the status, or a JSON-RPC call
// to the tunnel, and Swift adds the Authorization header, refreshes the token and keeps it in the
// Keychain. The saved sign-in keeps the same Keychain item and JSON shape as before, so an
// existing sign-in carries over.

import Foundation

struct AnkiMcpError: LocalizedError {
    let message: String
    var needsLogin = false
    var errorDescription: String? { message }
}

@MainActor
final class AnkiMcpAuth {
    static let mcpURL = URL(string: "https://tunnel.ankimcp.ai/mcp")!
    static let issuer = "https://auth.ankimcp.ai/realms/ankimcp"
    static let scope = "openid profile email tunnel-mcp"
    static let clientName = "Socrates iPad app"
    // The system sign-in sheet returns to the app through this address. If ankimcp.ai refuses
    // it, sign-in falls back to a sheet inside the app that stops at the loopback address.
    static let appRedirect = "com.socraticreview.ios:/ankimcp/callback"
    static let loopbackRedirect = "http://127.0.0.1:53682/ankimcp/callback"
    static let keychainService = NativeBridge.secretService
    static let keychainAccount = "ankimcp"

    private var store: [String: Any]?
    private var oidc: [String: Any]?
    private var refreshing: Task<String, Error>?
    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.urlCache = nil
        return URLSession(configuration: c)
    }()

    // MARK: store

    private func load() -> [String: Any] {
        if let s = store { return s }
        let raw = Keychain.get(service: Self.keychainService, account: Self.keychainAccount) ?? ""
        let parsed = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any]
        store = parsed ?? [:]
        return store!
    }

    private func save(_ s: [String: Any]) {
        store = s
        let data = (try? JSONSerialization.data(withJSONObject: s)) ?? Data("{}".utf8)
        _ = Keychain.set(String(decoding: data, as: UTF8.self), service: Self.keychainService, account: Self.keychainAccount)
    }

    private func str(_ k: String) -> String? {
        let v = load()[k] as? String
        return (v?.isEmpty ?? true) ? nil : v
    }

    var connected: Bool { str("access_token") != nil || str("refresh_token") != nil }

    func disconnect() {
        var s = load()
        s.removeValue(forKey: "access_token")
        s.removeValue(forKey: "refresh_token")
        s.removeValue(forKey: "expires_at")
        save(s)
    }

    // MARK: http helpers

    private func send(_ req: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw AnkiMcpError(message: "No answer from \(req.url?.host ?? "AnkiMCP").") }
        return (data, http)
    }

    private static func json(_ d: Data) -> [String: Any] {
        ((try? JSONSerialization.jsonObject(with: d)) as? [String: Any]) ?? [:]
    }

    private func config() async throws -> [String: Any] {
        if let o = oidc { return o }
        var req = URLRequest(url: URL(string: Self.issuer + "/.well-known/openid-configuration")!)
        req.timeoutInterval = 15
        let (d, r) = try await send(req)
        guard r.statusCode == 200 else { throw AnkiMcpError(message: "AnkiMCP sign-in service unreachable (HTTP \(r.statusCode)).") }
        let o = Self.json(d)
        // Only ever talk to ankimcp.ai's own sign-in service.
        for k in ["authorization_endpoint", "token_endpoint"] {
            guard let s = o[k] as? String, let u = URL(string: s), u.scheme == "https", u.host == "auth.ankimcp.ai" else {
                throw AnkiMcpError(message: "AnkiMCP sign-in service sent an unexpected address.")
            }
        }
        oidc = o
        return o
    }

    private func register(_ redirect: String) async throws -> String {
        let cfg = try await config()
        guard let s = cfg["registration_endpoint"] as? String, let u = URL(string: s), u.scheme == "https", u.host == "auth.ankimcp.ai" else {
            throw AnkiMcpError(message: "AnkiMCP sign-in service doesn't allow app registration.")
        }
        var req = URLRequest(url: u)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: [
            "client_name": Self.clientName,
            "redirect_uris": [redirect],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none",
            "scope": Self.scope,
        ])
        let (d, r) = try await send(req)
        let j = Self.json(d)
        guard (200..<300).contains(r.statusCode), let id = j["client_id"] as? String, !id.isEmpty else {
            throw AnkiMcpError(message: "Couldn't register with AnkiMCP: " + ((j["error_description"] ?? j["error"]) as? String ?? "HTTP \(r.statusCode)"))
        }
        return id
    }

    private func tokenRequest(_ params: [String: String]) async throws {
        let cfg = try await config()
        var req = URLRequest(url: URL(string: cfg["token_endpoint"] as! String)!)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var comps = URLComponents()
        comps.queryItems = params.map { URLQueryItem(name: $0.key, value: $0.value) }
        // URLComponents leaves "+" alone; a form body needs it escaped.
        req.httpBody = Data((comps.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)
        let (d, r) = try await send(req)
        let j = Self.json(d)
        guard (200..<300).contains(r.statusCode), let access = j["access_token"] as? String, !access.isEmpty else {
            let code = j["error"] as? String ?? ""
            var e = AnkiMcpError(message: "AnkiMCP sign-in failed: " + ((j["error_description"] as? String) ?? (code.isEmpty ? "HTTP \(r.statusCode)" : code)))
            if code == "invalid_grant" {
                var s = load()
                s.removeValue(forKey: "access_token")
                s.removeValue(forKey: "refresh_token")
                save(s)
                e = AnkiMcpError(message: "AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.", needsLogin: true)
            }
            throw e
        }
        var s = load()
        s["access_token"] = access
        if let rt = j["refresh_token"] as? String, !rt.isEmpty { s["refresh_token"] = rt }
        let secs = (j["expires_in"] as? NSNumber)?.doubleValue ?? 300
        s["expires_at"] = (Date().timeIntervalSince1970 + secs) * 1000
        save(s)
    }

    private func accessToken(forceRefresh: Bool) async throws -> String {
        guard connected else { throw AnkiMcpError(message: "AnkiMCP isn't connected yet. Tap Connect AnkiMCP in Settings to sign in.", needsLogin: true) }
        let expires = (load()["expires_at"] as? NSNumber)?.doubleValue ?? 0
        if !forceRefresh, let t = str("access_token"), Date().timeIntervalSince1970 * 1000 < expires - 30000 { return t }
        if let running = refreshing { return try await running.value }
        guard let rt = str("refresh_token"), let client = str("client_id") else {
            throw AnkiMcpError(message: "AnkiMCP sign-in expired. Tap Connect AnkiMCP to sign in again.", needsLogin: true)
        }
        let task = Task { () -> String in
            try await self.tokenRequest(["grant_type": "refresh_token", "refresh_token": rt, "client_id": client])
            guard let t = self.str("access_token") else { throw AnkiMcpError(message: "AnkiMCP sign-in failed.", needsLogin: true) }
            return t
        }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    // MARK: sign-in

    /// Signs in. `inApp` uses the sheet inside the app (loopback address) instead of the system
    /// sheet. Returns false when the person closed the sheet.
    func connect(inApp: Bool, authorize: @MainActor ([String: Any]) async -> [String: Any]) async throws -> Bool {
        var s = load()
        let wanted = inApp ? Self.loopbackRedirect : (s["redirect_uri"] as? String ?? Self.appRedirect)
        if s["client_id"] as? String == nil || s["redirect_uri"] as? String != wanted {
            var redirect = wanted
            let id: String
            do { id = try await register(redirect) } catch {
                guard redirect == Self.appRedirect else { throw error }
                redirect = Self.loopbackRedirect
                id = try await register(redirect)
            }
            s = ["client_id": id, "redirect_uri": redirect]
            save(s)
        }
        let cfg = try await config()
        let client = s["client_id"] as! String, redirect = s["redirect_uri"] as! String
        let r = await authorize([
            "authorizeUrl": cfg["authorization_endpoint"] as! String,
            "clientId": client, "redirectUri": redirect,
            "scope": Self.scope, "resource": Self.mcpURL.absoluteString,
        ])
        if let e = r["error"] as? String {
            // The app address was registered but the sign-in page then refused it.
            if redirect == Self.appRedirect, e.range(of: "redirect", options: .caseInsensitive) != nil {
                return try await connect(inApp: true, authorize: authorize)
            }
            throw AnkiMcpError(message: e)
        }
        guard let code = r["code"] as? String, let verifier = r["verifier"] as? String else { return false }
        try await tokenRequest(["grant_type": "authorization_code", "code": code, "redirect_uri": redirect,
                                "client_id": client, "code_verifier": verifier])
        return true
    }

    /// Which sign-in address is registered: "app", "loopback" or "" (none yet).
    var redirectKind: String {
        switch str("redirect_uri") {
        case Self.appRedirect?: return "app"
        case Self.loopbackRedirect?: return "loopback"
        default: return ""
        }
    }

    // MARK: tunnel

    /// One JSON-RPC POST to the AnkiMCP tunnel. The page builds the body and keeps the
    /// Mcp-Session-Id (not a secret); Swift adds the sign-in and retries once after a refresh.
    func rpc(body: String, sessionId: String?, timeout: TimeInterval) async throws -> [String: Any] {
        guard body.utf8.count <= 4_000_000 else { throw AnkiMcpError(message: "That AnkiMCP request is too large.") }
        var retried = false
        while true {
            let token = try await accessToken(forceRefresh: retried)
            var req = URLRequest(url: Self.mcpURL)
            req.httpMethod = "POST"
            req.timeoutInterval = max(5, min(timeout, 300))
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
            req.setValue("2025-06-18", forHTTPHeaderField: "MCP-Protocol-Version")
            req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            if let sid = sessionId, !sid.isEmpty, sid.count < 200 { req.setValue(sid, forHTTPHeaderField: "Mcp-Session-Id") }
            req.httpBody = Data(body.utf8)
            let (d, r) = try await send(req)
            if r.statusCode == 401 && !retried { retried = true; continue }
            var headers: [String: String] = [:]
            for (k, v) in r.allHeaderFields { headers["\(k)".lowercased()] = "\(v)" }
            return ["status": r.statusCode, "headers": headers, "body": String(decoding: d, as: UTF8.self)]
        }
    }
}
