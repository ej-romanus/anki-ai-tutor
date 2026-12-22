// CLI for the local integration test only. The release target excludes Tests.
import Foundation
@main struct SyncHarness {
    static func main() async throws {
        // The local server accepts UUIDs too, so check the client format here.
        precondition(AnkiWebTransport.sessionID(0) == "a")
        precondition(AnkiWebTransport.sessionID(61) == "9")
        precondition(AnkiWebTransport.sessionID(62) == "ba")
        precondition(AnkiWebTransport.sessionID(.max).count == 6)
        let gz = try AnkiWebTransport.gzip(Data("{}".utf8))
        precondition(gz.count >= 18 && gz[0] == 0x1f && gz[1] == 0x8b && gz[2] == 0x08)
        let hostKeyFields = AnkiWebTransport.multipartFields(for: "hostKey", key: "", nonce: "abc", isMedia: false, compress: true)
        precondition(hostKeyFields.map(\.0) == ["c"])
        let metaFields = AnkiWebTransport.multipartFields(for: "meta", key: "k1", nonce: "abc", isMedia: false, compress: true)
        precondition(metaFields.map(\.0) == ["k", "c", "s"])
        let beginFields = AnkiWebTransport.multipartFields(for: "begin", key: "k1", nonce: "abc", isMedia: true, compress: false)
        precondition(beginFields.map(\.0) == ["k", "v", "c"])
        let dlFields = AnkiWebTransport.multipartFields(for: "downloadFiles", key: "sk1", nonce: "abc", isMedia: true, compress: true)
        precondition(dlFields.map(\.0) == ["sk", "c"])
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
