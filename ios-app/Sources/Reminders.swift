// Study reminders for Socrates on iPad / iPhone.
//
// Reminders.js (injected into the page) reports the due counts, today's reviews,
// the daily goal and the streak. From the latest report this schedules local
// notifications, replacing any it scheduled before:
//   - today at the reminder time, if cards are due or the daily goal isn't met yet
//   - each of the next 7 days at the reminder time, if review cards will be due then
//   - an evening streak nudge (3 hours after the reminder, by 21:00 at the latest)
//     if you have a streak going and haven't studied today
// and sets the app icon badge to the number of cards due now.
// Settings app > Socrates: Study reminders (on/off), Reminder time, Due count on icon.

import UIKit
import UserNotifications

final class Reminders: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Reminders()
    private let center = UNUserNotificationCenter.current()
    private let prefix = "socrates.reminder."
    private let defaults = UserDefaults.standard

    var enabled: Bool { defaults.bool(forKey: "Reminders") }
    var badge: Bool { defaults.bool(forKey: "Badge") }
    var hour: Int { min(23, max(0, defaults.integer(forKey: "ReminderHour"))) }

    /// Asks for notification permission the first time the page has loaded.
    func askPermissionOnce(_ finished: @escaping ()->Void = {}) {
        guard enabled || badge, !defaults.bool(forKey: "AskedNotifications") else { finished(); return }
        defaults.set(true, forKey: "AskedNotifications")
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in DispatchQueue.main.async { finished() } }
    }

    func update(with st: [String: Any]) {
        func int(_ k: String) -> Int { (st[k] as? NSNumber)?.intValue ?? 0 }
        let dueNow = int("dueNow"), newNow = int("newNow"), reviewsToday = int("reviewsToday")
        let goal = max(1, int("goal")), streak = int("streak")
        let byDay = (st["dueByDay"] as? [NSNumber])?.map { $0.intValue } ?? []

        center.getNotificationSettings { settings in
            let ok = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            DispatchQueue.main.async {
                if #available(iOS 16.0, *) {
                    self.center.setBadgeCount(ok && self.badge ? dueNow : 0)
                } else {
                    UIApplication.shared.applicationIconBadgeNumber = ok && self.badge ? dueNow : 0
                }
            }
            self.center.getPendingNotificationRequests { reqs in
                self.center.removePendingNotificationRequests(withIdentifiers: reqs.map(\.identifier).filter { $0.hasPrefix(self.prefix) })
                guard ok, self.enabled else { return }
                self.schedule(dueNow: dueNow, newNow: newNow, reviewsToday: reviewsToday, goal: goal, streak: streak, byDay: byDay)
            }
        }
    }

    private func schedule(dueNow: Int, newNow: Int, reviewsToday: Int, goal: Int, streak: Int, byDay: [Int]) {
        let cal = Calendar.current, now = Date()
        func at(_ dayOffset: Int, _ h: Int) -> Date? {
            guard let day = cal.date(byAdding: .day, value: dayOffset, to: now) else { return nil }
            return cal.date(bySettingHour: h, minute: 0, second: 0, of: day)
        }
        func plural(_ n: Int, _ word: String) -> String { "\(n) \(word)\(n == 1 ? "" : "s")" }
        let left = max(0, goal - reviewsToday)

        // Today
        if let when = at(0, hour), when > now, dueNow > 0 || (left > 0 && newNow > 0) {
            var body = dueNow > 0 ? "\(plural(dueNow, "card")) due" : "\(plural(newNow, "new card")) ready"
            if left > 0 { body += " · \(plural(left, "review")) to today's goal" }
            add("today", when, "Time to study", body + ".")
        }
        // Evening streak nudge
        let nudgeHour = min(21, hour + 3)
        if streak > 0, reviewsToday == 0, let when = at(0, nudgeHour), when > now {
            add("streak", when, "Keep your \(streak)-day streak", "A few reviews today keeps it going.")
        }
        // The next 7 days
        for k in 1...7 where k <= byDay.count {
            let n = byDay[k - 1]
            guard n > 0, let when = at(k, hour) else { continue }
            add("day\(k)", when, "Cards are due", "About \(plural(n, "card")) to review today. Daily goal: \(goal).")
        }
    }

    private func add(_ id: String, _ when: Date, _ title: String, _ body: String) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        c.threadIdentifier = "study"
        let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: when)
        let req = UNNotificationRequest(identifier: prefix + id, content: c,
                                        trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false))
        center.add(req)
    }

    // Show reminders even while the app is open (as a banner).
    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .sound])
    }
}
