import Foundation

// AnkiWeb sync for the Mac app, with no setup: runs Anki's own Python `anki` package headless
// through anki-headless.py (the same worker the cloud VM bridge and the Windows app run), using the
// Python that ships inside Anki.app. Mirrors socratic-bridge.mjs / win-app/HeadlessAnki.cs:
// GET /api/anki/status, POST /api/anki/call {tool, input} (only `tools`), POST /api/anki/login
// {user, pass} and POST /api/anki/logout. One worker process ("anki-headless.py worker") speaks JSON
// lines over stdio: {id, tool, input} in, {ready} then {id, result | error} out. Calls run one at a
// time. Request bodies are never logged. The worker keeps its own copy of the collection in
// ~/.socratic-bridge/anki-col, never Anki's profile, and only AnkiWeb's sync key, never the password.
//
// Which Python, first that can import anki.collection:
//  1. OSR_ANKI_PYTHON (a python executable; OSR_ANKI_PYTHONPATH is passed through),
//  2. Anki.app (/Applications or ~/Applications). Anki 25.07+ is a Briefcase app: its launcher runs
//     the stdlib module named by BRIEFCASE_MAIN_MODULE, so cProfile (with -o /dev/null, so nothing is
//     printed) runs anki-launch.py, which joins Anki's two halves of the `anki` package and then runs
//     anki-headless.py. Nothing in Anki.app is changed, and Anki itself can stay open.
//  3. python3 on the usual paths, if `pip install anki` was done there.
final class HeadlessAnki:@unchecked Sendable {
    static let tools:Set<String> = ["status","sync_down","pull_meta","pull_notes","pull_revlog","push","media","sync","sync_media"]

    private struct Runner { var executable:String; var prefix:[String]; var env:[String:String] }

    private let stateDir:URL
    private let scriptDir:URL?
    private let lock = NSLock()
    private var runner:(Date,Runner?)?
    private var worker:Process?
    private var input:FileHandle?
    private var ready:Bool = false
    private var readyWaiters = [CheckedContinuation<Void,Error>]()
    private var pending = [Int:CheckedContinuation<Any,Error>]()
    private var seq = 0
    private var outBuffer = Data()
    private var stderrTail = ""
    private var idleTimer:DispatchWorkItem?
    private var busy = false
    private var queue = [CheckedContinuation<Void,Never>]()

    init(stateDir:URL,scriptDir:URL?) {
        self.stateDir = stateDir
        self.scriptDir = scriptDir
    }

    private func locked<T>(_ f:() -> T) -> T { lock.lock(); defer { lock.unlock() }; return f() }
    private var script:URL? { scriptDir?.appendingPathComponent("anki-headless.py") }
    private var launcher:URL? { scriptDir?.appendingPathComponent("anki-launch.py") }

    // MARK: Finding Anki's Python

    private func candidates() -> [Runner] {
        var out = [Runner]()
        let env = ProcessInfo.processInfo.environment
        if let py = env["OSR_ANKI_PYTHON"],!py.isEmpty {
            var e = [String:String](); if let p = env["OSR_ANKI_PYTHONPATH"] { e["OSR_ANKI_PYTHONPATH"] = p }
            out.append(Runner(executable:py,prefix:[],env:e))
        }
        let fm = FileManager.default
        for base in ["/Applications/Anki.app","\(NSHomeDirectory())/Applications/Anki.app"] {
            let bin = "\(base)/Contents/MacOS/Anki", pkgs = "\(base)/Contents/Resources/app_packages"
            if fm.isExecutableFile(atPath:bin),fm.fileExists(atPath:"\(pkgs)/anki") {
                out.append(Runner(executable:bin,prefix:["-o","/dev/null"],
                                  env:["BRIEFCASE_MAIN_MODULE":"cProfile","OSR_ANKI_APP_PACKAGES":pkgs]))
            }
        }
        for py in ["/opt/homebrew/bin/python3","/usr/local/bin/python3","\(NSHomeDirectory())/.local/bin/python3","/usr/bin/python3"]
        where fm.isExecutableFile(atPath:py) {
            out.append(Runner(executable:py,prefix:[],env:[:]))
        }
        return out
    }

    private func probe(_ r:Runner) -> Bool {
        guard let launcher else { return false }
        let p = Process()
        p.executableURL = URL(fileURLWithPath:r.executable)
        p.arguments = r.prefix + [launcher.path,"--probe"]
        p.environment = ProcessInfo.processInfo.environment.merging(r.env) { $1 }
        let out = Pipe()
        p.standardOutput = out; p.standardError = FileHandle.nullDevice; p.standardInput = FileHandle.nullDevice
        do { try p.run() } catch { return false }
        let deadline = Date().addingTimeInterval(20)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        if p.isRunning { p.terminate(); return false }
        let text = String(decoding:out.fileHandleForReading.readDataToEndOfFile(),as:UTF8.self)
        return p.terminationStatus == 0 && text.split(separator:"\n").contains("ok")
    }

