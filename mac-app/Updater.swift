// Built-in auto-updater for Socrates.app (GitHub Releases, private & public repos).
// Checks https://api.github.com/repos/<repo>/releases/latest for a newer Socrates-Mac.zip,
// verifies the pinned release signature and SHA-256 digest, extracts with ditto, atomically swaps the running
// .app bundle, and relaunches.

import AppKit
import CryptoKit
import Foundation

struct UpdateInfo: Sendable {
    var tag: String
    var title: String
    var notes: String
    var htmlURL: String
    var assetID: Int
    var assetName: String
    var assetURL: String
    var assetSize: Int
    var updatedAt: String
    var digest: String
    var signedAsset: String?
    var available: Bool
}

private final class StripAuthOnRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        var req = request
        guard request.url?.scheme == "https" else { completionHandler(nil); return }
        if response.url?.host != request.url?.host || response.url?.port != request.url?.port {
            req.setValue(nil, forHTTPHeaderField: "Authorization")
            req.setValue(nil, forHTTPHeaderField: "Accept")
        }
        completionHandler(req)
    }
}

final class AppUpdater: @unchecked Sendable {
    static let shared = AppUpdater()

    private let lock = NSLock()
    private var _latest: UpdateInfo?
    private var _lastChecked: Date?
    private var _lastError: String?
    private var _checking = false
    private var _installing = false
    private var _progress = ""
    private var timer: Timer?

    private static let autoCheckKey = "SocratesAutoCheckUpdates"
    private static let installedDigestKey = "SocratesInstalledAssetDigest"
    private static let installedUpdatedAtKey = "SocratesInstalledAssetUpdatedAt"
    private static let skippedDigestKey = "SocratesSkippedAssetDigest"

    var autoCheckEnabled: Bool {
        get {
            if UserDefaults.standard.object(forKey: Self.autoCheckKey) == nil { return true }
            return UserDefaults.standard.bool(forKey: Self.autoCheckKey)
        }
        set { UserDefaults.standard.set(newValue, forKey: Self.autoCheckKey) }
    }

    // Pinned: updates only ever come from this repository's releases. (A preference used to be
    // able to point the updater, and the GitHub token, at any other repository.)
    var repo: String { "ej-romanus/anki-ai-tutor" }

