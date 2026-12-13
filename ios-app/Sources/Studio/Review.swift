import SwiftUI
import AVFoundation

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
                    }.buttonStyle(Press()).disabled(card.deck.clean.isEmpty || store.busy)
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
                if let binding = Binding($card.rich) { RichEditor(note:binding) }
                else { NoteEditor(card:$card) }
                Attachments(card:$card)
                if let missing = card.missingMedia { Text("Missing media · "+missing.joined(separator:", ")).font(.caption) }
                Text("Tags").font(.headline)
                TextField("Space-separated tags",text:Binding(get:{ (card.tags ?? []).joined(separator:" ") },set:{ value in card.tags = value.components(separatedBy:" ") }))
                TextField("Source or URL",text:Binding(get:{ card.source ?? "" },set:{ card.source = $0 }))
                Stepper("Priority \(card.priority ?? 3) · 1 is highest", value:Binding(get:{card.priority ?? 3},set:{card.priority = $0}),in:1...5)
                if card.back.split(whereSeparator:\.isWhitespace).count > 45 {
                    Text("Long answer. Consider one card per independently testable idea.").foregroundStyle(.secondary)
                }
                if let failure { Text(failure).foregroundStyle(.red) }
                if store.state.cards.contains(where:{$0.id == card.id}) {
                    Button("Delete card",role:.destructive) { deleting = true }
                }
            }.textFieldStyle(.roundedBorder).padding(24)
        }.frame(idealWidth:540,idealHeight:540)
        .onAppear {
            if card.kind == .io && card.regions != nil { card.mask = nil }
            if card.variant == 1 && (card.kind == .reversed || card.kind == .optional) {
                let before = card
                card.front = before.back; card.back = before.front
                card.questionImages = before.answerImages; card.answerImages = before.questionImages
                card.frontAudio = before.backAudio; card.backAudio = before.frontAudio
                card.variant = 0
            }
        }
        .confirmationDialog("Delete this card permanently?",isPresented:$deleting,titleVisibility:.visible) {
            Button("Delete",role:.destructive) { commit(true) }
        }
    }
    func commit(_ deleting:Bool) {
        store.perform {
            do {
                if deleting { try await store.db.delete(card.id) } else {
                    let siblings = store.state.cards.filter { $0.family != nil && $0.family == card.family }
                    var edited = card
                    if edited.kind == .io {
                        edited.regions = (edited.regions ?? []) + (edited.mask.map { [$0] } ?? [])
                    }
                    let authored:[Flash]
                    if let rich = edited.rich {
                        authored = (siblings.isEmpty ? [edited] : siblings).map { sibling in
                            var result = sibling.id == edited.id ? edited : sibling
                            result.rich?.values = rich.values
                            result.tags = edited.tags
                            if let note = result.rich {
                                let q = RichNote.plain(note.expand(false,deck:result.deck,tags:result.tags ?? []))
                                let a = RichNote.plain(note.expand(true,deck:result.deck,tags:result.tags ?? []))
                                if !q.isEmpty { result.front = q }
                                if !a.isEmpty { result.back = a }
                            }
                            return result
                        }
                    } else { authored = try edited.authored(siblings:siblings) }
                    guard authored.allSatisfy({ !$0.rendered(false).clean.isEmpty && !$0.rendered(true).clean.isEmpty }) else {
                        throw StudyError("Every card needs a visible question and answer.")
                    }
                    try await store.db.saveNote(authored)
                }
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
    @AppStorage("studio.autoRate") var autoRate = false
    var body:some View {
        VStack(alignment:.leading,spacing:16) {
            Text("Tutor").font(.title2.bold())
            Picker("Provider",selection:$coach) {
                ForEach(Coach.allCases,id:\.self) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.menu)
            if coach == .local {
                Text("Initials, vocabulary checks and reflection questions work offline. Choose a provider for AI feedback.")
            } else {
                Toggle("Apply completed tutor ratings automatically",isOn:$autoRate)
                Text("Sending a message or asking for a hint shares this card, its answer, recent turns and three prior session summaries with \(coach.rawValue). Usage may cost money. Keys stay in Keychain and are shared with Classic on iOS.").foregroundStyle(.secondary)
                if coach == .companion { PairDesk() }
                ModelField(provider:coach).id(coach)
                SecureField(coach == .companion ? "Optional bridge token" : (saved ? "Replace saved key" : "API key"),text:$key).textFieldStyle(.roundedBorder)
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
                Text(store.exam ? "Exam complete" : "Session complete").font(.pop(24,"Bold")).padding(.vertical,14)
                Text("\(store.session.filter { $0.rating > 0 }.count) recalled out of \(store.completed) · \(store.session.filter(\.assisted).count) assisted")
                Text(store.exam ? "Your schedule is unchanged." : "Which idea was hardest to explain without a cue?").foregroundStyle(Ink(mode).muted)
                if !store.exam && store.session.contains(where:{$0.rating <= 1}) {
                    Button("Final drill · Again and Hard") {
                        let ids = Set(store.session.filter { $0.rating <= 1 }.map(\.cardID))
                        store.start(store.state.cards.filter { ids.contains($0.id) },practice:true)
                    }
                }
                ScrollView {
                    VStack(alignment:.leading,spacing:10) {
                        ForEach(store.session.filter { $0.rating == 0 || !$0.repair.isEmpty }) { r in
                            Text(store.state.cards.first(where:{$0.id == r.cardID})?.front ?? "Missed card").bold()
                            if !r.summary.isEmpty { Text(r.summary) }
                            if !r.repair.isEmpty { Text(r.repair) }
                        }
                    }
                }.frame(maxWidth:620,maxHeight:200)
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
    @State private var dialogue = Dialogue()
    @StateObject private var dictation = Dictation()
    @State private var speaker = AVSpeechSynthesizer()
    @AppStorage("studio.autoRate") var autoRate = false
    func speak(_ text:String) {
        dictation.stop()
        if speaker.isSpeaking { speaker.stopSpeaking(at:.immediate); return }
        speaker.speak(AVSpeechUtterance(string:text))
    }
    func grade(_ rating:Int) {
        speaker.stopSpeaking(at:.immediate)
        store.rate(card,rating,dialogue:dialogue)
    }
    @State private var draft = ""
    @State private var messages = [String]()
    @State private var task:Task<Void,Never>?
    @State private var failure:String?
    @FocusState private var typing:Bool
    @Environment(\.accessibilityReduceMotion) var reduced
    @Environment(\.colorScheme) var mode
    private var ink:Ink { Ink(mode) }
    @AppStorage("card.font") var face = "Poppins"
    @AppStorage("card.size") var size = 21.0
    @AppStorage("card.width") var width = "Medium"
    @AppStorage("card.left") var left = false
    @AppStorage("card.intervals") var intervals = true
    @AppStorage("card.passFail") var passFail = false
    @AppStorage("card.animation") var animate = true
    @AppStorage("card.gradePalette") var palette = "Classic"
    @State private var typed = ""
    private let grades = ["Again","Hard","Good","Easy"]
    private var colors:[Color] {
        if palette == "Monochrome" { return Array(repeating:ink.fg,count:4) }
        if palette == "High contrast" { return [.red,.orange,.green,.blue] }
        let defaults = [Color(rgb:0xd96868),Color(rgb:0xd69946),Color(rgb:0x54b477),ink.link]
        let theme = ink.palette
        return defaults.indices.map { theme.color(StudyTheme.tokens[$0+6],defaults[$0]) } }
    private var mid:Animation? { reduced || !animate ? nil : .easeOut(duration:0.24) }
    var body:some View {
        Group {
            if tutor { conversation.transition(.opacity) }
            else { reviewer.transition(.opacity) }
        }.animation(mid,value:tutor)
        .task(id:tutor) {
            guard !tutor,!store.exam,!revealed,let seconds = store.plans[card.deck]?.reveal,seconds > 0 else { return }
            do { try await Task.sleep(nanoseconds:UInt64(seconds)*1_000_000_000) } catch { return }
            if !revealed && !tutor && task == nil { withAnimation(mid) { revealed = true } }
        }
        .onDisappear { task?.cancel(); dictation.stop(); speaker.stopSpeaking(at:.immediate) }
        .onChange(of:tutor) { open in if !open { dictation.stop(); speaker.stopSpeaking(at:.immediate) } }
        .onReceive(NotificationCenter.default.publisher(for:appResigned)) { _ in dictation.stop() }
    }
    var appResigned:Notification.Name {
        #if os(macOS)
        return NSApplication.didResignActiveNotification
        #else
        return UIApplication.didEnterBackgroundNotification
        #endif
    }
    var reviewer:some View {
        VStack(spacing:0) {
            HStack(spacing:8) {
                Button { store.active = false } label:{ Image(systemName:"chevron.left").frame(width:32,height:38) }
                    .accessibilityLabel("Back to decks").keyboardShortcut(.escape,modifiers:[])
                Text(card.deck.components(separatedBy:"::").last ?? card.deck).lineLimit(1).font(.pop(14,"Medium"))
                Spacer(minLength:0)
                if store.plans[card.deck]?.timer == true { Text(store.shownAt,style:.timer).font(.caption.monospacedDigit()).fixedSize() }
                ForEach([0,1,2],id:\.self) { i in
                    let count = store.queue.filter { ($0.phase == 3 ? 1 : $0.phase) == i }.count
                    Text("\(count)").font(.pop(13,"Bold")).foregroundStyle([ink.link,colors[0],colors[2]][i])
                }
                Button { store.undo() } label:{ Image(systemName:"arrow.uturn.backward").frame(width:33,height:38) }
                    .disabled(store.last == nil).keyboardShortcut("z").accessibilityLabel("Undo")
                if !store.exam {
                Menu {
                    Button("Read aloud") { speak(card.rendered(revealed)) }
                    Button("Bury until tomorrow") { store.skip(card,suspend:false) }
                    Button("Suspend") { store.skip(card,suspend:true) }
                } label:{ Image(systemName:"ellipsis.circle") }.fixedSize()
                Button { tutor = true } label:{ Image(systemName:"bubble.left.and.bubble.right").frame(width:36,height:38) }
                    .accessibilityLabel("Tutor").help("Tutor (T)").keyboardShortcut("t",modifiers:[])
                }
            }.buttonStyle(Tap()).padding(.horizontal,14).padding(.vertical,9)
            ProgressView(value:Double(store.completed),total:Double(max(1,store.completed+store.queue.count))).tint(iris)
            ScrollView {
                VStack(spacing:28) {
                    questionContent
                    if !revealed && messages.isEmpty && !store.exam { confidenceBar }
                    if revealed {
                        Divider()
                        if let note = card.rich {
                            RichText(markup:note.expand(true,deck:card.deck,tags:card.tags ?? []),css:note.css,font:CardStyle.face(face,size-2))
                        } else { Text(card.rendered(true)).font(CardStyle.face(face,size-2)).textSelection(.enabled).transition(.opacity.combined(with:.offset(y:reduced ? 0 : 8)))
                        }
                        if let clips = card.backAudio { Recordings(clips:clips) }
                        StudyImages(images:card.answerImages)
                        if card.kind == .socratic {
                            ForEach(["Elaboration","Visual","Mnemonic","Hook"],id:\.self) { key in
                                if !card.fieldValue(key).isEmpty {
                                    VStack(alignment:.leading,spacing:6) {
                                        Caption(key)
                                        Text(card.fieldValue(key)).font(key == "Visual" ? .system(.body,design:.monospaced) : .pop(15)).textSelection(.enabled)
                                    }.frame(maxWidth:.infinity,alignment:.leading).tile()
                                }
                            }
                        }
                        if let fields = card.noteFields?.filter({ card.kind != .socratic || !["steps","elaboration","visual","mnemonic","hook","spec","command"].contains($0.key.lowercased()) }), !fields.isEmpty {
                            DisclosureGroup("Notes") {
                                ForEach(fields.keys.sorted(),id:\.self) { key in
                                    Text(key.capitalized+" · "+(fields[key] ?? "")).font(.pop(13)).textSelection(.enabled)
                                }
                            }
                        }
                        if let extract = card.extract {
                            DisclosureGroup("Show in notes") {
                                Text(extract).font(.pop(14,"Medium")).textSelection(.enabled)
                                if let id = card.sourceID,let source = store.state.readings.first(where:{$0.id == id}),source.text != extract {
                                    Text(source.text).font(.pop(13)).textSelection(.enabled)
                                }
                            }
                        }
                        if let source = card.source, !source.isEmpty { Text(source).font(.caption).foregroundStyle(ink.muted).textSelection(.enabled) }
                    }
                }.multilineTextAlignment(left ? .leading : .center).frame(maxWidth:CardStyle.limit(width),alignment:left ? .leading : .center).padding(30).frame(maxWidth:.infinity).padding(.top,38)
            }
            if dialogue.cap == 0 { Text("Recall needs another review · Again").font(.caption).foregroundStyle(ink.muted) }
            if dialogue.first != nil && dialogue.grade == nil && !dialogue.assisted {
                Text("Complete the understanding check in Tutor before revealing the answer.").font(.caption)
            }
            if revealed { answerButtons.transition(.opacity.combined(with:.offset(y:reduced ? 0 : 8))) }
            else {
                Button { if dialogue.first != nil && dialogue.grade == nil { dialogue.assisted = true }; withAnimation(mid) { revealed = true } } label:{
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
    var confidenceBar:some View {
        Picker("Confidence",selection:Binding(get:{dialogue.confidence ?? ""},set:{dialogue.confidence = $0})) {
            ForEach(["Sure","Unsure","Guess"],id:\.self) { Text($0) }
            Text("Skip").tag("")
        }.pickerStyle(.segmented).frame(maxWidth:360).labelsHidden()
    }
    @ViewBuilder var questionContent:some View {
        if card.kind == .io, !revealed, let data = card.questionImages?.first {
            MaskPicture(data:data,mask:.constant(card.mask))
        } else { StudyImages(images:card.questionImages) }
        if card.kind == .socratic {
            let command = card.fieldValue("Command")
            let spec = card.fieldValue("Spec")
            HStack {
                if !command.isEmpty {
                    Text(command.uppercased()).font(.pop(11,"Bold")).foregroundStyle(.white)
                        .padding(.horizontal,10).padding(.vertical,5).background(iris,in:Capsule())
                }
                if !spec.isEmpty { Text(spec).font(.pop(13)).foregroundStyle(ink.muted) }
            }
        }
        if let clips = card.frontAudio { Recordings(clips:clips) }
        if let note = card.rich {
            RichText(markup:note.expand(false,deck:card.deck,tags:card.tags ?? []),css:note.css,font:CardStyle.face(face,size))
        } else { Text(card.rendered(false)).font(CardStyle.face(face,size)).textSelection(.enabled) }
        if card.kind == .socratic && !card.fieldValue("Steps").isEmpty {
            DisclosureGroup("Steps") { Text(card.fieldValue("Steps")).textSelection(.enabled) }
        }
        if card.kind == .typein {
            if revealed {
                let correct = typed.clean.localizedCaseInsensitiveCompare(card.back.clean) == .orderedSame
                Label(typed.clean.isEmpty ? "No answer entered" : typed,systemImage:correct ? "checkmark.circle" : "xmark.circle").foregroundStyle(colors[correct ? 2 : 0])
            } else {
                TextField("Type your answer",text:$typed,axis:.vertical).textFieldStyle(.roundedBorder)
                    .autocorrectionDisabled()
            }
        }
    }
    var answerButtons:some View {
        let choices = FSRS.choices(card,retention:store.target(card.deck),loads:store.state.loads,examDay:store.examDays[card.deck],plan:store.plans[card.deck])
        return HStack(spacing:8) {
            ForEach(passFail && dialogue.first == nil ? [0,2] : [0,1,2,3],id:\.self) { i in
                Button { grade(i) } label:{
                    VStack(spacing:3) {
                        Text(store.exam ? ["Missed","Hard","Good","Easy"][i] : grades[i]).font(.pop(14,"Medium")).foregroundStyle(colors[i])
                        Text(store.exam || !intervals ? "" : choices[i].label).font(.pop(12)).foregroundStyle(ink.muted)
                    }.frame(maxWidth:.infinity,minHeight:58).background(colors[i].opacity(0.07),in:RoundedRectangle(cornerRadius:12))
                        .overlay(RoundedRectangle(cornerRadius:12).stroke(colors[i].opacity(0.35)))
                }.disabled(i > dialogue.cap || task != nil || (dialogue.grade != nil && i != dialogue.grade)).keyboardShortcut(KeyEquivalent(Character(String(i+1))),modifiers:[]).buttonStyle(Tap())
            }
        }.frame(maxWidth:640).padding(.horizontal,12).padding(.vertical,16)
    }
    var conversation:some View {
        VStack(spacing:0) {
            HStack {
                Button { typing = false; task?.cancel(); tutor = false } label:{
                    Label("Card",systemImage:"chevron.left").padding(.horizontal,12).frame(height:36).modifier(Panel(radius:10))
                }.keyboardShortcut(.escape,modifiers:[]).buttonStyle(Tap())
                Spacer()
                Button { speak(messages.last ?? card.rendered(false)) } label:{ Image(systemName:"speaker.wave.2") }.buttonStyle(Tap()).accessibilityLabel("Read aloud or stop")
                Text(coach.rawValue).font(.pop(12)).foregroundStyle(ink.muted)
            }.overlay(Text("Tutor").font(.pop(15,"Bold"))).padding(.horizontal,14).padding(.vertical,10)
            ScrollViewReader { reader in
                GeometryReader { geo in
                    ScrollView {
                        VStack(alignment:.leading,spacing:22) {
                            Spacer(minLength:0)
                            if !store.session.isEmpty {
                                DisclosureGroup("Earlier in this session") {
                                    ForEach(store.session.suffix(5)) { entry in
                                        if let turns = entry.turns {
                                            ForEach(turns.indices,id:\.self) { i in
                                                Text((i.isMultiple(of:2) ? "You · " : "Tutor · ")+turns[i]).font(.pop(13))
                                            }
                                        } else if !entry.summary.isEmpty { Text(entry.summary) }
                                    }
                                }
                            }
                            Text(card.rendered(false)).font(.pop(18,"Medium")).textSelection(.enabled)
                            if messages.isEmpty {
                                if !revealed && !store.exam { confidenceBar }
                                Text(coach == .local ? "Try your answer for a word check, or ask for a hint." : "Your card, answer, recent messages and up to three prior feedback summaries will be sent to \(coach.rawValue).")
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
            if let rating = dialogue.grade {
                VStack(spacing:10) {
                    Text(dialogue.summary).multilineTextAlignment(.center)
                    Button("Continue · "+grades[rating]) { grade(rating) }.buttonStyle(Press())
                    Button("See the card") { tutor = false; revealed = true }
                }.padding()
            } else {
            VStack(spacing:10) {
                HStack {
                    TextField("Your answer…",text:$draft,axis:.vertical).textFieldStyle(.plain).lineLimit(1...6).focused($typing).font(.pop(16))
                    if task == nil {
                        Button {
                            speaker.stopSpeaking(at:.immediate)
                            let before = draft.clean
                            dictation.toggle { transcript in draft = before.isEmpty ? transcript : before+" "+transcript }
                        } label:{
                            Image(systemName:dictation.active ? "stop.circle.fill" : "mic.fill").font(.title3)
                                .foregroundStyle(dictation.active ? Color.red : ink.muted).frame(width:36,height:36)
                        }.accessibilityLabel(dictation.active ? "Stop dictating" : "Dictate on device")
                    }
                    if task != nil {
                        Button { task?.cancel() } label:{ Image(systemName:"stop.circle.fill").font(.system(size:32)) }.accessibilityLabel("Stop")
                    } else {
                        Button { let text = draft.clean; draft = ""; ask(text) } label:{
                            Image(systemName:"arrow.up.circle.fill").font(.system(size:35)).foregroundStyle(iris)
                        }.disabled(draft.clean.isEmpty).accessibilityLabel("Send").keyboardShortcut(.return,modifiers:[])
                    }
                }.buttonStyle(Tap()).padding(.leading,14).padding(5).modifier(Panel(radius:22))
                    .overlay(RoundedRectangle(cornerRadius:22).stroke(typing ? iris : .clear))
                if let note = dictation.note { Text(note).font(.caption) }
                HStack {
                    Button("I don’t know") { ask("Hint") }.disabled(task != nil)
                    Button("Go deeper") { ask("Go deeper") }.disabled(task != nil)
                    Spacer()
                    Button("See the card") { if !messages.isEmpty { dialogue.assisted = true }; tutor = false; revealed = true }.disabled(task != nil)
                }.font(.pop(12,"Medium")).foregroundStyle(ink.link).buttonStyle(Tap())
            }.padding(.horizontal,14).padding(.bottom,16).frame(maxWidth:720)
            }
        }
    }
    func ask(_ text:String) {
        guard task == nil, !text.isEmpty else { return }
        dictation.stop()
        if text == "Hint" || (revealed && messages.isEmpty) { dialogue.assisted = true }
        typing = false; failure = nil; messages.append(text)
        let model = UserDefaults.standard.string(forKey:"studio.model."+coach.account)?.clean ?? ""
        task = Task {
            defer { task = nil }
            do {
                if coach == .local {
                    let reply = try await coach.respond(to:card,history:messages,model:model)
                    try Task.checkCancellation()
                    messages.append(reply); dialogue.messages = messages
                } else {
                    let result = try await coach.teach(card:card,dialogue:dialogue,attempt:text,prior:store.session,model:model)
                    try Task.checkCancellation()
                    try dialogue.accept(result,attempt:text)
                    messages = dialogue.messages
                    if let rating = dialogue.grade, autoRate, tutor { grade(rating) }
                }
            } catch {
                if !messages.isEmpty { messages.removeLast() }
                if draft.isEmpty && text != "Hint" && text != "Go deeper" { draft = text }
                if !Task.isCancelled { failure = error.localizedDescription }
            }
        }
    }
}

struct StudyImages:View {
    let images:[Data]?
    @State var zoom = false
    var body:some View {
        if let images {
            ForEach(images.indices,id:\.self) { i in
                #if os(macOS)
                if let native = NSImage(data:images[i]) { picture(Image(nsImage:native)) }
                #else
                if let native = UIImage(data:images[i]) { picture(Image(uiImage:native)) }
                #endif
            }
        }
    }
    func picture(_ image:Image) -> some View {
        Button { zoom.toggle() } label:{
            image.resizable().scaledToFit().frame(maxHeight:zoom ? 1200 : 340)
        }.buttonStyle(Tap()).accessibilityLabel("Resize diagram")
    }
}
