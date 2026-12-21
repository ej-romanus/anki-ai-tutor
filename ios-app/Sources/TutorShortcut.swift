import Foundation

// Each outgoing request has its own callback. Never accept an unsolicited reply.
struct TutorShortcut {
    static let names = ["claude":"Neurogenesis Claude", "chatgpt":"Neurogenesis ChatGPT", "gemini":"Neurogenesis Gemini"]
    let token = UUID().uuidString
    let started = Date()
    let url: URL

    init?(provider:String, prompt:String) {
        guard let name = Self.names[provider], !prompt.isEmpty, prompt.utf8.count <= 100_000 else { return nil }
        let callback = "neurogenesis-ai://reply/\(token)/"
        var request = URLComponents(string:"shortcuts://x-callback-url/run-shortcut")!
        request.queryItems = [
            URLQueryItem(name:"name",value:name), URLQueryItem(name:"input",value:"text"),
            URLQueryItem(name:"text",value:prompt),
            URLQueryItem(name:"x-success",value:callback+"success"),
            URLQueryItem(name:"x-error",value:callback+"error"),
            URLQueryItem(name:"x-cancel",value:callback+"cancel")
        ]
        // Some URL decoders interpret unescaped plus signs as spaces.
        let encoded = request.percentEncodedQuery?.replacingOccurrences(of:"+",with:"%2B")
        request.percentEncodedQuery = encoded
        guard let target = request.url else { return nil }
        url = target
    }

    func receive(_ incoming:URL) -> [String:String]? {
        guard incoming.scheme == "neurogenesis-ai", incoming.host == "reply",
              incoming.pathComponents.count == 3, incoming.pathComponents[1] == token else { return nil }
        guard Date().timeIntervalSince(started) < 180 else { return ["error":"Shortcut timed out. Try again."] }
        switch incoming.lastPathComponent {
        case "cancel": return ["cancelled":"yes"]
        case "error": return ["error":"Shortcuts couldn’t complete the request. Check the shortcut name and its permissions."]
        case "success":
            guard let items = URLComponents(url:incoming,resolvingAgainstBaseURL:false)?.queryItems,
                  let result = items.first(where:{ $0.name == "result" })?.value?.trimmingCharacters(in:.whitespacesAndNewlines),
                  !result.isEmpty, result.utf8.count <= 500_000 else {
                return ["error":"No text came back. End the shortcut with Stop and Output and select the answer."]
            }
            return ["text":result]
        default: return nil
        }
    }
}
