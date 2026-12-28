// Uses the packaged Mac app the way a person does, through macOS Accessibility (the same
// interface VoiceOver uses): opens it, studies, adds a card, quits, opens it again and finds
// the card.
//   swiftc mac.swift -o mac && ./mac <Socrates.app> <folder for pictures>
import AppKit
import ApplicationServices

let appURL = URL(fileURLWithPath: CommandLine.arguments[1])
let out = CommandLine.arguments[2]
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
var app: NSRunningApplication!

func shot(_ name: String) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    p.arguments = ["-x", "\(out)/\(name).png"]
    try? p.run(); p.waitUntilExit()
}
func fail(_ why: String) -> Never {
    shot("failed")
    print("FAILED:", why)
    if app != nil { print(tree().prefix(150).map { "\($0.role) \($0.label)" }.joined(separator: "\n")); app.terminate() }
    exit(1)
}
func attribute(_ e: AXUIElement, _ name: String) -> Any? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
struct Item { let e: AXUIElement; let role: String; let label: String }

/// Every element of the app's windows that has a name.
func tree() -> [Item] {
    let root = AXUIElementCreateApplication(app.processIdentifier)
    var queue = (attribute(root, "AXWindows") as? [AXUIElement]) ?? [], items: [Item] = [], i = 0
    while i < queue.count && i < 20000 {
        let e = queue[i]; i += 1
        let label = ["AXDescription", "AXTitle", "AXValue", "AXPlaceholderValue"]
            .compactMap { attribute(e, $0) as? String }.first { !$0.isEmpty } ?? ""
        items.append(Item(e: e, role: attribute(e, "AXRole") as? String ?? "", label: label))
        queue += (attribute(e, "AXChildren") as? [AXUIElement]) ?? []
    }
    return items.filter { !$0.label.isEmpty }
}
func find(_ role: String?, _ seconds: Double = 20, _ test: (String) -> Bool) -> AXUIElement? {
    let end = Date().addingTimeInterval(seconds)
    repeat {
        if let hit = tree().first(where: { (role == nil || $0.role == role) && test($0.label) }) { return hit.e }
        Thread.sleep(forTimeInterval: 0.5)
    } while Date() < end
    return nil
}
func press(_ label: String, exact: Bool = false) {
    guard let e = find("AXButton", 20, { exact ? $0 == label : $0.hasPrefix(label) }) else { fail("no \(label) button") }
    let r = AXUIElementPerformAction(e, kAXPressAction as CFString)
    if r != .success { fail("couldn't press \(label): \(r.rawValue)") }
    Thread.sleep(forTimeInterval: 0.6)
}
func type(_ text: String, into label: String) {
    guard let e = find("AXTextArea", 20, { $0.hasPrefix(label) }) else { fail("no \(label) field") }
    AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    Thread.sleep(forTimeInterval: 0.4)
    for ch in text.utf16 {
        for down in [true, false] {
            let k = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)!
            k.keyboardSetUnicodeString(stringLength: 1, unicodeString: [ch])
            k.postToPid(app.processIdentifier)
        }
        Thread.sleep(forTimeInterval: 0.02)
    }
}
func open() -> Double {
    let t0 = Date(), done = DispatchSemaphore(value: 0)
    let c = NSWorkspace.OpenConfiguration()
    c.activates = true
    NSWorkspace.shared.openApplication(at: appURL, configuration: c) { a, e in
        app = a
        if let e = e { print(e) }
        done.signal()
    }
    done.wait()
    if app == nil { fail("the app didn't start") }
    guard find("AXButton", 60, { $0.hasPrefix("Start 20 min") || $0 == "Browse" || $0 == "Skip" }) != nil else { fail("Home never appeared") }
    return Date().timeIntervalSince(t0)
}
func quit() {
    app.terminate()   // what Cmd-Q does
    for _ in 0..<40 where !app.isTerminated { Thread.sleep(forTimeInterval: 0.5); RunLoop.current.run(until: Date()) }
    if !app.isTerminated { fail("the app didn't quit") }
}

print("accessibility allowed:", AXIsProcessTrusted())
print("opened in", open(), "s")
shot("0-tour")
press("Skip")   // the one-minute tour, on the first start only
shot("1-home")
press("Start 20 min")
press("Show answer")
shot("2-answer")
press("Good")
if find("AXButton", 20, { $0.hasPrefix("Show answer") }) == nil { fail("no next card") }
press("Back to decks")
press("Add", exact: true)
type("Mac capital of France", into: "Front")
type("Paris", into: "Back")
shot("3-add")
let enter = CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: true)!
enter.flags = .maskCommand
enter.postToPid(app.processIdentifier)
Thread.sleep(forTimeInterval: 3)
quit()
print("reopened in", open(), "s")
press("Browse", exact: true)
if find(nil, 20, { $0.contains("Mac capital of France") }) == nil { fail("the new card is gone after reopening") }
shot("4-reopened")
quit()
print("ok: opened, studied, added, quit and reopened with everything kept")
