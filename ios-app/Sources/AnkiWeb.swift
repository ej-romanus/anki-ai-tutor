// AnkiWeb collection protocol v10. Only the bundled page can request a fixed
// operation. Neither passwords nor sync keys are returned to the web view.
import Compression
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
    private let defaultBase: URL
    private var base: URL
    static let clientVersion = "Neurogenesis,2.7,ios"
    // Match Anki's simple_session_id: a random UInt32 encoded in base 62.
    // This identifies one sync transaction. Authentication uses the Keychain key.
    static func sessionID(_ value: UInt32 = .random(in: .min ... .max)) -> String {
        let digits = Array("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        var remaining = value
        var id = ""
        repeat {
            id.append(digits[Int(remaining % 62)])
            remaining /= 62
        } while remaining != 0
        return String(id.reversed())
    }
    private static let crc32Table: [UInt32] = (0..<256).map { i in
        var c = UInt32(i)
        for _ in 0..<8 { c = (c & 1) != 0 ? (0xEDB88320 ^ (c >> 1)) : (c >> 1) }
        return c
    }
    private static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for b in data { crc = crc32Table[Int((crc ^ UInt32(b)) & 0xFF)] ^ (crc >> 8) }
        return crc ^ 0xFFFF_FFFF
    }
    // RFC 1952 gzip wrapping Apple Compression's raw RFC 1951 DEFLATE (COMPRESSION_ZLIB).
    static func gzip(_ data: Data) throws -> Data {
        var stream = compression_stream(dst_ptr: UnsafeMutablePointer<UInt8>(bitPattern: 1)!, dst_size: 0,
                                        src_ptr: UnsafePointer<UInt8>(bitPattern: 1)!, src_size: 0, state: nil)
        guard compression_stream_init(&stream, COMPRESSION_STREAM_ENCODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
            throw SyncFailure("Could not initialize compression for AnkiWeb sync.")
        }
        defer { compression_stream_destroy(&stream) }
        var out = Data([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03])
        let chunkSize = 16384
        var dst = [UInt8](repeating: 0, count: chunkSize)
        var status: compression_status = COMPRESSION_STATUS_OK
        data.withUnsafeBytes { raw in
            stream.src_ptr = raw.bindMemory(to: UInt8.self).baseAddress ?? UnsafePointer<UInt8>(bitPattern: 1)!
            stream.src_size = raw.count
            while status == COMPRESSION_STATUS_OK {
                dst.withUnsafeMutableBufferPointer { buf in
                    stream.dst_ptr = buf.baseAddress!
                    stream.dst_size = chunkSize
                    status = compression_stream_process(&stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
                    let written = chunkSize - stream.dst_size
                    if written > 0 { out.append(buf.baseAddress!, count: written) }
                }
            }
        }
        guard status == COMPRESSION_STATUS_END else {
            throw SyncFailure("Could not compress AnkiWeb sync request.")
        }
        var crc = crc32(data).littleEndian
        var size = UInt32(truncatingIfNeeded: data.count).littleEndian
        withUnsafeBytes(of: &crc) { out.append(contentsOf: $0) }
        withUnsafeBytes(of: &size) { out.append(contentsOf: $0) }
        return out
    }
    static func multipartFields(for action: String, key: String, nonce: String, isMedia: Bool, compress: Bool) -> [(String, String)] {
        let c = compress ? "1" : "0"
        if isMedia {
            if action == "begin" {
                return [("k", key), ("v", clientVersion), ("c", c)]
            }
            return [("sk", key), ("c", c)]
        }
        if action == "hostKey" {
            return [("c", c)]
        }
        return [("k", key), ("c", c), ("s", nonce)]
    }
    private static func errorDetail(from data: Data, status: Int) -> String {
        guard !data.isEmpty else { return "" }
        let raw = String(decoding: data.prefix(256), as: UTF8.self)
            .replacingOccurrences(of: #"[\r\n\t]+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty, raw != String(status), !raw.hasPrefix("<") else { return "" }
        return String(raw.prefix(160))
    }
    private var nonce = AnkiWebTransport.sessionID()
    private var mediaKey: String?
    private var blobs: [String:Data] = [:]
    private var busy = false
    private let calls: Set<String> = ["meta","download","start","applyGraves","applyChanges","chunk","applyChunk","sanityCheck2","finish","abort"]
    private let media: Set<String> = ["downloadFiles","uploadChanges"]
    init() {
        let url = URL(string: "https://sync.ankiweb.net/")!
        defaultBase = url
        base = url
    }
    #if ANKIWEB_TEST
    init(port: Int) {
        let url = URL(string: "http://127.0.0.1:\(port)/")!
        defaultBase = url
        base = url
    }
    #endif

    private func allowedRedirectBase(_ location: String, relativeTo endpoint: URL) -> URL? {
        guard let url = URL(string: location, relativeTo: endpoint)?.absoluteURL,
              url.user == nil, url.password == nil, let host = url.host else { return nil }
        #if ANKIWEB_TEST
        if url.scheme == "http", host == "127.0.0.1", let port = url.port {
            return URL(string: "http://127.0.0.1:\(port)/")
        }
        #endif
        guard url.scheme == "https", url.port == nil,
              host.range(of: #"^sync[a-z0-9-]*\.ankiweb\.net$"#, options: .regularExpression) != nil else { return nil }
        return URL(string: "https://\(host)/")
    }

    private func send(_ action: String, key: String, data: Data, isMedia: Bool = false) async throws -> Data {
        let compress = !isMedia || action == "downloadFiles"
        let payload = compress ? try Self.gzip(data) : data
        let boundary = "Neuro" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        var body = Data()
        func add(_ s: String) { body.append(contentsOf: s.utf8) }
        let fields = Self.multipartFields(for: action, key: key, nonce: nonce, isMedia: isMedia, compress: compress)
        for (name, value) in fields {
            add("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n")
        }
        add("--\(boundary)\r\nContent-Disposition: form-data; name=\"data\"; filename=\"data\"\r\nContent-Type: application/octet-stream\r\n\r\n")
        body.append(payload)
        add("\r\n--\(boundary)--\r\n")
        var retriedDefaultBase = false
        for attempt in 0...2 {
            let endpoint = base.appendingPathComponent(isMedia ? "msync" : "sync").appendingPathComponent(action)
            var request = URLRequest(url: endpoint, timeoutInterval: 180)
            request.httpMethod = "POST"
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
            let (response, raw) = try await session.data(for: request)
            guard let http = raw as? HTTPURLResponse else { throw SyncFailure("No AnkiWeb response.") }
            if [301,302,303,307,308].contains(http.statusCode), attempt < 2,
               let value = http.value(forHTTPHeaderField: "Location"),
               let redirected = allowedRedirectBase(value, relativeTo: endpoint) {
                if redirected != base {
                    base = redirected
                    mediaKey = nil
                }
                continue
            }
            if [401,403].contains(http.statusCode) { throw SyncFailure("AnkiWeb rejected the sign-in. Check your details and sign in again.") }
            if http.statusCode == 400, action == "meta", !retriedDefaultBase, base != defaultBase {
                base = defaultBase
                mediaKey = nil
                retriedDefaultBase = true
                continue
            }
            guard http.statusCode == 200 else {
                let detail = Self.errorDetail(from: response, status: http.statusCode)
                let suffix = detail.isEmpty ? "" : " (\(detail))"
                throw SyncFailure("AnkiWeb returned HTTP \(http.statusCode) during \(action)\(suffix).")
            }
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
                let beginBody = try JSONSerialization.data(withJSONObject: ["v": Self.clientVersion])
                let raw = try await send("begin", key:key, data:beginBody, isMedia:true)
                let obj = try JSONSerialization.jsonObject(with:raw) as? [String:Any]
                guard let state = obj?["data"] as? [String:Any], let token = state["sk"] as? String else {
                    throw SyncFailure("Could not start AnkiWeb media sync.")
                }
                mediaKey = token
            }
            do { return try await send(action, key:mediaKey ?? key, data:data, isMedia:true) }
            catch { mediaKey = nil; throw error }
        }
        if action == "meta" { nonce = Self.sessionID() }
        let result = try await send(action, key:key, data:data)
        if action == "meta", let meta = try JSONSerialization.jsonObject(with: result) as? [String:Any],
           let number = meta["hostNum"] as? Int, (1...9999).contains(number),
           let url = URL(string: "https://sync\(number).ankiweb.net/"), url != base {
            base = url
            mediaKey = nil
        }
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
            guard let key = account["key"], !key.isEmpty, let owner = body["user"] as? String, owner == account["user"] else {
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
