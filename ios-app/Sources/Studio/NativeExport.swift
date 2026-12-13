import Foundation
import zlib
import SQLite3
import CryptoKit

enum NativeExport {
    static func tsv(_ cards:[Flash]) -> Data {
        let rows = cards.map { c in
            [c.rendered(false),c.rendered(true),c.deck,(c.tags ?? []).joined(separator:" ")].map {
                $0.replacingOccurrences(of:"[\t\r\n]+",with:" ",options:.regularExpression)
            }.joined(separator:"\t")
        }
        return Data(rows.joined(separator:"\n").utf8)
    }
    static func zip(_ entries:[(String,Data)]) throws -> Data {
        guard entries.count < 65535 else { throw StudyError("Too many attachments. Export one deck at a time.") }
        var out = Data(),directory = Data()
        func le(_ n:Int,_ size:Int = 4) -> Data {
            Data((0..<size).map { UInt8(truncatingIfNeeded:n >> ($0*8)) })
        }
        for (name,bytes) in entries {
            guard bytes.count+out.count < 512*1024*1024 else { throw StudyError("Export one deck at a time.") }
            let crc = bytes.withUnsafeBytes { Int(crc32(0,$0.bindMemory(to:Bytef.self).baseAddress,uInt(bytes.count))) }
            let offset = out.count
            var common = le(20,2)
            common.append(Data(repeating:0,count:8))
            common.append(le(crc)); common.append(le(bytes.count)); common.append(le(bytes.count))
            common.append(le(name.utf8.count,2)); common.append(le(0,2))
            out.append(le(0x04034b50)); out.append(common); out.append(Data(name.utf8)); out.append(bytes)
            directory.append(le(0x02014b50)); directory.append(le(20,2)); directory.append(common)
            directory.append(Data(repeating:0,count:10)); directory.append(le(offset)); directory.append(Data(name.utf8))
        }
        let start = out.count
        out.append(directory); out.append(le(0x06054b50)); out.append(le(0))
        out.append(le(entries.count,2)); out.append(le(entries.count,2))
        out.append(le(directory.count)); out.append(le(start)); out.append(le(0,2))
        return out
    }
    static func package(_ cards:[Flash],records:[StudyRecord],schedule:Bool) throws -> Data {
        guard !cards.isEmpty else { throw StudyError("Choose a deck with cards.") }
        let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:path) }
        var db:OpaquePointer?
        guard sqlite3_open(path.path,&db) == SQLITE_OK else { throw AnkiZip.invalid }
        defer { sqlite3_close(db) }
        func sql(_ query:String,_ args:[Any] = []) throws {
            var stmt:OpaquePointer?
            defer { sqlite3_finalize(stmt) }
            guard sqlite3_prepare_v2(db,query,-1,&stmt,nil) == SQLITE_OK else { throw AnkiZip.invalid }
            for (i,arg) in args.enumerated() {
                let index = Int32(i+1)
                if let value = arg as? Int { sqlite3_bind_int64(stmt,index,Int64(value)) }
                else { sqlite3_bind_text(stmt,index,String(describing:arg),-1,unsafeBitCast(-1,to:sqlite3_destructor_type.self)) }
            }
            guard sqlite3_step(stmt) == SQLITE_DONE else { throw StudyError(String(cString:sqlite3_errmsg(db))) }
        }
        try sql("BEGIN")
        try sql("CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null)")
        try sql("CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null)")
        try sql("CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null)")
        try sql("CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null)")
        try sql("CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null)")
        typealias Obj = [String:Any]
        func json(_ o:Any) throws -> String { String(decoding:try JSONSerialization.data(withJSONObject:o),as:UTF8.self) }
        let now = Int(Date().timeIntervalSince1970),today = StudyDay.key(Date())
        let modelID = 1623230000000
        let fields:[Obj] = ["Front","Back"].enumerated().map { i,key in ["name":key,"ord":i,"sticky":false,"rtl":false,"font":"Arial","size":20,"media":[]] }
        let tmpl:Obj = ["name":"Recall","ord":0,"qfmt":"{{Front}}","afmt":"{{FrontSide}}<hr id=answer>{{Back}}","bqfmt":"","bafmt":"","did":NSNull(),"bfont":"","bsize":0]
        let model:Obj = ["id":modelID,"name":"Socrates Recall","type":0,"mod":now,"usn":-1,"sortf":0,"did":1,"tmpls":[tmpl],"flds":fields,"css":".card {font-family: Arial; font-size: 20px; text-align: center;}","latexPre":"","latexPost":"","latexsvg":false,"req":[[0,"any",[0]]],"tags":[],"vers":[]]
        var deckIDs = ["Default":1],decks = Obj()
        for name in Set(cards.map(\.deck)).sorted() where name != "Default" { deckIDs[name] = 1623240000000+deckIDs.count }
        for (name,id) in deckIDs {
            let deck:Obj = ["id":id,"name":name,"mod":now,"usn":-1,"desc":"","dyn":0,"conf":1,"collapsed":false,"browserCollapsed":false,"extendNew":0,"extendRev":0,"newToday":[0,0],"revToday":[0,0],"lrnToday":[0,0],"timeToday":[0,0]]
            decks[String(id)] = deck
        }
        let preset:Obj = ["id":1,"name":"Default","mod":now,"usn":-1,"maxTaken":60,"autoplay":true,"timer":0,"replayq":true,"dyn":false,
            "new":["delays":[1,10],"ints":[1,4,0],"initialFactor":2500,"order":1,"perDay":20,"bury":false,"separate":true] as Obj,
            "rev":["perDay":200,"ease4":1.3,"ivlFct":1,"maxIvl":36500,"bury":false,"hardFactor":1.2,"fuzz":0.05] as Obj,
            "lapse":["delays":[10],"mult":0,"minInt":1,"leechFails":8,"leechAction":1] as Obj]
        let origin = today-3650
        try sql("INSERT INTO col VALUES(1,?,?,?,11,0,0,0,?,?,?,?,?)",[Int(StudyDay.start(origin).timeIntervalSince1970),now*1000,now*1000,try json(["nextPos":cards.count+1,"curDeck":1,"schedVer":2]),try json([String(modelID):model]),try json(decks),try json(["1":preset]),"{}"])
        var files = [(String,Data)](),media = [String:String](),ids = [String:Int]()
        func resource(_ bytes:Data,_ ext:String) -> String {
            let key = String(files.count),name = "socrates-"+UUID().uuidString+"."+ext
            files.append((key,bytes)); media[key] = name
            return name
        }
        func side(_ c:Flash,_ answer:Bool) -> String {
            var value = c.rendered(answer).replacingOccurrences(of:"&",with:"&amp;").replacingOccurrences(of:"<",with:"&lt;").replacingOccurrences(of:">",with:"&gt;").replacingOccurrences(of:"\n",with:"<br>")
            let pictures = c.kind == .io ? (answer ? c.questionImages : nil) : (answer ? c.answerImages : c.questionImages)
            for data in pictures ?? [] {
                let ext = data.first == 255 ? "jpg" : data.first == 71 ? "gif" : "png"
                let name = resource(data,ext)
                value += "<br><img src=\""+name+"\">"
            }
            for clip in (answer ? c.backAudio : c.frontAudio) ?? [] {
                let suffix = (clip.name as NSString).pathExtension.lowercased()
                let ext = ["mp3","m4a","aac","aiff","wav","caf","ogg"].contains(suffix) ? suffix : "mp3"
                value += "[sound:"+resource(clip.bytes,ext)+"]"
            }
            return value
        }
        for (i,c) in cards.enumerated() {
            let id = now*1000+i
            ids[c.id] = id
            let front = side(c,false), back = side(c,true)
            let hash = Insecure.SHA1.hash(data:Data(RichNote.plain(front).utf8)).prefix(4).reduce(0) { $0*256+Int($1) }
            let guid = SHA256.hash(data:Data(c.id.utf8)).prefix(10).map { String(format:"%02x",$0) }.joined()
            let tags = " "+(c.tags ?? []).joined(separator:" ")+" "
            try sql("INSERT INTO notes VALUES(?,?,?,?,?,?,?,?,?,0,'')",[id,guid,modelID,now,-1,tags,front+"\u{1f}"+back,RichNote.plain(front),hash])
            let phase = schedule ? c.phase : 0
            let queue = schedule && c.suspended == true ? -1 : phase == 3 ? 1 : phase
            let due = phase == 0 ? i+1 : phase == 2 ? StudyDay.key(Date(timeIntervalSince1970:c.due))-origin : Int(c.due)
            var info = Obj()
            if schedule,let m = c.memory { info = ["s":m.stability,"d":m.difficulty,"lrt":m.last] }
            let values:[Any] = [id,id,deckIDs[c.deck] ?? 1,now,phase,queue,due,schedule ? c.days : 0,schedule ? c.memory?.reps ?? 0 : 0,schedule ? c.lapses ?? 0 : 0,try json(info)]
            try sql("INSERT INTO cards VALUES(?,?,?,0,?,-1,?,?,?,?,2500,?,?,0,0,0,0,?)",values)
        }
        if schedule {
            var used = Set<Int>()
            for r in records {
                guard let cid = ids[r.cardID] else { continue }
                var rid = Int((r.date*1000).rounded())
                while !used.insert(rid).inserted { rid += 1 }
                try sql("INSERT INTO revlog VALUES(?,?,-1,?,0,0,0,0,?)",[rid,cid,r.rating+1,r.phase == 2 ? 1 : r.phase == 3 ? 2 : 0])
            }
        }
        try sql("COMMIT")
        files.append(("collection.anki2",try Data(contentsOf:path)))
        files.append(("media",Data(try json(media).utf8)))
        return try zip(files)
    }
}
