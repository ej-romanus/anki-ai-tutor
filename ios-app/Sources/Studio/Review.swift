import SwiftUI

struct EditCard:View {
    @State var card:Flash
    @ObservedObject var store:StudyStore
    var inlineClose:(()->Void)? = nil
    @Environment(\.dismiss) var dismiss
    func close() { if let inlineClose { inlineClose() } else { dismiss() } }
    @State private var deleting = false
    @State private var failure:String?
    var body:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:18) {
                HStack {
                    Button("Cancel") { close() }
                    Spacer()
                    Button { card.starred.toggle() } label: { Image(systemName:card.starred ? "star.fill" : "star") }.accessibilityLabel("Favourite")
                    Button("Save") {
                        card.tags = card.tags?.filter { !$0.isEmpty }; card.deck = card.deck.clean; card.front = card.front.clean; card.back = card.back.clean
                        commit(false)
                    }.buttonStyle(Press()).disabled([card.deck,card.front,card.back].contains { $0.clean.isEmpty } || store.busy)
                }
                Text("Deck").font(.headline)
                HStack {
                    TextField("Deck",text:$card.deck)
                    Menu("Choose") {
                        ForEach(store.rows.map(\.id),id:\.self) { d in
                            Button(d) { card.deck = d }
                        }
                    }
                }
                Text("Question").font(.headline)
                TextField("What do you want to remember?",text:$card.front,axis:.vertical).lineLimit(3...10)
                Text("Answer").font(.headline)
                TextField("Write a clear answer",text:$card.back,axis:.vertical).lineLimit(4...12)
                Text("Tags").font(.headline)
                TextField("Space-separated tags",text:Binding(get:{ (card.tags ?? []).joined(separator:" ") },set:{ value in card.tags = value.components(separatedBy:" ") }))
                if let failure { Text(failure).foregroundStyle(.red) }
                if store.state.cards.contains(where:{$0.id == card.id}) {
                    Button("Delete card",role:.destructive) { deleting = true }
                }
            }.textFieldStyle(.roundedBorder).padding(24)
        }.frame(idealWidth:540,idealHeight:540)
        .confirmationDialog("Delete this card permanently?",isPresented:$deleting,titleVisibility:.visible) {
            Button("Delete",role:.destructive) { commit(true) }
        }
    }
    func commit(_ deleting:Bool) {
        store.perform {
            do {
                if deleting { try await store.db.delete(card.id) } else { try await store.db.save(card) }
                try await store.refresh(); close()
            } catch { failure = error.localizedDescription }
        }
    }
}

struct ProviderSetup:View {
    @ObservedObject var store:StudyStore
    @AppStorage("studio.coach") var coach = Coach.local
    @State private var key = ""
    @State private var remove = false
    @State private var saved = false
    var body:some View {
        VStack(alignment:.leading,spacing:16) {
            Text("Tutor").font(.title2.bold())
            Picker("Provider",selection:$coach) {
                ForEach(Coach.allCases,id:\.self) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.menu)
            if coach == .local {
                Text("Initials, vocabulary checks and reflection questions work offline. Choose a provider for AI feedback.")
            } else {
                Text("Sending a message or asking for a hint shares this card, its answer and recent turns with \(coach.rawValue). Usage may cost money. Keys stay in Keychain and are shared with Classic on iOS.").foregroundStyle(.secondary)
                ModelField(provider:coach).id(coach)
                SecureField(saved ? "Replace saved key" : "API key",text:$key).textFieldStyle(.roundedBorder)
                HStack {
                    Button("Save key") {
                        do { try coach.store(key); key = ""; saved = true; store.notice = "Saved in Keychain." }
                        catch { store.error = error.localizedDescription }
                    }.disabled(key.clean.isEmpty)
                    if saved { Button("Remove key",role:.destructive) { remove = true } }
                }
            }
        }.tile().onChange(of:coach) { _ in key = ""; saved = coach != .local && coach.token() != nil }
        .onAppear { saved = coach != .local && coach.token() != nil }
        .confirmationDialog("Remove this provider’s key from this device?",isPresented:$remove,titleVisibility:.visible) {
            Button("Remove key",role:.destructive) {
                do { try coach.forget(); saved = false } catch { store.error = error.localizedDescription }
            }
        }
    }
}
struct ModelField:View {
    @AppStorage var model:String
    init(provider:Coach) { _model = AppStorage(wrappedValue:"","studio.model."+provider.account) }
    var body:some View { TextField("Model ID from provider",text:$model).textFieldStyle(.roundedBorder) }
}


