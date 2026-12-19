// Streaming HTTP proxy (equivalent to electron/ipc/http.js): renderer never talks to
// remote endpoints directly; main shell streams status/chunk/done/error/abort events.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace EasyChat2Lite
{
    public class HttpProxy
    {
        private const int FirstByteTimeoutMs = 60000;
        private readonly Action<string, object> postEvent;
        private readonly PathResolver resolver;
        private readonly HttpClient client;
        private readonly Dictionary<int, RequestState> active = new Dictionary<int, RequestState>();
        private readonly object gate = new object();
        private int nextRequestId = 1;

        private class RequestState
        {
            public CancellationTokenSource Cts;
            public int Settled;
            public string Url;
        }

        public HttpProxy(Action<string, object> postEvent, PathResolver resolver)
        {
            this.postEvent = postEvent;
            this.resolver = resolver;
            var handler = new HttpClientHandler
            {
                AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
                AllowAutoRedirect = true,
                UseProxy = true,
            };
            client = new HttpClient(handler);
            client.Timeout = Timeout.InfiniteTimeSpan;
        }

        private void Emit(Dictionary<string, object> payload)
        {
            try { postEvent("http:event", payload); }
            catch { }
        }

        private bool Settle(RequestState state, string kind, string error)
        {
            if (Interlocked.Exchange(ref state.Settled, 1) != 0) return false;
            lock (gate) { active.Remove(FindId(state)); }
            var payload = Json.Dict("type", kind, "requestId", FindId(state));
            if (error != null) payload["error"] = error;
            Emit(payload);
            return true;
        }

        private int FindId(RequestState state)
        {
            lock (gate)
            {
                foreach (var pair in active)
                {
                    if (ReferenceEquals(pair.Value, state)) return pair.Key;
                }
            }
            return 0;
        }

        private void SettleWithId(int requestId, RequestState state, string kind, string error)
        {
            if (Interlocked.Exchange(ref state.Settled, 1) != 0) return;
            lock (gate) { active.Remove(requestId); }
            var payload = Json.Dict("type", kind, "requestId", requestId);
            if (error != null) payload["error"] = error;
            Emit(payload);
        }

        private static byte[] BuildMultipart(Dictionary<string, object> part, PathResolver resolver, out string contentType)
        {
            string marker = "----easychat2" + Guid.NewGuid().ToString("N").Substring(0, 16);
            contentType = "multipart/form-data; boundary=" + marker;
            using (var ms = new MemoryStream())
            {
                Action<string> push = text =>
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(text);
                    ms.Write(bytes, 0, bytes.Length);
                };
                var file = part.ContainsKey("file") ? part["file"] as Dictionary<string, object> : null;
                if (file != null && file.Count > 0)
                {
                    string path = Json.Str(file.ContainsKey("path") ? file["path"] : null);
                    if (!string.IsNullOrEmpty(path))
                    {
                        if (resolver == null) throw new BridgeException("multipart file upload requires a path resolver", "MULTIPART_NO_RESOLVER");
                        path = resolver.Resolve(path);
                        string fieldName = Json.Str(file.ContainsKey("fieldName") ? file["fieldName"] : null, "file").Replace("\r", "_").Replace("\n", "_").Replace("\"", "_");
                        string name = Json.Str(file.ContainsKey("name") ? file["name"] : null, "upload.bin").Replace("\r", "_").Replace("\n", "_").Replace("\"", "_");
                        string mime = Json.Str(file.ContainsKey("mime") ? file["mime"] : null, "application/octet-stream");
                        push("--" + marker + "\r\n");
                        push("Content-Disposition: form-data; name=\"" + fieldName + "\"; filename=\"" + name + "\"\r\n");
                        push("Content-Type: " + mime + "\r\n\r\n");
                        byte[] fileBytes = File.ReadAllBytes(path);
                        ms.Write(fileBytes, 0, fileBytes.Length);
                        push("\r\n");
                    }
                }
                object[] fields = part.ContainsKey("fields") ? Json.Arr(part["fields"]) : new object[0];
                foreach (object fieldObj in fields)
                {
                    var field = Json.Obj(fieldObj);
                    string name = Json.Str(field.ContainsKey("name") ? field["name"] : null).Replace("\r", "_").Replace("\n", "_").Replace("\"", "_");
                    if (string.IsNullOrEmpty(name)) continue;
                    string value = Json.Str(field.ContainsKey("value") ? field["value"] : null);
                    push("--" + marker + "\r\n");
                    push("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n");
                    push(value);
                    push("\r\n");
                }
                push("--" + marker + "--\r\n");
                return ms.ToArray();
            }
        }

        public Dictionary<string, object> Start(object payloadObj)
        {
            var payload = Json.Obj(payloadObj);
            string method = Json.Str(payload.ContainsKey("method") ? payload["method"] : null, "GET").ToUpperInvariant();
            string url = Json.Str(payload.ContainsKey("url") ? payload["url"] : null);
            string responseType = Json.Str(payload.ContainsKey("responseType") ? payload["responseType"] : null, "text");
            bool binary = responseType == "arraybuffer" || responseType == "blob";
            int requestId;
            var state = new RequestState { Cts = new CancellationTokenSource() };
            lock (gate)
            {
                requestId = nextRequestId++;
                active[requestId] = state;
            }

            Task.Run(async () =>
            {
                Timer firstByteTimer = null;
                try
                {
                    var uri = new Uri(url);
                    var request = new HttpRequestMessage(new HttpMethod(method), uri);
                    var headers = payload.ContainsKey("headers") ? Json.Obj(payload["headers"]) : new Dictionary<string, object>();
                    string contentTypeHeader = null;
                    foreach (var header in headers)
                    {
                        string value = Json.Str(header.Value);
                        if (string.Equals(header.Key, "Content-Type", StringComparison.OrdinalIgnoreCase))
                        {
                            contentTypeHeader = value;
                            continue;
                        }
                        request.Headers.TryAddWithoutValidation(header.Key, value);
                    }

                    object bodyObj = payload.ContainsKey("body") ? payload["body"] : null;
                    if (bodyObj is Dictionary<string, object> && ((Dictionary<string, object>)bodyObj).ContainsKey("multipart"))
                    {
                        string contentType;
                        byte[] bytes = BuildMultipart(Json.Obj(((Dictionary<string, object>)bodyObj)["multipart"]), resolver, out contentType);
                        var content = new ByteArrayContent(bytes);
                        content.Headers.TryAddWithoutValidation("Content-Type", contentType);
                        request.Content = content;
                    }
                    else if (bodyObj != null)
                    {
                        var content = new ByteArrayContent(Encoding.UTF8.GetBytes(Json.Str(bodyObj)));
                        if (!string.IsNullOrEmpty(contentTypeHeader))
                        {
                            content.Headers.TryAddWithoutValidation("Content-Type", contentTypeHeader);
                        }
                        request.Content = content;
                    }

                    firstByteTimer = new Timer(_ =>
                    {
                        try { state.Cts.Cancel(); } catch { }
                    }, null, FirstByteTimeoutMs, Timeout.Infinite);

                    using (var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, state.Cts.Token).ConfigureAwait(false))
                    {
                        if (firstByteTimer != null) { firstByteTimer.Dispose(); firstByteTimer = null; }
                        if (Interlocked.CompareExchange(ref state.Settled, 0, 0) != 0) return;
                        Emit(Json.Dict("type", "status", "requestId", requestId, "status", (int)response.StatusCode));
                        using (var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        {
                            var buffer = new byte[8192];
                            int seq = 0;
                            if (binary)
                            {
                                while (true)
                                {
                                    int read = await stream.ReadAsync(buffer, 0, buffer.Length, state.Cts.Token).ConfigureAwait(false);
                                    if (read <= 0) break;
                                    if (Interlocked.CompareExchange(ref state.Settled, 0, 0) != 0) return;
                                    var chunk = new byte[read];
                                    Array.Copy(buffer, chunk, read);
                                    seq += 1;
                                    Emit(Json.Dict("type", "chunk", "requestId", requestId, "seq", seq, "base64", Convert.ToBase64String(chunk)));
                                }
                            }
                            else
                            {
                                var decoder = Encoding.UTF8.GetDecoder();
                                var chars = new char[Encoding.UTF8.GetMaxCharCount(buffer.Length)];
                                while (true)
                                {
                                    int read = await stream.ReadAsync(buffer, 0, buffer.Length, state.Cts.Token).ConfigureAwait(false);
                                    if (read <= 0) break;
                                    if (Interlocked.CompareExchange(ref state.Settled, 0, 0) != 0) return;
                                    int count = decoder.GetChars(buffer, 0, read, chars, 0, false);
                                    if (count > 0)
                                    {
                                        seq += 1;
                                        Emit(Json.Dict("type", "chunk", "requestId", requestId, "seq", seq, "text", new string(chars, 0, count)));
                                    }
                                }
                                int tail = decoder.GetChars(new byte[0], 0, 0, chars, 0, true);
                                if (tail > 0)
                                {
                                    seq += 1;
                                    Emit(Json.Dict("type", "chunk", "requestId", requestId, "seq", seq, "text", new string(chars, 0, tail)));
                                }
                            }
                        }
                        SettleWithId(requestId, state, "done", null);
                    }
                }
                catch (OperationCanceledException)
                {
                    if (state.Cts.IsCancellationRequested && Interlocked.CompareExchange(ref state.Settled, 0, 0) == 0)
                    {
                        // If aborted explicitly, Abort() already emitted abort. Otherwise it is a timeout.
                        SettleWithId(requestId, state, "error", "request timed out");
                    }
                }
                catch (Exception ex)
                {
                    SettleWithId(requestId, state, "error", ex.Message);
                }
                finally
                {
                    if (firstByteTimer != null) firstByteTimer.Dispose();
                }
            });
            return Json.Dict("requestId", requestId);
        }

        public void Abort(int requestId)
        {
            RequestState state = null;
            lock (gate)
            {
                if (active.TryGetValue(requestId, out state)) active.Remove(requestId);
            }
            if (state == null) return;
            if (Interlocked.Exchange(ref state.Settled, 1) != 0) return;
            try { state.Cts.Cancel(); } catch { }
            Emit(Json.Dict("type", "abort", "requestId", requestId));
        }

        public void CloseAll()
        {
            List<int> ids;
            lock (gate) { ids = new List<int>(active.Keys); }
            foreach (int id in ids) Abort(id);
        }
    }
}
