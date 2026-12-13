import Foundation
import SQLite3
import zlib

// Read only named members, never extract an archive path onto the filesystem.
struct AnkiZip {
    let bytes:Data
    private var offsets = [String:Int]()
    static let invalid = StudyError("Damaged, encrypted or unsupported Anki archive.")
    init(_ bytes:Data) throws {
        self.bytes = bytes
        guard bytes.count >= 22, bytes.count <= 512*1024*1024 else { throw Self.invalid }
        for i in stride(from:bytes.count-22,through:max(0,bytes.count-65557),by:-1) {
            if try number(i,4) != 0x06054b50 { continue }
            var at = try number(i+16,4)
            for _ in 0..<(try number(i+10,2)) {
                guard try number(at,4) == 0x02014b50 else { throw Self.invalid }
                let n = try number(at+28,2)
                guard at+46+n <= bytes.count else { throw Self.invalid }
                let name = String(decoding:bytes[at+46..<at+46+n],as:UTF8.self)
                offsets[name] = at
                at += try 46+n+number(at+30,2)+number(at+32,2)
            }
            return
        }
        throw Self.invalid
    }
    private func number(_ i:Int,_ n:Int) throws -> Int {
        guard i >= 0,i+n <= bytes.count else { throw Self.invalid }
        return (0..<n).reduce(0) { $0 | (Int(bytes[i+$1]) << (8*$1)) }
    }
    func contains(_ name:String) -> Bool { offsets[name] != nil }
    func read(_ name:String,limit:Int = 96*1024*1024) throws -> Data {
        guard let at = offsets[name], try number(at+8,2)&1 == 0 else { throw Self.invalid }
        let local = try number(at+42,4)
        guard try number(local,4) == 0x04034b50 else { throw Self.invalid }
        let start = try local+30+number(local+26,2)+number(local+28,2)
        let size = try number(at+24,4), length = try number(at+20,4)
        guard size <= limit, length <= limit+65536,start+length <= bytes.count else { throw Self.invalid }
        let source = bytes.subdata(in:start..<start+length)
        var output:Data
        switch try number(at+10,2) {
        case 0:
            guard size == length else { throw Self.invalid }
            output = source
        case 8:
            output = Data(count:size+1)
            var stream = z_stream()
            guard inflateInit2_(&stream,-MAX_WBITS,ZLIB_VERSION,Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw Self.invalid }
            defer { inflateEnd(&stream) }
            let status = output.withUnsafeMutableBytes { dst in
                source.withUnsafeBytes { src in
                    stream.next_in = UnsafeMutablePointer(mutating:src.bindMemory(to:UInt8.self).baseAddress)
                    stream.avail_in = UInt32(length)
                    stream.next_out = dst.bindMemory(to:UInt8.self).baseAddress
                    stream.avail_out = UInt32(size+1)
                    return inflate(&stream,Z_FINISH)
                }
            }
            guard status == Z_STREAM_END,stream.total_out == size else { throw Self.invalid }
            output.removeLast()
        default: throw Self.invalid
        }
        let crc = output.withUnsafeBytes { crc32(0,$0.bindMemory(to:UInt8.self).baseAddress,UInt32(size)) }
        guard try number(at+16,4) == Int(crc) else { throw Self.invalid }
        return output
    }
}

