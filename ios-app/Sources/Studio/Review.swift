import SwiftUI

struct EditCard:View {
    @State var card:Flash
    @ObservedObject var store:StudyStore
    @Environment(\.dismiss) var dismiss
    @State private var deleting = false
    @State private var failure:String?
    var body:some View {
        ScrollView {
            VStack(alignment:.leading,spacing:18) {
                HStack {
                    Button("Cancel") { dismiss() }
                    Spacer()
                    Button { card.starred.toggle() } label: { Image(systemName:card.starred ? "star.fill" : "star") }.accessibilityLabel("Favourite")
                    Button("Save") {
                        card.deck = card.deck.clean; card.front = card.front.clean; card.back = card.back.clean
                        commit(false)
                    }.buttonStyle(Press()).disabled([card.deck,card.front,card.back].contains { $0.clean.isEmpty } || store.busy)
                }
                Text("Deck").font(.headline)
                HStack {
                    TextField("Deck",text:$card.deck)
                    Menu("Choose") {
                        ForEach(Set(store.state.cards.map(\.deck)).sorted(),id:\.self) { d in
                            Button(d) { card.deck = d }
                        }
                    }
                }
                Text("Question").font(.headline)
                TextField("What do you want to remember?",text:$card.front,axis:.vertical).lineLimit(3...10)
                Text("Answer").font(.headline)
                TextField("Write a clear answer",text:$card.back,axis:.vertical).lineLimit(4...12)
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
                try await store.refresh(); dismiss()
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
    var body:some View {
        VStack(spacing:14) {
            HStack {
                Button { store.active = false } label:{ Label("Finish",systemImage:"xmark") }
                Spacer()
                Text("\(store.completed) / \(store.completed+store.queue.count)").monospacedDigit()
                Spacer()
                Button { store.undo() } label:{ Label("Undo",systemImage:"arrow.uturn.backward") }.disabled(store.last == nil)
            }.padding(.horizontal,18).padding(.top)
            ProgressView(value:Double(store.completed),total:Double(max(1,store.completed+store.queue.count))).padding(.horizontal,18)
            if let card = store.queue.first {
                StudyTurn(card:card,store:store).id(card.id).transition(.opacity)
            } else {
                Spacer()
                Image(systemName:"checkmark.seal.fill").font(.system(size:80)).foregroundStyle(lagoon)
                Text("Session complete").font(.largeTitle.bold())
                Text("\(store.completed) reviews saved").foregroundStyle(.secondary)
                Button("Back to Today") { store.active = false }.buttonStyle(Press())
                Spacer()
            }
        }.disabled(store.busy)
        .animation(reduced ? nil : .easeInOut(duration:0.22),value:store.queue.first?.id)
    }
}

struct StudyTurn: View {
    let card:Flash
    @ObservedObject var store:StudyStore
    @AppStorage("studio.coach") private var coach = Coach.local
    @State private var revealed = false
    @State private var draft = ""
    @State private var messages = [String]()
    @State private var task:Task<Void,Never>?
    @State private var failure:String?
    @FocusState private var typing:Bool
    @Environment(\.accessibilityReduceMotion) var reduced
    private let grades = ["Again","Hard","Good","Easy"]
    var body:some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment:.leading,spacing:18) {
                    VStack(alignment:.leading,spacing:20) {
                        Text(card.deck).font(.headline).foregroundStyle(.secondary)
                        Text(card.front).font(.system(.title2,design:.rounded).bold()).textSelection(.enabled)
                        if revealed {
                            Divider()
                            Text(card.back).font(.title3).textSelection(.enabled).id("answer")
                        }
                    }.tile()
                    HStack {
                        Label(coach == .local ? "Offline coach" : coach.rawValue + " tutor",systemImage:"sparkles").font(.headline)
                        Spacer()
                        if task != nil { ProgressView().controlSize(.small); Button("Stop") { task?.cancel() } }
                    }
                    if messages.isEmpty { Text(coach == .local ? "Type your recall for a word check, or ask for initials." : "Explain your reasoning or ask a follow-up. This card and conversation will be sent to \(coach.rawValue).").foregroundStyle(.secondary) }
                    ForEach(messages.indices,id:\.self) { i in
                        let mine = i.isMultiple(of:2)
                        Text(messages[i]).textSelection(.enabled).padding(14).background((mine ? iris : lagoon).opacity(0.13),in:RoundedRectangle(cornerRadius:18))
                            .frame(maxWidth:.infinity,alignment:mine ? .trailing : .leading)
                    }
                    if let failure { Text(failure).foregroundStyle(.red) }
                    Color.clear.frame(height:1).id("end")
                }.padding(.horizontal,18).padding(.top,6)
            }
            .onChange(of:messages.count) { _ in withAnimation(reduced ? nil : .easeOut) { reader.scrollTo("end",anchor:.bottom) } }
            .onChange(of:revealed) { _ in withAnimation(reduced ? nil : .easeOut) { reader.scrollTo("answer",anchor:.center) } }
        }
        VStack(spacing:12) {
            HStack {
                Button { ask("Hint") } label: { Label("Hint",systemImage:"lightbulb") }
                Button { ask("Go deeper") } label: { Label("Go deeper",systemImage:"arrow.down.right") }
                Spacer()
                if typing { Button("Done") { typing = false } }
            }.disabled(task != nil)
            HStack {
                TextField("Your answer or question",text:$draft,axis:.vertical).textFieldStyle(.plain).lineLimit(1...4).focused($typing)
                Button { let text = draft.clean; draft = ""; ask(text) } label: {
                    Image(systemName:"arrow.up.circle.fill").font(.title).frame(width:44,height:44)
                }.buttonStyle(.plain).disabled(draft.clean.isEmpty || task != nil).accessibilityLabel("Send to tutor")
            }.padding(.horizontal,12).background(.quaternary,in:RoundedRectangle(cornerRadius:20))
            if revealed {
                HStack(spacing:6) {
                    ForEach(0..<4,id:\.self) { i in
                        Button { store.rate(card,i) } label: {
                            VStack(spacing:5) {
                                Text(grades[i]).font(.headline).minimumScaleFactor(0.7).lineLimit(1)
                                Text(card.label(i)).font(.caption)
                            }.padding(.vertical,10).frame(maxWidth:.infinity).foregroundStyle(.white)
                                .background([Color(red:0.72,green:0.19,blue:0.28),Color(red:0.63,green:0.35,blue:0.04),lagoon,iris][i].gradient,in:RoundedRectangle(cornerRadius:16))
                        }.buttonStyle(.plain)
                    }
                }
            } else {
                Button { typing = false; withAnimation(reduced ? nil : .easeInOut) { revealed = true } } label: {
                    Text("Reveal answer").frame(maxWidth:.infinity)
                }.buttonStyle(Press())
            }
        }.padding(14).crystal().padding(.horizontal,12).padding(.bottom,10)
        .onDisappear { task?.cancel() }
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
