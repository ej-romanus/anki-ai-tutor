import Foundation

enum NoteKind:String,Codable,CaseIterable {
    case basic = "Basic"
    case reversed = "Basic (and reversed card)"
    case optional = "Basic (optional reversed card)"
    case typein = "Basic (type in the answer)"
    case cloze = "Cloze"
    case io = "Image Occlusion"
    case socratic = "Socratic Card"
    case custom = "Custom text template"
}

struct Occlusion:Codable,Equatable {
    var x:Double, y:Double, width:Double, height:Double
    var valid:Bool { x >= 0 && y >= 0 && width > 0 && height > 0 && x+width <= 1.000001 && y+height <= 1.000001 }
}

extension Flash {
    func fieldValue(_ name:String) -> String {
        noteFields?.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value.clean ?? ""
    }
    var kind:NoteKind { noteKind ?? .basic }
    static func clozes(_ text:String) throws -> [(Int,String,String)] {
        var cursor = text.startIndex
        var numbers = Set<Int>()
        let invalid = StudyError("Check the braces and deletion numbers. Use {{c1::answer::hint}}.")
        enum Part {
            case plain(String), gap(Set<Int>,[Part],String)
        }
        func parse(_ depth:Int) throws -> [Part] {
            guard depth <= 16 else { throw invalid }
            var parts = [Part]()
            var start = cursor
            while cursor < text.endIndex {
                if text[cursor...].hasPrefix("{{c") {
                    parts.append(.plain(String(text[start..<cursor])))
                    cursor = text.index(cursor,offsetBy:3)
                    let digits = text[cursor...].prefix { $0.isNumber || $0 == "," }
                    cursor = digits.endIndex
                    let items = digits.split(separator:",",omittingEmptySubsequences:false)
                    let ids = items.compactMap { Int($0) }
                    guard ids.count == items.count, ids.allSatisfy({ (1...999).contains($0) }),text[cursor...].hasPrefix("::") else { throw invalid }
                    let n = Set(ids)
                    numbers.formUnion(n)
                    cursor = text.index(cursor,offsetBy:2)
                    let body = try parse(depth+1)
                    var hint = "…"
                    if text[cursor...].hasPrefix("::") {
                        cursor = text.index(cursor,offsetBy:2)
                        guard let end = text[cursor...].range(of:"}}") else { throw invalid }
                        hint = String(text[cursor..<end.lowerBound]); cursor = end.lowerBound
                    }
                    guard text[cursor...].hasPrefix("}}"), !body.isEmpty else { throw invalid }
                    cursor = text.index(cursor,offsetBy:2)
                    parts.append(.gap(n,body,hint)); start = cursor
                } else if text[cursor...].hasPrefix("}}") || (depth > 0 && text[cursor...].hasPrefix("::")) {
                    guard depth > 0 else { throw invalid }
                    break
                } else { cursor = text.index(after:cursor) }
            }
            if start != cursor { parts.append(.plain(String(text[start..<cursor]))) }
            return parts
        }
        func render(_ parts:[Part],_ hidden:Int) -> String {
            parts.map { part in
                switch part {
                case .plain(let value):return value
                case .gap(let n,let body,let hint):return n.contains(hidden) ? "["+hint+"]" : render(body,hidden)
                }
            }.joined()
        }
        let parts = try parse(0)
        guard (1...50).contains(numbers.count) else { throw invalid }
        let answer = render(parts,0)
        return numbers.sorted().map { ($0,render(parts,$0),answer) }
    }
    func authored(siblings:[Flash]) throws -> [Flash] {
        var variations = [(Int,String,String)]()
        switch kind {
        case .cloze:
            if let text = clozeText { variations = try Self.clozes(text) }
            else { variations = [(0,front,back)] }
        case .reversed,.optional:
            variations = [(0,front,back)]
            if kind == .reversed || reverseEnabled == true { variations.append((1,back,front)) }
        case .io:
            let boxes = regions ?? mask.map { [$0] } ?? []
            guard questionImages?.first != nil, (1...50).contains(boxes.count), boxes.allSatisfy(\.valid) else { throw StudyError("Choose a diagram and drag over the area to hide.") }
            variations = boxes.indices.map { ($0,front.clean.isEmpty ? "Identify the hidden part" : front,back) }
        case .custom:
            if let layout {
                try layout.validate()
                variations = layout.cards.indices.map { ($0,front,back) }
            } else { variations = [(0,front,back)] }
        default: variations = [(0,front,back)]
        }
        let previous = Set(siblings.map { $0.variant ?? 0 })
        let positions = Set(variations.map { $0.0 })
        guard previous.isSubset(of:positions) else {
            throw StudyError("This would remove an existing card and its schedule. Keep its deletion number or reverse side.")
        }
        let group = family ?? id
        return variations.enumerated().map { index,item in
            var result = self
            result.family = group; result.variant = item.0
            if kind == .io,let regions { result.mask = regions[item.0] }
            if let old = siblings.first(where:{ ($0.variant ?? 0) == item.0 }) {
                result.id = old.id; result.due = old.due; result.days = old.days; result.memory = old.memory
                result.lapses = old.lapses; result.created = old.created; result.starred = old.id == id ? starred : old.starred
                result.suspended = old.suspended; result.buriedUntil = old.buriedUntil
            } else if index > 0 || !siblings.isEmpty {
                result.id = UUID().uuidString; result.due = 0; result.days = 0
                result.memory = nil; result.lapses = nil; result.buriedUntil = nil
            }
            result.front = item.1.clean; result.back = item.2.clean
            if item.0 == 1 && (kind == .reversed || kind == .optional) {
                result.questionImages = answerImages; result.answerImages = questionImages
            }
            return result
        }
    }
    func rendered(_ answer:Bool) -> String {
        guard kind == .custom else { return answer ? back : front }
        let index = variant ?? 0
        let side = layout.flatMap { $0.cards.indices.contains(index) ? $0.cards[index] : nil }
        let raw = answer ? side?.answer ?? answerTemplate : side?.question ?? questionTemplate
        guard let raw, !raw.clean.isEmpty else { return answer ? back : front }
        var fields = ["Front":front,"Back":back,"Deck":deck,"Source":source ?? "","Tags":(tags ?? []).joined(separator:" ")].merging(noteFields ?? [:]) { first,_ in first }
        if answer { fields["FrontSide"] = rendered(false) }
        return NoteLayout.expand(raw,fields:fields)
    }
}

