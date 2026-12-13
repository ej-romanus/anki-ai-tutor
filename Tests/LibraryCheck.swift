import Foundation
@main struct LibraryCheck {
    static func main() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:dir) }
        try await nativeRoundTrip(dir)
        let path = dir.appendingPathComponent("test.sqlite")
        if let path = ProcessInfo.processInfo.environment["TOOL_FIXTURE"] {
            let tools = LibraryDB(dir.appendingPathComponent("tools.sqlite"))
            try await tools.save(Flash(id:"A",deck:"Biology",front:"Question",back:"Answer"))
            try await tools.save(Flash(id:"B",deck:"Biology",front:"Question",back:"Answer"))
            let changes = try JSONDecoder().decode(ToolChanges.self,from:Data(contentsOf:URL(fileURLWithPath:path)))
            let (version,_) = try await tools.toolInput()
            try await tools.applyTools(changes,version:version)
            let updated = try await tools.snapshot()
            precondition(updated.cards.count == 4 && updated.records.count == 1 && updated.cards.first(where:{$0.id == "A"})?.front == "Edited")
            do { try await tools.applyTools(changes,version:version); fatalError("Accepted stale changes") } catch {}
            let clone = LibraryDB(dir.appendingPathComponent("tools-copy.sqlite"))
            let archive = try await tools.backup()
            _ = try await clone.merge(ImportBatch.parse(archive))
            let (_,restored) = try await clone.toolInput()
            let decoded = try JSONDecoder().decode(Archive.self,from:Data(restored.utf8))
            precondition(decoded.tools == changes.tools)
            print("Tool changes, stale session and backup checks passed")
        }
        let db = LibraryDB(path)
        let card = Flash(deck:"Test",front:"Why?",back:"O'Brien 🪐")
        try await db.save(card)
        var template = Flash(deck:"Languages",front:"Paris",back:"France")
        template.noteKind = .reversed
        var both = try template.authored(siblings:[])
        precondition(both.count == 2 && both[1].front == "France" && both[0].id != both[1].id)
        both[1].due = 12345
        template.back = "French Republic"
        let revised = try template.authored(siblings:both)
        precondition(revised[1].id == both[1].id && revised[1].due == 12345 && revised[1].front == template.back)
        template.noteKind = .cloze
        template.clozeText = "{{c1::Paris::city}} is in {{c2::France}}."
        let blanks = try template.authored(siblings:[])
        precondition(blanks.count == 2 && blanks[0].front == "[city] is in France." && blanks[1].front == "Paris is in […].")
        let notes = LibraryDB(dir.appendingPathComponent("notes.sqlite"))
        try await notes.saveNote(blanks)
        let reloaded = try await notes.snapshot()
        precondition(reloaded.cards.count == 2 && reloaded.cards.first?.kind == .cloze)
        template.noteKind = .custom; template.questionTemplate = "{{Deck}} · {{Front}}"
        precondition(template.rendered(false) == "Languages · Paris")
        let grouped = try Flash.clozes("{{c1,2::Red}} {{c1::rose}}")
        precondition(grouped.count == 2 && grouped[1].1 == "[…] rose")
        var stale = blanks
        stale[1].front = "Stale"
        var changed = blanks
        changed[0].starred = true
        do { try await notes.replaceMatching(stale,with:changed); fatalError("Missed stale bulk edit") } catch {}
        let rollback = try await notes.snapshot()
        precondition(rollback.cards.allSatisfy { !$0.starred })
        try await notes.replaceMatching(blanks,with:changed)
        let committed = try await notes.snapshot()
        precondition(committed.cards.contains { $0.starred })
        let nested = try Flash.clozes("{{c1::A {{c2::B::letter}}::pair}} and {{c2::C}}")
        precondition(nested.count == 2 && nested[0].1 == "[pair] and C" && nested[1].1 == "A [letter] and […]")
        precondition((try? Flash.clozes("{{c1::broken")) == nil)
        var layout = NoteLayout()
        layout.cards.append(.init(name:"Reverse",question:"{{Back}}",answer:"{{Front}}{{#Hint}} · {{Hint}}{{/Hint}}"))
        template.layout = layout
        template.noteFields = ["Hint":"{{Deck}}"]
        let generated = try template.authored(siblings:[])
        precondition(generated.count == 2 && generated[1].rendered(true) == "Paris · {{Deck}}")
        var diagram = Flash(deck:"A",front:"Identify",back:"See figure")
        diagram.noteKind = .io
        diagram.questionImages = [Data([1])]
        diagram.regions = [Occlusion(x:0,y:0,width:0.2,height:0.4),Occlusion(x:0.6,y:0.2,width:0.3,height:0.2)]
        var boxes = try diagram.authored(siblings:[])
        precondition(boxes.count == 2 && boxes[1].mask == diagram.regions?.last)
        boxes[1].days = 8
        let updatedBoxes = try diagram.authored(siblings:boxes)
        precondition(updatedBoxes[1].days == 8 && updatedBoxes[1].id == boxes[1].id)
        diagram.regions?.removeLast()
        precondition((try? diagram.authored(siblings:boxes)) == nil)
        let now = Date()
        let plan = DeckPlan(fresh:5,reviews:3,retention:0.91,separate:true)
        var planState = LibraryState()
        planState.cards = generated
        func queued() -> [Flash] { DeckPlan.queue(planState,visible:generated,plans:["Languages":plan],newLimit:20,reviewLimit:20,now:now.timeIntervalSince1970) }
        precondition(queued().count == 1)
        planState.records = [StudyRecord(id:"grade",cardID:generated[0].id,date:now.timeIntervalSince1970,rating:2,assisted:false,summary:"",repair:"",first:nil)]
        precondition(queued().isEmpty)
        planState.records = []
        planState.newByDeck["Languages"] = 5
        precondition(queued().isEmpty)
        let mark = try PaperGrade.parse(#"{"marks":2,"feedback":"Complete."}"#)
        precondition(mark.marks == 2 && (try? PaperGrade.parse(#"{"marks":9,"feedback":"Wrong."}"#)) == nil)
        print("Nested clozes, templates, multi-region cards, deck limits, siblings and paper grades passed")
        let soon = StudyDay.key(now)+3
        let capped = FSRS.choices(card,now:now,examDay:soon)[3]
        precondition(capped.card.days <= 2 && capped.card.memory == FSRS.choices(card,now:now)[3].card.memory)
        precondition(FSRS.prediction(capped.card,on:soon) > FSRS.prediction(capped.card,on:soon+5))
        precondition(FSRS.target(0.9,day:soon,today:soon-3) > 0.9)
        var overdue = (0..<14).map { Flash(deck:"Biology",front:"Cell division \($0)",back:"Answer",due:1,days:10) }
        let later = Practice.shift(overdue,today:soon,count:2,advance:false,exam:soon+2)
        precondition(later.count == 2 && later.allSatisfy { StudyDay.key(Date(timeIntervalSince1970:$0.due)) == soon+1 })
        let earlier = Practice.shift(later,today:soon,count:1,advance:true,exam:nil)
        precondition(earlier.count == 1 && earlier[0].due == StudyDay.start(soon).timeIntervalSince1970)
        let spread = Practice.spread(overdue,today:soon,exams:[:])
        precondition(Set(spread.map(\.due)).count == 7 && spread.allSatisfy { $0.days == 10 })
        overdue[0].front = "What does mitosis produce?"
        overdue[1].front = "What does meiosis produce?"
        let error = StudyRecord(id:"attempt",cardID:overdue[0].id,date:1,rating:0,assisted:false,summary:"Confused with meiosis",repair:"",first:nil)
        let pairs = Practice.contrasts(overdue,records:[error])
        precondition(pairs.count == 1 && pairs[0].front.contains("meiosis"))
        var logRows = [StudyRecord]()
        for i in 0..<64 {
            logRows.append(StudyRecord(phase:i == 0 ? 0 : 2,id:String(i),cardID:"synthetic",date:Double(1700000000+i*86400),rating:i%4,assisted:false,summary:"",repair:"",first:nil))
        }
        let fit = try Optimizer.fit(logRows,folder:URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("anki-socratic/claude-app/js"))
        precondition(fit.items == 63 && fit.after.loss <= fit.before.loss && fit.w.count == 21)
        if FSRS.w == FSRS.defaults {
            precondition(abs(fit.before.loss-0.8292375109160939) < 1e-8)
            precondition(abs(fit.after.loss-0.5886096747490027) < 0.0001)
        }
        print("Swift optimiser passed")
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

extension LibraryCheck {
    static func nativeRoundTrip(_ dir:URL) async throws {
        let db = LibraryDB(dir.appendingPathComponent("native26.sqlite"))
        let csv = try ImportBatch.parse(Data("Question,Answer,Deck,Tags\n\"Two, three\",\"A \"\"quoted\"\" answer\",Math,review".utf8))
        precondition(csv.cards.first?.back == "A \"quoted\" answer" && csv.cards.first?.tags == ["review"])
        var c = Flash(deck:"Earth",front:"<River> & sea",back:"Water")
        c.tags = ["geography"]
        let package = try NativeExport.package([c],records:[],schedule:false)
        let check = try AnkiPackage.load(package)
        precondition(check.cards.count == 1 && check.cards.first?.front == c.front && check.cards[0].back == "Water")
        let entry = RichNote(names:["A","B"],values:["<b>Native</b>","Swift"],question:"{{A}}",answer:"{{FrontSide}}<hr>{{B}}<script>bad()</script>",css:"",model:"Custom",ordinal:0)
        precondition(RichNote.plain(entry.expand(true,deck:"Earth",tags:[])) == "Swift")
        let masks = Occlusion.parse("{{c1::image-occlusion:ellipse:left=0.1:top=0.2:rx=0.1:ry=0.1}}")
        precondition(masks.count == 1 && masks[0].1.shape == "ellipse")
        var question = ExamItem(c)
        question.options = ["A","B","C","D"]; question.correct = 2; question.points = 1
        var paper = ExamRun.make([question],minutes:15,subject:"Geography")
        paper.answers[question.id] = "2"; paper.submit()
        precondition(paper.total == 1 && paper.missed.isEmpty)
        try await db.savePaper(paper)
        try await db.save(c)
        try await db.moveDeck("Earth",to:"Geography::Earth")
        let restored = try ImportBatch.parse(await db.backup())
        precondition(restored.cards.first?.deck == "Geography::Earth" && restored.papers?.first?.total == 1)
        var plan = DeckPlan(fresh:5,reviews:100,retention:0.9)
        plan.learning = "2 8 20"; plan.maximum = 4
        let options = FSRS.choices(c,plan:plan)
        precondition(options[0].seconds == 120 && options[2].seconds == 480 && options[3].card.days <= 4)
        let data:AnkiLink.Object = ["deckName":"Biology","modelName":"Basic","note":20,"cardId":30,"fields":["Front":["value":"A"],"Back":["value":"B"]]]
        let remote = AnkiLink.Remote(data,history:[],tags:[])
        guard let fresh = remote?.local("http://127.0.0.1:8765",previous:nil) else { fatalError("Missing mapping") }
        precondition(fresh.front == "A" && fresh.anki?.base == AnkiLink.signature(fresh))
        var receive = AnkiLink.Plan()
        receive.additions = [fresh]
        try await db.applyLink(receive)
        let linked = try await db.snapshot()
        precondition(linked.cards.contains { $0.anki?.card == 30 })
        if let raw = ProcessInfo.processInfo.environment["TEST_ANKI_PORT"],let port = Int(raw),port > 1024 {
            let link = try AnkiLink(address:"http://127.0.0.1:\(port)",key:"fixture")
            let preview = try await link.preview(query:"",state:LibraryState())
            precondition(preview.additions.count == 1)
            var state = LibraryState()
            state.cards = preview.additions
            state.cards[0].back = "Edited"
            let edited = try await link.preview(query:"",state:state)
            precondition(edited.outgoing.count == 1)
            let saved = try await link.send(state.cards[0],remote:edited.outgoing[0].1,records:[])
            let conflict = try await link.preview(query:"",state:state)
            precondition(conflict.outgoing.isEmpty && conflict.problems.count == 1)
            state.cards = [saved]
            let clean = try await link.preview(query:"",state:state)
            precondition(clean.outgoing.isEmpty && clean.updates.isEmpty && clean.additions.isEmpty)
            print("AnkiConnect fixture pull, push, conflict and repeat sync passed")
        }
        print("Swift APKG, rich notes, CSV, masks, deck plans, papers, sync mapping and restore passed")
    }
}
