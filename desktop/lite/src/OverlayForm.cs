// Always-on-top transparent overlay window (168x200) loading the same bundle with #overlay.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace EasyChat2Lite
{
    public class OverlayForm : Form
    {
        private readonly WebView2 webView = new WebView2();
        private readonly string injectedScript;
        private readonly BridgeDispatcher dispatcher;
        private readonly MainForm owner;

        public OverlayForm(CoreWebView2Environment environment, string injectedScript, BridgeDispatcher dispatcher, MainForm owner)
        {
            this.injectedScript = injectedScript;
            this.dispatcher = dispatcher;
            this.owner = owner;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(168, 200);
            var area = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(area.Right - Width - 16, area.Top + 16);
            BackColor = Color.FromArgb(17, 19, 26);
            webView.Dock = DockStyle.Fill;
            try { webView.DefaultBackgroundColor = Color.Transparent; } catch { }
            Controls.Add(webView);
            Shown += async (s, e) =>
            {
                try
                {
                    await webView.EnsureCoreWebView2Async(environment);
                    var core = webView.CoreWebView2;
                    core.Settings.AreDevToolsEnabled = true;
                    core.AddHostObjectToScript("easychat2Host", new BridgeHost(dispatcher));
                    core.SetVirtualHostNameToFolderMapping("easychat2.app", Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dist")), CoreWebView2HostResourceAccessKind.Allow);
                    core.SetVirtualHostNameToFolderMapping("media.easychat2.app", Path.GetFullPath(dispatcher.DocumentsRoot), CoreWebView2HostResourceAccessKind.Allow);
                    core.WebMessageReceived += OnWebMessageReceived;
                    await core.AddScriptToExecuteOnDocumentCreatedAsync(injectedScript);
                    core.Navigate("https://easychat2.app/index.html#overlay");
                }
                catch { }
            };
            FormClosed += (s, e) =>
            {
                try { webView.Dispose(); } catch { }
            };
        }

        public CoreWebView2 Core { get { return webView.CoreWebView2; } }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            CoreWebView2 core = webView.CoreWebView2;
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
                if (core != null) core.PostWebMessageAsJson(Json.Stringify(Json.Dict("kind", "response", "id", id, "ok", true, "value", result)));
            }
            catch (Exception ex)
            {
                var bridge = ex as BridgeException;
                string code = bridge != null ? bridge.Code : "ERROR";
                if (core != null)
                {
                    core.PostWebMessageAsJson("{\"kind\":\"response\",\"id\":" + id + ",\"ok\":false,\"error\":" + Json.Stringify(Json.Dict("message", ex.Message, "code", code)) + "}");
                }
            }
        }
    }
}
