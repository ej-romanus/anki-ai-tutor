import SwiftUI
import ImageIO
import PhotosUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

struct Avatar:View {
    let data:Data
    let name:String
    var body:some View {
        ZStack {
            Circle().fill(iris.opacity(0.18))
            Text(name.prefix(2).uppercased()).font(.pop(13,"Bold"))
            #if os(macOS)
            if let image = NSImage(data:data) { Image(nsImage:image).resizable().scaledToFill() }
            #else
            if let image = UIImage(data:data) { Image(uiImage:image).resizable().scaledToFill() }
            #endif
        }.frame(width:34,height:34).clipShape(Circle()).padding(3)
            .overlay(Circle().stroke(Color.secondary.opacity(0.27),lineWidth:2))
            .overlay(Circle().trim(from:0,to:0.02).stroke(iris,lineWidth:2).rotationEffect(.degrees(-90)))
    }
}
struct ProfilePicture:View {
    @Binding var avatar:Data
    let name:String
    @State var item:PhotosPickerItem?
    @State var failed = false
    var body:some View {
        PhotosPicker(selection:$item,matching:.images) {
            HStack { Avatar(data:avatar,name:name); Text("Choose photo") }
        }.buttonStyle(Tap()).onChange(of:item) { value in
            Task {
                if let bytes = try? await value?.loadTransferable(type:Data.self),
                   let src = CGImageSourceCreateWithData(bytes as CFData,nil) {
                    let opts:[CFString:Any] = [kCGImageSourceThumbnailMaxPixelSize:256,kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true]
                    if let cg = CGImageSourceCreateThumbnailAtIndex(src,0,opts as CFDictionary) {
                        #if os(macOS)
                        avatar = NSBitmapImageRep(cgImage:cg).representation(using:.png,properties:[:]) ?? Data()
                        #else
                        avatar = UIImage(cgImage:cg).pngData() ?? Data()
                        #endif
                        return
                    }
                }
                failed = true
            }
        }.alert("Unable to load photo",isPresented:$failed) { Button("OK") {} }
    }
}