    private static let publisher = "SkqwukXI2qCEjJ5ctbHhJsRjjdKjRZjawqe6DNluKCM="
    private static func verified(_ row: String?, tag: String, digest: String) -> Bool {
        guard let fields = row?.split(separator: " "), fields.count == 3,
              fields[0] == "Socrates-Mac.zip", String(fields[1]) == digest,
              let raw = Data(base64Encoded: publisher),
              let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw),
              let signature = Data(base64Encoded: String(fields[2])) else { return false }
        let message = "neurogenesis-release-v1\n\(tag)\nSocrates-Mac.zip\n\(digest)\n"
        return key.isValidSignature(signature, for: Data(message.utf8))
    }

    private static let pendingDigestKey = "SocratesPendingAssetDigest"
    private static let pendingUpdatedAtKey = "SocratesPendingAssetUpdatedAt"
    private static let pendingTagKey = "SocratesPendingTag"

    /// An update counts as installed only once the new build is the one running: the old build
    /// records it as pending, and the new build (whose version matches the tag) confirms it here.
    /// If the swap failed, the old build is still running, the pending record is dropped and the
    /// update is offered again.
    private func confirmPendingInstall() {
        let d = UserDefaults.standard
        guard let tag = d.string(forKey: Self.pendingTagKey) else { return }
        if tag == "v\(currentVersion)" {
            if let v = d.string(forKey: Self.pendingDigestKey), !v.isEmpty { d.set(v, forKey: Self.installedDigestKey) }
            if let v = d.string(forKey: Self.pendingUpdatedAtKey), !v.isEmpty { d.set(v, forKey: Self.installedUpdatedAtKey) }
        }
        for k in [Self.pendingTagKey, Self.pendingDigestKey, Self.pendingUpdatedAtKey] { d.removeObject(forKey: k) }
    }

    /// Asks before replacing the app: an install request from the page alone isn't enough.
    @MainActor static func confirmInstall(tag: String?) -> Bool {
        let alert = NSAlert()
        let name = tag ?? ""
        alert.messageText = name.isEmpty ? "Install the update?" : "Install the update \(name)?"
        alert.informativeText = "The app will download it, check its signature, and restart."
        alert.addButton(withTitle: "Install and Restart")
        alert.addButton(withTitle: "Not Now")
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal() == .alertFirstButtonReturn
    }

    var latestTag: String? { locked { _latest?.tag } }

    var currentVersion: String {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.0"
    }

    var currentCommit: String {
        (Bundle.main.object(forInfoDictionaryKey: "SocratesBuildCommit") as? String) ?? ""
    }

    var currentBuildTime: String {
        (Bundle.main.object(forInfoDictionaryKey: "SocratesBuildTime") as? String) ?? ""
    }

    private func locked<T>(_ work: () -> T) -> T {
        lock.lock(); defer { lock.unlock() }; return work()
    }

    func statusDictionary() -> [String: Any] {
        locked {
            var out: [String: Any] = [
                "ok": true,
                "repo": repo,
                "currentVersion": currentVersion,
                "currentCommit": currentCommit,
                "currentBuildTime": currentBuildTime,
                "autoCheck": autoCheckEnabled,
                "checking": _checking,
                "installing": _installing,
                "progress": _progress,
                "available": _latest?.available ?? false,
            ]
            if let last = _lastChecked {
                out["lastChecked"] = Int(last.timeIntervalSince1970 * 1000)
            }
            if let err = _lastError, !err.isEmpty {
                out["error"] = err
            }
            if let info = _latest {
                out["latest"] = [
                    "tag": info.tag,
                    "title": info.title,
                    "notes": info.notes,
                    "htmlUrl": info.htmlURL,
                    "assetName": info.assetName,
                    "assetSize": info.assetSize,
                    "updatedAt": info.updatedAt,
                    "digest": info.digest,
                    "available": info.available,
                ]
            }
            return out
        }
    }

    /// Starts automatic launch + periodic (every 6 hours) background checks.
    @MainActor func startSchedule(onUpdateFound: @escaping @MainActor (UpdateInfo) -> Void) {
        timer?.invalidate()
        guard autoCheckEnabled else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self, self.autoCheckEnabled else { return }
            Task {
                if let info = try? await self.check(interactive: false), info.available {
                    let skipped = UserDefaults.standard.string(forKey: Self.skippedDigestKey)
                    let key = info.digest.isEmpty ? info.updatedAt : info.digest
                    if skipped != key {
                        await MainActor.run { onUpdateFound(info) }
                    }
                }
            }
        }
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { [weak self] _ in
            guard let self, self.autoCheckEnabled else { return }
            Task {
                if let info = try? await self.check(interactive: false), info.available {
                    let skipped = UserDefaults.standard.string(forKey: Self.skippedDigestKey)
                    let key = info.digest.isEmpty ? info.updatedAt : info.digest
                    if skipped != key {
                        await MainActor.run { onUpdateFound(info) }
                    }
                }
            }
        }
    }

    func skip(_ info: UpdateInfo) {
        let key = info.digest.isEmpty ? info.updatedAt : info.digest
        if !key.isEmpty { UserDefaults.standard.set(key, forKey: Self.skippedDigestKey) }
    }

    // MARK: GitHub Authentication (supports private repos via local gh / git credentials, or public repos with no token)

    private func runSimple(_ bin: String, _ args: [String], stdin: String? = nil, timeout: TimeInterval = 5) -> String? {
        guard FileManager.default.isExecutableFile(atPath: bin) else { return nil }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: bin)
        p.arguments = args
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        if let stdin {
            let inp = Pipe()
            p.standardInput = inp
            try? inp.fileHandleForWriting.write(contentsOf: Data(stdin.utf8))
            try? inp.fileHandleForWriting.close()
        } else {
            p.standardInput = FileHandle.nullDevice
        }
        do { try p.run() } catch { return nil }
        let deadline = Date().addingTimeInterval(timeout)
        while p.isRunning && Date() < deadline { Thread.sleep(forTimeInterval: 0.03) }
        if p.isRunning { p.terminate(); return nil }
        guard p.terminationStatus == 0 else { return nil }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    private func githubToken() -> String? {
        if let t = UserDefaults.standard.string(forKey: "GitHubToken")?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
            return t
        }
        let env = ProcessInfo.processInfo.environment
        if let t = (env["GH_TOKEN"] ?? env["GITHUB_TOKEN"])?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty {
            return t
        }
        let home = NSHomeDirectory()
        let ghCandidates = [
            "/opt/homebrew/bin/gh",
            "/usr/local/bin/gh",
            "\(home)/.local/bin/gh",
        ]
        for bin in ghCandidates {
            if let token = runSimple(bin, ["auth", "token"]) { return token }
        }
        // Fallback: ask git's configured credential helper for github.com (covers gh git-credential & macOS Keychain).
        for gitBin in ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"] {
            if let out = runSimple(gitBin, ["credential", "fill"], stdin: "protocol=https\nhost=github.com\n\n") {
                for line in out.components(separatedBy: .newlines) where line.hasPrefix("password=") {
                    let pw = String(line.dropFirst(9)).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !pw.isEmpty { return pw }
                }
            }
        }
        return nil
    }

    // MARK: Check for updates

    private static func parseISO(_ text: String) -> Date? {
        let f1 = ISO8601DateFormatter()
        f1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f1.date(from: text) { return d }
        let f2 = ISO8601DateFormatter()
        f2.formatOptions = [.withInternetDateTime]
        return f2.date(from: text)
    }

    private func isNewer(assetUpdatedAt: String, assetDigest: String, releaseNotes: String) -> Bool {
        confirmPendingInstall()
        if !assetDigest.isEmpty,
           let installedDigest = UserDefaults.standard.string(forKey: Self.installedDigestKey),
           installedDigest == assetDigest {
            return false
        }
        if !assetUpdatedAt.isEmpty,
           let installedAt = UserDefaults.standard.string(forKey: Self.installedUpdatedAtKey),
           installedAt == assetUpdatedAt {
            return false
        }
        // If this app's exact build commit is cited in the release notes AND the asset isn't newer than our build (+120s), we're already on it.
        if !currentCommit.isEmpty, releaseNotes.contains(currentCommit) {
            if let buildDate = Self.parseISO(currentBuildTime), let remoteDate = Self.parseISO(assetUpdatedAt) {
                if remoteDate.timeIntervalSince(buildDate) <= 180 { return false }
            } else {
                return false
            }
        }
        if let buildDate = Self.parseISO(currentBuildTime), let remoteDate = Self.parseISO(assetUpdatedAt) {
            return remoteDate.timeIntervalSince(buildDate) > 90
        }
        return true
    }

    func check(interactive: Bool = true) async throws -> UpdateInfo {
        let already = locked { () -> Bool in
            if _checking { return true }
            _checking = true
            _lastError = nil
            _progress = "Checking GitHub Releases…"
            return false
        }
        if already {
            if let existing = locked({ _latest }) { return existing }
            throw NSError(domain: "SocratesUpdater", code: 1, userInfo: [NSLocalizedDescriptionKey: "Already checking for updates."])
        }
        defer { locked { _checking = false; if !_installing { _progress = "" } } }

        let urlStr = "https://api.github.com/repos/\(repo)/releases/latest"
        guard let url = URL(string: urlStr) else {
            throw NSError(domain: "SocratesUpdater", code: 2, userInfo: [NSLocalizedDescriptionKey: "Invalid update repository URL."])
        }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("SocratesMac/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        let token = githubToken()
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if code == 404 || code == 401 || code == 403 {
                let msg = token == nil
                    ? "Couldn't reach private GitHub release (sign in with `gh auth login` or set GitHubToken)."
                    : "GitHub returned HTTP \(code) checking \(repo)."
                locked { _lastChecked = Date(); _lastError = msg }
                throw NSError(domain: "SocratesUpdater", code: code, userInfo: [NSLocalizedDescriptionKey: msg])
            }
            guard code == 200,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let assets = obj["assets"] as? [[String: Any]] else {
                let msg = "Unexpected GitHub release response (HTTP \(code))."
                locked { _lastChecked = Date(); _lastError = msg }
                throw NSError(domain: "SocratesUpdater", code: code, userInfo: [NSLocalizedDescriptionKey: msg])
            }
            guard let macAsset = assets.first(where: { ($0["name"] as? String) == "Socrates-Mac.zip" }) else {
                let msg = "Latest release does not contain Socrates-Mac.zip."
                locked { _lastChecked = Date(); _lastError = msg }
                throw NSError(domain: "SocratesUpdater", code: 404, userInfo: [NSLocalizedDescriptionKey: msg])
            }
            let tag = (obj["tag_name"] as? String) ?? ""
            let title = (obj["name"] as? String) ?? tag
            let notes = (obj["body"] as? String) ?? ""
            let htmlURL = (obj["html_url"] as? String) ?? "https://github.com/\(repo)/releases"
            let assetID = (macAsset["id"] as? Int) ?? 0
            let assetURL = (macAsset["url"] as? String) ?? "https://api.github.com/repos/\(repo)/releases/assets/\(assetID)"
            let assetSize = (macAsset["size"] as? Int) ?? 0
            let updatedAt = (macAsset["updated_at"] as? String) ?? (obj["published_at"] as? String) ?? ""
            let digest = (macAsset["digest"] as? String) ?? ""
            // Releases are tagged v<version> (see .github/workflows/release.yml); the same tag is this build.
            let signedAsset = notes.components(separatedBy: .newlines).first { $0.hasPrefix("Socrates-Mac.zip ") }
            let avail = tag.compare("v\(currentVersion)", options: .numeric) == .orderedDescending && isNewer(assetUpdatedAt: updatedAt, assetDigest: digest, releaseNotes: notes)

            let info = UpdateInfo(
                tag: tag, title: title, notes: notes, htmlURL: htmlURL,
                assetID: assetID, assetName: "Socrates-Mac.zip", assetURL: assetURL,
                assetSize: assetSize, updatedAt: updatedAt, digest: digest, signedAsset: signedAsset, available: avail
            )
            locked { _latest = info; _lastChecked = Date(); _lastError = nil }
            bridgeLog("Update check: latest=\(tag) assetUpdated=\(updatedAt) available=\(avail)")
            return info
        } catch {
            locked { _lastChecked = Date(); _lastError = error.localizedDescription }
            if interactive { bridgeLog("Update check failed: \(error.localizedDescription)") }
            throw error
        }
    }

    // MARK: Download, verify, atomically replace, and relaunch

    func install(_ info: UpdateInfo? = nil) async throws {
        let target: UpdateInfo
        if let info {
            target = info
        } else if let cached = locked({ _latest }) {
            target = cached
        } else {
            target = try await check(interactive: true)
        }
        // The GitHub token only ever goes to GitHub's API over https, and only a download
        // whose SHA-256 GitHub vouches for is installed.
        guard let url = URL(string: target.assetURL), url.scheme == "https", url.host == "api.github.com",
              url.path.hasPrefix("/repos/\(repo)/releases/assets/") else {
            throw NSError(domain: "SocratesUpdater", code: 10, userInfo: [NSLocalizedDescriptionKey: "Invalid update download URL."])
        }
        guard target.digest.lowercased().hasPrefix("sha256:"), target.digest.count == 71 else {
            throw NSError(domain: "SocratesUpdater", code: 10, userInfo: [NSLocalizedDescriptionKey: "This release has no SHA-256 checksum, so it can't be verified. Download it from GitHub by hand."])
        }

        let busy = locked { () -> Bool in
            if _installing { return true }
            _installing = true
            _lastError = nil
            _progress = "Downloading Socrates-Mac.zip…"
            return false
        }
        if busy { throw NSError(domain: "SocratesUpdater", code: 11, userInfo: [NSLocalizedDescriptionKey: "Update is already installing."]) }

        var failed = true
        defer { if failed { locked { _installing = false; _progress = "" } } }

        let token = githubToken()
        var req = URLRequest(url: url, timeoutInterval: 180)
        req.setValue("application/octet-stream", forHTTPHeaderField: "Accept")
        req.setValue("SocratesMac/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }

        let delegate = StripAuthOnRedirect()
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let (tempZip, resp) = try await session.download(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else {
            let msg = "Couldn't download update (HTTP \(code))."
            locked { _lastError = msg }
            throw NSError(domain: "SocratesUpdater", code: code, userInfo: [NSLocalizedDescriptionKey: msg])
        }

        locked { _progress = "Verifying download…" }
        let zipBytes = try Data(contentsOf: tempZip, options: .mappedIfSafe)
        guard zipBytes.count > 100_000 else {
            throw NSError(domain: "SocratesUpdater", code: 12, userInfo: [NSLocalizedDescriptionKey: "Downloaded update archive was unexpectedly small."])
        }
        do {
            let expected = String(target.digest.dropFirst(7)).lowercased()
            let actual = SHA256.hash(data: zipBytes).map { String(format: "%02x", $0) }.joined()
            guard target.tag.compare("v\(currentVersion)", options: .numeric) == .orderedDescending,
                  Self.verified(target.signedAsset, tag: target.tag, digest: actual) else {
                throw NSError(domain: "SocratesUpdater", code: 14, userInfo: [NSLocalizedDescriptionKey: "The release signature or version is invalid. No update was installed."])
            }
            guard actual == expected else {
                let msg = "Update checksum mismatch (expected \(expected.prefix(12))…, got \(actual.prefix(12))…)."
                locked { _lastError = msg }
                throw NSError(domain: "SocratesUpdater", code: 13, userInfo: [NSLocalizedDescriptionKey: msg])
            }
        }

        locked { _progress = "Extracting update…" }
        let stage = FileManager.default.temporaryDirectory.appendingPathComponent("socrates-update-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: stage, withIntermediateDirectories: true)
        let zipCopy = stage.appendingPathComponent("Socrates-Mac.zip")
        try FileManager.default.moveItem(at: tempZip, to: zipCopy)

        let unzip = Process()
        unzip.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        unzip.arguments = ["-x", "-k", zipCopy.path, stage.path]
        try unzip.run()
        unzip.waitUntilExit()
        guard unzip.terminationStatus == 0 else {
            throw NSError(domain: "SocratesUpdater", code: 14, userInfo: [NSLocalizedDescriptionKey: "Couldn't unpack Socrates-Mac.zip."])
        }

        let stagedApp = stage.appendingPathComponent("Socrates.app")
        let stagedBin = stagedApp.appendingPathComponent("Contents/MacOS/Socrates")
        guard FileManager.default.isExecutableFile(atPath: stagedBin.path) else {
            throw NSError(domain: "SocratesUpdater", code: 15, userInfo: [NSLocalizedDescriptionKey: "Downloaded archive doesn't contain a valid Socrates.app."])
        }

        // The app's signature must be intact (every file as signed) before quarantine comes off.
        let verify = Process()
        verify.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
        verify.arguments = ["--verify", "--deep", "--strict", stagedApp.path]
        verify.standardOutput = FileHandle.nullDevice
        verify.standardError = FileHandle.nullDevice
        try verify.run()
        verify.waitUntilExit()
        guard verify.terminationStatus == 0 else {
            let msg = "The downloaded update's code signature didn't verify, so it wasn't installed."
            locked { _lastError = msg }
            throw NSError(domain: "SocratesUpdater", code: 16, userInfo: [NSLocalizedDescriptionKey: msg])
        }

        // Remove quarantine attribute so macOS relaunches smoothly.
        let xattr = Process()
        xattr.executableURL = URL(fileURLWithPath: "/usr/bin/xattr")
        xattr.arguments = ["-dr", "com.apple.quarantine", stagedApp.path]
        try? xattr.run()
        xattr.waitUntilExit()

        // Choose destination: current bundle path if writable (and not inside App Translocation / read-only DMG), else /Applications/Socrates.app.
        let currentApp = Bundle.main.bundleURL
        let translocated = currentApp.path.contains("/AppTranslocation/") || currentApp.path.hasPrefix("/Volumes/")
        let destApp: URL
        if !translocated && FileManager.default.isWritableFile(atPath: currentApp.deletingLastPathComponent().path) {
            destApp = currentApp
        } else {
            let apps = URL(fileURLWithPath: "/Applications")
            let dir = FileManager.default.isWritableFile(atPath: apps.path)
                ? apps
                : FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            destApp = dir.appendingPathComponent("Socrates.app")
        }

        // Record it as pending; the new build confirms it once it is the one running (confirmPendingInstall).
        UserDefaults.standard.set(target.tag, forKey: Self.pendingTagKey)
        UserDefaults.standard.set(target.digest, forKey: Self.pendingDigestKey)
        UserDefaults.standard.set(target.updatedAt, forKey: Self.pendingUpdatedAtKey)
        UserDefaults.standard.removeObject(forKey: Self.skippedDigestKey)
        UserDefaults.standard.synchronize()

        locked { _progress = "Installing and relaunching…" }
        let pid = ProcessInfo.processInfo.processIdentifier
        let backupApp = destApp.deletingLastPathComponent().appendingPathComponent(".Socrates.app.old.\(pid)")
        let helper = stage.appendingPathComponent("apply-update.sh")
        let script = """
        #!/bin/sh
        PID="$1"
        STAGED="$2"
        DEST="$3"
        BACKUP="$4"
        STAGE_DIR="$5"
        # Never replace the bundle while the previous process still owns
        # the local bridge. A slow quit must not start a second copy.
        while kill -0 "$PID" 2>/dev/null; do
          sleep 0.5
        done
        rm -rf "$BACKUP"
        if [ -e "$DEST" ]; then
          mv "$DEST" "$BACKUP" || exit 1
        fi
        if mv "$STAGED" "$DEST"; then
          rm -rf "$BACKUP" "$STAGE_DIR"
          /usr/bin/open "$DEST"
        else
          if [ -e "$BACKUP" ]; then mv "$BACKUP" "$DEST"; fi
          exit 1
        fi
        """
        try Data(script.utf8).write(to: helper)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: helper.path)

        let launch = Process()
        launch.executableURL = URL(fileURLWithPath: "/bin/sh")
        launch.arguments = [helper.path, String(pid), stagedApp.path, destApp.path, backupApp.path, stage.path]
        launch.standardInput = FileHandle.nullDevice
        launch.standardOutput = FileHandle.nullDevice
        launch.standardError = FileHandle.nullDevice
        try launch.run()

        failed = false
        bridgeLog("Applying update \(target.tag) -> \(destApp.path) and relaunching…")
        await MainActor.run {
            NSApp.terminate(nil)
        }
    }
}
