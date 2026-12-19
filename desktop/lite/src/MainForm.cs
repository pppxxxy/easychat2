// Main WinForms window hosting WebView2 and the native bridge.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace EasyChat2Lite
{
    public class MainForm : Form
    {
        private const string AppHost = "easychat2.app";
        private const string MediaHost = "media.easychat2.app";
        private const string AppUrl = "https://easychat2.app/index.html";

        private readonly string userData;
        private readonly string distDir;
        private readonly string assetsDir;
        private readonly string bridgeScript;
        private readonly string version;
        private readonly bool smokeMode;
        private readonly string windowStateFile;
        private readonly WebView2 webView = new WebView2();
        private CoreWebView2Environment environment;
        private BridgeDispatcher dispatcher;
        private OverlayForm overlayForm;
        private MenuStrip menuStrip;
        private Dictionary<string, object> menuLabels;
        private System.Windows.Forms.Timer persistTimer;
        private double zoomFactor = 1.0;
        private bool initialNavigationDone;
        private SmokeRunner smokeRunner;

        public MainForm(string userData, string distDir, string assetsDir, string bridgeScript, string version, bool smokeMode)
        {
            this.userData = userData;
            this.distDir = distDir;
            this.assetsDir = assetsDir;
            this.bridgeScript = bridgeScript;
            this.version = version;
            this.smokeMode = smokeMode;
            this.windowStateFile = Path.Combine(userData, "window-state.json");
            Text = "EasyChat2";
            MinimumSize = new Size(960, 600);
            Size = new Size(1280, 820);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(17, 19, 26);
            KeyPreview = true;
            try
            {
                string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icon.ico");
                if (File.Exists(iconPath)) Icon = new Icon(iconPath);
            }
            catch { }
            LoadWindowState();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(17, 19, 26);
            Controls.Add(webView);
            BuildMenu();
            persistTimer = new System.Windows.Forms.Timer { Interval = 300 };
            persistTimer.Tick += (s, e) => { persistTimer.Stop(); PersistWindowState(); };
            Resize += (s, e) => SchedulePersist();
            Move += (s, e) => SchedulePersist();
            FormClosing += (s, e) =>
            {
                PersistWindowState();
                if (overlayForm != null) { try { overlayForm.Close(); } catch { } }
                if (dispatcher != null) dispatcher.Dispose();
                if (smokeRunner != null) smokeRunner.Dispose();
            };
            Shown += async (s, e) => { await InitializeWebViewAsync(); };
        }

        public bool OverlayOpen { get { return overlayForm != null && !overlayForm.IsDisposed; } }
        public string DocumentsRoot { get { return Path.Combine(userData, "documents"); } }
        public string CacheRoot { get { return Path.Combine(userData, "cache"); } }

        private void LoadWindowState()
        {
            try
            {
                if (!File.Exists(windowStateFile)) return;
                var state = Json.Parse(File.ReadAllText(windowStateFile)) as Dictionary<string, object>;
                if (state == null) return;
                if (state.ContainsKey("zoom")) zoomFactor = Math.Max(0.25, Math.Min(5, Json.Num(state["zoom"], 1)));
                if (state.ContainsKey("bounds"))
                {
                    var bounds = Json.Obj(state["bounds"]);
                    int w = Math.Max(960, Json.Int(bounds.ContainsKey("width") ? bounds["width"] : null, 1280));
                    int h = Math.Max(600, Json.Int(bounds.ContainsKey("height") ? bounds["height"] : null, 820));
                    int x = Json.Int(bounds.ContainsKey("x") ? bounds["x"] : null, -100000);
                    int y = Json.Int(bounds.ContainsKey("y") ? bounds["y"] : null, -100000);
                    var rect = new Rectangle(x, y, w, h);
                    bool visible = false;
                    foreach (Screen screen in Screen.AllScreens)
                    {
                        var area = screen.WorkingArea;
                        int overlapX = Math.Min(rect.Right, area.Right) - Math.Max(rect.Left, area.Left);
                        int overlapY = Math.Min(rect.Bottom, area.Bottom) - Math.Max(rect.Top, area.Top);
                        if (overlapX >= 120 && overlapY >= 120) { visible = true; break; }
                    }
                    if (visible) { StartPosition = FormStartPosition.Manual; Bounds = rect; }
                    else { Size = new Size(w, h); }
                }
                if (Json.Bool(state.ContainsKey("maximized") ? state["maximized"] : null)) WindowState = FormWindowState.Maximized;
            }
            catch { }
        }

        private void SchedulePersist()
        {
            if (!IsHandleCreated) return;
            persistTimer.Stop();
            persistTimer.Start();
        }

        private void PersistWindowState()
        {
            try
            {
                Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                var state = Json.Dict(
                    "bounds", Json.Dict("x", bounds.X, "y", bounds.Y, "width", bounds.Width, "height", bounds.Height),
                    "maximized", WindowState == FormWindowState.Maximized,
                    "zoom", zoomFactor
                );
                Directory.CreateDirectory(userData);
                File.WriteAllText(windowStateFile, Json.Stringify(state), new UTF8Encoding(false));
            }
            catch { }
        }

        private async Task InitializeWebViewAsync()
        {
            Directory.CreateDirectory(DocumentsRoot);
            Directory.CreateDirectory(CacheRoot);
            Directory.CreateDirectory(Path.Combine(userData, "secrets"));
            Directory.CreateDirectory(Path.Combine(userData, "kv"));
            EnsureDefaultArtwork();
            dispatcher = new BridgeDispatcher(this, userData, DocumentsRoot, CacheRoot, version);
            if (smokeMode) smokeRunner = new SmokeRunner(this, dispatcher, userData);

            try
            {
                var options = new CoreWebView2EnvironmentOptions
                {
                    AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required",
                };
                environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(userData, "webview2"), options);
                await webView.EnsureCoreWebView2Async(environment);
                var core = webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.IsPasswordAutosaveEnabled = false;
                core.Settings.IsGeneralAutofillEnabled = false;
                core.AddHostObjectToScript("easychat2Host", new BridgeHost(dispatcher));
                core.SetVirtualHostNameToFolderMapping(AppHost, Path.GetFullPath(distDir), CoreWebView2HostResourceAccessKind.Allow);
                core.SetVirtualHostNameToFolderMapping(MediaHost, Path.GetFullPath(DocumentsRoot), CoreWebView2HostResourceAccessKind.Allow);
                core.WebMessageReceived += OnWebMessageReceived;
                core.NavigationStarting += OnNavigationStarting;
                core.NewWindowRequested += OnNewWindowRequested;
                core.PermissionRequested += OnPermissionRequested;
                core.NavigationCompleted += OnNavigationCompleted;
                await core.AddScriptToExecuteOnDocumentCreatedAsync(BuildInjectedScript());
                webView.ZoomFactor = zoomFactor;
                if (smokeMode) smokeRunner.BeforeNavigate();
                core.Navigate(AppUrl);
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "WebView2 初始化失败：" + ex.Message, "EasyChat2", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        private string BuildInjectedScript()
        {
            string pathsJson = Json.Stringify(Json.Dict(
                "documentDirectory", PathUtil.ToFileUrl(DocumentsRoot, true),
                "cacheDirectory", PathUtil.ToFileUrl(CacheRoot, true)
            ));
            string script = bridgeScript.Replace("__EASYCHAT2_PATHS_JSON__", pathsJson);
            script = "window.__EASYCHAT2_MEDIA_BASE__ = 'https://" + MediaHost + "/';\n" + script;
            return script;
        }

        private void EnsureDefaultArtwork()
        {
            try
            {
                string avatars = Path.Combine(DocumentsRoot, "avatars");
                Directory.CreateDirectory(avatars);
                var mapping = new Dictionary<string, string>
                {
                    { "easychat-assistant-avatar.jpg", "default-assistant-avatar.jpg" },
                    { "easychat-assistant-bg.jpg", "default-assistant-bg.jpg" },
                };
                foreach (var pair in mapping)
                {
                    string dest = Path.Combine(avatars, pair.Value);
                    if (File.Exists(dest)) continue;
                    string source = Path.Combine(assetsDir, pair.Key);
                    if (File.Exists(source)) File.Copy(source, dest, true);
                }
            }
            catch { }
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            CoreWebView2 core = sender as CoreWebView2;
            if (core == null) core = webView.CoreWebView2;
            object parsed = Json.Parse(e.WebMessageAsJson);
            var message = parsed as Dictionary<string, object>;
            if (message == null) return;
            if (Json.Str(message.ContainsKey("kind") ? message["kind"] : null) != "invoke") return;
            int id = Json.Int(message.ContainsKey("id") ? message["id"] : null);
            string channel = Json.Str(message.ContainsKey("channel") ? message["channel"] : null);
            object[] args = Json.Arr(message.ContainsKey("args") ? message["args"] : null);
            try
            {
                object result = await dispatcher.DispatchAsync(channel, args);
                PostToCore(core, Json.Stringify(Json.Dict("kind", "response", "id", id, "ok", true, "value", result)));
            }
            catch (Exception ex)
            {
                var bridge = ex as BridgeException;
                string code = bridge != null ? bridge.Code : "ERROR";
                string errorJson = Json.Stringify(Json.Dict("message", ex.Message, "code", code));
                PostToCore(core, "{\"kind\":\"response\",\"id\":" + id + ",\"ok\":false,\"error\":" + errorJson + "}");
            }
        }

        private void PostToCore(CoreWebView2 core, string json)
        {
            try
            {
                if (core != null) core.PostWebMessageAsJson(json);
            }
            catch { }
        }

        public void PostEvent(string channel, object payload)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action(() => PostEvent(channel, payload))); } catch { }
                return;
            }
            string json = Json.Stringify(Json.Dict("kind", "event", "channel", channel, "payload", payload));
            if (webView != null && webView.CoreWebView2 != null) PostToCore(webView.CoreWebView2, json);
            if (overlayForm != null && overlayForm.Core != null) PostToCore(overlayForm.Core, json);
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (!initialNavigationDone) return;
            if (e.Uri.StartsWith("https://" + AppHost + "/")) return;
            e.Cancel = true;
            OpenExternalSafe(e.Uri);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternalSafe(e.Uri);
        }

        private void OpenExternalSafe(string url)
        {
            try { dispatcher.DispatchAsync("app:openExternal", new object[] { url }); } catch { }
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            string uri = e.Uri ?? "";
            bool own = uri.StartsWith("https://" + AppHost + "/");
            if (own && (e.PermissionKind == CoreWebView2PermissionKind.Camera
                || e.PermissionKind == CoreWebView2PermissionKind.Microphone
                || e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead
                || e.PermissionKind == CoreWebView2PermissionKind.Notifications))
            {
                e.State = CoreWebView2PermissionState.Allow;
            }
            else if (!own)
            {
                e.State = CoreWebView2PermissionState.Deny;
            }
        }

        private async void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!initialNavigationDone)
            {
                initialNavigationDone = true;
                webView.ZoomFactor = zoomFactor;
                if (smokeMode)
                {
                    await smokeRunner.RunAsync(webView.CoreWebView2, e.IsSuccess);
                }
                else
                {
                    if (WindowState != FormWindowState.Maximized) Show();
                }
            }
        }

        public async Task<Dictionary<string, object>> CaptureAppScreenAsync()
        {
            try
            {
                if (webView.CoreWebView2 == null) return Json.Dict("ok", false, "reason", "no-window");
                using (var ms = new MemoryStream())
                {
                    await webView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                    string filePath = dispatcher.Capture.SaveFrame(ms.ToArray());
                    return Json.Dict("ok", true, "uri", PathUtil.ToFileUrl(filePath), "path", filePath);
                }
            }
            catch (Exception ex)
            {
                return Json.Dict("ok", false, "reason", ex.Message);
            }
        }

        public async Task<Dictionary<string, object>> CaptureScreenAsync()
        {
            byte[] png = await Task.Run(() => dispatcher.Capture.CapturePrimaryScreen());
            if (png == null) return Json.Dict("ok", false, "reason", "unavailable");
            string filePath = dispatcher.Capture.SaveFrame(png);
            return Json.Dict("ok", true, "uri", PathUtil.ToFileUrl(filePath), "path", filePath);
        }

        public Dictionary<string, object> StartOverlay()
        {
            if (OverlayOpen) return Json.Dict("ok", true, "alreadyOpen", true);
            try
            {
                overlayForm = new OverlayForm(environment, BuildInjectedScript(), dispatcher, this);
                overlayForm.Show();
                return Json.Dict("ok", true);
            }
            catch (Exception ex)
            {
                return Json.Dict("ok", false, "reason", ex.Message);
            }
        }

        public Dictionary<string, object> StopOverlay()
        {
            if (!OverlayOpen) return Json.Dict("ok", true, "alreadyClosed", true);
            try { overlayForm.Close(); } catch { }
            overlayForm = null;
            return Json.Dict("ok", true);
        }

        public void MoveOverlay(int dx, int dy)
        {
            if (!OverlayOpen) return;
            try { overlayForm.Location = new Point(overlayForm.Left + dx, overlayForm.Top + dy); } catch { }
        }

        // ---- Menu ----

        private static readonly Dictionary<string, string> DefaultLabels = new Dictionary<string, string>
        {
            { "file", "File" }, { "edit", "Edit" }, { "view", "View" }, { "help", "Help" },
            { "openDataDir", "Open data folder" }, { "quit", "Quit" },
            { "undo", "Undo" }, { "redo", "Redo" }, { "cut", "Cut" }, { "copy", "Copy" }, { "paste", "Paste" }, { "selectAll", "Select all" },
            { "reload", "Reload" }, { "zoomIn", "Zoom in" }, { "zoomOut", "Zoom out" }, { "zoomReset", "Actual size" },
            { "devtools", "Toggle developer tools" }, { "about", "About EasyChat2" },
        };

        private string Label(string key)
        {
            if (menuLabels != null && menuLabels.ContainsKey(key) && menuLabels[key] is string && ((string)menuLabels[key]).Trim().Length > 0)
            {
                return (string)menuLabels[key];
            }
            return DefaultLabels.ContainsKey(key) ? DefaultLabels[key] : key;
        }

        public void SetMenuLabels(Dictionary<string, object> labels)
        {
            menuLabels = labels;
            BuildMenu();
        }

        private void BuildMenu()
        {
            if (menuStrip != null)
            {
                Controls.Remove(menuStrip);
                menuStrip.Dispose();
            }
            menuStrip = new MenuStrip();
            var file = new ToolStripMenuItem(Label("file"));
            file.DropDownItems.Add(Label("openDataDir"), null, (s, e) => { try { Process.Start("explorer.exe", userData); } catch { } });
            file.DropDownItems.Add(new ToolStripSeparator());
            var quit = new ToolStripMenuItem(Label("quit"));
            quit.ShortcutKeys = Keys.Control | Keys.Q;
            quit.Click += (s, e) => Close();
            file.DropDownItems.Add(quit);

            var edit = new ToolStripMenuItem(Label("edit"));
            edit.DropDownItems.Add(MenuItem(Label("undo"), Keys.None, "document.execCommand('undo')"));
            edit.DropDownItems.Add(MenuItem(Label("redo"), Keys.None, "document.execCommand('redo')"));
            edit.DropDownItems.Add(new ToolStripSeparator());
            edit.DropDownItems.Add(MenuItem(Label("cut"), Keys.None, "document.execCommand('cut')"));
            edit.DropDownItems.Add(MenuItem(Label("copy"), Keys.None, "document.execCommand('copy')"));
            edit.DropDownItems.Add(MenuItem(Label("paste"), Keys.None, "document.execCommand('paste')"));
            edit.DropDownItems.Add(MenuItem(Label("selectAll"), Keys.None, "document.execCommand('selectAll')"));

            var view = new ToolStripMenuItem(Label("view"));
            var reload = new ToolStripMenuItem(Label("reload"));
            reload.ShortcutKeys = Keys.Control | Keys.R;
            reload.Click += (s, e) => { try { webView.CoreWebView2.Reload(); } catch { } };
            view.DropDownItems.Add(reload);
            view.DropDownItems.Add(new ToolStripSeparator());
            var zoomIn = new ToolStripMenuItem(Label("zoomIn"));
            zoomIn.ShortcutKeys = Keys.Control | Keys.Oemplus;
            zoomIn.Click += (s, e) => AdjustZoom(1.2);
            view.DropDownItems.Add(zoomIn);
            var zoomOut = new ToolStripMenuItem(Label("zoomOut"));
            zoomOut.ShortcutKeys = Keys.Control | Keys.OemMinus;
            zoomOut.Click += (s, e) => AdjustZoom(1 / 1.2);
            view.DropDownItems.Add(zoomOut);
            var zoomReset = new ToolStripMenuItem(Label("zoomReset"));
            zoomReset.ShortcutKeys = Keys.Control | Keys.D0;
            zoomReset.Click += (s, e) => SetZoom(1.0);
            view.DropDownItems.Add(zoomReset);
            view.DropDownItems.Add(new ToolStripSeparator());
            var devtools = new ToolStripMenuItem(Label("devtools"));
            devtools.ShortcutKeys = Keys.Control | Keys.Shift | Keys.I;
            devtools.Click += (s, e) => { try { webView.CoreWebView2.OpenDevToolsWindow(); } catch { } };
            view.DropDownItems.Add(devtools);

            var help = new ToolStripMenuItem(Label("help"));
            help.DropDownItems.Add(Label("about"), null, (s, e) =>
            {
                MessageBox.Show(this, "EasyChat2 v" + version + " (Lite / WebView2)", "EasyChat2", MessageBoxButtons.OK, MessageBoxIcon.Information);
            });

            menuStrip.Items.Add(file);
            menuStrip.Items.Add(edit);
            menuStrip.Items.Add(view);
            menuStrip.Items.Add(help);
            MainMenuStrip = menuStrip;
            Controls.Add(menuStrip);
            menuStrip.SendToBack();
        }

        private ToolStripMenuItem MenuItem(string label, Keys shortcut, string script)
        {
            var item = new ToolStripMenuItem(label);
            if (shortcut != Keys.None) item.ShortcutKeys = shortcut;
            item.Click += (s, e) => { try { if (webView.CoreWebView2 != null) webView.CoreWebView2.ExecuteScriptAsync(script); } catch { } };
            return item;
        }

        private void AdjustZoom(double factor)
        {
            SetZoom(zoomFactor * factor);
        }

        private void SetZoom(double factor)
        {
            zoomFactor = Math.Max(0.25, Math.Min(5, factor));
            try { webView.ZoomFactor = zoomFactor; } catch { }
            PersistWindowState();
        }

        public CoreWebView2Environment Environment { get { return environment; } }
        public BridgeDispatcher Dispatcher { get { return dispatcher; } }
        public WebView2 WebView { get { return webView; } }
    }
}
