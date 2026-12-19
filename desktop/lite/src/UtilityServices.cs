// DOCX zip extraction, screen capture storage and system notifications.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Windows.Forms;

namespace EasyChat2Lite
{
    public static class DocxService
    {
        public const long MaxDocxBytes = 32L * 1024 * 1024;
        public const long MaxXmlBytes = 128L * 1024 * 1024;
        public const string DocumentEntry = "word/document.xml";

        public static byte[] ExtractZipEntry(byte[] buffer, string entryName)
        {
            if (buffer == null || buffer.Length < 30) return null;
            if (string.IsNullOrEmpty(entryName)) return null;
            int offset = 0;
            while (offset + 30 <= buffer.Length)
            {
                if (BitConverter.ToUInt32(buffer, offset) != 0x04034b50)
                {
                    int next = FindSignature(buffer, offset + 1);
                    if (next < 0) return null;
                    offset = next;
                    continue;
                }
                int method = BitConverter.ToUInt16(buffer, offset + 8);
                long compressedSize = BitConverter.ToUInt32(buffer, offset + 18);
                int nameLength = BitConverter.ToUInt16(buffer, offset + 26);
                int extraLength = BitConverter.ToUInt16(buffer, offset + 28);
                int nameStart = offset + 30;
                int nameEnd = nameStart + nameLength;
                if (nameEnd > buffer.Length) return null;
                string name = Encoding.UTF8.GetString(buffer, nameStart, nameLength);
                long dataStart = (long)nameEnd + extraLength;
                long dataEnd = dataStart + compressedSize;
                if (name == entryName)
                {
                    if (dataEnd > buffer.Length) return null;
                    if (method == 0)
                    {
                        var raw = new byte[compressedSize];
                        Array.Copy(buffer, dataStart, raw, 0, compressedSize);
                        return raw;
                    }
                    if (method == 8)
                    {
                        using (var input = new MemoryStream(buffer, (int)dataStart, (int)compressedSize))
                        using (var deflate = new DeflateStream(input, CompressionMode.Decompress))
                        using (var output = new MemoryStream())
                        {
                            deflate.CopyTo(output);
                            return output.ToArray();
                        }
                    }
                    return null;
                }
                if (compressedSize == 0) return null;
                offset = (int)dataEnd;
            }
            return null;
        }

        private static int FindSignature(byte[] buffer, int start)
        {
            for (int i = start; i + 4 <= buffer.Length; i++)
            {
                if (buffer[i] == 0x50 && buffer[i + 1] == 0x4b && buffer[i + 2] == 0x03 && buffer[i + 3] == 0x04) return i;
            }
            return -1;
        }

        public static Dictionary<string, object> HandleDocxXml(object payload)
        {
            var source = Json.Obj(payload);
            string base64 = Json.Str(source.ContainsKey("base64") ? source["base64"] : null);
            if (string.IsNullOrEmpty(base64)) return Json.Dict("ok", false, "reason", "empty");
            byte[] buffer;
            try { buffer = Convert.FromBase64String(base64); }
            catch { return Json.Dict("ok", false, "reason", "bad-base64"); }
            if (buffer.Length == 0) return Json.Dict("ok", false, "reason", "empty");
            if (buffer.Length > MaxDocxBytes) return Json.Dict("ok", false, "reason", "too-large");
            try
            {
                byte[] xml = ExtractZipEntry(buffer, DocumentEntry);
                if (xml == null) return Json.Dict("ok", false, "reason", "no-document");
                if (xml.Length > MaxXmlBytes) return Json.Dict("ok", false, "reason", "xml-too-large");
                return Json.Dict("ok", true, "xml", Encoding.UTF8.GetString(xml));
            }
            catch (Exception ex)
            {
                return Json.Dict("ok", false, "reason", ex.Message);
            }
        }
    }

    public class CaptureService
    {
        private const int SweepKeep = 20;
        private readonly string dir;

        public CaptureService(string documentsRoot)
        {
            dir = Path.Combine(documentsRoot, "screen-watch");
        }

        public string SaveFrame(byte[] png, long now = 0)
        {
            if (now == 0) now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            Directory.CreateDirectory(dir);
            string name = "cap-" + ToBase36(now) + "-" + Guid.NewGuid().ToString("N").Substring(0, 6) + ".png";
            string dest = Path.Combine(dir, name);
            string tmp = dest + ".part";
            try
            {
                File.WriteAllBytes(tmp, png);
                if (File.Exists(dest)) File.Delete(dest);
                File.Move(tmp, dest);
            }
            catch
            {
                try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
                throw;
            }
            Sweep();
            return dest;
        }

