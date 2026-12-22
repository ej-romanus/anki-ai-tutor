// "Continue with ChatGPT": the tutor on the person's own ChatGPT Plus or Pro plan, no API key.
//
// OpenAI's flow for open-source apps (developers.openai.com/siwc/token-sharing-open-source):
//   1. a small listener opens on 127.0.0.1 inside the app;
//   2. OpenAI's sign-in page opens in a Safari sheet INSIDE the app. It has to be in the app: with
//      Safari itself in front, iOS pauses this app and the listener never gets the answer. A
//      WKWebView isn't used, because OpenAI may refuse embedded web views;
//   3. OpenAI sends the sheet to the listener with a one-time code, which is traded for tokens.
// The first sign-in registers this app and gets a client ID, kept for later sign-ins.
//
// Tokens stay in this file and the Keychain. The page asks for a sign-in, a sign-out, the status,
// or a request to one of two OpenAI addresses; it never sees a token.

import CryptoKit
import Foundation
import Network

struct ChatGptError: LocalizedError {
    let message: String
    var needsLogin = false
    var errorDescription: String? { message }
}

// MARK: - The listener that receives the sign-in answer

/// Answers one address, GET /auth/callback, on 127.0.0.1 only, and only for the sign-in in progress.
final class LoopbackCallback: @unchecked Sendable {
    static let path = "/auth/callback"
    private let state: String
    private let queue = DispatchQueue(label: "chatgpt.signin.callback")
    private var listener: NWListener?
    private var restarts = 0
    private var finished = false
    private var result: [String: String]?
    private var waiter: CheckedContinuation<[String: String]?, Never>?

    init(state: String) { self.state = state }

    /// Opens the listener and returns its port. OpenAI allows any port, but only 127.0.0.1.
    func start() async throws -> UInt16 {
        for port: UInt16 in [1455, 1457, 0] {
            if let open = await open(port) { return open }
        }
        throw ChatGptError(message: "Couldn't start the ChatGPT sign-in on this device. Close other apps and try again.")
    }

    private func open(_ port: UInt16) async -> UInt16? {
        await withCheckedContinuation { cont in
            queue.async { self.listen(port) { cont.resume(returning: $0) } }
        }
    }

    // On `queue`. `ready` is called exactly once.
    private func listen(_ port: UInt16, _ ready: @escaping (UInt16?) -> Void) {
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port) ?? .any)
        guard !finished, let l = try? NWListener(using: params) else { return ready(nil) }
        var answered = false
        l.newConnectionHandler = { [weak self] c in self?.accept(c) }
        l.stateUpdateHandler = { [weak self, weak l] s in
            guard let self else { return }
            switch s {
            case .ready:
                guard !answered else { return }
                answered = true
                self.listener = l
                ready(l?.port?.rawValue)
            case .failed, .waiting:
                l?.cancel()
                if !answered {
                    answered = true
                    ready(nil)
                } else if let open = l?.port?.rawValue, !self.finished, self.restarts < 20 {
                    // iOS closed the socket while the app was in the background (a trip to Mail for
                    // a code, say). The address was already given to OpenAI: open the same one again.
                    self.restarts += 1
                    self.queue.asyncAfter(deadline: .now() + 0.3) { self.listen(open) { _ in } }
                }
            default: break
            }
        }
        l.start(queue: queue)
    }

    private func accept(_ c: NWConnection) {
        c.start(queue: queue)
        read(c, Data())
        queue.asyncAfter(deadline: .now() + 15) { c.cancel() }
    }

    private func read(_ c: NWConnection, _ soFar: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, done, err in
            guard let self else { return c.cancel() }
            let all = soFar + (data ?? Data())
            if let end = all.range(of: Data("\r\n\r\n".utf8)) {
                self.answer(c, String(decoding: all[..<end.lowerBound], as: UTF8.self))
            } else if done || err != nil || all.count > 32_768 {
                c.cancel()
            } else {
                self.read(c, all)
            }
        }
    }

    private func answer(_ c: NWConnection, _ head: String) {
        let line = (head.components(separatedBy: "\r\n").first ?? "").components(separatedBy: " ")
        guard line.count == 3, line[0] == "GET", let q = Self.query(line[1]) else { return reply(c, "404 Not Found", "Nothing here.") }
        // Another page or app could call this address: only this sign-in's random state counts.
        guard q["state"] == state else { return reply(c, "400 Bad Request", "This sign-in has expired. Go back to Neurogenesis and try again.") }
        reply(c, "200 OK", q["error"] == nil ? "Signed in. Returning to Neurogenesis\u{2026}" : "Sign-in stopped. Return to Neurogenesis.")
        finish(q)
    }

    /// The callback's fields, or nil for any other address.
    static func query(_ target: String) -> [String: String]? {
        guard target.hasPrefix("/"), var u = URLComponents(string: "http://127.0.0.1" + target), u.path == path else { return nil }
        u.percentEncodedQuery = u.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        return (u.queryItems ?? []).reduce(into: [:]) { $0[$1.name] = $1.value ?? "" }
    }

    private func reply(_ c: NWConnection, _ status: String, _ text: String) {
        let body = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><p style='font:17px -apple-system;padding:40px'>\(text)</p>"
        let head = "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.utf8.count)\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n"
        c.send(content: Data((head + body).utf8), completion: .contentProcessed { _ in c.cancel() })
    }

    private func finish(_ r: [String: String]?) {
        guard !finished else { return }
        finished = true
        result = r
        listener?.cancel()
        waiter?.resume(returning: r)
        waiter = nil
    }

    /// The callback's fields, or nil once cancelled.
    func wait() async -> [String: String]? {
        await withCheckedContinuation { cont in
            queue.async {
                if self.finished { cont.resume(returning: self.result) } else { self.waiter = cont }
            }
        }
    }

    func cancel() { queue.async { self.finish(nil) } }
}

