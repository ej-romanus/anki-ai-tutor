import SwiftUI

struct LinkDesk:View {
    @ObservedObject var store:StudyStore
    @AppStorage("studio.ankiURL") var address = "http://127.0.0.1:8765"
    @State private var query = ""
    @State private var key = ""
    @State private var plan:AnkiLink.Plan?
    @State private var client:AnkiLink?
    @State private var newDeck = ""
    @State private var confirm = false
    @State private var progress = ""
    var additions:[Flash] {
        guard !newDeck.isEmpty else { return [] }
        return store.state.cards.filter { $0.canSendBasic && $0.deck == newDeck }
    }
    var body:some View {
        VStack(alignment:.leading,spacing:16) {
            Text("AnkiConnect").font(.title2.bold())
            Text("Open Anki with AnkiConnect running. On another device use a trusted HTTPS address. Preview reads cards, notes and reviews. No AnkiMCP calls.")
            TextField("AnkiConnect URL",text:$address)
            SecureField("Optional key or bridge token",text:$key)
            Button("Use paired Mac companion") {
                address = CompanionClient.address.trimmingCharacters(in:CharacterSet(charactersIn:"/"))+"/api/ankiconnect"
            }
            TextField("Anki search · leave empty for all",text:$query)
            Picker("Also send new Basic text cards",selection:$newDeck) {
                Text("None").tag("")
                ForEach(store.rows) { row in Text(row.id).tag(row.id) }
            }
            Button("Preview sync") {
                store.perform {
                    plan = nil; progress = ""
                    let paired = CompanionClient.address.trimmingCharacters(in:CharacterSet(charactersIn:"/"))+"/api/ankiconnect"
                    let link = try AnkiLink(address:address,key:key.isEmpty && address == paired ? Coach.companion.token() ?? "" : key)
                    client = link
                    plan = try await link.preview(query:query,state:store.state)
                }
            }.buttonStyle(Press())
            if let plan {
                Text("Receive \(plan.additions.count) new cards, \(plan.updates.count) updates and \(plan.events.count) ratings.")
                Text("Send \(plan.outgoing.count) linked changes and \(additions.count) new Basic cards.")
                if !plan.problems.isEmpty {
                    DisclosureGroup("\(plan.problems.count) skipped or conflicting cards") {
                        ForEach(plan.problems.indices,id:\.self) { i in Text(plan.problems[i]) }
                    }
                }
                Text("Back up both libraries first. Remote writes cannot be undone here. Conflicts and deletions are skipped. Imported schedules are estimated from the most recent review. AnkiConnect cannot copy exact FSRS memory.")
                Button("Apply preview") { confirm = true }.buttonStyle(Press())
            }
            if !progress.isEmpty { Text(progress) }
        }.textFieldStyle(.roundedBorder).tile().disabled(store.busy)
        .onChange(of:address) { _ in plan = nil; key = "" }
        .onChange(of:key) { _ in plan = nil }
        .onChange(of:query) { _ in plan = nil }
        .onChange(of:newDeck) { _ in plan = nil }
        .confirmationDialog("Apply these changes to both libraries?",isPresented:$confirm,titleVisibility:.visible) {
            Button("Sync now") { sync() }
        }
    }
    func sync() {
        guard let plan,let client else { return }
        let fresh = additions
        self.plan = nil
        store.perform {
            do {
                try await store.db.applyLink(plan)
                let pending:[(Flash,AnkiLink.Remote?)] = plan.outgoing.map { ($0.0,$0.1) } + fresh.map { ($0,nil) }
                for (index,item) in pending.enumerated() {
                    progress = "Sending \(index+1) of \(pending.count)"
                    let saved = try await client.send(item.0,remote:item.1,records:store.state.records)
                    try await store.db.replaceMatching([item.0],with:[saved])
                }
                try await store.refresh()
                progress = "Sync complete."
            } catch {
                try? await store.refresh()
                progress = "Sync stopped. Earlier changes may have been saved. Preview again."
                throw error
            }
        }
    }
}

struct PairDesk:View {
    @AppStorage("studio.bridge") var address = "http://127.0.0.1:18765"
    @AppStorage("studio.bridge.provider") var provider = "claude"
    @AppStorage("studio.bridge.effort") var effort = "medium"
    @State private var code = ""
    @State private var status = ""
    @State private var pairing = false
    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            Text("Choose a signed-in CLI on your Mac. For remote access, use a trusted HTTPS companion address.")
            TextField("Companion address",text:$address)
            Picker("Provider",selection:$provider) {
                Text("Claude").tag("claude"); Text("Gemini").tag("gemini"); Text("ChatGPT").tag("chatgpt")
            }
            Picker("Effort",selection:$effort) {
                ForEach(["low","medium","high"],id:\.self) { Text($0.capitalized) }
            }
            SecureField("Pairing code",text:$code)
            Button("Pair with Mac") {
                let endpoint = address
                pairing = true
                Task {
                    defer { pairing = false; code = "" }
                    do {
                        let result = try await CompanionClient.post("api/pair",body:["code":code.clean,"label":"Socrates native"])
                        guard let token = result["token"] as? String, !token.isEmpty,endpoint == CompanionClient.address else { throw StudyError("Pairing failed.") }
                        try Coach.companion.store(token)
                        status = "Paired. Credentials are in Keychain."
                    } catch { status = error.localizedDescription }
                }
            }.disabled(code.clean.isEmpty)
            if !status.isEmpty { Text(status).font(.caption) }
        }.disabled(pairing).textFieldStyle(.roundedBorder)
    }
}
