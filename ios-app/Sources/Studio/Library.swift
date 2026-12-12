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
    var memory:Memory?
    var tags:[String]?
    var lapses:Int?
    var phase:Int { memory?.phase ?? (due == 0 ? 0 : days == 0 ? 1 : 2) }
    var category:Int { phase == 0 ? 0 : phase == 1 ? 1 : phase == 3 ? 2 : days < 21 ? 3 : 4 }
    func belongs(to name:String) -> Bool { deck == name || deck.hasPrefix(name+"::") }
}
struct Archive: Codable {
    var cards: [Flash]
    var reviews: [String:Double]
    var details:[String:ReviewDetail]?
}
struct ReviewDetail:Codable {
    var deck:String
    var phase:Int
    var seconds:Double
}
struct LibraryState {
    var cards = [Flash]()
    var today = 0
    var streak = 0
    var best = 0
    var counts = [Int:Int]()
    var minutes = 0
    var deckReviews = [String:Int]()
    var newToday = 0
    var reviewedToday = 0
    var loads = [Int:Int]()
    var week = Array(repeating: 0, count: 7)
}
struct ImportBatch {
    var cards = [Flash]()
    var reviews = [String:Double]()
    var details = [String:ReviewDetail]()
    var skipped = 0
    var profile:String?
    var hidden:Set<String>?
    var collapsed:Set<String>?
    var decks:Set<String>?
    static func parse(_ data: Data) throws -> Self {
        if let archive = try? JSONDecoder().decode(Archive.self, from: data) {
            return Self(cards: archive.cards, reviews: archive.reviews, details:archive.details ?? [:])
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
            let settings = col["settings"] as? [String:Any]
            batch.profile = (settings?["profile"] as? [String:Any])?["name"] as? String
            let conf = col["conf"] as? [String:Any]
            func flags(_ k:String) -> Set<String> {
                let keys = conf?[k] as? [String:NSNumber] ?? [:]
                return Set(keys.compactMap { $0.value.boolValue ? names[$0.key] : nil })
            }
            batch.hidden = flags("hiddenDecks")
            batch.collapsed = flags("collapsed")
            batch.decks = Set(names.values)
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
                var card = Flash(id:"classic-"+key(c,"id"), deck:names[key(c,"did")] ?? "Imported", front:q, back:a)
                card.tags = n["tags"] as? [String]
                card.lapses = c["lapses"] as? Int
                let phase = c["type"] as? Int ?? 0
                let queue = c["queue"] as? Int ?? 0
                let raw = (c["due"] as? NSNumber)?.doubleValue ?? 0
                if phase > 0 && phase <= 3 && raw >= 0 && raw < 253402300799 {
                    if queue == 1 { card.due = raw }
                    else if raw < 2_900_000 { card.due = max(0,StudyDay.start(Int(raw)).timeIntervalSince1970) }
                    card.days = min(36500,max(0,c["ivl"] as? Int ?? 0))
                    card.memory = Memory(stability:c["s"] as? Double ?? 0,difficulty:c["d"] as? Double ?? 5,
                        last:c["lastReview"] as? Double ?? 0,reps:c["reps"] as? Int ?? 0,phase:phase,step:min(1,max(0,c["left"] as? Int ?? 0)))
                }
                batch.cards.append(card)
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
            try run("CREATE TABLE IF NOT EXISTS details(id TEXT PRIMARY KEY, deck TEXT NOT NULL, phase INTEGER NOT NULL, seconds REAL NOT NULL)")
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
              c.days >= 0, c.days <= 36500, (0...253402300799).contains(c.due) else { throw StudyError("Invalid card or schedule.") }
        if let lapses = c.lapses, !(0...1000000000).contains(lapses) { throw StudyError("Invalid lapse count.") }
        if let m = c.memory {
            guard (0...36500).contains(m.stability), (0...10).contains(m.difficulty),
                  (0...253402300799).contains(m.last), (0...1000000000).contains(m.reps),
                  (0...3).contains(m.phase), (0...1).contains(m.step) else { throw StudyError("Invalid scheduling data.") }
        }
        let body = String(decoding:try JSONEncoder().encode(c),as:UTF8.self)
        try run("INSERT OR \(merge ? "IGNORE" : "REPLACE") INTO cards VALUES(?,?)",[c.id,body])
    }
    func save(_ card: Flash) throws { try open(); try put(card) }
    func delete(_ id: String) throws { try open(); try run("DELETE FROM cards WHERE id=?",[id]) }
    func grade(_ card: Flash, _ rating:Int, now:Date = Date(), retention:Double = 0.9, loads:[Int:Int] = [:], duration:Double = 0) throws -> String {
        guard (0...3).contains(rating) else { throw StudyError("Invalid grade.") }
        let updated = FSRS.choices(card,now:now,retention:retention,loads:loads)[rating].card
        let event = UUID().uuidString
        try transaction {
            try put(updated)
            try run("INSERT INTO details VALUES(?,?,?,?)",[event,card.deck,String(card.phase),String(min(60,max(0,duration)))])
            try run("INSERT INTO reviews VALUES(?,?)",[event,String(now.timeIntervalSince1970)])
        }
        return event
    }
    func undo(_ card:Flash, event:String) throws {
        try transaction {
            try run("DELETE FROM reviews WHERE id=?",[event])
            guard sqlite3_changes(db) == 1 else { throw StudyError("Review already undone.") }
            try run("DELETE FROM details WHERE id=?",[event])
            try put(card)
        }
    }
    func snapshot(now:Date = Date()) throws -> LibraryState {
        try open()
        var state = LibraryState()
        let decoder = JSONDecoder()
        state.cards = try run("SELECT body FROM cards ORDER BY rowid").map { try decoder.decode(Flash.self,from:Data($0[0].utf8)) }
        for card in state.cards where card.phase == 2 {
            state.loads[StudyDay.key(Date(timeIntervalSince1970:card.due)),default:0] += 1
        }
        let today = StudyDay.key(now)
        var counts = [Int:Int]()
        for row in try run("SELECT date(time,'unixepoch','localtime','-4 hours'), count(*) FROM reviews GROUP BY 1 HAVING date(time,'unixepoch','localtime','-4 hours') IS NOT NULL") {
            let parts = row[0].split(separator:"-").compactMap { Int($0) }
            var calendar = Calendar(identifier:.gregorian)
            calendar.timeZone = TimeZone.current
            if parts.count == 3, let date = calendar.date(from:DateComponents(year:parts[0],month:parts[1],day:parts[2],hour:12)) {
                counts[today-StudyDay.key(date)] = Int(row[1])
            }
        }
        var seconds = 0.0
        for row in try run("SELECT deck,phase,count(*),sum(seconds) FROM reviews JOIN details USING(id) WHERE time>=? GROUP BY deck,phase",[String(StudyDay.start(today).timeIntervalSince1970)]) {
            let n = Int(row[2]) ?? 0
            state.deckReviews[row[0],default:0] += n
            if row[1] == "0" { state.newToday += n }
            if row[1] == "2" { state.reviewedToday += n }
            seconds += Double(row[3]) ?? 0
        }
        state.minutes = Int(seconds/60)
        state.counts = counts
        var runLength = 0, previous = -2
        for day in counts.keys.sorted() {
            runLength = day == previous+1 ? runLength+1 : 1
            previous = day
            state.best = max(state.best,runLength)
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
        var details = [String:ReviewDetail]()
        for row in try run("SELECT id,deck,phase,seconds FROM details") {
            details[row[0]] = ReviewDetail(deck:row[1],phase:Int(row[2]) ?? 0,seconds:Double(row[3]) ?? 0)
        }
        let reviews = Dictionary(uniqueKeysWithValues:history.map { ($0[0],Double($0[1]) ?? 0) })
        return try JSONEncoder().encode(Archive(cards:state.cards,reviews:reviews,details:details))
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
                if sqlite3_changes(db) == 1, let detail = batch.details[id] {
                    try run("INSERT INTO details VALUES(?,?,?,?)",[id,detail.deck,String(detail.phase),String(max(0,min(60,detail.seconds)))])
                }
            }
        }
        return added
    }
}
