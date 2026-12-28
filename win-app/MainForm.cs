using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace SocratesWin;

public sealed class MainForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private readonly WebView2 _webView;
    private Icon? _customIcon;
    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);
    private readonly BridgeServer _bridge;
    private readonly string _stateFile;
    private readonly int _port;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public MainForm()
    {
        Text = "Neurogenesis";
        MinimumSize = new Size(420, 500);
        Size = new Size(1240, 840);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = IsWindowsDarkTheme() ? Color.FromArgb(23, 23, 23) : Color.FromArgb(238, 238, 238);

        var exeDir = AppContext.BaseDirectory;
        var icoPath = Path.Combine(exeDir, "Socrates.ico");
        if (File.Exists(icoPath))
        {
            try { Icon = new Icon(icoPath); } catch { }
        }
        else
        {
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        }

        var localData = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Socrates");
        Directory.CreateDirectory(localData);
        _stateFile = Path.Combine(localData, "window.json");
        RestoreWindowBounds();
        FitToScreen();

        _port = 18765;
        var webDir = ResolveWebDir(exeDir);
        _bridge = new BridgeServer(_port, webDir, localData);

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = BackColor
        };
        Controls.Add(_webView);

        Load += async (_, _) => await InitializeAsync(localData);
        FormClosing += (_, _) =>
        {
            SaveWindowBounds();
            _bridge.Dispose();
        };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if (IsWindowsDarkTheme())
        {
            int dark = 1;
            _ = DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        }
    }

    private static bool IsWindowsDarkTheme()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            var val = key?.GetValue("AppsUseLightTheme");
            return val is int i && i == 0;
        }
        catch
        {
            return false;
        }
    }

    private static string ResolveWebDir(string exeDir)
    {
        var candidates = new[]
        {
            Path.Combine(exeDir, "web"),
            Path.Combine(exeDir, "..", "anki-socratic", "companion", "dist", "web"),
            Path.Combine(exeDir, "..", "..", "..", "anki-socratic", "companion", "dist", "web")
        };
        foreach (var c in candidates)
        {
            var full = Path.GetFullPath(c);
            if (File.Exists(Path.Combine(full, "index.html"))) return full;
        }
        return Path.Combine(exeDir, "web");
    }

    private async Task InitializeAsync(string localData)
    {
        try
        {
            _bridge.Start();
            var userDataDir = Path.Combine(localData, "WebView2");
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = true;
            core.Settings.IsZoomControlEnabled = true;

            var tokenJson = JsonSerializer.Serialize(_bridge.LocalAppToken);
            var pairJs =
                "(function(){if(window.top!==window||location.origin!=='http://127.0.0.1:" + _port + "')return;try{var t=" + tokenJson +
                ",k='osr.bridgeToken:'+location.origin;" +
                "if(localStorage.getItem(k)!==t)localStorage.setItem(k,t);" +
                "}catch(e){}})();";
            await core.AddScriptToExecuteOnDocumentCreatedAsync(pairJs);

            await core.AddScriptToExecuteOnDocumentCreatedAsync("""
                (() => {
                  if (window !== top || location.origin !== 'http://127.0.0.1:PORT') return;
                  const pending = new Map();
                  chrome.webview.addEventListener('message', ({data}) => {
                    const request = pending.get(data?.id);
                    if (!request) return;
                    pending.delete(data.id);
                    clearTimeout(request.timer);
                    if (data.error) request.reject(new Error(data.error));
                    else request.resolve(data.result);
                  });
                  window.osrWindowsSetup = {postMessage({action, provider}) {
                    return new Promise((resolve, reject) => {
                      const id = crypto.randomUUID();
                      const timer = setTimeout(() => {
                        pending.delete(id);
                        reject(new Error("Setup timed out. Click the provider to retry."));
                      }, 540000);
                      pending.set(id, {resolve, reject, timer});
                      chrome.webview.postMessage({op:'providerSetup', action, provider, id});
                    });
                  }};
                })();
                """.Replace(":PORT", ":" + _port));
            bool connecting = false;
            core.WebMessageReceived += async (sender, args) =>
            {
                var origin = $"http://127.0.0.1:{_port}/";
                if (!args.Source.StartsWith(origin, StringComparison.Ordinal)) return;
                string? id = null, error = null;
                object? result = null;
                try
                {
                    using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                    var root = doc.RootElement;
                    if (!root.TryGetProperty("op", out var op) || op.GetString() != "providerSetup") return;
                    id = root.GetProperty("id").GetString();
                    if (!Guid.TryParseExact(id, "D", out _)) return;
                    var provider = root.GetProperty("provider").GetString() ?? "";
                    var action = root.GetProperty("action").GetString();
                    if (action == "models") result = await BridgeServer.ProviderModels(provider);
                    else if (action != "connect" || connecting) error = "Finish the current connection first.";
                    else
                    {
                        connecting = true;
                        try
                        {
                            result = await BridgeServer.ConnectProvider(provider, (name, host) =>
                                MessageBox.Show(this, $"Neurogenesis reaches your AI account through this free helper. Download and run the official {name} installer from {host} for your Windows account, then continue in your browser?",
                                    $"Install {name}?", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes);
                        }
                        finally { connecting = false; }
                    }
                }
                catch { error = "Setup didn’t finish. Check your connection and Windows installation permissions, then retry."; }
                if (id != null && !IsDisposed && core.Source.StartsWith(origin, StringComparison.Ordinal))
                    core.PostWebMessageAsJson(JsonSerializer.Serialize(new { id, result, error }));
            };

            core.NewWindowRequested += (_, args) =>
            {
                if (!string.IsNullOrEmpty(args.Uri) &&
                    (args.Uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                     args.Uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) &&
                    !args.Uri.StartsWith($"http://127.0.0.1:{_port}/", StringComparison.OrdinalIgnoreCase))
                {
                    args.Handled = true;
                    try { Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true }); } catch { }
                }
            };

            core.WebMessageReceived += (_, args) =>
            {
                if (!args.Source.StartsWith($"http://127.0.0.1:{_port}/", StringComparison.Ordinal)) return;
                try
                {
                    using var payload = JsonDocument.Parse(args.WebMessageAsJson);
                    var root = payload.RootElement;
                    if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("op", out var op)
                        || op.GetString() != "appIcon" || !root.TryGetProperty("png", out var png)
                        || png.GetString() is not string raw || raw.Length > 512000) return;
                    using var stream = new MemoryStream(Convert.FromBase64String(raw));
                    using var bitmap = new Bitmap(stream);
                    if (bitmap.Width != 512 || bitmap.Height != 512) return;
                    using var small = new Bitmap(bitmap, 64, 64);
                    var handle = small.GetHicon();
                    try
                    {
                        var next = (Icon)System.Drawing.Icon.FromHandle(handle).Clone();
                        Icon = next;
                        _customIcon?.Dispose();
                        _customIcon = next;
                    }
                    finally { DestroyIcon(handle); }
                }
                catch (Exception error) { Debug.WriteLine(error.GetType().Name); }
            };
            FormClosed += (_, _) => _customIcon?.Dispose();
            core.Navigate($"http://127.0.0.1:{_port}/");
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "Could not start Neurogenesis (WebView2).\n\n" +
                "Make sure Microsoft Edge WebView2 Runtime is installed (included on Windows 10/11).\n\n" +
                ex.Message,
                "Neurogenesis",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private void RestoreWindowBounds()
    {
        try
        {
            if (!File.Exists(_stateFile)) return;
            var json = File.ReadAllText(_stateFile);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            int w = root.TryGetProperty("w", out var wp) ? wp.GetInt32() : 1240;
            int h = root.TryGetProperty("h", out var hp) ? hp.GetInt32() : 840;
            if (w >= 420 && h >= 500) Size = new Size(w, h);
            if (root.TryGetProperty("max", out var mp) && mp.GetBoolean())
            {
                WindowState = FormWindowState.Maximized;
            }
        }
        catch { }
    }

    /// Never opens taller or wider than the desktop: the rating buttons would sit under the taskbar.
    private void FitToScreen()
    {
        var room = Screen.FromPoint(Cursor.Position).WorkingArea;
        if (Width > room.Width || Height > room.Height)
            Size = new Size(Math.Min(Width, room.Width), Math.Min(Height, room.Height));
    }

    private void SaveWindowBounds()
    {
        try
        {
            var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var obj = new { w = bounds.Width, h = bounds.Height, max = WindowState == FormWindowState.Maximized };
            File.WriteAllText(_stateFile, JsonSerializer.Serialize(obj));
        }
        catch { }
    }
}
