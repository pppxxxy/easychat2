// Bridge channel dispatcher: maps window.easychat2 calls to the native services.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

namespace EasyChat2Lite
{
    [ComVisible(true)]
    public class BridgeHost
    {
        private readonly BridgeDispatcher dispatcher;

        public BridgeHost(BridgeDispatcher dispatcher)
        {
            this.dispatcher = dispatcher;
        }

        public string SyncCall(string channel, string argsJson)
        {
            return dispatcher.SyncCall(channel, argsJson);
        }
    }

    public class BridgeDispatcher
    {
        private readonly MainForm form;
        private readonly string documentsRoot;
        private readonly string cacheRoot;
        private readonly string userData;
        private readonly string version;
        private readonly PathResolver resolver;
        private readonly KvService kv;
        private readonly FsService fs;
        private readonly SecretService secrets;
        private readonly HttpProxy http;
        private readonly DialogService dialogs;
        private readonly MediaService media;
        private readonly CaptureService capture;
        private readonly NotifyService notify;
        private readonly ShellHost shell;
        private readonly McpManager mcp;
        private readonly SessionStore sessions;
        private readonly string agentWorkspaceRoot;

        public BridgeDispatcher(MainForm form, string userData, string documentsRoot, string cacheRoot, string version)
        {
            this.form = form;
            this.userData = userData;
            this.documentsRoot = documentsRoot;
            this.cacheRoot = cacheRoot;
            this.version = version;
            resolver = new PathResolver(new[] { documentsRoot, cacheRoot });
            kv = new KvService(Path.Combine(userData, "kv"));
            fs = new FsService(resolver);
            secrets = new SecretService(Path.Combine(userData, "secrets"));
            dialogs = new DialogService(form, resolver, Path.Combine(userData, "last-dirs.json"));
            media = new MediaService(form, dialogs, documentsRoot, cacheRoot, resolver);
            capture = new CaptureService(documentsRoot);
            notify = new NotifyService(form, target => form.PostEvent("notify:click", target));
            http = new HttpProxy((channel, payload) => form.PostEvent(channel, payload), resolver);
            shell = new ShellHost((channel, payload) => form.PostEvent(channel, payload));
            mcp = new McpManager();
            sessions = new SessionStore(Path.Combine(documentsRoot, "agent", "sessions"));
            agentWorkspaceRoot = Path.Combine(documentsRoot, "agent", "workspace");
        }

        public PathResolver Resolver { get { return resolver; } }
        public KvService Kv { get { return kv; } }
        public CaptureService Capture { get { return capture; } }
        public string DocumentsRoot { get { return documentsRoot; } }
        public string CacheRoot { get { return cacheRoot; } }
        public string UserData { get { return userData; } }

        private static readonly HashSet<string> UiChannels = new HashSet<string>
        {
            "dialog:alert", "dialog:open", "dialog:save", "dialog:reveal",
            "clipboard:write", "clipboard:read",
            "media:pick", "backup:pick", "backup:saveAs", "card:pick",
            "notify:show", "overlay:start", "overlay:stop", "overlay:state", "overlay:move",
            "app:setMenuLabels", "agent:pickWorkspace",
        };

        private static readonly HashSet<string> BackgroundChannels = new HashSet<string>
        {
            "agent:shellExec", "agent:pythonExec", "agent:jobOutput", "agent:jobKill", "agent:jobList",
            "agent:cancel", "agent:mcpConnect", "agent:mcpCall", "agent:mcpDisconnect",
            "books:docxXml",
        };

        public async Task<object> DispatchAsync(string channel, object[] args)
        {
            if (channel == "fs:download")
            {
                return await Task.Run(() => fs.Download(Json.Str(args.Length > 0 ? args[0] : null), Json.Str(args.Length > 1 ? args[1] : null), args.Length > 2 ? args[2] : null).GetAwaiter().GetResult());
            }
            if (channel == "capture:appScreen")
            {
                return await form.CaptureAppScreenAsync();
            }
            if (channel == "capture:screen")
            {
                return await Task.Run(() =>
                {
                    byte[] png = capture.CapturePrimaryScreen();
                    if (png == null) return (object)Json.Dict("ok", false, "reason", "unavailable");
                    string filePath = capture.SaveFrame(png);
                    return Json.Dict("ok", true, "uri", PathUtil.ToFileUrl(filePath), "path", filePath);
                });
            }
            if (UiChannels.Contains(channel))
            {
                return HandleSync(channel, args);
            }
            if (BackgroundChannels.Contains(channel))
            {
                return await Task.Run(() => HandleSync(channel, args));
            }
            return await Task.Run(() => HandleSync(channel, args));
        }

