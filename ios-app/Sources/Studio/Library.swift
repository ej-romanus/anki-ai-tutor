import Foundation
import SQLite3

struct StudyError: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}
extension String {
    var clean: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
struct Flash: Codable, Identifiable, Equatable {
    var id = UUID().uuidString
    var deck: String
    var front: String
    var back: String
    var due: Double = 0
    var days = 0
    var starred = false
    func interval(_ rating: Int) -> Int {
        switch rating {
        case 0: return 0
        case 1: return max(1, Int(Double(days) * 1.2))
        case 2: return max(2, Int(Double(days) * 2.5))
        default: return max(4, days * 4)
        }
    }
    func label(_ rating: Int) -> String {
        rating == 0 ? "5 min" : "\(min(3650, interval(rating)))d"
    }
}
struct Archive: Codable {
    var cards: [Flash]
    var reviews: [String:Double]
}
struct LibraryState {
    var cards = [Flash]()
    var today = 0
    var streak = 0
    var week = Array(repeating: 0, count: 7)
}
struct ImportBatch {
    var cards = [Flash]()
    var reviews = [String:Double]()
    var skipped = 0
    static func parse(_ data: Data) throws -> Self {
        if let archive = try? JSONDecoder().decode(Archive.self, from: data) {
            return Self(cards: archive.cards, reviews: archive.reviews)
        }
        var batch = Self()
        if let root = try? JSONSerialization.jsonObject(with: data) as? [String:Any],
           let col = root["col"] as? [String:Any],
           let cards = col["cards"] as? [[String:Any]],
           let notes = col["notes"] as? [[String:Any]],
           let decks = col["decks"] as? [[String:Any]] {
            let models = col["models"] as? [String:[String:Any]] ?? [:]
            func key(_ obj: [String:Any], _ k: String) -> String { String(describing: obj[k] ?? "") }
            var names = [String:String](), byID = [String:[String:Any]]()
            for d in decks { names[key(d,"id")] = d["name"] as? String }
            for n in notes { byID[key(n,"id")] = n }
            func plain(_ html: String) -> String {
                html.replacingOccurrences(of: "(?i)<(br[^>]*|/p|/div|/li)>", with: "\n", options: .regularExpression)
                    .replacingOccurrences(of: "<[^>]*>", with: "", options: .regularExpression)
                    .replacingOccurrences(of: "&nbsp;", with: " ").replacingOccurrences(of: "&lt;", with: "<")
                    .replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&quot;", with: "\"")
                    .replacingOccurrences(of: "&#39;", with: "'").replacingOccurrences(of: "&amp;", with: "&").clean
            }
            for c in cards {
                guard let n = byID[key(c,"nid")], let f = n["f"] as? [String],
                      (c["queue"] as? Int ?? 0) >= 0 else { batch.skipped += 1; continue }
                let fields = (models[key(n,"mid")]?["fields"] as? [String] ?? ["Front","Back"]).map { $0.lowercased() }
                guard let i = fields.firstIndex(of:"front"), let j = fields.firstIndex(where:{ ["back","answer"].contains($0) }),
                      f.indices.contains(i), f.indices.contains(j), ![f[i],f[j]].contains(where:{$0.lowercased().contains("<img") || $0.contains("[sound:")}) else {
                    batch.skipped += 1; continue
                }
                var q = plain(f[i]), a = plain(f[j])
                if key(c,"ord") == "1" { swap(&q,&a) }
                guard !q.isEmpty, !a.isEmpty else { batch.skipped += 1; continue }
                batch.cards.append(Flash(id:"classic-"+key(c,"id"), deck:names[key(c,"did")] ?? "Imported", front:q, back:a))
            }
        } else if let text = String(data:data, encoding:.utf8) {
            for line in text.split(whereSeparator: \.isNewline) where !line.hasPrefix("#") {
                let f = line.components(separatedBy:"\t")
                guard f.count >= 2, !f[0].clean.isEmpty, !f[1].clean.isEmpty else { batch.skipped += 1; continue }
                batch.cards.append(Flash(deck:f.count > 2 && !f[2].clean.isEmpty ? f[2].clean : "Imported", front:f[0].clean, back:f[1].clean))
            }
        }
        guard !batch.cards.isEmpty else { throw StudyError("No text cards found. Choose a Socrates backup or a tab-separated file with question, answer and optional deck.") }
        return batch
    }
}