struct ReviewRoom:View {
    @ObservedObject var store:StudyStore
    @Environment(\.accessibilityReduceMotion) var reduced
    @Environment(\.colorScheme) var mode
    @State private var tutor = false
    var body:some View {
        VStack(spacing:0) {
            if let card = store.queue.first {
                StudyTurn(card:card,store:store,tutor:$tutor).id(card.id)
                    .transition(.opacity.combined(with:.offset(x:reduced ? 0 : 18)))
            } else {
                Spacer()
                Image(systemName:"checkmark.circle").font(.system(size:45)).foregroundStyle(iris)
                Text("Congratulations!").font(.pop(24,"Bold")).padding(.vertical,14)
                Text(store.completed == 1 ? "1 review saved" : "\(store.completed) reviews saved").foregroundStyle(Ink(mode).muted)
                HStack {
                    Button("Undo") { store.undo() }.disabled(store.last == nil)
                    Button("Decks") { store.active = false }.buttonStyle(Press())
                }.padding()
                Spacer()
            }
        }.disabled(store.busy)
        .animation(reduced ? nil : .easeOut(duration:0.26),value:store.queue.first?.id)
    }
}

struct StudyTurn: View {
    let card:Flash
    @ObservedObject var store:StudyStore
    @Binding var tutor:Bool
    @AppStorage("studio.coach") private var coach = Coach.local
    @State private var revealed = false
    @State private var draft = ""
    @State private var messages = [String]()
    @State private var task:Task<Void,Never>?
    @State private var failure:String?
    @FocusState private var typing:Bool
    @Environment(\.accessibilityReduceMotion) var reduced
    @Environment(\.colorScheme) var mode
    private var ink:Ink { Ink(mode) }
    private let grades = ["Again","Hard","Good","Easy"]
    private var colors:[Color] { [Color(rgb:0xd96868),Color(rgb:0xd69946),Color(rgb:0x54b477),ink.link] }
    private var mid:Animation? { reduced ? nil : .easeOut(duration:0.24) }
    var body:some View {
        Group {
            if tutor { conversation.transition(.opacity) }
            else { reviewer.transition(.opacity) }
        }.animation(mid,value:tutor)
        .onDisappear { task?.cancel() }
    }
    var reviewer:some View {
        VStack(spacing:0) {
            HStack(spacing:8) {
                Button { store.active = false } label:{ Image(systemName:"chevron.left").frame(width:32,height:38) }
                    .accessibilityLabel("Back to decks").keyboardShortcut(.escape,modifiers:[])
                Text(card.deck.components(separatedBy:"::").last ?? card.deck).lineLimit(1).font(.pop(14,"Medium"))
                Spacer(minLength:0)
                ForEach([0,1,2],id:\.self) { i in
                    let count = store.queue.filter { ($0.phase == 3 ? 1 : $0.phase) == i }.count
                    Text("\(count)").font(.pop(13,"Bold")).foregroundStyle([ink.link,colors[0],colors[2]][i])
                }
                Button { store.undo() } label:{ Image(systemName:"arrow.uturn.backward").frame(width:33,height:38) }
                    .disabled(store.last == nil).keyboardShortcut("z").accessibilityLabel("Undo")
                Button { tutor = true } label:{ Image(systemName:"bubble.left.and.bubble.right").frame(width:36,height:38) }
                    .accessibilityLabel("Tutor").help("Tutor (T)").keyboardShortcut("t",modifiers:[])
            }.buttonStyle(Tap()).padding(.horizontal,14).padding(.vertical,9)
            ProgressView(value:Double(store.completed),total:Double(max(1,store.completed+store.queue.count))).tint(iris)
            ScrollView {
                VStack(spacing:28) {
                    Text(card.front).font(.pop(21,"Medium")).textSelection(.enabled)
                    if revealed {
                        Divider()
                        Text(card.back).font(.pop(19)).textSelection(.enabled).transition(.opacity.combined(with:.offset(y:reduced ? 0 : 8)))
                    }
                }.multilineTextAlignment(.center).frame(maxWidth:800).padding(30).frame(maxWidth:.infinity).padding(.top,38)
            }
            if revealed { answerButtons.transition(.opacity.combined(with:.offset(y:reduced ? 0 : 8))) }
            else {
                Button { withAnimation(mid) { revealed = true } } label:{
                    HStack(spacing:12) {
                        Text("Show answer").font(.pop(14,"Medium"))
                        #if os(macOS)
                        Text("Space").font(.pop(11,"Medium")).foregroundStyle(ink.muted)
                        #endif
                    }.padding(.horizontal,26).frame(height:46).overlay(RoundedRectangle(cornerRadius:12).stroke(ink.line))
                }.buttonStyle(Tap()).keyboardShortcut(.space,modifiers:[]).padding(.bottom,30).padding(.top,22)
            }
        }
    }
    var answerButtons:some View {
        let choices = FSRS.choices(card,retention:store.retention,loads:store.state.loads)
        return HStack(spacing:8) {
            ForEach(0..<4,id:\.self) { i in
                Button { store.rate(card,i) } label:{
                    VStack(spacing:3) {
                        Text(grades[i]).font(.pop(14,"Medium")).foregroundStyle(colors[i])
                        Text(choices[i].label).font(.pop(12)).foregroundStyle(ink.muted)
                    }.frame(maxWidth:.infinity,minHeight:58).background(colors[i].opacity(0.07),in:RoundedRectangle(cornerRadius:12))
                        .overlay(RoundedRectangle(cornerRadius:12).stroke(colors[i].opacity(0.35)))
                }.keyboardShortcut(KeyEquivalent(Character(String(i+1))),modifiers:[]).buttonStyle(Tap())
            }
        }.frame(maxWidth:640).padding(.horizontal,12).padding(.vertical,16)
    }
    var conversation:some View {
        VStack(spacing:0) {
            HStack {
                Button { typing = false; tutor = false } label:{
                    Label("Card",systemImage:"chevron.left").padding(.horizontal,12).frame(height:36).modifier(Panel(radius:10))
                }.keyboardShortcut(.escape,modifiers:[]).buttonStyle(Tap())
                Spacer()
                Text(coach.rawValue).font(.pop(12)).foregroundStyle(ink.muted)
            }.overlay(Text("Tutor").font(.pop(15,"Bold"))).padding(.horizontal,14).padding(.vertical,10)
            ScrollViewReader { reader in
                GeometryReader { geo in
                    ScrollView {
                        VStack(alignment:.leading,spacing:22) {
                            Spacer(minLength:0)
                            Text(card.front).font(.pop(18,"Medium")).textSelection(.enabled)
                            if messages.isEmpty {
                                Text(coach == .local ? "Try your answer for a word check, or ask for a hint." : "Your card, answer and recent messages will be sent to \(coach.rawValue).")
                                    .font(.pop(13)).foregroundStyle(ink.muted)
                            }
                            ForEach(messages.indices,id:\.self) { i in
                                if i.isMultiple(of:2) {
                                    Text(messages[i]).textSelection(.enabled).padding(14).background(ink.panel,in:RoundedRectangle(cornerRadius:18))
                                        .frame(maxWidth:.infinity,alignment:.trailing)
                                } else { Text(messages[i]).textSelection(.enabled).lineSpacing(5) }
                            }
                            if task != nil { ProgressView().controlSize(.small) }
                            if let failure { Text(failure).foregroundStyle(.red) }
                            Color.clear.frame(height:1).id("end")
                        }.frame(maxWidth:.infinity,minHeight:max(0,geo.size.height-24),alignment:.bottomLeading).padding(.horizontal,20).padding(.top,18)
                    }
                }.onChange(of:messages.count) { _ in withAnimation(mid) { reader.scrollTo("end",anchor:.bottom) } }
                .onChange(of:failure) { _ in reader.scrollTo("end",anchor:.bottom) }
            }.frame(maxWidth:720)
            VStack(spacing:10) {
                HStack {
                    TextField("Your answer…",text:$draft,axis:.vertical).textFieldStyle(.plain).lineLimit(1...6).focused($typing).font(.pop(16))
                    if task != nil {
                        Button { task?.cancel() } label:{ Image(systemName:"stop.circle.fill").font(.system(size:32)) }.accessibilityLabel("Stop")
                    } else {
                        Button { let text = draft.clean; draft = ""; ask(text) } label:{
                            Image(systemName:"arrow.up.circle.fill").font(.system(size:35)).foregroundStyle(iris)
                        }.disabled(draft.clean.isEmpty).accessibilityLabel("Send").keyboardShortcut(.return,modifiers:[])
                    }
                }.buttonStyle(Tap()).padding(.leading,14).padding(5).modifier(Panel(radius:22))
                    .overlay(RoundedRectangle(cornerRadius:22).stroke(typing ? iris : .clear))
                HStack {
                    Button("I don’t know") { ask("Hint") }.disabled(task != nil)
                    Button("Go deeper") { ask("Go deeper") }.disabled(task != nil)
                    Spacer()
                    Button("See the card") { tutor = false; revealed = true }
                }.font(.pop(12,"Medium")).foregroundStyle(ink.link).buttonStyle(Tap())
            }.padding(.horizontal,14).padding(.bottom,16).frame(maxWidth:720)
        }
    }
    func ask(_ text:String) {
        guard task == nil, !text.isEmpty else { return }
        typing = false; failure = nil; messages.append(text)
        let model = UserDefaults.standard.string(forKey:"studio.model."+coach.account)?.clean ?? ""
        task = Task {
            defer { task = nil }
            do {
                let reply = try await coach.respond(to:card,history:messages,model:model)
                try Task.checkCancellation()
                messages.append(reply)
            } catch {
                if !messages.isEmpty { messages.removeLast() }
                if draft.isEmpty && text != "Hint" && text != "Go deeper" { draft = text }
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }
}