// MARK: - Sign-in, tokens and requests

@MainActor
final class ChatGptAuth {
    static let scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
    static let planScope = "chatgpt.tokens.use.direct"
    static let resource = "https://api.openai.com/v1"
    static let firstClient = "dynamic_agent_client"
    static let appName = "Neurogenesis"
    /// What the plan's token may be used for: method and path.
    static let allowed = ["GET /v1/models", "POST /v1/responses"]
    private static let deadRefresh: Set<String> = ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
                                                   "refresh_token_invalidated", "refresh_token_reused"]

    #if CHATGPT_TEST
    static var issuer = "https://auth.openai.com"
    static var api = "https://api.openai.com"
    #else
    static let issuer = "https://auth.openai.com"
    static let api = "https://api.openai.com"
    #endif

    private let read: () -> String?
    private let write: (String) -> Bool
    private var refreshing: Task<String, Error>?
    private var signingIn: LoopbackCallback?
    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.urlCache = nil
        return URLSession(configuration: c)
    }()

    /// `read` and `write` keep one small JSON text (the Keychain in the app).
    init(read: @escaping () -> String?, write: @escaping (String) -> Bool) {
        self.read = read
        self.write = write
    }

    private func load() -> [String: String] {
        (try? JSONDecoder().decode([String: String].self, from: Data((read() ?? "").utf8))) ?? [:]
    }

    private func save(_ s: [String: String]) throws {
        guard write(String(decoding: try JSONEncoder().encode(s), as: UTF8.self)) else {
            throw ChatGptError(message: "Couldn't save the ChatGPT sign-in in the Keychain.")
        }
    }

    var status: [String: Any] {
        let s = load()
        return ["connected": s["refresh_token"] != nil, "email": s["email"] ?? ""]
    }

    // MARK: helpers

    static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func random() -> String {
        b64url(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })
    }

    static func form(_ fields: [(String, String)]) -> String {
        let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return fields.map { $0.0 + "=" + ($0.1.addingPercentEncoding(withAllowedCharacters: plain) ?? "") }.joined(separator: "&")
    }

    private static func json(_ d: Data) -> [String: Any] {
        ((try? JSONSerialization.jsonObject(with: d)) as? [String: Any]) ?? [:]
    }

    private func send(_ req: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw ChatGptError(message: "No answer from OpenAI.") }
        return (data, http)
    }

    private func post(_ path: String, _ fields: [(String, String)]) async throws -> (Data, HTTPURLResponse) {
        var req = URLRequest(url: URL(string: Self.issuer + path)!)
        req.httpMethod = "POST"
        req.timeoutInterval = 30
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = Data(Self.form(fields).utf8)
        return try await send(req)
    }

    /// The ID token's claims, checked against this sign-in. It comes straight from OpenAI's token
    /// address over TLS, which OpenID Connect (Core 3.1.3.7) accepts in place of its signature.
    static func claims(_ token: String, client: String, nonce: String?) throws -> [String: Any] {
        let parts = token.components(separatedBy: ".")
        var body = parts.count == 3 ? parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") : ""
        body += String(repeating: "=", count: (4 - body.count % 4) % 4)
        let c = json(Data(base64Encoded: body) ?? Data())
        let audience = (c["aud"] as? [String]) ?? [(c["aud"] as? String) ?? ""]
        guard c["iss"] as? String == issuer, audience.contains(client), (c["sub"] as? String)?.isEmpty == false,
              ((c["exp"] as? NSNumber)?.doubleValue ?? 0) > Date().timeIntervalSince1970 - 300,
              nonce == nil || c["nonce"] as? String == nonce else {
            throw ChatGptError(message: "OpenAI's sign-in answer didn't check out. Try again.")
        }
        return c
    }

    // MARK: sign-in

    /// Signs in. `present` shows the address in a sheet and calls its argument if the person closes
    /// it; `dismiss` puts the sheet away. Returns false when the person stopped.
    func connect(present: @MainActor (URL, @escaping () -> Void) -> Bool, dismiss: @MainActor () -> Void) async throws -> Bool {
        guard signingIn == nil else { throw ChatGptError(message: "A ChatGPT sign-in is already open.") }
        let state = Self.random(), nonce = Self.random(), verifier = Self.random()
        let callback = LoopbackCallback(state: state)
        signingIn = callback
        defer { signingIn = nil; callback.cancel() }

        var s = load()
        if s["host_id"] == nil {
            s["host_id"] = "urn:uuid:" + UUID().uuidString.lowercased()
            try save(s)
        }
        let redirect = "http://127.0.0.1:\(try await callback.start())" + LoopbackCallback.path
        let known = s["client_id"]
        var fields = [("client_id", known ?? Self.firstClient)]
        if known == nil { fields.append(("agent_name_hint", Self.appName)) }
        fields.append(("ext_agent_host_id", s["host_id"]!))
        if known != nil, let hint = s["id_token"] { fields.append(("id_token_hint", hint)) }
        fields += [
            ("response_type", "code"), ("redirect_uri", redirect), ("scope", Self.scope), ("resource", Self.resource),
            ("state", state), ("nonce", nonce), ("code_challenge_method", "S256"),
            ("code_challenge", Self.b64url(Data(SHA256.hash(data: Data(verifier.utf8))))),
        ]
        let url = URL(string: Self.issuer + "/api/accounts/authorize?" + Self.form(fields))!
        guard present(url, { callback.cancel() }) else { throw ChatGptError(message: "Close other sheets before signing in.") }
        let answer = await callback.wait()
        dismiss()
        guard let answer else { return false }

        if let e = answer["error"], !e.isEmpty {
            if e == "access_denied" { return false }
            // The saved registration no longer works: start afresh next time.
            if known != nil { s["client_id"] = nil; s["id_token"] = nil; try save(s) }
            throw ChatGptError(message: "ChatGPT sign-in: " + (answer["error_description"] ?? e))
        }
        let given = answer["client_id"] ?? ""
        guard let code = answer["code"], !code.isEmpty, let client = known ?? (given.isEmpty ? nil : given),
              client != Self.firstClient, given.isEmpty || given == client else {
            throw ChatGptError(message: "ChatGPT sign-in didn't return what this app needs. Try again.")
        }
        // Kept even if the next step fails, so trying again doesn't register the app twice.
        s["client_id"] = client
        try save(s)

        let (d, r) = try await post("/api/accounts/oauth/token", [
            ("grant_type", "authorization_code"), ("client_id", client), ("code", code), ("code_verifier", verifier),
            ("redirect_uri", redirect), ("resource", Self.resource),
        ])
        let j = Self.json(d)
        guard r.statusCode == 200, let id = j["id_token"] as? String, j["refresh_token"] is String else { throw Self.tokenError(j, r) }
        let c = try Self.claims(id, client: client, nonce: nonce)
        let granted = (j["scope"] as? String) ?? answer["scope"] ?? ""
        guard granted.components(separatedBy: " ").contains(Self.planScope) else {
            throw ChatGptError(message: "You signed in, but didn't allow Neurogenesis to use your ChatGPT plan. Try again and allow it. It needs ChatGPT Plus or Pro.")
        }
        s["email"] = c["email"] as? String
        try keep(j, &s)
        return true
    }

    private func keep(_ j: [String: Any], _ s: inout [String: String]) throws {
        guard let access = j["access_token"] as? String, !access.isEmpty else { throw ChatGptError(message: "OpenAI didn't return a sign-in token.") }
        s["access_token"] = access
        if let t = j["refresh_token"] as? String, !t.isEmpty { s["refresh_token"] = t }
        if let t = j["id_token"] as? String, !t.isEmpty { s["id_token"] = t }
        s["expires_at"] = String(Date().timeIntervalSince1970 + ((j["expires_in"] as? NSNumber)?.doubleValue ?? 3600))
        try save(s)
    }

    private static func errorCode(_ j: [String: Any]) -> String {
        (j["error"] as? String) ?? ((j["error"] as? [String: Any])?["code"] as? String) ?? ""
    }

    private static func tokenError(_ j: [String: Any], _ r: HTTPURLResponse) -> ChatGptError {
        let code = errorCode(j)
        let detail = (j["error_description"] as? String) ?? ((j["error"] as? [String: Any])?["message"] as? String) ?? (code.isEmpty ? "HTTP \(r.statusCode)" : code)
        return ChatGptError(message: "ChatGPT sign-in failed: " + detail)
    }

    private static func forget(_ s: inout [String: String]) {
        for k in ["access_token", "refresh_token", "id_token", "expires_at", "email"] { s[k] = nil }
    }

    /// Signs out here and at OpenAI. Returns false when OpenAI couldn't be told.
    func disconnect() async throws -> Bool {
        if let running = refreshing { _ = try? await running.value }
        var s = load()
        let token = s["refresh_token"], client = s["client_id"]
        // Local sign-out first, so nothing can use the tokens while OpenAI is being told.
        Self.forget(&s)
        try save(s)
        guard let token, let client else { return true }
        let r = try? await post("/api/accounts/oauth/revoke", [("token", token), ("token_type_hint", "refresh_token"), ("client_id", client)])
        return r?.1.statusCode == 200
    }

    // MARK: requests

    /// A usable access token. Refresh tokens work once, so only one refresh runs at a time.
    private func accessToken(refreshing stale: String?) async throws -> String {
        if let running = refreshing { return try await running.value }
        let s = load()
        guard let refresh = s["refresh_token"], let client = s["client_id"] else {
            throw ChatGptError(message: "Sign in with ChatGPT in Settings \u{203A} AI & tutor first.", needsLogin: true)
        }
        if let t = s["access_token"], t != stale, Date().timeIntervalSince1970 < (Double(s["expires_at"] ?? "") ?? 0) - 60 { return t }
        let task = Task { () -> String in
            let (d, r) = try await self.post("/api/accounts/oauth/token", [
                ("grant_type", "refresh_token"), ("client_id", client), ("refresh_token", refresh), ("resource", Self.resource),
            ])
            let j = Self.json(d)
            var now = self.load()
            guard r.statusCode == 200 else {
                guard Self.deadRefresh.contains(Self.errorCode(j)) else { throw Self.tokenError(j, r) }
                Self.forget(&now)
                try self.save(now)
                throw ChatGptError(message: "Your ChatGPT sign-in expired. Sign in again in Settings \u{203A} AI & tutor.", needsLogin: true)
            }
            try self.keep(j, &now)
            return now["access_token"]!
        }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    /// One request on the person's plan, to an allowed address only. Tries once more after a 401.
    func request(method: String, url: URL, body: String?, timeout: TimeInterval) async throws -> [String: Any] {
        guard Self.allowed.contains(method + " " + url.path), url.user == nil, url.fragment == nil,
              url.absoluteString.hasPrefix(Self.api + "/") else {
            throw ChatGptError(message: "This app doesn't send that request with your ChatGPT plan.")
        }
        var stale: String?
        while true {
            let token = try await accessToken(refreshing: stale)
            var req = URLRequest(url: url)
            req.httpMethod = method
            // Counts idle time, and the answer arrives as a stream, so long answers are fine.
            req.timeoutInterval = max(5, min(timeout, 600))
            req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            if let body {
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.httpBody = Data(body.utf8)
            }
            let (d, r) = try await send(req)
            if r.statusCode == 401, stale == nil { stale = token; continue }
            return ["status": r.statusCode, "headers": [String: String](), "body": String(decoding: d, as: UTF8.self)]
        }
    }
}