actor LibraryDB {
    private var db: OpaquePointer?
    private let location: URL
    init(_ file: URL? = nil) {
        location = file ?? FileManager.default.urls(for:.applicationSupportDirectory, in:.userDomainMask)[0]
            .appendingPathComponent("Socrates/Native/library.sqlite")
    }
    deinit { sqlite3_close(db) }
    private func open() throws {
        if db != nil { return }
        try FileManager.default.createDirectory(at:location.deletingLastPathComponent(), withIntermediateDirectories:true)
        do {
            guard sqlite3_open(location.path,&db) == SQLITE_OK else { throw StudyError("Cannot open your study library.") }
            sqlite3_busy_timeout(db, 3000)
            try run("PRAGMA journal_mode=WAL")
            try run("CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY, body TEXT NOT NULL)")
            try run("CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, time REAL NOT NULL)")
            try run("CREATE INDEX IF NOT EXISTS timeline ON reviews(time)")
        } catch { sqlite3_close(db); db = nil; throw error }
    }
    @discardableResult private func run(_ sql:String, _ args:[String] = []) throws -> [[String]] {
        var stmt: OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        func failure() -> StudyError { StudyError(String(cString:sqlite3_errmsg(db))) }
        guard sqlite3_prepare_v2(db,sql,-1,&stmt,nil) == SQLITE_OK else { throw failure() }
        for (i,v) in args.enumerated() {
            guard sqlite3_bind_text(stmt,Int32(i+1),v,-1,unsafeBitCast(-1,to:sqlite3_destructor_type.self)) == SQLITE_OK else { throw failure() }
        }
        var rows = [[String]]()
        while true {
            switch sqlite3_step(stmt) {
            case SQLITE_ROW: rows.append((0..<sqlite3_column_count(stmt)).map { String(cString:sqlite3_column_text(stmt,$0)) })
            case SQLITE_DONE: return rows
            default: throw failure()
            }
        }
    }
    private func transaction(_ work:() throws -> Void) throws {
        try open()
        try run("BEGIN IMMEDIATE")
        do { try work(); try run("COMMIT") }
        catch { _ = try? run("ROLLBACK"); throw error }
    }
    private func put(_ c: Flash, merge: Bool = false) throws {
        guard !c.id.clean.isEmpty, !c.deck.clean.isEmpty, !c.front.clean.isEmpty, !c.back.clean.isEmpty,
              c.days >= 0, c.days <= 3650, (0...253402300799).contains(c.due) else { throw StudyError("Invalid card or schedule.") }
        let body = String(decoding:try JSONEncoder().encode(c),as:UTF8.self)
        try run("INSERT OR \(merge ? "IGNORE" : "REPLACE") INTO cards VALUES(?,?)",[c.id,body])
    }
    func save(_ card: Flash) throws { try open(); try put(card) }
    func delete(_ id: String) throws { try open(); try run("DELETE FROM cards WHERE id=?",[id]) }
    func grade(_ card: Flash, _ rating:Int, now:Date = Date()) throws -> String {
        var updated = card
        updated.days = min(3650,card.interval(rating))
        updated.due = (rating == 0 ? now.addingTimeInterval(300) : Calendar.current.date(byAdding:.day,value:updated.days,to:now)!).timeIntervalSince1970
        let event = UUID().uuidString
        try transaction {
            try put(updated)
            try run("INSERT INTO reviews VALUES(?,?)",[event,String(now.timeIntervalSince1970)])
        }
        return event
    }
    func undo(_ card:Flash, event:String) throws {
        try transaction {
            try run("DELETE FROM reviews WHERE id=?",[event])
            guard sqlite3_changes(db) == 1 else { throw StudyError("Review already undone.") }
            try put(card)
        }
    }
    func snapshot(now:Date = Date()) throws -> LibraryState {
        try open()
        var state = LibraryState()
        let decoder = JSONDecoder()
        state.cards = try run("SELECT body FROM cards ORDER BY rowid").map { try decoder.decode(Flash.self,from:Data($0[0].utf8)) }
        let cal = Calendar.current, today = Calendar.current.startOfDay(for:now)
        var counts = [Int:Int]()
        for row in try run("SELECT date(time,'unixepoch','localtime'), count(*) FROM reviews GROUP BY 1 HAVING date(time,'unixepoch','localtime') IS NOT NULL") {
            let parts = row[0].split(separator:"-").compactMap { Int($0) }
            if parts.count == 3, let date = Calendar(identifier:.gregorian).date(from:DateComponents(year:parts[0],month:parts[1],day:parts[2])),
               let age = cal.dateComponents([.day],from:date,to:today).day { counts[age] = Int(row[1]) }
        }
        state.week = (0..<7).reversed().map { counts[$0] ?? 0 }
        state.today = counts[0] ?? 0
        var age = state.today > 0 ? 0 : 1
        while counts[age] != nil { state.streak += 1; age += 1 }
        return state
    }
    func backup() throws -> Data {
        let state = try snapshot()
        let history = try run("SELECT id,time FROM reviews")
        return try JSONEncoder().encode(Archive(cards:state.cards,reviews:Dictionary(uniqueKeysWithValues:history.map { ($0[0],Double($0[1]) ?? 0) })))
    }
    func load(_ url:URL) throws -> ImportBatch {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        return try ImportBatch.parse(Data(contentsOf:url))
    }
    func merge(_ batch:ImportBatch) throws -> Int {
        var added = 0
        try transaction {
            var known = Set(try snapshot().cards.map { [$0.deck,$0.front,$0.back] })
            for card in batch.cards where known.insert([card.deck,card.front,card.back]).inserted {
                try put(card,merge:true)
                added += Int(sqlite3_changes(db))
            }
            for (id,time) in batch.reviews where time.isFinite && time > 0 && time < 253402300799 {
                try run("INSERT OR IGNORE INTO reviews VALUES(?,?)",[id,String(time)])
            }
        }
        return added
    }
}
