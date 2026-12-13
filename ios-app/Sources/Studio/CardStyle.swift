import SwiftUI
import UniformTypeIdentifiers

struct CardStyle:View {
    @AppStorage("card.font") var font = "Poppins"
    @AppStorage("card.size") var size = 21.0
    @AppStorage("card.width") var width = "Medium"
    @AppStorage("card.left") var left = false
    @AppStorage("card.intervals") var intervals = true
    @AppStorage("card.passFail") var passFail = false
    @AppStorage("card.animation") var animate = true
    @AppStorage("card.gradePalette") var palette = "Classic"
    @AppStorage("card.wallpaper") var wallpaper = ""
    @AppStorage("card.wallOpacity") var opacity = 0.35
    @AppStorage("card.wallBlur") var blur = 0.0
    @State private var importing = false
    @State private var error = ""
    static func face(_ name:String,_ size:CGFloat) -> Font {
        switch name {
        case "Poppins":return .pop(size,"Medium")
        case "Rounded":return .system(size:size,design:.rounded)
        case "Serif":return .system(size:size,design:.serif)
        case "Monospace":return .system(size:size,design:.monospaced)
        default:return .system(size:size)
        }
    }
    static func limit(_ name:String) -> CGFloat {
        switch name { case "Narrow":return 540; case "Medium":return 800; case "Wide":return 1100; default:return .infinity }
    }
    var body:some View {
        VStack(alignment:.leading,spacing:14) {
            Text("Type and cards").font(.title2.bold())
            Picker("Font",selection:$font) { ForEach(["Poppins","System","Rounded","Serif","Monospace"],id:\.self) { Text($0) } }
            Picker("Card width",selection:$width) { ForEach(["Narrow","Medium","Wide","Full width"],id:\.self) { Text($0) } }
            Stepper("Card text · \(Int(size)) pt",value:$size,in:14...40)
            Toggle("Left-align cards",isOn:$left)
            Text("What do you remember?").font(Self.face(font,size)).frame(maxWidth:Self.limit(width),alignment:left ? .leading : .center).padding()
            Picker("Rating colours",selection:$palette) { ForEach(["Classic","High contrast","Monochrome"],id:\.self) { Text($0) } }
            Toggle("Show next intervals",isOn:$intervals)
            Toggle("Pass or fail during self-review",isOn:$passFail)
            Toggle("Animate answer reveal",isOn:$animate)
            Divider()
            Text("Deck wallpaper").font(.headline)
            HStack {
                Button("Choose image") { importing = true }
                if !wallpaper.isEmpty { Button("Remove") { wallpaper = "" } }
            }
            if !wallpaper.isEmpty {
                Text("Opacity · \(Int(opacity*100))%")
                Slider(value:$opacity,in:0.05...1)
                Text("Blur · \(Int(blur))")
                Slider(value:$blur,in:0...30)
            }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
            Button("Reset card appearance") {
                font = "Poppins"; size = 21; width = "Medium"; left = false; palette = "Classic"; intervals = true; animate = true
            }
        }.tile().fileImporter(isPresented:$importing,allowedContentTypes:[.image]) { result in
            do {
                let data = try loadPicture(result.get())
                let file = try wallpaperFile()
                try data.write(to:file,options:.atomic)
                wallpaper = UUID().uuidString; error = ""
            } catch { self.error = error.localizedDescription }
        }
    }
}
func wallpaperFile() throws -> URL {
    try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("Socrates-Wallpaper")
}
func loadPicture(_ url:URL) throws -> Data {
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max) <= 8_000_000 else { throw StudyError("Choose an image under 8 MB.") }
    let data = try Data(contentsOf:url)
    guard studyPicture(data) != nil else { throw StudyError("Choose a supported image.") }
    return data
}
func studyPicture(_ data:Data) -> Image? {
    #if os(macOS)
    return NSImage(data:data).map { Image(nsImage:$0) }
    #else
    return UIImage(data:data).map { Image(uiImage:$0) }
    #endif
}
struct Wallpaper:View {
    @AppStorage("card.wallpaper") var token = ""
    @AppStorage("card.wallOpacity") var opacity = 0.35
    @AppStorage("card.wallBlur") var blur = 0.0
    @State private var image:Image?
    var body:some View {
        GeometryReader { geo in
            if let image { image.resizable().scaledToFill().frame(width:geo.size.width,height:geo.size.height).blur(radius:blur).opacity(opacity).clipped() }
        }.allowsHitTesting(false).task(id:token) {
            if token.isEmpty { image = nil; return }
            let bytes = await Task.detached { try? Data(contentsOf:wallpaperFile()) }.value
            if !Task.isCancelled { image = bytes.flatMap(studyPicture) }
        }
    }
}
struct MaskPicture:View {
    let data:Data
    @Binding var mask:Occlusion?
    var editable = false
    var other:[Occlusion] = []
    var shape = "rect"
    var body:some View {
        if let image = studyPicture(data) {
            image.resizable().scaledToFit().overlay {
                GeometryReader { g in
                    let w = g.size.width, h = g.size.height
                    ZStack(alignment:.topLeading) {
                        Color.clear.contentShape(Rectangle())
                        ForEach(other.indices,id:\.self) { i in
                            let b = other[i]
                            RegionPath(region:b).fill(iris.opacity(0.72))
                                .overlay(Text(String(i+1)).foregroundStyle(.white).font(.caption.bold()))
                                .frame(width:b.width*w,height:b.height*h).offset(x:b.x*w,y:b.y*h)
                        }
                        if let m = mask, m.valid {
                            RegionPath(region:m).fill(iris).frame(width:m.width*w,height:m.height*h).offset(x:m.x*w,y:m.y*h)
                        }
                    }.contentShape(Rectangle()).gesture(DragGesture(minimumDistance:2).onChanged { drag in
                        guard editable,w > 0,h > 0 else { return }
                        let x = min(1,max(0,drag.startLocation.x/w)), y = min(1,max(0,drag.startLocation.y/h))
                        let endX = min(1,max(0,drag.location.x/w)), endY = min(1,max(0,drag.location.y/h))
                        mask = Occlusion(x:min(x,endX),y:min(y,endY),width:abs(x-endX),height:abs(y-endY),shape:shape)
                    }).allowsHitTesting(editable)
                }
            }.frame(maxHeight:420)
        }
    }
}

