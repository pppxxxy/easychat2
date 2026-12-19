// Key-value store: one file per key, atomic temp+rename, same on-disk layout as the
// Electron shell (<userData>/kv/<sha256(key)>.json containing {key, value}).
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace EasyChat2Lite
{
    public class KvService
    {
        private readonly string dir;
        private readonly object gate = new object();

        public KvService(string root)
        {
            dir = Path.GetFullPath(root);
            CleanupTmp();
        }

        private static string HashKey(string key)
        {
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(key ?? ""));
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        private string FileOf(string key)
        {
            return Path.Combine(dir, HashKey(key) + ".json");
        }

        private void EnsureDir()
        {
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
        }

        public void CleanupTmp()
        {
            if (!Directory.Exists(dir)) return;
            foreach (string file in Directory.GetFiles(dir, "*.tmp"))
            {
                try { File.Delete(file); } catch { }
            }
        }

        private Dictionary<string, object> ReadEntry(string key)
        {
            string file = FileOf(key);
            if (!File.Exists(file)) return null;
            string text = File.ReadAllText(file, Encoding.UTF8);
            var parsed = Json.Parse(text) as Dictionary<string, object>;
            if (parsed == null) throw new BridgeException("kv entry shape invalid: " + key, "KV_CORRUPT");
            object value;
            if (!parsed.TryGetValue("value", out value) || !(value is string))
            {
                throw new BridgeException("kv entry shape invalid: " + key, "KV_CORRUPT");
            }
            return parsed;
        }

        private void WriteAtomic(string key, string value)
        {
            lock (gate)
            {
                EnsureDir();
                string file = FileOf(key);
                string tmp = file + "." + System.Diagnostics.Process.GetCurrentProcess().Id + ".tmp";
                string payload = Json.Stringify(Json.Dict("key", key, "value", value));
                try
                {
                    using (var stream = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        byte[] bytes = Encoding.UTF8.GetBytes(payload);
                        stream.Write(bytes, 0, bytes.Length);
                        stream.Flush(true);
                    }
                    if (File.Exists(file)) File.Delete(file);
                    File.Move(tmp, file);
                }
                catch
                {
                    try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                    throw;
                }
            }
        }

        public string Get(string key)
        {
            lock (gate)
            {
                try
                {
                    var entry = ReadEntry(key);
                    return entry == null ? null : (string)entry["value"];
                }
                catch (FileNotFoundException) { return null; }
                catch (DirectoryNotFoundException) { return null; }
            }
        }

        public void Set(string key, string value)
        {
            WriteAtomic(key, value ?? "");
        }

        public void Remove(string key)
        {
            lock (gate)
            {
                string file = FileOf(key);
                try { if (File.Exists(file)) File.Delete(file); }
                catch (FileNotFoundException) { }
            }
        }

        public List<object> Keys()
        {
            lock (gate)
            {
                var keys = new List<object>();
                if (!Directory.Exists(dir)) return keys;
                foreach (string file in Directory.GetFiles(dir, "*.json"))
                {
                    try
                    {
                        var parsed = Json.Parse(File.ReadAllText(file, Encoding.UTF8)) as Dictionary<string, object>;
                        object key;
                        if (parsed != null && parsed.TryGetValue("key", out key) && key is string)
                        {
                            keys.Add(key);
                        }
                    }
                    catch { }
                }
                return keys;
            }
        }

        public List<object> MultiGet(object[] input)
        {
            var result = new List<object>();
            foreach (object item in input)
            {
                string key = Json.Str(item);
                string value = null;
                try { value = Get(key); } catch { value = null; }
                result.Add(new object[] { key, value });
            }
            return result;
        }

        public void MultiSet(object[] entries)
        {
            foreach (object entry in entries)
            {
                var pair = entry as object[];
                if (pair == null || pair.Length < 2) continue;
                Set(Json.Str(pair[0]), Json.Str(pair[1]));
            }
        }

        public void MultiRemove(object[] keys)
        {
            foreach (object key in keys) Remove(Json.Str(key));
        }
    }
}
