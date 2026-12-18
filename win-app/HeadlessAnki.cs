using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace SocratesWin;

/// <summary>
/// AnkiWeb sync for the Windows app, with no setup: runs Anki's own Python `anki` package
/// headless, from the Python bundled next to Socrates.exe (anki-python\python.exe, put there by
/// .github/workflows/release.yml), with anki\anki-headless.py and anki\anki_addon\.
///
/// Mirrors socratic-bridge.mjs: GET /api/anki/status, POST /api/anki/call {tool, input} (only
/// <see cref="Tools"/>), POST /api/anki/login {user, pass} and POST /api/anki/logout. One worker
/// process ("anki-headless.py worker") speaks JSON lines over stdio: {id, tool, input} in,
/// {ready} then {id, result | error} out. Calls run one at a time. Request bodies are never logged.
/// </summary>
public sealed class HeadlessAnki : IDisposable
{
    public static readonly HashSet<string> Tools = new(StringComparer.Ordinal)
    {
        "status", "sync_down", "pull_meta", "pull_notes", "pull_revlog", "push", "media", "sync", "sync_media",
    };

    private readonly string _stateDir;
    private readonly string _script;
    private readonly SemaphoreSlim _queue = new(1, 1);
    private readonly object _lock = new();
    private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonNode?>> _pending = new();
    private Process? _worker;
    private Task? _ready;
    private int _seq;
    private System.Threading.Timer? _idle;
    private string _stderrTail = "";
    private (string Bin, bool Ok)? _python;
    private DateTime _pythonCheckedAt;

    public HeadlessAnki(string stateDir)
    {
        _stateDir = stateDir;
        _script = Path.Combine(AppContext.BaseDirectory, "anki", "anki-headless.py");
        Directory.CreateDirectory(_stateDir);
    }

    /// <summary>The bundled Python (or OSR_ANKI_PYTHON) if it can import anki, else null.</summary>
    private string? FindPython(bool refresh)
    {
        lock (_lock)
        {
            if (!refresh && _python is { } c && DateTime.UtcNow - _pythonCheckedAt < TimeSpan.FromSeconds(60))
                return c.Ok ? c.Bin : null;
            _pythonCheckedAt = DateTime.UtcNow;
        }
        if (!File.Exists(_script)) { lock (_lock) _python = ("", false); return null; }
        var candidates = new List<string>();
        var env = Environment.GetEnvironmentVariable("OSR_ANKI_PYTHON");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(env);
        candidates.Add(Path.Combine(AppContext.BaseDirectory, "anki-python", "python.exe"));
        foreach (var bin in candidates)
        {
            if (!File.Exists(bin)) continue;
            try
            {
                var psi = new ProcessStartInfo(bin) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
                psi.ArgumentList.Add("-c");
                psi.ArgumentList.Add("import anki.collection; print('ok')");
                using var p = Process.Start(psi)!;
                if (!p.WaitForExit(15000)) { try { p.Kill(); } catch { } continue; }
                if (p.ExitCode == 0 && p.StandardOutput.ReadToEnd().Trim() == "ok")
                {
                    lock (_lock) _python = (bin, true);
                    return bin;
                }
            }
            catch { }
        }
        lock (_lock) _python = ("", false);
        return null;
    }

    private static JsonObject ReadJsonQuiet(string file)
    {
        try { return JsonNode.Parse(File.ReadAllText(file)) as JsonObject ?? new JsonObject(); }
        catch { return new JsonObject(); }
    }

    private static string Str(JsonObject o, string key) => o[key] is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";
    private static double Num(JsonObject o, string key) => o[key] is JsonValue v && v.TryGetValue<double>(out var d) ? d : 0;

    /// <summary>Same shape as the Node bridge's fast status.</summary>
    public object FastStatus(bool refresh)
    {
        var py = FindPython(refresh);
        var auth = ReadJsonQuiet(Path.Combine(_stateDir, "ankiweb-auth.json"));
        var meta = ReadJsonQuiet(Path.Combine(_stateDir, "ankiweb-meta.json"));
        var endpoint = Str(auth, "endpoint");
        return new
        {
            ok = true,
            available = py != null,
            loggedIn = py != null && Str(auth, "hkey").Length > 0,
            user = Str(auth, "user"),
            endpoint = Environment.GetEnvironmentVariable("ANKIWEB_ENDPOINT") ?? (endpoint.Length > 0 ? endpoint : "https://sync.ankiweb.net/"),
            notes = Num(meta, "notes"),
            cards = Num(meta, "cards"),
            lastSyncAt = Num(meta, "lastSyncAt"),
            lastError = Str(meta, "lastError"),
        };
    }

    public bool Running { get { lock (_lock) return _worker is { HasExited: false }; } }