extension Studio {
    var profile:some View {
        VStack(alignment:.leading,spacing:20) {
            ProfilePicture(avatar:$avatar,name:store.name)
            TextField("Name",text:$store.name).textFieldStyle(.roundedBorder)
            Goal(state:store.state,goal:goal)
            activity
        }
    }
    var profileButton:some View {
        Button { go(.profile) } label:{
            HStack(spacing:10) {
                Avatar(data:avatar,name:store.name)
                VStack(alignment:.leading,spacing:1) {
                    Text(store.name).font(.pop(14,"Bold"))
                    Text("Level \(1+store.state.counts.values.reduce(0,+)/100)").font(.pop(11)).foregroundStyle(ink.muted)
                }
                Spacer()
                Image(systemName:"chevron.right").font(.system(size:11,weight:.semibold)).foregroundStyle(ink.muted)
            }.padding(.horizontal,5)
        }.buttonStyle(Tap()).accessibilityLabel("Your profile")
    }
    var sidebar:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:0) {
                profileButton
                Button { if !store.visibleDue.isEmpty { store.start(store.visibleDue) } } label:{
                    VStack(alignment:.leading,spacing:0) {
                        Caption("Due today")
                        HStack(alignment:.firstTextBaseline,spacing:6) {
                            Text(store.visibleDue.count,format:.number).font(.pop(40,"Bold")).monospacedDigit()
                            Text(store.visibleDue.count == 1 ? "card" : "cards").font(.pop(14,"Medium")).foregroundStyle(ink.muted)
                        }
                    }.frame(maxWidth:.infinity,alignment:.leading)
                }.buttonStyle(Tap()).padding(.top,20).padding(.leading,4).padding(.bottom,6)
                Divider()
                Button {
                    go(.decks)
                    DispatchQueue.main.async { searching = true }
                } label:{
                    Label("Search anything…",systemImage:"magnifyingglass").font(.pop(12,"Medium"))
                        .foregroundStyle(ink.muted).padding(.horizontal,12).frame(maxWidth:.infinity,minHeight:32,alignment:.leading)
                        .background(ink.fg.opacity(0.012),in:RoundedRectangle(cornerRadius:8))
                }.buttonStyle(Tap()).keyboardShortcut("k").padding(.vertical,15)
                actionGrid
                toolsMenu
                fullMenu
                Divider()
                tasksBlock
                Divider()
                breakdown
                Divider()
                miniProgress
                Divider()
                HStack {
                    sideItem("Sync","arrow.triangle.2.circlepath") { showMore = false; showSync = true }
                    sideItem("Settings","gearshape.fill",.settings) { go(.settings) }
                }.padding(.vertical,15)
            }.padding(.horizontal,18).padding(.vertical,24)
        }
    }
    var actionGrid:some View {
        VStack(spacing:0) {
            Grid(alignment:.leading,horizontalSpacing:7,verticalSpacing:3) {
                if !actionsPage {
                    GridRow {
                        sideItem("Decks","square.3.layers.3d",.today) { go(.today) }
                        sideItem("Add","plus.circle.fill") { addCard() }
                    }
                    GridRow {
                        sideItem("Browse","magnifyingglass",.decks) { go(.decks) }
                        sideItem("Stats","chart.bar.xaxis",.progress) { go(.progress) }
                    }
                    GridRow {
                        sideItem("New deck","folder.badge.plus") { showMore = false; entry = ""; newDeck = true }
                        sideItem("Import file","doc.badge.arrow.up.fill") { showMore = false; importing = true }
                    }
                } else {
                    GridRow {
                        sideItem("Inbox","tray.fill") { go(.reading) }
                        sideItem("Warm up","sunrise.fill") { warmup() }
                    }
                    GridRow {
                        sideItem("Today","calendar") { studyToday() }
                        sideItem("Cool-Down","moon.fill") { go(.mistakes) }
                    }
                    GridRow {
                        sideItem("Sync","arrow.triangle.2.circlepath") { showMore = false; showSync = true }
                        sideItem("Settings","gearshape.fill") { go(.settings) }
                    }
                }
            }.frame(minHeight:108)
            HStack(spacing:0) {
                ForEach([false,true],id:\.self) { page in
                    Button { withAnimation(motion) { actionsPage = page } } label:{
                        Capsule().fill(ink.muted.opacity(actionsPage == page ? 0.95 : 0.4))
                            .frame(width:actionsPage == page ? 14 : 6,height:6).frame(width:23,height:34)
                    }.buttonStyle(Tap()).accessibilityLabel(page ? "Ready to go" : "Actions")
                }
            }.padding(.bottom,3)
        }
    }
    func warmup() { showMore = false
        let cards = store.visibleDue
        if cards.isEmpty { store.notice = "Nothing due right now." } else { store.start(Array(cards.prefix(5))) }
    }
    func studyToday() { showMore = false
        if store.visibleDue.isEmpty { store.notice = "No reviews left today." } else { store.start(store.visibleDue) }
    }
    func sideItem(_ title:String,_ symbol:String,_ tab:SectionID? = nil, action:@escaping ()->Void) -> some View {
        Button(action:action) {
            HStack(spacing:7) {
                Image(systemName:symbol).font(.system(size:13,weight:.semibold)).frame(width:15)
                Text(title).font(.pop(12,"Medium")).lineLimit(1).minimumScaleFactor(0.8)
            }.foregroundStyle(ink.muted).padding(.horizontal,7).frame(maxWidth:.infinity,minHeight:34,alignment:.leading)
                .background(tab == section || hover == title ? ink.hover : Color.clear,in:RoundedRectangle(cornerRadius:7))
        }.buttonStyle(Tap()).onHover { hover = $0 ? title : nil }
    }
    var tasksBlock:some View {
        let items = Set<String>(stored:tasks).sorted()
        let marked = Set<String>(stored:done)
        return VStack(alignment:.leading,spacing:15) {
            HStack {
                Caption("Tasks")
                Spacer()
                Button { showMore = false; entry = ""; newTask = true } label:{ Image(systemName:"plus").frame(width:24,height:28) }.buttonStyle(Tap()).accessibilityLabel("Add task")
            }
            if items.isEmpty { Text("No tasks yet.").font(.pop(11,"Medium")) }
            ForEach(items,id:\.self) { task in
                HStack {
                    Button {
                        var set = marked
                        if !set.insert(task).inserted { set.remove(task) }
                        done = set.stored
                    } label:{
                        Label(task,systemImage:marked.contains(task) ? "checkmark.circle.fill" : "circle").strikethrough(marked.contains(task))
                    }
                    Spacer()
                    Button {
                        tasks = Set(items).subtracting([task]).stored
                        done = marked.subtracting([task]).stored
                    } label:{ Image(systemName:"xmark") }.accessibilityLabel("Remove task")
                }.buttonStyle(Tap()).font(.pop(12))
            }
        }.foregroundStyle(ink.muted).padding(.horizontal,6).padding(.vertical,18)
    }
    var breakdown:some View {
        VStack(alignment:.leading,spacing:13) {
            Caption("Active cards")
            HStack(spacing:14) {
                ZStack {
                    Circle().stroke(ink.line,lineWidth:9)
                    ForEach(stages.indices,id:\.self) { i in
                        let count = CGFloat(max(1,store.state.cards.count))
                        let prior = store.categories.prefix(i).reduce(0,+)
                        Circle().trim(from:CGFloat(prior)/count,to:CGFloat(prior+store.categories[i])/count)
                            .stroke(cardColors[i],lineWidth:9).rotationEffect(.degrees(-90))
                    }
                    Text(store.state.cards.count,format:.number).font(.pop(16,"Bold")).lineLimit(1).minimumScaleFactor(0.6).padding(5)
                }.frame(width:59,height:59).padding(5)
                VStack(spacing:1) {
                    ForEach(stages.indices,id:\.self) { i in
                        Button { go(.decks,filter:i) } label:{
                            HStack(spacing:6) {
                                RoundedRectangle(cornerRadius:2).fill(cardColors[i]).frame(width:8,height:8)
                                Text(stages[i]).font(.pop(11,"Medium")).foregroundStyle(ink.muted)
                                Spacer(minLength:1)
                                Text(store.categories[i],format:.number).font(.pop(11,"Bold"))
                            }.lineLimit(1).minimumScaleFactor(0.8)
                        }.buttonStyle(Tap())
                    }
                }
            }
        }.padding(.vertical,19).padding(.horizontal,5)
    }
    var miniProgress:some View {
        let counts = (0..<14).reversed().map { store.state.counts[$0] ?? 0 }
        return VStack(spacing:6) {
            HStack { Caption("Progress"); Spacer(); Text("\(store.state.streak)d streak").font(.pop(9,"Bold")).foregroundStyle(iris) }
            HStack(alignment:.bottom,spacing:3) {
                ForEach(counts.indices,id:\.self) { i in
                    RoundedRectangle(cornerRadius:2).fill(counts[i] == 0 ? ink.line : iris)
                        .frame(height:3+62*CGFloat(counts[i])/CGFloat(max(1,counts.max() ?? 0)))
                }
            }.frame(height:68,alignment:.bottom)
            HStack { Text("14 DAYS AGO"); Spacer(); Text("TODAY") }.font(.pop(8,"Bold")).foregroundStyle(ink.muted)
        }.padding(.horizontal,6).padding(.vertical,18)
    }
    func navButton(_ text:String,_ icon:String,_ tab:SectionID?, action:@escaping ()->Void) -> some View {
        Button(action:action) {
            VStack(spacing:4) {
                Image(systemName:icon).font(.system(size:17,weight:.medium))
                Text(text).font(.pop(10,"Medium"))
            }.foregroundStyle(section == tab ? ink.link : ink.muted).frame(maxWidth:.infinity,minHeight:54)
                .background(section == tab ? ink.hover : Color.clear,in:Capsule())
        }.buttonStyle(Tap())
    }
    var mobileNav:some View {
        HStack(spacing:0) {
            navButton("Decks","square.3.layers.3d",.today) { go(.today) }
            navButton("Add","plus.circle.fill",nil) { addCard() }
            navButton("Browse","magnifyingglass",.decks) { go(.decks) }
            navButton("Stats","chart.bar.xaxis",.progress) { go(.progress) }
            navButton("More","ellipsis",.settings) { showMore = true }
        }.padding(4).crystal(32).padding(.horizontal,10).padding(.bottom,6)
    }
    var moreSheet:some View {
        ScrollView {
            VStack(spacing:15) {
                profileButton
                actionGrid
                toolsMenu
                fullMenu
                HStack {
                    sideItem("Settings","gearshape") { go(.settings) }
                    sideItem("Sync","arrow.triangle.2.circlepath") { showMore = false; showSync = true }
                }
                Divider(); tasksBlock; Divider(); breakdown; miniProgress
            }.padding(24)
        }.frame(idealWidth:370,idealHeight:620).background(ink.canvas).foregroundStyle(ink.fg)
        .presentationDragIndicator(.visible)
    }
}

