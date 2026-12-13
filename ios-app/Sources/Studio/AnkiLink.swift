import Foundation
import CryptoKit

struct AnkiLink {
    let endpoint:URL
    let key:String
    typealias Object = [String:Any]
    init(address:String,key:String) throws {
        guard let url = URL(string:address.clean),let host = url.host,url.user == nil,url.password == nil,url.query == nil,url.fragment == nil,
              url.scheme == "https" || (url.scheme == "http" && ["localhost","127.0.0.1","[::1]"].contains(host)) else {
            throw StudyError("Use a local AnkiConnect address or a trusted HTTPS endpoint.")
        }
        self.endpoint = url; self.key = key
    }
    func call(_ action:String,_ params:Object = [:]) async throws -> Any {
        var body:Object = ["action":action,"version":6,"params":params]
        var request = URLRequest(url:endpoint,timeoutInterval:30)
        if !key.isEmpty {
            if endpoint.path.hasSuffix("/api/ankiconnect") { request.setValue(key,forHTTPHeaderField:"X-OSR-Token") }
            else { body["key"] = key }
        }
        request.httpMethod = "POST"
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject:body)
        let session = URLSession(configuration:.ephemeral,delegate:LocalRequests(),delegateQueue:nil)
        defer { session.finishTasksAndInvalidate() }
        let (data,response) = try await session.data(for:request)
        guard let http = response as? HTTPURLResponse,http.statusCode == 200,
              let obj = try JSONSerialization.jsonObject(with:data) as? Object else { throw StudyError("Check the AnkiConnect address and key.") }
        if let message = obj["error"] as? String { throw StudyError(message) }
        guard let value = obj["result"] else { throw StudyError("Missing AnkiConnect response.") }
        return value
    }
    final class LocalRequests:NSObject,URLSessionTaskDelegate {
        func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping (URLRequest?)->Void) { completionHandler(nil) }
    }
    struct Remote {
        let cid:Int,nid:Int,deck:String,fields:[String:String],tags:[String],label:String
        let question:String,answer:String
        let ordinal:Int,ivl:Int,reps:Int,lapses:Int,queue:Int
        let history:[[String:Any]]
        var latest:Int { history.compactMap { $0["id"] as? Int }.max() ?? 0 }
        var fingerprint:String { AnkiLink.hash([fields,tags.sorted(),deck,queue,ivl,reps,lapses,latest]) }
        var simple:Bool { Set(fields.keys) == Set(["Front","Back"]) && !fields.values.contains { $0.contains("<img") || $0.contains("[sound:") } && ordinal == 0 && label == "Basic" }
        init?(_ object:Object,history:[Object],tags:[String]) {
            guard let id = object["cardId"] as? Int,let note = object["note"] as? Int,let name = object["deckName"] as? String,
                let values = object["fields"] as? [String:Object],let model = object["modelName"] as? String else { return nil }
            cid = id; nid = note; deck = name; label = model
            fields = values.compactMapValues { $0["value"] as? String }
            self.tags = tags; self.history = history
            ordinal = object["ord"] as? Int ?? 0
            queue = object["queue"] as? Int ?? 0
            ivl = object["interval"] as? Int ?? 0
            reps = object["reps"] as? Int ?? 0
            lapses = object["lapses"] as? Int ?? 0
            question = RichNote.plain(object["question"] as? String ?? fields["Front"] ?? "")
            let html = object["answer"] as? String ?? fields["Back"] ?? ""
            answer = RichNote.plain(html.components(separatedBy:"<hr id=answer>").last ?? html)
        }
        func local(_ server:String,previous:Flash?) -> Flash? {
            let q = simple ? RichNote.plain(fields["Front"] ?? "") : question
            let a = simple ? RichNote.plain(fields["Back"] ?? "") : answer
            guard !q.isEmpty,!a.isEmpty else { return nil }
            var c = previous ?? Flash(deck:deck,front:q,back:a)
            c.deck = deck; c.front = q; c.back = a; c.tags = tags; c.suspended = queue == -1
            c.lapses = max(0,lapses)
            if previous == nil || previous?.anki?.reviewed != latest {
                c.days = min(36500,max(0,ivl))
                c.memory = nil; c.due = 0
                if latest > 0 && ivl != 0 {
                    let last = Double(latest)/1000
                    let phase = ivl > 0 ? 2 : 1
                    c.due = ivl > 0 ? StudyDay.start(StudyDay.key(Date(timeIntervalSince1970:last))+c.days).timeIntervalSince1970 : last-Double(ivl)
                    c.memory = Memory(stability:Double(max(1,c.days)),difficulty:5,last:last,reps:reps,phase:phase,step:0)
                }
            }
            c.anki = AnkiIdentity(server:server,card:cid,note:nid,base:AnkiLink.signature(c),remote:fingerprint,reviewed:latest)
            return c
        }
    }
    static func hash(_ fields:[Any]) -> String {
        SHA256.hash(data:(try? JSONSerialization.data(withJSONObject:fields,options:.sortedKeys)) ?? Data()).map { String(format:"%02x",$0) }.joined()
    }
    static func signature(_ c:Flash) -> String {
        hash([c.front,c.back,c.deck,(c.tags ?? []).sorted(),c.suspended == true,c.due,c.days,c.memory?.reps ?? 0,c.lapses ?? 0])
    }
    func fetch(_ ids:[Int]) async throws -> [Remote] {
        var result = [Remote]()
        for i in stride(from:0,to:ids.count,by:200) {
            let batch = Array(ids[i..<min(ids.count,i+200)])
            guard let cards = try await call("cardsInfo",["cards":batch]) as? [Object],
                  let notes = try await call("notesInfo",["notes":Array(Set(cards.compactMap { $0["note"] as? Int }))]) as? [Object],
                  let history = try await call("getReviewsOfCards",["cards":batch]) as? [String:[Object]] else { throw StudyError("Install an AnkiConnect version with review history support.") }
            var tags = [Int:[String]]()
            for n in notes { if let id = n["noteId"] as? Int { tags[id] = n["tags"] as? [String] ?? [] } }
            for raw in cards {
                guard let id = raw["cardId"] as? Int,let note = raw["note"] as? Int,let values = tags[note],
                      let remote = Remote(raw,history:history[String(id)] ?? [],tags:values) else { continue }
                result.append(remote)
            }
        }
        return result
    }
    struct Plan {
        var additions = [Flash](), updates = [Flash](), originals = [Flash](), outgoing = [(Flash,Remote)]()
        var problems = [String]()
        var events = [StudyRecord]()
    }
    func preview(query:String,state:LibraryState) async throws -> Plan {
        guard let ids = try await call("findCards",["query":query]) as? [Int] else { throw StudyError("Anki did not return a list of cards.") }
        var records = Set(state.records.map(\.id))
        let times = Set(state.records.map { "\($0.cardID):\(Int(($0.date*1000).rounded()))" })
        var linked = [Int:Flash]()
        for c in state.cards where c.anki?.server == endpoint.absoluteString {
            if let id = c.anki?.card { linked[id] = c }
        }
        let known = Set(state.cards.map { [$0.deck,$0.front,$0.back] })
        var plan = Plan()
        for remote in try await fetch(ids) {
            let old = linked[remote.cid]
            guard let value = remote.local(endpoint.absoluteString,previous:old) else { plan.problems.append("Missing text · \(remote.cid)"); continue }
            if let old,let link = old.anki {
                let changed = link.base != Self.signature(old)
                let external = link.remote != remote.fingerprint
                if changed && external { plan.problems.append("Changed in both libraries · "+old.front); continue }
                if changed { plan.outgoing.append((old,remote)) }
                if external { plan.originals.append(old); plan.updates.append(value) }
            } else if known.contains([value.deck,value.front,value.back]) {
                plan.problems.append("Unlinked duplicate · "+value.front); continue
            } else { plan.additions.append(value) }
            for r in remote.history {
                guard let time = r["id"] as? Int,let ease = r["ease"] as? Int,(1...4).contains(ease),let type = r["type"] as? Int,(0...3).contains(type) else { continue }
                let id = "classic-review-\(time)"
                if times.contains("\(value.id):\(time)") || !records.insert(id).inserted { continue }
                plan.events.append(StudyRecord(phase:type == 0 ? 0 : type == 2 ? 3 : 2,id:id,cardID:value.id,date:Double(time)/1000,rating:ease-1,assisted:false,summary:"",repair:"",first:nil))
            }
        }
        return plan
    }
    func send(_ c:Flash,remote:Remote?,records:[StudyRecord]) async throws -> Flash {
        let id:Int
        let encoded = [c.front,c.back].map { $0.replacingOccurrences(of:"&",with:"&amp;").replacingOccurrences(of:"<",with:"&lt;").replacingOccurrences(of:">",with:"&gt;").replacingOccurrences(of:"\n",with:"<br>") }
        let fields = ["Front":encoded[0],"Back":encoded[1]]
        if let remote {
            guard let fresh = try await fetch([remote.cid]).first,fresh.nid == c.anki?.note,fresh.fingerprint == remote.fingerprint else { throw StudyError("Anki changed. Preview again.") }
            id = fresh.cid
            if c.front != fresh.local(endpoint.absoluteString,previous:nil)?.front || c.back != fresh.local(endpoint.absoluteString,previous:nil)?.back {
                guard fresh.simple else { throw StudyError("Custom fields need manual reconciliation for "+c.front) }
                let edit:Object = ["id":fresh.nid,"fields":fields]
                _ = try await call("updateNoteFields",["note":edit])
            }
            if (c.tags ?? []).sorted() != fresh.tags.sorted() {
                _ = try await call("updateNoteTags",["note":fresh.nid,"tags":c.tags ?? []])
            }
            if c.deck != fresh.deck { _ = try await call("changeDeck",["cards":[id],"deck":c.deck]) }
            if (c.suspended == true) != (fresh.queue == -1) { _ = try await call(c.suspended == true ? "suspend" : "unsuspend",["cards":[id]]) }
        } else {
            guard c.canSendBasic else { throw StudyError("Only unlinked Basic text cards can be added.") }
            _ = try await call("createDeck",["deck":c.deck])
            let note:Object = ["deckName":c.deck,"modelName":"Basic","fields":fields,"tags":c.tags ?? [],"options":["allowDuplicate":false]]
            guard let nid = try await call("addNote",["note":note]) as? Int,
                  let ids = try await call("findCards",["query":"nid:\(nid)"]) as? [Int],ids.count == 1 else { throw StudyError("Anki could not confirm the new note. Preview before retrying.") }
            id = ids[0]
        }
        let latest = remote?.latest ?? 0
        var rows = [[Int]]()
        for r in records where r.cardID == c.id && !r.id.hasPrefix("classic-review-") {
            let time = Int((r.date*1000).rounded())
            guard time > latest else { continue }
            rows.append([time,id,-1,r.rating+1,c.days,0,0,0,r.phase == 2 ? 1 : r.phase == 3 ? 2 : 0])
        }
        if !rows.isEmpty { _ = try await call("insertReviews",["reviews":rows.sorted { $0[0] < $1[0] }]) }
        if c.phase == 2 && c.suspended != true && (!rows.isEmpty || remote == nil) {
            let days = max(0,StudyDay.key(Date(timeIntervalSince1970:c.due))-StudyDay.key(Date()))
            _ = try await call("setDueDate",["cards":[id],"days":String(days)])
            _ = try await call("setSpecificValueOfCard",["card":id,"keys":["ivl","reps","lapses"],"newValues":[c.days,c.memory?.reps ?? 0,c.lapses ?? 0],"warning_check":true])
        }
        guard let saved = try await fetch([id]).first else { throw StudyError("Anki did not confirm the update.") }
        var updated = c
        updated.anki = AnkiIdentity(server:endpoint.absoluteString,card:id,note:saved.nid,base:Self.signature(c),remote:saved.fingerprint,reviewed:saved.latest)
        return updated
    }
}
extension Flash {
    var canSendBasic:Bool { anki == nil && kind == .basic && rich == nil && questionImages == nil && answerImages == nil && frontAudio == nil && backAudio == nil && fullOnly != true && suspended != true }
}