enum Practice {
    static func spread(_ cards:[Flash],today:Int,exams:[String:Int]) -> [Flash] {
        let ordered = cards.filter { $0.phase == 2 && $0.due < StudyDay.start(today+1).timeIntervalSince1970 && $0.suspended != true }
            .map { ($0,FSRS.prediction($0,on:today)) }.sorted { $0.1 < $1.1 }.map { $0.0 }
        return ordered.enumerated().map { index,c in
            var copy = c
            let slot = today + (7*index/max(1,ordered.count))
            let exam = exams[c.deck] ?? 0
            copy.due = StudyDay.start(exam > today ? min(slot,exam-1) : slot).timeIntervalSince1970
            return copy
        }
    }
    static func contrasts(_ cards:[Flash],records:[StudyRecord]) -> [Flash] {
        func words(_ text:String) -> Set<String> {
            let skip = Set(["the","and","what","when","does","where","why","which","for","how","are","this"])
            return Set(text.lowercased().split(whereSeparator:{ !$0.isLetter && !$0.isNumber }).prefix(32).map(String.init).filter { $0.count > 2 && !skip.contains($0) })
        }
        var byID = [String:Flash](), index = [String:[String]](), tokens = [String:Set<String>]()
        for card in cards {
            byID[card.id] = card
            let terms = words(card.front)
            tokens[card.id] = terms
            for term in terms where (index[term]?.count ?? 0) < 65 { index[term,default:[]].append(card.id) }
        }
        var result = [Flash](), used = Set<String>()
        for log in records.prefix(600) where log.assisted || log.rating < 2 || !log.repair.isEmpty {
            guard let a = byID[log.cardID], !used.contains(a.id),let terms = tokens[a.id] else { continue }
            let hints = words(log.summary+" "+log.repair)
            let possible = Set(terms.union(hints).flatMap { term -> [String] in
                let list = index[term] ?? []
                return list.count > 64 ? [] : list
            })
            var best = 0.29, match:Flash?
            for id in possible.sorted() where id != a.id && !used.contains(id) {
                guard let b = byID[id], b.front != a.front, let other = tokens[id] else { continue }
                let score = Double(terms.intersection(other).count)/Double(max(1,terms.union(other).count)) + (other.subtracting(terms).isDisjoint(with:hints) ? 0 : 0.6)
                if score > best { best = score; match = b }
            }
            if let b = match {
                result.append(Flash(deck:a.deck,front:"How do these differ?\n\n1. "+a.front+"\n2. "+b.front,back:"1. "+a.back+"\n2. "+b.back))
                used.insert(a.id); used.insert(b.id)
                if result.count == 20 { break }
            }
        }
        return result
    }
}