        public void Sweep()
        {
            if (!Directory.Exists(dir)) return;
            try
            {
                var captures = new List<FileInfo>();
                foreach (string file in Directory.GetFiles(dir, "cap-*.png"))
                {
                    string name = Path.GetFileName(file);
                    if (!IsCaptureName(name)) continue;
                    captures.Add(new FileInfo(file));
                }
                captures.Sort((a, b) =>
                {
                    int diff = b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc);
                    if (diff != 0) return diff;
                    return string.CompareOrdinal(b.Name, a.Name);
                });
                for (int i = SweepKeep; i < captures.Count; i++)
                {
                    try { captures[i].Delete(); } catch { }
                }
            }
            catch { }
        }

        private static bool IsCaptureName(string name)
        {
            if (!name.StartsWith("cap-") || !name.EndsWith(".png")) return false;
            string middle = name.Substring(4, name.Length - 8);
            int dash = middle.IndexOf('-');
            if (dash <= 0 || dash >= middle.Length - 1) return false;
            return IsAlphaNumLower(middle.Substring(0, dash)) && IsAlphaNumLower(middle.Substring(dash + 1));
        }

        private static bool IsAlphaNumLower(string value)
        {
            foreach (char c in value)
            {
                if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'))) return false;
            }
            return true;
        }

        private static string ToBase36(long value)
        {
            const string digits = "0123456789abcdefghijklmnopqrstuvwxyz";
            if (value <= 0) return "0";
            var sb = new StringBuilder();
            while (value > 0)
            {
                sb.Insert(0, digits[(int)(value % 36)]);
                value /= 36;
            }
            return sb.ToString();
        }

        public byte[] CapturePrimaryScreen()
        {
            try
            {
                Rectangle bounds = Screen.PrimaryScreen.Bounds;
                using (var full = new Bitmap(bounds.Width, bounds.Height))
                using (var graphics = Graphics.FromImage(full))
                {
                    graphics.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
                    using (var scaled = new Bitmap(1600, 900))
                    using (var g2 = Graphics.FromImage(scaled))
                    using (var output = new MemoryStream())
                    {
                        g2.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                        g2.DrawImage(full, 0, 0, 1600, 900);
                        scaled.Save(output, ImageFormat.Png);
                        return output.ToArray();
                    }
                }
            }
            catch
            {
                return null;
            }
        }
    }

    public class NotifyService : IDisposable
    {
        private readonly Form owner;
        private readonly Action<object> onClick;
        private NotifyIcon icon;
        private Dictionary<string, object> lastTarget;

        public NotifyService(Form owner, Action<object> onClick)
        {
            this.owner = owner;
            this.onClick = onClick;
        }

        public Dictionary<string, object> Show(object payloadObj)
        {
            var source = Json.Obj(payloadObj);
            string title = Json.Str(source.ContainsKey("title") ? source["title"] : null).Trim();
            string body = Json.Str(source.ContainsKey("body") ? source["body"] : null).Trim();
            if (title.Length > 120) title = title.Substring(0, 120);
            if (body.Length > 400) body = body.Substring(0, 400);
            if (string.IsNullOrEmpty(title) && string.IsNullOrEmpty(body)) return Json.Dict("ok", false, "reason", "empty");
            try
            {
                var targetObj = source.ContainsKey("target") ? source["target"] as Dictionary<string, object> : null;
                lastTarget = targetObj == null ? null : Json.Dict(
                    "characterId", Json.Str(targetObj.ContainsKey("characterId") ? targetObj["characterId"] : null),
                    "sessionId", Json.Str(targetObj.ContainsKey("sessionId") ? targetObj["sessionId"] : null),
                    "messageId", Json.Str(targetObj.ContainsKey("messageId") ? targetObj["messageId"] : null)
                );
                if (icon == null)
                {
                    icon = new NotifyIcon { Icon = SystemIcons.Application, Text = "EasyChat2", Visible = true };
                    icon.BalloonTipClicked += (s, e) =>
                    {
                        try
                        {
                            if (owner != null)
                            {
                                if (owner.WindowState == FormWindowState.Minimized) owner.WindowState = FormWindowState.Normal;
                                owner.Activate();
                            }
                            if (lastTarget != null && onClick != null) onClick(lastTarget);
                        }
                        catch { }
                    };
                }
                icon.BalloonTipTitle = string.IsNullOrEmpty(title) ? "EasyChat2" : title;
                icon.BalloonTipText = body;
                icon.ShowBalloonTip(5000);
                return Json.Dict("ok", true);
            }
            catch (Exception ex)
            {
                return Json.Dict("ok", false, "reason", ex.Message);
            }
        }

        public void Dispose()
        {
            if (icon != null)
            {
                try { icon.Visible = false; icon.Dispose(); } catch { }
                icon = null;
            }
        }
    }
}
