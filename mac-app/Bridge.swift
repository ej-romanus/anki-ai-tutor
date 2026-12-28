#if os(macOS)
import Foundation
import Network
import CryptoKit
import Darwin
import Vision
import SQLite3

struct CLIAccount: Codable, Equatable, Identifiable, Sendable {
    var id: String { provider }
    var provider: String       // "antigravity", "claude", "gemini", "chatgpt"
    var installed: Bool
    var signedIn: Bool
    var account: String
    var detail: String
    var canSignInInApp: Bool
    var canSignOut: Bool
}

enum ModelCatalogue {
    struct Entry: Hashable { var id: String; var label: String; var sub: String = ""; var efforts: [String] = ["low", "medium", "high"] }
    static let companion: [String: [Entry]] = [
        "antigravity": [
            Entry(id: "gemini-4-neon", label: "Gemini 4 Neon", sub: "Balanced & capable", efforts: ["low", "medium", "high", "xhigh"]),
            Entry(id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", sub: "Fastest replies", efforts: ["low", "medium", "high", "xhigh"]),
            Entry(id: "gemini-4-carbon", label: "Gemini 4 Carbon", sub: "Strong reasoning", efforts: ["low", "medium", "high"]),
            Entry(id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", sub: "Balanced via Antigravity", efforts: ["low", "medium", "high"]),
            Entry(id: "claude-opus-5-5", label: "Claude Opus 5.5", sub: "Deepest reasoning via Antigravity", efforts: ["low", "medium", "high"]),
        ],
        "claude": [
            Entry(id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", sub: "Balanced, fast & strong"),
            Entry(id: "claude-opus-5-5", label: "Claude Opus 5.5", sub: "Deepest reasoning", efforts: ["low", "medium", "high", "max"]),
            Entry(id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", sub: "Needs an up-to-date Claude Code"),
            Entry(id: "claude-opus-5-6", label: "Claude Opus 5.6", sub: "Needs an up-to-date Claude Code", efforts: ["low", "medium", "high", "max"]),
            Entry(id: "claude-haiku-5-5", label: "Claude Haiku 5.5", sub: "Fastest replies"),
            Entry(id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", sub: "Claude Code default"),
            Entry(id: "claude-opus-4-6", label: "Claude Opus 4.6", sub: "Complex material", efforts: ["low", "medium", "high", "max"]),
        ],
        "gemini": [
            Entry(id: "gemini-4-neon", label: "Gemini 4 Neon", sub: "Balanced & capable", efforts: ["low", "medium", "high", "xhigh"]),
            Entry(id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", sub: "Fastest Gemini 4", efforts: ["low", "medium", "high", "xhigh"]),
            Entry(id: "gemini-4-carbon", label: "Gemini 4 Carbon", sub: "Strong reasoning"),
            Entry(id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", sub: "Google CLI flagship"),
            Entry(id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", sub: "Quick replies"),
        ],
        "chatgpt": [
            Entry(id: "auto", label: "ChatGPT (Default)", sub: "Your ChatGPT login default"),
            Entry(id: "gpt-5.4", label: "GPT-5.4", sub: "Flagship OpenAI model", efforts: ["low", "medium", "high", "xhigh"]),
            Entry(id: "gpt-5.3-codex", label: "GPT-5.3 Codex", sub: "Analytical & structured"),
            Entry(id: "o3", label: "o3", sub: "Deep step-by-step reasoning"),
        ],
    ]
}

// The Mac companion, native. Port of anki-socratic/companion/dist/socratic-bridge.mjs (and the
// pairing half of companion/build/src/bridge_auth.js): a small HTTP server on Network.framework that
//  - answers the native app, a paired iPhone / iPad and the Classic page on http://127.0.0.1:18765,
//  - runs the signed-in claude / codex / gemini / agy command-line tools (no API keys, no shell),
//  - trades one-time pairing codes for per-device tokens (kept hashed in ~/.socratic-bridge/devices.json,
//    the file the Node bridge used, so devices paired with it stay paired),
//  - proxies an allowlist of AnkiConnect actions,
//  - serves the Classic page ("Socratic Review.html").
// It listens on 127.0.0.1 only, unless the user turns on access from Wi-Fi / Tailscale. Every /api/*
// request except the pairing exchange needs a device token, wherever it comes from.

struct BridgeError:Error,LocalizedError {
    var status:Int
    var message:String
    init(_ status:Int,_ message:String) { self.status = status; self.message = message }
    var errorDescription:String? { message }
}

struct HTTPRequest {
    var method:String
    var path:String
    var query:[String:String]
    var headers:[String:String]  // lower-cased names
    var body:Data
    func header(_ name:String) -> String? { headers[name.lowercased()] }
}

struct HTTPResponse {
    var status:Int
    var headers:[(String,String)] = []
    var body = Data()
    static func json(_ status:Int,_ object:Any,extra:[(String,String)] = []) -> HTTPResponse {
        let data = (try? JSONSerialization.data(withJSONObject:object,options:[.fragmentsAllowed])) ?? Data("{}".utf8)
        return HTTPResponse(status:status,headers:[("Content-Type","application/json"),("Cache-Control","no-store")]+extra,body:data)
    }
    static func text(_ status:Int,_ text:String) -> HTTPResponse {
        HTTPResponse(status:status,headers:[("Content-Type","text/plain; charset=utf-8")],body:Data(text.utf8))
    }
    static let reasons = [200:"OK",204:"No Content",304:"Not Modified",400:"Bad Request",401:"Unauthorized",403:"Forbidden",404:"Not Found",
                          405:"Method Not Allowed",410:"Gone",411:"Length Required",413:"Payload Too Large",415:"Unsupported Media Type",
                          421:"Misdirected Request",429:"Too Many Requests",431:"Request Header Fields Too Large",500:"Internal Server Error",502:"Bad Gateway"]
    func serialized() -> Data {
        var head = "HTTP/1.1 \(status) \(Self.reasons[status] ?? "Status")\r\n"
        for (k,v) in headers { head += "\(k): \(v)\r\n" }
        head += "Content-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        return Data(head.utf8)+body
    }
}

/// Runs a command-line tool without a shell: arguments go to the program as they are. Output is capped,
/// a timeout and task cancellation stop the tool and anything it started.
enum CLIRunner {
    struct Result { var code:Int32; var stdout:String; var stderr:String }
    static let maxOutput = 2*1024*1024

    private final class Run:@unchecked Sendable {
        let lock = NSLock()
        var finished = false
        var continuation:CheckedContinuation<Result,Error>?
        let process = Process()
        var out = Data(), err = Data()
        let readers = DispatchGroup()
        func finish(_ result:Swift.Result<Result,Error>) {
            lock.lock()
            guard !finished,let c = continuation else { lock.unlock(); return }
            finished = true; continuation = nil
            lock.unlock()
            c.resume(with:result)
        }
        func stop() {
            guard process.isRunning else { return }
            let pid = process.processIdentifier
            let family = CLIRunner.descendants(pid)
            for p in family.reversed() { kill(p,SIGTERM) }
            process.terminate()
            DispatchQueue.global().asyncAfter(deadline:.now()+3) { [process] in
                for p in family { kill(p,SIGKILL) }
                if process.isRunning { kill(pid,SIGKILL) }
            }
        }
    }

    /// The tool's children and their children (the CLIs start helpers such as node).
    static func descendants(_ pid:pid_t) -> [pid_t] {
        var found = [pid_t](), queue = [pid]
        while let next = queue.popLast(), found.count < 256 {
            var buf = [pid_t](repeating:0,count:128)
            let n = proc_listchildpids(next,&buf,Int32(buf.count*MemoryLayout<pid_t>.size))
            guard n > 0 else { continue }
            let kids = buf.prefix(min(Int(n),buf.count)).filter { $0 > 0 }
            found += kids; queue += kids
        }
        return found
    }

    static func run(_ executable:String,_ arguments:[String],stdin input:String?,environment:[String:String],
                    directory:URL? = nil,timeout:TimeInterval) async throws -> Result {
        let run = Run()
        let work = try directory ?? {
            let d = FileManager.default.temporaryDirectory.appendingPathComponent("osr-ai-"+UUID().uuidString)
            try FileManager.default.createDirectory(at:d,withIntermediateDirectories:true)
            return d
        }()
        defer { if directory == nil { try? FileManager.default.removeItem(at:work) } }
        let p = run.process
        p.executableURL = URL(fileURLWithPath:executable)
        p.arguments = arguments
        p.environment = environment
        p.currentDirectoryURL = work
        let inPipe = Pipe(), outPipe = Pipe(), errPipe = Pipe()
        p.standardInput = inPipe; p.standardOutput = outPipe; p.standardError = errPipe
        func drain(_ handle:FileHandle,_ keep:@escaping (Data) -> Void) {
            run.readers.enter()
            DispatchQueue.global(qos:.utility).async {
                defer { run.readers.leave() }
                while let chunk = try? handle.read(upToCount:65536),!chunk.isEmpty { keep(chunk) }
            }
        }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (c:CheckedContinuation<Result,Error>) in
                run.lock.lock(); run.continuation = c; run.lock.unlock()
                if Task.isCancelled { run.finish(.failure(BridgeError(499,"Request cancelled."))); return }
                p.terminationHandler = { proc in
                    DispatchQueue.global().async {
                        // A helper the tool left running may hold the pipes open: don't wait for it long.
                        _ = run.readers.wait(timeout:.now()+2)
                        run.lock.lock(); let o = run.out, e = run.err; run.lock.unlock()
                        run.finish(.success(Result(code:proc.terminationStatus,stdout:String(decoding:o,as:UTF8.self),stderr:String(decoding:e,as:UTF8.self))))
                    }
                }
                do { try p.run() } catch {
                    run.finish(.failure(BridgeError(500,"Could not start \((executable as NSString).lastPathComponent): \(error.localizedDescription)")))
                    return
                }
                drain(outPipe.fileHandleForReading) { d in run.lock.lock(); if run.out.count < maxOutput { run.out.append(d.prefix(maxOutput-run.out.count)) }; run.lock.unlock() }
                drain(errPipe.fileHandleForReading) { d in run.lock.lock(); if run.err.count < maxOutput { run.err.append(d.prefix(maxOutput-run.err.count)) }; run.lock.unlock() }
                let writer = inPipe.fileHandleForWriting
                DispatchQueue.global(qos:.utility).async {
                    if let input { try? writer.write(contentsOf:Data(input.utf8)) }
                    try? writer.close()
                }
                DispatchQueue.global().asyncAfter(deadline:.now()+timeout) {
                    run.stop()
                    run.finish(.failure(BridgeError(504,"The AI took too long to answer (\(Int(timeout))s).")))
                }
            }
        } onCancel: {
            run.stop()
            run.finish(.failure(BridgeError(499,"Request cancelled.")))
        }
    }
}

final class CompanionServer:@unchecked Sendable {
    struct Config {
        var port:UInt16 = 18765
        /// Listen on every interface (Wi-Fi, Tailscale) instead of 127.0.0.1 only.
        var lan = false
        var stateDirectory = URL(fileURLWithPath:NSHomeDirectory()).appendingPathComponent(".socratic-bridge")
        /// The Classic page served at "/".
        var page:URL?
        /// Optional static web directory (serves /js/colpkg.wasm.js, /sw.js, etc.).
        var webDir:URL?
        var ankiConnect = URL(string:"http://127.0.0.1:8765")!
        var ankiConnectKey = ""
        /// Fixed tool paths (tests); nil finds claude, codex, gemini and agy as the Node bridge did.
        var tools:[String:String]?
        var timeout:TimeInterval = 120
        var log:((String) -> Void)?
    }
    static let shared = CompanionServer()
    /// Major version of anki-socratic/contracts/bridge.v1.json served here (in /api/ai/health).
    static let bridgeContract = 1

    private let lock = NSLock()
    private(set) var config = Config()
    private var listener:NWListener?
    private let queue = DispatchQueue(label:"socrates.companion")
    private(set) var running = false
    private(set) var failure:String?
    private var devices = [[String:String]]()
    private var codes = [(hash:String,expires:Date)]()
    private var failures = 0
    private var inFlight = 0
    private var claudeCooldown = Date.distantPast
    private var cachedTools:(Date,[String:String])?
    private var cachedAuth:(Date,[String:CLIAccount])?
    private var loginPath:String?
    private var tailscaleDNS:String?
    private var tailscaleCheckedAt = Date.distantPast
    /// AnkiWeb sync through Anki.app's own Python (scripts in Resources/anki).
    private lazy var anki = HeadlessAnki(stateDir:config.stateDirectory,
                                         scriptDir:Bundle.main.resourceURL?.appendingPathComponent("anki"))

    init(_ config:Config = Config()) { self.config = config; devices = loadDevices() }

    func log(_ s:String) { config.log?(s) }
    @discardableResult private func locked<T>(_ work:() throws -> T) rethrows -> T { lock.lock(); defer { lock.unlock() }; return try work() }

    // MARK: Lifecycle

    /// Starts (or restarts with the new settings) and waits until it listens. Throws if the port is taken.
    func start(_ newConfig:Config? = nil) async throws {
        stop()
        let cfg:Config = locked { if let newConfig { config = newConfig; devices = loadDevices() }; return config }
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        let port = NWEndpoint.Port(rawValue:cfg.port) ?? .any
        let l:NWListener
        if cfg.lan { l = try NWListener(using:params,on:port) }
        else { params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:port); l = try NWListener(using:params) }
        l.newConnectionHandler = { [weak self] c in self?.accept(c) }
        final class Once:@unchecked Sendable { var done = false }
        let once = Once()  // the handler runs on the server's serial queue
        try await withCheckedThrowingContinuation { (c:CheckedContinuation<Void,Error>) in
            l.stateUpdateHandler = { [weak self] state in
                switch state {
                case .ready:
                    if !once.done { once.done = true; c.resume() }
                case .failed(let e),.waiting(let e):
                    self?.listenerFailed(e.localizedDescription)
                    if !once.done { once.done = true; l.cancel(); c.resume(throwing:e) }
                case .cancelled:
                    if !once.done { once.done = true; c.resume(throwing:BridgeError(500,"The companion stopped.")) }
                default: break
                }
            }
            l.start(queue:queue)
        }
        locked { listener = l; running = true; failure = nil; if let p = l.port?.rawValue { config.port = p } }
        refreshTailscale()
        log("Companion ready on \(cfg.lan ? "every network" : "127.0.0.1"):\(cfg.port)")
    }
    private func listenerFailed(_ message:String) { locked { running = false; failure = message } }
    func stop() {
        lock.lock(); let l = listener; listener = nil; running = false; lock.unlock()
        l?.cancel()
    }

    // MARK: Pairing

    static let codeAlphabet = Array("ABCDEFGHJKMNPQRSTUVWXYZ23456789")
    static func sha256(_ s:String) -> String { SHA256.hash(data:Data(s.utf8)).map { String(format:"%02x",$0) }.joined() }
    private var stateFile:URL { config.stateDirectory.appendingPathComponent("devices.json") }
    private func loadDevices() -> [[String:String]] {
        guard let data = try? Data(contentsOf:stateFile),let json = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
              let list = json["devices"] as? [[String:Any]] else { return [] }
        return list.compactMap { d in (d["hash"] as? String).map { ["hash":$0,"label":d["label"] as? String ?? "device","created":d["created"] as? String ?? ""] } }
    }
    private func saveDevices() {
        let fm = FileManager.default
        try? fm.createDirectory(at:config.stateDirectory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        guard let data = try? JSONSerialization.data(withJSONObject:["devices":devices],options:[.prettyPrinted,.sortedKeys]) else { return }
        let tmp = stateFile.appendingPathExtension("tmp")
        fm.createFile(atPath:tmp.path,contents:data,attributes:[.posixPermissions:0o600])
        _ = try? fm.replaceItemAt(stateFile,withItemAt:tmp)
        if !fm.fileExists(atPath:stateFile.path) { try? fm.moveItem(at:tmp,to:stateFile) }
    }
    var pairedCount:Int { lock.lock(); defer { lock.unlock() }; return devices.count }
    /// A one-time code (works once, for 10 minutes) for pairing another device, like ABCD-EFGH.
    func newCode() -> String {
        var bytes = [UInt8](repeating:0,count:8)
        _ = SecRandomCopyBytes(kSecRandomDefault,bytes.count,&bytes)
        let code = String(bytes.map { Self.codeAlphabet[Int($0) % Self.codeAlphabet.count] })
        lock.lock()
        codes = Array(codes.filter { $0.expires > Date() }.suffix(4))+[(Self.sha256(code),Date().addingTimeInterval(600))]
        failures = 0
        lock.unlock()
        return String(code.prefix(4))+"-"+String(code.suffix(4))
    }
    /// A new device token, saved hashed. Used by pairing, and by this Mac's own app and Classic page.
    func issueToken(label:String) -> String {
        var bytes = [UInt8](repeating:0,count:32)
        _ = SecRandomCopyBytes(kSecRandomDefault,bytes.count,&bytes)
        let token = Data(bytes).base64EncodedString().replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"")
        let clean = String(label.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || " _.()'-".unicodeScalars.contains($0) }.prefix(60))
        lock.lock()
        devices.append(["hash":Self.sha256(token),"label":clean.isEmpty ? "device" : clean,"created":ISO8601DateFormatter().string(from:Date())])
        saveDevices()
        lock.unlock()
        log("Paired: \(clean)")
        return token
    }
    func accepts(_ token:String?) -> Bool {
        guard let token,token.count >= 20 else { return false }
        let h = Data(Self.sha256(token).utf8)
        lock.lock(); defer { lock.unlock() }
        var ok = false
        for d in devices { if let stored = d["hash"],Self.equal(Data(stored.utf8),h) { ok = true } }
        return ok
    }
    /// Forgets every paired device (Node's --unpair-all).
    func unpairAll() { lock.lock(); devices = []; codes = []; saveDevices(); lock.unlock() }
    private static func equal(_ a:Data,_ b:Data) -> Bool {
        guard a.count == b.count,!a.isEmpty else { return false }
        var diff:UInt8 = 0
        for (x,y) in zip(a,b) { diff |= x ^ y }
        return diff == 0
    }
    func redeem(_ code:String,label:String) throws -> String {
        let clean = code.uppercased().filter { $0.isLetter || $0.isNumber }
        lock.lock()
        codes = codes.filter { $0.expires > Date() }
        guard !codes.isEmpty else { lock.unlock(); throw BridgeError(410,"No pairing code is active. Ask for a new one on the Mac.") }
        let h = Data(Self.sha256(clean).utf8)
        guard let index = codes.firstIndex(where:{ Self.equal(Data($0.hash.utf8),h) }) else {
            failures += 1
            if failures >= 5 { codes = []; failures = 0; log("Pairing codes cancelled after 5 wrong tries.") }
            lock.unlock()
            throw BridgeError(403,"That pairing code is wrong.")
        }
        codes.remove(at:index)
        lock.unlock()
        return issueToken(label:label)
    }

    // MARK: Connections

    private func accept(_ c:NWConnection) {
        let task = Box()
        c.stateUpdateHandler = { state in
            switch state { case .failed,.cancelled: task.cancel(); default: break }
        }
        c.start(queue:queue)
        read(c,buffer:Data(),task:task)
    }
    private final class Box:@unchecked Sendable {
        let lock = NSLock()
        var task:Task<Void,Never>?
        var cancelled = false
        func cancel() { lock.lock(); cancelled = true; let t = task; lock.unlock(); t?.cancel() }
        func set(_ t:Task<Void,Never>) { lock.lock(); task = t; let c = cancelled; lock.unlock(); if c { t.cancel() } }
    }
    private func read(_ c:NWConnection,buffer:Data,task:Box) {
        c.receive(minimumIncompleteLength:1,maximumLength:65536) { [weak self] data,_,complete,error in
            guard let self else { c.cancel(); return }
            var buf = buffer
            if let data { buf.append(data) }
            switch Self.parse(buf) {
            case .incomplete:
                if complete || error != nil { c.cancel(); return }
                self.read(c,buffer:buf,task:task)
            case .failed(let response):
                self.send(c,response)
            case .done(let request):
                let peer:String = { if case .hostPort(let h,_) = c.endpoint { return "\(h)" }; return "" }()
                task.set(Task { [weak self] in
                    guard let self else { return }
                    let response = await self.respond(request,peer:peer)
                    if !Task.isCancelled { self.send(c,response) } else { c.cancel() }
                })
                // A client that hangs up cancels its request (and stops the AI tool).
                c.receive(minimumIncompleteLength:1,maximumLength:1) { _,_,complete,error in
                    if complete || error != nil { task.cancel() }
                }
            }
        }
    }
    private func send(_ c:NWConnection,_ r:HTTPResponse) {
        c.send(content:r.serialized(),completion:.contentProcessed { _ in c.cancel() })
    }
    enum Parsed { case incomplete, failed(HTTPResponse), done(HTTPRequest) }
    static let maxBody = 10*1024*1024
    static func parse(_ buf:Data) -> Parsed {
        guard let end = buf.range(of:Data("\r\n\r\n".utf8)) else {
            return buf.count > 65536 ? .failed(.json(431,["error":"Headers too large."])) : .incomplete
        }
        let head = String(decoding:buf[buf.startIndex..<end.lowerBound],as:UTF8.self)
        var lines = head.components(separatedBy:"\r\n")
        let first = lines.removeFirst().split(separator:" ")
        guard first.count == 3 else { return .failed(.json(400,["error":"Bad request."])) }
        var headers = [String:String]()
        for line in lines {
            guard let colon = line.firstIndex(of:":") else { continue }
            headers[line[..<colon].trimmingCharacters(in:.whitespaces).lowercased()] = line[line.index(after:colon)...].trimmingCharacters(in:.whitespaces)
        }
        if headers["transfer-encoding"] != nil { return .failed(.json(411,["error":"Send a Content-Length."])) }
        let length = Int(headers["content-length"] ?? "0") ?? -1
        guard length >= 0 else { return .failed(.json(400,["error":"Bad Content-Length."])) }
        guard length <= maxBody else { return .failed(.json(413,["error":"Request too large"])) }
        let bodyStart = end.upperBound
        guard buf.count - (bodyStart - buf.startIndex) >= length else { return .incomplete }
        let target = String(first[1])
        let comps = URLComponents(string:"http://127.0.0.1"+(target.hasPrefix("/") ? target : "/"+target))
        var query = [String:String]()
        for item in comps?.queryItems ?? [] { query[item.name] = item.value ?? "" }
        return .done(HTTPRequest(method:String(first[0]).uppercased(),path:comps?.percentEncodedPath ?? "/",query:query,headers:headers,
                                 body:buf.subdata(in:bodyStart..<bodyStart+length)))
    }

    // MARK: Routing

    // Localhost, private LAN, Tailscale addresses, *.ts.net and *.local; never "null" (file:// pages, sandboxed frames).
    static let hostPart = #"(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net|[a-z0-9-]+\.local)"#
    static func matches(_ text:String,_ pattern:String) -> Bool {
        text.range(of:pattern,options:[.regularExpression,.caseInsensitive]) != nil
    }
    static func originAllowed(_ origin:String?) -> Bool { origin == nil || matches(origin!,"^https?://"+hostPart+#"(:\d+)?$"#) }
    static func hostAllowed(_ host:String?) -> Bool { matches(host ?? "","^"+hostPart+#"(:\d+)?$"#) }
    static func pairOriginOK(_ origin:String?,host:String?) -> Bool {
        guard let origin = origin else { return true }
        guard let u = URLComponents(string:origin), let oh = u.host else { return false }
        let oHost = (oh.contains(":") ? "[\(oh)]" : oh) + (u.port.map { ":\($0)" } ?? "")
        let h = (host ?? "").lowercased()
        if oHost.lowercased() == h { return true }
        let loop = #"^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$"#
        func port(_ s:String) -> String { s.range(of:#":(\d+)$"#,options:.regularExpression).map { String(s[$0].dropFirst()) } ?? "" }
        return matches(oHost,loop) && matches(h,loop) && port(oHost) == port(h)
    }

    func respond(_ req:HTTPRequest,peer:String) async -> HTTPResponse {
        var r = await route(req)
        if let origin = req.header("origin"),Self.originAllowed(origin) { r.headers.append(("Access-Control-Allow-Origin",origin)) }
        r.headers += [("Vary","Origin"),("Access-Control-Allow-Methods","GET, POST, OPTIONS"),("Access-Control-Allow-Headers","Content-Type, X-OSR-Token"),
                      ("X-Content-Type-Options","nosniff"),("Referrer-Policy","no-referrer")]
        return r
    }
    static func token(_ req:HTTPRequest) -> String? {
        if let t = req.header("x-osr-token"),!t.isEmpty { return t }
        if let auth = req.header("authorization"),auth.lowercased().hasPrefix("bearer ") { return String(auth.dropFirst(7)).trimmingCharacters(in:.whitespaces) }
        return nil
    }
    private func route(_ req:HTTPRequest) async -> HTTPResponse {
        guard Self.hostAllowed(req.header("host")) else { return .json(421,["error":"Unknown host name."]) }
        guard Self.originAllowed(req.header("origin")) else { return .json(403,["error":"Requests from this page are not allowed. Open Neurogenesis from the companion's own address."]) }
        if req.method == "OPTIONS" { return HTTPResponse(status:204) }
        let path = req.path
        if path.hasPrefix("/api/") {
            if req.method == "POST" && !(req.header("content-type") ?? "").lowercased().hasPrefix("application/json") {
                return .json(415,["error":"Send JSON (Content-Type: application/json)."])
            }
            if path == "/api/pair" && req.method == "POST" {
                // Only the companion's own page: any LAN page passes originAllowed, and its wrong
                // codes would use up the pairing code's tries.
                guard Self.pairOriginOK(req.header("origin"), host:req.header("host")) else {
                    return .json(403,["error":"Pair from the companion's own page."])
                }
                do {
                    let body = (try? JSONSerialization.jsonObject(with:req.body.isEmpty ? Data("{}".utf8) : req.body) as? [String:Any]) ?? [:]
                    let token = try redeem(body["code"] as? String ?? "",label:body["label"] as? String ?? "device")
                    return .json(200,["ok":true,"token":token])
                } catch let e as BridgeError { return .json(e.status,["error":e.message]) }
                catch { return .json(400,["error":"Invalid request."]) }
            }
            guard accepts(Self.token(req)) else {
                return .json(401,["error":"This device isn't paired with the Mac companion. Enter the pairing code shown on the Mac.","pairing":"required"])
            }
            switch (path,req.method) {
            case ("/api/pair/new","POST"):
                var out:[String:Any] = ["ok":true,"code":newCode(),"expiresInSec":600]
                if let shared = sharedAddress() { out["address"] = shared }
                return .json(200,out)
            case ("/api/ai/health",_): return .json(200,await health(refresh:req.query["refresh"] == "1"))
            case ("/api/ai/models",_): return .json(200,models())
            case ("/api/ai/ask","POST"): return await ask(req.body)
            case ("/api/ai/login","POST"): return await authAction(req.body,signIn:true)
            case ("/api/ai/logout","POST"): return await authAction(req.body,signIn:false)
            case ("/api/ocr","POST"): return await ocr(req.body)
            case ("/api/ankiconnect","POST"): return await ankiConnect(req.body)
            case ("/api/anki/status","GET"):
                if anki.running,let live = try? await anki.call("status",[:]) { return .json(200,live) }
                return .json(200,anki.fastStatus(refresh:req.query["refresh"] == "1"))
            case ("/api/anki/call","POST"),("/api/anki/login","POST"),("/api/anki/logout","POST"):
                return await ankiWeb(path,req.body)
            case ("/api/media","GET"): return localAnkiMedia(req.query["name"] ?? "")
            case ("/api/addons/local","GET"): return .json(200,["ok":true,"addons":localAddonsList()])
            case ("/api/addons/import","POST"): return importLocalAddon(req.body)
            case ("/api/app/update","GET"): return .json(200,AppUpdater.shared.statusDictionary())
            case ("/api/app/update/check","POST"):
                do {
                    _ = try await AppUpdater.shared.check(interactive:true)
                    return .json(200,AppUpdater.shared.statusDictionary())
                } catch {
                    var st = AppUpdater.shared.statusDictionary()
                    st["ok"] = false; st["error"] = error.localizedDescription
                    return .json(502,st)
                }
            case ("/api/app/update/install","POST"):
                let tag = AppUpdater.shared.latestTag
                guard await MainActor.run(body: { AppUpdater.confirmInstall(tag: tag) }) else {
                    return .json(200,["ok":false,"cancelled":true,"error":"Update not installed."])
                }
                Task.detached { try? await AppUpdater.shared.install() }
                return .json(200,["ok":true,"installing":true,"progress":"Downloading update…"])
            case ("/api/app/update/autocheck","POST"):
                let o = (try? JSONSerialization.jsonObject(with:req.body.isEmpty ? Data("{}".utf8) : req.body) as? [String:Any]) ?? [:]
                if let enabled = o["enabled"] as? Bool { AppUpdater.shared.autoCheckEnabled = enabled }
                return .json(200,AppUpdater.shared.statusDictionary())
            default: return .json(404,["error":"Not found"])
            }
        }
        if (path == "/" || path == "/index.html" || path == "/standalone.html"),req.method == "GET" || req.method == "HEAD",
           let page = config.page,let data = try? Data(contentsOf:page) {
            let etag = "\"" + Insecure.SHA1.hash(data:data).prefix(8).map { String(format:"%02x",$0) }.joined() + "\""
            if req.header("if-none-match") == etag { return HTTPResponse(status:304,headers:[("ETag",etag),("Cache-Control","no-cache")]) }
            return HTTPResponse(status:200,headers:[("Content-Type","text/html; charset=utf-8"),("ETag",etag),("Cache-Control","no-cache")],body:req.method == "HEAD" ? Data() : data)
        }
        if req.method == "GET" || req.method == "HEAD", let webDir = config.webDir {
            let clean = (path.hasPrefix("/") ? String(path.dropFirst()) : path)
            let parts = clean.split(separator:"/").compactMap { String($0).removingPercentEncoding }
            if !parts.isEmpty, parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." && !$0.hasPrefix(".") && !$0.contains("/") && !$0.contains("\\") }) {
                let target = parts.reduce(webDir) { $0.appendingPathComponent($1) }
                if let data = try? Data(contentsOf:target) {
                    let ext = target.pathExtension.lowercased()
                    let mime = ["js":"application/javascript; charset=utf-8","html":"text/html; charset=utf-8","css":"text/css; charset=utf-8",
                                "svg":"image/svg+xml","woff2":"font/woff2","png":"image/png","webp":"image/webp","jpg":"image/jpeg",
                                "jpeg":"image/jpeg","gif":"image/gif","wav":"audio/wav","json":"application/json; charset=utf-8"][ext] ?? "application/octet-stream"
                    // web/assets/ names carry a hash of their bytes, so they never change: keep them for good.
                    let cache = parts.count == 2 && parts[0] == "assets" ? "public, max-age=31536000, immutable" : "no-cache"
                    let etag = "\"" + Insecure.SHA1.hash(data:data).prefix(8).map { String(format:"%02x",$0) }.joined() + "\""
                    if req.header("if-none-match") == etag { return HTTPResponse(status:304,headers:[("ETag",etag),("Cache-Control",cache)]) }
                    return HTTPResponse(status:200,headers:[("Content-Type",mime),("ETag",etag),("Cache-Control",cache)],body:req.method == "HEAD" ? Data() : data)
                }
            }
        }
        return .text(404,"Not found")
    }

    /// AnkiWeb sync through Anki's own engine (HeadlessAnki.swift). The AnkiWeb password passes
    /// through to Anki's sync code once and is never logged or kept.
    private func ankiWeb(_ path:String,_ body:Data) async -> HTTPResponse {
        guard let o = try? JSONSerialization.jsonObject(with:body.isEmpty ? Data("{}".utf8) : body) as? [String:Any] else {
            return .json(400,["error":"Invalid JSON request body."])
        }
        let tool:String, input:[String:Any]
        switch path {
        case "/api/anki/login":
            tool = "login"
            input = ["user":String((o["user"] as? String ?? "").prefix(320)),"pass":String((o["pass"] as? String ?? "").prefix(1024))]
        case "/api/anki/logout":
            tool = "logout"; input = [:]
        default:
            tool = o["tool"] as? String ?? ""
            guard HeadlessAnki.tools.contains(tool) else { return .json(403,["error":"Headless Anki tool \"\(tool)\" is not allowed through the bridge."]) }
            if let i = o["input"],!(i is NSNull) {
                guard let d = i as? [String:Any] else { return .json(400,["error":"input must be a JSON object."]) }
                input = d
            } else { input = [:] }
        }
        do {
            let out = try await anki.call(tool,input)
            if tool == "login" || tool == "logout" { _ = anki.fastStatus(refresh:true) }
            let failed = (out as? [String:Any])?["ok"] as? Bool == false
            return .json(failed && (tool == "login" || tool == "logout") ? 400 : 200,out)
        } catch let e as BridgeError {
            return .json(e.status,["error":e.message])
        } catch {
            return .json(500,["error":error.localizedDescription])
        }
    }

    private func authAction(_ body:Data,signIn:Bool) async -> HTTPResponse {
        guard let o = try? JSONSerialization.jsonObject(with:body.isEmpty ? Data("{}".utf8) : body) as? [String:Any],
              let provider = o["provider"] as? String,!provider.isEmpty else {
            return .json(400,["error":"Missing provider."])
        }
        do {
            let status = signIn ? try await self.signIn(provider:provider) : try await self.signOut(provider:provider)
            return .json(200,[
                "ok":true,"provider":status.provider,"installed":status.installed,"signedIn":status.signedIn,
                "account":status.account,"detail":status.detail,"canSignInInApp":status.canSignInInApp,"canSignOut":status.canSignOut
            ])
        } catch let e as BridgeError {
            return .json(e.status,["error":e.message])
        } catch {
            return .json(500,["error":error.localizedDescription])
        }
    }

    /// Returns a persistent auto-paired device token for the built-in Mac WebView (stored 0600 in ~/.socratic-bridge/mac-app-token).
    func localAppToken() -> String {
        let tokenFile = config.stateDirectory.appendingPathComponent("mac-app-token")
        if let existing = (try? String(contentsOf:tokenFile,encoding:.utf8))?.trimmingCharacters(in:.whitespacesAndNewlines),
           !existing.isEmpty, accepts(existing) {
            return existing
        }
        let token = issueToken(label:"Socrates Mac app")
        try? FileManager.default.createDirectory(at:config.stateDirectory,withIntermediateDirectories:true)
        try? Data(token.utf8).write(to:tokenFile,options:.atomic)
        try? FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:tokenFile.path)
        return token
    }

    // MARK: Addresses

    /// IPv4 addresses of this Mac: (Wi-Fi / Ethernet, Tailscale 100.x).
    static func addresses() -> (lan:String?,tailscale:String?) {
        var lan:String?, ts:String?
        var list:UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0,let first = list else { return (nil,nil) }
        defer { freeifaddrs(list) }
        for p in sequence(first:first,next:{ $0.pointee.ifa_next }) {
            guard let sa = p.pointee.ifa_addr,sa.pointee.sa_family == UInt8(AF_INET),(Int32(p.pointee.ifa_flags) & IFF_LOOPBACK) == 0 else { continue }
            var host = [CChar](repeating:0,count:Int(NI_MAXHOST))
            guard getnameinfo(sa,socklen_t(sa.pointee.sa_len),&host,socklen_t(host.count),nil,0,NI_NUMERICHOST) == 0 else { continue }
            let ip = String(cString:host)
            if ip.hasPrefix("100.") { ts = ts ?? ip } else { lan = lan ?? ip }
        }
        return (lan,ts)
    }
    /// The address other devices should use, when access from the network is on.
    func sharedAddress() -> String? {
        guard config.lan else { return nil }
        let a = Self.addresses()
        if let dns = tailscaleDNS { return dns }
        if let ip = a.lan ?? a.tailscale { return "http://\(ip):\(config.port)" }
        return nil
    }
    private func refreshTailscale() {
        lock.lock()
        guard Date().timeIntervalSince(tailscaleCheckedAt) > 60 else { lock.unlock(); return }
        tailscaleCheckedAt = Date()
        lock.unlock()
        let candidates = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale","/opt/homebrew/bin/tailscale","/usr/local/bin/tailscale"]
        guard let bin = candidates.first(where:{ FileManager.default.isExecutableFile(atPath:$0) }) else { return }
        Task.detached { [weak self] in
            guard let self,let r = try? await CLIRunner.run(bin,["status","--json"],stdin:nil,environment:self.environment(for:bin),timeout:2),
                  let json = try? JSONSerialization.jsonObject(with:Data(r.stdout.utf8)) as? [String:Any],
                  let dns = (json["Self"] as? [String:Any])?["DNSName"] as? String,!dns.isEmpty else { return }
            self.setTailscale("https://"+dns.trimmingCharacters(in:CharacterSet(charactersIn:".")))
        }
    }
    private func setTailscale(_ url:String) { locked { tailscaleDNS = url } }
    func health(refresh:Bool) async -> [String:Any] {
        let tools = await detectTools(refresh:refresh)
        let accounts = await authStatuses(refresh:refresh)
        let a = Self.addresses()
        let dns = locked { tailscaleDNS }
        let port = config.port
        var encodedAccounts = [String:[String:Any]]()
        for (k,v) in accounts {
            encodedAccounts[k] = ["provider":v.provider,"installed":v.installed,"signedIn":v.signedIn,"account":v.account,"detail":v.detail,"canSignInInApp":v.canSignInInApp,"canSignOut":v.canSignOut]
        }
        return ["ok":true,"paired":true,"contract":Self.bridgeContract,"platform":"darwin","native":true,"lan":config.lan,
                "lanUrl":"http://\(a.lan ?? "127.0.0.1"):\(port)",
                "tailscaleUrl":(dns ?? a.tailscale.map { "http://\($0):\(port)" }).map { $0 as Any } ?? NSNull(),
                "tailscaleIpUrl":a.tailscale.map { "http://\($0):\(port)" as Any } ?? NSNull(),
                "providers":["antigravity":tools["agy"] != nil,"claude":tools["claude"] != nil || tools["agy"] != nil,"gemini":tools["gemini"] != nil || tools["agy"] != nil,"chatgpt":tools["codex"] != nil],
                "accounts":encodedAccounts,"ankiHeadless":anki.fastStatus(refresh:refresh)]
    }
    /// The models each provider takes through its CLI, for pickers on other devices.
    func models() -> [String:Any] {
        var out = [String:Any]()
        for (key,list) in ModelCatalogue.companion {
            out[key] = list.map { e -> [String:Any] in ["id":e.id,"label":e.label,"sub":e.sub,"efforts":e.efforts] }
        }
        return ["ok":true,"providers":out]
    }

    // MARK: Command-line tools

    static let billing:Set<String> = ["ANTHROPIC_API_KEY","OPENAI_API_KEY","GEMINI_API_KEY","GOOGLE_API_KEY"]
    /// PATH as a login shell sees it (apps opened from Finder get a short PATH). The shell runs a fixed command.
    private func shellPath() async -> String {
        if let cached = locked({ loginPath }) { return cached }
        var path = ""
        if config.tools == nil,let r = try? await CLIRunner.run("/bin/zsh",["-lc","printf %s \"$PATH\""],stdin:nil,environment:ProcessInfo.processInfo.environment,timeout:5),r.code == 0 { path = r.stdout }
        locked { loginPath = path }
        return path
    }
    func environment(for bin:String) -> [String:String] {
        var env = ProcessInfo.processInfo.environment.filter { !Self.billing.contains($0.key) }
        let home = NSHomeDirectory()
        lock.lock(); let login = loginPath ?? ""; lock.unlock()
        let extra = [(bin as NSString).deletingLastPathComponent,"\(home)/.local/bin","\(home)/.npm-global/bin","\(home)/.local/node/bin","/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin"]
        var seen = Set<String>()
        env["PATH"] = (extra+login.split(separator:":").map(String.init)+(env["PATH"] ?? "").split(separator:":").map(String.init))
            .filter { !$0.isEmpty && seen.insert($0).inserted }.joined(separator:":")
        env["GEMINI_CLI_TRUST_WORKSPACE"] = "true"
        return env
    }
    private static func toolCandidates() -> [(provider:String,bin:String,paths:[String])] {
        let home = NSHomeDirectory()
        return [
            ("antigravity","agy",["\(home)/.local/bin/agy","/opt/homebrew/bin/agy","/usr/local/bin/agy"]),
            ("claude","claude",["\(home)/.local/bin/claude","\(home)/.npm-global/bin/claude","/opt/homebrew/bin/claude","/usr/local/bin/claude"]),
            ("gemini","gemini",["\(home)/.local/bin/gemini","\(home)/.npm-global/bin/gemini","/opt/homebrew/bin/gemini","/usr/local/bin/gemini"]),
            ("chatgpt","codex",["\(home)/.codex/bin/codex","/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex","\(home)/.local/bin/codex","\(home)/.npm-global/bin/codex","/opt/homebrew/bin/codex","/usr/local/bin/codex"]),
        ]
    }
    static func preferredLocalProvider() -> String? {
        for item in toolCandidates() {
            if item.paths.contains(where:{ FileManager.default.isExecutableFile(atPath:$0) }) { return item.provider }
        }
        return nil
    }
    func detectTools(refresh:Bool = false) async -> [String:String] {
        if let fixed = config.tools { return fixed }
        if !refresh,let (at,found) = locked({ cachedTools }),Date().timeIntervalSince(at) < 45 { return found }
        let path = await shellPath()
        var found = [String:String]()
        for item in Self.toolCandidates() {
            let dirs = path.split(separator:":").map { "\($0)/\(item.bin)" }
            if let hit = (item.paths+dirs).first(where:{ FileManager.default.isExecutableFile(atPath:$0) }) { found[item.bin] = hit }
        }
        locked { cachedTools = (Date(),found) }
        return found
    }
    private func forgetTools() { locked { cachedTools = nil } }
    private func forgetAuth() { locked { cachedAuth = nil } }

    func authStatuses(refresh:Bool = false) async -> [String:CLIAccount] {
        if !refresh,let (at,found) = locked({ cachedAuth }),Date().timeIntervalSince(at) < 15 { return found }
        let tools = await detectTools(refresh:refresh)
        let providers = ["antigravity","claude","gemini","chatgpt"]
        var out = [String:CLIAccount]()
        await withTaskGroup(of:(String,CLIAccount).self) { group in
            for p in providers {
                group.addTask { (p,await self.inspectAuth(provider:p,tools:tools)) }
            }
            for await (p,account) in group { out[p] = account }
        }
        locked { cachedAuth = (Date(),out) }
        return out
    }
    func authStatus(for provider:String,refresh:Bool = false) async -> CLIAccount {
        let p = provider.lowercased()
        if !refresh,let (at,found) = locked({ cachedAuth }),Date().timeIntervalSince(at) < 15,let hit = found[p] { return hit }
        let tools = await detectTools(refresh:refresh)
        let status = await inspectAuth(provider:p,tools:tools)
        locked {
            var current = cachedAuth?.1 ?? [:]
            current[p] = status
            cachedAuth = (Date(),current)
        }
        return status
    }
    private func inspectAuth(provider:String,tools:[String:String]) async -> CLIAccount {
        _ = await shellPath()
        let home = NSHomeDirectory()
        switch provider {
        case "antigravity","agy":
            guard let bin = tools["agy"] else {
                return CLIAccount(provider:"antigravity",installed:false,signedIn:false,account:"",detail:"Antigravity CLI (agy) isn't installed on this Mac.",canSignInInApp:true,canSignOut:true)
            }
            if let r = try? await CLIRunner.run(bin,["login","--status"],stdin:nil,environment:environment(for:bin),timeout:8),r.code == 0 {
                let firstLine = r.stdout.components(separatedBy:.newlines).map { $0.trimmingCharacters(in:.whitespaces) }.first { !$0.isEmpty } ?? ""
                var who = firstLine
                if who.hasPrefix("Signed in as ") { who = String(who.dropFirst("Signed in as ".count)) }
                if who.hasSuffix(".") { who = String(who.dropLast()) }
                return CLIAccount(provider:"antigravity",installed:true,signedIn:true,account:who,detail:"Using your Antigravity account credits.",canSignInInApp:true,canSignOut:true)
            }
            return CLIAccount(provider:"antigravity",installed:true,signedIn:false,account:"",detail:"Not signed in. Sign in with Antigravity to use your normal credits.",canSignInInApp:true,canSignOut:true)
        case "claude":
            guard let bin = tools["claude"] else {
                return CLIAccount(provider:"claude",installed:false,signedIn:false,account:"",detail:"Claude CLI isn't installed on this Mac.",canSignInInApp:true,canSignOut:true)
            }
            if let r = try? await CLIRunner.run(bin,["auth","status"],stdin:nil,environment:environment(for:bin),timeout:8),
               let o = Self.jsonObject(r.stdout),o["loggedIn"] as? Bool == true {
                let email = (o["email"] as? String)?.trimmingCharacters(in:.whitespaces) ?? ""
                let plan = (o["subscriptionType"] as? String)?.trimmingCharacters(in:.whitespaces) ?? ""
                let who = [email,plan.isEmpty ? "" : plan.capitalized].filter { !$0.isEmpty }.joined(separator:" · ")
                return CLIAccount(provider:"claude",installed:true,signedIn:true,account:who.isEmpty ? "Claude account" : who,detail:"Using your Claude subscription credits.",canSignInInApp:true,canSignOut:true)
            }
            return CLIAccount(provider:"claude",installed:true,signedIn:false,account:"",detail:"Not signed in. Sign in with your Claude account.",canSignInInApp:true,canSignOut:true)
        case "gemini":
            guard tools["gemini"] != nil else {
                return CLIAccount(provider:"gemini",installed:false,signedIn:false,account:"",detail:"Gemini CLI isn't installed on this Mac.",canSignInInApp:false,canSignOut:false)
            }
            let credsURL = URL(fileURLWithPath:home).appendingPathComponent(".gemini/oauth_creds.json")
            let accountsURL = URL(fileURLWithPath:home).appendingPathComponent(".gemini/google_accounts.json")
            let credsSize = (try? FileManager.default.attributesOfItem(atPath:credsURL.path)[.size] as? NSNumber)?.intValue ?? 0
            let active = (try? Data(contentsOf:accountsURL)).flatMap { try? JSONSerialization.jsonObject(with:$0) as? [String:Any] }?["active"] as? String
            let cleanActive = active?.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
            if credsSize > 10 || !cleanActive.isEmpty {
                return CLIAccount(provider:"gemini",installed:true,signedIn:true,account:cleanActive.isEmpty ? "Google account" : cleanActive,detail:"Using your Google account via Gemini CLI.",canSignInInApp:false,canSignOut:false)
            }
            return CLIAccount(provider:"gemini",installed:true,signedIn:false,account:"",detail:"Not signed in. Open Terminal to sign in with Gemini CLI, or use Antigravity for Gemini 4.",canSignInInApp:false,canSignOut:false)
        case "chatgpt","openai":
            guard let bin = tools["codex"] else {
                return CLIAccount(provider:"chatgpt",installed:false,signedIn:false,account:"",detail:"ChatGPT Codex CLI isn't installed on this Mac.",canSignInInApp:true,canSignOut:true)
            }
            if let r = try? await CLIRunner.run(bin,["login","status"],stdin:nil,environment:environment(for:bin),timeout:5),r.code == 0 {
                let text = (r.stdout+"\n"+r.stderr).trimmingCharacters(in:.whitespacesAndNewlines)
                if text.range(of:#"not logged|logged out|unauthenticated"#,options:[.regularExpression,.caseInsensitive]) == nil {
                    return CLIAccount(provider:"chatgpt",installed:true,signedIn:true,account:text.components(separatedBy:.newlines).first ?? "ChatGPT account",detail:"Using your ChatGPT account credits.",canSignInInApp:true,canSignOut:true)
                }
            }
            return CLIAccount(provider:"chatgpt",installed:true,signedIn:false,account:"",detail:"Not signed in. Sign in with ChatGPT to use your normal credits.",canSignInInApp:true,canSignOut:true)
        default:
            return CLIAccount(provider:provider,installed:false,signedIn:false,account:"",detail:"Unknown provider.",canSignInInApp:false,canSignOut:false)
        }
    }
    func signIn(provider:String) async throws -> CLIAccount {
        let p = provider.lowercased()
        let tools = await detectTools(refresh:true)
        _ = await shellPath()
        switch p {
        case "antigravity","agy":
            guard let bin = tools["agy"] else { throw BridgeError(500,"Antigravity CLI (agy) isn't installed on this Mac.") }
            let r = try await CLIRunner.run(bin,["login"],stdin:nil,environment:environment(for:bin),timeout:180)
            guard r.code == 0 else {
                let msg = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300))
                throw BridgeError(500,msg.isEmpty ? "Antigravity sign-in didn't finish." : msg)
            }
            forgetAuth()
            return await authStatus(for:"antigravity",refresh:true)
        case "claude":
            guard let bin = tools["claude"] else { throw BridgeError(500,"Claude CLI isn't installed on this Mac.") }
            let r = try await CLIRunner.run(bin,["auth","login","--claudeai"],stdin:nil,environment:environment(for:bin),timeout:180)
            guard r.code == 0 else {
                let msg = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300))
                throw BridgeError(500,msg.isEmpty ? "Claude sign-in didn't finish." : msg)
            }
            forgetAuth()
            return await authStatus(for:"claude",refresh:true)
        case "chatgpt","openai":
            guard let bin = tools["codex"] else { throw BridgeError(500,"ChatGPT Codex CLI isn't installed on this Mac.") }
            let r = try await CLIRunner.run(bin,["login"],stdin:nil,environment:environment(for:bin),timeout:180)
            guard r.code == 0 else {
                let msg = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300))
                throw BridgeError(500,msg.isEmpty ? "ChatGPT sign-in didn't finish." : msg)
            }
            forgetAuth()
            return await authStatus(for:"chatgpt",refresh:true)
        case "gemini":
            guard let bin = tools["gemini"] else { throw BridgeError(500,"Gemini CLI isn't installed on this Mac.") }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("osr-gemini-auth-"+UUID().uuidString)
            try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
            let script = dir.appendingPathComponent("sign-in.command")
            let escaped = bin.replacingOccurrences(of:"'",with:"'\\''")
            try "#!/bin/sh\nexec '\(escaped)'\n".write(to:script,atomically:true,encoding:.utf8)
            try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:script.path)
            _ = try await CLIRunner.run("/usr/bin/open",["-a","Terminal",script.path],stdin:nil,environment:environment(for:bin),timeout:10)
            var current = await authStatus(for:"gemini",refresh:true)
            current.detail = "Finish Google sign-in in the Terminal window, then click Refresh."
            return current
        default:
            throw BridgeError(400,"Unknown provider: \(p)")
        }
    }
    func signOut(provider:String) async throws -> CLIAccount {
        let p = provider.lowercased()
        let tools = await detectTools(refresh:true)
        _ = await shellPath()
        switch p {
        case "antigravity","agy":
            guard let bin = tools["agy"] else { throw BridgeError(500,"Antigravity CLI (agy) isn't installed on this Mac.") }
            let r = try await CLIRunner.run(bin,["logout"],stdin:nil,environment:environment(for:bin),timeout:15)
            guard r.code == 0 else {
                let msg = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300))
                throw BridgeError(500,msg.isEmpty ? "Couldn't sign out of Antigravity." : msg)
            }
            forgetAuth()
            return await authStatus(for:"antigravity",refresh:true)
        case "claude":
            guard let bin = tools["claude"] else { throw BridgeError(500,"Claude CLI isn't installed on this Mac.") }
            let r = try await CLIRunner.run(bin,["auth","logout"],stdin:nil,environment:environment(for:bin),timeout:15)
            guard r.code == 0 else {
                let msg = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300))
                throw BridgeError(500,msg.isEmpty ? "Couldn't sign out of Claude." : msg)
            }
            forgetAuth()
            return await authStatus(for:"claude",refresh:true)
        case "chatgpt","openai":
            guard let bin = tools["codex"] else { throw BridgeError(500,"ChatGPT Codex CLI isn't installed on this Mac.") }
            let r = try await CLIRunner.run(bin,["logout"],stdin:nil,environment:environment(for:bin),timeout:15)
            guard r.code == 0 else {
                let msg = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300))
                throw BridgeError(500,msg.isEmpty ? "Couldn't sign out of ChatGPT." : msg)
            }
            forgetAuth()
            return await authStatus(for:"chatgpt",refresh:true)
        case "gemini":
            throw BridgeError(400,"Sign out of Gemini CLI directly in Terminal.")
        default:
            throw BridgeError(400,"Unknown provider: \(p)")
        }
    }

    static func jsonObject(_ raw:String) -> [String:Any]? {
        let s = raw.trimmingCharacters(in:.whitespacesAndNewlines)
        if let o = try? JSONSerialization.jsonObject(with:Data(s.utf8)) as? [String:Any] { return o }
        for line in s.components(separatedBy:.newlines).reversed() {
            let t = line.trimmingCharacters(in:.whitespaces)
            if t.hasPrefix("{"),t.hasSuffix("}"),let o = try? JSONSerialization.jsonObject(with:Data(t.utf8)) as? [String:Any] { return o }
        }
        return nil
    }
    static func text(_ o:[String:Any]?,_ raw:String) -> String {
        if let o {
            for k in ["result","response","text","output"] { if let s = o[k] as? String { return s } }
            if let s = o["structured_output"],JSONSerialization.isValidJSONObject(s),let d = try? JSONSerialization.data(withJSONObject:s) { return String(decoding:d,as:UTF8.self) }
        }
        return raw.trimmingCharacters(in:.whitespacesAndNewlines)
    }
    static func effort(_ e:String,_ allowed:[String]) -> String {
        let e = e.lowercased()
        if allowed.contains(e) { return e }
        if e == "max" { return allowed.contains("xhigh") ? "xhigh" : allowed.contains("high") ? "high" : "medium" }
        if e == "xhigh" && allowed.contains("high") { return "high" }
        return "medium"
    }
    private static let authPromptPattern = #"not logged in|not signed in|unauthorized|authentication|please sign in|login required"#
    private static func check(_ o:[String:Any]?,_ r:CLIRunner.Result,_ name:String) throws {
        if let o,(o["is_error"] as? Bool == true || o["error"] != nil || (o["status"] as? String) == "ERROR") {
            let err = o["error"]
            let rawDetail = (o["result"] as? String)?.nonEmpty ?? ((err as? [String:Any])?["message"] as? String)?.nonEmpty ?? (err as? String)?.nonEmpty ?? "\(name) error"
            if matches(rawDetail,authPromptPattern) {
                throw BridgeError(500,"Sign in to \(name) to use your normal credits. (\(rawDetail))")
            }
            throw BridgeError(500,rawDetail)
        }
        let answered = ["result","response","text"].contains { (o?[$0] as? String)?.nonEmpty != nil }
        if r.code != 0 && !answered {
            let rawDetail = String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300)).nonEmpty ?? "\(name) failed"
            if matches(rawDetail,authPromptPattern) {
                throw BridgeError(500,"Sign in to \(name) to use your normal credits. (\(rawDetail))")
            }
            throw BridgeError(500,rawDetail)
        }
    }
    private func run(_ bin:String,_ args:[String],stdin:String?) async throws -> CLIRunner.Result {
        _ = await shellPath()
        do { return try await CLIRunner.run(bin,args,stdin:stdin,environment:environment(for:bin),timeout:config.timeout) }
        catch let e as BridgeError where e.status == 500 { forgetTools(); throw e }
    }
    func agy(_ bin:String,model:String,effort:String,prompt:String) async throws -> (String,String) {
        let eff = Self.effort(effort,["low","medium","high","xhigh"])
        let target = model == "auto" ? "gemini-4-neon" : model == "claude-haiku-5-5" ? "claude-sonnet-5-5" : model
        var name = target
        if Self.matches(target,#"^(claude-(opus|sonnet|haiku)-5-5|gemini-helium|gemini-4-(neon|carbon|hydrogen))$"#) {
            let suffix = (target == "gemini-helium" || target == "gemini-4-neon" || target == "gemini-4-hydrogen") ? eff : (eff == "xhigh" ? "high" : eff)
            name = target+"-"+suffix
        }
        let r = try await run(bin,["-p",prompt,"--output-format","json","--disable-slash-commands","--model",name,"--effort",eff],stdin:nil)
        let o = Self.jsonObject(r.stdout)
        try Self.check(o,r,"Antigravity CLI")
        return (Self.text(o,r.stdout),name)
    }
    func claude(_ bin:String,model:String,effort:String,prompt:String) async throws -> (String,String) {
        var args = ["-p","--output-format","json","--tools","","--setting-sources","","--strict-mcp-config","--effort",Self.effort(effort,["low","medium","high","xhigh","max"])]
        if model != "auto" { args += ["--model",model] }
        let r = try await run(bin,args,stdin:prompt)
        let o = Self.jsonObject(r.stdout)
        try Self.check(o,r,"Claude CLI")
        return (Self.text(o,r.stdout),(o?["model"] as? String) ?? (model == "auto" ? "claude" : model))
    }
    func gemini(_ bin:String,model:String,prompt:String) async throws -> (String,String) {
        var args = ["--skip-trust","-p","","--output-format","json"]
        if model != "auto" { args += ["--model",model] }
        let r = try await run(bin,args,stdin:prompt)
        let o = Self.jsonObject(r.stdout)
        try Self.check(o,r,"Gemini CLI")
        return (Self.text(o,r.stdout),model == "auto" ? "gemini" : model)
    }
    func codex(_ bin:String,model:String,effort:String,prompt:String) async throws -> (String,String) {
        let eff = Self.effort(effort,["low","medium","high","xhigh","max","ultra","persistent"])
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("osr-codex-"+UUID().uuidString)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:dir) }
        let outFile = dir.appendingPathComponent("answer.txt")
        var args = ["exec","--skip-git-repo-check","--ephemeral","-s","read-only","-c","model_reasoning_effort=\"\(eff)\"","-o",outFile.path]
        if model != "auto" { args += ["-m",model] }
        args.append("-")
        _ = await shellPath()
        let r = try await CLIRunner.run(bin,args,stdin:prompt,environment:environment(for:bin),directory:dir,timeout:config.timeout)
        var text = ((try? String(contentsOf:outFile,encoding:.utf8)) ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
        if text.isEmpty { text = r.stdout.trimmingCharacters(in:.whitespacesAndNewlines) }
        if r.code != 0 && text.isEmpty { throw BridgeError(500,String((r.stderr.isEmpty ? r.stdout : r.stderr).trimmingCharacters(in:.whitespacesAndNewlines).suffix(300)).nonEmpty ?? "ChatGPT CLI failed") }
        return (text,(model == "auto" ? "chatgpt" : model)+" (\(eff))")
    }
    static let claudeSkip = #"credit|quota|limit|exceeded|usage|exhaust|429|capacity|hit your limit|not logged in|unauthorized|authentication|model.*not found|invalid model"#

    /// One AI question through the signed-in CLIs, as the Node bridge's askProvider.
    func askProvider(provider:String,model:String,effort:String,prompt:String) async throws -> [String:Any] {
        let p = provider.lowercased(), m = model.trimmingCharacters(in:.whitespaces).isEmpty ? "auto" : model.trimmingCharacters(in:.whitespaces), eff = effort.lowercased()
        guard Self.matches(m,#"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$"#) else { throw BridgeError(400,"Invalid model name.") }
        guard !prompt.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { throw BridgeError(400,"Empty prompt.") }
        let tools = await detectTools()
        func reply(_ r:(String,String),_ name:String,suffix:String = "") -> [String:Any] { ["text":r.0,"modelApplied":r.1+suffix,"provider":name] }
        switch p {
        case "antigravity","agy":
            guard let agy = tools["agy"] else { throw BridgeError(500,"Antigravity CLI (agy) is not installed on this Mac.") }
            return reply(try await self.agy(agy,model:m == "auto" ? "gemini-4-neon" : m,effort:eff,prompt:prompt),"antigravity")
        case "claude":
            let fallback = m.lowercased().contains("opus") ? "claude-opus-5-5" : "claude-sonnet-5-5"
            let cooling = locked { Date() < claudeCooldown }
            if let bin = tools["claude"],!cooling {
                do { return reply(try await claude(bin,model:m,effort:eff,prompt:prompt),"claude") }
                catch {
                    if Task.isCancelled { throw error }
                    guard let agy = tools["agy"] else { throw error }
                    if Self.matches(error.localizedDescription,Self.claudeSkip) { locked { claudeCooldown = Date().addingTimeInterval(600) } }
                    return reply(try await self.agy(agy,model:fallback,effort:eff,prompt:prompt),"claude",suffix:" (fallback)")
                }
            }
            if let agy = tools["agy"] { return reply(try await self.agy(agy,model:fallback,effort:eff,prompt:prompt),"claude",suffix:cooling ? " (fallback)" : "") }
            throw BridgeError(500,"Neither Claude CLI nor Antigravity CLI is installed on this Mac.")
        case "gemini":
            if (m.hasPrefix("gemini-") && !m.hasPrefix("gemini-2.5-")) || (m == "auto" && tools["agy"] != nil) {
                if let agy = tools["agy"] { return reply(try await self.agy(agy,model:m == "auto" ? "gemini-4-neon" : m,effort:eff,prompt:prompt),"gemini") }
                if m.hasPrefix("gemini-4-"), let bin = tools["gemini"] {
                    let mapped = m == "gemini-4-neon" || m == "gemini-4-carbon" ? "gemini-2.5-pro" : "gemini-2.5-flash"
                    let r = try await gemini(bin,model:mapped,prompt:prompt)
                    return ["text":r.0,"modelApplied":mapped+" (gemini CLI)","provider":"gemini"]
                }
                throw BridgeError(500,"Gemini CLI is not installed on this Mac.")
            }
            if let bin = tools["gemini"] { return reply(try await gemini(bin,model:m,prompt:prompt),"gemini") }
            if let agy = tools["agy"] { return reply(try await self.agy(agy,model:"gemini-4-neon",effort:eff,prompt:prompt),"gemini") }
            throw BridgeError(500,"Gemini CLI (gemini) is not installed on this Mac.")
        case "chatgpt","openai":
            guard let bin = tools["codex"] else { throw BridgeError(500,"ChatGPT Codex CLI not found (install the ChatGPT desktop app or `npm i -g @openai/codex`).") }
            return reply(try await codex(bin,model:m,effort:eff,prompt:prompt),"chatgpt")
        default:
            throw BridgeError(400,"Unknown provider: \(p)")
        }
    }
    private func ask(_ body:Data) async -> HTTPResponse {
        guard locked({ () -> Bool in guard inFlight < 4 else { return false }; inFlight += 1; return true }) else {
            return .json(429,["error":"Too many concurrent AI requests. Please try again in a moment."])
        }
        defer { locked { inFlight = max(0,inFlight-1) } }
        guard let o = try? JSONSerialization.jsonObject(with:body.isEmpty ? Data("{}".utf8) : body) as? [String:Any] else { return .json(400,["error":"Invalid JSON request body."]) }
        do {
            let out = try await askProvider(provider:o["provider"] as? String ?? "claude",model:o["model"] as? String ?? "auto",effort:o["effort"] as? String ?? "medium",prompt:o["prompt"] as? String ?? "")
            return .json(200,out)
        } catch let e as BridgeError { return .json(e.status == 499 || e.status == 504 ? 500 : e.status,["error":e.message]) }
        catch { return .json(500,["error":error.localizedDescription]) }
    }

    private func ocr(_ body:Data) async -> HTTPResponse {
        guard let o = try? JSONSerialization.jsonObject(with:body) as? [String:Any],
              let b64 = o["data"] as? String,!b64.isEmpty,
              let imageData = Data(base64Encoded:b64,options:.ignoreUnknownCharacters),
              imageData.count <= 12_000_000 else {
            return .json(400,["error":"Send base64 image data under 12 MB."])
        }
        return await Task.detached(priority:.userInitiated) {
            do {
                let req = VNRecognizeTextRequest()
                req.recognitionLevel = .accurate
                try VNImageRequestHandler(data:imageData,options:[:]).perform([req])
                let lines = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }
                return HTTPResponse.json(200,["ok":true,"text":lines.joined(separator:"\n")])
            } catch {
                return HTTPResponse.json(500,["error":"OCR failed: \(error.localizedDescription)"])
            }
        }.value
    }

    // MARK: Local Anki Add-ons (Ankimon 1908235722 / Onigiri Kitchen 427107295)

    private func ankiAddonsFolder() -> URL {
        URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support/Anki2/addons21")
    }
    private func findLocalAddonDir(_ id:String) -> (id:String,name:String,version:String,dir:URL)? {
        let map:[String:(name:String,dirs:[String])] = [
            "1908235722": ("Ankimon",["1908235722","Ankimon"]),
            "427107295": ("Onigiri Kitchen",["427107295"]),
        ]
        guard let spec = map[id] else { return nil }
        let base = ankiAddonsFolder()
        let fm = FileManager.default
        for d in spec.dirs {
            let full = base.appendingPathComponent(d)
            var isDir:ObjCBool = false
            if fm.fileExists(atPath:full.path,isDirectory:&isDir), isDir.boolValue {
                let manData = try? Data(contentsOf:full.appendingPathComponent("manifest.json"))
                let man = (manData.flatMap { try? JSONSerialization.jsonObject(with:$0) as? [String:Any] }) ?? [:]
                return (id, man["name"] as? String ?? spec.name, man["version"] as? String ?? "installed", full)
            }
        }
        return nil
    }
    private func localAnkiMedia(_ rawName: String) -> HTTPResponse {
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !name.contains("/"), !name.contains("\\"), !name.contains("..") else {
            return .json(400, ["ok": false, "error": "Invalid media filename."])
        }
        let fm = FileManager.default
        let ankiBase = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support/Anki2")
        var candidates: [URL] = [ankiBase.appendingPathComponent("User 1/collection.media")]
        if let subs = try? fm.contentsOfDirectory(at: ankiBase, includingPropertiesForKeys: nil) {
            for sub in subs {
                let cm = sub.appendingPathComponent("collection.media")
                if !candidates.contains(cm) { candidates.append(cm) }
            }
        }
        for dir in candidates {
            let fileURL = dir.appendingPathComponent(name)
            if fm.fileExists(atPath: fileURL.path), let data = try? Data(contentsOf: fileURL), !data.isEmpty {
                let ext = fileURL.pathExtension.lowercased()
                let mime: String
                switch ext {
                case "png": mime = "image/png"
                case "jpg", "jpeg": mime = "image/jpeg"
                case "gif": mime = "image/gif"
                case "webp": mime = "image/webp"
                case "svg": mime = "image/svg+xml"
                case "mp3": mime = "audio/mpeg"
                case "ogg": mime = "audio/ogg"
                case "wav": mime = "audio/wav"
                case "m4a": mime = "audio/mp4"
                default: mime = "application/octet-stream"
                }
                return .json(200, ["ok": true, "name": name, "type": mime, "data": data.base64EncodedString()])
            }
        }
        return .json(404, ["ok": false, "error": "Media file not found in local Anki collection.media."])
    }
    private func localAddonsList() -> [[String:Any]] {
        ["1908235722","427107295"].compactMap(findLocalAddonDir).map {
            ["id":$0.id,"name":$0.name,"version":$0.version]
        }
    }
    private func importLocalAddon(_ body:Data) -> HTTPResponse {
        guard let o = try? JSONSerialization.jsonObject(with:body.isEmpty ? Data("{}".utf8) : body) as? [String:Any],
              let id = (o["id"] as? String)?.trimmingCharacters(in:.whitespacesAndNewlines) else {
            return .json(400,["error":"Missing add-on id."])
        }
        guard ["1908235722","427107295"].contains(id) else {
            return .json(403,["error":"That add-on id is not supported for import."])
        }
        guard let found = findLocalAddonDir(id) else {
            return .json(404,["error":"Add-on \(id) was not found in your local Anki addons21 folder."])
        }
        if id == "427107295" {
            let uf = found.dir.appendingPathComponent("user_files")
            var kitchenState:Any = NSNull()
            if let names = try? FileManager.default.contentsOfDirectory(atPath:uf.path),
               let f = names.first(where:{ $0.hasPrefix("kitchen_") && $0.hasSuffix(".json") }),
               let d = try? Data(contentsOf:uf.appendingPathComponent(f)),
               let j = try? JSONSerialization.jsonObject(with:d) {
                kitchenState = j
            }
            return .json(200,["ok":true,"id":id,"name":found.name,"version":found.version,"kitchenState":kitchenState])
        }
        let dbURL = found.dir.appendingPathComponent("user_files/ankimon.db")
        var collection = [[String:Any]]()
        var teamIds = [String]()
        if FileManager.default.fileExists(atPath:dbURL.path) {
            var db:OpaquePointer?
            if sqlite3_open_v2(dbURL.path,&db,SQLITE_OPEN_READONLY,nil) == SQLITE_OK {
                defer { sqlite3_close(db) }
                var stmt:OpaquePointer?
                if sqlite3_prepare_v2(db,"SELECT individual_id, is_main, data FROM captured_pokemon",-1,&stmt,nil) == SQLITE_OK {
                    defer { sqlite3_finalize(stmt) }
                    while sqlite3_step(stmt) == SQLITE_ROW {
                        let iid = sqlite3_column_text(stmt,0).map { String(cString:$0) } ?? ""
                        let isMain = sqlite3_column_int(stmt,1) != 0
                        guard let rawPtr = sqlite3_column_text(stmt,2) else { continue }
                        let rawStr = String(cString:rawPtr)
                        if var obj = (try? JSONSerialization.jsonObject(with:Data(rawStr.utf8))) as? [String:Any] {
                            if obj["individual_id"] == nil { obj["individual_id"] = iid }
                            obj["is_main"] = isMain
                            collection.append(obj)
                        }
                    }
                }
                var tStmt:OpaquePointer?
                if sqlite3_prepare_v2(db,"SELECT individual_id FROM team ORDER BY slot_position ASC",-1,&tStmt,nil) == SQLITE_OK {
                    defer { sqlite3_finalize(tStmt) }
                    while sqlite3_step(tStmt) == SQLITE_ROW {
                        if let ptr = sqlite3_column_text(tStmt,0) { teamIds.append(String(cString:ptr)) }
                    }
                }
            }
        }
        return .json(200,["ok":true,"id":id,"name":found.name,"version":found.version,"collection":collection,"teamIds":teamIds])
    }

    // MARK: AnkiConnect

    static func vetAnki(_ raw:Data,key:String) throws -> Data {
        func fail(_ m:String) -> BridgeError { BridgeError(403,m) }
        guard let body = try? JSONSerialization.jsonObject(with:raw) as? [String:Any] else { throw fail("Invalid JSON.") }
        guard let action = body["action"] as? String else { throw fail("Missing action.") }
        let params:[String:Any]
        if body["params"] == nil { params = [:] } else if let p = body["params"] as? [String:Any] { params = p } else { throw fail("params must be an object.") }
        func array(_ k:String) -> [Any]? { params[k] as? [Any] }
        func noFetch(_ k:String) -> Bool { guard let n = params[k] as? [String:Any] else { return false }; return !["picture","audio","video"].contains { n[$0] != nil } }
        let checks:[String:() -> Bool] = [
            "version":{ true },"deckNames":{ true },"deckNamesAndIds":{ true },"modelNames":{ true },"modelNamesAndIds":{ true },
            "modelFieldNames":{ true },"modelTemplates":{ true },"modelStyling":{ true },"findCards":{ true },"cardsInfo":{ true },"notesInfo":{ true },
            "createDeck":{ true },"createModel":{ true },"addNote":{ noFetch("note") },"updateNoteFields":{ noFetch("note") },
            "updateNoteTags":{ true },"addTags":{ true },"suspend":{ true },"unsuspend":{ true },"deleteNotes":{ true },
            "getReviewsOfCards":{ true },"insertReviews":{ array("reviews") != nil },"forgetCards":{ true },
            "setDueDate":{ array("cards") != nil && (params["days"] as? String).map { matches($0,#"^\d{1,5}!?$"#) } == true },
            "setSpecificValueOfCard":{ (array("keys") as? [String]).map { !$0.isEmpty && $0.allSatisfy { ["flags","ivl","reps","lapses"].contains($0) } } == true },
            "changeDeck":{ array("cards") != nil && params["deck"] is String },
            "deleteDecks":{ (array("decks")).map { $0.allSatisfy { $0 is String } } == true },
            "setDeckConfigId":{ array("decks") != nil && (params["configId"] as? NSNumber).map { CFGetTypeID($0) != CFBooleanGetTypeID() && $0.doubleValue == $0.doubleValue.rounded() } == true },
            // Data only: "path" would copy any local file into Anki, and "url" makes Anki fetch for you.
            "storeMediaFile":{
                guard let name = params["filename"] as? String,params["data"] is String,params["path"] == nil,params["url"] == nil else { return false }
                return matches(name,#"^[^\\/:*?"<>|\x00-\x1f]{1,120}$"#) && !matches(name,#"^\.+$"#)
            },
            "sync":{ true },
        ]
        guard let check = checks[action] else { throw fail("AnkiConnect action \"\(action)\" is not allowed through the companion.") }
        guard check() else { throw fail("Those \(action) parameters are not allowed through the companion.") }
        var out:[String:Any] = ["action":action,"version":6,"params":params]
        if !key.isEmpty { out["key"] = key }
        return try JSONSerialization.data(withJSONObject:out)
    }
    /// One session for every AnkiConnect call (a new one per call was never invalidated, so each leaked).
    private static let ankiSession = URLSession(configuration:.ephemeral)
    private func ankiConnect(_ body:Data) async -> HTTPResponse {
        let vetted:Data
        do { vetted = try Self.vetAnki(body,key:config.ankiConnectKey) }
        catch let e as BridgeError { return .json(e.status,["result":NSNull(),"error":e.message]) }
        catch { return .json(400,["result":NSNull(),"error":"Bad request"]) }
        var r = URLRequest(url:config.ankiConnect,timeoutInterval:20)
        r.httpMethod = "POST"; r.httpBody = vetted
        r.setValue("application/json",forHTTPHeaderField:"Content-Type")
        do {
            let (data,response) = try await Self.ankiSession.data(for:r)
            return HTTPResponse(status:(response as? HTTPURLResponse)?.statusCode ?? 502,headers:[("Content-Type","application/json")],body:data)
        } catch {
            return .json(502,["result":NSNull(),"error":"AnkiConnect unreachable: "+error.localizedDescription])
        }
    }
}

private extension String { var nonEmpty:String? { isEmpty ? nil : self } }
#endif

enum MacProvider:String {
    case gemini, claude, chatgpt
    var account:String { self == .gemini ? "antigravity" : rawValue }
    var title:String {
        switch self {
        case .gemini: return "Google Antigravity CLI"
        case .claude: return "Claude Code"
        case .chatgpt: return "OpenAI Codex CLI"
        }
    }
    var source:URL {
        switch self {
        case .gemini: return URL(string:"https://antigravity.google/cli/install.sh")!
        case .claude: return URL(string:"https://claude.ai/install.sh")!
        case .chatgpt: return URL(string:"https://chatgpt.com/codex/install.sh")!
        }
    }
}

extension CompanionServer {
    func installCLI(_ tool:MacProvider) async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? FileManager.default.removeItem(at:dir) }
        let env = ["HOME":NSHomeDirectory(),"USER":NSUserName(),"PATH":"/usr/bin:/bin:/usr/sbin:/sbin","TMPDIR":NSTemporaryDirectory()]
        let download = try await CLIRunner.run("/usr/bin/curl",["-q","-fsSL","--proto","=https","--proto-redir","=https","--max-filesize","2097152","-o","install.sh",tool.source.absoluteString],stdin:nil,environment:env,directory:dir,timeout:60)
        guard download.code == 0 else { throw BridgeError(500,"Download failed.") }
        let install = try await CLIRunner.run(tool == .chatgpt ? "/bin/sh" : "/bin/bash",["install.sh"],stdin:nil,environment:env,directory:dir,timeout:300)
        forgetTools()
        forgetAuth()
        guard install.code == 0 else { throw BridgeError(500,"Installation failed.") }
    }

    func modelChoices(_ tool:MacProvider) async -> [[String:String]] {
        switch tool {
        case .gemini:
            let tools = await detectTools()
            guard let bin = tools["agy"],
                  let r = try? await CLIRunner.run(bin,["models"],stdin:nil,environment:environment(for:bin),timeout:35),
                  r.code == 0 else { return [] }
            return Self.geminiChoices(r.stdout)
        case .chatgpt:
            let home = ProcessInfo.processInfo.environment["CODEX_HOME"] ?? NSHomeDirectory()+"/.codex"
            guard let data = try? Data(contentsOf:URL(fileURLWithPath:home+"/models_cache.json")),
                  let obj = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
                  let models = obj["models"] as? [[String:Any]] else { return [] }
            return models.compactMap { item in
                guard item["visibility"] as? String == "list",let id = item["slug"] as? String,
                      Self.matches(id,#"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$"#) else { return nil }
                let levels = (item["supported_reasoning_levels"] as? [[String:Any]] ?? []).compactMap { $0["effort"] as? String }
                return ["id":id,"label":item["display_name"] as? String ?? id,"levels":levels.joined(separator:",")]
            }
        case .claude: return [] // Claude Code resolves family aliases at request time.
        }
    }

    static func geminiChoices(_ output:String) -> [[String:String]] {
        output.components(separatedBy:.newlines).compactMap { line in
            let fields = line.split(maxSplits:1,whereSeparator:{ $0.isWhitespace })
            guard let first = fields.first, Self.matches(String(first),#"^gemini-[a-zA-Z0-9._-]{1,72}$"#) else { return nil }
            return ["id":String(first),"label":String(fields.last!)]
        }
    }
}