    private Task EnsureWorker()
    {
        lock (_lock)
        {
            if (_worker is { HasExited: false } && _ready != null) return _ready;
        }
        var py = FindPython(true) ?? throw new HttpError(503,
            "Anki's sync engine isn't in this copy of Neurogenesis. Download the latest Socrates-Windows.zip and extract all of it.");
        var psi = new ProcessStartInfo(py)
        {
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            UseShellExecute = false, CreateNoWindow = true,
            WorkingDirectory = Path.GetDirectoryName(_script)!,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        psi.ArgumentList.Add(_script);
        psi.ArgumentList.Add("worker");
        psi.Environment["OSR_STATE_DIR"] = _stateDir;
        psi.Environment["PYTHONUNBUFFERED"] = "1";
        psi.Environment["PYTHONIOENCODING"] = "utf-8";
        var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
        var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        p.OutputDataReceived += (_, e) =>
        {
            if (string.IsNullOrWhiteSpace(e.Data)) return;
            JsonNode? msg;
            try { msg = JsonNode.Parse(e.Data); } catch { return; }
            if (msg is not JsonObject o) return;
            if (o["ready"] is JsonValue r && r.TryGetValue<bool>(out var isReady) && isReady) { ready.TrySetResult(); return; }
            if (o["id"] is JsonValue iv && iv.TryGetValue<int>(out var id) && _pending.TryRemove(id, out var tcs))
            {
                if (o["error"] is JsonNode err && err.GetValueKind() != JsonValueKind.Null)
                    tcs.TrySetException(new HttpError(500, err.GetValueKind() == JsonValueKind.String ? err.GetValue<string>() : err.ToJsonString()));
                else tcs.TrySetResult(o["result"]?.DeepClone());
            }
        };
        p.ErrorDataReceived += (_, e) =>
        {
            if (e.Data == null) return;
            lock (_lock) { _stderrTail = (_stderrTail + e.Data + "\n"); if (_stderrTail.Length > 2000) _stderrTail = _stderrTail[^2000..]; }
        };
        p.Exited += (_, _) =>
        {
            string tail; lock (_lock) { tail = _stderrTail.Trim(); if (ReferenceEquals(_worker, p)) { _worker = null; _ready = null; } }
            var why = "Anki's sync engine stopped (" + SafeExitCode(p) + ")" + (tail.Length > 0 ? ": " + Tail(tail, 300) : "");
            ready.TrySetException(new HttpError(500, why));
            foreach (var key in _pending.Keys) if (_pending.TryRemove(key, out var t)) t.TrySetException(new HttpError(500, why));
        };
        p.Start();
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        var startup = ready.Task.WaitAsync(TimeSpan.FromSeconds(30)).ContinueWith(t =>
        {
            if (t.IsFaulted || t.IsCanceled)
            {
                Stop(p);
                var inner = t.Exception?.GetBaseException();
                if (inner is HttpError) throw inner;
                string tail; lock (_lock) tail = _stderrTail;
                throw new HttpError(500, "Anki's sync engine didn't start in time: " + Tail(tail.Trim(), 300));
            }
        }, TaskScheduler.Default);
        lock (_lock) { _worker = p; _ready = startup; _stderrTail = ""; }
        return startup;
    }

    private static string SafeExitCode(Process p) { try { return p.ExitCode.ToString(); } catch { return "?"; } }
    private static string Tail(string s, int n) => s.Length > n ? s[^n..] : s;

    private void Stop(Process? p)
    {
        if (p == null) return;
        lock (_lock) { if (ReferenceEquals(_worker, p)) { _worker = null; _ready = null; } }
        try { p.StandardInput.Close(); } catch { }
        _ = Task.Delay(1500).ContinueWith(_ => { try { if (!p.HasExited) p.Kill(true); } catch { } });
    }

    private void BumpIdle()
    {
        _idle?.Dispose();
        _idle = new System.Threading.Timer(_ => { if (_pending.IsEmpty) { Process? w; lock (_lock) w = _worker; Stop(w); } },
            null, TimeSpan.FromMinutes(5), Timeout.InfiniteTimeSpan);
    }

    /// <summary>Runs one worker tool. Callers check <see cref="Tools"/> (login/logout are separate routes).</summary>
    public async Task<JsonNode?> CallAsync(string tool, JsonNode input)
    {
        await _queue.WaitAsync();
        try
        {
            await EnsureWorker();
            BumpIdle();
            Process w; lock (_lock) w = _worker ?? throw new HttpError(500, "Anki's sync engine stopped.");
            var id = Interlocked.Increment(ref _seq);
            var tcs = new TaskCompletionSource<JsonNode?>(TaskCreationOptions.RunContinuationsAsynchronously);
            _pending[id] = tcs;
            // A first full download from AnkiWeb can take minutes.
            var timeout = tool is "sync" or "sync_down" or "sync_media" ? TimeSpan.FromSeconds(900) : TimeSpan.FromSeconds(45);
            var line = new JsonObject { ["id"] = id, ["tool"] = tool, ["input"] = input.DeepClone() }.ToJsonString();
            try
            {
                await w.StandardInput.WriteLineAsync(line);
                await w.StandardInput.FlushAsync();
                return await tcs.Task.WaitAsync(timeout);
            }
            catch (TimeoutException)
            {
                _pending.TryRemove(id, out _);
                Stop(w);
                throw new HttpError(500, $"Anki's sync engine \"{tool}\" timed out after {(int)timeout.TotalSeconds}s.");
            }
            catch (IOException ex)
            {
                _pending.TryRemove(id, out _);
                Stop(w);
                throw new HttpError(500, "Anki's sync engine stopped: " + ex.Message);
            }
        }
        finally { _queue.Release(); }
    }

    public void Dispose()
    {
        _idle?.Dispose();
        Process? w; lock (_lock) w = _worker;
        Stop(w);
        // The app is quitting: Stop's delayed kill would never run, so wait here for the
        // worker to close the collection (and its SQLite lock), then make sure it's gone.
        if (w != null)
        {
            try { if (!w.WaitForExit(1500)) w.Kill(true); } catch { }
        }
    }
}

public sealed class HttpError : Exception
{
    public int Status { get; }
    public HttpError(int status, string message) : base(message) { Status = status; }
}
