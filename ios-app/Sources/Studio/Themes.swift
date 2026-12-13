import SwiftUI
import UniformTypeIdentifiers

struct StudyTheme:Codable,Equatable {
    var name = "Classic"
    var colors:[String:Int] = [:]
    var opacity = 1.0
    var radius = 16.0
    var glass = false
    static let tokens = ["canvas","panel","text","muted","accent","line","--rf-again","--rf-hard","--rf-good","--rf-easy"]
    static let names = ["Background","Panels","Text","Secondary text","Accent","Borders","Again","Hard","Good","Easy"]
    static let builtins = [
        StudyTheme(),
        StudyTheme(name:"Porcelain",colors:["canvas":0xeff4fa,"panel":0xffffff,"text":0x18283f,"muted":0x506075,"accent":0x145aac,"line":0xc4d2e4],opacity:0.78,radius:20,glass:true),
        StudyTheme(name:"Midnight",colors:["canvas":0x101624,"panel":0x202b40,"text":0xeff5ff,"muted":0xb5c1d3,"accent":0x7cc6ff,"line":0x384962],opacity:0.72,radius:22,glass:true)
    ]
    func color(_ key:String,_ fallback:Color) -> Color { colors[key].map { Color(rgb:$0) } ?? fallback }
    var encoded:Data { (try? JSONEncoder().encode(self)) ?? Data() }
    static func read(_ data:Data) throws -> Self {
        let t = try JSONDecoder().decode(Self.self,from:data)
        guard (0.25...1).contains(t.opacity),(0...32).contains(t.radius),(1...80).contains(t.name.clean.count),
            t.colors.allSatisfy({ tokens.contains($0.key) && (0...0xffffff).contains($0.value) }) else { throw StudyError("Invalid theme values.") }
        return t
    }
    private static let cache = NSCache<NSData,ThemeBox>()
    private final class ThemeBox {
        let value:StudyTheme
        init(_ value:StudyTheme) { self.value = value }
    }
    static func decode(_ data:Data) -> Self {
        if data.isEmpty { return Self() }
        if let box = cache.object(forKey:data as NSData) { return box.value }
        let theme = (try? read(data)) ?? Self()
        cache.setObject(ThemeBox(theme),forKey:data as NSData)
        return theme
    }
    static var current:Self { decode(UserDefaults.standard.data(forKey:"studio.palette") ?? Data()) }
}
struct ThemeDesk:View {
    @AppStorage("studio.palette") var current = Data()
    @AppStorage("studio.savedThemes") var saved = Data()
    @Environment(\.colorScheme) var mode
    @State var draft = StudyTheme.current
    @State private var importing = false
    @State private var exporting = false
    @State private var error = ""
    var presets:[StudyTheme] { (try? JSONDecoder().decode([StudyTheme].self,from:saved)) ?? [] }
    func save(_ values:[StudyTheme]) { saved = (try? JSONEncoder().encode(values)) ?? Data() }
    var defaults:[Color] {
        let ink = Ink(mode,palette:StudyTheme())
        return [ink.canvas,ink.panel,ink.fg,ink.muted,ink.link,ink.line,Color(rgb:0xd96868),Color(rgb:0xd69946),Color(rgb:0x54b477),ink.link]
    }
    func binding(_ i:Int) -> Binding<Color> {
        let key = StudyTheme.tokens[i]
        return Binding(get:{draft.color(key,defaults[i])},set:{ color in
            #if os(macOS)
            guard let rgb = NSColor(color).usingColorSpace(.sRGB) else { return }
            let r = rgb.redComponent,g = rgb.greenComponent,b = rgb.blueComponent
            #else
            var r:CGFloat = 0,g:CGFloat = 0,b:CGFloat = 0,a:CGFloat = 0
            guard UIColor(color).getRed(&r,green:&g,blue:&b,alpha:&a) else { return }
            #endif
            func byte(_ c:CGFloat) -> Int { Int((min(1,max(0,c))*255).rounded()) }
            draft.colors[key] = byte(r)*65536 + byte(g)*256 + byte(b)
        })
    }
    var body:some View {
        VStack(alignment:.leading,spacing:14) {
            HStack {
                Text("Themes").font(.pop(20,"Bold"))
                Spacer()
                Menu("Presets") {
                    ForEach(StudyTheme.builtins+presets,id:\.name) { item in
                        Button(item.name) { draft = item }
                    }
                }
                Button("Reset") { draft = StudyTheme(); current = Data() }
            }
            let ink = Ink(mode,palette:draft)
            VStack(spacing:14) {
                Text("Which process releases oxygen?").font(.pop(16,"Medium")).foregroundStyle(ink.fg)
                HStack { ForEach(6..<10) { i in Text(StudyTheme.names[i]).foregroundStyle(binding(i).wrappedValue) } }
            }.frame(maxWidth:.infinity).padding(20).background(ink.panel.opacity(draft.opacity),in:RoundedRectangle(cornerRadius:draft.radius)).padding(12).background(ink.canvas)
            LazyVGrid(columns:[GridItem(.adaptive(minimum:144))],spacing:10) {
                ForEach(StudyTheme.tokens.indices,id:\.self) { i in
                    ColorPicker(StudyTheme.names[i],selection:binding(i),supportsOpacity:false)
                }
            }
            Toggle("Glass panels",isOn:$draft.glass)
            Text("Panel opacity · \(Int(draft.opacity*100))%")
            Slider(value:$draft.opacity,in:0.25...1)
            Text("Corner radius · \(Int(draft.radius))")
            Slider(value:$draft.radius,in:0...32)
            TextField("Theme name",text:$draft.name).textFieldStyle(.roundedBorder)
            HStack {
                Button("Apply") { current = draft.encoded }.buttonStyle(Press())
                Button("Save preset") {
                    save(presets.filter { $0.name != draft.name } + [draft])
                }.disabled(StudyTheme.builtins.contains { $0.name == draft.name })
                if presets.contains(where:{$0.name == draft.name}) {
                    Button("Remove",role:.destructive) { save(presets.filter { $0.name != draft.name }) }
                }
            }.disabled(!(1...80).contains(draft.name.clean.count))
            HStack {
                Button("Import theme") { importing = true }
                Button("Export theme") { exporting = true }.disabled(!(1...80).contains(draft.name.clean.count))
            }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
        }.tile()
        .fileExporter(isPresented:$exporting,document:BackupFile(draft.encoded),contentType:.json,defaultFilename:"Socrates theme") { result in
            if case .failure(let e) = result { error = e.localizedDescription }
        }
        .fileImporter(isPresented:$importing,allowedContentTypes:[.json]) { result in
            do {
                let url = try result.get()
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max) < 65536 else { throw StudyError("Choose a native theme JSON file under 64 KB.") }
                draft = try StudyTheme.read(Data(contentsOf:url)); error = ""
            } catch { self.error = error.localizedDescription }
        }
    }
}