extension Studio {
    var visibleRows:[DeckRow] {
        var closed = Set<String>()
        return store.rows.filter { row in
            let omit = closed.contains(row.parent) || (!showHidden && store.hidden.contains(row.id))
            if omit || store.collapsed.contains(row.id) { closed.insert(row.id) }
            return !omit
        }
    }
    func deckHome(compact:Bool,stacked:Bool) -> some View {
        let small = compact || stacked
        let rows = visibleRows
        return VStack(spacing:0) {
            if !store.visibleDue.isEmpty { DailyPlan(store:store) }
            if compact {
                HStack {
                    profileButton
                    Button { studyToday() } label:{ Text("\(store.visibleDue.count) due today").font(.pop(13,"Medium")) }.buttonStyle(Tap())
                }.padding(.bottom,14)
            }
            HStack(spacing:0) {
                Caption("Deck").padding(.leading,small ? 6 : 34)
                Spacer(minLength:0)
                if !small { Caption("Progress").frame(width:104,alignment:.leading) }
                ForEach(["New","Learn","Due"],id:\.self) { title in
                    Caption(title).lineLimit(1).minimumScaleFactor(0.75).frame(width:small ? 46 : 88)
                }
            }.padding(.trailing,small ? 0 : 8).frame(height:27)
            Divider()
            LazyVStack(spacing:0) {
                ForEach(rows) { row in
                    deckRow(row,small:small).transition(.opacity.combined(with:.offset(y:reduced ? 0 : -4)))
                }
            }
            if store.rows.isEmpty {
                VStack(spacing:12) {
                    Text("No decks yet").font(.pop(17,"Medium"))
                    HStack {
                        Button("Add") { addCard() }
                        Button("Import file") { showMore = false; importing = true }
                        Button("Try starter cards") { store.starter() }
                    }
                }.padding(.vertical,30)
            }
            if !store.hidden.isEmpty {
                Button(showHidden ? "Hide hidden decks" : "Show \(store.hidden.count) hidden decks") {
                    withAnimation(motion) { showHidden.toggle() }
                }.buttonStyle(Tap()).font(.pop(13)).foregroundStyle(ink.muted).padding(.top,17).padding(.bottom,8)
            }
            Button { go(.progress) } label:{ Goal(state:store.state,goal:goal) }.buttonStyle(Tap()).padding(.top,5)
            ActivityCharts(state:store.state,stacked:stacked).padding(.top,compact ? 18 : 54)
        }
    }
    func deckRow(_ row:DeckRow,small:Bool) -> some View {
        HStack(spacing:0) {
            Button {
                withAnimation(motion) {
                    if !store.collapsed.insert(row.id).inserted { store.collapsed.remove(row.id) }
                }
            } label:{
                Image(systemName:"chevron.right").font(.system(size:10,weight:.bold))
                    .rotationEffect(.degrees(store.collapsed.contains(row.id) ? 0 : 90))
                    .frame(width:small ? 22 : 28,height:40)
            }.buttonStyle(Tap()).disabled(!row.children).opacity(row.children ? 1 : 0)
                .accessibilityLabel(store.collapsed.contains(row.id) ? "Expand sub-decks" : "Collapse sub-decks")
            Button { withAnimation(motion) { selected = row.id } } label:{
                HStack(spacing:0) {
                    if !small { Image(systemName:"rectangle.portrait.on.rectangle.portrait").rotationEffect(.degrees(13)).font(.system(size:14)).foregroundStyle(ink.muted).frame(width:18).padding(.trailing,13) }
                    Text(row.name).font(.pop(small ? 13 : row.depth == 0 ? 16 : 15)).fontWeight(.regular).lineLimit(small ? 3 : 2)
                        .foregroundStyle(row.depth == 0 ? ink.fg : ink.muted).multilineTextAlignment(.leading)
                    Spacer(minLength:3)
                    if !small {
                        Capsule().fill(ink.fg.opacity(0.2)).frame(width:70,height:4).overlay(alignment:.leading) {
                            Capsule().fill(iris).frame(width:70*CGFloat(row.completed)/CGFloat(max(1,row.completed+row.counts.reduce(0,+))))
                        }.frame(width:104,alignment:.leading)
                    }
                    ForEach(0...2,id:\.self) { i in
                        Text(row.counts[i] > 0 ? String(row.counts[i]) : "").font(.pop(13,"Medium"))
                            .foregroundStyle([ink.link,Color(rgb:0xd96868),Color(rgb:0x4ab66e)][i])
                            .frame(width:small ? 46 : 88)
                    }
                }.frame(minHeight:row.depth == 0 ? 48 : 41)
            }.buttonStyle(Tap())
        }.padding(.leading,(small ? 0 : 4)+min(CGFloat(row.depth),small ? 3 : 7)*(small ? 10 : 24))
            .padding(.trailing,small ? 0 : 8)
            .background(hover == row.id ? ink.hover : Color.clear,in:RoundedRectangle(cornerRadius:9))
            .onHover { hover = $0 ? row.id : nil }
            .contextMenu {
                Button("Add card") { editor = Flash(deck:row.id,front:"",back:"") }
                Button("Browse") { go(.decks); deck = row.id }
                Button(store.hidden.contains(row.id) ? "Unhide deck" : "Hide deck") {
                    if !store.hidden.insert(row.id).inserted { store.hidden.remove(row.id) }
                    store.updateDue()
                }
            }
    }
    func overview(_ path:String) -> some View {
        let due = store.due.filter { $0.belongs(to:path) }
        let cards = store.state.cards.filter { $0.belongs(to:path) }
        let counts = store.rows.first { $0.id == path }?.counts ?? [0,0,0]
        return VStack(spacing:24) {
            HStack {
                Button { selected = nil } label:{ Label("Decks",systemImage:"chevron.left") }
                Spacer()
                Button("Browse") { go(.decks); deck = path }
                Button("Add") { addCard() }
            }.buttonStyle(Tap()).foregroundStyle(ink.link)
            Text(path.components(separatedBy:"::").last ?? path).font(.pop(24,"Bold")).multilineTextAlignment(.center).padding(.top,45)
            if let text = store.descriptions[path],!text.isEmpty { Text(text).foregroundStyle(ink.muted) }
            if !due.isEmpty {
                VStack(spacing:8) {
                    ForEach(0...2,id:\.self) { i in
                        HStack {
                            Text(["New","Learning","To Review"][i])
                            Spacer()
                            Text("\(counts[i])").foregroundStyle([ink.link,Color.red,Color.green][i])
                        }
                    }
                }.frame(maxWidth:250)
                Button("Study Now") { store.start(due) }.buttonStyle(Press()).keyboardShortcut(.space,modifiers:[])
            } else {
                Text(cards.isEmpty ? "No cards in this deck." : "No reviews on this deck today.").font(.pop(16))
                if let time = cards.map(\.due).min(), time > Date().timeIntervalSince1970 {
                    Text("Next card " + Date(timeIntervalSince1970:time).formatted(date:.abbreviated,time:.shortened)).foregroundStyle(ink.muted)
                }
            }
            DeckOptions(store:store,deck:path).id(path)
            if !cards.isEmpty {
                Button("Custom study") { go(.decks); deck = path }
            }
        }.frame(maxWidth:.infinity)
    }
}

