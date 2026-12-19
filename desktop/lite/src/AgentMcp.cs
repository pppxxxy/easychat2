// Minimal MCP stdio client (port of electron/agent/mcpClient.js).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace EasyChat2Lite
{
    public class McpManager
    {
        private const string ProtocolVersion = "2024-11-05";
        private const int RequestTimeoutMs = 30000;
        private const int InitTimeoutMs = 15000;

        private class PendingRequest
        {
            public TaskCompletionSource<object> Tcs = new TaskCompletionSource<object>();
            public System.Threading.Timer Timer;
        }

        private class McpConnection
        {
            public string Id;
            public string Name;
            public Process Process;
            public StreamWriter Stdin;
            public int NextId = 1;
            public readonly Dictionary<long, PendingRequest> Pending = new Dictionary<long, PendingRequest>();
            public readonly object Gate = new object();
            public List<object> Tools = new List<object>();
            public bool Exited;
            public string Stderr = "";

            public void FailAll(Exception error)
            {
                List<PendingRequest> entries;
                lock (Gate)
                {
                    entries = new List<PendingRequest>(Pending.Values);
                    Pending.Clear();
                }
                foreach (PendingRequest entry in entries)
                {
                    if (entry.Timer != null) entry.Timer.Dispose();
                    entry.Tcs.TrySetException(error);
                }
            }

            public void StartReader()
            {
                var thread = new Thread(() =>
                {
                    try
                    {
                        string line;
                        while ((line = Process.StandardOutput.ReadLine()) != null)
                        {
                            string trimmed = line.Trim();
                            if (trimmed.Length == 0) continue;
                            var message = Json.Parse(trimmed) as Dictionary<string, object>;
                            if (message == null) continue;
                            object idObj;
                            if (!message.ContainsKey("id") || message["id"] == null) continue;
                            long id = Json.Long(message["id"], -1);
                            PendingRequest entry = null;
                            lock (Gate)
                            {
                                if (Pending.TryGetValue(id, out entry)) Pending.Remove(id);
                            }
                            if (entry == null) continue;
                            if (entry.Timer != null) entry.Timer.Dispose();
                            if (message.ContainsKey("error") && message["error"] != null)
                            {
                                var err = Json.Obj(message["error"]);
                                entry.Tcs.TrySetException(new BridgeException(Json.Str(err.ContainsKey("message") ? err["message"] : null, "MCP error"), "MCP_ERROR"));
                            }
                            else
                            {
                                entry.Tcs.TrySetResult(message.ContainsKey("result") ? message["result"] : null);
                            }
                        }
                    }
                    catch { }
                    Exited = true;
                    FailAll(new BridgeException("MCP server exited", "MCP_EXITED"));
                });
                thread.IsBackground = true;
                thread.Start();
                var errThread = new Thread(() =>
                {
                    try
                    {
                        string line;
                        while ((line = Process.StandardError.ReadLine()) != null)
                        {
                            lock (Gate)
                            {
                                Stderr = (Stderr + line + "\n");
                                if (Stderr.Length > 4000) Stderr = Stderr.Substring(Stderr.Length - 4000);
                            }
                        }
                    }
                    catch { }
                });
                errThread.IsBackground = true;
                errThread.Start();
            }

            public void Write(Dictionary<string, object> message)
            {
                if (Process == null || Exited) throw new BridgeException("MCP server is not running", "MCP_NOT_RUNNING");
                lock (Gate)
                {
                    Stdin.WriteLine(Json.Stringify(message));
                    Stdin.Flush();
                }
            }

            public object Request(string method, Dictionary<string, object> parameters, int timeoutMs)
            {
                long id;
                lock (Gate) { id = NextId++; }
                var entry = new PendingRequest();
                lock (Gate) { Pending[id] = entry; }
                entry.Timer = new System.Threading.Timer(_ =>
                {
                    PendingRequest removed = null;
                    lock (Gate)
                    {
                        if (Pending.TryGetValue(id, out removed)) Pending.Remove(id);
                    }
                    if (removed != null) removed.Tcs.TrySetException(new BridgeException("MCP request timed out: " + method, "MCP_TIMEOUT"));
                }, null, timeoutMs, Timeout.Infinite);
                try
                {
                    Write(Json.Dict("jsonrpc", "2.0", "id", id, "method", method, "params", parameters ?? new Dictionary<string, object>()));
                }
                catch (Exception ex)
                {
                    lock (Gate) { Pending.Remove(id); }
                    if (entry.Timer != null) entry.Timer.Dispose();
                    throw new BridgeException(ex.Message, "MCP_WRITE_FAILED");
                }
                try
                {
                    return entry.Tcs.Task.GetAwaiter().GetResult();
                }
                catch (BridgeException) { throw; }
                catch (Exception ex) { throw new BridgeException(ex.Message, "MCP_ERROR"); }
            }

            public void Notify(string method, Dictionary<string, object> parameters)
            {
                try { Write(Json.Dict("jsonrpc", "2.0", "method", method, "params", parameters ?? new Dictionary<string, object>())); }
                catch { }
            }

            public object CallTool(string name, object args)
            {
                return Request("tools/call", Json.Dict("name", name, "arguments", args ?? new Dictionary<string, object>()), 120000);
            }

            public void Close()
            {
                Exited = true;
                try { if (Process != null && !Process.HasExited) Process.Kill(); } catch { }
                try { if (Stdin != null) Stdin.Dispose(); } catch { }
                try { if (Process != null) Process.Dispose(); } catch { }
            }
        }

        private readonly Dictionary<string, McpConnection> connections = new Dictionary<string, McpConnection>();
        private readonly Dictionary<string, McpToolEntry> toolIndex = new Dictionary<string, McpToolEntry>();
        private readonly object gate = new object();

        private class McpToolEntry
        {
            public McpConnection Connection;
            public string ToolName;
        }

        public static string SanitizeSegment(string value)
        {
            string cleaned = (value ?? "").Trim().ToLowerInvariant();
            var sb = new StringBuilder();
            bool lastUnderscore = false;
            foreach (char c in cleaned)
            {
                if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')
                {
                    sb.Append(c);
                    lastUnderscore = c == '_';
                }
                else if (!lastUnderscore)
                {
                    sb.Append('_');
                    lastUnderscore = true;
                }
            }
            string result = sb.ToString().Trim('_');
            if (result.Length > 32) result = result.Substring(0, 32);
            return result.Length == 0 ? "server" : result;
        }

        public static string ToolName(string serverId, string toolName)
        {
            var sb = new StringBuilder();
            foreach (char c in toolName ?? "")
            {
                if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-') sb.Append(c);
                else sb.Append('_');
            }
            return "mcp__" + SanitizeSegment(serverId) + "__" + sb.ToString();
        }

        private static string QuoteArg(string value)
        {
            if (string.IsNullOrEmpty(value)) return "\"\"";
            if (value.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return value;
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static Process StartServer(string command, object[] args, Dictionary<string, object> env, string cwd, out string error)
        {
            error = null;
            try
            {
                var argList = new List<string>();
                foreach (object arg in args) argList.Add(QuoteArg(Json.Str(arg)));
                string joinedArgs = string.Join(" ", argList.ToArray());
                string fileName = command;
                string arguments = joinedArgs;
                string lower = (command ?? "").ToLowerInvariant();
                if (lower.EndsWith(".cmd") || lower.EndsWith(".bat"))
                {
                    fileName = "cmd.exe";
                    arguments = "/c \"" + command + (joinedArgs.Length > 0 ? " " + joinedArgs : "") + "\"";
                }
                var info = new ProcessStartInfo(fileName, arguments)
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardInput = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8,
                };
                if (!string.IsNullOrEmpty(cwd)) info.WorkingDirectory = cwd;
                if (env != null)
                {
                    foreach (var pair in env) info.EnvironmentVariables[pair.Key] = Json.Str(pair.Value);
                }
                return Process.Start(info);
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return null;
            }
        }

        public void Disconnect()
        {
            List<McpConnection> list;
            lock (gate)
            {
                list = new List<McpConnection>(connections.Values);
                connections.Clear();
                toolIndex.Clear();
            }
            foreach (McpConnection connection in list)
            {
                try { connection.Close(); } catch { }
            }
        }

        public Dictionary<string, object> Connect(object serversObj)
        {
            Disconnect();
            object[] servers = Json.Arr(serversObj);
            var report = new List<object>();
            var tools = new List<object>();
            for (int index = 0; index < servers.Length; index++)
            {
                var raw = Json.Obj(servers[index]);
                if (raw.ContainsKey("enabled") && Json.Bool(raw["enabled"], true) == false) continue;
                string command = Json.Str(raw.ContainsKey("command") ? raw["command"] : null).Trim();
                if (string.IsNullOrEmpty(command)) continue;
                string id = Json.Str(raw.ContainsKey("id") ? raw["id"] : null, "server-" + (index + 1));
                string name = Json.Str(raw.ContainsKey("name") ? raw["name"] : null, id);
                string error;
                Process process = StartServer(
                    command,
                    Json.Arr(raw.ContainsKey("args") ? raw["args"] : null),
                    raw.ContainsKey("env") ? Json.Obj(raw["env"]) : null,
                    Json.Str(raw.ContainsKey("cwd") ? raw["cwd"] : null),
                    out error
                );
                if (process == null)
                {
                    report.Add(Json.Dict("id", id, "name", name, "ok", false, "error", error ?? "failed to start"));
                    continue;
                }
                var connection = new McpConnection
                {
                    Id = id,
                    Name = name,
                    Process = process,
                    Stdin = new StreamWriter(process.StandardInput.BaseStream, new UTF8Encoding(false)),
                };
                connection.StartReader();
                try
                {
                    connection.Request("initialize", Json.Dict(
                        "protocolVersion", ProtocolVersion,
                        "capabilities", new Dictionary<string, object>(),
                        "clientInfo", Json.Dict("name", "easychat2-desktop-agent", "version", "1.0.0")
                    ), InitTimeoutMs);
                    connection.Notify("notifications/initialized", new Dictionary<string, object>());
                    object result = connection.Request("tools/list", new Dictionary<string, object>(), RequestTimeoutMs);
                    var resultObj = Json.Obj(result);
                    object[] serverTools = Json.Arr(resultObj.ContainsKey("tools") ? resultObj["tools"] : null);
                    var exposed = new List<object>();
                    foreach (object toolObj in serverTools)
                    {
                        var tool = Json.Obj(toolObj);
                        string toolName = Json.Str(tool.ContainsKey("name") ? tool["name"] : null);
                        if (string.IsNullOrEmpty(toolName)) continue;
                        string fullName = ToolName(id, toolName);
                        object schema = tool.ContainsKey("inputSchema") && tool["inputSchema"] is Dictionary<string, object>
                            ? tool["inputSchema"]
                            : Json.Dict("type", "object", "properties", new Dictionary<string, object>());
                        bool readOnlyHint = false;
                        if (tool.ContainsKey("annotations") && tool["annotations"] != null)
                        {
                            var annotations = Json.Obj(tool["annotations"]);
                            readOnlyHint = annotations.ContainsKey("readOnlyHint") && Json.Bool(annotations["readOnlyHint"]);
                        }
                        lock (gate)
                        {
                            toolIndex[fullName] = new McpToolEntry { Connection = connection, ToolName = toolName };
                        }
                        exposed.Add(Json.Dict(
                            "name", fullName,
                            "serverId", id,
                            "serverName", name,
                            "toolName", toolName,
                            "description", Json.Str(tool.ContainsKey("description") ? tool["description"] : null, "MCP tool " + toolName + " from " + name),
                            "parameters", schema,
                            "readOnlyHint", readOnlyHint
                        ));
                    }
                    lock (gate) { connections[id] = connection; }
                    tools.AddRange(exposed);
                    report.Add(Json.Dict("id", id, "name", name, "ok", true, "tools", exposed.Count));
                }
                catch (Exception ex)
                {
                    try { connection.Close(); } catch { }
                    report.Add(Json.Dict("id", id, "name", name, "ok", false, "error", ex.Message));
                }
            }
            return Json.Dict("servers", report, "tools", tools);
        }

        public Dictionary<string, object> CallTool(string fullName, object args)
        {
            McpToolEntry entry;
            lock (gate) { toolIndex.TryGetValue(fullName ?? "", out entry); }
            if (entry == null) throw new BridgeException("Unknown MCP tool: " + fullName, "UNKNOWN_MCP_TOOL");
            object result = entry.Connection.CallTool(entry.ToolName, args);
            var resultObj = Json.Obj(result);
            object[] content = Json.Arr(resultObj.ContainsKey("content") ? resultObj["content"] : null);
            var parts = new List<string>();
            foreach (object partObj in content)
            {
                var part = Json.Obj(partObj);
                string type = Json.Str(part.ContainsKey("type") ? part["type"] : null);
                if (type == "text") parts.Add(Json.Str(part.ContainsKey("text") ? part["text"] : null));
                else if (type == "image") parts.Add("[image]");
                else if (type == "resource")
                {
                    var resource = Json.Obj(part.ContainsKey("resource") ? part["resource"] : null);
                    parts.Add(Json.Str(resource.ContainsKey("text") ? resource["text"] : null, "[resource]"));
                }
                else parts.Add("[" + (string.IsNullOrEmpty(type) ? "content" : type) + "]");
            }
            string text = string.Join("\n", parts.ToArray());
            return Json.Dict(
                "text", string.IsNullOrEmpty(text) ? "(empty result)" : text,
                "isError", Json.Bool(resultObj.ContainsKey("isError") ? resultObj["isError"] : null),
                "raw", result
            );
        }
    }
}