    private func findRunner(refresh:Bool) -> Runner? {
        if !refresh,let c = locked({ runner }),Date().timeIntervalSince(c.0) < 60 { return c.1 }
        guard let script,FileManager.default.fileExists(atPath:script.path) else {
            locked { runner = (Date(),nil) }; return nil
        }
        let found = candidates().first(where:probe)
        locked { runner = (Date(),found) }
        return found
    }

    // MARK: Status

    private func readJSON(_ name:String) -> [String:Any] {
        guard let d = try? Data(contentsOf:stateDir.appendingPathComponent(name)),
              let o = try? JSONSerialization.jsonObject(with:d) as? [String:Any] else { return [:] }
        return o
    }

    /// Same shape as the Node bridge's fast status.
    func fastStatus(refresh:Bool) -> [String:Any] {
        let available = findRunner(refresh:refresh) != nil
        let auth = readJSON("ankiweb-auth.json"), meta = readJSON("ankiweb-meta.json")
        let endpoint = (auth["endpoint"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return ["ok":true,"available":available,
                "loggedIn":available && !((auth["hkey"] as? String) ?? "").isEmpty,
                "user":auth["user"] as? String ?? "",
                "endpoint":ProcessInfo.processInfo.environment["ANKIWEB_ENDPOINT"] ?? endpoint ?? "https://sync.ankiweb.net/",
                "notes":meta["notes"] as? Double ?? 0,"cards":meta["cards"] as? Double ?? 0,
                "lastSyncAt":meta["lastSyncAt"] as? Double ?? 0,"lastError":meta["lastError"] as? String ?? ""]
    }

    var running:Bool { locked { worker?.isRunning == true } }

    // MARK: Worker

    private func startWorker() throws {
        guard let r = findRunner(refresh:true),let script,let launcher else {
            throw BridgeError(503,"AnkiWeb sync needs Anki on this Mac. Install Anki from apps.ankiweb.net (it can stay closed), then try again.")
        }
        try? FileManager.default.createDirectory(at:stateDir,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let p = Process()
        p.executableURL = URL(fileURLWithPath:r.executable)
        p.arguments = r.prefix + [launcher.path,script.path,"worker"]
        p.currentDirectoryURL = script.deletingLastPathComponent()
        var env = ProcessInfo.processInfo.environment.merging(r.env) { $1 }
        env["OSR_STATE_DIR"] = stateDir.path
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        p.environment = env
        let inPipe = Pipe(), outPipe = Pipe(), errPipe = Pipe()
        p.standardInput = inPipe; p.standardOutput = outPipe; p.standardError = errPipe
        outPipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            self?.received(d)
        }
        errPipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            guard let self else { return }
            self.locked {
                // The Briefcase launcher prefixes some lines with NSLog chatter; keep the tail for errors only.
                self.stderrTail = String((self.stderrTail + String(decoding:d,as:UTF8.self)).suffix(2000))
            }
        }
        p.terminationHandler = { [weak self] proc in self?.exited(proc) }
        try p.run()
        locked {
            worker = p; input = inPipe.fileHandleForWriting; ready = false
            outBuffer = Data(); stderrTail = ""
        }
    }

    private func received(_ d:Data) {
        var lines = [Data]()
        locked {
            outBuffer.append(d)
            while let nl = outBuffer.firstIndex(of:0x0A) {
                lines.append(outBuffer.subdata(in:outBuffer.startIndex..<nl))
                outBuffer.removeSubrange(outBuffer.startIndex...nl)
            }
        }
        for line in lines {
            guard let o = try? JSONSerialization.jsonObject(with:line) as? [String:Any] else { continue }
            if o["ready"] as? Bool == true {
                let waiters = locked { () -> [CheckedContinuation<Void,Error>] in ready = true; let w = readyWaiters; readyWaiters = []; return w }
                waiters.forEach { $0.resume() }
                continue
            }
            guard let id = (o["id"] as? NSNumber)?.intValue,
                  let c = locked({ pending.removeValue(forKey:id) }) else { continue }
            if let err = o["error"],!(err is NSNull) {
                c.resume(throwing:BridgeError(500,(err as? String) ?? String(describing:err)))
            } else {
                c.resume(returning:o["result"] ?? NSNull())
            }
        }
    }

    private func cleanTail(_ s:String) -> String {
        let lines = s.split(separator:"\n").map { line -> String in
            // "2026-12-17 13:42:26.471 Anki[79560:15440338] message" -> "message"
            if let r = line.range(of:#"^\d{4}-\d\d-\d\d [\d:.]+ \S+\[\d+:\d+\] "#,options:.regularExpression) { return String(line[r.upperBound...]) }
            return String(line)
        }.filter { !$0.contains("NSLog handler") && !$0.contains("std-nslog") }
        return String(lines.joined(separator:"\n").suffix(300))
    }

    private func exited(_ p:Process) {
        let (waiters,calls,tail) = locked { () -> ([CheckedContinuation<Void,Error>],[CheckedContinuation<Any,Error>],String) in
            if worker === p { worker = nil; input = nil; ready = false }
            let w = readyWaiters, c = Array(pending.values)
            readyWaiters = []; pending = [:]
            return (w,c,stderrTail)
        }
        let t = cleanTail(tail)
        let err = BridgeError(500,"Anki's sync engine stopped (\(p.terminationStatus))" + (t.isEmpty ? "" : ": " + t))
        waiters.forEach { $0.resume(throwing:err) }
        calls.forEach { $0.resume(throwing:err) }
    }

    private func ensureWorker() async throws {
        if locked({ worker?.isRunning == true && ready }) { return }
        if !locked({ worker?.isRunning == true }) { try startWorker() }
        try await withThrowingTaskGroup(of:Void.self) { group in
            group.addTask {
                try await withCheckedThrowingContinuation { (c:CheckedContinuation<Void,Error>) in
                    let now = self.locked { () -> Bool in
                        if self.ready { return true }
                        self.readyWaiters.append(c); return false
                    }
                    if now { c.resume() }
                }
            }
            group.addTask {
                try await Task.sleep(nanoseconds:60_000_000_000)
                throw BridgeError(500,"Anki's sync engine didn't start in time.")
            }
            defer { group.cancelAll() }
            do { try await group.next() } catch {
                let (p,tail) = self.locked { (self.worker,self.stderrTail) }
                p?.terminate()
                if let e = error as? BridgeError,e.message.contains("in time") {
                    let t = self.cleanTail(tail)
                    throw BridgeError(500,e.message + (t.isEmpty ? "" : " " + t))
                }
                throw error
            }
        }
    }

    private func bumpIdle() {
        let item = DispatchWorkItem { [weak self] in
            guard let self else { return }
            let p = self.locked { self.pending.isEmpty ? self.worker : nil }
            if let p { try? self.locked { self.input }?.close(); DispatchQueue.global().asyncAfter(deadline:.now() + 1.5) { if p.isRunning { p.terminate() } } }
        }
        locked { idleTimer?.cancel(); idleTimer = item }
        DispatchQueue.global().asyncAfter(deadline:.now() + 300,execute:item)
    }

    private func acquire() async {
        await withCheckedContinuation { (c:CheckedContinuation<Void,Never>) in
            let go = locked { () -> Bool in if busy { queue.append(c); return false }; busy = true; return true }
            if go { c.resume() }
        }
    }
    private func release() {
        let next = locked { () -> CheckedContinuation<Void,Never>? in
            if queue.isEmpty { busy = false; return nil }
            return queue.removeFirst()
        }
        next?.resume()
    }

    /// Runs one worker tool (login and logout included; the routes check `tools` for /api/anki/call).
    func call(_ tool:String,_ input:[String:Any]) async throws -> Any {
        await acquire()
        defer { release() }
        try await ensureWorker()
        bumpIdle()
        let (id,handle) = locked { () -> (Int,FileHandle?) in seq += 1; return (seq,self.input) }
        guard let handle else { throw BridgeError(500,"Anki's sync engine stopped.") }
        guard let line = try? JSONSerialization.data(withJSONObject:["id":id,"tool":tool,"input":input]) else {
            throw BridgeError(400,"input must be a JSON object.")
        }
        // A first full download from AnkiWeb can take minutes.
        let seconds:UInt64 = ["sync","sync_down","sync_media","login"].contains(tool) ? 900 : 45
        return try await withThrowingTaskGroup(of:Any.self) { group in
            group.addTask {
                try await withCheckedThrowingContinuation { (c:CheckedContinuation<Any,Error>) in
                    self.locked { self.pending[id] = c }
                    do { try handle.write(contentsOf:line + Data("\n".utf8)) } catch {
                        if let c = self.locked({ self.pending.removeValue(forKey:id) }) {
                            c.resume(throwing:BridgeError(500,"Anki's sync engine stopped: \(error.localizedDescription)"))
                        }
                    }
                }
            }
            group.addTask {
                try await Task.sleep(nanoseconds:seconds * 1_000_000_000)
                throw BridgeError(500,"Anki's sync engine \"\(tool)\" timed out after \(seconds)s.")
            }
            defer { group.cancelAll() }
            do {
                let r = try await group.next()!
                return r
            } catch {
                if let c = self.locked({ self.pending.removeValue(forKey:id) }) { c.resume(throwing:error) }
                if let e = error as? BridgeError,e.message.contains("timed out") { self.locked { self.worker }?.terminate() }
                throw error
            }
        }
    }

    func stop() { locked { worker }?.terminate() }
}
