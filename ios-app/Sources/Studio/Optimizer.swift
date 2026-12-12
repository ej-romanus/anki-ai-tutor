import Foundation
import JavaScriptCore

// Use the exact Classic objective and parameter bounds. Only timing and rating
// sequences cross into this context. No card text, bridge or network access.
enum Optimizer {
    struct Result:Decodable {
        struct Score:Decodable { let loss:Double; let rmse:Double }
        let before:Score,after:Score,w:[Double],items:Int
    }
    static func fit(_ records:[StudyRecord],folder:URL? = nil) throws -> Result {
        var sequences = [[String:[Int]]]()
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
            sequences.append(["dt":gaps,"r":sorted.map { $0.rating+1 }])
        }
        guard count >= 50 else { throw StudyError("Only \(count) eligible reviews. The optimiser needs at least 50 reviews on separate study days with a known first learning step.") }
        guard let context = JSContext() else { throw StudyError("Could not initialise the optimiser.") }
        for file in ["core","colx"] {
            guard let url = folder?.appendingPathComponent(file+".js") ?? Bundle.main.url(forResource:file,withExtension:"js") else { throw StudyError("Missing optimiser resource.") }
            context.evaluateScript(try String(contentsOf:url,encoding:.utf8))
            if let error = context.exception { throw StudyError(error.toString()) }
        }
        context.setObject(sequences,forKeyedSubscript:"sequences" as NSString)
        context.setObject(FSRS.w,forKeyedSubscript:"weights" as NSString)
        context.evaluateScript("""
        var pending=[], output=null;
        function setTimeout(fn) { pending.push(fn); }
        OSRCore.fsrsOptimize(sequences,weights).then(function(result){ output=JSON.stringify(result); });
        while(pending.length) pending.shift()();
        """)
        guard let raw = context.objectForKeyedSubscript("output")?.toString(),
              let fit = try? JSONDecoder().decode(Result.self,from:Data(raw.utf8)),FSRS.valid(fit.w)
        else { throw StudyError("The optimiser did not produce a valid result.") }
        return fit
    }
}
