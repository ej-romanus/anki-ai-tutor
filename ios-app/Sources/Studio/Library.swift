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
    var questionImages:[Data]?
    var answerImages:[Data]?
    var missingMedia:[String]?
    var fullOnly:Bool?
    var anki:AnkiIdentity?
    var rich:RichNote?
    var frontAudio:[Recording]?
    var backAudio:[Recording]?
    var noteKind:NoteKind?
    var family:String?
    var variant:Int?
    var reverseEnabled:Bool?
    var clozeText:String?
    var mask:Occlusion?
    var regions:[Occlusion]?
    var layout:NoteLayout?
    var questionTemplate:String?
    var answerTemplate:String?
    var noteFields:[String:String]?
    var sourceID:String?
    var source:String?
    var extract:String?
    var priority:Int?
    var created:Double?
    var suspended:Bool?
    var buriedUntil:Double?
    var phase:Int { memory?.phase ?? (due == 0 ? 0 : days == 0 ? 1 : 2) }
    var category:Int { phase == 0 ? 0 : phase == 1 ? 1 : phase == 3 ? 2 : days < 21 ? 3 : 4 }
    func belongs(to name:String) -> Bool { deck == name || deck.hasPrefix(name+"::") }
}
struct Archive: Codable {
    var cards: [Flash]
    var reviews: [String:Double]
    var details:[String:ReviewDetail]?
    var records:[StudyRecord]?
    var readings:[Reading]?
    var preferences:[String:Data]?
    var papers:[ExamRun]?
    var tools:String?
}
struct ReviewDetail:Codable {
    var deck:String
    var phase:Int
    var seconds:Double
}
struct LibraryState {
    var cards = [Flash]()
    var records = [StudyRecord]()
    var readings = [Reading]()
    var today = 0
    var streak = 0
    var best = 0
    var counts = [Int:Int]()
    var minutes = 0
    var deckReviews = [String:Int]()
    var newByDeck = [String:Int]()
    var reviewByDeck = [String:Int]()
    var newToday = 0
    var reviewedToday = 0
    var loads = [Int:Int]()
    var week = Array(repeating: 0, count: 7)
}
struct ImportBatch {
    var cards = [Flash]()
    var reviews = [String:Double]()
    var details = [String:ReviewDetail]()
    var records = [StudyRecord]()
    var readings = [Reading]()
    var preferences:[String:Data]?
    var papers:[ExamRun]?
    var tools:String?
    var native = false
    var skipped = 0
    var profile:String?
    var hidden:Set<String>?
    var collapsed:Set<String>?
    var decks:Set<String>?
    static func parse(_ data: Data, media:URL? = nil) throws -> Self {
        if let archive = try? JSONDecoder().decode(Archive.self, from: data) {
            return Self(cards: archive.cards, reviews: archive.reviews, details:archive.details ?? [:],records:archive.records ?? [],readings:archive.readings ?? [],preferences:archive.preferences,papers:archive.papers,tools:archive.tools,native:true)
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
            for source in col["sources"] as? [[String:Any]] ?? [] {
                guard let text = source["text"] as? String,!text.clean.isEmpty else { continue }
                let id = key(source,"id")
                batch.readings.append(Reading(id:id.isEmpty ? UUID().uuidString : id,title:source["name"] as? String ?? "Source",text:text,source:"",deck:names[key(source,"did")] ?? "Default",priority:3))
            }
            for n in notes { byID[key(n,"id")] = n }
            func plain(_ html: String) -> String {
                html.replacingOccurrences(of: "(?i)<(br[^>]*|/p|/div|/li)>", with: "\n", options: .regularExpression)
                    .replacingOccurrences(of: "<[^>]*>", with: "", options: .regularExpression)
                    .replacingOccurrences(of: "&nbsp;", with: " ").replacingOccurrences(of: "&lt;", with: "<")
                    .replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&quot;", with: "\"")
                    .replacingOccurrences(of: "&#39;", with: "'").replacingOccurrences(of: "&amp;", with: "&").clean
            }
            let imagePattern = try NSRegularExpression(pattern:#"(?i)<img[^>]*?src\s*=\s*["']([^"']+)["']"#)
            var allowance = 64 * 1024 * 1024
            func images(_ html:String,missing:inout [String]) -> [Data] {
                let matches = imagePattern.matches(in:html,range:NSRange(html.startIndex...,in:html))
                var result = [Data]()
                for match in matches {
                    guard let range = Range(match.range(at:1),in:html) else { continue }
                    let raw = String(html[range])
                    let name = raw.removingPercentEncoding ?? raw
                    var bytes:Data?
                    if raw.hasPrefix("data:image/"), raw.count < 12000000,let comma = raw.firstIndex(of:",") {
                        bytes = Data(base64Encoded:String(raw[raw.index(after:comma)...]))
                    } else if let media,name.count <= 255,!name.contains("/"),!name.contains("\\"),!name.hasPrefix("."),
                              ["jpg","jpeg","png","gif","webp","heic"].contains((name as NSString).pathExtension.lowercased()) {
                        let file = media.appendingPathComponent(name)
                        if let info = try? file.resourceValues(forKeys:[.isSymbolicLinkKey,.isRegularFileKey,.fileSizeKey]),
                           info.isSymbolicLink != true,info.isRegularFile == true,(info.fileSize ?? Int.max) <= min(allowance,8_000_000) {
                            bytes = try? Data(contentsOf:file)
                        }
                    }
                    if let bytes, !bytes.isEmpty,bytes.count <= allowance {
                        allowance -= bytes.count
                        result.append(bytes)
                    } else { missing.append(String(name.prefix(140))) }
                }
                if rawHasImage(html) && matches.isEmpty { missing.append("Unresolved image") }
                return result
            }
            func rawHasImage(_ s:String) -> Bool { s.localizedCaseInsensitiveContains("<img") }
            func namesForDeck(_ id:String) -> String { names[id] ?? "Imported" }
            let sounds = try NSRegularExpression(pattern:#"(?i)\[sound:([^\]]+)\]"#)
            func audio(_ html:String,missing:inout [String]) -> [Recording] {
                var clips = [Recording]()
                for match in sounds.matches(in:html,range:NSRange(html.startIndex...,in:html)) {
                    guard let r = Range(match.range(at:1),in:html) else { continue }
                    let name = String(html[r])
                    guard let media,!name.contains("/"),!name.contains("\\"),!name.hasPrefix("."),
                          ["mp3","m4a","aac","aiff","wav","caf","ogg"].contains((name as NSString).pathExtension.lowercased()) else { missing.append(name); continue }
                    let file = media.appendingPathComponent(name)
                    guard let info = try? file.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey]),
                        info.isRegularFile == true,info.isSymbolicLink != true,(info.fileSize ?? Int.max) <= min(8_000_000,allowance),
                        let bytes = try? Data(contentsOf:file),bytes.count <= allowance else { missing.append(name); continue }
                    allowance -= bytes.count
                    clips.append(Recording(name:name,bytes:bytes))
                }
                return clips
            }
            for c in cards {
                guard let n = byID[key(c,"nid")], let f = n["f"] as? [String],
                      (c["queue"] as? Int ?? 0) >= -3 else { batch.skipped += 1; continue }
                let fields = (models[key(n,"mid")]?["fields"] as? [String] ?? ["Front","Back"]).map { $0.lowercased() }
                var missing = [String](), q = "", a = "", frontImages = [Data](), backImages = [Data]()
                let mod = models[key(n,"mid")] ?? [:]
                let ordinal = c["ord"] as? Int ?? 0
                let templates = mod["tmpls"] as? [[String:Any]] ?? []
                var rich:RichNote?
                var frontClips = [Recording](), backClips = [Recording]()
                if templates.indices.contains(ordinal),let names = mod["fields"] as? [String],names.count == f.count,
                   let question = templates[ordinal]["q"] as? String, let answer = templates[ordinal]["a"] as? String,
                   !question.contains("cloze:"),!question.contains("type:"),!fields.contains("spec") {
                    let style = mod["css"] as? String ?? ""
                    let note = RichNote(names:names,values:f,question:question,answer:answer,css:style,model:mod["name"] as? String ?? "Imported",ordinal:ordinal)
                    let deck = namesForDeck(key(c,"did"))
                    let front = note.expand(false,deck:deck,tags:n["tags"] as? [String] ?? [])
                    let back = note.expand(true,deck:deck,tags:n["tags"] as? [String] ?? [])
                    if !RichNote.plain(front).isEmpty || rawHasImage(front) || front.contains("[sound:") {
                        rich = note
                        q = RichNote.plain(front); a = RichNote.plain(back)
                        frontImages = images(front,missing:&missing); backImages = images(back,missing:&missing)
                        frontClips = audio(front,missing:&missing); backClips = audio(back,missing:&missing)
                    }
                }
                var regions:[Occlusion]?
                if let io = fields.firstIndex(of:"occlusion"),let img = fields.firstIndex(of:"image"),f.indices.contains(io),f.indices.contains(img) {
                    let all = Occlusion.parse(f[io])
                    guard all.map({$0.0}) == Array(1..<(all.count+1)),all.indices.contains(ordinal) else { batch.skipped += 1; continue }
                    regions = all.map { $0.1 }
                    frontImages = images(f[img],missing:&missing)
                    q = "Identify the hidden part"; a = "See the revealed diagram"
                    if let h = fields.firstIndex(of:"header"), f.indices.contains(h), !plain(f[h]).isEmpty { q = plain(f[h]) }
                    if let j = fields.firstIndex(of:"back extra"), f.indices.contains(j), !plain(f[j]).isEmpty { a = plain(f[j]) }
                    if frontImages.isEmpty && missing.isEmpty { missing.append("Diagram") }
                } else if rich != nil { /* expanded above */ }
                else if let i = fields.firstIndex(of:"front"), let j = fields.firstIndex(where:{ ["back","answer"].contains($0) }),
                   f.indices.contains(i),f.indices.contains(j) {
                    q = plain(f[i]); a = plain(f[j])
                    frontImages = images(f[i],missing:&missing); backImages = images(f[j],missing:&missing)
                    for (field,value) in zip(fields,f) where !value.isEmpty {
                        if field == "frontimage" { frontImages += images(value,missing:&missing) }
                        if field == "backimage" { backImages += images(value,missing:&missing) }
                    }
                    frontClips = audio(f[i],missing:&missing); backClips = audio(f[j],missing:&missing)
                    if !frontClips.isEmpty { q = RichNote.plain(f[i]) }
                    if !backClips.isEmpty { a = RichNote.plain(f[j]) }
                    if key(c,"ord") == "1" { swap(&q,&a); swap(&frontImages,&backImages); swap(&frontClips,&backClips) }
                } else if let i = fields.firstIndex(of:"text"), f.indices.contains(i) {
                    let ordinal = (c["ord"] as? Int ?? 0)
                    guard (0...999).contains(ordinal) else { batch.skipped += 1; continue }
                    let text = plain(f[i])
                    guard let item = try? Flash.clozes(text).first(where:{ $0.0 == ordinal+1 }) else { batch.skipped += 1; continue }
                    q = item.1; a = item.2
                } else { batch.skipped += 1; continue }
                if q.isEmpty && !frontClips.isEmpty { q = "Listen" }
                if a.isEmpty && !backClips.isEmpty { a = "Listen" }
                if q.isEmpty && (!frontImages.isEmpty || !missing.isEmpty) { q = "Diagram" }
                if a.isEmpty && (!backImages.isEmpty || !missing.isEmpty) { a = "Diagram" }
                guard !q.isEmpty,!a.isEmpty else { batch.skipped += 1; continue }
                var card = Flash(id:"classic-"+key(c,"id"), deck:names[key(c,"did")] ?? "Imported", front:q, back:a)
                let mid = key(n,"mid")
                if !frontClips.isEmpty { card.frontAudio = frontClips }
                if !backClips.isEmpty { card.backAudio = backClips }
                if let regions {
                    card.regions = regions; card.mask = regions[ordinal]; card.variant = ordinal
                    card.family = "classic-note-"+key(n,"id"); card.noteKind = .io
                } else if let rich {
                    card.rich = rich; card.family = "classic-note-"+key(n,"id"); card.variant = ordinal
                }
                else if fields.contains("spec") && fields.contains("answer") { card.noteKind = .socratic }
                else if mid == "typein" || (models[mid]?["name"] as? String ?? "").lowercased().contains("type in") { card.noteKind = .typein }
                else if let i = fields.firstIndex(of:"text"), f.indices.contains(i), !fields.contains("front") {
                    card.noteKind = .cloze
                    card.clozeText = plain(f[i])
                    card.variant = (c["ord"] as? Int ?? 0)+1
                    card.family = "classic-note-"+key(n,"id")
                } else if mid == "reversed" || mid == "optional" {
                    card.noteKind = mid == "reversed" ? .reversed : .optional
                    card.variant = (c["ord"] as? Int ?? 0)
                    card.family = "classic-note-"+key(n,"id")
                    card.reverseEnabled = card.variant == 1 || fields.firstIndex(of:"add reverse").map { f.indices.contains($0) && !f[$0].clean.isEmpty } == true
                }
                if let evidence = n["evidence"] as? [String:Any] {
                    card.sourceID = evidence["id"] as? String
                    card.extract = evidence["passage"] as? String
                    card.source = evidence["name"] as? String
                }
                if !frontImages.isEmpty { card.questionImages = frontImages }
                if !backImages.isEmpty { card.answerImages = backImages }
                if !missing.isEmpty { card.missingMedia = missing }
                if !missing.isEmpty || (c["queue"] as? Int ?? 0) < 0 { card.suspended = true }
                var info = [String:String]()
                for (field,value) in zip(fields,f) where !["front","back","answer","text"].contains(field) && !value.clean.isEmpty {
                    info[field] = plain(value)
                }
                if !info.isEmpty { card.noteFields = info }
                card.source = info["source"] ?? card.source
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
            if let history = col["revlog"] as? [[String:Any]] {
                var indices = [String:Int](), seen = Set<String>()
                for (i,card) in batch.cards.enumerated() { indices[card.id] = i }
                for entry in history.sorted(by:{ key($0,"id") < key($1,"id") }) {
                    let cid = "classic-" + key(entry,"cid"), event = "classic-review-" + key(entry,"id")
                    guard let i = indices[cid], batch.reviews[event] == nil,
                          let ms = Int64(key(entry,"id")), ms > 0, ms < 253402300799000,
                          let ease = entry["ease"] as? Int, (1...4).contains(ease),
                          let type = entry["type"] as? Int, (0...3).contains(type) else { continue }
                    let date = Double(ms)/1000
                    let first = seen.insert(cid).inserted && entry["notFirst"] as? Int != 1
                    let phase = type == 0 ? (first ? 0 : 1) : type == 2 ? 3 : 2
                    let seconds = min(60,max(0,(entry["time"] as? Double ?? 0)/1000))
                    batch.reviews[event] = date
                    batch.details[event] = ReviewDetail(deck:batch.cards[i].deck,phase:phase,seconds:seconds)
                    batch.records.append(StudyRecord(phase:phase,confidence:entry["confidence"] as? String,id:event,cardID:cid,date:date,rating:ease-1,assisted:false,summary:"",repair:"",first:nil))
                    if let last = batch.cards[i].memory?.last, last < date { batch.cards[i].memory?.last = date }
                }
            }
        } else if let text = String(data:data, encoding:.utf8) {
            for (index,f) in DelimitedText.read(text).enumerated() where f.first?.hasPrefix("#") != true {
                guard f.count >= 2, !f[0].clean.isEmpty, !f[1].clean.isEmpty else { batch.skipped += 1; continue }
                if index == 0 && ["front","question"].contains(f[0].clean.lowercased()) && ["back","answer"].contains(f[1].clean.lowercased()) { continue }
                var card = Flash(deck:f.count > 2 && !f[2].clean.isEmpty ? f[2].clean : "Imported", front:f[0].clean, back:f[1].clean)
                if f.count > 3 { card.tags = f[3].split(separator:" ").map(String.init) }
                batch.cards.append(card)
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
            try run("CREATE TABLE IF NOT EXISTS journal(id TEXT PRIMARY KEY, body TEXT NOT NULL)")
            try run("CREATE TABLE IF NOT EXISTS toolkit(id INTEGER PRIMARY KEY, body TEXT NOT NULL)")
            try run("CREATE TABLE IF NOT EXISTS reading(id TEXT PRIMARY KEY, body TEXT NOT NULL)")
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
                  (0...3).contains(m.phase), (0...19).contains(m.step) else { throw StudyError("Invalid scheduling data.") }
        }
        let body = String(decoding:try JSONEncoder().encode(c),as:UTF8.self)
        try run("INSERT OR \(merge ? "IGNORE" : "REPLACE") INTO cards VALUES(?,?)",[c.id,body])
    }
    private func encode<T:Encodable>(_ value:T) throws -> String {
        String(decoding:try JSONEncoder().encode(value),as:UTF8.self)
    }
    func keep(_ reading:Reading) throws {
        try open()
        try run("INSERT OR REPLACE INTO reading VALUES(?,?)",[reading.id,try encode(reading)])
    }
    func removeReading(_ id:String) throws { try open(); try run("DELETE FROM reading WHERE id=?",[id]) }
    func saveNote(_ cards:[Flash]) throws {
        try transaction { for card in cards { try put(card) } }
    }
    func save(_ card: Flash) throws { try open(); try put(card) }
    func delete(_ id: String) throws { try open(); try run("DELETE FROM cards WHERE id=?",[id]) }
    func grade(_ card: Flash, _ rating:Int, now:Date = Date(), retention:Double = 0.9, loads:[Int:Int] = [:], duration:Double = 0, dialogue:Dialogue = Dialogue(),examDay:Int? = nil,plan:DeckPlan? = nil) throws -> String {
        guard (0...3).contains(rating), rating <= dialogue.cap, dialogue.grade == nil || dialogue.grade == rating else { throw StudyError("Invalid grade.") }
        let updated = FSRS.choices(card,now:now,retention:retention,loads:loads,examDay:examDay,plan:plan)[rating].card
        let event = UUID().uuidString
        try transaction {
            try put(updated)
            let record = StudyRecord(turns:dialogue.messages.isEmpty ? nil : dialogue.messages,phase:card.phase,confidence:dialogue.confidence,id:event,cardID:card.id,date:now.timeIntervalSince1970,rating:rating,assisted:dialogue.assisted,summary:dialogue.summary,repair:dialogue.repair,first:dialogue.first)
            try run("INSERT INTO journal VALUES(?,?)",[event,try encode(record)])
            try run("INSERT INTO details VALUES(?,?,?,?)",[event,card.deck,String(card.phase),String(min(60,max(0,duration)))])
            try run("INSERT INTO reviews VALUES(?,?)",[event,String(now.timeIntervalSince1970)])
        }
        return event
    }
    func undo(_ card:Flash, event:String) throws {
        try transaction {
            try run("DELETE FROM reviews WHERE id=?",[event])
            guard sqlite3_changes(db) == 1 else { throw StudyError("Review already undone.") }
            try run("DELETE FROM journal WHERE id=?",[event])
            try run("DELETE FROM details WHERE id=?",[event])
            try put(card)
        }
    }
    func snapshot(now:Date = Date()) throws -> LibraryState {
        try open()
        var state = LibraryState()
        let decoder = JSONDecoder()
        state.readings = try run("SELECT body FROM reading").map { try decoder.decode(Reading.self,from:Data($0[0].utf8)) }
        state.records = try run("SELECT body FROM journal").map { try decoder.decode(StudyRecord.self,from:Data($0[0].utf8)) }.sorted { $0.date > $1.date }
        state.cards = try run("SELECT body FROM cards ORDER BY rowid").map { try decoder.decode(Flash.self,from:Data($0[0].utf8)) }
        if state.cards.contains(where:{ $0.fullOnly == true }),
           let raw = try run("SELECT body FROM toolkit WHERE id=1").first?.first,
           let payload = try? JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any],
           let col = payload["d"] as? [String:Any],let links = payload["links"] as? [String:String],
           let data = try? JSONSerialization.data(withJSONObject:["col":col]),
           let restored = try? ImportBatch.parse(data) {
            var byID = [String:Flash]()
            for card in restored.cards {
                if let id = links[String(card.id.dropFirst(8))] { byID[id] = card }
            }
            var changes = [Flash]()
            for i in state.cards.indices where state.cards[i].fullOnly == true {
                let old = state.cards[i]
                guard let fresh = byID[old.id],fresh.missingMedia == nil else { continue }
                var c = old
                c.rich = fresh.rich; c.noteKind = fresh.noteKind; c.variant = fresh.variant
                c.family = fresh.family; c.regions = fresh.regions; c.mask = fresh.mask
                c.questionImages = fresh.questionImages ?? old.questionImages
                c.answerImages = fresh.answerImages ?? old.answerImages
                c.clozeText = fresh.clozeText; c.fullOnly = false
                changes.append(c); state.cards[i] = c
            }
            if !changes.isEmpty {
                let nested = sqlite3_get_autocommit(db) == 0
                if nested { for change in changes { try put(change) } }
                else { try transaction { for change in changes { try put(change) } } }
            }
        }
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
            if row[1] == "0" { state.newToday += n; state.newByDeck[row[0],default:0] += n }
            if row[1] == "2" { state.reviewedToday += n; state.reviewByDeck[row[0],default:0] += n }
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
        return try JSONEncoder().encode(Archive(cards:state.cards,reviews:reviews,details:details,records:state.records,readings:state.readings,preferences:StudyPreferences.capture(),papers:try papers(),tools:try run("SELECT body FROM toolkit WHERE id=1").first?.first))
    }
    func load(_ url:URL) throws -> ImportBatch {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        if ["apkg","colpkg"].contains(url.pathExtension.lowercased()) {
            return try AnkiPackage.load(Data(contentsOf:url,options:.mappedIfSafe))
        }
        var media:URL?
        #if os(macOS)
        let backup = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents/Socrates Study Data/backup-latest.json")
        if url.standardizedFileURL == backup.standardizedFileURL {
            media = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Anki2/User 1/collection.media")
        }
        #endif
        return try ImportBatch.parse(Data(contentsOf:url),media:media)
    }
    func merge(_ batch:ImportBatch) throws -> Int {
        var added = 0
        try transaction {
            var known = Set(try snapshot().cards.map { [$0.deck,$0.front,$0.back] })
            if known.isEmpty,let tools = batch.tools {
                try run("INSERT OR IGNORE INTO toolkit VALUES(1,?)",[tools])
            }
            for card in batch.cards where card.id.hasPrefix("classic-") || batch.native || known.insert([card.deck,card.front,card.back]).inserted {
                try put(card,merge:true)
                added += Int(sqlite3_changes(db))
            }
            if let papers = batch.papers {
                try run("CREATE TABLE IF NOT EXISTS papers (id TEXT PRIMARY KEY,body TEXT NOT NULL)")
                for paper in papers where paper.questions.allSatisfy({ (1...6).contains($0.points) }) {
                    try run("INSERT OR IGNORE INTO papers VALUES(?,?)",[paper.id,try encode(paper)])
                }
            }
            for item in batch.readings where item.cursor >= 0 && item.cursor <= item.passages.count && (1...5).contains(item.priority) {
                try run("INSERT OR IGNORE INTO reading VALUES(?,?)",[item.id,try encode(item)])
            }
            for record in batch.records where (0...3).contains(record.rating) && batch.reviews[record.id] != nil {
                try run("INSERT OR IGNORE INTO journal VALUES(?,?)",[record.id,try encode(record)])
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

struct ToolChanges:Decodable {
    struct Event:Decodable {
        let id:String,cardID:String,date:Double,rating:Int,phase:Int,confidence:String?,seconds:Double,summary:String
    }
    let cards:[Flash]
    let events:[Event]
    let readings:[Reading]
    let remove:[String]
    let removeReadings:[String]
    var hasRemovals:Bool { !remove.isEmpty || !removeReadings.isEmpty }
    let tools:String
}
extension LibraryDB {
    private func revision() throws -> String {
        let value = try run("PRAGMA data_version").first?.first ?? ""
        return value + "/" + String(sqlite3_total_changes(db))
    }
    func toolInput() throws -> (String,String) {
        try open()
        _ = try snapshot()
        let version = try revision()
        let text = String(decoding:try backup(),as:UTF8.self)
        guard version == (try revision()) else { throw StudyError("Library changed while opening. Please retry.") }
        return (version,text)
    }
    func applyTools(_ changes:ToolChanges,version:String,allowRemoval:Bool = false) throws {
        guard !changes.hasRemovals || allowRemoval else { throw StudyError("Confirm removals before saving.") }
        guard let payload = try JSONSerialization.jsonObject(with:Data(changes.tools.utf8)) as? [String:Any],
              let data = payload["d"] as? [String:Any], let cards = data["cards"] as? [[String:Any]],
              let links = payload["links"] as? [String:String],links.count == cards.count,Set(links.values).count == cards.count
        else { throw StudyError("Incomplete tool collection. No changes saved.") }
        try transaction {
            guard version == (try revision()) else { throw StudyError("The library changed in another window. Reopen the tools to avoid overwriting it.") }
            var known = Set(try run("SELECT id FROM cards").map { $0[0] })
            for id in changes.remove {
                guard known.remove(id) != nil else { throw StudyError("Unknown card removal.") }
                try run("DELETE FROM cards WHERE id=?",[id])
            }
            for card in changes.cards { try put(card); known.insert(card.id) }
            guard known == Set(links.values) else { throw StudyError("Card mapping mismatch. No changes saved.") }
            for id in changes.removeReadings { try run("DELETE FROM reading WHERE id=?",[id]) }
            for reading in changes.readings where !reading.text.clean.isEmpty {
                try run("INSERT OR REPLACE INTO reading VALUES(?,?)",[reading.id,try encode(reading)])
            }
            var decks = [String:String]()
            for event in changes.events {
                guard known.contains(event.cardID),event.date > 0,event.date < 253402300799,(0...3).contains(event.rating),(0...3).contains(event.phase)
                else { throw StudyError("Invalid review in collection.") }
                if decks[event.cardID] == nil,let row = try run("SELECT body FROM cards WHERE id=?",[event.cardID]).first {
                    decks[event.cardID] = try JSONDecoder().decode(Flash.self,from:Data(row[0].utf8)).deck
                }
                let record = StudyRecord(phase:event.phase,confidence:event.confidence,id:event.id,cardID:event.cardID,date:event.date,rating:event.rating,assisted:false,summary:event.summary,repair:"",first:nil)
                try run("INSERT INTO reviews VALUES(?,?)",[event.id,String(event.date)])
                try run("INSERT INTO journal VALUES(?,?)",[event.id,try encode(record)])
                try run("INSERT INTO details VALUES(?,?,?,?)",[event.id,decks[event.cardID] ?? "",String(event.phase),String(max(0,min(60,event.seconds)))])
            }
            try run("INSERT OR REPLACE INTO toolkit VALUES(1,?)",[changes.tools])
        }
    }
}

extension LibraryDB {
    func replaceMatching(_ expected:[Flash],with changes:[Flash]) throws {
        guard expected.map(\.id) == changes.map(\.id) else { throw StudyError("The selection changed.") }
        try transaction {
            let decoder = JSONDecoder()
            for (old,updated) in zip(expected,changes) {
                guard let data = try run("SELECT body FROM cards WHERE id=?",[old.id]).first?.first,
                      try decoder.decode(Flash.self,from:Data(data.utf8)) == old else {
                    throw StudyError("A card changed in another window. Refresh before editing.")
                }
                try put(updated)
            }
        }
    }
}

struct AnkiIdentity:Codable,Equatable {
    let server:String
    let card:Int
    let note:Int
    var base:String
    var remote:String
    var reviewed:Int
}

extension LibraryDB {
    func applyLink(_ plan:AnkiLink.Plan) throws {
        try transaction {
            let decoder = JSONDecoder()
            for (old,c) in zip(plan.originals,plan.updates) {
                guard let body = try run("SELECT body FROM cards WHERE id=?",[old.id]).first?.first,
                      try decoder.decode(Flash.self,from:Data(body.utf8)) == old else { throw StudyError("Card changed during sync.") }
                try put(c)
            }
            for c in plan.additions { try put(c,merge:true) }
            for event in plan.events {
                guard let body = try run("SELECT body FROM cards WHERE id=?",[event.cardID]).first?.first else { throw StudyError("Linked card disappeared.") }
                let card = try decoder.decode(Flash.self,from:Data(body.utf8))
                try run("INSERT OR IGNORE INTO reviews VALUES(?,?)",[event.id,String(event.date)])
                if sqlite3_changes(db) == 1 {
                    try run("INSERT INTO journal VALUES(?,?)",[event.id,try encode(event)])
                    try run("INSERT INTO details VALUES(?,?,?,?)",[event.id,card.deck,String(event.phase ?? 2),"0"])
                }
            }
        }
    }
}

extension LibraryDB {
    func papers() throws -> [ExamRun] {
        try open()
        try run("CREATE TABLE IF NOT EXISTS papers (id TEXT PRIMARY KEY,body TEXT NOT NULL)")
        return try run("SELECT body FROM papers ORDER BY rowid DESC").map { try JSONDecoder().decode(ExamRun.self,from:Data($0[0].utf8)) }
    }
    func savePaper(_ paper:ExamRun) throws {
        try open()
        try run("CREATE TABLE IF NOT EXISTS papers (id TEXT PRIMARY KEY,body TEXT NOT NULL)")
        try run("INSERT OR REPLACE INTO papers VALUES(?,?)",[paper.id,try encode(paper)])
    }
    func deletePaper(_ id:String) throws {
        try open()
        try run("DELETE FROM papers WHERE id=?",[id])
    }
}

extension LibraryDB {
    func moveDeck(_ name:String,to target:String) throws {
        func moved(_ path:String) -> String {
            path == name || path.hasPrefix(name+"::") ? target+String(path.dropFirst(name.count)) : path
        }
        try transaction {
            let decoder = JSONDecoder()
            for row in try run("SELECT body FROM cards") {
                var card = try decoder.decode(Flash.self,from:Data(row[0].utf8))
                if card.belongs(to:name) { card.deck = moved(card.deck); try put(card) }
            }
            for row in try run("SELECT body FROM reading") {
                var item = try decoder.decode(Reading.self,from:Data(row[0].utf8))
                if moved(item.deck) != item.deck { item.deck = moved(item.deck); try keep(item) }
            }
            for row in try run("SELECT DISTINCT deck FROM details") where moved(row[0]) != row[0] {
                try run("UPDATE details SET deck=? WHERE deck=?",[moved(row[0]),row[0]])
            }
        }
    }
}

enum StudyPreferences {
    // Deliberately exclude keys, pairing endpoints and connection settings.
    static let keys = ["studio.plans","studio.presets","studio.palette","studio.savedThemes","studio.layouts","studio.filters","studio.descriptions","studio.examDays","studio.specs","studio.priorities","studio.extra","studio.hidden","studio.collapsed","studio.theme","studio.goal","studio.new","studio.reviews","studio.retention","studio.tasks","studio.done","card.font","card.size","card.width","card.left","card.intervals","card.passFail","card.animation","card.gradePalette"]
    static func capture() -> [String:Data] {
        var out = [String:Data]()
        for key in keys {
            if let value = UserDefaults.standard.object(forKey:key) {
                out[key] = try? PropertyListSerialization.data(fromPropertyList:[value],format:.binary,options:0)
            }
        }
        return out
    }
    static func restore(_ values:[String:Data]) {
        for key in keys {
            guard let data = values[key],data.count <= 4_000_000,
                let payload = try? PropertyListSerialization.propertyList(from:data,options:[],format:nil) as? [Any],let value = payload.first else { continue }
            switch key {
            case "studio.plans","studio.presets","studio.palette","studio.savedThemes","studio.layouts","studio.filters":
                guard let bytes = value as? Data else { continue }
                if key == "studio.plans" || key == "studio.presets" {
                    guard let plans = try? JSONDecoder().decode([String:DeckPlan].self,from:bytes),
                        plans.values.allSatisfy({ $0.valid && (0...9999).contains($0.fresh) && (0...9999).contains($0.reviews) && (0...60).contains($0.ahead) && (0.7...0.99).contains($0.retention) && (0...300).contains($0.reveal ?? 0) && (1...36500).contains($0.maximum ?? 36500) }) else { continue }
                }
            case "studio.descriptions","studio.specs": guard value is [String:String] else { continue }
            case "studio.examDays","studio.priorities":
                guard let values = value as? [String:Int],values.values.allSatisfy({ (-1000000...1000000).contains($0) }) else { continue }
            case "studio.goal","studio.new","studio.reviews":guard let n = value as? Int,(0...5000).contains(n) else { continue }
            case "studio.retention":guard let n = value as? Double,(0.7...0.99).contains(n) else { continue }
            case "card.size":guard let n = value as? Double,(14...40).contains(n) else { continue }
            case "card.left","card.intervals","card.passFail","card.animation":guard value is Bool else { continue }
            default:guard value is String else { continue }
            }
            UserDefaults.standard.set(value,forKey:key)
        }
    }
}
