import SwiftUI

extension Flash {
    func matches(_ query:String,now:Double) -> Bool {
        for token in query.split(separator:" ").map(String.init) {
            if token.hasPrefix("-"),token.count > 1 {
                if matches(String(token.dropFirst()),now:now) { return false }
            } else if token == "is:review" {
                if phase != 2 { return false }
            } else if token == "is:learn" {
                if phase != 1 && phase != 3 { return false }
            } else if token == "is:buried" {
                if (buriedUntil ?? 0) <= now { return false }
            } else if token == "is:marked" {
                if !starred { return false }
            } else if token.hasPrefix("deck:") {
                if !deck.localizedCaseInsensitiveContains(String(token.dropFirst(5))) { return false }
            } else if token.hasPrefix("tag:") {
                if !(tags ?? []).contains(where:{ $0.localizedCaseInsensitiveContains(String(token.dropFirst(4))) }) { return false }
            } else if token.hasPrefix("note:") {
                if !(layout?.name ?? kind.rawValue).localizedCaseInsensitiveContains(String(token.dropFirst(5))) { return false }
            } else if token == "is:suspended" {
                if suspended != true { return false }
            } else if token == "is:leech" {
                if (lapses ?? 0) < 8 { return false }
            } else if token == "is:due" {
                if due > now || phase == 0 { return false }
            } else if token == "is:new" {
                if phase != 0 { return false }
            } else if !([deck,front,back,source ?? ""]+Array((noteFields ?? [:]).values)).contains(where:{ $0.localizedCaseInsensitiveContains(token) }) { return false }
        }
        return true
    }
    func cell(_ column:String) -> String {
        switch column {
        case "Type": return layout?.name ?? kind.rawValue
        case "Deck": return deck.components(separatedBy:"::").last ?? deck
        case "Due": return phase == 0 ? "New" : Date(timeIntervalSince1970:due).formatted(date:.numeric,time:.omitted)
        case "Interval": return "\(days)d"
        case "Difficulty": return memory.map { String(format:"%.1f",$0.difficulty) } ?? "—"
        case "Reviews": return "\(memory?.reps ?? 0)"
        case "Lapses": return "\(lapses ?? 0)"
        case "Tags": return (tags ?? []).joined(separator:" ")
        case "Answer": return rendered(true)
        default: return (starred ? "★ " : "") + rendered(false)
        }
    }
    func numeric(_ column:String) -> Double? {
        switch column {
        case "Due": return due
        case "Interval": return Double(days)
        case "Difficulty": return memory?.difficulty ?? 0
        case "Reviews": return Double(memory?.reps ?? 0)
        case "Lapses": return Double(lapses ?? 0)
        default: return nil
        }
    }
}
extension Studio {
    var found:[Flash] {
        let now = Date().timeIntervalSince1970
        let values = store.state.cards.filter { c in
            (category == nil || category == c.category) && (deck == nil || c.belongs(to:deck ?? "")) &&
            (!favourites || c.starred) && (search.isEmpty || c.matches(search,now:now))
        }
        let cards:[Flash]
        if duplicates {
            let groups = Dictionary(grouping:values) { $0.rendered(false).clean.lowercased() }
            cards = groups.keys.sorted().flatMap { key -> [Flash] in
                let rows = groups[key] ?? []
                return rows.count > 1 ? rows : []
            }
        } else { cards = values }
        if sortBy.isEmpty { return cards }
        return cards.sorted { a,b in
            let (x,y) = reverseOrder ? (b,a) : (a,b)
            if let u = x.numeric(sortBy), let v = y.numeric(sortBy) { return u < v }
            return x.cell(sortBy).localizedStandardCompare(y.cell(sortBy)) == .orderedAscending
        }
    }
    var columns:[String] {
        browseNotes ? ["Question","Answer","Type","Tags"] : ["Question","Deck","Due","Interval","Difficulty","Reviews","Lapses"]
    }
    func colWidth(_ title:String) -> CGFloat {
        switch title {
        case "Question","Answer": return 230
        case "Deck","Tags": return 145
        case "Due": return 100
        default: return 86
        }
    }
    func browser(wide:Bool) -> some View {
        let cards = found
        return VStack(alignment:.leading,spacing:12) {
            HStack {
                Image(systemName:"magnifyingglass")
                TextField("Search: deck:Name tag:x is:due …",text:$search).focused($searching).textFieldStyle(.plain)
                    .onChange(of:search) { _ in limit = 150 }
                if !search.isEmpty {
                    Button { search = "" } label:{ Image(systemName:"xmark.circle.fill") }.accessibilityLabel("Clear")
                }
                Picker("View",selection:$browseNotes) {
                    Text("Cards").tag(false)
                    Text("Notes").tag(true)
                }.pickerStyle(.segmented).labelsHidden().frame(maxWidth:135)
            }.padding(10).modifier(Panel(radius:12))
            HStack {
                Menu {
                    Toggle("Duplicate questions",isOn:$duplicates)
                    Button("All cards") { duplicates = false; category = nil; deck = nil; favourites = false }
                    ForEach(stages.indices,id:\.self) { i in Button(stages[i]) { category = i } }
                    Menu("Decks") {
                        ForEach(store.rows) { row in Button(row.id) { deck = row.id } }
                    }
                } label:{ Image(systemName:"line.3.horizontal") }.fixedSize().accessibilityLabel("Filters")
                Text("\(cards.count) cards").font(.pop(12)).foregroundStyle(ink.muted)
                Button { favourites.toggle() } label:{ Image(systemName:favourites ? "star.fill" : "star") }.accessibilityLabel("Favourites")
                Spacer()
                BatchEditor(store:store,cards:cards).disabled(editing != nil || cards.isEmpty)
                Button("Custom study") { store.start(Array(cards.shuffled().prefix(20))) }.disabled(cards.isEmpty || editing != nil)
            }
            if deck != nil || category != nil {
                Button { deck = nil; category = nil } label:{
                    Label([deck,category.map { stages[$0] }].compactMap { $0 }.joined(separator:" · "),systemImage:"xmark.circle")
                }
            }
            HStack(alignment:.top,spacing:16) {
                ScrollView(.horizontal) {
                    LazyVStack(alignment:.leading,spacing:0) {
                        HStack(spacing:0) {
                            ForEach(columns,id:\.self) { title in
                                Button {
                                    reverseOrder = sortBy == title ? !reverseOrder : false
                                    sortBy = title
                                } label:{
                                    Text(title + (sortBy == title ? (reverseOrder ? " ↓" : " ↑") : "")).font(.pop(12,"Medium")).frame(width:colWidth(title),alignment:.leading)
                                }.buttonStyle(Tap())
                            }
                        }.padding(10).background(ink.panel)
                        ForEach(Array(cards.prefix(limit))) { card in
                            Button {
                                if wide { editing = card } else { editor = card }
                            } label:{
                                HStack(spacing:0) {
                                    ForEach(columns,id:\.self) { title in
                                        Text(card.cell(title)).lineLimit(1).font(.pop(12))
                                            .frame(width:colWidth(title)-8,alignment:.leading).padding(.trailing,8)
                                    }
                                }.padding(10).background(editing?.id == card.id ? iris.opacity(0.22) : Color.clear)
                            }.buttonStyle(Tap())
                            Divider()
                        }
                        if cards.count > limit { Button("Show more") { limit += 150 }.padding() }
                    }
                }.clipShape(RoundedRectangle(cornerRadius:12)).frame(maxWidth:.infinity)
                if wide, let editing {
                    EditCard(card:editing,store:store,inlineClose:{ self.editing = nil }).id(editing.id)
                        .frame(minWidth:300,maxWidth:350).frame(height:535).modifier(Panel(radius:14))
                }
            }
            if cards.isEmpty { Text("No matching cards.").foregroundStyle(ink.muted) }
            Text("Custom study includes future cards. Grading changes their schedule.").font(.pop(11)).foregroundStyle(ink.muted)
        }
    }
}

