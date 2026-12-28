// Uses the real iPhone / iPad app in the simulator the way a person does: taps, the on-screen
// keyboard, turning the device, closing the app and opening it again. Every step keeps a picture
// (the workflow saves them), so the layout can be looked at as well as tested.
import XCTest

final class StudyUITests: XCTestCase {
    let app = XCUIApplication()
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var step = 0

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    func shot(_ name: String) {
        step += 1
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = String(format: "%02d-%@", step, name)
        a.lifetime = .keepAlways
        add(a)
    }

    /// The first element of the page called `label`, or else whose name starts with it.
    func named(_ label: String, _ type: XCUIElement.ElementType = .button) -> XCUIElement {
        let all = app.webViews.firstMatch.descendants(matching: type)
        let exact = all.matching(NSPredicate(format: "label == %@", label))
        for e in exact.allElementsBoundByIndex where onScreen(e) { return e }
        return exact.count > 0 ? exact.firstMatch : all.matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    func onScreen(_ e: XCUIElement) -> Bool {
        app.windows.firstMatch.frame.contains(CGPoint(x: e.frame.midX, y: e.frame.midY))
    }

    func appears(_ e: XCUIElement, _ what: String, _ seconds: TimeInterval = 20) {
        if !e.waitForExistence(timeout: seconds) {
            shot("missing-" + what)
            XCTFail("\(what) never appeared")
        }
    }

    func tap(_ label: String, _ seconds: TimeInterval = 20) {
        // asked for again each time: the page may still be drawing
        let end = Date().addingTimeInterval(seconds)
        while !(named(label).exists && onScreen(named(label))) {
            if Date() > end { shot("no-" + label); XCTFail("\(label) isn't on the screen: \(named(label).debugDescription.prefix(300))"); return }
            usleep(400_000)
        }
        named(label).tap()
    }

    func open() {
        app.launch()
        // The notification question is iOS's own window, over the app.
        let allow = springboard.buttons["Allow"]
        if allow.waitForExistence(timeout: 15) { allow.tap() }
        // The one-minute tour, on the first start only.
        // Queries that wait, as a page still starting up can't answer one that lists every button.
        appears(app.webViews.buttons.firstMatch, "the page", 60)
        let skip = app.webViews.buttons["Skip"].firstMatch
        if skip.waitForExistence(timeout: 15) { shot("tour"); skip.tap() }
        appears(named("Start 20 min"), "Home", 60)
    }

    func testStudyAddAndKeep() {
        open()
        shot("home")

        tap("Start 20 min")
        // a busy simulator can drop the first tap after the app starts
        if !named("Show answer").waitForExistence(timeout: 10) && named("Start 20 min").exists {
            print("NOTE: the first tap on Start 20 min did nothing")
            tap("Start 20 min")
        }
        appears(named("Show answer"), "Show answer")
        shot("question")
        tap("Show answer")
        appears(named("Good"), "Good")
        shot("answer")
        let good = named("Good").frame, screen = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(good.height, 44, "rating buttons are big enough for a thumb")
        XCTAssertLessThan(good.maxY, screen.maxY - 8, "rating buttons clear the home indicator")
        tap("Good")
        appears(named("Show answer"), "the next card")

        // The tutor, with no AI and the on-screen keyboard.
        tap("Ask the tutor")
        tap("Start without AI")
        let box = app.webViews.textViews.matching(NSPredicate(format: "label BEGINSWITH 'Your answer'")).firstMatch
        appears(box, "the tutor's answer box")
        shot("tutor")
        box.tap()
        appears(app.keyboards.firstMatch, "the keyboard")
        box.typeText("it lets water through")
        sleep(1)
        shot("tutor-keyboard")
        XCTAssertTrue(onScreen(named("Back to card")), "the tutor's top row stays in view while typing")
        XCTAssertLessThanOrEqual(box.frame.maxY, app.keyboards.firstMatch.frame.minY + 2, "the keyboard covers the answer box")
        tap("Send")
        sleep(2)
        shot("tutor-reply")
        tap("Back to card")
        tap("Back to decks")

        // Add a card by typing, close the app and look for it again.
        tap("Add")
        let front = app.webViews.textViews.matching(NSPredicate(format: "label BEGINSWITH 'Front'")).firstMatch
        appears(front, "the Front field")
        front.tap()
        front.typeText("Simulator capital of France")
        let back = app.webViews.textViews.matching(NSPredicate(format: "label BEGINSWITH 'Back'")).firstMatch
        sleep(1)
        shot("add-keyboard")
        back.tap()
        back.typeText("Paris")
        shot("add-back")
        // an iPhone keyboard has Done above it; an iPad's has none, and leaves the Add button in view
        for done in [app.keyboards.buttons["Done"].firstMatch, app.toolbars.buttons["Done"].firstMatch] where done.exists { done.tap(); break }
        sleep(1)
        // the form's own Add button ends furthest to the right; the sidebar or tab bar has another
        let adds = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Add'")).allElementsBoundByIndex
        let save = adds.filter { onScreen($0) && ($0.label == "Add" || $0.label.hasPrefix("Add Ctrl") || $0.label.hasPrefix("Add \u{2318}")) }.max { $0.frame.maxX < $1.frame.maxX }
        XCTAssertNotNil(save, "the form's Add button")
        save?.tap()
        sleep(2)
        shot("added")
        XCUIDevice.shared.press(.home)
        sleep(2)
        app.terminate()

        app.launch()
        appears(named("Decks"), "Home after reopening", 60)
        tap("Browse")
        let found = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Simulator capital of France'")).firstMatch
        appears(found, "the new card after reopening")
        shot("browse")
    }

    func testScreensBothWays() {
        open()
        for name in ["Add", "Browse", "Stats"] {
            tap(name)
            sleep(2)
            shot("portrait-" + name)
        }
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(2)
        shot("landscape-Stats")
        tap("Decks")
        sleep(1)
        shot("landscape-home")
        tap("Start 20 min")
        tap("Show answer")
        appears(named("Good"), "Good, sideways")
        shot("landscape-answer")
        XCTAssertTrue(app.windows.firstMatch.frame.contains(named("Good").frame), "ratings fit sideways")
        XCUIDevice.shared.orientation = .portrait
    }

    /// Run by the workflow with the simulator in dark mode.
    func testDarkMode() throws {
        guard ProcessInfo.processInfo.environment["DARK"] == "1" else { throw XCTSkip("needs a device in dark mode") }
        open()
        sleep(1)
        shot("dark-home")
        XCTAssertLessThan(brightness(), 0.35, "the app follows the device into dark mode")
        tap("Start 20 min")
        tap("Show answer")
        shot("dark-answer")
        XCTAssertLessThan(brightness(), 0.35)
    }

    /// The average brightness of the screen, 0 to 1.
    func brightness() -> Double {
        var px = [UInt8](repeating: 0, count: 4)
        let c = CGContext(data: &px, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.interpolationQuality = .high
        c.draw(XCUIScreen.main.screenshot().image.cgImage!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return Double(Int(px[0]) + Int(px[1]) + Int(px[2])) / 765
    }
}
