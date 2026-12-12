import SwiftUI
import Combine
import UniformTypeIdentifiers

struct BackupFile: FileDocument {
    static var readableContentTypes:[UTType] { [.json] }
    var data:Data
    init(_ data:Data) { self.data = data }
    init(configuration:ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration:WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents:data) }
}
enum SectionID:String, CaseIterable {
    case today = "Today", decks = "Library", progress = "Progress", settings = "Settings"
    var symbol:String {
        switch self {
        case .today: return "sun.max.fill"
        case .decks: return "square.stack.3d.up.fill"
        case .progress: return "chart.bar.fill"
        case .settings: return "gearshape.fill"
        }
    }
}

@MainActor final class StudyStore: ObservableObject {
    let db = LibraryDB()
    @Published var state = LibraryState()
    @Published var due = [Flash]()
    @Published var busy = false
    @Published var error:String?
    @Published var notice:String?
    @Published var batch:ImportBatch?
    @Published var exporting = false
    @Published var document:BackupFile?
    @Published var queue = [Flash]()
    @Published var active = false
    @Published var completed = 0
    @Published var last:(Flash,String)?
    func refresh() async throws {
        state = try await db.snapshot()
        updateDue()
    }
    func updateDue() {
        let now = Date().timeIntervalSince1970
        let ready = state.cards.filter { $0.due <= now }
        due = ready.filter { $0.due > 0 }.sorted { $0.due < $1.due } + ready.filter { $0.due == 0 }
    }
    func perform(_ action:@escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do { try await action() }
            catch { self.error = error.localizedDescription }
        }
    }
    func start(_ cards:[Flash]) {
        queue = Array(cards.prefix(20))
        completed = 0
        last = nil
        active = !queue.isEmpty
    }
    func rate(_ c:Flash,_ rating:Int) {
        guard queue.first?.id == c.id else { return }
        perform { [self] in
            let id = try await db.grade(c,rating)
            last = (c,id)
            queue.removeFirst()
            completed += 1
            try await refresh()
        }
    }
    func undo() {
        guard let (c,event) = last else { return }
        perform { [self] in
            try await db.undo(c,event:event)
            queue.insert(c,at:0)
            completed -= 1
            last = nil
            try await refresh()
        }
    }
    func preview(_ url:URL) { perform { self.batch = try await self.db.load(url) } }
    func merge(_ value:ImportBatch) {
        perform { [self] in
            let count = try await db.merge(value)
            try await refresh()
            notice = "Added \(count) cards. Skipped \(value.cards.count-count) duplicates and \(value.skipped) unsupported entries."
        }
    }
    func starter() {
        let examples = [
            ("What is active recall?","Retrieving an answer from memory before looking at your notes."),
            ("How does spacing help memory?","A delay makes you retrieve the idea again, strengthening your ability to recall it later."),
            ("How can you spot a gap in your understanding?","Explain the idea in plain language without notes. Look for the step you can’t explain."),
            ("What is interleaving?","Mixing related problem types so you practise choosing the right approach."),
            ("What makes a good flashcard?","One specific cue and one answer that you can check.")
        ]
        merge(ImportBatch(cards:examples.map { Flash(deck:"Learning to learn",front:$0.0,back:$0.1) }))
    }
}

