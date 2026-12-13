import Foundation

// Default FSRS-6 parameters, learning steps, rollover and seeded interval
// selection follow anki-socratic/claude-app/js/core.js.
enum StudyDay {
    static func key(_ date: Date) -> Int {
        let offset = TimeZone.current.secondsFromGMT(for:date)
        return Int(floor((date.timeIntervalSince1970 + Double(offset) - 14400) / 86400))
    }
    static func start(_ day: Int) -> Date {
        let utc = Date(timeIntervalSince1970: Double(day) * 86400 + 14400)
        let zone = TimeZone.current
        let first = utc.addingTimeInterval(-Double(zone.secondsFromGMT(for:utc)))
        return utc.addingTimeInterval(-Double(zone.secondsFromGMT(for:first)))
    }
}

struct Memory: Codable, Equatable {
    var stability:Double
    var difficulty:Double
    var last:Double
    var reps:Int
    var phase:Int  // 0 new, 1 learning, 2 review, 3 relearning
    var step:Int
}
struct Schedule {
    var card:Flash
    var seconds:Int
    var label:String {
        if seconds < 3600 { return "\(Int((Double(seconds)/60).rounded()))m" }
        if seconds < 86400 { return "\(seconds/3600)h" }
        if card.days < 30 { return "\(card.days)d" }
        let divisor = card.days < 365 ? 30.0 : 365.0
        return String(format:"%.1f",Double(card.days)/divisor).replacingOccurrences(of:".0",with:"") + (card.days < 365 ? "mo" : "y")
    }
}