struct BatchEditor:View {
    @ObservedObject var store:StudyStore
    let cards:[Flash]
    @State private var showing = false
    @State private var action = "Add tag"
    @State private var field = ""
    @State private var confirm = false
    @State private var error = ""
    var needsText:Bool { ["Move to deck","Add tag","Remove tag"].contains(action) }
    var body:some View {
        Button { showing = true } label:{ Image(systemName:"square.stack.3d.up") }
            .accessibilityLabel("Edit matching cards").help("Edit matching cards")
            .sheet(isPresented:$showing) {
                VStack(alignment:.leading,spacing:16) {
                    Text("Edit \(cards.count) matching cards").font(.title2.bold())
                    Text("This applies to every result, including cards below the visible rows. Narrow your search first to change fewer cards.")
                    Picker("Action",selection:$action) {
                        ForEach(["Add tag","Remove tag","Move to deck","Suspend","Resume","Favourite","Unfavourite","Bury until tomorrow","Unbury"],id:\.self) { Text($0) }
                    }.onChange(of:action) { _ in field = "" }
                    if needsText { TextField(action == "Move to deck" ? "Deck name" : "Tag",text:$field).textFieldStyle(.roundedBorder) }
                    if !error.isEmpty { Text(error).foregroundStyle(.red) }
                    HStack {
                        Button("Cancel") { showing = false }
                        Spacer()
                        Button("Apply to all results") { confirm = true }.buttonStyle(Press())
                            .disabled(store.busy || (needsText && (field.clean.isEmpty || (action != "Move to deck" && field.clean.contains(where:\.isWhitespace)))))
                    }
                }.padding(24).frame(idealWidth:460,idealHeight:300)
                .confirmationDialog("\(action) · \(cards.count) cards?",isPresented:$confirm,titleVisibility:.visible) {
                    Button("Apply changes") { apply() }
                }
            }
    }
    func apply() {
        let name = field.clean
        let changes = cards.map { original -> Flash in
            var c = original
            switch action {
            case "Add tag": c.tags = Array(Set((c.tags ?? []) + [name])).sorted()
            case "Remove tag": c.tags?.removeAll { $0 == name }
            case "Move to deck": c.deck = name
            case "Suspend","Resume": c.suspended = action == "Suspend"
            case "Favourite","Unfavourite": c.starred = action == "Favourite"
            case "Bury until tomorrow": c.buriedUntil = StudyDay.start(StudyDay.key(Date())+1).timeIntervalSince1970
            default: c.buriedUntil = nil
            }
            return c
        }
        store.perform {
            do {
                try await store.db.replaceMatching(cards,with:changes)
                try await store.refresh()
                showing = false
            } catch { self.error = error.localizedDescription }
        }
    }
}
