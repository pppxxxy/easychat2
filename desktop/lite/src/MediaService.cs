// Media import, backup file pick/save-as and character card import.
using System;
using System.Collections.Generic;
using System.IO;
using System.Windows.Forms;

namespace EasyChat2Lite
{
    public class MediaSpec
    {
        public string Dir;
        public string Prefix;
        public bool CacheRoot;
        public long MaxBytes;
        public string[] Extensions;
        public bool Multi;
        public bool ReadText;
        public string FilterName;
    }

    public class MediaService
    {
        private readonly Form owner;
        private readonly DialogService dialogs;
        private readonly string documentsRoot;
        private readonly string cacheRoot;
        private readonly PathResolver resolver;

        private static readonly string[] ImageExt = { "png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif", "avif" };
        private static readonly string[] VideoExt = { "mp4", "mov", "m4v", "webm", "3gp", "mkv" };
        private static readonly string[] TextExt = { "txt", "md", "markdown", "json", "csv", "tsv", "log", "xml", "yaml", "yml", "html", "htm", "css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "java", "c", "cpp", "h", "hpp", "sh", "ini", "toml", "sql", "env", "text" };
        private static readonly string[] AudioExt = { "mp3", "m4a", "aac", "wav", "ogg", "flac", "opus", "wma", "amr" };
        private static readonly string[] BookExt = { "txt", "md", "markdown", "docx", "html", "htm" };

        private readonly Dictionary<string, MediaSpec> kinds = new Dictionary<string, MediaSpec>();

        public MediaService(Form owner, DialogService dialogs, string documentsRoot, string cacheRoot, PathResolver resolver)
        {
            this.owner = owner;
            this.dialogs = dialogs;
            this.documentsRoot = documentsRoot;
            this.cacheRoot = cacheRoot;
            this.resolver = resolver;
            kinds["image"] = new MediaSpec { Dir = "chat-images", Prefix = "image", MaxBytes = 12L * 1024 * 1024, Extensions = ImageExt, Multi = true, FilterName = "Images" };
            kinds["video"] = new MediaSpec { Dir = "chat-videos", Prefix = "video", MaxBytes = 20L * 1024 * 1024, Extensions = VideoExt, Multi = true, FilterName = "Videos" };
            kinds["text"] = new MediaSpec { Dir = "", Prefix = "text", MaxBytes = 200L * 1024, Extensions = TextExt, Multi = true, ReadText = true, FilterName = "Text" };
            kinds["audio"] = new MediaSpec { Dir = "music-import", Prefix = "audio", CacheRoot = true, MaxBytes = 100L * 1024 * 1024, Extensions = AudioExt, Multi = true, FilterName = "Audio" };
            kinds["book"] = new MediaSpec { Dir = "book-import", Prefix = "book", CacheRoot = true, MaxBytes = 32L * 1024 * 1024, Extensions = BookExt, Multi = true, FilterName = "Books" };
            kinds["sticker-source"] = new MediaSpec { Dir = "sticker-import", Prefix = "sticker-src", CacheRoot = true, MaxBytes = 12L * 1024 * 1024, Extensions = ImageExt, Multi = false, FilterName = "Images" };
        }

        private static string ExtensionOf(string name)
        {
            string value = name ?? "";
            int index = value.LastIndexOf('.');
            if (index < 0 || index == value.Length - 1) return "";
            return value.Substring(index + 1).ToLowerInvariant();
        }

        private static bool Includes(string[] list, string value)
        {
            foreach (string item in list) if (string.Equals(item, value, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static string RandomSuffix()
        {
            return Guid.NewGuid().ToString("N").Substring(0, 6);
        }

        private string[] ShowPickDialog(string slot, string filterName, string[] extensions, bool multi)
        {
            using (var dialog = new OpenFileDialog())
            {
                var patterns = new List<string>();
                foreach (string ext in extensions) patterns.Add("*." + ext);
                string pattern = string.Join(";", patterns.ToArray());
                dialog.Filter = filterName + " (" + pattern + ")|" + pattern;
                dialog.Multiselect = multi;
                string last = dialogs.GetLastDir(slot);
                if (!string.IsNullOrEmpty(last) && Directory.Exists(last)) dialog.InitialDirectory = last;
                var result = dialog.ShowDialog(owner);
                if (result != DialogResult.OK) return null;
                if (dialog.FileNames.Length > 0) dialogs.RememberDir(slot, dialog.FileNames[0]);
                return dialog.FileNames;
            }
        }

        public Dictionary<string, object> Pick(string kindName)
        {
            MediaSpec spec;
            if (!kinds.TryGetValue(kindName ?? "", out spec))
            {
                throw new BridgeException("unknown media kind: " + kindName, "UNKNOWN_MEDIA_KIND");
            }
            string[] paths = ShowPickDialog("media:" + kindName, spec.FilterName, spec.Extensions, spec.Multi);
            if (paths == null) return Json.Dict("canceled", true, "items", new List<object>(), "errors", new List<object>());
            var items = new List<object>();
            var errors = new List<object>();
            foreach (string sourcePath in paths)
            {
                string name = Path.GetFileName(sourcePath);
                try
                {
                    var info = new FileInfo(sourcePath);
                    if (!info.Exists)
                    {
                        errors.Add(Json.Dict("name", name, "code", "NOT_FILE"));
                        continue;
                    }
                    if (info.Length > spec.MaxBytes)
                    {
                        errors.Add(Json.Dict("name", name, "code", "TOO_LARGE", "size", info.Length, "maxBytes", spec.MaxBytes));
                        continue;
                    }
                    if (!Includes(spec.Extensions, ExtensionOf(sourcePath)))
                    {
                        errors.Add(Json.Dict("name", name, "code", "UNSUPPORTED"));
                        continue;
                    }
                    if (spec.ReadText)
                    {
                        byte[] bytes = File.ReadAllBytes(sourcePath);
                        items.Add(Json.Dict("name", name, "size", bytes.Length, "base64", Convert.ToBase64String(bytes)));
                        continue;
                    }
                    string baseDir = spec.CacheRoot ? cacheRoot : documentsRoot;
                    string directory = Path.Combine(baseDir, spec.Dir);
                    Directory.CreateDirectory(directory);
                    string ext = ExtensionOf(sourcePath);
                    if (string.IsNullOrEmpty(ext)) ext = kindName == "video" ? "mp4" : "jpg";
                    string destName = spec.Prefix + "-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "-" + RandomSuffix() + "." + ext;
                    string destination = Path.Combine(directory, destName);
                    File.Copy(sourcePath, destination, true);
                    items.Add(Json.Dict("name", name, "size", info.Length, "uri", PathUtil.ToFileUrl(destination)));
                }
                catch
                {
                    errors.Add(Json.Dict("name", name, "code", "READ_FAILED"));
                }
            }
            return Json.Dict("canceled", false, "items", items, "errors", errors);
        }

        public Dictionary<string, object> PickBackup()
        {
            string[] paths = ShowPickDialog("backup:pick", "Backup", new[] { "json" }, false);
            if (paths == null || paths.Length == 0) return Json.Dict("canceled", true);
            string source = paths[0];
            string name = Path.GetFileName(source);
            if (!string.Equals(ExtensionOf(name), "json", StringComparison.OrdinalIgnoreCase))
            {
                return Json.Dict("canceled", false, "error", "UNSUPPORTED");
            }
            long size = 0;
            try
            {
                var info = new FileInfo(source);
                if (!info.Exists) return Json.Dict("canceled", false, "error", "NOT_FILE");
                size = info.Length;
            }
            catch { return Json.Dict("canceled", false, "error", "READ_FAILED"); }
            string directory = Path.Combine(cacheRoot, "backup-import");
            Directory.CreateDirectory(directory);
            string destination = Path.Combine(directory, "backup-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "-" + RandomSuffix() + ".json");
            try { File.Copy(source, destination, true); }
            catch { return Json.Dict("canceled", false, "error", "READ_FAILED"); }
            return Json.Dict("canceled", false, "uri", PathUtil.ToFileUrl(destination), "name", name, "size", size);
        }

        public Dictionary<string, object> SaveAs(string sourceUri, string defaultName, object[] filters)
        {
            string source;
            try { source = resolver.Resolve(sourceUri ?? ""); }
            catch { throw new BridgeException("Source is outside the allowed roots", "PATH_OUTSIDE_ROOT"); }
            string suggested = string.IsNullOrEmpty(defaultName) ? Path.GetFileName(source) : defaultName;
            using (var dialog = new SaveFileDialog())
            {
                if (filters == null || filters.Length == 0)
                {
                    filters = new object[] { Json.Dict("name", "JSON", "extensions", new object[] { "json" }) };
                }
                dialog.Filter = BuildFilter(filters);
                string resolvedName = dialogs.WithLastDir("backup:saveAs", suggested);
                string dir = Path.GetDirectoryName(resolvedName);
                if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                {
                    dialog.InitialDirectory = dir;
                    dialog.FileName = Path.GetFileName(resolvedName);
                }
                else dialog.FileName = resolvedName;
                if (dialog.ShowDialog(owner) != DialogResult.OK) return Json.Dict("canceled", true);
                dialogs.RememberDir("backup:saveAs", dialog.FileName);
                File.Copy(source, dialog.FileName, true);
                return Json.Dict("canceled", false, "path", dialog.FileName);
            }
        }

        public Dictionary<string, object> PickCard()
        {
            string[] paths = ShowPickDialog("card:pick", "Character card", new[] { "png", "json" }, false);
            if (paths == null || paths.Length == 0) return Json.Dict("canceled", true);
            string source = paths[0];
            string name = Path.GetFileName(source);
            string extension = ExtensionOf(name);
            if (extension != "png" && extension != "json")
            {
                return Json.Dict("canceled", false, "error", "UNSUPPORTED");
            }
            try
            {
                var info = new FileInfo(source);
                if (!info.Exists) return Json.Dict("canceled", false, "error", "NOT_FILE");
                if (info.Length > 32L * 1024 * 1024)
                {
                    return Json.Dict("canceled", false, "error", "TOO_LARGE", "size", info.Length, "maxBytes", 32L * 1024 * 1024);
                }
                byte[] bytes = File.ReadAllBytes(source);
                return Json.Dict("canceled", false, "name", name, "extension", extension, "size", bytes.Length, "base64", Convert.ToBase64String(bytes));
            }
            catch { return Json.Dict("canceled", false, "error", "READ_FAILED"); }
        }

        private static string BuildFilter(object[] filters)
        {
            var parts = new List<string>();
            foreach (object item in filters)
            {
                var filter = Json.Obj(item);
                string name = Json.Str(filter.ContainsKey("name") ? filter["name"] : null, "Files");
                var exts = new List<string>();
                foreach (object ext in Json.Arr(filter.ContainsKey("extensions") ? filter["extensions"] : null))
                {
                    string value = Json.Str(ext).Trim();
                    if (value.Length > 0) exts.Add("*." + value);
                }
                if (exts.Count == 0) continue;
                string pattern = string.Join(";", exts.ToArray());
                parts.Add(name + " (" + pattern + ")|" + pattern);
            }
            if (parts.Count == 0) parts.Add("All files (*.*)|*.*");
            return string.Join("|", parts.ToArray());
        }
    }
}
