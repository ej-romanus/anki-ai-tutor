import Foundation
@main struct LibraryCheck {
    static func main() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        let path = dir.appendingPathComponent("test.sqlite")
        let db = LibraryDB(path)
        let card = Flash(deck:"Test",front:"Why?",back:"O'Brien 🪐")
        try await db.save(card)
        let now = Date()
        let methods = URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("anki-socratic/addon/methods")
        for (name,section) in [("socratic_tutor","METHOD"),("flashcard_generator","GENERATOR"),("flashcard_generator","CRITIC")] {
            let body = try Methods.read(name,section,directory:methods)
            precondition(body.count > 300)
        }
        let reading = Reading(title:"Test",text:"Saturn has rings.\nSecond line.",source:"Source",deck:"Astronomy",priority:1)
        let cloze = try reading.cloze("rings")
        precondition(cloze.front == "Saturn has […]." && cloze.back == "rings" && cloze.priority == 1)
        try await db.keep(reading)
        let drafts = DraftSet(cards:[.init(question:"Q",answer:"A",evidence:"made up"),.init(question:"Q",answer:"A",evidence:"Saturn")])
        precondition(drafts.verified(reading).count == 1)
        func response(_ move:Assessment.Move,_ diagnosis:Int = 1) -> Assessment {
            Assessment(diagnosis:diagnosis,move:move,text:"Why?",grade:move == .finish ? 4 : 0,verified:true,summary:"Check",repair:"")
        }
        var attempt = Dialogue()
        do { try attempt.accept(response(.finish),attempt:"test"); fatalError("Accepted premature finish") } catch {}
        try attempt.accept(response(.probe),attempt:"correct")
        try attempt.accept(response(.closure),attempt:"explained")
        try attempt.accept(response(.finish),attempt:"restated")
        precondition(attempt.grade == 3)
        var helped = Dialogue()
        try helped.accept(response(.hint,2),attempt:"unsure")
        try helped.accept(response(.closure),attempt:"explained")
        try helped.accept(response(.finish),attempt:"restated")
        precondition(helped.grade == 0 && helped.first == 2)
        do { _ = try await db.grade(card,3,dialogue:helped); fatalError("Allowed assisted Easy") } catch {}
        let event = try await db.grade(card,0,now:now,dialogue:helped)
        let saved = try await LibraryDB(path).snapshot(now:now)
        precondition(saved.today == 1 && saved.streak == 1 && saved.cards.first?.due == now.timeIntervalSince1970 + 60)
        let restored = LibraryDB(dir.appendingPathComponent("copy.sqlite"))
        let data = try await db.backup()
        _ = try await restored.merge(ImportBatch.parse(data))
        let copy = try await restored.snapshot(now:now)
        precondition(copy.cards == saved.cards && copy.today == 1 && copy.readings.first?.text == reading.text && copy.records.first?.assisted == true)
        try await db.undo(card,event:event)
        let undone = try await db.snapshot(now:now)
        precondition(undone.cards == [card] && undone.today == 0 && undone.records.isEmpty)
        try await db.delete(card.id)
        do {
            _ = try await db.merge(ImportBatch(cards:[card, Flash(deck:"A",front:"",back:"B")]))
            fatalError("Invalid card accepted")
        } catch {}
        let empty = try await db.snapshot()
        precondition(empty.cards.isEmpty)
        let tsv = try ImportBatch.parse(Data("Q\tA\tDeck\nQ\tA\tDeck".utf8))
        let count = try await db.merge(tsv)
        precondition(count == 1)
        let legacy = try ImportBatch.parse(Data(#"{"col":{"cards":[{"id":1,"nid":2,"type":2,"due":20000}],"notes":[{"id":2,"f":["Q","A"]}],"decks":[],"revlog":[{"id":1700000000000,"cid":1,"ease":3,"type":1,"time":1250},{"id":1700000000001,"cid":1,"ease":0,"type":4}]}}"#.utf8))
        precondition(legacy.records.count == 1 && legacy.records.first?.rating == 2 && legacy.details.values.first?.seconds == 1.25 && legacy.cards.first?.memory?.last == 1700000000)
        let logDB = LibraryDB(dir.appendingPathComponent("history.sqlite"))
        for _ in 0..<2 { _ = try await logDB.merge(legacy) }
        let log = try await logDB.snapshot()
        precondition(log.records.count == 1)
        for arg in CommandLine.arguments.dropFirst() {
            let db = LibraryDB(dir.appendingPathComponent(UUID().uuidString+".sqlite"))
            let start = Date()
            print("Checking",URL(fileURLWithPath:arg).pathExtension); fflush(stdout)
            let batch = try await db.load(URL(fileURLWithPath:arg))
            let added = try await db.merge(batch)
            print("Suspended",batch.cards.filter { $0.suspended == true }.count,"with images",batch.cards.filter { $0.answerImages != nil || $0.questionImages != nil }.count,"missing media",batch.cards.filter { $0.missingMedia != nil }.count)
            print("Reviews",batch.records.count,"Read", batch.cards.count,"skipped",batch.skipped,"added",added,"seconds",Date().timeIntervalSince(start))
            let again = try await db.merge(batch)
            precondition(again == 0)
        }
        let hint = try await Coach.local.respond(to:card,history:["Hint"],model:"")
        precondition(hint.contains("initials") && !hint.contains(card.back))
        let feedback = try await Coach.local.respond(to:card,history:["O'Brien"],model:"")
        precondition(feedback.contains("2 of 2"))
        let deeper = try await Coach.local.respond(to:card,history:["Go deeper"],model:"")
        precondition(deeper.contains("counterexample"))
        let test = LibraryDB(dir.appendingPathComponent("schedule.sqlite"))
        let midnight = StudyDay.start(StudyDay.key(Date()))
        for i in 0...3 {
            let day = Calendar.current.date(byAdding:.day,value:-i,to:midnight)!
            _ = try await test.grade(Flash(deck:"D",front:"Q",back:"A"),i,now:day)
        }
        let week = try await test.snapshot()
        precondition(week.streak == 4 && week.week == [0,0,0,1,1,1,1])
        precondition(week.cards.map(\.phase) == [1,1,1,2])
        if let ref = ProcessInfo.processInfo.environment["CLASSIC_REFERENCE"] {
            let vectors = try JSONDecoder().decode([[Double]].self,from:Data(contentsOf:URL(fileURLWithPath:ref)))
            precondition(vectors.count == 288)
            let today = StudyDay.key(now)
            for v in vectors {
                let phase = Int(v[0])
                var c = Flash(id:"classic-"+String(Int(v[2])),deck:"Test",front:"Q",back:"A")
                if phase > 0 {
                    c.days = phase == 2 ? 9 : 0
                    c.memory = Memory(stability:8.2,difficulty:5.7,last:StudyDay.start(today-Int(v[1])).timeIntervalSince1970,reps:5,phase:phase,step:phase == 1 ? 1 : 0)
                }
                let result = FSRS.choices(c,now:now,loads:[today+7:9,today+12:2])[Int(v[3])-1]
                let m = result.card.memory!
                precondition(abs(m.stability-v[4]) < 1e-8 && abs(m.difficulty-v[5]) < 1e-8 && result.seconds == Int(v[6]) && m.phase == Int(v[7]),"Classic mismatch: \(v) -> \(result)")
            }
            print("Matched all \(vectors.count) Classic FSRS choices")
        }
        print("Library, scheduling and offline tutor checks passed")
    }
}
