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

    // Same limits as socratic-bridge.mjs: request bodies, AI CLI runs at once, and how long one may take.
    private const long MaxBodyBytes = 20L * 1024 * 1024;
    private const int MaxConcurrentAsk = 4;
    private static readonly TimeSpan AskTimeout = TimeSpan.FromSeconds(120);
    private static readonly SemaphoreSlim AskSlots = new(MaxConcurrentAsk, MaxConcurrentAsk);
    private const long MaxMediaBytes = 25L * 1024 * 1024;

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
    private sealed record ReleaseFile(string Url, string Tag, string Digest, string Signature);
    private ReleaseFile? _verifiedTarget;
    private const string PublisherKey = "SkqwukXI2qCEjJ5ctbHhJsRjjdKjRZjawqe6DNluKCM=";
    private static bool ValidSignature(ReleaseFile target)
    {
        var verifier = new Org.BouncyCastle.Crypto.Signers.Ed25519Signer();
        verifier.Init(false, new Org.BouncyCastle.Crypto.Parameters.Ed25519PublicKeyParameters(Convert.FromBase64String(PublisherKey), 0));
        var data = Encoding.UTF8.GetBytes($"neurogenesis-release-v1\n{target.Tag}\nSocrates-Windows.zip\n{target.Digest}\n");
        verifier.BlockUpdate(data, 0, data.Length);
        return verifier.VerifySignature(Convert.FromBase64String(target.Signature));
    }
    private string? _updateError;
    private readonly HeadlessAnki _anki;

    public string LocalAppToken { get; }

    /// Major version of anki-socratic/contracts/bridge.v1.json served here (in /api/ai/health).
    public const int BridgeContract = 1;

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

            // The Host header must name this machine (stops DNS-rebinding pages), as in socratic-bridge.mjs.
            if (!IsLocalHost(req.Headers["Host"]))
            {
                await WriteJsonAsync(res, 421, new { error = "Unknown host name." });
                return;
            }

            // CORS for same-origin / localhost only; any other site's page is refused outright.
            var origin = req.Headers["Origin"];
            var localOrigin = IsLocalOrigin(origin);
            if (!string.IsNullOrEmpty(origin) && !localOrigin)
            {
                await WriteJsonAsync(res, 403, new { error = "Requests from other sites are not allowed." });
                return;
            }
            if (localOrigin)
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
                // JSON only: a plain HTML form can't send it, so no cross-site form posts.
                if (req.HttpMethod == "POST" &&
                    !(req.ContentType ?? "").TrimStart().StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
                {
                    await WriteJsonAsync(res, 415, new { error = "Send JSON (Content-Type: application/json)." });
                    return;
                }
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
        catch (HttpError ex)
        {
            try { await WriteJsonAsync(res, ex.Status, new { ok = false, error = ex.Message }); } catch { }
        }
        catch (HttpRequestException ex)
        {
            // an upstream (AnkiConnect, GitHub) that can't be reached: 502, as socratic-bridge.mjs answers
            try { await WriteJsonAsync(res, 502, new { ok = false, result = (object?)null, error = "Upstream unreachable: " + ex.Message }); } catch { }
        }
        catch (JsonException)
        {
            try { await WriteJsonAsync(res, 400, new { ok = false, error = "Invalid JSON request body." }); } catch { }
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

    private bool IsLocalHost(string? host)
    {
        var h = (host ?? "").Trim();
        return string.Equals(h, $"127.0.0.1:{_port}", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(h, $"localhost:{_port}", StringComparison.OrdinalIgnoreCase);
    }

    private bool IsLocalOrigin(string? origin) =>
        !string.IsNullOrEmpty(origin) &&
        (string.Equals(origin, $"http://127.0.0.1:{_port}", StringComparison.OrdinalIgnoreCase) ||
         string.Equals(origin, $"http://localhost:{_port}", StringComparison.OrdinalIgnoreCase));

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
            var checks = tools.ToDictionary(t => t.Key, t => SignedIn(t.Key, t.Value));
            await Task.WhenAll(checks.Values);
            var accounts = new Dictionary<string, object>();
            foreach (var (key, label) in new[] { ("claude", "Claude"), ("gemini", "Gemini"), ("chatgpt", "ChatGPT"), ("antigravity", "Antigravity") })
            {
                var bin = key == "chatgpt" ? "codex" : key == "antigravity" ? "agy" : key;
                var installed = tools.ContainsKey(bin);
                accounts[key] = new
                {
                    provider = key,
                    installed,
                    signedIn = installed && await checks[bin],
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
                contract = BridgeContract,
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
                accounts,
                ankiHeadless = _anki.FastStatus(false)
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
            if (string.IsNullOrWhiteSpace(prompt))
            {
                await WriteJsonAsync(res, 400, new { ok = false, error = "Empty prompt." });
                return;
            }
            if (!await AskSlots.WaitAsync(0))
            {
                await WriteJsonAsync(res, 429, new { ok = false, error = "Too many concurrent AI requests. Please try again in a moment." });
                return;
            }
            try
            {
                var (answer, usedModel, usedProvider) = await RunCliAskAsync(provider, model, prompt, root.TryGetProperty("effort", out var effort) ? effort.GetString() : null);
                await WriteJsonAsync(res, 200, new { ok = true, answer, text = answer, model = usedModel, provider = usedProvider });
            }
            finally { AskSlots.Release(); }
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
            var mediaName = rawName.Trim();
            if (mediaName.Length == 0 || mediaName.Length > 255 || mediaName.IndexOfAny(new[] { '/', '\\', ':', '\0' }) >= 0 || mediaName.Contains(".."))
            {
                await WriteJsonAsync(res, 400, new { ok = false, error = "Invalid media filename." });
                return;
            }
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
            var id = doc.RootElement.TryGetProperty("id", out var idv) && idv.ValueKind == JsonValueKind.String ? (idv.GetString() ?? "").Trim() : "";
            if (id != "1908235722" && id != "427107295")
            {
                await WriteJsonAsync(res, 403, new { error = "That add-on id is not supported for import." });
                return;
            }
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
            var target = _verifiedTarget;
            if (target == null || !_updateAvailable || !IsReleaseUrl(target.Url) || !ValidSignature(target))
            {
                await WriteJsonAsync(res, 409, new { error = "Check for a signed newer release first." });
                return;
            }
            try
            {
                using var client = new HttpClient { Timeout = TimeSpan.FromMinutes(4), MaxResponseContentBufferSize = 512L * 1024 * 1024 };
                var bytes = await client.GetByteArrayAsync(target.Url, _cts.Token);
                var actual = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
                if (actual != target.Digest) throw new InvalidDataException("Checksum mismatch");
                var directory = Path.Combine(_dataDir, "updates", target.Tag);
                Directory.CreateDirectory(directory);
                var destination = Path.Combine(directory, "Socrates-Windows.zip");
                await File.WriteAllBytesAsync(destination, bytes, _cts.Token);
                Process.Start(new ProcessStartInfo("explorer.exe") { Arguments = $"/select,\"{destination}\"", UseShellExecute = false });
                await WriteJsonAsync(res, 200, new { ok = true, message = "Verified the signature and checksum. Extract the ZIP in Explorer to update." });
            }
            catch (Exception)
            {
                await WriteJsonAsync(res, 502, new { error = "Could not download, verify or open the Windows update." });
            }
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

    internal static bool IsReleaseUrl(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u) &&
        u.Scheme == Uri.UriSchemeHttps &&
        string.Equals(u.Host, "github.com", StringComparison.OrdinalIgnoreCase) &&
        u.IsDefaultPort && string.IsNullOrEmpty(u.UserInfo) &&
        u.AbsolutePath.StartsWith($"/{UpdateRepo}/releases/", StringComparison.Ordinal);

    private async Task CheckForUpdateAsync()
    {
        _updateError = null;
        _updateAvailable = false;
        _verifiedTarget = null;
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
                        var dl = a.TryGetProperty("browser_download_url", out var dv) ? dv.GetString() : null;
                        _latestDownloadUrl = IsReleaseUrl(dl) ? dl : null;
                        if (_latestTag == null || !System.Text.RegularExpressions.Regex.IsMatch(_latestTag, @"^v[0-9]+\.[0-9]+\.[0-9]+$") ||
                            !Version.TryParse(_latestTag.Substring(1), out var next) ||
                            !Version.TryParse(_buildVersion, out var current) || next <= current) break;
                        var row = root.GetProperty("body").GetString()?.Split('\n')
                            .Select(line => line.Trim()).FirstOrDefault(line => line.StartsWith("Socrates-Windows.zip ", StringComparison.Ordinal))?.Split(' ');
                        if (row?.Length != 3 || row[1].Length != 64 || _latestDownloadUrl == null ||
                            a.GetProperty("digest").GetString() != "sha256:" + row[1])
                            throw new InvalidDataException("Missing or invalid signed release metadata.");
                        var target = new ReleaseFile(_latestDownloadUrl, _latestTag, row[1], row[2]);
                        if (!ValidSignature(target)) throw new InvalidDataException("Invalid release signature.");
                        _verifiedTarget = target;
                        _updateAvailable = true;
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

    // Setup is called only by the local WebView2 window, never by a bridge HTTP request.
    internal static (string Bin, string Name, string Url) ProviderTool(string provider) => provider switch
    {
        "claude" => ("claude", "Claude Code", "https://claude.ai/install.ps1"),
        "gemini" => ("agy", "Google Antigravity CLI", "https://antigravity.google/cli/install.ps1"),
        "chatgpt" => ("codex", "OpenAI Codex CLI", "https://chatgpt.com/codex/install.ps1"),
        _ => throw new ArgumentException("Unknown provider.")
    };

    private static async Task<(int Code, string Output)> SetupProcess(string file, string[] args, int seconds, bool installer = false)
    {
        var temp = Directory.CreateTempSubdirectory("osr-setup-");
        try
        {
            var psi = CliStart(file, args, temp.FullName);
            if (installer) psi.Environment["CODEX_NON_INTERACTIVE"] = "1";
            using var process = Process.Start(psi) ?? throw new InvalidOperationException();
            process.StandardInput.Close();
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(seconds));
            var stdout = process.StandardOutput.ReadToEndAsync(timeout.Token);
            var stderr = process.StandardError.ReadToEndAsync(timeout.Token);
            try
            {
                await process.WaitForExitAsync(timeout.Token);
                await Task.WhenAll(stdout, stderr);
                return (process.ExitCode, await stdout);
            }
            catch (OperationCanceledException)
            {
                try { process.Kill(true); } catch { }
                throw;
            }
        }
        finally { try { temp.Delete(true); } catch { } }
    }

    private static async Task<bool> SignedIn(string bin, string exe)
    {
        try
        {
            if (bin == "gemini") return false; // Legacy Gemini has no noninteractive status command.
            var args = bin switch
            {
                "claude" => new[] { "auth", "status" },
                "agy" => new[] { "login", "--status" },
                _ => new[] { "login", "status" }
            };
            var result = await SetupProcess(exe, args, 10);
            if (result.Code != 0) return false;
            if (bin != "claude") return true;
            using var doc = JsonDocument.Parse(result.Output);
            return doc.RootElement.GetProperty("loggedIn").GetBoolean();
        }
        catch { return false; }
    }

    internal static async Task<bool> ConnectProvider(string provider, Func<string, string, bool> confirm)
    {
        var (bin, name, url) = ProviderTool(provider);
        if (!DetectCliTools().TryGetValue(bin, out var exe))
        {
            if (!confirm(name, new Uri(url).Host)) return false;
            var powershell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
            var script = "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; " +
                $"& ([scriptblock]::Create((Invoke-RestMethod -Uri '{url}')))";
            await SetupProcess(powershell, new[] { "-NoProfile", "-NonInteractive", "-Command", script }, 300, true);
            if (!DetectCliTools().TryGetValue(bin, out exe)) throw new InvalidOperationException();
        }
        if (await SignedIn(bin, exe)) return true;
        var args = bin == "claude" ? new[] { "auth", "login", "--claudeai" } : new[] { "login" };
        await SetupProcess(exe, args, 180);
        if (!await SignedIn(bin, exe)) throw new InvalidOperationException();
        return true;
    }

    internal static async Task<object> ProviderModels(string provider)
    {
        var (bin, _, _) = ProviderTool(provider);
        if (bin == "agy" && DetectCliTools().TryGetValue(bin, out var exe))
        {
            var result = await SetupProcess(exe, new[] { "models" }, 35);
            if (result.Code != 0) return Array.Empty<object>();
            return result.Output.Split('\n').Select(line => line.Trim().Split((char[]?)null, 2, StringSplitOptions.RemoveEmptyEntries))
                .Where(parts => parts.Length > 0 && parts[0].StartsWith("gemini-", StringComparison.Ordinal) && SanitizeModel(parts[0]) != "")
                .Select(parts => new { id = parts[0], label = parts[^1] }).ToArray();
        }
        if (bin != "codex") return Array.Empty<object>();
        var home = Environment.GetEnvironmentVariable("CODEX_HOME") ??
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex");
        using var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(home, "models_cache.json")));
        return doc.RootElement.GetProperty("models").EnumerateArray()
            .Where(m => m.TryGetProperty("visibility", out var v) && v.GetString() == "list")
            .Select(m => new {
                id = m.GetProperty("slug").GetString(),
                label = m.GetProperty("display_name").GetString() ?? m.GetProperty("slug").GetString(),
                levels = m.TryGetProperty("supported_reasoning_levels", out var levels) && levels.ValueKind == JsonValueKind.Array
                    ? string.Join(",", levels.EnumerateArray().Select(l => l.GetProperty("effort").GetString())) : ""
            }).ToArray();
    }

    private static ProcessStartInfo CliStart(string exe, IEnumerable<string> args, string workDir)
    {
        var psi = new ProcessStartInfo
        {
            WorkingDirectory = workDir,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        var shim = exe.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase) || exe.EndsWith(".bat", StringComparison.OrdinalIgnoreCase);
        var (node, script) = shim ? ResolveNodeShim(exe) : (null, null);
        if (node != null && script != null)
        {
            // npm's .cmd shim just runs node on a script: run that directly, with no cmd.exe parsing.
            psi.FileName = node;
            psi.ArgumentList.Add(script);
            foreach (var a in args) psi.ArgumentList.Add(a);
        }
        else if (shim)
        {
            // An unknown shim: cmd.exe is the only way to run it. Every argument is a fixed flag
            // or a model id limited to letters, digits and . _ : - (no cmd.exe metacharacters).
            psi.FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe");
            psi.Arguments = $"/d /s /c \"\"{exe}\" {string.Join(" ", args.Select(a => a.Length == 0 ? "\"\"" : a))}\"";
        }
        else
        {
            psi.FileName = exe;
            foreach (var a in args) psi.ArgumentList.Add(a);
        }
        // Signed-in subscriptions only: never bill an API key that happens to be in the environment.
        foreach (var k in new[] { "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX" })
            psi.Environment.Remove(k);

        return psi;
    }

    private static Dictionary<string, string> DetectCliTools()
    {
        var found = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var pathDirs = (Environment.GetEnvironmentVariable("PATH") ?? "")
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .ToList();
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        pathDirs.Add(Path.Combine(localAppData, "agy", "bin"));
        pathDirs.Add(Path.Combine(localAppData, "Programs", "OpenAI", "Codex", "bin"));
        pathDirs.Add(Path.Combine(appData, "npm"));
        pathDirs.Add(Path.Combine(localAppData, "Programs", "claude"));
        pathDirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "bin"));

        foreach (var bin in new[] { "claude", "gemini", "codex", "agy" })
        {
            foreach (var dir in pathDirs)
            {
                if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) continue;
                foreach (var ext in new[] { ".exe", ".cmd", ".bat", "" })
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

    private static async Task<(string Answer, string Model, string Provider)> RunCliAskAsync(string provider, string model, string prompt, string? effort)
    {
        var tools = DetectCliTools();
        string bin = provider switch
        {
            "gemini" when tools.ContainsKey("agy") && !model.StartsWith("gemini-2.5-") => "agy",
            "gemini" => "gemini",
            "chatgpt" => "codex",
            "antigravity" => "agy",
            "claude" => "claude",
            _ => throw new HttpError(400, "Unknown provider.")
        };
        if (!tools.ContainsKey(bin)) throw new InvalidOperationException("Connect this provider in AI settings first.");
        if (model == "auto") model = "";
        if (effort is not ("low" or "medium" or "high" or "xhigh" or "max" or "ultra" or "persistent")) effort = "medium";
        if (bin != "codex" && effort is ("ultra" or "persistent")) effort = "high";
        var exe = tools[bin];
        var safeModel = "";
        if (!string.IsNullOrWhiteSpace(model))
        {
            safeModel = SanitizeModel(model);
            if (safeModel.Length == 0) throw new HttpError(400, "Invalid model name.");
        }
        var args = new List<string>();
        switch (bin)
        {
            // The tutor only needs text back: no tools, no project settings or MCP servers,
            // and Codex sandboxed read-only (same flags as socratic-bridge.mjs).
            case "claude":
                args.AddRange(new[] { "-p", "--effort", effort, "--tools", "", "--setting-sources", "", "--strict-mcp-config" });
                if (safeModel.Length > 0) args.AddRange(new[] { "--model", safeModel });
                break;
            case "gemini":
                if (safeModel.Length > 0) args.AddRange(new[] { "-m", safeModel });
                break;
            case "codex":
                args.AddRange(new[] { "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-c", "model_reasoning_effort=" + effort });
                if (safeModel.Length > 0) args.AddRange(new[] { "-m", safeModel });
                args.Add("-");
                break;
            case "agy":
                // Antigravity's native executable accepts the prompt as one literal argument.
                if (!exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Install the native Antigravity CLI.");
                if (safeModel is "gemini-helium" or "gemini-4-neon" or "gemini-4-carbon" or "gemini-4-hydrogen")
                    safeModel += "-" + effort;
                args.AddRange(new[] { "-p", prompt, "--disable-slash-commands", "--effort", effort });
                if (safeModel.Length > 0) args.AddRange(new[] { "--model", safeModel });
                prompt = "";

                break;
        }

        // A scratch folder of its own, so the CLI never reads a project's files or settings.
        var workDir = Directory.CreateTempSubdirectory("osr-ai-").FullName;
        try
        {
            var psi = CliStart(exe, args, workDir);
            using var proc = Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {bin}.");
            using var timeout = new CancellationTokenSource(AskTimeout);
            var stdoutTask = proc.StandardOutput.ReadToEndAsync();
            var stderrTask = proc.StandardError.ReadToEndAsync();
            try
            {
                await proc.StandardInput.WriteAsync(prompt);
                proc.StandardInput.Close();
            }
            catch (IOException) { } // it exited early; its error output says why
            try
            {
                await proc.WaitForExitAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                try { proc.Kill(entireProcessTree: true); } catch { }
                throw new HttpError(504, $"The AI took too long to answer ({(int)AskTimeout.TotalSeconds}s).");
            }

            var stdout = (await stdoutTask).Trim();
            var stderr = (await stderrTask).Trim();
            if (proc.ExitCode != 0 && string.IsNullOrEmpty(stdout))
            {
                throw new InvalidOperationException(string.IsNullOrEmpty(stderr) ? $"{bin} exited with code {proc.ExitCode}" : stderr);
            }
            return (stdout, string.IsNullOrWhiteSpace(model) ? bin : safeModel, provider);
        }
        finally
        {
            try { Directory.Delete(workDir, recursive: true); } catch { }
        }
    }

    // npm's cmd-shim: `"%_prog%"  "%dp0%\node_modules\pkg\cli.js" %*`. Returns node.exe and
    // the script, or (null, null) when the file isn't that shape.
    internal static (string? Node, string? Script) ResolveNodeShim(string shimPath)
    {
        try
        {
            var dir = Path.GetDirectoryName(Path.GetFullPath(shimPath))!;
            var text = File.ReadAllText(shimPath);
            var m = System.Text.RegularExpressions.Regex.Match(text,
                @"""%~?dp0%?\\(?<rel>[^""%]+?\.(?:js|cjs|mjs))""",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!m.Success) return (null, null);
            var script = Path.GetFullPath(Path.Combine(dir, m.Groups["rel"].Value));
            var root = dir.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!script.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(script)) return (null, null);
            var node = Path.Combine(dir, "node.exe");
            if (!File.Exists(node)) node = FindOnPath("node.exe") ?? "";
            return node.Length > 0 ? (node, script) : (null, null);
        }
        catch
        {
            return (null, null);
        }
    }

    private static string? FindOnPath(string file)
    {
        foreach (var d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                var full = Path.Combine(d.Trim('"'), file);
                if (Path.IsPathFullyQualified(full) && File.Exists(full)) return full;
            }
            catch { }
        }
        return null;
    }

    // A model id reaches the CLI's command line: ASCII letters, digits and . _ : - only, starting
    // with a letter or digit so it can never read as a flag. Anything else gives "".
    internal static string SanitizeModel(string model)
    {
        var m = (model ?? "").Trim();
        if (m.Length is 0 or > 80 || !char.IsAsciiLetterOrDigit(m[0])) return "";
        foreach (var ch in m)
            if (!(char.IsAsciiLetterOrDigit(ch) || ch is '-' or '.' or '_' or ':')) return "";
        return m;
    }

    private static object? ReadLocalAnkiMedia(string rawName)
    {
        var name = (rawName ?? "").Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 255 || name.IndexOfAny(new[] { '/', '\\', ':', '\0' }) >= 0 || name.Contains("..")) return null;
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
            // Never follow a link out of collection.media, and never load a huge file into memory.
            var info = new FileInfo(full);
            if (info.LinkTarget != null || info.Length > MaxMediaBytes) continue;
            var root = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!Path.GetFullPath(full).StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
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
        // Refuse an oversized body from its declared length, before reading any of it.
        if (req.ContentLength64 > MaxBodyBytes) throw new HttpError(413, "Request too large.");
        var buf = new MemoryStream();
        var chunk = new byte[81920];
        int n;
        while ((n = await req.InputStream.ReadAsync(chunk)) > 0)
        {
            if (buf.Length + n > MaxBodyBytes) throw new HttpError(413, "Request too large.");
            buf.Write(chunk, 0, n);
        }
        return (req.ContentEncoding ?? Encoding.UTF8).GetString(buf.GetBuffer(), 0, (int)buf.Length);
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