struct NoteEditor:View {
    @Binding var card:Flash
    @State private var importing = false
    @State private var error = ""
    @State private var newField = ""
    @State private var shape = "rect"
    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            Picker("Note type",selection:Binding(get:{card.kind},set:{ kind in
                if kind == .cloze && card.kind != .cloze { card.clozeText = card.front }
                card.noteKind = kind
            })) {
                ForEach(NoteKind.allCases,id:\.self) { Text($0.rawValue) }
            }
            if card.kind == .optional {
                Toggle("Add reverse",isOn:Binding(get:{card.reverseEnabled ?? false},set:{card.reverseEnabled = $0}))
            }
            if card.kind == .cloze && (card.clozeText != nil || card.front.isEmpty || card.family != nil) {
                Text("Text").font(.headline)
                TextField("The capital of France is {{c1::Paris}}.",text:Binding(get:{card.clozeText ?? ""},set:{card.clozeText = $0}),axis:.vertical).lineLimit(3...12)
                Text("Use {{c1::answer::hint}}. Reuse a number to hide several words together.").font(.caption)
                if let parts = try? Flash.clozes(card.clozeText ?? "") {
                    ForEach(parts.indices,id:\.self) { i in Text(parts[i].1).foregroundStyle(.secondary) }
                }
                field("Back Extra")
            } else {
                Text(card.kind == .io ? "Header" : "Question").font(.headline)
                TextField("What do you want to remember?",text:$card.front,axis:.vertical).lineLimit(2...10)
                if card.kind == .io {
                    Button("Choose diagram") { importing = true }
                    if let data = card.questionImages?.first {
                        Text("Drag over the part to hide.").font(.caption)
                        Picker("Shape",selection:$shape) { Text("Rectangle").tag("rect"); Text("Ellipse").tag("ellipse") }.pickerStyle(.segmented)
                        MaskPicture(data:data,mask:$card.mask,editable:true,other:card.regions ?? [],shape:shape)
                        HStack {
                            Button("Keep region and draw another") {
                                if let box = card.mask,box.valid {
                                    card.regions = (card.regions ?? []) + [box]
                                    card.mask = nil
                                }
                            }.disabled(card.mask?.valid != true || (card.regions ?? []).count >= 50)
                            Button("Undo region") {
                                if card.mask != nil { card.mask = nil }
                                else { _ = card.regions?.popLast() }
                            }
                        }
                        Text("Each region becomes a separate review card.").font(.caption)
                    }
                    if !error.isEmpty { Text(error).foregroundStyle(.red) }
                }
                Text("Answer").font(.headline)
                TextField("Write a clear answer",text:$card.back,axis:.vertical).lineLimit(2...12)
                if card.kind == .custom {
                    LayoutEditor(card:$card)
                }
                if card.kind != .io { StudyImages(images:card.questionImages) }
                StudyImages(images:card.answerImages)
                extraFields
            }
        }.fileImporter(isPresented:$importing,allowedContentTypes:[.image]) { result in
            do { card.questionImages = [try loadPicture(result.get())]; card.mask = nil; card.regions = nil; error = "" }
            catch { self.error = error.localizedDescription }
        }
    }
    func field(_ name:String) -> some View {
        let key = card.noteFields?.keys.first(where:{$0.lowercased() == name.lowercased()}) ?? name
        return VStack(alignment:.leading,spacing:3) {
            Text(name).font(.caption).foregroundStyle(.secondary)
            TextField(name,text:Binding(get:{card.noteFields?[key] ?? ""},set:{ value in
            if card.noteFields == nil { card.noteFields = [:] }
            card.noteFields?[key] = value
        }),axis:.vertical)
        }
    }
    var extraFields:some View {
        let defaults = card.kind == .socratic ? ["Elaboration","Visual","Mnemonic","Hook","Spec","Command","Steps"] : card.kind == .io ? ["Back Extra","Comments"] : []
        let other = (card.noteFields ?? [:]).keys.filter { !defaults.map({$0.lowercased()}).contains($0.lowercased()) && $0.lowercased() != "source" }.sorted()
        return VStack(alignment:.leading) {
            ForEach(defaults+other,id:\.self) { name in field(name) }
            HStack {
                TextField("Extra field name",text:$newField)
                Button("Add field") {
                    if card.noteFields == nil { card.noteFields = [:] }
                    if card.noteFields?[newField.clean] == nil { card.noteFields?[newField.clean] = "" }
                    newField = ""
                }.disabled(newField.clean.isEmpty)
            }
        }
    }
}

