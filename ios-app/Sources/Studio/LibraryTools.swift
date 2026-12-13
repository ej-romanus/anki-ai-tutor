import SwiftUI
import UniformTypeIdentifiers

struct ExportDocument:FileDocument {
    static var readableContentTypes:[UTType] { [.tabSeparatedText,UTType(filenameExtension:"apkg") ?? .data] }
    let data:Data
    init(_ bytes:Data) { data = bytes }
    init(configuration:ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration:WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents:data) }
}
struct ExportDesk:View {
    @ObservedObject var store:StudyStore
    @State private var document:ExportDocument?
    @State private var exporting = false
    @State private var deck = ""
    @State private var apkg = true
    @State private var history = true
    var body:some View {
        VStack(alignment:.leading,spacing:16) {
            Text("Export").font(.title2.bold())
            Picker("Deck",selection:$deck) {
                Text("Whole library").tag("")
                ForEach(store.rows) { row in Text(row.id).tag(row.id) }
            }
            Picker("Format",selection:$apkg) {
                Text("Anki deck").tag(true)
                Text("Tab-separated text").tag(false)
            }.pickerStyle(.segmented)
            if apkg { Toggle("Include scheduling and review dates",isOn:$history) }
            Text("Each card becomes one question and answer. Use a native JSON backup to retain editable templates, original note families and complete history.")
            let cards = store.state.cards.filter { deck.isEmpty || $0.belongs(to:deck) }
            Button("Export \(cards.count) cards") {
                let records = store.state.records, package = apkg, include = history
                store.perform {
                    let bytes = try await Task.detached(priority:.userInitiated) {
                        if package { return try NativeExport.package(cards,records:records,schedule:include) }
                        return NativeExport.tsv(cards)
                    }.value
                    document = ExportDocument(bytes); exporting = true
                }
            }.buttonStyle(Press()).disabled(store.busy || cards.isEmpty)
        }.tile().fileExporter(isPresented:$exporting,document:document,contentType:apkg ? ExportDocument.readableContentTypes[1] : .tabSeparatedText,defaultFilename:apkg ? "Socrates.apkg" : "Socrates.tsv") { result in
            if case .failure(let e) = result { store.error = e.localizedDescription }
        }
    }
}
struct TypeDesk:View {
    @ObservedObject var store:StudyStore
    let add:(Flash)->Void
    @AppStorage("studio.layouts") var saved = Data()
    var body:some View {
        VStack(alignment:.leading,spacing:14) {
            let counts = Dictionary(grouping:store.state.cards,by:{ $0.layout?.name ?? $0.rich?.model ?? $0.kind.rawValue })
            ForEach(NoteKind.allCases,id:\.self) { kind in
                HStack {
                    VStack(alignment:.leading) {
                        Text(kind.rawValue).font(.pop(15,"Medium"))
                        Text("\(counts[kind.rawValue]?.count ?? 0) cards").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Add") {
                        var c = Flash(deck:"Default",front:"",back:"")
                        c.noteKind = kind
                        if kind == .cloze { c.clozeText = "" }
                        if kind == .custom { c.layout = NoteLayout() }
                        add(c)
                    }
                }
                Divider()
            }
            let layouts = (try? JSONDecoder().decode([NoteLayout].self,from:saved)) ?? []
            ForEach(layouts) { layout in
                HStack {
                    Text(layout.name)
                    Spacer()
                    Button("Fields and cards") {
                        var c = Flash(deck:"Default",front:"",back:"")
                        c.layout = layout; c.noteKind = .custom
                        c.noteFields = Dictionary(layout.fields.map { ($0,"") },uniquingKeysWith:{ a,_ in a })
                        add(c)
                    }
                }
            }
            Text("Choose Custom text template to define fields and front and back layouts. Saving a preset makes it available here.").font(.caption)
        }.tile()
    }
}
struct FilteredStudy:View {
    @ObservedObject var store:StudyStore
    @State private var query = "is:due"
    @State private var name = ""
    @State private var count = 25
    @State private var practice = true
    @State private var order = "Due"
    @AppStorage("studio.filters") var saved = Data()
    var filters:[String:String] { (try? JSONDecoder().decode([String:String].self,from:saved)) ?? [:] }
    var body:some View {
        VStack(alignment:.leading,spacing:16) {
            HStack {
                Text("Filtered study").font(.title2.bold())
                Spacer()
                Menu("Saved") {
                    ForEach(filters.keys.sorted(),id:\.self) { key in Button(key) { name = key; query = filters[key] ?? "" } }
                }.disabled(filters.isEmpty)
            }
            TextField("Search cards, tags or decks",text:$query)
            HStack {
                TextField("Filter name",text:$name)
                Button("Save") { var f = filters; f[name.clean] = query; saved = (try? JSONEncoder().encode(f)) ?? saved }.disabled(name.clean.isEmpty)
                if filters[name] != nil {
                    Button("Remove") { var f = filters; f[name] = nil; saved = (try? JSONEncoder().encode(f)) ?? saved }
                }
            }
            Picker("Order",selection:$order) { ForEach(["Due","Shuffle","Lapses","Difficulty","Weakest recall"],id:\.self) { Text($0) } }
            Stepper("Limit · \(count)",value:$count,in:1...2000)
            Toggle("Practice without rescheduling",isOn:$practice)
            let now = Date().timeIntervalSince1970
            let cards = store.state.cards.filter { $0.suspended != true && !store.isHidden($0.deck) && ($0.buriedUntil ?? 0) <= now && $0.matches(query,now:now) }
            Button("Start · \(min(count,cards.count)) of \(cards.count)") {
                let day = StudyDay.key(Date())
                let sorted:[Flash]
                switch order {
                case "Shuffle":sorted = cards.shuffled()
                case "Weakest recall":sorted = cards.sorted { FSRS.prediction($0,on:day) < FSRS.prediction($1,on:day) }
                case "Due":sorted = cards.sorted { $0.due < $1.due }
                default:sorted = cards.sorted { ($0.numeric(order) ?? 0) > ($1.numeric(order) ?? 0) }
                }
                store.start(Array(sorted.prefix(count)),practice:practice)
            }.buttonStyle(Press()).disabled(cards.isEmpty)
        }.textFieldStyle(.roundedBorder).tile()
    }
}

