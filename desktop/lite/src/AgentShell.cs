// Shell / Python execution host for the desktop agent (port of electron/agent/shellHost.js).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace EasyChat2Lite
{
    public class ShellHost
    {
        public const int ShellOutputLimit = 512 * 1024;
        public const int ShellDefaultTimeoutMs = 120000;
        public const int ShellMaxTimeoutMs = 600000;
        public const int PythonDefaultTimeoutMs = 120000;

        private readonly Action<string, object> postEvent;
        private readonly object gate = new object();
        private readonly Dictionary<string, ForegroundRecord> foreground = new Dictionary<string, ForegroundRecord>();
        private readonly Dictionary<string, ShellJob> jobs = new Dictionary<string, ShellJob>();

        private class ForegroundRecord
        {
            public Process Process;
            public Action Abort;
        }

        private class ShellJob
        {
            public string Id;
            public string CallId;
            public string Kind = "shell";
            public string Description;
            public string Command;
            public string Cwd;
            public string Status = "running";
            public long StartedAt;
            public long EndedAt;
            public int? ExitCode;
            public string Signal;
            public StringBuilder Pending = new StringBuilder();
            public bool Truncated;
            public bool Finished;
            public bool Aborted;
            public Process Process;
            public Action Abort;
            public readonly object Gate = new object();
        }

        public ShellHost(Action<string, object> postEvent)
        {
            this.postEvent = postEvent;
        }

        private static string MakeId(string prefix)
        {
            return prefix + "-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString("x") + "-" + Guid.NewGuid().ToString("N").Substring(0, 6);
        }

        private void Emit(Dictionary<string, object> payload)
        {
            try { postEvent("agent:event", payload); }
            catch { }
        }

        private static string TruncateTail(string value, int limit, out bool truncated)
        {
            value = value ?? "";
            if (value.Length <= limit) { truncated = false; return value; }
            truncated = true;
            return "... (truncated " + (value.Length - limit) + " chars from head)\n" + value.Substring(value.Length - limit);
        }

        private static void KillTree(Process process)
        {
            if (process == null) return;
            try
            {
                var killer = new ProcessStartInfo("taskkill.exe", "/pid " + process.Id + " /T /F");
                killer.UseShellExecute = false;
                killer.CreateNoWindow = true;
                killer.RedirectStandardOutput = true;
                killer.RedirectStandardError = true;
                using (var killProc = Process.Start(killer)) { if (killProc != null) { try { killProc.WaitForExit(2000); } catch { } } }
            }
            catch { }
            try { if (!process.HasExited) process.Kill(); } catch { }
        }

        private static string Base64Unicode(string command)
        {
            return Convert.ToBase64String(Encoding.Unicode.GetBytes(command ?? ""));
        }

        private Process StartProcess(string file, string arguments, string cwd, Dictionary<string, string> env, out string error)
        {
            error = null;
            try
            {
                var info = new ProcessStartInfo(file, arguments)
                {
                    WorkingDirectory = cwd,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    RedirectStandardInput = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8,
                };
                if (env != null)
                {
                    foreach (var pair in env) info.EnvironmentVariables[pair.Key] = pair.Value;
                }
                return Process.Start(info);
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return null;
            }
        }

        private class RunOutcome
        {
            public string Stdout = "";
            public string Stderr = "";
            public int? ExitCode;
            public string Signal;
            public bool TimedOut;
            public bool Aborted;
            public bool Truncated;
        }

        private class StreamState
        {
            public readonly object Gate = new object();
            public string Text = "";
            public bool Truncated;
        }

        private static void AppendLimited(StreamState state, string chunk)
        {
            lock (state.Gate)
            {
                state.Text += chunk;
                if (state.Text.Length > ShellOutputLimit)
                {
                    state.Text = state.Text.Substring(state.Text.Length - ShellOutputLimit);
                    state.Truncated = true;
                }
            }
        }

        private static void AppendJobPending(ShellJob job, string chunk)
        {
            lock (job.Gate)
            {
                job.Pending.Append(chunk);
                if (job.Pending.Length > ShellOutputLimit)
                {
                    job.Pending.Remove(0, job.Pending.Length - ShellOutputLimit);
                    job.Truncated = true;
                }
            }
        }

        private Task RunReaders(Process process, string callId, string jobId, StreamState stdout, StreamState stderr)
        {
            Action<Stream, string, StreamState> pump = (stream, name, state) =>
            {
                Task.Run(() =>
                {
                    var buffer = new byte[8192];
                    var decoder = Encoding.UTF8.GetDecoder();
                    var chars = new char[Encoding.UTF8.GetMaxCharCount(buffer.Length)];
                    try
                    {
                        while (true)
                        {
                            int read = stream.Read(buffer, 0, buffer.Length);
                            if (read <= 0) break;
                            int count = decoder.GetChars(buffer, 0, read, chars, 0, false);
                            if (count <= 0) continue;
                            string text = new string(chars, 0, count);
                            AppendLimited(state, text);
                            if (!string.IsNullOrEmpty(jobId))
                            {
                                ShellJob job;
                                lock (gate) { jobs.TryGetValue(jobId, out job); }
                                if (job != null) AppendJobPending(job, text);
                            }
                            Emit(Json.Dict(
                                "type", "shell-output",
                                "callId", callId,
                                "jobId", jobId ?? "",
                                "stream", name,
                                "chunk", text
                            ));
                        }
                        int tail = decoder.GetChars(new byte[0], 0, 0, chars, 0, true);
                        if (tail > 0)
                        {
                            string text = new string(chars, 0, tail);
                            AppendLimited(state, text);
                            Emit(Json.Dict("type", "shell-output", "callId", callId, "jobId", jobId ?? "", "stream", name, "chunk", text));
                        }
                    }
                    catch { }
                });
            };
            pump(process.StandardOutput.BaseStream, "stdout", stdout);
            pump(process.StandardError.BaseStream, "stderr", stderr);
            return Task.CompletedTask;
        }

        public Dictionary<string, object> ExecShell(object payloadObj)
        {
            var payload = Json.Obj(payloadObj);
            string callId = Json.Str(payload.ContainsKey("callId") ? payload["callId"] : null);
            if (string.IsNullOrEmpty(callId)) callId = MakeId("call");
            string root = Json.Str(payload.ContainsKey("root") ? payload["root"] : null);
            string command = Json.Str(payload.ContainsKey("command") ? payload["command"] : null);
            string workdir = Json.Str(payload.ContainsKey("workdir") ? payload["workdir"] : null, ".");
            bool allowOutside = Json.Bool(payload.ContainsKey("allowOutside") ? payload["allowOutside"] : null);
            bool background = Json.Bool(payload.ContainsKey("run_in_background") ? payload["run_in_background"] : null);
            string description = Json.Str(payload.ContainsKey("description") ? payload["description"] : null);
            double timeoutMs = Json.Num(payload.ContainsKey("timeoutMs") ? payload["timeoutMs"] : null, 0);
            if (string.IsNullOrWhiteSpace(command)) throw new BridgeException("command must not be empty", "EMPTY_COMMAND");
            string cwd = PathUtil.ResolveWorkspacePath(root, workdir, allowOutside);
            var env = new Dictionary<string, string>
            {
                { "EASYCHAT_AGENT", "1" },
                { "EASYCHAT_WORKSPACE", root ?? "" },
            };
            string args = "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand " + Base64Unicode(command);
            if (background)
            {
                string jobId = MakeId("job");
                string error;
                Process process = StartProcess("powershell.exe", args, cwd, env, out error);
                if (process == null) throw new BridgeException(error ?? "Failed to start shell", "SHELL_START_FAILED");
                var job = new ShellJob
                {
                    Id = jobId,
                    CallId = callId,
                    Description = string.IsNullOrEmpty(description) ? command.Substring(0, Math.Min(80, command.Length)) : description,
                    Command = command,
                    Cwd = cwd,
                    StartedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    Process = process,
                };
                job.Abort = () => { job.Aborted = true; KillTree(process); };
                lock (gate) { jobs[jobId] = job; }
                var stdout = new StreamState();
                var stderr = new StreamState();
                RunReaders(process, callId, jobId, stdout, stderr);
                Task.Run(() =>
                {
                    try { process.WaitForExit(); } catch { }
                    int? exitCode = null;
                    try { exitCode = process.ExitCode; } catch { }
                    lock (job.Gate)
                    {
                        if (job.Finished) return;
                        job.Finished = true;
                        job.Status = job.Aborted ? "killed" : "exited";
                        job.ExitCode = exitCode;
                        job.EndedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        Monitor.PulseAll(job.Gate);
                    }
                    Emit(Json.Dict("type", "job-update", "jobId", job.Id, "callId", job.CallId, "status", job.Status, "exitCode", job.ExitCode, "signal", job.Signal));
                });
                return Json.Dict("jobId", jobId, "status", "running", "description", job.Description, "command", command);
            }

            int limit = (int)Math.Min(ShellMaxTimeoutMs, Math.Max(1000, timeoutMs > 0 ? timeoutMs : ShellDefaultTimeoutMs));
            return RunForeground(callId, "powershell.exe", args, cwd, env, limit);
        }

        private Dictionary<string, object> RunForeground(string callId, string file, string args, string cwd, Dictionary<string, string> env, int timeoutMs)
        {
            string error;
            Process process = StartProcess(file, args, cwd, env, out error);
            if (process == null)
            {
                var ex = new BridgeException(error ?? "Failed to start process", "PROCESS_START_FAILED");
                throw ex;
            }
            var stdout = new StreamState();
            var stderr = new StreamState();
            var finished = new TaskCompletionSource<Dictionary<string, object>>();
            bool timedOut = false;
            bool aborted = false;
            var timer = new Timer(_ =>
            {
                if (finished.Task.IsCompleted) return;
                timedOut = true;
                KillTree(process);
            }, null, timeoutMs, Timeout.Infinite);
            var record = new ForegroundRecord { Process = process };
            record.Abort = () => { aborted = true; KillTree(process); };
            lock (gate) { foreground[callId] = record; }
            RunReaders(process, callId, "", stdout, stderr);
            Task.Run(() =>
            {
                try { process.WaitForExit(); } catch { }
                try { timer.Dispose(); } catch { }
                lock (gate) { if (foreground.ContainsKey(callId) && ReferenceEquals(foreground[callId], record)) foreground.Remove(callId); }
                int? exitCode = null;
                try { exitCode = process.ExitCode; } catch { }
                string outText;
                string errText;
                bool outTrunc;
                bool errTrunc;
                lock (stdout.Gate) { outText = stdout.Text; outTrunc = stdout.Truncated; }
                lock (stderr.Gate) { errText = stderr.Text; errTrunc = stderr.Truncated; }
                var result = Json.Dict(
                    "stdout", outText,
                    "stderr", errText,
                    "exitCode", exitCode.HasValue ? (object)exitCode.Value : null,
                    "signal", null,
                    "timedOut", timedOut,
                    "aborted", aborted,
                    "truncated", outTrunc || errTrunc
                );
                finished.TrySetResult(result);
            });
            return finished.Task.GetAwaiter().GetResult();
        }

        public Dictionary<string, object> ExecPython(object payloadObj)
        {
            var payload = Json.Obj(payloadObj);
            string callId = Json.Str(payload.ContainsKey("callId") ? payload["callId"] : null);
            if (string.IsNullOrEmpty(callId)) callId = MakeId("py");
            string root = Json.Str(payload.ContainsKey("root") ? payload["root"] : null);
            string code = Json.Str(payload.ContainsKey("code") ? payload["code"] : null);
            string workdir = Json.Str(payload.ContainsKey("workdir") ? payload["workdir"] : null, ".");
            bool allowOutside = Json.Bool(payload.ContainsKey("allowOutside") ? payload["allowOutside"] : null);
            double timeoutMs = Json.Num(payload.ContainsKey("timeoutMs") ? payload["timeoutMs"] : null, 0);
            string cwd = PathUtil.ResolveWorkspacePath(root, workdir, allowOutside);
            string scriptName = "easychat-agent-" + RegexSafe(callId) + ".py";
            string scriptPath = Path.Combine(Path.GetTempPath(), scriptName);
            File.WriteAllText(scriptPath, code ?? "", new UTF8Encoding(false));
            int limit = (int)Math.Min(ShellMaxTimeoutMs, Math.Max(1000, timeoutMs > 0 ? timeoutMs : PythonDefaultTimeoutMs));
            var env = new Dictionary<string, string>
            {
                { "PYTHONIOENCODING", "utf-8" },
                { "PYTHONUNBUFFERED", "1" },
                { "EASYCHAT_AGENT", "1" },
            };
            try
            {
                var candidates = new[]
                {
                    new { File = "python", Prefix = "" },
                    new { File = "py", Prefix = "-3 " },
                    new { File = "python3", Prefix = "" },
                };
                foreach (var candidate in candidates)
                {
                    string args = candidate.Prefix + "-u \"" + scriptPath.Replace("\"", "\\\"") + "\"";
                    string error;
                    Process test = StartProcess(candidate.File, args, cwd, env, out error);
                    if (test == null) continue;
                    // We already started the process; run it through the foreground path.
                    // To avoid double-start, kill this probe and launch via RunForeground.
                    try { KillTree(test); } catch { }
                    var result = RunForeground(callId, candidate.File, args, cwd, env, limit);
                    result["interpreter"] = candidate.File;
                    return result;
                }
                throw new BridgeException("PYTHON_UNAVAILABLE: no python interpreter found on PATH", "PYTHON_UNAVAILABLE");
            }
            finally
            {
                try { if (File.Exists(scriptPath)) File.Delete(scriptPath); } catch { }
            }
        }

        private static string RegexSafe(string value)
        {
            var sb = new StringBuilder();
            foreach (char c in value ?? "")
            {
                if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-') sb.Append(c);
                else sb.Append('_');
            }
            return sb.ToString();
        }

        public bool Cancel(string callId)
        {
            ForegroundRecord record;
            lock (gate) { foreground.TryGetValue(callId ?? "", out record); }
            if (record != null && record.Abort != null)
            {
                record.Abort();
                return true;
            }
            ShellJob job;
            lock (gate) { jobs.TryGetValue(callId ?? "", out job); }
            if (job != null)
            {
                var killed = JobKill(job.Id, "cancelled");
                return Json.Bool(killed["ok"]);
            }
            return false;
        }

        public List<object> JobList()
        {
            var result = new List<object>();
            lock (gate)
            {
                foreach (var job in jobs.Values)
                {
                    lock (job.Gate)
                    {
                        result.Add(Json.Dict(
                            "id", job.Id,
                            "kind", job.Kind,
                            "description", job.Description,
                            "command", job.Command,
                            "status", job.Status,
                            "exitCode", job.ExitCode.HasValue ? (object)job.ExitCode.Value : null,
                            "startedAt", job.StartedAt,
                            "endedAt", job.EndedAt,
                            "pid", job.Process != null ? job.Process.Id : 0
                        ));
                    }
                }
            }
            return result;
        }

        public Dictionary<string, object> JobOutput(string jobId, bool wait, double timeoutMs)
        {
            ShellJob job;
            lock (gate) { jobs.TryGetValue(jobId ?? "", out job); }
            if (job == null) throw new BridgeException("Unknown job: " + jobId, "UNKNOWN_JOB");
            lock (job.Gate)
            {
                if (wait && !job.Finished)
                {
                    int limit = (int)Math.Min(30000, Math.Max(100, timeoutMs > 0 ? timeoutMs : 1000));
                    Monitor.Wait(job.Gate, limit);
                }
                string output = job.Pending.ToString();
                job.Pending.Length = 0;
                return Json.Dict(
                    "jobId", job.Id,
                    "status", job.Status,
                    "exitCode", job.ExitCode.HasValue ? (object)job.ExitCode.Value : null,
                    "signal", job.Signal,
                    "output", output,
                    "truncated", job.Truncated,
                    "finished", job.Finished
                );
            }
        }

        public Dictionary<string, object> JobKill(string jobId, string reason)
        {
            ShellJob job;
            lock (gate) { jobs.TryGetValue(jobId ?? "", out job); }
            if (job == null) throw new BridgeException("Unknown job: " + jobId, "UNKNOWN_JOB");
            lock (job.Gate)
            {
                if (job.Finished) return Json.Dict("ok", false, "jobId", job.Id, "status", job.Status);
                job.Signal = "killed";
                if (job.Abort != null) job.Abort();
                else if (job.Process != null) KillTree(job.Process);
                return Json.Dict("ok", true, "jobId", job.Id, "status", "killing");
            }
        }

        public void Dispose()
        {
            List<Process> procs = new List<Process>();
            lock (gate)
            {
                foreach (var record in foreground.Values) if (record.Process != null) procs.Add(record.Process);
                foreach (var job in jobs.Values) if (job.Process != null) procs.Add(job.Process);
                foreground.Clear();
            }
            foreach (Process p in procs) KillTree(p);
        }
    }
}
