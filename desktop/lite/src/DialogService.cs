// Native dialogs, clipboard, shell open and last-directory memory.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace EasyChat2Lite
{
    public class DialogService
    {
        private readonly Form owner;
        private readonly PathResolver resolver;
        private readonly string defaultsFile;
        private Dictionary<string, object> lastDirs = new Dictionary<string, object>();

        public DialogService(Form owner, PathResolver resolver, string defaultsFile)
        {
            this.owner = owner;
            this.resolver = resolver;
            this.defaultsFile = defaultsFile;
            LoadDefaults();
        }

        private void LoadDefaults()
        {
            try
            {
                if (!string.IsNullOrEmpty(defaultsFile) && File.Exists(defaultsFile))
                {
                    var parsed = Json.Parse(File.ReadAllText(defaultsFile)) as Dictionary<string, object>;
                    if (parsed != null) lastDirs = parsed;
                }
            }
            catch { lastDirs = new Dictionary<string, object>(); }
        }

        private void SaveDefaults()
        {
            try
            {
                if (string.IsNullOrEmpty(defaultsFile)) return;
                string dir = Path.GetDirectoryName(defaultsFile);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.WriteAllText(defaultsFile, Json.Stringify(lastDirs));
            }
            catch { }
        }

        public string GetLastDir(string kind)
        {
            object value;
            if (lastDirs.TryGetValue(kind, out value) && value is string) return (string)value;
            return "";
        }

        public void RememberDir(string kind, string filePath)
        {
            if (string.IsNullOrEmpty(kind) || string.IsNullOrEmpty(filePath)) return;
            string dir = Path.GetDirectoryName(filePath);
            if (string.IsNullOrEmpty(dir) || dir == GetLastDir(kind)) return;
            lastDirs[kind] = dir;
            SaveDefaults();
        }

        public string WithLastDir(string kind, string defaultPath)
        {
            string dir = GetLastDir(kind);
            if (string.IsNullOrEmpty(dir)) return defaultPath ?? "";
            if (string.IsNullOrEmpty(defaultPath)) return dir;
            bool isBare = !Path.IsPathRooted(defaultPath) && defaultPath.IndexOf('/') < 0 && defaultPath.IndexOf('\\') < 0;
            return isBare ? Path.Combine(dir, defaultPath) : defaultPath;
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

        public int Alert(string title, string message, object[] buttons)
        {
            var labels = new List<string>();
            foreach (object item in buttons)
            {
                var button = Json.Obj(item);
                labels.Add(Json.Str(button.ContainsKey("text") ? button["text"] : null, "OK"));
            }
            string text = message ?? "";
            if (labels.Count <= 1)
            {
                MessageBox.Show(owner, text, title ?? "", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            if (labels.Count == 2)
            {
                var result = MessageBox.Show(owner, text, title ?? "", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                return result == DialogResult.Yes ? 0 : 1;
            }
            var three = MessageBox.Show(owner, text, title ?? "", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Information);
            if (three == DialogResult.Yes) return 0;
            if (three == DialogResult.No) return 1;
            return 2;
        }

        public Dictionary<string, object> Open(object[] filters, bool multi)
        {
            using (var dialog = new OpenFileDialog())
            {
                dialog.Filter = BuildFilter(filters);
                dialog.Multiselect = multi;
                string last = GetLastDir("open");
                if (!string.IsNullOrEmpty(last) && Directory.Exists(last)) dialog.InitialDirectory = last;
                var result = dialog.ShowDialog(owner);
                if (result != DialogResult.OK)
                {
                    return Json.Dict("canceled", true, "files", new List<object>());
                }
                if (dialog.FileNames.Length > 0) RememberDir("open", dialog.FileNames[0]);
                var files = new List<object>();
                foreach (string path in dialog.FileNames)
                {
                    files.Add(Json.Dict("name", Path.GetFileName(path), "path", path, "uri", PathUtil.ToFileUrl(path)));
                }
                return Json.Dict("canceled", false, "files", files);
            }
        }

        public Dictionary<string, object> Save(string defaultName, object[] filters)
        {
            using (var dialog = new SaveFileDialog())
            {
                dialog.Filter = BuildFilter(filters);
                string resolvedName = WithLastDir("save", defaultName);
                if (!string.IsNullOrEmpty(resolvedName))
                {
                    string dir = Path.GetDirectoryName(resolvedName);
                    if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                    {
                        dialog.InitialDirectory = dir;
                        dialog.FileName = Path.GetFileName(resolvedName);
                    }
                    else
                    {
                        dialog.FileName = resolvedName;
                    }
                }
                var result = dialog.ShowDialog(owner);
                if (result != DialogResult.OK)
                {
                    return Json.Dict("canceled", true, "path", "");
                }
                RememberDir("save", dialog.FileName);
                return Json.Dict("canceled", false, "path", dialog.FileName);
            }
        }

        public string PickFolder(string title, string defaultPath)
        {
            using (var dialog = new FolderBrowserDialog())
            {
                dialog.Description = title ?? "Choose folder";
                if (!string.IsNullOrEmpty(defaultPath) && Directory.Exists(defaultPath)) dialog.SelectedPath = defaultPath;
                var result = dialog.ShowDialog(owner);
                return result == DialogResult.OK ? Path.GetFullPath(dialog.SelectedPath) : "";
            }
        }

        public void Reveal(string target)
        {
            try
            {
                var info = new ProcessStartInfo("explorer.exe", "/select,\"" + target + "\"");
                info.UseShellExecute = true;
                Process.Start(info);
            }
            catch { }
        }

        public void OpenExternal(string url)
        {
            Uri parsed;
            if (!Uri.TryCreate(url, UriKind.Absolute, out parsed))
            {
                throw new BridgeException("Unsupported URL scheme", "UNSUPPORTED_SCHEME");
            }
            string scheme = parsed.Scheme.ToLowerInvariant();
            if (scheme != "http" && scheme != "https" && scheme != "mailto" && scheme != "tel")
            {
                throw new BridgeException("Unsupported URL scheme", "UNSUPPORTED_SCHEME");
            }
            try
            {
                var info = new ProcessStartInfo(parsed.AbsoluteUri);
                info.UseShellExecute = true;
                Process.Start(info);
            }
            catch (Exception ex)
            {
                throw new BridgeException(ex.Message, "OPEN_FAILED");
            }
        }

        public bool OpenPath(string uri)
        {
            string path = resolver.Resolve(uri);
            try
            {
                var info = new ProcessStartInfo(path);
                info.UseShellExecute = true;
                Process.Start(info);
                return true;
            }
            catch (Exception ex)
            {
                throw new BridgeException("Unable to open file: " + ex.Message, "OPEN_FAILED");
            }
        }

        public void ClipboardWrite(string text)
        {
            try { Clipboard.SetText(text ?? ""); }
            catch { }
        }

        public string ClipboardRead()
        {
            try { return Clipboard.ContainsText() ? Clipboard.GetText() : ""; }
            catch { return ""; }
        }
    }
}
