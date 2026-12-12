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
    var kind:NoteKind { noteKind ?? .basic }
    static func clozes(_ text:String) throws -> [(Int,String,String)] {
        let pattern = try NSRegularExpression(pattern:#"\{\{c([1-9][0-9]{0,2})::([^{}]+?)(?:::(.*?))?\}\}"#)
        let raw = text as NSString
        let matches = pattern.matches(in:text,range:NSRange(location:0,length:raw.length))
        let ids = Set(matches.compactMap { Int(raw.substring(with:$0.range(at:1))) })
        guard !ids.isEmpty, ids.count <= 50, matches.count == text.components(separatedBy:"{{c").count-1 else {
            throw StudyError("Mark up to 50 deletions, for example {{c1::Paris}} or {{c2::France::country}}.")
        }
        func render(_ id:Int) -> String {
            let result = NSMutableString(string:text)
            for m in matches.reversed() {
                let hidden = Int(raw.substring(with:m.range(at:1))) == id
                let hint = m.range(at:3).location == NSNotFound ? "…" : raw.substring(with:m.range(at:3))
                result.replaceCharacters(in:m.range,with:hidden ? "["+hint+"]" : raw.substring(with:m.range(at:2)))
            }
            return result as String
        }
        let answer = render(0)
        return ids.sorted().map { ($0,render($0),answer) }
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
            guard questionImages?.first != nil, mask?.valid == true else { throw StudyError("Choose a diagram and drag over the area to hide.") }
            variations = [(0,front.clean.isEmpty ? "Identify the hidden part" : front,back)]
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
            if let old = siblings.first(where:{ $0.variant == item.0 }) {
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
        guard kind == .custom, let template = answer ? answerTemplate : questionTemplate, !template.clean.isEmpty else { return answer ? back : front }
        let fields = ["Front":front,"Back":back,"Deck":deck,"Source":source ?? ""].merging(noteFields ?? [:]) { first,_ in first }
        return fields.keys.sorted().reduce(template) { $0.replacingOccurrences(of:"{{"+$1+"}}",with:fields[$1] ?? "") }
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
