// File system service mirroring electron/ipc/fs.js (async + sync FileHandle APIs).
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;

namespace EasyChat2Lite
{
    public class FileHandleRecord
    {
        public FileStream Stream;
        public long Offset;
        public string FilePath;
    }

    public class FsService
    {
        private const int MaxHandles = 64;
        private readonly PathResolver resolver;
        private readonly Dictionary<int, FileHandleRecord> handles = new Dictionary<int, FileHandleRecord>();
        private readonly object gate = new object();
        private int nextHandleId = 1;
        private readonly HttpClient http = new HttpClient();

        public FsService(PathResolver resolver)
        {
            this.resolver = resolver;
        }

        public PathResolver Resolver { get { return resolver; } }

        public string Resolve(string uri)
        {
            return resolver.Resolve(uri);
        }

        public Dictionary<string, object> Stat(string uri)
        {
            string filePath = resolver.Resolve(uri);
            if (!File.Exists(filePath) && !Directory.Exists(filePath)) return Json.Dict("exists", false);
            var info = new FileInfo(filePath);
            bool isDir = Directory.Exists(filePath);
            var result = Json.Dict(
                "exists", true,
                "uri", PathUtil.ToFileUrl(filePath),
                "isDirectory", isDir,
                "modificationTime", isDir ? (object)(new DirectoryInfo(filePath).LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalSeconds : (info.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalSeconds
            );
            if (!isDir) result["size"] = info.Length;
            return result;
        }

        public string Read(string uri, string encoding)
        {
            string filePath = resolver.Resolve(uri);
            byte[] bytes = File.ReadAllBytes(filePath);
            if (string.Equals(encoding, "base64", StringComparison.OrdinalIgnoreCase)) return Convert.ToBase64String(bytes);
            return Encoding.UTF8.GetString(bytes);
        }

        public void Write(string uri, string data, string encoding)
        {
            string filePath = resolver.Resolve(uri);
            string parent = Path.GetDirectoryName(filePath);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            if (string.Equals(encoding, "base64", StringComparison.OrdinalIgnoreCase))
            {
                File.WriteAllBytes(filePath, Convert.FromBase64String(data ?? ""));
            }
            else
            {
                File.WriteAllText(filePath, data ?? "", new UTF8Encoding(false));
            }
        }

        public void Mkdir(string uri, bool intermediates)
        {
            string filePath = resolver.Resolve(uri);
            if (intermediates) Directory.CreateDirectory(filePath);
            else Directory.CreateDirectory(filePath);
        }

        public List<object> ReadDir(string uri)
        {
            string filePath = resolver.Resolve(uri);
            var result = new List<object>();
            if (!Directory.Exists(filePath)) return result;
            foreach (string entry in Directory.GetFileSystemEntries(filePath))
            {
                result.Add(Path.GetFileName(entry));
            }
            return result;
        }

        public void Copy(string from, string to)
        {
            string source = resolver.Resolve(from);
            string target = resolver.Resolve(to);
            string parent = Path.GetDirectoryName(target);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            File.Copy(source, target, true);
        }

        public void Move(string from, string to)
        {
            string source = resolver.Resolve(from);
            string target = resolver.Resolve(to);
            string parent = Path.GetDirectoryName(target);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            if (File.Exists(target)) File.Delete(target);
            try { File.Move(source, target); }
            catch (IOException)
            {
                File.Copy(source, target, true);
                File.Delete(source);
            }
        }

        public void Delete(string uri, bool idempotent)
        {
            string target = resolver.Resolve(uri);
            try
            {
                if (Directory.Exists(target)) Directory.Delete(target, true);
                else if (File.Exists(target)) File.Delete(target);
            }
            catch
            {
                if (!idempotent) throw;
            }
        }

        public async Task<object> Download(string url, string to, object options)
        {
            var parsed = new Uri(url);
            if (parsed.Scheme != "http" && parsed.Scheme != "https")
            {
                throw new BridgeException("download rejected: unsupported protocol " + parsed.Scheme, "DOWNLOAD_PROTOCOL");
            }
            string target = resolver.Resolve(to);
            string parent = Path.GetDirectoryName(target);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            var request = new HttpRequestMessage(HttpMethod.Get, parsed);
            var opts = Json.Obj(options);
            var rawHeaders = opts.ContainsKey("headers") ? Json.Obj(opts["headers"]) : null;
            if (rawHeaders != null)
            {
                foreach (var pair in rawHeaders)
                {
                    string value = Json.Str(pair.Value);
                    if (!string.IsNullOrEmpty(value)) request.Headers.TryAddWithoutValidation(pair.Key, value);
                }
            }
            using (var response = await http.SendAsync(request).ConfigureAwait(false))
            {
                if (!response.IsSuccessStatusCode)
                {
                    throw new BridgeException("download failed: HTTP " + (int)response.StatusCode, "DOWNLOAD_FAILED");
                }
                byte[] bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                File.WriteAllBytes(target, bytes);
                var headers = new Dictionary<string, object>();
                foreach (var header in response.Headers)
                {
                    headers[header.Key.ToLowerInvariant()] = string.Join(", ", header.Value);
                }
                foreach (var header in response.Content.Headers)
                {
                    headers[header.Key.ToLowerInvariant()] = string.Join(", ", header.Value);
                }
                return Json.Dict("uri", PathUtil.ToFileUrl(target), "status", (int)response.StatusCode, "headers", headers);
            }
        }

        // ---- sync File/FileHandle surface ----

        public Dictionary<string, object> SyncStat(string uri)
        {
            string filePath = resolver.Resolve(uri);
            if (!File.Exists(filePath) && !Directory.Exists(filePath))
            {
                return Json.Dict("exists", false, "size", null);
            }
            bool isDir = Directory.Exists(filePath);
            return Json.Dict("exists", true, "size", isDir ? (object)null : (object)new FileInfo(filePath).Length, "isDirectory", isDir);
        }

        public Dictionary<string, object> OpenHandle(string uri)
        {
            lock (gate)
            {
                if (handles.Count >= MaxHandles) throw new BridgeException("too many open file handles", "TOO_MANY_HANDLES");
                string filePath = resolver.Resolve(uri);
                var stream = new FileStream(filePath, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite);
                int id = nextHandleId++;
                handles[id] = new FileHandleRecord { Stream = stream, Offset = 0, FilePath = filePath };
                return Json.Dict("handleId", id, "size", stream.Length);
            }
        }

        public byte[] ReadBytes(int handleId, double length)
        {
            lock (gate)
            {
                FileHandleRecord record;
                if (!handles.TryGetValue(handleId, out record)) throw new BridgeException("unknown handle: " + handleId, "UNKNOWN_HANDLE");
                int want = Math.Max(1, (int)Math.Floor(length > 0 ? length : 0));
                var buffer = new byte[want];
                record.Stream.Position = record.Offset;
                int read = record.Stream.Read(buffer, 0, want);
                record.Offset += read;
                if (read == want) return buffer;
                var exact = new byte[read];
                Array.Copy(buffer, exact, read);
                return exact;
            }
        }

        public int WriteBytes(int handleId, byte[] bytes)
        {
            lock (gate)
            {
                FileHandleRecord record;
                if (!handles.TryGetValue(handleId, out record)) throw new BridgeException("unknown handle: " + handleId, "UNKNOWN_HANDLE");
                record.Stream.Position = record.Offset;
                record.Stream.Write(bytes, 0, bytes.Length);
                record.Offset += bytes.Length;
                record.Stream.Flush();
                return bytes.Length;
            }
        }

        public void CloseHandle(int handleId)
        {
            lock (gate)
            {
                FileHandleRecord record;
                if (!handles.TryGetValue(handleId, out record)) return;
                handles.Remove(handleId);
                try { record.Stream.Dispose(); } catch { }
            }
        }

        public void SyncCreate(string uri, object options)
        {
            var opts = Json.Obj(options);
            bool intermediates = Json.Bool(opts.ContainsKey("intermediates") ? opts["intermediates"] : null);
            bool overwrite = Json.Bool(opts.ContainsKey("overwrite") ? opts["overwrite"] : null);
            string filePath = resolver.Resolve(uri);
            if (intermediates)
            {
                string parent = Path.GetDirectoryName(filePath);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            }
            if (!overwrite && File.Exists(filePath)) throw new BridgeException("file already exists", "FILE_EXISTS");
            using (new FileStream(filePath, FileMode.Create, FileAccess.Write, FileShare.ReadWrite)) { }
        }

        public void SyncWriteAll(string uri, byte[] bytes)
        {
            string filePath = resolver.Resolve(uri);
            string parent = Path.GetDirectoryName(filePath);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            File.WriteAllBytes(filePath, bytes);
        }

        public byte[] SyncReadAll(string uri)
        {
            return File.ReadAllBytes(resolver.Resolve(uri));
        }

        public void SyncDelete(string uri)
        {
            string filePath = resolver.Resolve(uri);
            if (!File.Exists(filePath)) throw new BridgeException("file does not exist", "ENOENT");
            File.Delete(filePath);
        }

        public void CloseAll()
        {
            lock (gate)
            {
                foreach (int id in new List<int>(handles.Keys)) CloseHandle(id);
            }
        }
    }
}