enum FSRS {
    static let defaults = [0.212,1.2931,2.3065,8.2956,6.4133,0.8334,3.0194,0.001,1.8722,0.1666,0.796,1.4835,0.0614,0.2629,1.6483,0.6014,1.8729,0.5425,0.0912,0.0658,0.1542]
    static func valid(_ values:[Double]) -> Bool {
        values.count == 21 && values.allSatisfy { $0.isFinite && abs($0) <= 100 } && (0.05...1).contains(values[20]) && values.prefix(4).allSatisfy { $0 > 0 }
    }
    private static let lock = NSLock()
    private static var fitted:[Double] = {
        guard let values = UserDefaults.standard.array(forKey:"study.weights") as? [Double],valid(values) else { return defaults }
        return values
    }()
    static var w:[Double] { lock.lock(); defer { lock.unlock() }; return fitted }
    static func use(_ weights:[Double]?) {
        lock.lock(); defer { lock.unlock() }
        if let weights,valid(weights) {
            fitted = weights
            UserDefaults.standard.set(weights,forKey:"study.weights")
        } else {
            fitted = defaults
            UserDefaults.standard.removeObject(forKey:"study.weights")
        }
    }
    static func recall(_ days:Int,_ stability:Double,weights w:[Double] = FSRS.w) -> Double {
        let decay = -w[20], factor = pow(0.9,1/decay) - 1
        return pow(1 + factor * Double(days) / stability,decay)
    }
    static func advance(_ old:Memory?, _ grade:Int, elapsed:Int,weights w:[Double] = FSRS.w) -> (Double,Double) {
        func d0(_ grade:Int) -> Double { w[4] - exp(w[5]*Double(grade-1)) + 1 }
        func clamp(_ d:Double) -> Double { min(10,max(1,d)) }
        guard let old, old.stability > 0 else { return (w[grade-1],clamp(d0(grade))) }
        let s = old.stability, d = old.difficulty, g = Double(grade-3)
        let difficulty = clamp(w[7]*d0(4)+(1-w[7])*(d-w[6]*g*(10-d)/9))
        let next:Double
        if elapsed < 1 {
            let growth = exp(w[17]*(g+w[18])) * pow(s,-w[19])
            next = s * (grade >= 3 ? max(1,growth) : growth)
        } else {
            let forget = 1 - recall(elapsed,s,weights:w)
            if grade == 1 {
                let lapse = w[11]*pow(d,-w[12])*(pow(s+1,w[13])-1)*exp(forget*w[14])
                next = min(lapse,s/exp(w[17]*w[18]))
            } else {
                let multiplier = grade == 2 ? w[15] : grade == 4 ? w[16] : 1
                let growth = exp(w[8])*(11-d)*pow(s,-w[9])*(exp(forget*w[10])-1)
                next = s*(1+growth*multiplier)
            }
        }
        return (min(36500,max(0.001,next)),difficulty)
    }
    static func interval(_ s:Double, retention:Double, elapsed:Int, seed:UInt32, loads:[Int:Int], today:Int) -> Int {
        let decay = -w[20], factor = pow(0.9,1/decay) - 1
        let days = min(36500,max(1,(s/factor*(pow(min(0.99,max(0.7,retention)),1/decay)-1)).rounded()))
        if days < 2.5 { return Int(days) }
        let spread = 1 + 0.15*(min(days,7)-2.5) + 0.1*max(0,min(days,20)-7) + 0.05*max(0,days-20)
        let high = min(36500,Int((days+spread).rounded()))
        let low = min(high,max(2,Int((days-spread).rounded()),Int(days)>elapsed ? elapsed+1 : 2))
        var x:UInt32 = seed == 0 ? 1 : seed
        x ^= x << 13
        x ^= UInt32(bitPattern:Int32(bitPattern:x) >> 17)
        x ^= x << 5
        let weights = (low...high).map { pow(1 / Double(1+(loads[today+$0] ?? 0)),2.15) }
        var remaining = Double(x)/4294967296 * weights.reduce(0,+)
        for (i,weight) in weights.enumerated() {
            remaining -= weight
            if remaining <= 0 { return low+i }
        }
        return high
    }
    static func target(_ retention:Double,day:Int?,today:Int) -> Double {
        guard let day,day >= today else { return retention }
        return max(retention,min(0.97,retention + 0.07*max(0,1-Double(day-today)/30)))
    }
    static func prediction(_ card:Flash,on day:Int) -> Double {
        guard let memory = card.memory,memory.last > 0,memory.stability > 0 else { return 0 }
        return recall(max(0,day-StudyDay.key(Date(timeIntervalSince1970:memory.last))),memory.stability)
    }
    static func choices(_ card:Flash, now:Date = Date(), retention:Double = 0.9, loads:[Int:Int] = [:],examDay:Int? = nil,plan:DeckPlan? = nil) -> [Schedule] {
        let today = StudyDay.key(now), m = card.memory
        let elapsed = m.map { $0.last > 0 ? max(0,today-StudyDay.key(Date(timeIntervalSince1970:$0.last))) : 0 } ?? 0
        let seq = UInt64(card.id.replacingOccurrences(of:"classic-",with:"")) ?? card.id.utf8.reduce(UInt64(0)) { ($0 &* 31) &+ UInt64($1) }
        let seed = UInt32(seq%100000)*31 &+ UInt32(truncatingIfNeeded:m?.reps ?? 0)
        let learn = DeckPlan.steps(plan?.learning ?? "1 10") ?? [60,600]
        let relearn = DeckPlan.steps(plan?.relearning ?? "10") ?? [600]
        var results = [Schedule]()
        for g in 1...4 {
            let (s,d) = advance(m,g,elapsed:elapsed)
            var next = card
            let phase = card.phase
            if phase == 2 && g == 1 { next.lapses = (card.lapses ?? 0) + 1 }
            let learning = phase <= 1
            let steps = learning ? learn : relearn
            let step = min(max(0,m?.step ?? 0),max(0,steps.count-1))
            var seconds = 0
            if !steps.isEmpty {
                if g == 1 { seconds = steps[0] }
                else if g == 2 && phase != 2 {
                    seconds = step == 0 ? (steps.count > 1 ? (steps[0]+steps[1])/2 : steps[0]*3/2) : steps[step]
                } else if g == 3 && phase != 2 && step+1 < steps.count { seconds = steps[step+1] }
            }
            if g == 1,phase == 2,let plan,(next.lapses ?? 0) >= (plan.leech ?? 8) {
                next.tags = Array(Set((next.tags ?? [])+["leech"])).sorted()
                if plan.suspendLeech == true { next.suspended = true }
            }
            let newPhase = seconds == 0 ? 2 : learning ? 1 : 3
            next.memory = Memory(stability:s,difficulty:d,last:now.timeIntervalSince1970,reps:(m?.reps ?? 0)+1,phase:newPhase,step:seconds == 0 || g == 1 ? 0 : g == 3 ? step+1 : step)
            if seconds == 0 {
                next.days = interval(s,retention:target(retention,day:examDay,today:today),elapsed:elapsed,seed:seed &+ UInt32(g),loads:loads,today:today)
            } else { next.due = now.timeIntervalSince1970 + Double(seconds) }
            results.append(Schedule(card:next,seconds:seconds))
        }
        if results[1].seconds == 0 && results[2].seconds == 0 {
            results[1].card.days = min(results[1].card.days,results[2].card.days)
            if card.phase == 2 { results[2].card.days = min(36500,max(results[2].card.days,results[1].card.days+1)) }
        }
        if results[2].seconds == 0 { results[3].card.days = min(36500,max(results[3].card.days,results[2].card.days+1)) }
        for i in results.indices where results[i].seconds == 0 {
            if let day = examDay,day > today+1 { results[i].card.days = min(results[i].card.days,day-today-1) }
            results[i].card.days = min(results[i].card.days,plan?.maximum ?? 36500)
            let days = results[i].card.days
            results[i].seconds = days*86400
            results[i].card.due = StudyDay.start(today+days).timeIntervalSince1970
        }
        return results
    }
}
