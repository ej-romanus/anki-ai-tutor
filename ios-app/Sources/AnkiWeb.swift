// AnkiWeb collection protocol v10. Only the bundled page can request a fixed
// operation. Neither passwords nor sync keys are returned to the web view.
import Foundation
#if canImport(UIKit)
import UIKit
#endif

private final class NoSyncRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct SyncFailure: LocalizedError {
    var message: String
    init(_ text: String) { message = text }
    var errorDescription: String? { message }
}

actor AnkiWebTransport {
    private let session = URLSession(configuration: .ephemeral, delegate: NoSyncRedirect(), delegateQueue: nil)
    private var base = URL(string: "https://sync.ankiweb.net/")!
    private var nonce = UUID().uuidString
    private var mediaKey: String?
    private var blobs: [String:Data] = [:]
    private var busy = false
    private let calls: Set<String> = ["meta","download","start","applyGraves","applyChanges","chunk","applyChunk","sanityCheck2","finish","abort"]
    private let media: Set<String> = ["downloadFiles","uploadChanges"]
    #if ANKIWEB_TEST
    init(port: Int) { base = URL(string: "http://127.0.0.1:\(port)/")! }
    #endif

    private func send(_ action: String, key: String, data: Data, isMedia: Bool = false) async throws -> Data {
        let boundary = "Neuro" + UUID().uuidString
        var body = Data()
        func add(_ s: String) { body.append(contentsOf: s.utf8) }
        let fields = ["c":"0", isMedia ? "sk" : "k":key, "s":nonce, "v":"Neurogenesis,2.7,ios"]
        for (name, value) in fields {
            add("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n")
        }
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"data\"; filename=\"data\"\r\nContent-Type: application/octet-stream\r\n\r\n")
        body.append(data)
        add("\r\n--\(boundary)--\r\n")
        for attempt in 0...1 {
            let endpoint = base.appendingPathComponent(isMedia ? "msync" : "sync").appendingPathComponent(action)
            var request = URLRequest(url: endpoint, timeoutInterval: 180)
            request.httpMethod = "POST"
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
            let (response, raw) = try await session.data(for: request)
            guard let http = raw as? HTTPURLResponse else { throw SyncFailure("No AnkiWeb response.") }
            if [301,302,303,307,308].contains(http.statusCode), attempt == 0, action == "meta",
               let value = http.value(forHTTPHeaderField: "Location"), let url = URL(string: value),
               url.scheme == "https", let host = url.host,
               host.range(of: #"^sync[0-9]*\.ankiweb\.net$"#, options: .regularExpression) != nil,
               let redirected = URL(string: "https://\(host)/") {
                base = redirected
                continue
            }
            if [401,403].contains(http.statusCode) { throw SyncFailure("AnkiWeb rejected the sign-in. Check your details and sign in again.") }
            guard http.statusCode == 200 else { throw SyncFailure("AnkiWeb returned HTTP \(http.statusCode) during \(action).") }
            return response
        }
        throw SyncFailure("AnkiWeb redirected to an unsupported server.")
    }

    func login(_ user: String, _ password: String) async throws -> String {
        guard !busy else { throw SyncFailure("Wait for sync to finish.") }
        busy = true
        defer { busy = false }
        let data = try JSONSerialization.data(withJSONObject: ["u":user, "p":password])
        let raw = try await send("hostKey", key:"", data:data)
        guard let obj = try JSONSerialization.jsonObject(with: raw) as? [String:Any],
              let key = obj["key"] as? String, !key.isEmpty else { throw SyncFailure("AnkiWeb did not return a sign-in key.") }
        return key
    }

    func request(_ action: String, _ data: Data, key: String) async throws -> Data {
        guard calls.contains(action) || media.contains(action) else { throw SyncFailure("Unknown sync operation.") }
        if media.contains(action) {
            if mediaKey == nil {
                let raw = try await send("begin", key:key, data:Data("{}".utf8), isMedia:true)
                let obj = try JSONSerialization.jsonObject(with:raw) as? [String:Any]
                guard let state = obj?["data"] as? [String:Any], let token = state["sk"] as? String else {
                    throw SyncFailure("Could not start AnkiWeb media sync.")
                }
                mediaKey = token
            }
            do { return try await send(action, key:mediaKey ?? key, data:data, isMedia:true) }
            catch { mediaKey = nil; throw error }
        }
        if action == "meta" { nonce = UUID().uuidString }
        let result = try await send(action, key:key, data:data)
        if action == "meta", let meta = try JSONSerialization.jsonObject(with: result) as? [String:Any],
           let number = meta["hostNum"] as? Int, (1...9999).contains(number),
           let url = URL(string: "https://sync\(number).ankiweb.net/") { base = url }
        return result
    }

    func exchange(_ action: String, _ input: String, key: String) async throws -> [String:Any] {
        if action == "read" {
            let args = input.split(separator: ":")
            guard args.count == 2, let bytes = blobs[String(args[0])], let offset = Int(args[1]),
                  offset >= 0, offset < bytes.count else { throw SyncFailure("The download expired. Sync again.") }
            let end = min(offset + 384 * 1024, bytes.count)
            if end == bytes.count { blobs.removeValue(forKey: String(args[0])) }
            return ["part":bytes.subdata(in: offset..<end).base64EncodedString()]
        }
        let data: Data
        if action == "uploadChanges" {
            guard let zip = Data(base64Encoded:input), zip.count < 12*1024*1024 else { throw SyncFailure("Invalid media upload.") }
            data = zip
        } else { data = Data(input.utf8) }
        let result = try await request(action, data, key:key)
        if action == "download" || action == "downloadFiles" {
            guard !result.isEmpty, result.count <= 128*1024*1024 else { throw SyncFailure("This download is empty or exceeds the 128 MB on-device limit.") }
            if blobs.count >= 4 { throw SyncFailure("Too many pending downloads. Reopen the app and retry.") }
            let id = UUID().uuidString
            blobs[id] = result
            return ["id":id, "size":result.count]
        }
        return ["json":String(decoding:result,as:UTF8.self)]
    }
}

