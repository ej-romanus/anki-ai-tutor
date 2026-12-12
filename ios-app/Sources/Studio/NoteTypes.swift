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
