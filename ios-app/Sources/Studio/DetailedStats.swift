import SwiftUI

struct DetailedStats:View {
    @ObservedObject var store:StudyStore
    @State private var deck = ""
    @State private var days = 30
    @State private var report:BackupFile?
    @State private var exporting = false
    struct Row:Codable {
        let deck:String
        let periodDays:Int
        let activeCards:Int
        let attempts:Int
        let grades:[Int]
        let scheduledRecallPercent:Int?
        let assisted:Int
        let upcomingWeek:[Int]
        let overdue:Int
        let leeches:Int
        let medianIntervalDays:Int?
        let averageDifficulty:Double?
    }
    func calculate() -> Row {
        let today = StudyDay.key(Date())
        let start = StudyDay.start(today-days+1).timeIntervalSince1970
        let all = store.state.cards.filter { (deck.isEmpty || $0.belongs(to:deck)) && !store.isHidden($0.deck) }
        let cards = all.filter { $0.suspended != true }
        let ids = Set(all.map(\.id))
        let records = store.state.records.filter { $0.date >= start && ids.contains($0.cardID) }
        let reviews = records.filter { $0.phase == 2 }
        var grades = Array(repeating:0,count:4), week = Array(repeating:0,count:7), overdue = 0
        for record in records where grades.indices.contains(record.rating) { grades[record.rating] += 1 }
        for c in cards where c.phase > 0 {
            let offset = StudyDay.key(Date(timeIntervalSince1970:max(c.due,c.buriedUntil ?? 0)))-today
            if offset < 0 { overdue += 1 }
            else if offset < 7 { week[offset] += 1 }
        }
        let ivl = cards.filter { $0.phase == 2 }.map(\.days).sorted()
        let d = cards.compactMap { $0.memory?.difficulty }
        let recall = reviews.isEmpty ? nil : reviews.filter { $0.rating > 0 }.count*100/reviews.count
        return Row(deck:deck,periodDays:days,activeCards:cards.count,attempts:records.count,grades:grades,scheduledRecallPercent:recall,assisted:records.filter(\.assisted).count,upcomingWeek:week,overdue:overdue,leeches:all.filter { ($0.lapses ?? 0) >= 8 }.count,medianIntervalDays:ivl.isEmpty ? nil : (ivl[(ivl.count-1)/2]+ivl[ivl.count/2])/2,averageDifficulty:d.isEmpty ? nil : d.reduce(0,+)/Double(d.count))
    }
    var body:some View {
        DisclosureGroup("Review report") {
            VStack(alignment:.leading,spacing:12) {
                Picker("Deck",selection:$deck) {
                    Text("All visible decks").tag("")
                    ForEach(store.rows) { Text($0.id).tag($0.id) }
                }
                Picker("Days",selection:$days) { ForEach([7,30,90,365],id:\.self) { Text("\($0)d").tag($0) } }.pickerStyle(.segmented)
                let row = calculate()
                Text("\(row.attempts) answers · \(row.assisted) assisted")
                Text("Scheduled recall · "+(row.scheduledRecallPercent.map { "\($0)%" } ?? "No scored reviews"))
                ForEach(0..<4) { i in
                    HStack {
                        Text(["Again","Hard","Good","Easy"][i]).frame(width:54,alignment:.leading)
                        ProgressView(value:Double(row.grades[i]),total:Double(max(1,row.attempts))).tint([Color.red,.orange,.green,.blue][i])
                        Text(String(row.grades[i])).monospacedDigit()
                    }
                }
                Text("\(row.activeCards) active cards · \(row.leeches) leeches · \(row.overdue) overdue")
                if let days = row.medianIntervalDays { Text("Median interval · \(days) days") }
                if let d = row.averageDifficulty { Text("Mean difficulty · "+String(format:"%.1f",d)) }
                Text("Upcoming reviews from today").font(.headline)
                HStack { ForEach(0..<7) { i in Text("\(row.upcomingWeek[i])").frame(maxWidth:.infinity) } }
                Button("Export report") {
                    do { report = BackupFile(try JSONEncoder().encode(row)); exporting = true }
                    catch { store.error = error.localizedDescription }
                }
            }.padding(.top,12)
        }.tile().fileExporter(isPresented:$exporting,document:report,contentType:.json,defaultFilename:"Review report") { result in
            if case .failure(let e) = result { store.error = e.localizedDescription }
        }
    }
}