enum AnkiPackage {
    private static func expand(_ compressed:Data,modern:Bool,limit:Int) throws -> Data {
        if !modern { return compressed }
        return try compressed.withUnsafeBytes { source in
            let bound = ZSTD_decompressBound(source.baseAddress,source.count)
            guard bound > 0,bound <= UInt64(limit) else { throw StudyError("Invalid or oversized compressed package member.") }
            var result = Data(count:Int(bound))
            let size = result.withUnsafeMutableBytes { dest in
                ZSTD_decompress(dest.baseAddress,dest.count,source.baseAddress,source.count)
            }
            guard ZSTD_isError(size) == 0, size >= 0, size <= result.count else { throw AnkiZip.invalid }
            result.count = size
            return result
        }
    }
    // MediaEntries protobuf in v18 archives. Unknown fields are skipped.
    private static func fields(_ data:Data,number:Int = 1) throws -> [Data] {
        var index = 0, values = [Data]()
        func varint() throws -> Int {
            var value:UInt64 = 0
            for shift in stride(from:0,through:63,by:7) {
                guard index < data.count else { throw AnkiZip.invalid }
                let byte = data[index]; index += 1
                value |= UInt64(byte & 127) << shift
                if byte < 128 { return Int(clamping:value) }
            }
            throw AnkiZip.invalid
        }
        while index < data.count {
            let key = try varint()
            switch key & 7 {
            case 0: _ = try varint()
            case 1: index += 8
            case 5: index += 4
            case 2:
                let size = try varint()
                guard size <= data.count-index else { throw AnkiZip.invalid }
                if key >> 3 == number { values.append(data.subdata(in:index..<index+size)) }
                index += size
            default: throw AnkiZip.invalid
            }
            guard index <= data.count,values.count < 200000 else { throw AnkiZip.invalid }
        }
        return values
    }
    private static func mediaNames(_ data:Data,modern:Bool) throws -> [String:String] {
        if !modern { return try JSONSerialization.jsonObject(with:data) as? [String:String] ?? [:] }
        var names = [String:String]()
        for (i,entry) in try fields(data).enumerated() {
            if let name = try fields(entry).first { names[String(i)] = String(decoding:name,as:UTF8.self) }
        }
        return names
    }
    static func load(_ data:Data) throws -> ImportBatch {
        let archive = try AnkiZip(data)
        let modern = archive.contains("collection.anki21b")
        let name = modern ? "collection.anki21b" : archive.contains("collection.anki21") ? "collection.anki21" : "collection.anki2"
        let sqlite = try expand(archive.read(name),modern:modern,limit:128*1024*1024)
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:temp,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:temp) }
        let file = temp.appendingPathComponent("collection.sqlite")
        try sqlite.write(to:file)
        var db:OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(file.absoluteString+"?immutable=1",&db,SQLITE_OPEN_READONLY | SQLITE_OPEN_URI,nil) == SQLITE_OK else { throw AnkiZip.invalid }
        // Anki stores case-insensitive indexes on WITHOUT ROWID tables.
        // We scan by identifier and never perform a string equality lookup.
        sqlite3_create_collation(db,"unicase",SQLITE_UTF8,nil) { _,nl,l,nr,r in
            let a = String(decoding:UnsafeRawBufferPointer(start:l,count:Int(nl)),as:UTF8.self)
            let b = String(decoding:UnsafeRawBufferPointer(start:r,count:Int(nr)),as:UTF8.self)
            return Int32(a.caseInsensitiveCompare(b).rawValue)
        }
        sqlite3_limit(db,SQLITE_LIMIT_LENGTH,8*1024*1024)
        sqlite3_exec(db,"PRAGMA trusted_schema=OFF",nil,nil,nil)
        func rows(_ query:String) throws -> [[String]] {
            var stmt:OpaquePointer?
            defer { sqlite3_finalize(stmt) }
            guard sqlite3_prepare_v2(db,query,-1,&stmt,nil) == SQLITE_OK else { throw StudyError("Anki table error · "+String(cString:sqlite3_errmsg(db))) }
            var result = [[String]]()
            while true {
                switch sqlite3_step(stmt) {
                case SQLITE_ROW:
                    guard result.count < 150000 else { throw StudyError("Split this collection into smaller decks before importing.") }
                    result.append((0..<sqlite3_column_count(stmt)).map { i in
                        sqlite3_column_text(stmt,i).map { String(cString:$0) } ?? ""
                    })
                case SQLITE_DONE: return result
                default: throw AnkiZip.invalid
                }
            }
        }
        typealias Object = [String:Any]
        func object(_ json:String) throws -> [String:Object] {
            guard let o = try JSONSerialization.jsonObject(with:Data(json.utf8)) as? [String:Object] else { throw AnkiZip.invalid }
            return o
        }
        guard let col = try rows("SELECT crt,models,decks FROM col LIMIT 1").first else { throw AnkiZip.invalid }
        let origin = StudyDay.key(Date(timeIntervalSince1970:Double(col[0]) ?? 0))
        var models = [String:Object]()
        let decks:[Object]
        if modern {
            var names = [String:[String]]()
            for row in try rows("SELECT ntid,name FROM fields ORDER BY ntid,ord") { names[row[0],default:[]].append(row[1]) }
            var templates = [String:[[String:String]]]()
            if try !rows("SELECT name FROM sqlite_master WHERE name='templates'").isEmpty {
                for row in try rows("SELECT ntid,name,hex(config) FROM templates ORDER BY ntid,ord") {
                    let chars = Array(row[2].utf8)
                    let bytes = Data(stride(from:0,to:chars.count-1,by:2).compactMap { UInt8(String(decoding:chars[$0...$0+1],as:UTF8.self),radix:16) })
                    func value(_ field:Int) -> String {
                        guard let data = try? fields(bytes,number:field).first else { return "" }
                        return String(decoding:data,as:UTF8.self)
                    }
                    templates[row[0],default:[]].append(["name":row[1],"q":value(1),"a":value(2)])
                }
            }
            for row in try rows("SELECT id,name,hex(config) FROM notetypes") {
                let hex = Array(row[2].utf8)
                let buffer = Data(stride(from:0,to:hex.count-1,by:2).compactMap { UInt8(String(decoding:hex[$0...$0+1],as:UTF8.self),radix:16) })
                let css = (try? fields(buffer,number:3).first).map { String(decoding:$0,as:UTF8.self) } ?? ""
                models[row[0]] = ["fields":names[row[0]] ?? [],"name":row[1],"tmpls":templates[row[0]] ?? [],"css":css]
            }
            decks = try rows("SELECT id,name FROM decks").map { ["id":$0[0],"name":$0[1].replacingOccurrences(of:"\u{1f}",with:"::")] }
        } else {
            for (id,value) in try object(col[1]) {
                let layouts = (value["tmpls"] as? [Object] ?? []).map { ["q":$0["qfmt"] as? String ?? "","a":$0["afmt"] as? String ?? ""] }
                models[id] = ["tmpls":layouts,"css":value["css"] as? String ?? "","name":value["name"] as? String ?? "", "fields":(value["flds"] as? [Object] ?? []).compactMap { $0["name"] as? String }]
            }
            decks = Array(try object(col[2]).values)
        }
        let notes:[Object] = try rows("SELECT id,mid,flds,tags FROM notes").map {
            ["id":$0[0],"mid":$0[1],"f":$0[2].components(separatedBy:"\u{1f}"),"tags":$0[3].split(separator:" ").map(String.init)]
        }
        let columns = ["id","nid","did","ord","type","queue","due","ivl","reps","lapses","left"]
        let cards:[Object] = try rows("SELECT "+columns.joined(separator:",")+",data FROM cards ORDER BY due").map { row in
            var c = Object()
            for (field,value) in zip(columns,row) { c[field] = Int(value) ?? 0 }
            if let info = try? JSONSerialization.jsonObject(with:Data(row[11].utf8)) as? Object {
                c["s"] = info["s"]
                c["d"] = info["d"]
                c["lastReview"] = info["lrt"]
            }
            if ["2","3"].contains(row[5]), let day = Int(row[6]),(0...2900000).contains(day) { c["due"] = day+origin }
            if row[4] == "1" { c["left"] = (Int(row[10]) ?? 0)%1000 == 1 ? 1 : 0 }
            return c
        }
        let mediaFolder = temp.appendingPathComponent("images")
        try FileManager.default.createDirectory(at:mediaFolder,withIntermediateDirectories:true)
        if archive.contains("media") {
            let map = try mediaNames(expand(archive.read("media",limit:8_000_000),modern:modern,limit:16_000_000),modern:modern)
            var remaining = 64*1024*1024
            for (key,name) in map where remaining > 0 && Int(key) != nil {
                guard !name.isEmpty,!name.hasPrefix("."),!name.contains("/"),!name.contains("\\"),name.utf8.count <= 255,
                      ["jpeg","jpg","png","gif","webp","heic","mp3","m4a","aac","aiff","wav","caf","ogg"].contains((name as NSString).pathExtension.lowercased()),
                      let bytes = try? expand(archive.read(key,limit:min(remaining,8_000_000)),modern:modern,limit:min(remaining,8_000_000)) else { continue }
                try bytes.write(to:mediaFolder.appendingPathComponent(name),options:.atomic)
                remaining -= bytes.count
            }
        }
        var history = [Object]()
        if try !rows("SELECT name FROM sqlite_master WHERE type='table' AND name='revlog'").isEmpty {
            history = try rows("SELECT id,cid,ease,time,type FROM revlog WHERE ease BETWEEN 1 AND 4 AND type BETWEEN 0 AND 3 ORDER BY id").map {
                ["id":$0[0],"cid":$0[1],"ease":Int($0[2]) ?? 0,"time":Int($0[3]) ?? 0,"type":Int($0[4]) ?? 0]
            }
        }
        let collection:Object = ["revlog":history,"cards":cards,"models":models,"notes":notes,"decks":decks]
        let json = try JSONSerialization.data(withJSONObject:["col":collection])
        return try ImportBatch.parse(json,media:mediaFolder)
    }
}
