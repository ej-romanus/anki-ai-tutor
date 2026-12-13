import Foundation


// FSRS-6 fitting follows the normalised Adam objective in colx.js.
enum Optimizer {
    struct Result:Decodable {
        struct Score:Decodable { let loss:Double; let rmse:Double }
        let before:Score,after:Score,w:[Double],items:Int
    }
    static func fit(_ records:[StudyRecord],folder:URL? = nil) throws -> Result {
        var sequences = [Sequence]()
        var count = 0
        for group in Dictionary(grouping:records,by:\.cardID).values where group.count > 1 {
            let sorted = group.sorted { $0.date < $1.date }
            guard sorted.first?.phase == 0 else { continue }
            let days = sorted.map { StudyDay.key(Date(timeIntervalSince1970:$0.date)) }
            var gaps = [0]
            for i in 1..<days.count {
                let diff = days[i]-days[i-1]
                if diff > 0 { count += 1 }
                gaps.append(diff)
            }
            sequences.append(Sequence(dt:gaps,r:sorted.map { $0.rating+1 }))
        }
        guard count >= 50 else { throw StudyError("Only \(count) eligible reviews. The optimiser needs at least 50 reviews on separate study days with a known first learning step.") }
        let weights = FSRS.w
        let low:[Double] = [0.001,0.001,0.001,0.001,1,0.001,0.001,0.001,0,0,0.001,0.001,0.001,0.001,0,0,1,0,0,0,0.1]
        let high:[Double] = [100,100,100,100,10,4,4,0.75,4.5,0.8,3.5,5,0.25,0.9,4,1,6,2,2,0.8,0.8]
        let start = weights.indices.map { (weights[$0]-low[$0])/(high[$0]-low[$0]) }
        func decode(_ x:[Double]) -> [Double] {
            x.indices.map { low[$0]+min(1,max(0,x[$0]))*(high[$0]-low[$0]) }
        }
        func objective(_ x:[Double],_ set:[Sequence]) -> Double {
            var penalty = 0.0
            for i in x.indices { let diff = x[i]-start[i]; penalty += diff*diff }
            return evaluate(decode(x),set).loss + 2*penalty/Double(count)
        }
        let before = evaluate(weights,sequences)
        var x = start, m = Array(repeating:0.0,count:start.count), v = m, gradient = m
        for iteration in 1...120 {
            try Task.checkCancellation()
            var batch = sequences
            if count > 6000 {
                batch = []
                let offset = Int.random(in:sequences.indices)
                var total = 0
                for i in sequences.indices {
                    let seq = sequences[(offset+i)%sequences.count]
                    batch.append(seq); total += seq.r.count
                    if total >= 6000 { break }
                }
            }
            let base = objective(x,batch)
            for i in x.indices {
                var test = x
                test[i] += 0.0001
                gradient[i] = (objective(test,batch)-base)/0.0001
            }
            let rate = iteration > 84 ? 0.006 : 0.02
            for i in x.indices {
                let g = gradient[i]
                m[i] = 0.9*m[i]+0.1*g
                v[i] = 0.999*v[i]+0.001*g*g
                let a = m[i]/(1-pow(0.9,Double(iteration)))
                let b = v[i]/(1-pow(0.999,Double(iteration)))
                x[i] = min(1,max(0,x[i]-rate*a/(sqrt(b)+1e-8)))
            }
        }
        let candidate = decode(x).map { ($0*10000).rounded()/10000 }
        let after = evaluate(candidate,sequences)
        let use = FSRS.valid(candidate) && after.loss <= before.loss
        return Result(before:before,after:use ? after : before,w:use ? candidate : weights,items:count)
    }
    struct Sequence { let dt:[Int],r:[Int] }
    static func evaluate(_ w:[Double],_ sequences:[Sequence]) -> Result.Score {
        var errors = Array(repeating:0.0,count:20), bins = Array(repeating:0,count:20)
        var loss = 0.0, n = 0
        for s in sequences {
            var memory:Memory?
            for i in s.r.indices {
                let dt = s.dt[i], rating = s.r[i]
                if let old = memory,dt > 0 {
                    let p = min(0.9999,max(0.0001,FSRS.recall(dt,old.stability,weights:w)))
                    let bin = Int(p*20)
                    bins[bin] += 1; errors[bin] += p-(rating > 1 ? 1 : 0)
                    loss -= log(rating > 1 ? p : 1-p); n += 1
                }
                let (stability,difficulty) = FSRS.advance(memory,rating,elapsed:dt,weights:w)
                memory = Memory(stability:stability,difficulty:difficulty,last:0,reps:i+1,phase:2,step:0)
            }
        }
        var squared = 0.0
        for i in bins.indices where bins[i] > 0 { squared += errors[i]*errors[i]/Double(bins[i]) }
        let divisor = Double(max(n,1))
        return Result.Score(loss:loss/divisor,rmse:sqrt(squared/divisor))
    }
}
