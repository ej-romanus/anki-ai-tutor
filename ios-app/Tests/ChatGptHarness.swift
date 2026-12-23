// CLI for chatgpt.test.mjs only. The release target excludes Tests.
import Foundation

@main struct ChatGptHarness {
    @MainActor static func main() async {
        ChatGptAuth.issuer = CommandLine.arguments[1]
        ChatGptAuth.api = CommandLine.arguments[1]
        var saved: String?
        let auth = ChatGptAuth(read: { saved }, write: { saved = $0; return true })
        while let line = readLine() {
            let q = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: String] ?? [:]
            var out: [String: Any]
            do {
                switch q["do"] {
                case "connect", "close":
                    var shown = ""
                    let ok = try await auth.connect(present: { url, closed in
                        shown = url.absoluteString
                        if q["do"] == "close" { closed(); return true }
                        // Stands in for the Safari sheet: follows OpenAI's redirect to the app.
                        Task.detached {
                            // A stray request with the wrong state must not end the sign-in.
                            if let r = URLComponents(string: url.absoluteString)?.queryItems?.first(where: { $0.name == "redirect_uri" })?.value {
                                let (_, bad) = try await URLSession.shared.data(from: URL(string: r + "?state=wrong&code=stolen")!)
                                let (_, other) = try await URLSession.shared.data(from: URL(string: r.replacingOccurrences(of: "/auth/callback", with: "/other"))!)
                                precondition((bad as! HTTPURLResponse).statusCode == 400 && (other as! HTTPURLResponse).statusCode == 404)
                            }
                            _ = try await URLSession.shared.data(from: url)
                        }
                        return true
                    }, dismiss: {})
                    out = ["ok": ok, "url": shown]
                case "status": out = auth.status
                case "saved": out = ["saved": saved ?? ""]
                case "expire":
                    var s = try JSONDecoder().decode([String: String].self, from: Data((saved ?? "").utf8))
                    s["expires_at"] = "0"
                    saved = String(decoding: try JSONEncoder().encode(s), as: UTF8.self)
                    out = [:]
                case "two":
                    let url = URL(string: ChatGptAuth.api + "/v1/models")!
                    async let a = auth.request(method: "GET", url: url, body: nil, timeout: 10)
                    async let b = auth.request(method: "GET", url: url, body: nil, timeout: 10)
                    out = ["a": (try await a)["status"]!, "b": (try await b)["status"]!]
                case "request":
                    out = try await auth.request(method: q["method"]!, url: URL(string: q["url"]!)!, body: q["body"], timeout: 10)
                case "disconnect": out = ["revoked": try await auth.disconnect()]
                default: out = ["error": "?"]
                }
            } catch { out = ["error": error.localizedDescription] }
            print(String(decoding: try! JSONSerialization.data(withJSONObject: out), as: UTF8.self))
            fflush(stdout)
        }
    }
}