struct DeckOptions:View {
    @ObservedObject var store:StudyStore
    let deck:String
    @State private var draft:DeckPlan
    @State private var name = ""
    init(store:StudyStore,deck:String) {
        self.store = store; self.deck = deck
        _draft = State(initialValue:store.plans[deck] ?? DeckPlan(fresh:store.newLimit,reviews:store.reviewLimit,retention:store.retention))
    }
    var body:some View {
        DisclosureGroup("Deck options") {
            VStack(alignment:.leading,spacing:14) {
                Text("Applies to cards directly in this deck. Library limits still apply.").font(.caption)
                AdvancedPlan(draft:$draft)
                Stepper("New per day · \(draft.fresh)",value:$draft.fresh,in:0...9999)
                Stepper("Reviews per day · \(draft.reviews)",value:$draft.reviews,in:0...9999)
                Toggle("Separate siblings across study days",isOn:$draft.separate)
                Stepper("Learn ahead · \(draft.ahead) min",value:$draft.ahead,in:0...60,step:5)
                Text("Desired retention · \(Int((draft.retention*100).rounded()))%")
                Slider(value:$draft.retention,in:0.7...0.99,step:0.01)
                HStack {
                    TextField("Preset name",text:$name).textFieldStyle(.roundedBorder)
                    Button("Save preset") { store.presets[name.clean] = draft }.disabled(name.clean.isEmpty || !draft.valid)
                    Menu("Load") {
                        ForEach(store.presets.keys.sorted(),id:\.self) { key in
                            Button(key) { if let plan = store.presets[key] { draft = plan; name = key } }
                        }
                    }.disabled(store.presets.isEmpty)
                }
                HStack {
                    Button("Apply to deck") { store.plans[deck] = draft }.buttonStyle(Press()).disabled(!draft.valid)
                    Button("Use defaults") {
                        store.plans[deck] = nil
                        draft = DeckPlan(fresh:store.newLimit,reviews:store.reviewLimit,retention:store.retention)
                    }
                }
                if store.plans[deck] == draft { Text("Applied to this deck").font(.caption) }
            }.padding(.top,12)
        }.tile()
    }
}