struct LayoutEditor:View {
    @Binding var card:Flash
    @AppStorage("studio.layouts") var saved = Data()
    @State private var field = ""
    @State private var message = ""
    var layouts:[NoteLayout] { (try? JSONDecoder().decode([NoteLayout].self,from:saved)) ?? [] }
    var draft:NoteLayout { card.layout ?? NoteLayout() }
    func choose(_ layout:NoteLayout) {
        card.layout = layout
        var values = card.noteFields ?? [:]
        for field in layout.fields where values[field] == nil { values[field] = "" }
        card.noteFields = values
        message = ""
    }
    func store(_ values:[NoteLayout]) {
        do { saved = try JSONEncoder().encode(values); message = "Saved on this device." }
        catch { message = error.localizedDescription }
    }
    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            HStack {
                Menu("Note types") {
                    Button("New note type") { choose(NoteLayout()) }
                    ForEach(layouts) { item in Button(item.name) { choose(item) } }
                }
                Spacer()
                if let item = card.layout {
                    Button("Save preset") {
                        do {
                            try item.validate()
                            store(layouts.filter { $0.id != item.id } + [item])
                        } catch { message = error.localizedDescription }
                    }
                }
            }
            if let layout = Binding($card.layout) {
                TextField("Note type name",text:layout.name)
                HStack {
                    TextField("Field name",text:$field)
                    Button("Add field") {
                        var value = draft
                        value.fields.append(field.clean)
                        do { try value.validate(); choose(value); field = "" }
                        catch { message = error.localizedDescription }
                    }.disabled(field.clean.isEmpty)
                }
                ForEach(draft.fields,id:\.self) { key in
                    HStack {
                        Text(key)
                        Spacer()
                        Button("Remove from preset") { card.layout?.fields.removeAll { $0 == key } }
                    }
                }
                ForEach(layout.cards) { $side in
                    VStack(alignment:.leading,spacing:8) {
                        TextField("Card name",text:$side.name).font(.headline)
                        TextField("Question",text:$side.question,axis:.vertical)
                        TextField("Answer",text:$side.answer,axis:.vertical)
                        if let index = draft.cards.firstIndex(where:{$0.id == side.id}) {
                            preview(index)
                            if index > 0 && index == draft.cards.count-1 {
                                Button("Remove last layout",role:.destructive) { _ = card.layout?.cards.popLast() }
                            }
                        }
                    }.padding(14).modifier(Panel(radius:14))
                }
                Button("Add card layout") {
                    card.layout?.cards.append(.init(name:"Reverse",question:"{{Back}}",answer:"{{Front}}"))
                }.disabled(draft.cards.count >= 25)
                if layouts.contains(where:{$0.id == draft.id}) {
                    Button("Remove saved preset",role:.destructive) { store(layouts.filter { $0.id != draft.id }) }
                }
                Text("Use {{Front}}, {{Back}}, {{Tags}} or a field name. Optional sections use {{#Hint}}{{Hint}}{{/Hint}}. Each layout has its own schedule. Preset changes apply when selected.").font(.caption)
            } else {
                TextField("Question template · {{Front}}",text:Binding(get:{card.questionTemplate ?? ""},set:{card.questionTemplate = $0}))
                TextField("Answer template · {{Back}}",text:Binding(get:{card.answerTemplate ?? ""},set:{card.answerTemplate = $0}))
                Button("Create reusable note type") {
                    var layout = NoteLayout()
                    layout.cards[0].question = card.questionTemplate?.clean.isEmpty == false ? card.questionTemplate! : "{{Front}}"
                    layout.cards[0].answer = card.answerTemplate?.clean.isEmpty == false ? card.answerTemplate! : "{{Back}}"
                    layout.fields = (card.noteFields ?? [:]).keys.sorted()
                    choose(layout)
                }
                preview(0)
            }
            if !message.isEmpty { Text(message).font(.caption) }
        }
    }
    func preview(_ index:Int) -> some View {
        var example = card
        example.variant = index
        return VStack(alignment:.leading) {
            Text(example.rendered(false)).font(.headline)
            Text(example.rendered(true)).foregroundStyle(.secondary)
        }
    }
}

struct RegionPath:Shape {
    let region:Occlusion
    func path(in rect:CGRect) -> Path {
        if region.shape == "ellipse" { return Path(ellipseIn:rect) }
        if let pts = region.points,pts.count >= 3,pts.allSatisfy({ $0.count == 2 }) {
            var path = Path()
            for (i,point) in pts.enumerated() {
                let xy = CGPoint(x:point[0]*rect.width,y:point[1]*rect.height)
                if i == 0 { path.move(to:xy) } else { path.addLine(to:xy) }
            }
            path.closeSubpath()
            return path
        }
        return Path(roundedRect:rect,cornerRadius:3)
    }
}
