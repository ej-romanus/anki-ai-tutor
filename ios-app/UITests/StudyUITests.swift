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

    /// The first element of the page whose name starts with `label`.
    func named(_ label: String, _ type: XCUIElement.ElementType = .button) -> XCUIElement {
        app.webViews.firstMatch.descendants(matching: type)
            .matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
    }

    func appears(_ e: XCUIElement, _ what: String, _ seconds: TimeInterval = 20) {
        if !e.waitForExistence(timeout: seconds) {
            shot("missing-" + what)
            XCTFail("\(what) never appeared")
        }
    }

    func tap(_ label: String, _ seconds: TimeInterval = 20) {
        let e = named(label)
        appears(e, label, seconds)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(CGPoint(x: e.frame.midX, y: e.frame.midY)), "\(label) is off the screen at \(e.frame)")
        e.tap()
    }

    func open() {
        app.launch()
        // The notification question is iOS's own window, over the app.
        let allow = springboard.buttons["Allow"]
        if allow.waitForExistence(timeout: 15) { allow.tap() }
        // The one-minute tour, on the first start only.
        let skip = named("Skip")
        if skip.waitForExistence(timeout: 30) { shot("tour"); skip.tap() }
        appears(named("Start 20 min"), "Home", 60)
    }

    func testStudyAddAndKeep() {
        open()
        shot("home")

        tap("Start 20 min")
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
        let save = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Add' AND NOT label IN {'Add', 'Add an image (you can paste or drop one too)'}")).firstMatch
        if save.exists { save.tap() } else { app.webViews.buttons.matching(NSPredicate(format: "label == 'Add'")).allElementsBoundByIndex.last!.tap() }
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

    func testDarkMode() {
        XCUIDevice.shared.appearance = .dark
        defer { XCUIDevice.shared.appearance = .light }
        open()
        sleep(1)
        shot("dark-home")
        tap("Start 20 min")
        tap("Show answer")
        shot("dark-answer")
    }
}