        public string SyncCall(string channel, string argsJson)
        {
            try
            {
                object parsed = Json.Parse(argsJson);
                object[] args = Json.Arr(parsed);
                object value = HandleSync(channel, args);
                return Json.Stringify(Json.Dict("ok", true, "value", value));
            }
            catch (Exception ex)
            {
                var error = Json.Dict("message", ex.Message, "code", ErrorCode(ex));
                return Json.Stringify(Json.Dict("ok", false, "error", error));
            }
        }

        private static string ErrorCode(Exception ex)
        {
            var bridge = ex as BridgeException;
            if (bridge != null) return bridge.Code;
            return "ERROR";
        }

        private static object Arg(object[] args, int index)
        {
            return index < args.Length ? args[index] : null;
        }

        private Dictionary<string, object> AgentEnv()
        {
            string arch = Environment.Is64BitOperatingSystem ? "x64" : "x86";
            return Json.Dict(
                "platform", "win32",
                "arch", arch,
                "home", Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                "cwd", Environment.CurrentDirectory,
                "shell", "powershell.exe",
                "shellLabel", "PowerShell",
                "node", "webview2",
                "documentsRoot", documentsRoot,
                "sep", "\\"
            );
        }

        private object HandleSync(string channel, object[] args)
        {
            switch (channel)
            {
                case "app:paths":
                    return Json.Dict(
                        "documentDirectory", PathUtil.ToFileUrl(documentsRoot, true),
                        "cacheDirectory", PathUtil.ToFileUrl(cacheRoot, true)
                    );
                case "app:info":
                    return Json.Dict(
                        "version", version,
                        "platform", "windows",
                        "userData", userData,
                        "documents", PathUtil.ToFileUrl(documentsRoot, true),
                        "cache", PathUtil.ToFileUrl(cacheRoot, true)
                    );
                case "app:openExternal":
                    dialogs.OpenExternal(Json.Str(Arg(args, 0)));
                    return true;
                case "app:openPath":
                    return dialogs.OpenPath(Json.Str(Arg(args, 0)));
                case "app:setMenuLabels":
                    form.SetMenuLabels(Arg(args, 0) as Dictionary<string, object>);
                    return true;

                case "kv:get":
                    return kv.Get(Json.Str(Arg(args, 0)));
                case "kv:set":
                    kv.Set(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)));
                    return null;
                case "kv:remove":
                    kv.Remove(Json.Str(Arg(args, 0)));
                    return null;
                case "kv:keys":
                    return kv.Keys();
                case "kv:multiGet":
                    return kv.MultiGet(Json.Arr(Arg(args, 0)));
                case "kv:multiSet":
                    kv.MultiSet(Json.Arr(Arg(args, 0)));
                    return null;
                case "kv:multiRemove":
                    kv.MultiRemove(Json.Arr(Arg(args, 0)));
                    return null;