struct DeckManager:View {
    @ObservedObject var store:StudyStore
    let path:String
    @State private var newName = ""
    @State private var details = ""
    @State private var confirming = false
    var body:some View {
        DisclosureGroup("Manage deck") {
            VStack(alignment:.leading,spacing:14) {
                TextField("Deck description",text:$details,axis:.vertical).lineLimit(2...8)
                Button("Save description") { store.descriptions[path] = details.clean }
                Divider()
                TextField("New name or Parent::Deck",text:$newName)
                Button("Move or rename") { confirming = true }
                    .disabled(newName.clean.isEmpty || newName.clean == path || newName.clean.hasPrefix(path+"::") || newName.clean.components(separatedBy:"::").contains(where:{$0.clean.isEmpty}))
            }.textFieldStyle(.roundedBorder).padding(.top)
        }.tile().onAppear { newName = path; details = store.descriptions[path] ?? "" }
        .confirmationDialog("Move \(path) and its subdecks to \(newName.clean)?",isPresented:$confirming,titleVisibility:.visible) {
            Button("Move deck") { rename(newName.clean) }
        }
    }
    func rename(_ name:String) {
        let existing = store.rows.map(\.id)
        guard !existing.contains(where:{ $0.lowercased() == name.lowercased() && $0 != path }) else { store.error = "Choose an unused deck name."; return }
        func moved(_ key:String) -> String {
            key == path || key.hasPrefix(path+"::") ? name+String(key.dropFirst(path.count)) : key
        }
        func update<T>(_ items:[String:T]) -> [String:T] {
            Dictionary(items.map { (moved($0.key),$0.value) },uniquingKeysWith:{ a,_ in a })
        }
        store.perform {
            try await store.db.moveDeck(path,to:name)
            store.extra = Set(store.extra.map(moved))
            store.hidden = Set(store.hidden.map(moved))
            store.collapsed = Set(store.collapsed.map(moved))
            store.examDays = update(store.examDays); store.specs = update(store.specs)
            store.priorities = update(store.priorities); store.descriptions = update(store.descriptions)
            store.plans = update(store.plans)
            try await store.refresh()
        }
    }
}

struct TutorReport:View {
    let state:LibraryState
    var body:some View {
        DisclosureGroup("Tutor progress and recall") {
            VStack(alignment:.leading,spacing:12) {
                let graded = state.records.filter { $0.first != nil }
                let groups = Dictionary(grouping:graded,by:{ $0.first ?? 0 })
                Text("\(graded.count) tutor reviews · \(graded.filter(\.assisted).count) with help")
                ForEach(1...5,id:\.self) { i in
                    let count = groups[i]?.count ?? 0
                    HStack {
                        Text(["Complete","Partial","Rote","Misconception","Blank or incorrect"][i-1]).frame(width:130,alignment:.leading)
                        ProgressView(value:Double(count),total:Double(max(1,graded.count)))
                        Text("\(count)").monospacedDigit()
                    }
                }
                Divider()
                let byCard = Dictionary(grouping:state.records,by:\.cardID)
                let paired = byCard.values.compactMap { history -> Int? in
                    guard let tutor = history.first(where:{ $0.first != nil }),let selfGrade = history.first(where:{ $0.first == nil && !$0.assisted }) else { return nil }
                    return selfGrade.rating-tutor.rating
                }
                Text("Latest tutor and self-ratings").font(.headline)
                Text("\(paired.filter { $0 == 0 }.count) agree · \(paired.filter { $0 > 0 }.count) higher self-ratings · \(paired.filter { $0 < 0 }.count) lower")
                Text("The two ratings come from different reviews of the same card. Timing and practice can change the result.").font(.caption)
                Divider()
                let today = StudyDay.key(Date())
                let active = state.cards.filter { $0.suspended != true && $0.memory != nil }
                let expected = active.reduce(0.0) { $0+FSRS.prediction($1,on:today) }
                Text("Expected recall today · \(Int(expected.rounded())) of \(active.count) learned cards")
                let months = (0..<12).map { n in state.records.filter { r in
                    let delta = today-StudyDay.key(Date(timeIntervalSince1970:r.date))
                    return delta >= 0 && delta/30 == n && r.phase == 2
                } }
                Text("Recall by 30-day period").font(.headline)
                HStack(alignment:.bottom,spacing:5) {
                    ForEach(months.indices.reversed(),id:\.self) { i in
                        let data = months[i]
                        let pct = 100*data.filter { $0.rating > 0 }.count/max(1,data.count)
                        RoundedRectangle(cornerRadius:4).fill(iris.opacity(data.isEmpty ? 0.15 : 0.85))
                            .frame(height:CGFloat(max(3,pct))).accessibilityLabel("\(i) periods ago, \(pct) percent, \(data.count) reviews")
                    }
                }.frame(height:104,alignment:.bottom)
                HStack { Text("12 periods ago"); Spacer(); Text("Now") }.font(.caption)
            }.padding(.top)
        }.tile()
    }
}
