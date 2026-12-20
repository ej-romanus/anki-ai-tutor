// Runs the Mac app's built-in bridge (CompanionServer in Bridge.swift) on its
// own, with no window, so anki-socratic/contracts/run.mjs can test it:
//   swiftc -o contract-host ContractHost/main.swift Bridge.swift HeadlessAnki.swift Updater.swift \
//     -framework AppKit -framework Network -framework Vision -lsqlite3
//   ./contract-host 18767
// Prints TOKEN=<device token> and CODE=<pairing code> once it listens.
import Foundation

func bridgeLog(_ line: String) { print("bridge: \(line)") }

let contractPort = UInt16(CommandLine.arguments.dropFirst().first ?? "") ?? 18767
var contractConfig = CompanionServer.Config()
contractConfig.port = contractPort
contractConfig.log = bridgeLog
contractConfig.stateDirectory = FileManager.default.temporaryDirectory.appendingPathComponent("osr-contract-\(getpid())")
if let ac = ProcessInfo.processInfo.environment["ANKICONNECT_URL"], let u = URL(string: ac) { contractConfig.ankiConnect = u }

Task {
    do {
        try await CompanionServer.shared.start(contractConfig)
    } catch {
        print("START FAILED: \(error.localizedDescription)")
        exit(1)
    }
    print("TOKEN=\(CompanionServer.shared.localAppToken())")
    print("CODE=\(CompanionServer.shared.newCode())")
    fflush(stdout)
}
dispatchMain()
