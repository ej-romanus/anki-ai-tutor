using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace SocratesWin;

/// <summary>
/// Built-in native Windows Socratic Bridge:
/// - Serves the bundled dist/web HTML app on http://127.0.0.1:18765/
/// - Auto-pairs the local WebView2 window with a persistent Bearer token
/// - Runs signed-in CLIs (claude, gemini, codex, agy) without API keys or Node.js
/// - Proxies allowlisted AnkiConnect actions to 127.0.0.1:8765
/// - Scans %APPDATA%\Anki2\addons21\ for Ankimon (1908235722) & Onigiri Kitchen (427107295)
/// - Syncs with AnkiWeb through the bundled Anki engine (HeadlessAnki.cs)
/// - Checks GitHub Releases (ej-romanus/anki-ai-tutor) for Socrates-Windows.zip updates
/// </summary>
public sealed class BridgeServer : IDisposable
{
    private const string UpdateRepo = "ej-romanus/anki-ai-tutor";
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30) };

    private static readonly HashSet<string> AllowedAnkiConnectActions = new(StringComparer.Ordinal)
    {
        // Same list as socratic-bridge.mjs. No "multi" (it would smuggle any action past this
        // list) and no "retrieveMediaFile" / media "path" / "url" (local file read, SSRF).
        "version", "deckNames", "deckNamesAndIds", "modelNames", "modelNamesAndIds",
        "modelFieldNames", "modelTemplates", "modelStyling", "findNotes", "notesInfo",
        "findCards", "cardsInfo", "createDeck", "createModel", "addNote", "updateNoteFields",
        "updateNoteTags", "addTags", "suspend", "unsuspend", "deleteNotes",
        "getReviewsOfCards", "insertReviews", "forgetCards", "setDueDate",
        "setSpecificValueOfCard", "changeDeck", "deleteDecks", "setDeckConfigId",
        "storeMediaFile", "sync"
    };

    // Per-action checks on the params, mirroring vetAnkiRequest in socratic-bridge.mjs.
    private static string? VetAnkiConnect(JsonElement root, string action)
    {
        if (!AllowedAnkiConnectActions.Contains(action)) return $"AnkiConnect action '{action}' is not allowed.";
        var p = root.TryGetProperty("params", out var pv) && pv.ValueKind == JsonValueKind.Object ? pv : default;
        bool Has(string k) => p.ValueKind == JsonValueKind.Object && p.TryGetProperty(k, out _);
        switch (action)
        {
            case "addNote":
            case "updateNoteFields":
                if (!Has("note") || p.GetProperty("note").ValueKind != JsonValueKind.Object) return "A note is needed.";
                foreach (var k in new[] { "picture", "audio", "video" })
                    if (p.GetProperty("note").TryGetProperty(k, out _)) return "Notes can't fetch media through the bridge.";
                break;
            case "storeMediaFile":
                if (Has("path") || Has("url")) return "Media must be sent as data.";
                if (!Has("filename") || p.GetProperty("filename").ValueKind != JsonValueKind.String) return "A file name is needed.";
                var fn = p.GetProperty("filename").GetString() ?? "";
                if (fn.Length is 0 or > 120 || fn.IndexOfAny(new[] { '\\', '/', ':', '*', '?', '"', '<', '>', '|' }) >= 0 || fn.Trim('.').Length == 0)
                    return "That media file name isn't allowed.";
                if (!Has("data") || p.GetProperty("data").ValueKind != JsonValueKind.String) return "Media data is needed.";
                break;
            case "setSpecificValueOfCard":
                if (!Has("keys") || p.GetProperty("keys").ValueKind != JsonValueKind.Array) return "Keys are needed.";
                foreach (var k in p.GetProperty("keys").EnumerateArray())
                    if (k.ValueKind != JsonValueKind.String || k.GetString() is not ("flags" or "ivl" or "reps" or "lapses")) return "Only flags, ivl, reps and lapses can be set.";
                break;
        }
        return null;
    }

    private static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8",
        [".js"] = "application/javascript; charset=utf-8",
        [".mjs"] = "application/javascript; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".json"] = "application/json; charset=utf-8",
        [".svg"] = "image/svg+xml",
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".webp"] = "image/webp",
        [".gif"] = "image/gif",
        [".woff2"] = "font/woff2",
        [".wav"] = "audio/wav",
        [".mp3"] = "audio/mpeg",
        [".ico"] = "image/x-icon",
        [".wasm"] = "application/wasm"
    };

    private readonly int _port;
    private readonly string _webDir;
    private readonly string _dataDir;
    private readonly HttpListener _listener = new();
    private readonly CancellationTokenSource _cts = new();
    private readonly string _buildCommit;
    private readonly string _buildTime;
    private readonly string _buildVersion;
    private bool _autoCheckUpdate = true;
    private long? _lastUpdateCheckMs;
    private bool _updateAvailable;
    private string? _latestTag;
    private string? _latestDownloadUrl;
    private string? _updateError;
    private readonly HeadlessAnki _anki;

    public string LocalAppToken { get; }

    public BridgeServer(int port, string webDir, string dataDir)
    {
        _port = port;
        _webDir = Path.GetFullPath(webDir);
        _dataDir = dataDir;
        LocalAppToken = LoadOrCreateToken(Path.Combine(dataDir, "bridge-token.txt"));
        _anki = new HeadlessAnki(Path.Combine(dataDir, "ankiweb"));

        var metaPath = Path.Combine(AppContext.BaseDirectory, "build-meta.json");
        _buildCommit = "windows";
        _buildTime = DateTime.UtcNow.ToString("O");
        _buildVersion = typeof(BridgeServer).Assembly.GetName().Version?.ToString(3) ?? "dev";
        if (File.Exists(metaPath))
        {
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(metaPath));
                if (doc.RootElement.TryGetProperty("commit", out var c)) _buildCommit = c.GetString() ?? _buildCommit;
                if (doc.RootElement.TryGetProperty("builtAt", out var t)) _buildTime = t.GetString() ?? _buildTime;
                if (doc.RootElement.TryGetProperty("version", out var v)) _buildVersion = v.GetString() ?? _buildVersion;
            }
            catch { }
        }

        if (!Http.DefaultRequestHeaders.UserAgent.Any())
        {
            Http.DefaultRequestHeaders.UserAgent.ParseAdd("SocratesWindows/2.6");
        }
    }

    private static string LoadOrCreateToken(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                var existing = File.ReadAllText(path).Trim();
                if (existing.Length >= 24) return existing;
            }
        }
        catch { }

        var bytes = RandomNumberGenerator.GetBytes(24);
        var token = Convert.ToHexString(bytes).ToLowerInvariant();
        try { File.WriteAllText(path, token); } catch { }
        return token;
    }

    public void Start()
    {
        _listener.Prefixes.Add($"http://127.0.0.1:{_port}/");
        _listener.Start();
        _ = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener.IsListening)
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await _listener.GetContextAsync();
            }
            catch
            {
                break;
            }
            _ = Task.Run(() => HandleContextAsync(ctx), ct);
        }
    }

    private async Task HandleContextAsync(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        try
        {
            var rawPath = req.Url?.AbsolutePath ?? "/";
            var path = Uri.UnescapeDataString(rawPath);

            // CORS for same-origin / localhost
            var origin = req.Headers["Origin"];
            if (!string.IsNullOrEmpty(origin) &&
                (origin.StartsWith($"http://127.0.0.1:{_port}", StringComparison.OrdinalIgnoreCase) ||
                 origin.StartsWith($"http://localhost:{_port}", StringComparison.OrdinalIgnoreCase)))
            {
                res.Headers["Access-Control-Allow-Origin"] = origin;
                res.Headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-OSR-Token";
                res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
            }

            if (req.HttpMethod == "OPTIONS")
            {
                res.StatusCode = 204;
                res.Close();
                return;
            }

            if (path.StartsWith("/api/", StringComparison.Ordinal))
            {
                if (!IsAuthorized(req))
                {
                    await WriteJsonAsync(res, 401, new { ok = false, paired = false, error = "Pairing required." });
                    return;
                }

                await HandleApiAsync(req, res, path);
                return;
            }

            await ServeStaticAsync(res, path);
        }
        catch (Exception ex)
        {
            try
            {
                await WriteJsonAsync(res, 500, new { ok = false, error = ex.Message });
            }
            catch { }
        }
    }

    // The page sends its token as X-OSR-Token (bridge_auth.js), as it does to every other
    // bridge; Authorization: Bearer is accepted too.
    private bool IsAuthorized(HttpListenerRequest req)
    {
        var provided = (req.Headers["X-OSR-Token"] ?? "").Trim();
        if (provided.Length == 0)
        {
            var auth = req.Headers["Authorization"] ?? "";
            if (!auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return false;
            provided = auth["Bearer ".Length..].Trim();
        }
        if (provided.Length == 0) return false;
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(provided),
            Encoding.UTF8.GetBytes(LocalAppToken));
    }

    private async Task HandleApiAsync(HttpListenerRequest req, HttpListenerResponse res, string path)
    {
        if (path == "/api/ai/health")
        {
            var tools = DetectCliTools();
            var accounts = new Dictionary<string, object>();
            foreach (var (key, label) in new[] { ("claude", "Claude"), ("gemini", "Gemini"), ("chatgpt", "ChatGPT"), ("antigravity", "Antigravity") })
            {
                var bin = key == "chatgpt" ? "codex" : key == "antigravity" ? "agy" : key;
                var installed = tools.ContainsKey(bin);
                accounts[key] = new
                {
                    provider = key,
                    installed,
                    signedIn = installed,
                    account = installed ? $"{label} CLI" : "",
                    detail = installed ? "Detected on Windows PATH" : $"Install {bin} CLI to use {label} without an API key",
                    canSignInInApp = installed,
                    canSignOut = false
                };
            }

            await WriteJsonAsync(res, 200, new
            {
                ok = true,
                paired = true,
                platform = "win32",
                native = true,
                lan = false,
                lanUrl = $"http://127.0.0.1:{_port}",
                tailscaleUrl = (string?)null,
                tailscaleIpUrl = (string?)null,
                providers = new
                {
                    antigravity = tools.ContainsKey("agy"),
                    claude = tools.ContainsKey("claude") || tools.ContainsKey("agy"),
                    gemini = tools.ContainsKey("gemini") || tools.ContainsKey("agy"),
                    chatgpt = tools.ContainsKey("codex")
                },
                accounts
            });
            return;
        }

        if (path == "/api/ai/models")
        {
            await WriteJsonAsync(res, 200, new
            {
                ok = true,
                providers = new
                {
                    claude = new[]
                    {
                        new { id = "sonnet", label = "Claude Sonnet", sub = "Fast, balanced", efforts = new[] { "low", "medium", "high" } },
                        new { id = "opus", label = "Claude Opus", sub = "Deepest reasoning", efforts = new[] { "low", "medium", "high" } },
                        new { id = "haiku", label = "Claude Haiku", sub = "Fastest", efforts = new[] { "low", "medium" } }
                    },
                    gemini = new[]
                    {
                        new { id = "gemini-2.5-pro", label = "Gemini 2.5 Pro", sub = "Strongest reasoning", efforts = new[] { "low", "medium", "high" } },
                        new { id = "gemini-2.5-flash", label = "Gemini 2.5 Flash", sub = "Fast & capable", efforts = new[] { "low", "medium" } }
                    },
                    chatgpt = new[]
                    {
                        new { id = "gpt-5", label = "GPT-5 (Codex)", sub = "ChatGPT subscription", efforts = new[] { "low", "medium", "high" } },
                        new { id = "o4-mini", label = "o4-mini", sub = "Fast reasoning", efforts = new[] { "low", "medium" } }
                    }
                }
            });
            return;
        }

        if (path == "/api/ai/ask" && req.HttpMethod == "POST")
        {
            var body = await ReadBodyAsync(req);
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body);
            var root = doc.RootElement;
            var provider = root.TryGetProperty("provider", out var pv) ? (pv.GetString() ?? "claude") : "claude";
            var model = root.TryGetProperty("model", out var mv) ? (mv.GetString() ?? "") : "";
            var prompt = BuildPrompt(root);
            var (answer, usedModel, usedProvider) = await RunCliAskAsync(provider, model, prompt);
            await WriteJsonAsync(res, 200, new { ok = true, answer, text = answer, model = usedModel, provider = usedProvider });
            return;
        }

        if ((path == "/api/ai/login" || path == "/api/ai/logout") && req.HttpMethod == "POST")
        {
            var body = await ReadBodyAsync(req);
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body);
            var provider = doc.RootElement.TryGetProperty("provider", out var pv) ? (pv.GetString() ?? "claude") : "claude";
            var cmd = provider switch
            {
                "gemini" => "gemini",
                "chatgpt" => "codex login",
                "antigravity" => "agy auth login",
                _ => "claude login"
            };
            try
            {
                Process.Start(new ProcessStartInfo("cmd.exe", $"/k {cmd}") { UseShellExecute = true });
                await WriteJsonAsync(res, 200, new { ok = true, message = $"Opened Windows terminal to run `{cmd}`." });
            }
            catch (Exception ex)
            {
                await WriteJsonAsync(res, 500, new { ok = false, error = ex.Message });
            }
            return;
        }

        if (path.StartsWith("/api/anki/", StringComparison.Ordinal))
        {
            await HandleHeadlessAnkiAsync(req, res, path);
            return;
        }

        if (path == "/api/ankiconnect" && req.HttpMethod == "POST")
        {
            var body = await ReadBodyAsync(req);
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body);
            var action = doc.RootElement.TryGetProperty("action", out var av) ? (av.GetString() ?? "") : "";
            var refusal = VetAnkiConnect(doc.RootElement, action);
            if (refusal != null)
            {
                await WriteJsonAsync(res, 403, new { error = refusal });
                return;
            }
            using var content = new StringContent(body, Encoding.UTF8, "application/json");
            using var resp = await Http.PostAsync("http://127.0.0.1:8765/", content);
            var respText = await resp.Content.ReadAsStringAsync();
            res.StatusCode = (int)resp.StatusCode;
            res.ContentType = "application/json; charset=utf-8";
            var bytes = Encoding.UTF8.GetBytes(respText);
            await res.OutputStream.WriteAsync(bytes);
            res.Close();
            return;
        }

        if (path == "/api/media" && req.HttpMethod == "GET")
        {
            var rawName = req.QueryString["name"] ?? "";
            var mediaRes = ReadLocalAnkiMedia(rawName);
            await WriteJsonAsync(res, mediaRes != null ? 200 : 404, mediaRes ?? (object)new { ok = false, error = "Media file not found in local Anki collection.media." });
            return;
        }

        if (path == "/api/addons/local" && req.HttpMethod == "GET")
        {
            await WriteJsonAsync(res, 200, new { ok = true, addons = ScanLocalAnkiAddons() });
            return;
        }

        if (path == "/api/addons/import" && req.HttpMethod == "POST")
        {
            var body = await ReadBodyAsync(req);
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body);
            var id = doc.RootElement.TryGetProperty("id", out var idv) ? (idv.GetString() ?? "") : "";
            var imported = ImportLocalAnkiAddon(id);
            await WriteJsonAsync(res, imported != null ? 200 : 404, imported ?? (object)new { ok = false, error = $"Add-on {id} not found in %APPDATA%\\Anki2\\addons21." });
            return;
        }

        if (path == "/api/app/update" && req.HttpMethod == "GET")
        {
            await WriteJsonAsync(res, 200, UpdateStatusPayload());
            return;
        }

        if (path == "/api/app/update/check" && req.HttpMethod == "POST")
        {
            await CheckForUpdateAsync();
            await WriteJsonAsync(res, 200, UpdateStatusPayload());
            return;
        }

        if (path == "/api/app/update/autocheck" && req.HttpMethod == "POST")
        {
            var body = await ReadBodyAsync(req);
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(body) ? "{}" : body);
            if (doc.RootElement.TryGetProperty("enabled", out var ev)) _autoCheckUpdate = ev.GetBoolean();
            await WriteJsonAsync(res, 200, UpdateStatusPayload());
            return;
        }

        if (path == "/api/app/update/install" && req.HttpMethod == "POST")
        {
            var targetUrl = _latestDownloadUrl ?? $"https://github.com/{UpdateRepo}/releases/latest";
            try { Process.Start(new ProcessStartInfo(targetUrl) { UseShellExecute = true }); } catch { }
            await WriteJsonAsync(res, 200, new { ok = true, message = "Opened latest Windows release download in your browser." });
            return;
        }

        await WriteJsonAsync(res, 404, new { ok = false, error = "Unknown API endpoint." });
    }

    // AnkiWeb sync through the bundled Anki engine; same routes and answers as socratic-bridge.mjs.
    // Request bodies (which carry the AnkiWeb password on login) are never logged.
    private async Task HandleHeadlessAnkiAsync(HttpListenerRequest req, HttpListenerResponse res, string path)
    {
        try
        {
            if (path == "/api/anki/status" && req.HttpMethod == "GET")
            {
                var refresh = req.QueryString["refresh"] == "1";
                if (_anki.Running)
                {
                    try { await WriteJsonAsync(res, 200, await _anki.CallAsync("status", new System.Text.Json.Nodes.JsonObject())); return; }
                    catch { }
                }
                await WriteJsonAsync(res, 200, _anki.FastStatus(refresh));
                return;
            }

            if (req.HttpMethod != "POST" || !(path is "/api/anki/call" or "/api/anki/login" or "/api/anki/logout"))
            {
                await WriteJsonAsync(res, 404, new { error = "Not found." });
                return;
            }

            System.Text.Json.Nodes.JsonObject? body;
            try { body = System.Text.Json.Nodes.JsonNode.Parse(await ReadBodyAsync(req) is { Length: > 0 } b ? b : "{}") as System.Text.Json.Nodes.JsonObject; }
            catch { body = null; }
            if (body == null)
            {
                await WriteJsonAsync(res, 400, new { error = "Invalid JSON request body." });
                return;
            }

            if (path == "/api/anki/call")
            {
                var tool = body["tool"] is System.Text.Json.Nodes.JsonValue tv && tv.TryGetValue<string>(out var t) ? t : "";
                if (!HeadlessAnki.Tools.Contains(tool))
                {
                    await WriteJsonAsync(res, 403, new { error = $"Headless Anki tool \"{tool}\" is not allowed through the bridge." });
                    return;
                }
                var input = body["input"] ?? new System.Text.Json.Nodes.JsonObject();
                if (input is not System.Text.Json.Nodes.JsonObject)
                {
                    await WriteJsonAsync(res, 400, new { error = "input must be a JSON object." });
                    return;
                }
                await WriteJsonAsync(res, 200, await _anki.CallAsync(tool, input));
                return;
            }

            // login {user, pass} / logout {}: worker tools kept out of /api/anki/call on purpose.
            var login = path == "/api/anki/login";
            var account = new System.Text.Json.Nodes.JsonObject();
            if (login)
            {
                static string Field(System.Text.Json.Nodes.JsonObject o, string k, int max) =>
                    o[k] is System.Text.Json.Nodes.JsonValue v && v.TryGetValue<string>(out var x) ? (x.Length > max ? x[..max] : x) : "";
                account["user"] = Field(body, "user", 320);
                account["pass"] = Field(body, "pass", 1024);
            }
            var result = await _anki.CallAsync(login ? "login" : "logout", account);
            var failed = result is System.Text.Json.Nodes.JsonObject ro && ro["ok"] is System.Text.Json.Nodes.JsonValue ok && ok.TryGetValue<bool>(out var okv) && !okv;
            await WriteJsonAsync(res, failed ? 400 : 200, result);
        }
        catch (HttpError ex)
        {
            await WriteJsonAsync(res, ex.Status, new { error = ex.Message });
        }
        catch (Exception ex)
        {
            await WriteJsonAsync(res, 500, new { error = ex.Message });
        }
    }

    private object UpdateStatusPayload() => new
    {
        ok = true,
        repo = UpdateRepo,
        platform = "win32",
        currentVersion = _buildVersion,
        currentCommit = _buildCommit,
        currentBuildTime = _buildTime,
        autoCheck = _autoCheckUpdate,
        checking = false,
        installing = false,
        progress = "",
        available = _updateAvailable,
        // the page's Settings › App updates reads latest.title/tag (ui_sync.js)
        latest = _latestTag == null ? null : new { tag = _latestTag, title = "Neurogenesis " + _latestTag },
        latestTag = _latestTag,
        downloadUrl = _latestDownloadUrl,
        lastChecked = _lastUpdateCheckMs,
        error = _updateError
    };

    private async Task CheckForUpdateAsync()
    {
        _updateError = null;
        try
        {
            var url = $"https://api.github.com/repos/{UpdateRepo}/releases/latest";
            var json = await Http.GetStringAsync(url);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            _latestTag = root.TryGetProperty("tag_name", out var tv) ? tv.GetString() : null;
            _latestDownloadUrl = null;
            if (root.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
            {
                foreach (var a in assets.EnumerateArray())
                {
                    var name = a.TryGetProperty("name", out var nv) ? nv.GetString() : "";
                    if (string.Equals(name, "Socrates-Windows.zip", StringComparison.OrdinalIgnoreCase))
                    {
                        _latestDownloadUrl = a.TryGetProperty("browser_download_url", out var dv) ? dv.GetString() : null;
                        if (a.TryGetProperty("updated_at", out var uv) &&
                            DateTime.TryParse(uv.GetString(), out var remoteUpdated) &&
                            DateTime.TryParse(_buildTime, out var localBuilt))
                        {
                            _updateAvailable = remoteUpdated.ToUniversalTime() > localBuilt.ToUniversalTime().AddMinutes(2);
                        }
                        break;
                    }
                }
            }
            // Releases are tagged v<version> (see .github/workflows/release.yml); the same tag is this build.
            if (string.Equals(_latestTag, "v" + _buildVersion, StringComparison.OrdinalIgnoreCase)) _updateAvailable = false;
            _lastUpdateCheckMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
        catch (Exception ex)
        {
            _updateError = ex.Message;
        }
    }

    private static Dictionary<string, string> DetectCliTools()
    {
        var found = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var pathDirs = (Environment.GetEnvironmentVariable("PATH") ?? "")
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .ToList();
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        pathDirs.Add(Path.Combine(appData, "npm"));
        pathDirs.Add(Path.Combine(localAppData, "Programs", "claude"));
        pathDirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin"));

        foreach (var bin in new[] { "claude", "gemini", "codex", "agy" })
        {
            foreach (var dir in pathDirs)
            {
                if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) continue;
                foreach (var ext in new[] { ".cmd", ".exe", ".bat", "" })
                {
                    var full = Path.Combine(dir, bin + ext);
                    if (File.Exists(full))
                    {
                        found[bin] = full;
                        break;
                    }
                }
                if (found.ContainsKey(bin)) break;
            }
        }
        return found;
    }

    private static string BuildPrompt(JsonElement root)
    {
        var sb = new StringBuilder();
        if (root.TryGetProperty("system", out var sys) && sys.ValueKind == JsonValueKind.String)
        {
            var s = sys.GetString();
            if (!string.IsNullOrWhiteSpace(s)) sb.AppendLine(s).AppendLine();
        }
        if (root.TryGetProperty("prompt", out var pr) && pr.ValueKind == JsonValueKind.String)
        {
            sb.Append(pr.GetString());
        }
        else if (root.TryGetProperty("messages", out var msgs) && msgs.ValueKind == JsonValueKind.Array)
        {
            foreach (var m in msgs.EnumerateArray())
            {
                var role = m.TryGetProperty("role", out var r) ? r.GetString() : "user";
                var content = m.TryGetProperty("content", out var c) ? c.GetString() : "";
                sb.AppendLine($"{role}: {content}");
            }
        }
        return sb.ToString().Trim();
    }

    private static async Task<(string Answer, string Model, string Provider)> RunCliAskAsync(string provider, string model, string prompt)
    {
        var tools = DetectCliTools();
        string bin = provider switch
        {
            "gemini" when tools.ContainsKey("gemini") => "gemini",
            "chatgpt" when tools.ContainsKey("codex") => "codex",
            "antigravity" when tools.ContainsKey("agy") => "agy",
            _ when tools.ContainsKey("claude") => "claude",
            _ when tools.ContainsKey("gemini") => "gemini",
            _ when tools.ContainsKey("codex") => "codex",
            _ when tools.ContainsKey("agy") => "agy",
            _ => throw new InvalidOperationException("No AI CLI (claude, gemini, codex, or agy) found on Windows PATH. Install one or add an API key in Settings.")
        };

        var exe = tools[bin];
        var args = bin switch
        {
            // The tutor only needs text back: no tools, no project settings or MCP servers,
            // and Codex sandboxed read-only (same flags as socratic-bridge.mjs).
            "claude" => "-p --tools \"\" --setting-sources \"\" --strict-mcp-config" + (string.IsNullOrWhiteSpace(model) ? "" : $" --model \"{SanitizeModel(model)}\""),
            "gemini" => string.IsNullOrWhiteSpace(model) ? "" : $"-m \"{SanitizeModel(model)}\"",
            "codex" => "exec --skip-git-repo-check --ephemeral -s read-only" + (string.IsNullOrWhiteSpace(model) ? "" : $" -m \"{SanitizeModel(model)}\"") + " -",
            _ => "chat"
        };

        var psi = new ProcessStartInfo
        {
            FileName = exe.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase) || exe.EndsWith(".bat", StringComparison.OrdinalIgnoreCase)
                ? "cmd.exe"
                : exe,
            Arguments = exe.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase) || exe.EndsWith(".bat", StringComparison.OrdinalIgnoreCase)
                ? $"/c \"\"{exe}\" {args}\""
                : args,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        // Signed-in subscriptions only: never bill an API key that happens to be in the environment.
        foreach (var k in new[] { "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY" })
            psi.Environment.Remove(k);

        using var proc = Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {bin}.");
        await proc.StandardInput.WriteAsync(prompt);
        proc.StandardInput.Close();

        var stdoutTask = proc.StandardOutput.ReadToEndAsync();
        var stderrTask = proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync();

        var stdout = (await stdoutTask).Trim();
        var stderr = (await stderrTask).Trim();
        if (proc.ExitCode != 0 && string.IsNullOrEmpty(stdout))
        {
            throw new InvalidOperationException(string.IsNullOrEmpty(stderr) ? $"{bin} exited with code {proc.ExitCode}" : stderr);
        }
        return (stdout, string.IsNullOrWhiteSpace(model) ? bin : model, bin == "codex" ? "chatgpt" : bin);
    }

    private static string SanitizeModel(string model)
    {
        var sb = new StringBuilder();
        foreach (var ch in model)
        {
            if (char.IsLetterOrDigit(ch) || ch is '-' or '.' or '_' or ':') sb.Append(ch);
        }
        return sb.ToString();
    }

    private static object? ReadLocalAnkiMedia(string rawName)
    {
        var name = (rawName ?? "").Trim();
        if (string.IsNullOrEmpty(name) || name.Contains('/') || name.Contains('\\') || name.Contains("..")) return null;
        var ankiBase = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Anki2");
        if (!Directory.Exists(ankiBase)) return null;
        var dirs = new List<string> { Path.Combine(ankiBase, "User 1", "collection.media") };
        foreach (var sub in Directory.GetDirectories(ankiBase))
        {
            var cm = Path.Combine(sub, "collection.media");
            if (!dirs.Contains(cm)) dirs.Add(cm);
        }
        foreach (var dir in dirs)
        {
            var full = Path.Combine(dir, name);
            if (!File.Exists(full)) continue;
            var bytes = File.ReadAllBytes(full);
            if (bytes.Length == 0) continue;
            var ext = Path.GetExtension(full);
            var mime = MimeTypes.TryGetValue(ext, out var m) ? m.Split(';')[0] : "application/octet-stream";
            return new { ok = true, name, type = mime, data = Convert.ToBase64String(bytes) };
        }
        return null;
    }

    private static List<object> ScanLocalAnkiAddons()
    {
        var list = new List<object>();
        var addonsDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "Anki2", "addons21");
        if (!Directory.Exists(addonsDir)) return list;

        foreach (var (id, name) in new[] { ("1908235722", "Ankimon"), ("427107295", "Onigiri Kitchen") })
        {
            var dir = Path.Combine(addonsDir, id);
            if (!Directory.Exists(dir)) continue;
            list.Add(new { id, name, path = dir, found = true });
        }
        return list;
    }

    private static object? ImportLocalAnkiAddon(string id)
    {
        if (id != "1908235722" && id != "427107295") return null;
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "Anki2", "addons21", id);
        if (!Directory.Exists(dir)) return null;

        var files = new Dictionary<string, string>();
        var userFilesDir = Path.Combine(dir, "user_files");
        if (Directory.Exists(userFilesDir))
        {
            foreach (var name in new[] { "mainpokemon.json", "mypokemon.json", "items.json", "badges.json", "settings.json" })
            {
                var fp = Path.Combine(userFilesDir, name);
                if (File.Exists(fp) && new FileInfo(fp).Length < 2_000_000)
                {
                    try { files[name] = File.ReadAllText(fp); } catch { }
                }
            }
        }
        // The page reads the same shape socratic-bridge.mjs sends: collection + teamIds for Ankimon.
        var collection = new List<JsonElement>();
        if (files.TryGetValue("mypokemon.json", out var mine))
        {
            try
            {
                using var d = JsonDocument.Parse(mine);
                if (d.RootElement.ValueKind == JsonValueKind.Array)
                    foreach (var e in d.RootElement.EnumerateArray()) collection.Add(e.Clone());
            }
            catch { }
        }
        var addonName = id == "1908235722" ? "Ankimon" : "Onigiri Kitchen";
        return new { ok = true, id, name = addonName, source = "local-anki-windows", collection, teamIds = Array.Empty<string>(), files };
    }

    private async Task ServeStaticAsync(HttpListenerResponse res, string urlPath)
    {
        var rel = urlPath.TrimStart('/');
        if (string.IsNullOrEmpty(rel)) rel = "index.html";
        var full = Path.GetFullPath(Path.Combine(_webDir, rel.Replace('/', Path.DirectorySeparatorChar)));
        var webRoot = Path.GetFullPath(_webDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!full.StartsWith(webRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
        {
            res.StatusCode = 404;
            res.Close();
            return;
        }

        var ext = Path.GetExtension(full);
        res.ContentType = MimeTypes.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";
        // web/assets/ names carry a hash of their bytes (a new build gives new names): keep them for good.
        res.Headers["Cache-Control"] = rel.StartsWith("assets/", StringComparison.Ordinal) && rel.IndexOf('/', 7) < 0
            ? "public, max-age=31536000, immutable" : "no-cache";
        res.StatusCode = 200;
        var bytes = await File.ReadAllBytesAsync(full);
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes);
        res.Close();
    }

    private static async Task<string> ReadBodyAsync(HttpListenerRequest req)
    {
        using var reader = new StreamReader(req.InputStream, req.ContentEncoding ?? Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    private static async Task WriteJsonAsync(HttpListenerResponse res, int status, object payload)
    {
        var json = JsonSerializer.Serialize(payload);
        var bytes = Encoding.UTF8.GetBytes(json);
        res.StatusCode = status;
        res.ContentType = "application/json; charset=utf-8";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes);
        res.Close();
    }

    public void Dispose()
    {
        try { _cts.Cancel(); } catch { }
        try { _anki.Dispose(); } catch { }
        try { _listener.Stop(); _listener.Close(); } catch { }
        _cts.Dispose();
    }
}
