import SwiftUI
import AVFoundation
import UniformTypeIdentifiers

struct RichText:View {
    let markup:String
    let css:String
    let font:Font
    private func color(_ value:String?) -> Color? {
        guard let value,value.count == 7,value.first == "#",let rgb = Int(value.dropFirst(),radix:16) else { return nil }
        return Color(rgb:rgb)
    }
    var body:some View {
        let align = RichNote.property("text-align",in:css)
        let bg = color(RichNote.property("background-color",in:css))
        content.font(font).textSelection(.enabled)
            .multilineTextAlignment(align == "left" ? .leading : align == "right" ? .trailing : .center)
            .padding(bg == nil ? 0 : 12).background(bg ?? .clear,in:RoundedRectangle(cornerRadius:12))
    }
    private var content:Text {
        var result = Text("")
        var tags = [(name:String,style:String)]()
        var input = RichNote.cleanHTML(markup).clean[...]
        while !input.isEmpty {
            if input.first == "<",let end = input.firstIndex(of:">") {
                let tag = String(input[input.index(after:input.startIndex)..<end]).clean.lowercased()
                input = input[input.index(after:end)...]
                let name = String(tag.prefix { !$0.isWhitespace })
                if name.hasPrefix("/") {
                    if let i = tags.lastIndex(where:{ $0.name == String(name.dropFirst()) }) { tags.removeSubrange(i...) }
                } else if ["b","strong","i","em","u","s","del","pre","code","span","small","sup","sub","h1","h2","h3","div","p","mark"].contains(name),tags.count < 40 {
                    let style = tag.components(separatedBy:"style=").dropFirst().first?.trimmingCharacters(in:CharacterSet(charactersIn:"'\"")) ?? ""
                    tags.append((name,style))
                }
            } else {
                let end = input.dropFirst().firstIndex(of:"<") ?? input.endIndex
                var run = Text(verbatim:RichNote.decoded(String(input[..<end])))
                input = input[end...]
                let names = Set(tags.map(\.name))
                let style = css+";"+tags.map(\.style).joined(separator:";")
                if !names.isDisjoint(with:["b","strong","h1","h2","h3"]) || RichNote.property("font-weight",in:style) == "bold" { run = run.bold() }
                if names.contains("em") || names.contains("i") || RichNote.property("font-style",in:style) == "italic" { run = run.italic() }
                if names.contains("u") { run = run.underline() }
                if names.contains("s") || names.contains("del") { run = run.strikethrough() }
                if names.contains("code") || names.contains("pre") { run = run.font(.system(.body,design:.monospaced)) }
                if names.contains("sup") || names.contains("sub") { run = run.font(.caption).baselineOffset(names.contains("sup") ? 6 : -4) }
                if let value = RichNote.property("font-size",in:style),value.hasSuffix("px"),let size = Double(value.dropLast(2)),(10...70).contains(size) { run = run.font(.system(size:size)) }
                if let tint = color(RichNote.property("color",in:style)) { run = run.foregroundColor(tint) }
                result = result + run
            }
        }
        return result
    }
}

struct Recordings:View {
    let clips:[Recording]
    @State private var player:AVAudioPlayer?
    @State private var failure = false
    var body:some View {
        ForEach(clips.indices,id:\.self) { index in
            Button {
                player?.stop()
                do {
                    player = try AVAudioPlayer(data:clips[index].bytes)
                    failure = player?.play() != true
                } catch { failure = true }
            } label:{ Label(clips[index].name,systemImage:"speaker.wave.2") }
        }
        if player != nil { Button("Stop audio") { player?.stop(); player = nil } }
        if failure { Text("Unable to play this recording.").font(.caption) }
        Color.clear.frame(height:0).onDisappear { player?.stop() }
    }
}
struct Attachments:View {
    @Binding var card:Flash
    @State private var side = false
    @State private var audio = false
    @State private var importing = false
    @State private var error = ""
    var body:some View {
        VStack(alignment:.leading) {
            Menu("Attach media") {
                ForEach([false,true],id:\.self) { back in
                    Button(back ? "Answer audio" : "Question audio") { side = back; audio = true; importing = true }
                    if card.kind != .io { Button(back ? "Answer image" : "Question image") { side = back; audio = false; importing = true } }
                }
            }
            if let clips = card.frontAudio,!clips.isEmpty {
                Recordings(clips:clips)
                Button("Remove question audio",role:.destructive) { card.frontAudio = nil }
            }
            if let clips = card.backAudio,!clips.isEmpty {
                Recordings(clips:clips)
                Button("Remove answer audio",role:.destructive) { card.backAudio = nil }
            }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
        }.fileImporter(isPresented:$importing,allowedContentTypes:audio ? [.audio] : [.image]) { result in
            do {
                let url = try result.get()
                if audio {
                    let access = url.startAccessingSecurityScopedResource()
                    defer { if access { url.stopAccessingSecurityScopedResource() } }
                    guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max) <= 8_000_000 else { throw StudyError("Choose audio under 8 MB.") }
                    let clip = Recording(name:url.lastPathComponent,bytes:try Data(contentsOf:url))
                    _ = try AVAudioPlayer(data:clip.bytes)
                    if side { card.backAudio = (card.backAudio ?? [])+[clip] }
                    else { card.frontAudio = (card.frontAudio ?? [])+[clip] }
                } else {
                    let data = try loadPicture(url)
                    if side { card.answerImages = (card.answerImages ?? [])+[data] }
                    else { card.questionImages = (card.questionImages ?? [])+[data] }
                }
                error = ""
            } catch { self.error = error.localizedDescription }
        }
    }
}
struct RichEditor:View {
    @Binding var note:RichNote
    var body:some View {
        VStack(alignment:.leading,spacing:10) {
            Text(note.model).font(.headline)
            ForEach(Array(note.names.indices.prefix(note.values.count)),id:\.self) { i in
                Text(note.names[i]).font(.caption)
                TextField(note.names[i],text:$note.values[i],axis:.vertical)
            }
            DisclosureGroup("Card templates and styling") {
                TextField("Question HTML",text:$note.question,axis:.vertical)
                TextField("Answer HTML",text:$note.answer,axis:.vertical)
                TextField("CSS",text:$note.css,axis:.vertical)
                Text("This layout applies to this card. Scripts and external content stay disabled.").font(.caption)
            }
        }
    }
}
