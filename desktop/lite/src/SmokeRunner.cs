// Smoke mode for the lite shell: seeds a mock model, injects the same probe scripts as
// the Electron smoke and prints SMOKE_RESULT {json}.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace EasyChat2Lite
{
    public class SmokeRunner : IDisposable
    {
        private const string SmokeReply = "桌面流式回复 OK";
        private const string GroupSchedulerMark = "群聊调度器";
        private static readonly string MarkdownReply = "**加粗OK**\n\n- 列表甲\n- 列表乙\n\n```js\nconst smoke = 1;\n```";
        private static readonly string RichHtmlReply = "<style>.smoke-card{background:#123456;color:#ffffff;padding:12px;border-radius:8px;}</style>\n<div class=\"smoke-card\" id=\"smoke-card\"><strong>富 HTML OK</strong></div>\n<details id=\"smoke-details\"><summary>展开</summary><p>折叠内容</p></details>\n<button id=\"smoke-button\" onclick=\"triggerSlash('/send 卡片命令')\">卡片命令按钮</button>\n<script>window.__smokePwned = true;</script>";

        private readonly MainForm form;
        private readonly BridgeDispatcher dispatcher;
        private readonly string userData;
        private TcpListener server;
        private CancellationTokenSource serverCts;
        private int port;

        public SmokeRunner(MainForm form, BridgeDispatcher dispatcher, string userData)
        {
            this.form = form;
            this.dispatcher = dispatcher;
            this.userData = userData;
        }

        public void BeforeNavigate()
        {
            StartMockServer();
            SeedStorage();
        }

        private void StartMockServer()
        {
            server = new TcpListener(IPAddress.Loopback, 0);
            server.Start();
            port = ((IPEndPoint)server.LocalEndpoint).Port;
            serverCts = new CancellationTokenSource();
            var token = serverCts.Token;
            Task.Run(async () =>
            {
                while (!token.IsCancellationRequested)
                {
                    TcpClient client = null;
                    try { client = await server.AcceptTcpClientAsync(); }
                    catch { break; }
                    var captured = client;
                    Task.Run(() => HandleClient(captured));
                }
            });
        }

        private void HandleClient(TcpClient client)
        {
            try
            {
                using (client)
                using (var stream = client.GetStream())
                {
                    stream.ReadTimeout = 15000;
                    var buffer = new MemoryStream();
                    var chunk = new byte[4096];
                    int headerEnd = -1;
                    int contentLength = 0;
                    while (true)
                    {
                        int read = stream.Read(chunk, 0, chunk.Length);
                        if (read <= 0) break;
                        buffer.Write(chunk, 0, read);
                        byte[] data = buffer.ToArray();
                        if (headerEnd < 0)
                        {
                            headerEnd = FindHeaderEnd(data);
                            if (headerEnd >= 0)
                            {
                                string headerText = Encoding.ASCII.GetString(data, 0, headerEnd);
                                foreach (string line in headerText.Split(new[] { "\r\n" }, StringSplitOptions.None))
                                {
                                    if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                                    {
                                        int.TryParse(line.Substring(15).Trim(), out contentLength);
                                    }
                                }
                            }
                        }
                        if (headerEnd >= 0 && data.Length >= headerEnd + 4 + contentLength) break;
                    }
                    byte[] all = buffer.ToArray();
                    string body = "";
                    if (headerEnd >= 0)
                    {
                        int start = headerEnd + 4;
                        int length = Math.Min(contentLength, Math.Max(0, all.Length - start));
                        if (length > 0) body = Encoding.UTF8.GetString(all, start, length);
                    }
                    string payload = BuildSsePayload(body);
                    byte[] payloadBytes = Encoding.UTF8.GetBytes(payload);
                    string headers = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nContent-Length: " + payloadBytes.Length + "\r\nConnection: close\r\n\r\n";
                    byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
                    stream.Write(headerBytes, 0, headerBytes.Length);
                    stream.Write(payloadBytes, 0, payloadBytes.Length);
                    stream.Flush();
                }
            }
            catch { }
        }

        private static int FindHeaderEnd(byte[] data)
        {
            for (int i = 0; i + 4 <= data.Length; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10) return i;
            }
            return -1;
        }

        private static object[] MessagesOf(string body)
        {
            var parsed = Json.Parse(body) as Dictionary<string, object>;
            if (parsed == null || !parsed.ContainsKey("messages")) return new object[0];
            return Json.Arr(parsed["messages"]);
        }

        private static string LastUserText(string body)
        {
            object[] messages = MessagesOf(body);
            for (int i = messages.Length - 1; i >= 0; i--)
            {
                var message = Json.Obj(messages[i]);
                if (Json.Str(message.ContainsKey("role") ? message["role"] : null) != "user") continue;
                object content = message.ContainsKey("content") ? message["content"] : null;
                if (content is string) return (string)content;
                if (content is object[])
                {
                    var sb = new StringBuilder();
                    foreach (object part in (object[])content) sb.Append(Json.Str(Json.Obj(part).ContainsKey("text") ? Json.Obj(part)["text"] : null));
                    return sb.ToString();
                }
                return "";
            }
            return "";
        }

        private static string BuildSsePayload(string body)
        {
            string separator = "\n\n";
            Func<object, string> ev = payload => "data: " + Json.Stringify(payload) + separator;
            string lastUser = LastUserText(body);
            if (lastUser.Contains("角色卡冒烟"))
            {
                bool hasTool = false;
                bool copied = false;
                foreach (object msgObj in MessagesOf(body))
                {
                    var msg = Json.Obj(msgObj);
                    if (Json.Str(msg.ContainsKey("role") ? msg["role"] : null) == "tool")
                    {
                        hasTool = true;
                        if (Json.Str(msg.ContainsKey("content") ? msg["content"] : null).Contains("default-copy-1")) copied = true;
                    }
                }
                if (!hasTool)
                {
                    string toolArgs = Json.Stringify(Json.Dict("source_id", "default", "patch", Json.Dict("name", "冒烟副本")));
                    var call = Json.Dict("index", 0, "id", "call_char_1", "type", "function",
                        "function", Json.Dict("name", "edit_character", "arguments", toolArgs));
                    return ev(Json.Dict("choices", new object[] { Json.Dict("delta", Json.Dict("tool_calls", new object[] { call })) }))
                        + ev(Json.Dict("choices", new object[] { Json.Dict("delta", new Dictionary<string, object>(), "finish_reason", "tool_calls") }))
                        + "data: [DONE]" + separator;
                }
                string reply = copied ? "角色卡已复制 OK" : "角色卡失败";
                return ev(Json.Dict("choices", new object[] { Json.Dict("delta", Json.Dict("content", reply)) }))
                    + ev(Json.Dict("choices", new object[] { Json.Dict("delta", new Dictionary<string, object>(), "finish_reason", "stop") }))
                    + "data: [DONE]" + separator;
            }
            string text = PickReply(body);
            return ev(Json.Dict("choices", new object[] { Json.Dict("delta", Json.Dict("content", text)) }))
                + ev(Json.Dict("choices", new object[] { Json.Dict("delta", new Dictionary<string, object>(), "finish_reason", "stop") }))
                + "data: [DONE]" + separator;
        }

        private static string PickReply(string body)
        {
            string lastUser = "";
            bool isScheduler = body.IndexOf(GroupSchedulerMark, StringComparison.Ordinal) >= 0;
            var parsed = Json.Parse(body) as Dictionary<string, object>;
            if (parsed != null && parsed.ContainsKey("messages"))
            {
                object[] messages = Json.Arr(parsed["messages"]);
                for (int i = messages.Length - 1; i >= 0; i--)
                {
                    var message = Json.Obj(messages[i]);
                    if (Json.Str(message.ContainsKey("role") ? message["role"] : null) != "user") continue;
                    object content = message.ContainsKey("content") ? message["content"] : null;
                    if (content is string) lastUser = (string)content;
                    else if (content is object[])
                    {
                        var sb = new StringBuilder();
                        foreach (object part in (object[])content) sb.Append(Json.Str(Json.Obj(part).ContainsKey("text") ? Json.Obj(part)["text"] : null));
                        lastUser = sb.ToString();
                    }
                    break;
                }
            }
            if (isScheduler)
            {
                var names = new List<string>();
                if (parsed != null && parsed.ContainsKey("messages"))
                {
                    foreach (object msgObj in Json.Arr(parsed["messages"]))
                    {
                        var msg = Json.Obj(msgObj);
                        string content = Json.Str(msg.ContainsKey("content") ? msg["content"] : null);
                        foreach (string line in content.Split('\n'))
                        {
                            string trimmed = line.TrimEnd('\r');
                            if (!trimmed.StartsWith("- ")) continue;
                            int colon = trimmed.IndexOf(':');
                            if (colon > 2)
                            {
                                string name = trimmed.Substring(2, colon - 2).Trim();
                                if (name.Length > 0 && !names.Contains(name)) names.Add(name);
                            }
                        }
                    }
                }
                if (names.Count > 2) names = names.GetRange(0, 2);
                return Json.Stringify(Json.Dict("speakers", names.ToArray()));
            }
            if (lastUser.Contains("富HTML测试")) return RichHtmlReply;
            if (lastUser.Contains("渲染测试")) return MarkdownReply;
            return SmokeReply;
        }

        private void SeedStorage()
        {
            string baseUrl = "http://127.0.0.1:" + port + "/v1";
            var config = Json.Dict(
                "id", "cfg-smoke",
                "name", "Smoke Mock",
                "baseUrl", baseUrl,
                "apiKey", "smoke-key",
                "protocol", "openai",
                "models", new object[] { "mock-model" },
                "activeModel", "mock-model",
                "modelCapabilities", Json.Dict("mock-model", Json.Dict("supportsVision", true, "supportsVideo", true))
            );
            dispatcher.Kv.Set("@easychat2_api_configs", Json.Stringify(Json.Dict(
                "configs", new object[] { config },
                "activeId", "cfg-smoke"
            )));
            dispatcher.Kv.Set("@easychat2_desktop_agent_settings_v1", Json.Stringify(Json.Dict("approval", "auto", "maxRounds", 24)));

            try
            {
                string docs = dispatcher.DocumentsRoot;
                string directory = Path.Combine(docs, "stickers");
                Directory.CreateDirectory(directory);
                string destination = Path.Combine(directory, "sticker-smoke.jpg");
                string source = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "assets", "easychat-assistant-avatar.jpg");
                if (File.Exists(source)) File.Copy(source, destination, true);
                var sticker = Json.Dict(
                    "id", "sticker-smoke",
                    "name", "SmokeSticker",
                    "uri", PathUtil.ToFileUrl(destination),
                    "mime", "image/jpeg",
                    "width", 256,
                    "height", 256,
                    "createdAt", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                );
                dispatcher.Kv.Set("@easychat2_sticker_item::sticker-smoke", Json.Stringify(sticker));
                dispatcher.Kv.Set("@easychat2_sticker_index", Json.Stringify(new object[] { "sticker-smoke" }));
            }
            catch { }
        }

        private static string ProbeDir()
        {
            string local = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "probes");
            if (Directory.Exists(local)) return local;
            return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "electron");
        }

        private static string ReadProbe(string name)
        {
            return File.ReadAllText(Path.Combine(ProbeDir(), name), Encoding.UTF8);
        }

        public async Task RunAsync(CoreWebView2 core, bool navigationOk)
        {
            try
            {
                if (!navigationOk) throw new Exception("navigation failed");
                // Give React a moment to mount before running probes.
                await Task.Delay(1200);
                foreach (string module in new[] { "smoke-probe-group.js", "smoke-probe-surface.js", "smoke-probe-screens.js", "smoke-probe-s36.js", "smoke-probe-agent.js" })
                {
                    await core.ExecuteScriptAsync(ReadProbe(module));
                }
                string mainProbe = ReadProbe("smoke-probe.js");
                string wrapped = "(async () => { try { window.__easychat2KiloLive = false; window.__smokeResult = await (" + mainProbe + "); } catch (e) { window.__smokeResult = { __error: String((e && e.stack) || e) }; } })()";
                await core.ExecuteScriptAsync(wrapped);
                string raw = null;
                for (int i = 0; i < 1800; i++)
                {
                    await Task.Delay(100);
                    raw = await core.ExecuteScriptAsync("window.__smokeResult ? JSON.stringify(window.__smokeResult) : ''");
                    if (!string.IsNullOrEmpty(raw) && raw != "\"\"") break;
                }
                string json = "";
                if (!string.IsNullOrEmpty(raw))
                {
                    try { json = Json.Parse(raw) as string ?? ""; } catch { json = ""; }
                }
                object probe = Json.Parse(json);
                bool ok = EvaluateProbe(probe);
                string screenshot = Path.Combine(userData, "smoke.png");
                try
                {
                    using (var ms = new MemoryStream())
                    {
                        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                        File.WriteAllBytes(screenshot, ms.ToArray());
                    }
                }
                catch { }
                Console.WriteLine("SMOKE_RESULT " + Json.Stringify(Json.Dict("ok", ok, "screenshot", screenshot, "probe", probe)));
                Environment.Exit(ok ? 0 : 1);
            }
            catch (Exception ex)
            {
                Console.WriteLine("SMOKE_RESULT " + Json.Stringify(Json.Dict("ok", false, "error", ex.Message)));
                Environment.Exit(1);
            }
        }

        private static bool EvaluateProbe(object probeObj)
        {
            var probe = probeObj as Dictionary<string, object>;
            if (probe == null) return false;
            Func<string, object, bool> truthy = (key, obj) =>
            {
                var d = obj as Dictionary<string, object>;
                return d != null && d.ContainsKey(key) && Json.Bool(d[key]);
            };
            var s2 = probe.ContainsKey("s2") ? probe["s2"] as Dictionary<string, object> : null;
            var counts = s2 != null && s2.ContainsKey("counts") ? s2["counts"] as Dictionary<string, object> : null;
            bool baseOk = Json.Bool(probe.ContainsKey("bridge") ? probe["bridge"] : null)
                && Json.Str(probe.ContainsKey("kv") ? probe["kv"] : null) == "ok"
                && Json.Str(probe.ContainsKey("fs") ? probe["fs"] : null) == "hello"
                && Json.Bool(probe.ContainsKey("exists") ? probe["exists"] : null)
                && Json.Bool(probe.ContainsKey("artworkExists") ? probe["artworkExists"] : null)
                && s2 != null && Json.Bool(s2.ContainsKey("loaded") ? s2["loaded"] : null)
                && counts != null && Json.Int(counts.ContainsKey("characters") ? counts["characters"] : null) >= 1
                && Json.Int(counts.ContainsKey("sessions") ? counts["sessions"] : null) >= 1
                && truthy("attempted", probe.ContainsKey("firstRun") ? probe["firstRun"] : null);
            if (!baseOk) return false;
            var chat = probe.ContainsKey("chat") ? probe["chat"] as Dictionary<string, object> : null;
            var render = probe.ContainsKey("render") ? probe["render"] as Dictionary<string, object> : null;
            var attachment = probe.ContainsKey("attachment") ? probe["attachment"] as Dictionary<string, object> : null;
            var sticker = probe.ContainsKey("sticker") ? probe["sticker"] as Dictionary<string, object> : null;
            var backup = probe.ContainsKey("backup") ? probe["backup"] as Dictionary<string, object> : null;
            var settings = probe.ContainsKey("settings") ? probe["settings"] as Dictionary<string, object> : null;
            var screens = probe.ContainsKey("screens") ? probe["screens"] as Dictionary<string, object> : null;
            var s36 = probe.ContainsKey("s36") ? probe["s36"] as Dictionary<string, object> : null;
            var library = probe.ContainsKey("library") ? probe["library"] as Dictionary<string, object> : null;
            var usage = probe.ContainsKey("usage") ? probe["usage"] as Dictionary<string, object> : null;
            var branch = probe.ContainsKey("branch") ? probe["branch"] as Dictionary<string, object> : null;
            var newSession = probe.ContainsKey("newSession") ? probe["newSession"] as Dictionary<string, object> : null;
            var groupChat = probe.ContainsKey("groupChat") ? probe["groupChat"] as Dictionary<string, object> : null;
            var surface = probe.ContainsKey("surface") ? probe["surface"] as Dictionary<string, object> : null;
            var agent = probe.ContainsKey("agent") ? probe["agent"] as Dictionary<string, object> : null;
            Func<Dictionary<string, object>, string, bool> has = (d, key) => d != null && d.ContainsKey(key) && Json.Bool(d[key]);
            bool mockOk = has(chat, "attempted") && has(chat, "replySeen") && has(chat, "userMessagePersisted") && has(chat, "replyPersisted")
                && has(render, "attempted") && has(render, "markdownSeen") && has(render, "richHtmlSeen") && has(render, "cardStyled")
                && has(render, "detailsSeen") && has(render, "scriptBlocked") && Json.Num(render != null && render.ContainsKey("frameHeight") ? render["frameHeight"] : null) >= 40
                && has(render, "commandBridged") && has(render, "richHtmlPersisted")
                && has(attachment, "attempted") && has(attachment, "chipSeen") && has(attachment, "replySeen") && has(attachment, "persisted")
                && has(sticker, "attempted") && has(sticker, "tileSeen") && has(sticker, "replySeen") && has(sticker, "persisted")
                && has(backup, "attempted") && has(backup, "panelSeen")
                && has(settings, "attempted") && has(settings, "loaded") && Json.Int(settings != null && settings.ContainsKey("sectionsVisited") ? settings["sectionsVisited"] : null) >= 3
                && has(screens, "attempted") && has(screens, "libraryTabOk") && has(screens, "characterOk") && has(screens, "worldAddSeen")
                && has(screens, "memoryOk") && has(screens, "memoryBucketsSeen") && has(screens, "vectorOk") && has(screens, "summaryOk")
                && has(screens, "extensionOk") && has(screens, "groupsSeen") && has(screens, "reasonSeen")
                && has(s36, "attempted") && has(s36, "ok")
                && has(library, "attempted") && has(library, "gridOk") && has(library, "searchSeen") && has(library, "searchFiltered")
                && has(library, "searchRestored") && has(library, "backSeen")
                && has(usage, "attempted") && has(usage, "barSeen") && Json.Str(usage != null && usage.ContainsKey("tokenText") ? usage["tokenText"] : null).Length > 0
                && has(branch, "attempted") && has(branch, "branchArchived") && has(branch, "navSeen") && has(branch, "switchedBack")
                && has(newSession, "attempted") && has(newSession, "created") && has(newSession, "pickerSeen")
                && has(newSession, "greetingSelected") && has(newSession, "sendable")
                && has(groupChat, "attempted") && has(groupChat, "opened") && has(groupChat, "created") && has(groupChat, "sent")
                && has(groupChat, "replySeen") && has(groupChat, "speakerSeen")
                && has(surface, "attempted") && has(surface, "searchOpened") && has(surface, "searchMatchSeen") && has(surface, "statsOpened")
                && has(surface, "exportOpened") && has(surface, "moreMenuSeen")
                && Json.Num(surface != null && surface.ContainsKey("extensionOpened") ? surface["extensionOpened"] : null) == Json.Num(surface != null && surface.ContainsKey("extensionTotal") ? surface["extensionTotal"] : null)
                && has(surface, "autoBackupOk") && Json.Num(surface != null && surface.ContainsKey("autoBackupBytes") ? surface["autoBackupBytes"] : null) > 0
                && has(surface, "globalSearchOk") && has(surface, "presetPanelOk")
                && has(agent, "attempted") && has(agent, "ok");
            return mockOk;
        }

        public void Dispose()
        {
            try { if (serverCts != null) serverCts.Cancel(); } catch { }
            try { if (server != null) server.Stop(); } catch { }
        }
    }
}
