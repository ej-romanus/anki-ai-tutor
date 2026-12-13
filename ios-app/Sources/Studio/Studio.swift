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
enum SectionID:String {
    case options = "Deck options", types = "Note types", appearance = "Appearance", transfer = "Import and export", sync = "Sync with Anki", filtered = "Filtered study", today = "Decks", decks = "Browse", progress = "Stats", settings = "Settings", profile = "Profile", reading = "Reading", mistakes = "Mistakes", exam = "Exam", history = "History"
}
extension Set where Element == String {
    init(stored:String) { self = (try? JSONDecoder().decode(Set<String>.self,from:Data(stored.utf8))) ?? [] }
    var stored:String { String(decoding:(try? JSONEncoder().encode(sorted())) ?? Data(),as:UTF8.self) }
}
struct DeckRow:Identifiable {
    var id:String
    var depth:Int
    var parent:String
    var children = false
    var total = 0
    var completed = 0
    var counts = [0,0,0]
    var name:String { id.components(separatedBy:"::").last ?? id }
}
@MainActor final class StudyStore: ObservableObject {
    let db:LibraryDB
    init(db:LibraryDB = LibraryDB()) { self.db = db }
    @Published var toolPage:CollectionPage?
    var toolDeck = ""
    var toolQueue = [String]()
    var toolPractice = false
    var toolEdit = ""
    @Published var state = LibraryState()
    @Published var due = [Flash]()
    @Published var rows = [DeckRow]()
    @Published var categories = [0,0,0,0,0]
    @Published var hidden = Set<String>(stored:UserDefaults.standard.string(forKey:"studio.hidden") ?? "") {
        didSet { UserDefaults.standard.set(hidden.stored,forKey:"studio.hidden") }
    }
    @Published var collapsed = Set<String>(stored:UserDefaults.standard.string(forKey:"studio.collapsed") ?? "") {
        didSet { UserDefaults.standard.set(collapsed.stored,forKey:"studio.collapsed") }
    }
    @Published var extra = Set<String>(stored:UserDefaults.standard.string(forKey:"studio.extra") ?? "") {
        didSet { UserDefaults.standard.set(extra.stored,forKey:"studio.extra") }
    }
    @Published var name = UserDefaults.standard.string(forKey:"studio.name") ?? "Student" {
        didSet { UserDefaults.standard.set(name,forKey:"studio.name") }
    }
    @Published var retention = (UserDefaults.standard.object(forKey:"studio.retention") as? Double) ?? 0.9 {
        didSet { UserDefaults.standard.set(retention,forKey:"studio.retention") }
    }
    @Published var newLimit = UserDefaults.standard.object(forKey:"studio.new") as? Int ?? 20 {
        didSet { UserDefaults.standard.set(newLimit,forKey:"studio.new"); updateDue() }
    }
    @Published var reviewLimit = UserDefaults.standard.object(forKey:"studio.reviews") as? Int ?? 200 {
        didSet { UserDefaults.standard.set(reviewLimit,forKey:"studio.reviews"); updateDue() }
    }
    static func storedPlans(_ key:String) -> [String:DeckPlan] {
        (try? JSONDecoder().decode([String:DeckPlan].self,from:UserDefaults.standard.data(forKey:key) ?? Data())) ?? [:]
    }
    @Published var plans = StudyStore.storedPlans("studio.plans") {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(plans),forKey:"studio.plans"); updateDue() }
    }
    @Published var presets = StudyStore.storedPlans("studio.presets") {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(presets),forKey:"studio.presets") }
    }
    func target(_ deck:String) -> Double { plans[deck]?.retention ?? retention }
    @Published var descriptions = UserDefaults.standard.dictionary(forKey:"studio.descriptions") as? [String:String] ?? [:] {
        didSet { UserDefaults.standard.set(descriptions,forKey:"studio.descriptions") }
    }
    @Published var priorities = UserDefaults.standard.dictionary(forKey:"studio.priorities") as? [String:Int] ?? [:] {
        didSet { UserDefaults.standard.set(priorities,forKey:"studio.priorities") }
    }
    @Published var examDays = UserDefaults.standard.dictionary(forKey:"studio.examDays") as? [String:Int] ?? [:] {
        didSet { UserDefaults.standard.set(examDays,forKey:"studio.examDays") }
    }
    @Published var specs = UserDefaults.standard.dictionary(forKey:"studio.specs") as? [String:String] ?? [:] {
        didSet { UserDefaults.standard.set(specs,forKey:"studio.specs") }
    }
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
    @Published var suggestion:Optimizer.Result?
    private var monthlyChecked = false
    func refresh() async throws {
        state = try await db.snapshot()
        if !monthlyChecked && UserDefaults.standard.bool(forKey:"study.monthly") {
            monthlyChecked = true
            let month = Calendar.current.dateComponents([.year,.month],from:Date())
            let key = (month.year ?? 0)*12+(month.month ?? 0)
            if UserDefaults.standard.integer(forKey:"study.fittedMonth") != key {
                let records = state.records
                Task {
                    let fit = await Task.detached(priority:.utility) { try? Optimizer.fit(records) }.value
                    if let fit {
                        suggestion = fit
                        UserDefaults.standard.set(key,forKey:"study.fittedMonth")
                        notice = "Monthly FSRS fit available in Settings."
                    }
                }
            }
        }
        updateDue()
    }
    @Published var session = [StudyRecord]()
    @Published var exam = false
    func saveReading(_ reading:Reading) {
        perform { try await self.db.keep(reading); try await self.refresh() }
    }
    func skip(_ card:Flash, suspend:Bool) {
        perform { [self] in
            var change = card
            if suspend { change.suspended = true }
            else { change.buriedUntil = StudyDay.start(StudyDay.key(Date())+1).timeIntervalSince1970 }
            try await db.save(change)
            queue.removeFirst()
            shownAt = Date()
        }
    }
    var shownAt = Date()
    var lastUpdate:Flash?
    func adjustLoad(_ card:Flash,_ delta:Int) {
        guard card.phase == 2 else { return }
        let day = StudyDay.key(Date(timeIntervalSince1970:card.due))
        state.loads[day,default:0] += delta
    }
    func isHidden(_ path:String) -> Bool {
        hidden.contains(path) || hidden.contains { path.hasPrefix($0+"::") }
    }
    var visibleDue:[Flash] { due.filter { !isHidden($0.deck) } }
    func updateDue() {
        let now = Date().timeIntervalSince1970
        var table = [String:DeckRow](), totals = [0,0,0,0,0]
        let available = DeckPlan.queue(state,visible:state.cards.filter { !isHidden($0.deck) },plans:plans,newLimit:newLimit,reviewLimit:reviewLimit,now:now)
        let ids = Set(available.map(\.id))
        func add(_ name:String, _ cards:[Flash]) {
            var path = ""
            let parts = name.components(separatedBy:"::")
            for (level,part) in parts.enumerated() {
                let parent = path
                path = level == 0 ? part : path+"::"+part
                if table[path] == nil { table[path] = DeckRow(id:path,depth:level,parent:parent) }
                if level+1 < parts.count { table[path]?.children = true }
                if !cards.isEmpty { table[path]?.completed += state.deckReviews[name] ?? 0 }
                for card in cards {
                    table[path]?.total += 1
                    if ids.contains(card.id) { table[path]?.counts[card.phase == 0 ? 0 : card.phase == 2 ? 2 : 1] += 1 }
                }
            }
        }
        for deck in extra { add(deck,[]) }
        for (deck,cards) in Dictionary(grouping:state.cards,by:\.deck) { add(deck,cards) }
        for card in state.cards where card.suspended != true { totals[card.category] += 1 }
        categories = totals
        rows = table.values.sorted { a,b in
            let x = a.id.components(separatedBy:"::"), y = b.id.components(separatedBy:"::")
            for (u,v) in zip(x,y) where u != v {
                let order = u.localizedStandardCompare(v)
                return order == .orderedSame ? u < v : order == .orderedAscending
            }
            return x.count < y.count
        }
        due = available
        #if os(iOS)
        updateReminders()
        #endif
    }
    #if os(iOS)
    func updateReminders() {
        let defaults = UserDefaults.standard
        guard defaults.bool(forKey:"studio.reminders") else { return }
        let today = StudyDay.key(Date())
        var buckets = Array(repeating:0,count:7)
        for card in state.cards where card.suspended != true && card.phase != 0 && !isHidden(card.deck) {
            let delta = StudyDay.key(Date(timeIntervalSince1970:max(card.due,card.buriedUntil ?? 0)))-today
            if (1...7).contains(delta) { buckets[delta-1] += 1 }
        }
        Reminders.shared.update(with:["dueNow":due.filter{$0.phase != 0}.count,"newNow":due.filter{$0.phase == 0}.count,
            "goal":defaults.object(forKey:"studio.goal") as? Int ?? 50,"streak":state.streak,"reviewsToday":state.today,"dueByDay":buckets])
    }
    #endif
    func perform(_ action:@escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do { try await action() }
            catch { self.error = error.localizedDescription }
        }
    }
    func start(_ cards:[Flash], practice:Bool = false) {
        session = []
        exam = practice
        queue = cards.filter { $0.suspended != true }
        shownAt = Date()
        completed = 0
        last = nil
        active = !queue.isEmpty
    }
    func rate(_ c:Flash,_ rating:Int, dialogue:Dialogue = Dialogue()) {
        guard queue.first?.id == c.id else { return }
        perform { [self] in
            let now = Date()
            if exam {
                session.append(StudyRecord(id:UUID().uuidString,cardID:c.id,date:now.timeIntervalSince1970,rating:rating,assisted:false,summary:"",repair:"",first:nil))
                queue.removeFirst(); completed += 1; return
            }
            let next = FSRS.choices(c,now:now,retention:target(c.deck),loads:state.loads,examDay:examDays[c.deck],plan:plans[c.deck])[rating].card
            let id = try await db.grade(c,rating,now:now,retention:target(c.deck),loads:state.loads,duration:now.timeIntervalSince(shownAt),dialogue:dialogue,examDay:examDays[c.deck],plan:plans[c.deck])
            session.append(StudyRecord(turns:dialogue.messages.isEmpty ? nil : dialogue.messages,confidence:dialogue.confidence,id:id,cardID:c.id,date:now.timeIntervalSince1970,rating:rating,assisted:dialogue.assisted,summary:dialogue.summary,repair:dialogue.repair,first:dialogue.first))
            adjustLoad(c,-1)
            adjustLoad(next,1)
            lastUpdate = next
            shownAt = Date()
            last = (c,id)
            queue.removeFirst()
            completed += 1
        }
    }
    func undo() {
        guard let (c,event) = last else { return }
        perform { [self] in
            try await db.undo(c,event:event)
            queue.insert(c,at:0)
            shownAt = Date()
            completed -= 1
            if !session.isEmpty { session.removeLast() }
            if let lastUpdate { adjustLoad(lastUpdate,-1) }
            adjustLoad(c,1)
            last = nil
        }
    }
    func preview(_ url:URL) { perform { self.batch = try await self.db.load(url) } }
    func merge(_ value:ImportBatch) {
        perform { [self] in
            let count = try await db.merge(value)
            if state.cards.isEmpty,let preferences = value.preferences {
                StudyPreferences.restore(preferences)
                let prefs = UserDefaults.standard
                plans = Self.storedPlans("studio.plans"); presets = Self.storedPlans("studio.presets")
                descriptions = prefs.dictionary(forKey:"studio.descriptions") as? [String:String] ?? descriptions
                examDays = prefs.dictionary(forKey:"studio.examDays") as? [String:Int] ?? examDays
                specs = prefs.dictionary(forKey:"studio.specs") as? [String:String] ?? specs
                priorities = prefs.dictionary(forKey:"studio.priorities") as? [String:Int] ?? priorities
                extra = Set<String>(stored:prefs.string(forKey:"studio.extra") ?? "")
                hidden = Set<String>(stored:prefs.string(forKey:"studio.hidden") ?? "")
                collapsed = Set<String>(stored:prefs.string(forKey:"studio.collapsed") ?? "")
                retention = prefs.object(forKey:"studio.retention") as? Double ?? retention
                newLimit = prefs.object(forKey:"studio.new") as? Int ?? newLimit
                reviewLimit = prefs.object(forKey:"studio.reviews") as? Int ?? reviewLimit
            }
            if let decks = value.decks {
                if state.cards.isEmpty {
                    collapsed = value.collapsed ?? []
                    hidden = value.hidden ?? []
                    if let profile = value.profile, !profile.isEmpty { name = profile }
                }
                extra.formUnion(decks)
            }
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
    @StateObject var store = StudyStore()
    @State var section = SectionID.today
    @AppStorage("studio.guide") private var seen = false
    @AppStorage("studio.goal") var goal = 50
    @AppStorage("studio.reminders") var useReminders = false
    @AppStorage("ReminderHour") var reminderHour = 17
    @State var guide = false
    @State var editor:Flash?
    @State var duplicates = false
    @State var picking = false
    @State var search = ""
    @State var deck:String?
    @State var favourites = false
    @State var limit = 150
    @State var editing:Flash?
    @State var browseNotes = false
    @State var reverseOrder = false
    @State var sortBy = ""
    @Environment(\.accessibilityReduceMotion) var reduced
    @Environment(\.colorScheme) var scheme
    @Environment(\.scenePhase) private var phase
    private let pulse = Timer.publish(every:30,on:.main,in:.common).autoconnect()
    private var backupURL: URL { dataDir.appendingPathComponent("backup-latest.json") }
    @State var selected:String?
    @State var showHidden = false
    @State var showMore = false
    @State var showSync = false
    @State var actionsPage = false
    @State var newDeck = false
    @State var newTask = false
    @State var entry = ""
    @State var category:Int?
    @State var importing = false
    @State var importAfterGuide = false
    @State var hover:String?
    @FocusState var searching:Bool
    @AppStorage("studio.tasks") var tasks = ""
    @AppStorage("studio.done") var done = ""
    @AppStorage("studio.palette") var paletteData = Data()
    @AppStorage("studio.theme") var theme = "System"
    @AppStorage("studio.avatar") var avatar = Data()
    var ink:Ink { Ink(scheme,palette:StudyTheme.decode(paletteData)) }
    var motion:Animation? { reduced ? nil : .easeInOut(duration:0.19) }
    var body:some View {
        GeometryReader { geo in
            let compact = geo.size.width <= 700
            HStack(spacing:0) {
                if !compact && !store.active && store.toolPage == nil {
                    sidebar.frame(width:264)
                    ink.line.frame(width:1)
                }
                VStack(spacing:0) {
                    if let page = store.toolPage {
                        CollectionTools(store:store,page:page)
                    } else if store.active {
                        ReviewRoom(store:store)
                    } else {
                        ScrollView {
                            VStack(alignment:.leading,spacing:18) {
                                if section != .today {
                                    HStack {
                                        Text(section.rawValue).font(.pop(24,"Bold"))
                                        Spacer()
                                        if section == .decks { Button("Add") { addCard() } }
                                    }
                                }
                                switch section {
                                case .options:
                                    if store.rows.isEmpty { Text("Create a deck before choosing its study options.") }
                                    ForEach(store.rows) { row in
                                        Text(row.id).font(.headline)
                                        DeckOptions(store:store,deck:row.id)
                                        DeckManager(store:store,path:row.id)
                                    }
                                case .filtered: FilteredStudy(store:store)
                                case .types: TypeDesk(store:store) { editor = $0 }
                                case .appearance: ThemeDesk(); CardStyle()
                                case .transfer: imports; ExportDesk(store:store)
                                case .sync: LinkDesk(store:store)
                                case .today:
                                    if let selected { overview(selected) }
                                    else { deckHome(compact:compact,stacked:geo.size.width < 990) }
                                case .decks: browser(wide:geo.size.width > 1070)
                                case .progress:
                                    DetailedStats(store:store)
                                    TutorReport(state:store.state)
                                    Preparation(store:store)
                                    Goal(state:store.state,goal:goal)
                                    ActivityCharts(state:store.state,stacked:geo.size.width < 990)
                                    activity
                                case .settings: preferences
                                case .profile: profile
                                case .reading: ReadingDesk(store:store)
                                case .mistakes: Mistakes(store:store,edit:{ editor = $0 })
                                case .exam:
                                    ExamDesk(store:store)
                                case .history: History(store:store)
                                }
                            }.padding(.horizontal,compact ? 14 : 40).padding(.vertical,compact ? 16 : 31)
                                .frame(maxWidth:1250).frame(maxWidth:.infinity).id(section.rawValue+(selected ?? ""))
                        }
                        if compact { mobileNav }
                    }
                }.frame(maxWidth:.infinity,maxHeight:.infinity)
            }.background { if section == .today && !store.active { Wallpaper() } }.background(ink.canvas.ignoresSafeArea())
            .overlay(alignment:.topTrailing) { if store.busy { ProgressView().controlSize(.small).padding() } }
        }
        .font(.pop(14)).foregroundStyle(ink.fg).tint(ink.link)
        .preferredColorScheme(theme == "System" ? nil : theme == "Dark" ? .dark : .light)
        .tint(ink.link)
        .animation(reduced ? nil : .easeInOut(duration:0.23),value:section)
        .animation(reduced ? nil : .easeInOut(duration:0.23),value:store.active)
        .task { guide = !seen; store.perform { try await store.refresh() } }
        .onChange(of:store.active) { active in
            if !active {
                store.perform { try await store.refresh() }
                if store.queue.isEmpty { go(.today) }
            }
        }
        .onReceive(pulse) { _ in
            guard !store.active else { return }
            if StudyDay.key(lastTick) != StudyDay.key(Date()) { store.perform { try await store.refresh() } }
            else if store.state.cards.contains(where:{ $0.due > lastTick.timeIntervalSince1970 && $0.due <= Date().timeIntervalSince1970 }) { store.updateDue() }
            lastTick = Date()
        }
        .onChange(of:phase) { state in if state == .active && !store.active { store.perform { try await store.refresh() } }
            #if os(iOS)
            if state == .background && useReminders && store.active {
                Task { try? await store.refresh() }
            }
            #endif
        }
        .sheet(isPresented:$showMore) { moreSheet }
        .alert("New deck",isPresented:$newDeck) {
            TextField("Name a deck…",text:$entry)
            Button("Create") { store.extra.insert(entry.clean); store.updateDue(); go(.today) }.disabled(entry.clean.isEmpty)
            Button("Cancel",role:.cancel) {}
        } message: { Text("Use :: between a deck and a sub-deck.") }
        .alert("Add task",isPresented:$newTask) {
            TextField("Task",text:$entry)
            Button("Add") { tasks = Set<String>(stored:tasks).union([entry.clean]).stored }.disabled(entry.clean.isEmpty)
            Button("Cancel",role:.cancel) {}
        }
        .confirmationDialog("Import file",isPresented:$importing,titleVisibility:.visible) {
            if FileManager.default.fileExists(atPath:backupURL.path) {
                Button("Preview Classic backup") { store.preview(backupURL) }
            }
            Button("Choose backup, TSV or Anki package") { picking = true }
            Button("Import and export") { go(.transfer) }
        }
        .confirmationDialog("Sync",isPresented:$showSync,titleVisibility:.visible) {
            Button("Export native backup") { export() }
            Button("Import backup") { picking = true }
            Button("AnkiConnect") { go(.sync) }
        } message: { Text("Preview changes before syncing.") }
        .sheet(isPresented:$guide,onDismiss:{
            if importAfterGuide { importAfterGuide = false; store.preview(backupURL) }
        }) {
            Guide(hasBackup:FileManager.default.fileExists(atPath:backupURL.path),openBackup:{
                seen = true; importAfterGuide = true; guide = false
            }) { sample in
                seen = true; guide = false
                if sample { store.starter() }
            }.interactiveDismissDisabled()
        }
        .sheet(item:$editor) { card in EditCard(card:card,store:store) }
        .fileImporter(isPresented:$picking,allowedContentTypes:[.json,.plainText,.tabSeparatedText,.commaSeparatedText]+["apkg","colpkg"].compactMap { UTType(filenameExtension:$0) }) { result in
            do { store.preview(try result.get()) } catch { store.error = error.localizedDescription }
        }
        .fileExporter(isPresented:$store.exporting,document:store.document,contentType:.json,defaultFilename:"Socrates Library") {
            if case .failure(let e) = $0 { store.error = e.localizedDescription }
        }
        .alert("Import cards?",isPresented:Binding(get:{store.batch != nil},set:{ if !$0 { store.batch = nil } }),presenting:store.batch) { batch in
            Button("Import") { store.merge(batch) }
            Button("Cancel",role:.cancel) {}
        } message: { batch in
            Text("\(batch.cards.count) cards found. \(batch.skipped) unsupported. \(batch.cards.filter { $0.suspended == true }.count) suspended, including missing media. Existing cards stay unchanged. Native backups restore study settings into an empty library.")
        }
        .alert(store.error == nil ? "Socrates" : "Couldn’t finish",isPresented:Binding(get:{store.error != nil || store.notice != nil},set:{ _ in store.error = nil; store.notice = nil })) {
            Button("OK") {}
        } message: { Text(store.error ?? store.notice ?? "") }
    }
    @State var lastTick = Date()
    func export() {
        store.perform { store.document = BackupFile(try await store.db.backup()); store.exporting = true }
    }
    func addCard() { showMore = false
        editor = Flash(deck:selected ?? deck ?? "Default",front:"",back:"")
    }
    func go(_ page:SectionID, filter:Int? = nil) {
        showMore = false
        duplicates = false; category = filter; section = page; selected = nil; deck = nil; search = ""; favourites = false; limit = 150; editing = nil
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
            Button { picking = true } label: { Label("Import JSON, CSV, TSV, APKG or COLPKG",systemImage:"square.and.arrow.down") }
            Text("CSV and TSV use question, answer, optional deck and space-separated tags.").foregroundStyle(.secondary)
            if store.state.cards.isEmpty { Button("Try five starter cards") { store.starter() } }
        }.tile()
    }
    var preferences:some View {
        Group {
            VStack(alignment:.leading,spacing:16) {
                Picker("Appearance",selection:$theme) { ForEach(["System","Light","Dark"],id:\.self) { Text($0) } }
                Stepper("Daily goal · \(goal) reviews",value:$goal,in:5...500,step:5)
                Text("FSRS-6 · Desired retention \(Int((store.retention*100).rounded()))%").font(.pop(14,"Bold"))
                Slider(value:$store.retention,in:0.7...0.99,step:0.01)
                Stepper("New cards per day · \(store.newLimit)",value:$store.newLimit,in:0...500)
                Stepper("Review limit · \(store.reviewLimit)",value:$store.reviewLimit,in:1...5000,step:5)
                #if os(iOS)
                Toggle("Use native study reminders",isOn:$useReminders).onChange(of:useReminders) { enabled in
                    if enabled {
                        Reminders.shared.askPermissionOnce { store.updateReminders() }
                    } else { Reminders.shared.update(with:[:]) }
                }
                if useReminders {
                    Stepper("Reminder hour · \(reminderHour):00",value:$reminderHour,in:0...23)
                        .onChange(of:reminderHour) { _ in store.updateReminders() }
                }
                #endif
                Text("Learning steps 1m, 10m  ·  Relearning 10m  ·  Next day starts at 4 am").font(.pop(12)).foregroundStyle(ink.muted)
            }.tile()
            FitSettings(store:store)
            ThemeDesk()
            CardStyle()
            fullMenu
            toolsMenu
            ProviderSetup(store:store)
            imports
            VStack(alignment:.leading,spacing:16) {
                Text("Your library").font(.title2.bold())
                Text("All study tools uses this library. The original Classic library remains separate.").foregroundStyle(.secondary)
                Button("Export cards and review history") {
                    store.perform { store.document = BackupFile(try await store.db.backup()); store.exporting = true }
                }
                Button("Open 2.5 compatibility tools") { openTools(.home) }
                Button("Open original Classic library",action:classic)
                Button("Replay welcome guide") { guide = true }
            }.tile()
        }
    }
}