extension Practice {
    static func shift(_ cards:[Flash],today:Int,count:Int,advance:Bool,exam:Int?) -> [Flash] {
        let eligible = cards.filter { c in
            let due = StudyDay.key(Date(timeIntervalSince1970:c.due))
            return c.phase == 2 && c.suspended != true && (advance ? due > today : due <= today)
        }
        var sorted:[(Flash,Double)] = eligible.map { ($0,FSRS.prediction($0,on:today)) }
        sorted.sort { a,b in
            if a.1 == b.1 { return a.0.due < b.0.due }
            if advance { return a.1 < b.1 }
            return a.1 > b.1
        }
        return sorted.prefix(max(0,count)).compactMap { pair in
            var c = pair.0
            let last = c.memory?.last ?? 0
            let elapsed = last > 0 ? max(0,today-StudyDay.key(Date(timeIntervalSince1970:last))) : 0
            var delay = advance ? 0 : max(1,Int((Double(max(elapsed,c.days))*0.075+0.5).rounded()))
            if !advance, let exam,exam >= today {
                guard exam > today+1 else { return nil }
                delay = min(delay,exam-today-1)
            }
            c.due = StudyDay.start(today+delay).timeIntervalSince1970
            if !advance { c.days = min(36500,max(c.days,elapsed+delay)) }
            return c
        }
    }
}

struct NoteLayout:Codable,Equatable,Identifiable {
    struct Side:Codable,Equatable,Identifiable {
        var id = UUID().uuidString
        var name = "Forward"
        var question = "{{Front}}"
        var answer = "{{Back}}"
    }
    var id = UUID().uuidString
    var name = "New note type"
    var fields = [String]()
    var cards = [Side()]
    func validate() throws {
        let keys = fields.map { $0.clean.lowercased() } + ["front","back","deck","tags","source","frontside"]
        guard !name.clean.isEmpty, !keys.contains(""), Set(keys).count == keys.count,
              (1...25).contains(cards.count), Set(cards.map(\.id)).count == cards.count,
              cards.allSatisfy({ !$0.name.clean.isEmpty && !$0.question.clean.isEmpty && !$0.answer.clean.isEmpty }) else {
            throw StudyError("Give each field a unique name and fill in both sides of every card.")
        }
    }
    static func expand(_ template:String,fields:[String:String]) -> String {
        var result = "", rest = template[...], visible = [true]
        while let start = rest.range(of:"{{"),let end = rest[start.upperBound...].range(of:"}}") {
            if visible.last == true { result += rest[..<start.lowerBound] }
            let key = String(rest[start.upperBound..<end.lowerBound]).clean
            rest = rest[end.upperBound...]
            if key.hasPrefix("#") || key.hasPrefix("^") {
                let empty = (fields[String(key.dropFirst())] ?? "").clean.isEmpty
                visible.append(visible.last == true && (empty == key.hasPrefix("^")))
            } else if key.hasPrefix("/") {
                if visible.count > 1 { visible.removeLast() }
            } else if visible.last == true { result += fields[key] ?? "" }
        }
        if visible.last == true { result += rest }
        return result
    }
}

struct DeckPlan:Codable,Equatable {
    var fresh:Int
    var reviews:Int
    var retention:Double
    var separate = false
    var ahead = 0
    static func queue(_ state:LibraryState,visible:[Flash],plans:[String:DeckPlan],newLimit:Int,reviewLimit:Int,now:Double) -> [Flash] {
        let start = StudyDay.start(StudyDay.key(Date(timeIntervalSince1970:now))).timeIntervalSince1970
        var families = Set<String>()
        if plans.values.contains(where:\.separate) {
            let seen = Set(state.records.lazy.filter { $0.date >= start }.map(\.cardID))
            for card in state.cards where seen.contains(card.id) {
                if let id = card.family { families.insert(id) }
            }
        }
        var fresh = state.newByDeck, reviews = state.reviewByDeck
        var room = max(0,reviewLimit-state.reviewedToday), newRoom = max(0,newLimit-state.newToday)
        var result = [Flash]()
        let ready = visible.filter { card in
            let learning = card.phase == 1 || card.phase == 3
            let early = learning ? Double(plans[card.deck]?.ahead ?? 0)*60 : 0
            return card.due <= now+early && card.suspended != true && (card.buriedUntil ?? 0) <= now
        }
        let groups = [ready.filter { $0.phase == 1 || $0.phase == 3 }.sorted { $0.due < $1.due },
                      ready.filter { $0.phase == 2 }.sorted { $0.due < $1.due },
                      ready.filter { $0.phase == 0 }.sorted { ($0.priority ?? 3) < ($1.priority ?? 3) }]
        for group in groups {
            for c in group {
                let plan = plans[c.deck]
                if c.phase == 0 || c.phase == 2 {
                    guard room > 0 else { continue }
                    if plan?.separate == true,let family = c.family,families.contains(family) { continue }
                    if c.phase == 0 {
                        guard newRoom > 0,fresh[c.deck,default:0] < (plan?.fresh ?? Int.max) else { continue }
                        fresh[c.deck,default:0] += 1; newRoom -= 1
                    } else {
                        guard reviews[c.deck,default:0] < (plan?.reviews ?? Int.max) else { continue }
                        reviews[c.deck,default:0] += 1
                    }
                    room -= 1
                }
                if let family = c.family { families.insert(family) }
                result.append(c)
            }
        }
        return result
    }
}
