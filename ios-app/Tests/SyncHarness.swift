// CLI for the local integration test only. The release target excludes Tests.
import Foundation
@main struct SyncHarness {
    static func main() async throws {
        let transport = AnkiWebTransport(port:Int(CommandLine.arguments[1])!)
        let key = try await transport.login("tester", "sync-fixture")
        while let line = readLine() {
            do {
                let request = try JSONDecoder().decode([String:String].self,from:Data(line.utf8))
                let reply = try await transport.exchange(request["action"]!,request["input"] ?? "{}",key:key)
                print(String(decoding:try JSONSerialization.data(withJSONObject:reply),as:UTF8.self))
            } catch { print(String(decoding:try JSONEncoder().encode(["error":error.localizedDescription]),as:UTF8.self)) }
            fflush(stdout)
        }
    }
}