struct AdvancedPlan:View {
    @Binding var draft:DeckPlan
    var body:some View {
        DisclosureGroup("Steps, limits and automatic actions") {
            VStack(alignment:.leading,spacing:12) {
                Text("Learning steps in minutes").font(.caption)
                TextField("1 10",text:Binding(get:{draft.learning ?? "1 10"},set:{draft.learning = $0}))
                Text("Relearning steps in minutes").font(.caption)
                TextField("10",text:Binding(get:{draft.relearning ?? "10"},set:{draft.relearning = $0}))
                if !draft.valid { Text("Use up to 20 whole-minute steps from 1 to 1440. Leave blank for no steps.").foregroundStyle(.red) }
                Stepper("Maximum interval · \(draft.maximum ?? 36500) days",value:Binding(get:{draft.maximum ?? 36500},set:{draft.maximum = $0}),in:1...36500)
                TextField("Maximum days",value:Binding(get:{draft.maximum ?? 36500},set:{draft.maximum = min(36500,max(1,$0))}),format:.number)
                Stepper("Leech threshold · \(draft.leech ?? 8)",value:Binding(get:{draft.leech ?? 8},set:{draft.leech = $0}),in:1...100)
                Toggle("Suspend leeches",isOn:Binding(get:{draft.suspendLeech ?? false},set:{draft.suspendLeech = $0}))
                Picker("Review order",selection:Binding(get:{draft.order ?? "Due"},set:{draft.order = $0})) {
                    ForEach(["Due","Difficulty","Interval","Shuffle"],id:\.self) { Text($0) }
                }
                Toggle("Show review timer",isOn:Binding(get:{draft.timer ?? false},set:{draft.timer = $0}))
                Stepper("Auto reveal · \(draft.reveal ?? 0) seconds",value:Binding(get:{draft.reveal ?? 0},set:{draft.reveal = $0}),in:0...300,step:5)
                Text("Zero turns off automatic reveal. Revealing never records a grade.").font(.caption)
            }.textFieldStyle(.roundedBorder)
        }
    }
}
