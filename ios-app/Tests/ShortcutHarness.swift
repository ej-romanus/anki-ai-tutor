import Foundation

@main struct ShortcutHarness {
    static func main() {
        let input = "Na+ & K+ / β?\n1 #2 = 100% 🚴"
        precondition(TutorShortcut(provider:"invalid",prompt:input) == nil)
        for (provider,name) in TutorShortcut.names {
            let request = TutorShortcut(provider:provider,prompt:input)!
            let items = URLComponents(url:request.url,resolvingAgainstBaseURL:false)!.queryItems!
            func field(_ key:String) -> String { items.first { $0.name == key }!.value! }
            precondition(field("text") == input && field("name") == name)
            let success = URL(string:field("x-success")+"?result=Answer%20%2B%20%26%20more")!
            precondition(request.receive(success)?["text"] == "Answer + & more")
            precondition(request.receive(URL(string:field("x-success"))!)?["error"] != nil)
            precondition(request.receive(URL(string:field("x-error"))!)?["error"] != nil)
            precondition(request.receive(URL(string:field("x-cancel"))!)?["cancelled"] != nil)
            precondition(TutorShortcut(provider:provider,prompt:input)!.receive(success) == nil)
        }
        print("Shortcut callback tests passed")
    }
}