#if canImport(UIKit)
@MainActor final class AnkiWebAccount {
    private let service = "com.socraticreview.ios.ankiweb"
    private var transport = AnkiWebTransport()
    private var generation = 0
    private var active = 0
    private func credentials() -> [String:String] {
        guard let json = Keychain.get(service:service, account:"current") else { return [:] }
        return (try? JSONDecoder().decode([String:String].self, from:Data(json.utf8))) ?? [:]
    }
    private func prompt(_ controller: UIViewController) async -> (String,String)? {
        await withCheckedContinuation { continuation in
            let alert = UIAlertController(title:"Sign in to AnkiWeb", message:"Your password goes directly to AnkiWeb. This device keeps the session key in Keychain.", preferredStyle:.alert)
            alert.addTextField { input in
                input.placeholder = "Email"; input.keyboardType = .emailAddress
                input.textContentType = .username; input.autocapitalizationType = .none; input.autocorrectionType = .no
            }
            alert.addTextField { input in input.placeholder = "Password"; input.isSecureTextEntry = true; input.textContentType = .password }
            alert.addAction(UIAlertAction(title:"Cancel",style:.cancel) { _ in continuation.resume(returning:nil) })
            alert.addAction(UIAlertAction(title:"Sign in",style:.default) { [weak alert] _ in
                let fields = alert?.textFields
                continuation.resume(returning:(fields?.first?.text?.trimmingCharacters(in:.whitespacesAndNewlines) ?? "",fields?.last?.text ?? ""))
            })
            controller.present(alert,animated:true)
        }
    }
    func handle(_ body: [String:Any], controller: UIViewController?) async -> [String:Any] {
        let action = body["action"] as? String ?? ""
        var account = credentials()
        do {
            if action == "logout" || action == "login" {
                guard active == 0 else { throw SyncFailure("Wait for sync to finish.") }
                active += 1
                defer { active -= 1 }
                if action == "logout" {
                    guard Keychain.set(nil,service:service,account:"current") else { throw SyncFailure("Unable to sign out.") }
                    generation += 1; transport = AnkiWebTransport()
                    return ["loggedIn":false]
                }
                guard let controller, controller.presentedViewController == nil else { throw SyncFailure("Close other sheets before signing in.") }
                guard let (email,password) = await prompt(controller) else { return ["cancelled":true] }
                guard !email.isEmpty, !password.isEmpty else { throw SyncFailure("Enter your email and password.") }
                let next = AnkiWebTransport()
                let key = try await next.login(email,password)
                account = ["user":email.lowercased(),"key":key]
                let json = try JSONEncoder().encode(account)
                guard Keychain.set(String(decoding:json,as:UTF8.self),service:service,account:"current") else {
                    throw SyncFailure("Could not save the sign-in in Keychain.")
                }
                generation += 1; transport = next
            }
            if action == "status" || action == "login" { return ["loggedIn":account["key"] != nil,"user":account["user"] ?? ""] }
            guard let key = account["key"], let owner = body["user"] as? String, owner == account["user"] else {
                throw SyncFailure("Sign in to the same AnkiWeb account and retry.")
            }
            active += 1
            defer { active -= 1 }
            let version = generation
            let result = try await transport.exchange(action, body["input"] as? String ?? "{}", key:key)
            guard version == generation else { throw SyncFailure("AnkiWeb account changed.") }
            return result
        } catch { return ["error":error.localizedDescription] }
    }
}
#endif