struct Studio: View {
    let classic:()->Void
    @StateObject private var store = StudyStore()
    @State private var section = SectionID.today
    @AppStorage("studio.guide") private var seen = false
    @AppStorage("studio.goal") private var goal = 20
    @State private var guide = false
    @State private var editor:Flash?
    @State private var picking = false
    @State private var search = ""
    @State private var deck:String?
    @State private var favourites = false
    @State private var limit = 40
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    private let pulse = Timer.publish(every:30,on:.main,in:.common).autoconnect()
    private var backupURL: URL { dataDir.appendingPathComponent("backup-latest.json") }
    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width > 800
            HStack(spacing:0) {
                if wide && !store.active { navigation(true).frame(width:200).padding(16) }
                VStack(spacing:0) {
                    if store.active {
                        ReviewRoom(store:store).frame(maxWidth:820).frame(maxWidth:.infinity)
                    } else {
                        ScrollView {
                            VStack(alignment:.leading,spacing:20) {
                                HStack {
                                    Text(section.rawValue).font(.system(.largeTitle,design:.rounded).bold())
                                    Spacer()
                                    if store.busy { ProgressView().controlSize(.small) }
                                    Button { editor = Flash(deck:deck ?? "My cards",front:"",back:"") } label:{
                                        Image(systemName:"plus").font(.headline).frame(width:44,height:44).crystal()
                                    }.buttonStyle(.plain).accessibilityLabel("New card").keyboardShortcut("n")
                                }
                                switch section {
                                case .today: today
                                case .decks: library
                                case .progress: activity
                                case .settings: preferences
                                }
                            }.padding(wide ? 34 : 18).frame(maxWidth:940).frame(maxWidth:.infinity).id(section)
                        }
                        if !wide { navigation(false).padding(.horizontal,12).padding(.bottom,8) }
                    }
                }
            }
            .background {
                LinearGradient(colors:[iris.opacity(0.16),Color.clear,lagoon.opacity(0.11)],startPoint:.topLeading,endPoint:.bottomTrailing)
                    .background(scheme == .dark ? Color(red:0.06,green:0.07,blue:0.12) : Color(red:0.97,green:0.98,blue:1)).ignoresSafeArea()
            }
        }
        .tint(iris)
        .animation(reduced ? nil : .easeInOut(duration:0.23),value:section)
        .animation(reduced ? nil : .easeInOut(duration:0.23),value:store.active)
        .task { guide = !seen; store.perform { try await store.refresh() } }
        .onChange(of:store.active) { active in
            if !active && store.queue.isEmpty { section = .today }
        }
        .onReceive(pulse) { _ in
            if !Calendar.current.isDateInToday(lastTick) { store.perform { try await store.refresh() } }
            else { store.updateDue() }
            lastTick = Date()
        }
        .onChange(of:phase) { state in if state == .active { store.perform { try await store.refresh() } } }
        .sheet(isPresented:$guide) {
            Guide { sample in
                seen = true; guide = false
                if sample { store.starter() }
            }.interactiveDismissDisabled()
        }
        .sheet(item:$editor) { card in EditCard(card:card,store:store) }
        .fileImporter(isPresented:$picking,allowedContentTypes:[.json,.plainText,.tabSeparatedText]) { result in
            do { store.preview(try result.get()) } catch { store.error = error.localizedDescription }
        }
        .fileExporter(isPresented:$store.exporting,document:store.document,contentType:.json,defaultFilename:"Socrates Library") {
            if case .failure(let e) = $0 { store.error = e.localizedDescription }
        }
        .alert("Import cards?",isPresented:Binding(get:{store.batch != nil},set:{ if !$0 { store.batch = nil } }),presenting:store.batch) { batch in
            Button("Import") { store.merge(batch) }
            Button("Cancel",role:.cancel) {}
        } message: { batch in
            Text("\(batch.cards.count) text cards found. \(batch.skipped) unsupported or suspended. Existing cards stay unchanged. Classic text cards start a new schedule. Media and templates stay in Classic.")
        }
        .alert(store.error == nil ? "Socrates" : "Couldn’t finish",isPresented:Binding(get:{store.error != nil || store.notice != nil},set:{ _ in store.error = nil; store.notice = nil })) {
            Button("OK") {}
        } message: { Text(store.error ?? store.notice ?? "") }
    }
    @State private var lastTick = Date()
    func navigation(_ wide:Bool) -> some View {
        let layout = wide ? AnyLayout(VStackLayout(alignment:.leading,spacing:10)) : AnyLayout(HStackLayout(spacing:0))
        return layout {
            if wide {
                Label("Socrates",systemImage:"building.columns.fill").font(.title2.bold()).padding(14)
            }
            ForEach(SectionID.allCases,id:\.self) { item in
                Button {
                    section = item
                } label: {
                    let inner = wide ? AnyLayout(HStackLayout(spacing:12)) : AnyLayout(VStackLayout(spacing:4))
                    inner {
                        Image(systemName:item.symbol).font(.headline).frame(width:24)
                        Text(item.rawValue).font(wide ? .headline : .caption2.bold()).lineLimit(1).minimumScaleFactor(0.75)
                    }.frame(maxWidth:.infinity,alignment:wide ? .leading : .center).padding(.vertical,11).padding(.horizontal,wide ? 14 : 0)
                        .foregroundStyle(section == item ? Color.white : Color.primary)
                        .background(section == item ? iris : .clear,in:Capsule()).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityAddTraits(section == item ? .isSelected : [])
            }
            if wide { Spacer(); Button("Open Classic",action:classic).padding() }
        }.padding(7).crystal(wide ? 28 : 38)
    }
    var today: some View {
        Group {
            Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide))).font(.headline).foregroundStyle(.secondary)
            VStack(alignment:.leading,spacing:14) {
                Text(store.state.cards.isEmpty ? "Your first deck" : store.due.isEmpty ? "All caught up" : "\(store.due.count) ready")
                    .font(.system(size:34,weight:.bold,design:.rounded))
                Text(heroDetail).frame(maxWidth:285,alignment:.leading).fixedSize(horizontal:false,vertical:true)
                if store.state.cards.isEmpty {
                    Button("Create a card") { editor = Flash(deck:"My cards",front:"",back:"") }.buttonStyle(Press(color:lagoon))
                } else if !store.due.isEmpty {
                    Button { store.start(store.due) } label: { Label("Study \(min(20,store.due.count))",systemImage:"play.fill") }.buttonStyle(Press(color:lagoon))
                } else { Button("Browse library") { section = .decks }.buttonStyle(Press()) }
            }.padding(26).frame(maxWidth:.infinity,minHeight:235,alignment:.leading).foregroundStyle(.white)
                .background(Horizon()).clipShape(RoundedRectangle(cornerRadius:30,style:.continuous))
            Button { section = .progress } label: {
                HStack(spacing:18) {
                    ZStack {
                        Circle().stroke(iris.opacity(0.18),lineWidth:7)
                        Circle().trim(from:0,to:min(1,CGFloat(store.state.today)/CGFloat(max(1,goal)))).stroke(iris,style:StrokeStyle(lineWidth:7,lineCap:.round)).rotationEffect(.degrees(-90))
                        Image(systemName:"checkmark").font(.title3.bold()).foregroundStyle(iris)
                    }.frame(width:52,height:52)
                    VStack(alignment:.leading,spacing:5) {
                        Text("\(store.state.today) of \(goal) reviews").font(.headline)
                        Text(store.state.today >= goal ? "Daily goal reached" : "Daily goal").foregroundStyle(.secondary)
                    }
                    Spacer()
                    Label("\(store.state.streak)d",systemImage:"flame.fill").foregroundStyle(.orange).font(.headline)
                }.tile()
            }.buttonStyle(.plain)
            if store.state.cards.isEmpty { imports }
            else {
                Text("Up next").font(.title2.bold())
                if store.due.isEmpty { Text("You’re done for now. Take a break or revisit a favourite in Library.") }
                else { deckList(store.due,top:4) }
            }
        }
    }
    var heroDetail:String {
        if store.state.cards.isEmpty { return "Start with a question you want to remember." }
        if store.due.isEmpty,let date = store.state.cards.map(\.due).min() {
            return "Next review " + Date(timeIntervalSince1970:date).formatted(date:.abbreviated,time:.shortened)
        }
        return "Recall first. Ask for a hint whenever you need one."
    }
    func deckList(_ cards:[Flash],top:Int) -> some View {
        let groups = Dictionary(grouping:cards,by:\.deck)
        let keys = groups.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        return LazyVStack(spacing:12) {
            ForEach(Array(keys.prefix(top)),id:\.self) { name in
                Button {
                    if section == .today { store.start(groups[name] ?? []) }
                    else { deck = name; limit = 40 }
                } label: {
                    HStack(spacing:14) {
                        Image(systemName:"rectangle.stack.fill").font(.title3).foregroundStyle(lagoon).frame(width:44,height:44).background(lagoon.opacity(0.12),in:RoundedRectangle(cornerRadius:14))
                        Text(name.replacingOccurrences(of:"::",with:" › ")).font(.headline).multilineTextAlignment(.leading)
                        Spacer()
                        Text("\(groups[name]?.count ?? 0)").foregroundStyle(.secondary)
                        Image(systemName:"chevron.right").foregroundStyle(.secondary)
                    }.tile()
                }.buttonStyle(.plain)
            }
        }
    }
    var library: some View {
        let matches = store.state.cards.filter { card in
            (deck == nil || card.deck == deck) && (!favourites || card.starred) &&
            (search.isEmpty || [card.deck,card.front,card.back].contains { $0.localizedCaseInsensitiveContains(search) })
        }
        return VStack(alignment:.leading,spacing:14) {
            HStack {
                Image(systemName:"magnifyingglass")
                TextField("Search cards and decks",text:$search).textFieldStyle(.plain)
                if !search.isEmpty { Button { search = "" } label:{ Image(systemName:"xmark.circle.fill") }.accessibilityLabel("Clear search") }
                Button { favourites.toggle() } label: { Image(systemName:favourites ? "star.fill" : "star") }.accessibilityLabel("Filter favourites")
            }.buttonStyle(.plain).padding(16).crystal()
            if let deck {
                Button { self.deck = nil } label: { Label("All decks",systemImage:"chevron.left") }
                Text(deck).font(.title2.bold())
            }
            HStack {
                Text("\(matches.count) cards").foregroundStyle(.secondary)
                Spacer()
                if !matches.isEmpty {
                    Button("Practise") { store.start(matches.shuffled()) }.buttonStyle(Press())
                }
            }
            if matches.isEmpty { Text("No matching cards.").padding(.vertical) }
            else if deck == nil && search.isEmpty && !favourites { deckList(matches,top:Int.max) }
            else {
                Text("Practice includes future cards. Ratings update their schedule.").font(.caption).foregroundStyle(.secondary)
                LazyVStack {
                    ForEach(Array(matches.prefix(limit))) { c in
                        Button { editor = c } label: {
                            VStack(alignment:.leading,spacing:7) {
                                Text(c.deck).font(.caption).foregroundStyle(.secondary)
                                Text((c.starred ? "★ " : "") + c.front).font(.headline).lineLimit(3)
                                Text(c.back).lineLimit(2).foregroundStyle(.secondary)
                            }.multilineTextAlignment(.leading).tile()
                        }.buttonStyle(.plain)
                    }
                    if matches.count > limit { Button("Show more") { limit += 40 } }
                }
            }
            imports
        }
    }
    var activity:some View {
        VStack(alignment:.leading,spacing:20) {
            Text("Last seven days").font(.title2.bold())
            Text("\(store.state.week.reduce(0,+)) reviews · \(store.state.streak) day streak").foregroundStyle(.secondary)
            HStack(alignment:.bottom,spacing:8) {
                ForEach(0..<7,id:\.self) { i in
                    let count = store.state.week[i]
                    let day = Calendar.current.date(byAdding:.day,value:i-6,to:Date()) ?? Date()
                    VStack {
                        Text("\(count)").font(.caption.bold())
                        RoundedRectangle(cornerRadius:9).fill(i == 6 ? iris : lagoon.opacity(0.68)).frame(height:6+120*CGFloat(count)/CGFloat(max(1,store.state.week.max() ?? 0)))
                        Text(day.formatted(.dateTime.weekday(.narrow))).font(.caption)
                    }.accessibilityElement(children:.combine)
                }
            }
            Stepper("Goal · \(goal) per day",value:$goal,in:5...250,step:5)
        }.tile()
    }
    var imports:some View {
        VStack(alignment:.leading,spacing:16) {
            Text("Bring your cards").font(.title2.bold())
            if FileManager.default.fileExists(atPath:backupURL.path) {
                Button("Preview Classic backup") { store.preview(backupURL) }.buttonStyle(Press(color:lagoon))
            }
            Button { picking = true } label: { Label("Import JSON or TSV",systemImage:"square.and.arrow.down") }
            Text("For TSV, put the question, answer and optional deck on each line, separated by tabs.").foregroundStyle(.secondary)
            if store.state.cards.isEmpty { Button("Try five starter cards") { store.starter() } }
        }.tile()
    }
    var preferences:some View {
        Group {
            ProviderSetup(store:store)
            imports
            VStack(alignment:.leading,spacing:16) {
                Text("Your library").font(.title2.bold())
                Text("Native cards stay on this device. Export to transfer them. Classic has separate schedules, sync, voice and media.").foregroundStyle(.secondary)
                Button("Export cards and review history") {
                    store.perform { store.document = BackupFile(try await store.db.backup()); store.exporting = true }
                }
                Button("Open Classic",action:classic)
                Button("Replay welcome guide") { guide = true }
            }.tile()
        }
    }
}
