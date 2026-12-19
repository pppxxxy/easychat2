// Secret store using Windows DPAPI (equivalent to Electron safeStorage on Windows).
using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace EasyChat2Lite
{
    public class SecretService
    {
        private readonly string dir;
        private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("easychat2-desktop-secret");

        public SecretService(string root)
        {
            dir = Path.GetFullPath(root);
        }

        private string FileOf(string id)
        {
            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(id ?? ""));
                var sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("x2"));
                return Path.Combine(dir, sb.ToString() + ".bin");
            }
        }

        public bool Available()
        {
            return true;
        }

        public string Get(string id)
        {
            string file = FileOf(id);
            if (!File.Exists(file)) return null;
            try
            {
                byte[] data = File.ReadAllBytes(file);
                byte[] plain = ProtectedData.Unprotect(data, Entropy, DataProtectionScope.CurrentUser);
                return Encoding.UTF8.GetString(plain);
            }
            catch
            {
                return null;
            }
        }

        public void Set(string id, string value)
        {
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            string file = FileOf(id);
            byte[] plain = Encoding.UTF8.GetBytes(value ?? "");
            byte[] data = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
            string tmp = file + "." + System.Diagnostics.Process.GetCurrentProcess().Id + ".tmp";
            File.WriteAllBytes(tmp, data);
            if (File.Exists(file)) File.Delete(file);
            File.Move(tmp, file);
        }

        public void Remove(string id)
        {
            string file = FileOf(id);
            try { if (File.Exists(file)) File.Delete(file); }
            catch (FileNotFoundException) { }
        }
    }
}