                case "fs:stat":
                    return fs.Stat(Json.Str(Arg(args, 0)));
                case "fs:read":
                    return fs.Read(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1), "utf8"));
                case "fs:write":
                    fs.Write(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)), Json.Str(Arg(args, 2), "utf8"));
                    return null;
                case "fs:mkdir":
                    fs.Mkdir(Json.Str(Arg(args, 0)), Json.Bool(Arg(args, 1)));
                    return null;
                case "fs:readDir":
                    return fs.ReadDir(Json.Str(Arg(args, 0)));
                case "fs:copy":
                    fs.Copy(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)));
                    return null;
                case "fs:move":
                    fs.Move(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)));
                    return null;
                case "fs:delete":
                    fs.Delete(Json.Str(Arg(args, 0)), Arg(args, 1) == null || Json.Bool(Arg(args, 1)));
                    return null;
                case "fs:freeSpace":
                    return 0;
                case "fs:openHandle":
                    return fs.OpenHandle(Json.Str(Arg(args, 0)));
                case "fs:readBytes":
                    return Convert.ToBase64String(fs.ReadBytes(Json.Int(Arg(args, 0)), Json.Num(Arg(args, 1))));
                case "fs:closeHandle":
                    fs.CloseHandle(Json.Int(Arg(args, 0)));
                    return null;

                case "fs:sync:stat":
                    return fs.SyncStat(Json.Str(Arg(args, 0)));
                case "fs:sync:openHandle":
                    return fs.OpenHandle(Json.Str(Arg(args, 0)));
                case "fs:sync:readBytes":
                    return Convert.ToBase64String(fs.ReadBytes(Json.Int(Arg(args, 0)), Json.Num(Arg(args, 1))));
                case "fs:sync:writeBytes":
                    return fs.WriteBytes(Json.Int(Arg(args, 0)), Convert.FromBase64String(Json.Str(Arg(args, 1))));
                case "fs:sync:closeHandle":
                    fs.CloseHandle(Json.Int(Arg(args, 0)));
                    return null;
                case "fs:sync:create":
                    fs.SyncCreate(Json.Str(Arg(args, 0)), Arg(args, 1));
                    return null;
                case "fs:sync:writeAll":
                    fs.SyncWriteAll(Json.Str(Arg(args, 0)), Convert.FromBase64String(Json.Str(Arg(args, 1))));
                    return null;
                case "fs:sync:readAll":
                    return Convert.ToBase64String(fs.SyncReadAll(Json.Str(Arg(args, 0))));
                case "fs:sync:delete":
                    fs.SyncDelete(Json.Str(Arg(args, 0)));
                    return null;

                case "secret:available":
                    return secrets.Available();
                case "secret:get":
                    return secrets.Get(Json.Str(Arg(args, 0)));
                case "secret:set":
                    secrets.Set(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)));
                    return null;
                case "secret:remove":
                    secrets.Remove(Json.Str(Arg(args, 0)));
                    return null;

                case "dialog:alert":
                    return dialogs.Alert(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)), Json.Arr(Arg(args, 2)));
                case "dialog:open":
                    return dialogs.Open(Json.Arr(Arg(args, 0)), Json.Bool(Arg(args, 1)));
                case "dialog:save":
                    return dialogs.Save(Json.Str(Arg(args, 0)), Json.Arr(Arg(args, 1)));
                case "dialog:reveal":
                    dialogs.Reveal(Json.Str(Arg(args, 0)));
                    return null;
                case "clipboard:write":
                    dialogs.ClipboardWrite(Json.Str(Arg(args, 0)));
                    return null;
                case "clipboard:read":
                    return dialogs.ClipboardRead();
                case "media:pick":
                    return media.Pick(Json.Str(Arg(args, 0)));
                case "backup:pick":
                    return media.PickBackup();
                case "backup:saveAs":
                    return media.SaveAs(Json.Str(Arg(args, 0)), Json.Str(Arg(args, 1)), Json.Arr(Arg(args, 2)));
                case "card:pick":
                    return media.PickCard();

                case "notify:show":
                    return notify.Show(Arg(args, 0));
                case "books:docxXml":
                    return DocxService.HandleDocxXml(Arg(args, 0));
                case "overlay:start":
                    return form.StartOverlay();
                case "overlay:stop":
                    return form.StopOverlay();
                case "overlay:state":
                    return Json.Dict("ok", true, "open", form.OverlayOpen);
                case "overlay:move":
                    form.MoveOverlay(Json.Int(Arg(args, 0)), Json.Int(Arg(args, 1)));
                    return null;

                case "http:start":
                    return http.Start(Arg(args, 0));
                case "http:abort":
                    http.Abort(Json.Int(Arg(args, 0)));
                    return null;

                case "agent:env":
                    return AgentEnv();
                case "agent:pickWorkspace":
                    {
                        var options = Json.Obj(Arg(args, 0));
                        string defaultPath = Json.Str(options.ContainsKey("defaultPath") ? options["defaultPath"] : null);
                        string picked = dialogs.PickFolder("Choose agent workspace", defaultPath);
                        if (string.IsNullOrEmpty(picked)) return Json.Dict("canceled", true);
                        return Json.Dict("canceled", false, "path", picked);
                    }
                case "agent:defaultWorkspace":
                    Directory.CreateDirectory(agentWorkspaceRoot);
                    return Json.Dict("path", agentWorkspaceRoot);
                case "agent:read":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.ReadTextFile(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Num(p.ContainsKey("offset") ? p["offset"] : null),
                            Json.Num(p.ContainsKey("limit") ? p["limit"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:write":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.WriteTextFile(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Str(p.ContainsKey("content") ? p["content"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:edit":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.EditTextFile(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Str(p.ContainsKey("old_string") ? p["old_string"] : null),
                            Json.Str(p.ContainsKey("new_string") ? p["new_string"] : null),
                            Json.Bool(p.ContainsKey("replace_all") ? p["replace_all"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:applyPatch":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.ApplyPatch(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("input") ? p["input"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:glob":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.GlobFiles(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("pattern") ? p["pattern"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:grep":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.GrepFiles(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("pattern") ? p["pattern"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Str(p.ContainsKey("include") ? p["include"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:listDir":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.ListDirectory(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                    }
                case "agent:resolvePath":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        string absolute = PathUtil.ResolveWorkspacePath(
                            Json.Str(p.ContainsKey("root") ? p["root"] : null),
                            Json.Str(p.ContainsKey("path") ? p["path"] : null),
                            Json.Bool(p.ContainsKey("allowOutside") ? p["allowOutside"] : null));
                        return Json.Dict("path", absolute);
                    }
                case "agent:instructions":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentWorkspace.WorkspaceInstructions(Json.Str(p.ContainsKey("root") ? p["root"] : null));
                    }
                case "agent:skills":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentSkills.ToJson(AgentSkills.Scan(Json.Str(p.ContainsKey("root") ? p["root"] : null)));
                    }
                case "agent:skillRead":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return AgentSkills.Read(Json.Str(p.ContainsKey("root") ? p["root"] : null), Json.Str(p.ContainsKey("name") ? p["name"] : null));
                    }
                case "agent:shellExec":
                    return shell.ExecShell(Arg(args, 0));
                case "agent:pythonExec":
                    return shell.ExecPython(Arg(args, 0));
                case "agent:cancel":
                    return Json.Dict("canceled", shell.Cancel(Json.Str(Arg(args, 0))));
                case "agent:jobList":
                    return shell.JobList();
                case "agent:jobOutput":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return shell.JobOutput(
                            Json.Str(p.ContainsKey("jobId") ? p["jobId"] : null),
                            Json.Bool(p.ContainsKey("wait") ? p["wait"] : null),
                            Json.Num(p.ContainsKey("timeoutMs") ? p["timeoutMs"] : null));
                    }
                case "agent:jobKill":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return shell.JobKill(Json.Str(p.ContainsKey("jobId") ? p["jobId"] : null), Json.Str(p.ContainsKey("reason") ? p["reason"] : null));
                    }
                case "agent:sessionList":
                    return sessions.List();
                case "agent:sessionRead":
                    return sessions.Read(Json.Str(Arg(args, 0)));
                case "agent:sessionWrite":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return sessions.Write(Json.Str(p.ContainsKey("id") ? p["id"] : null), p.ContainsKey("data") ? p["data"] : null);
                    }
                case "agent:sessionDelete":
                    return Json.Dict("deleted", sessions.Delete(Json.Str(Arg(args, 0))));
                case "agent:mcpConnect":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return mcp.Connect(p.ContainsKey("servers") ? p["servers"] : null);
                    }
                case "agent:mcpCall":
                    {
                        var p = Json.Obj(Arg(args, 0));
                        return mcp.CallTool(Json.Str(p.ContainsKey("name") ? p["name"] : null), p.ContainsKey("args") ? p["args"] : null);
                    }
                case "agent:mcpDisconnect":
                    mcp.Disconnect();
                    return Json.Dict("ok", true);
                default:
                    throw new BridgeException("Unknown bridge channel: " + channel, "UNKNOWN_CHANNEL");
            }
        }

        public void Dispose()
        {
            try { http.CloseAll(); } catch { }
            try { fs.CloseAll(); } catch { }
            try { shell.Dispose(); } catch { }
            try { mcp.Disconnect(); } catch { }
            try { notify.Dispose(); } catch { }
        }
    }
}
