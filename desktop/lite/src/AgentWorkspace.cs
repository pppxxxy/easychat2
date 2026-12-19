// Agent workspace filesystem primitives (port of electron/agent/workspaceFs.js).
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

namespace EasyChat2Lite
{
    public class AgentWorkspace
    {
        public const int ReadDefaultLimit = 2000;
        public const long ReadMaxBytes = 4L * 1024 * 1024;
        public const int GrepMaxMatches = 250;
        public const int GlobMaxResults = 100;
        public const int GlobMaxVisits = 40000;

        private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        private static double MtimeMs(FileSystemInfo info)
        {
            return (info.LastWriteTimeUtc - Epoch).TotalMilliseconds;
        }

        private static bool IsBinary(byte[] buffer)
        {
            int limit = Math.Min(buffer.Length, 8192);
            for (int i = 0; i < limit; i++) if (buffer[i] == 0) return true;
            return false;
        }

        private class TextReadResult
        {
            public FileInfo Info;
            public string Text;
            public long Size;
            public double MtimeMs;
        }

        private static TextReadResult ReadMaybeText(string filePath, long maxBytes = ReadMaxBytes)
        {
            var info = new FileInfo(filePath);
            if (!info.Exists || (info.Attributes & FileAttributes.Directory) != 0)
            {
                throw new BridgeException("Not a regular file", "NOT_A_FILE");
            }
            if (info.Length > maxBytes)
            {
                throw new BridgeException("File is too large (" + info.Length + " bytes > " + maxBytes + ")", "FILE_TOO_LARGE");
            }
            byte[] buffer = File.ReadAllBytes(filePath);
            if (IsBinary(buffer)) throw new BridgeException("Binary file cannot be read as text", "BINARY_FILE");
            return new TextReadResult { Info = info, Text = Encoding.UTF8.GetString(buffer), Size = info.Length, MtimeMs = MtimeMs(info) };
        }

        private static string[] SplitLines(string text)
        {
            return Regex.Split(text, "\r?\n");
        }

        public static Dictionary<string, object> ReadTextFile(string root, string filePath, double offset, double limit, bool allowOutside)
        {
            string absolute = PathUtil.ResolveWorkspacePath(root, filePath, allowOutside);
            var read = ReadMaybeText(absolute);
            string[] allLines = SplitLines(read.Text);
            int totalLines = allLines.Length;
            int startLine = Math.Max(1, (int)Math.Floor(offset > 0 ? offset : 1));
            int maxLines = Math.Max(1, (int)Math.Floor(limit > 0 ? limit : ReadDefaultLimit));
            int endLine = Math.Min(totalLines, startLine + maxLines - 1);
            var lines = new List<object>();
            for (int number = startLine; number <= endLine; number++)
            {
                lines.Add(Json.Dict("number", number, "text", allLines[number - 1]));
            }
            return Json.Dict(
                "path", PathUtil.RelativeToRoot(root, absolute),
                "absolutePath", absolute,
                "totalLines", totalLines,
                "startLine", startLine,
                "endLine", endLine,
                "lines", lines,
                "truncated", endLine < totalLines,
                "size", read.Size,
                "mtimeMs", read.MtimeMs
            );
        }

        public static Dictionary<string, object> WriteTextFile(string root, string filePath, string content, bool allowOutside)
        {
            string absolute = PathUtil.ResolveWorkspacePath(root, filePath, allowOutside);
            string before = null;
            try { before = ReadMaybeText(absolute).Text; }
            catch { before = null; }
            string parent = Path.GetDirectoryName(absolute);
            if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
            string text = content ?? "";
            File.WriteAllText(absolute, text, new UTF8Encoding(false));
            return Json.Dict(
                "path", PathUtil.RelativeToRoot(root, absolute),
                "absolutePath", absolute,
                "created", before == null,
                "bytes", Encoding.UTF8.GetByteCount(text),
                "before", before,
                "after", text
            );
        }

        public static Dictionary<string, object> EditTextFile(string root, string filePath, string oldString, string newString, bool replaceAll, bool allowOutside)
        {
            string absolute = PathUtil.ResolveWorkspacePath(root, filePath, allowOutside);
            string oldValue = oldString ?? "";
            string newValue = newString ?? "";
            if (oldValue.Length == 0) throw new BridgeException("old_string must not be empty", "EMPTY_OLD_STRING");
            string text = ReadMaybeText(absolute).Text;
            int occurrences = CountOccurrences(text, oldValue);
            if (occurrences == 0) throw new BridgeException("old_string was not found in the file", "OLD_STRING_NOT_FOUND");
            if (occurrences > 1 && !replaceAll)
            {
                throw new BridgeException("old_string appears " + occurrences + " times; provide more context or set replace_all=true", "OLD_STRING_NOT_UNIQUE");
            }
            string after;
            if (replaceAll) after = text.Replace(oldValue, newValue);
            else
            {
                int index = text.IndexOf(oldValue, StringComparison.Ordinal);
                after = text.Substring(0, index) + newValue + text.Substring(index + oldValue.Length);
            }
            File.WriteAllText(absolute, after, new UTF8Encoding(false));
            return Json.Dict(
                "path", PathUtil.RelativeToRoot(root, absolute),
                "absolutePath", absolute,
                "replaced", replaceAll ? occurrences : 1,
                "before", text,
                "after", after
            );
        }

        private static int CountOccurrences(string text, string value)
        {
            int count = 0;
            int index = 0;
            while ((index = text.IndexOf(value, index, StringComparison.Ordinal)) >= 0)
            {
                count += 1;
                index += value.Length;
            }
            return count;
        }

        // ---- apply_patch ----

        private class PatchSection
        {
            public string Type;
            public string Path;
            public string MoveTo = "";
            public List<string> Lines = new List<string>();
        }

        private class PatchHunk
        {
            public List<string> OldLines = new List<string>();
            public List<string> NewLines = new List<string>();
            public bool EndOfFile;
        }

        private static List<PatchSection> ParsePatchSections(string input)
        {
            string[] rawLines = SplitLines(input ?? "");
            int index = 0;
            while (index < rawLines.Length && rawLines[index].Trim().Length == 0) index += 1;
            if (index >= rawLines.Length || rawLines[index].Trim() != "*** Begin Patch")
            {
                throw new BridgeException("Patch must start with \"*** Begin Patch\"", "INVALID_PATCH");
            }
            index += 1;
            var sections = new List<PatchSection>();
            PatchSection current = null;
            for (; index < rawLines.Length; index += 1)
            {
                string line = rawLines[index];
                if (line.Trim() == "*** End Patch")
                {
                    if (current != null) sections.Add(current);
                    return sections;
                }
                Match match = Regex.Match(line, @"^\*\*\* Add File:\s*(.+?)\s*$");
                if (match.Success)
                {
                    if (current != null) sections.Add(current);
                    current = new PatchSection { Type = "add", Path = match.Groups[1].Value };
                    continue;
                }
                match = Regex.Match(line, @"^\*\*\* Delete File:\s*(.+?)\s*$");
                if (match.Success)
                {
                    if (current != null) sections.Add(current);
                    current = new PatchSection { Type = "delete", Path = match.Groups[1].Value };
                    continue;
                }
                match = Regex.Match(line, @"^\*\*\* Update File:\s*(.+?)\s*$");
                if (match.Success)
                {
                    if (current != null) sections.Add(current);
                    current = new PatchSection { Type = "update", Path = match.Groups[1].Value };
                    continue;
                }
                match = Regex.Match(line, @"^\*\*\* Move to:\s*(.+?)\s*$");
                if (match.Success && current != null && current.Type == "update")
                {
                    current.MoveTo = match.Groups[1].Value;
                    continue;
                }
                if (current == null)
                {
                    if (line.Trim().Length == 0) continue;
                    throw new BridgeException("Patch content appears before a file header", "INVALID_PATCH");
                }
                if (current.Type == "add")
                {
                    if (line.StartsWith("+")) current.Lines.Add(line.Substring(1));
                    else if (line.Length == 0) current.Lines.Add("");
                    else throw new BridgeException("Add File lines must start with \"+\"", "INVALID_PATCH");
                    continue;
                }
                if (current.Type == "update") current.Lines.Add(line);
            }
            throw new BridgeException("Patch is missing \"*** End Patch\"", "INVALID_PATCH");
        }

        private static List<PatchHunk> ParseUpdateHunks(List<string> lines)
        {
            var hunks = new List<PatchHunk>();
            PatchHunk current = null;
            bool anchorEnd = false;
            Action flush = () =>
            {
                if (current != null)
                {
                    current.EndOfFile = anchorEnd;
                    hunks.Add(current);
                }
                current = null;
                anchorEnd = false;
            };
            foreach (string line in lines)
            {
                if (line.StartsWith("@@"))
                {
                    flush();
                    current = new PatchHunk();
                    continue;
                }
                if (line == "*** End of File")
                {
                    anchorEnd = true;
                    continue;
                }
                if (current == null) current = new PatchHunk();
                if (line.StartsWith(" "))
                {
                    current.OldLines.Add(line.Substring(1));
                    current.NewLines.Add(line.Substring(1));
                }
                else if (line.StartsWith("-")) current.OldLines.Add(line.Substring(1));
                else if (line.StartsWith("+")) current.NewLines.Add(line.Substring(1));
                else if (line.Length == 0)
                {
                    current.OldLines.Add("");
                    current.NewLines.Add("");
                }
                else throw new BridgeException("Unsupported patch line", "INVALID_PATCH");
            }
            flush();
            return hunks;
        }

        private static int FindHunkStart(string content, string oldBlock, int fromIndex, bool anchorEnd)
        {
            if (oldBlock.Length == 0)
            {
                return anchorEnd ? content.Length : fromIndex;
            }
            if (anchorEnd)
            {
                if (content.EndsWith(oldBlock, StringComparison.Ordinal))
                {
                    int start = content.Length - oldBlock.Length;
                    return start >= fromIndex ? start : -1;
                }
                return -1;
            }
            int found = content.IndexOf(oldBlock, fromIndex, StringComparison.Ordinal);
            return found;
        }

        public static Dictionary<string, object> ApplyPatch(string root, string patchText, bool allowOutside)
        {
            var sections = ParsePatchSections(patchText);
            if (sections.Count == 0) throw new BridgeException("Patch contains no file operations", "EMPTY_PATCH");
            var changes = new List<object>();
            foreach (PatchSection section in sections)
            {
                if (section.Type == "add")
                {
                    string content = string.Join("\n", section.Lines.ToArray()) + (section.Lines.Count > 0 ? "\n" : "");
                    var written = WriteTextFile(root, section.Path, content, allowOutside);
                    changes.Add(Json.Dict("path", written["path"], "action", "add", "before", null, "after", content));
                    continue;
                }
                if (section.Type == "delete")
                {
                    string absolute = PathUtil.ResolveWorkspacePath(root, section.Path, allowOutside);
                    string text = ReadMaybeText(absolute).Text;
                    File.Delete(absolute);
                    changes.Add(Json.Dict("path", PathUtil.RelativeToRoot(root, absolute), "action", "delete", "before", text, "after", null));
                    continue;
                }
                string updateAbs = PathUtil.ResolveWorkspacePath(root, section.Path, allowOutside);
                string original = ReadMaybeText(updateAbs).Text;
                var hunks = ParseUpdateHunks(section.Lines);
                string next = original;
                int cursor = 0;
                foreach (PatchHunk hunk in hunks)
                {
                    string oldBlock = string.Join("\n", hunk.OldLines.ToArray());
                    string newBlock = string.Join("\n", hunk.NewLines.ToArray());
                    int start = FindHunkStart(next, oldBlock, cursor, hunk.EndOfFile);
                    if (start < 0) throw new BridgeException("Patch hunk did not match in " + section.Path, "PATCH_HUNK_MISMATCH");
                    next = next.Substring(0, start) + newBlock + next.Substring(start + oldBlock.Length);
                    cursor = start + newBlock.Length;
                }
                string targetPath = updateAbs;
                string relativePath = PathUtil.RelativeToRoot(root, updateAbs);
                if (!string.IsNullOrEmpty(section.MoveTo))
                {
                    targetPath = PathUtil.ResolveWorkspacePath(root, section.MoveTo, allowOutside);
                    relativePath = PathUtil.RelativeToRoot(root, targetPath);
                    string parent = Path.GetDirectoryName(targetPath);
                    if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                }
                File.WriteAllText(targetPath, next, new UTF8Encoding(false));
                if (!string.IsNullOrEmpty(section.MoveTo) && !string.Equals(targetPath, updateAbs, StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(updateAbs);
                }
                var change = Json.Dict("path", relativePath, "action", string.IsNullOrEmpty(section.MoveTo) ? "update" : "move", "before", original, "after", next);
                if (!string.IsNullOrEmpty(section.MoveTo)) change["from"] = PathUtil.RelativeToRoot(root, updateAbs);
                changes.Add(change);
            }
            var summaryParts = new List<string>();
            foreach (object changeObj in changes)
            {
                var change = Json.Obj(changeObj);
                summaryParts.Add(Json.Str(change["action"]) + " " + Json.Str(change["path"]));
            }
            return Json.Dict("changes", changes, "summary", string.Join("\n", summaryParts.ToArray()));
        }

        // ---- glob / grep ----

        private static string EscapeRegexChar(char ch)
        {
            return "\\^$.*+?()[]{}|".IndexOf(ch) >= 0 ? "\\" + ch : ch.ToString();
        }

        private static string GlobFragment(string pattern)
        {
            var sb = new StringBuilder();
            for (int index = 0; index < pattern.Length; index++)
            {
                char ch = pattern[index];
                if (ch == '*')
                {
                    if (index + 1 < pattern.Length && pattern[index + 1] == '*')
                    {
                        if (index + 2 < pattern.Length && pattern[index + 2] == '/')
                        {
                            sb.Append("(?:.*/)?");
                            index += 2;
                        }
                        else
                        {
                            sb.Append(".*");
                            index += 1;
                        }
                    }
                    else sb.Append("[^/]*");
                }
                else if (ch == '?') sb.Append("[^/]");
                else if (ch == '{')
                {
                    int close = pattern.IndexOf('}', index + 1);
                    if (close < 0) sb.Append("\\{");
                    else
                    {
                        string inner = pattern.Substring(index + 1, close - index - 1);
                        var parts = new List<string>();
                        foreach (string part in inner.Split(',')) parts.Add(GlobFragment(part));
                        sb.Append("(?:" + string.Join("|", parts.ToArray()) + ")");
                        index = close;
                    }
                }
                else sb.Append(EscapeRegexChar(ch));
            }
            return sb.ToString();
        }

        public static Regex GlobToRegex(string pattern)
        {
            string source = (pattern ?? "").Replace('\\', '/').Trim();
            if (source.StartsWith("./")) source = source.Substring(2);
            bool anchored = source.IndexOf('/') >= 0;
            string body = GlobFragment(source);
            return new Regex(anchored ? "^" + body + "$" : "(?:^|/)" + body + "$");
        }

        public static bool MatchGlob(string pattern, string relativePath)
        {
            string value = (relativePath ?? "").Replace('\\', '/');
            try { return GlobToRegex(pattern).IsMatch(value); }
            catch { return false; }
        }

        private class WalkResult
        {
            public List<string> Files = new List<string>();
            public bool Truncated;
            public int Visits;
        }

        private static WalkResult WalkFiles(string startDir)
        {
            var result = new WalkResult();
            var stack = new Stack<string>();
            stack.Push(startDir);
            while (stack.Count > 0)
            {
                string dir = stack.Pop();
                string[] entries;
                try { entries = Directory.GetFileSystemEntries(dir); }
                catch { continue; }
                foreach (string full in entries)
                {
                    result.Visits += 1;
                    if (result.Visits > GlobMaxVisits)
                    {
                        result.Truncated = true;
                        return result;
                    }
                    FileAttributes attrs;
                    try { attrs = File.GetAttributes(full); }
                    catch { continue; }
                    if ((attrs & FileAttributes.ReparsePoint) != 0) continue;
                    if ((attrs & FileAttributes.Directory) != 0) stack.Push(full);
                    else result.Files.Add(full);
                }
            }
            return result;
        }

        public static Dictionary<string, object> GlobFiles(string root, string pattern, string searchPath, bool allowOutside)
        {
            string baseDir = PathUtil.ResolveWorkspacePath(root, string.IsNullOrEmpty(searchPath) ? "." : searchPath, allowOutside);
            if (!Directory.Exists(baseDir))
            {
                if (!File.Exists(baseDir)) throw new BridgeException("Search path does not exist: " + searchPath, "SEARCH_PATH_MISSING");
                throw new BridgeException("glob path must be a directory", "NOT_A_DIRECTORY");
            }
            Regex matcher = GlobToRegex(pattern);
            WalkResult walked = WalkFiles(baseDir);
            var matched = new List<Dictionary<string, object>>();
            foreach (string file in walked.Files)
            {
                string relFromBase = PathUtil.RelativeToRoot(baseDir, file);
                string relFromRoot = PathUtil.RelativeToRoot(root, file);
                if (!matcher.IsMatch(relFromBase) && !matcher.IsMatch(relFromRoot)) continue;
                double mtime = 0;
                try { mtime = MtimeMs(new FileInfo(file)); } catch { }
                matched.Add(Json.Dict("path", relFromRoot, "absolutePath", file, "mtimeMs", mtime));
            }
            matched.Sort((a, b) =>
            {
                double ma = Json.Num(a["mtimeMs"]);
                double mb = Json.Num(b["mtimeMs"]);
                int diff = mb.CompareTo(ma);
                if (diff != 0) return diff;
                return string.CompareOrdinal(Json.Str(a["path"]), Json.Str(b["path"]));
            });
            var limited = new List<object>();
            for (int i = 0; i < matched.Count && i < GlobMaxResults; i++) limited.Add(matched[i]["path"]);
            return Json.Dict(
                "pattern", pattern,
                "path", PathUtil.RelativeToRoot(root, baseDir),
                "paths", limited,
                "total", matched.Count,
                "truncated", walked.Truncated || matched.Count > limited.Count
            );
        }

        public static Dictionary<string, object> GrepFiles(string root, string pattern, string searchPath, string include, bool allowOutside)
        {
            Regex matcher;
            try { matcher = new Regex(pattern ?? ""); }
            catch (Exception ex) { throw new BridgeException("Invalid regular expression: " + ex.Message, "INVALID_REGEX"); }
            string baseDir = PathUtil.ResolveWorkspacePath(root, string.IsNullOrEmpty(searchPath) ? "." : searchPath, allowOutside);
            if (!Directory.Exists(baseDir) && !File.Exists(baseDir))
            {
                throw new BridgeException("Search path does not exist: " + searchPath, "SEARCH_PATH_MISSING");
            }
            var files = new List<string>();
            if (File.Exists(baseDir)) files.Add(baseDir);
            else files.AddRange(WalkFiles(baseDir).Files);
            var matches = new List<object>();
            int total = 0;
            bool truncated = false;
            int filesScanned = 0;
            foreach (string file in files)
            {
                if (matches.Count >= GrepMaxMatches)
                {
                    truncated = true;
                    break;
                }
                string rel = PathUtil.RelativeToRoot(root, file);
                if (!string.IsNullOrEmpty(include))
                {
                    bool anchored = include.IndexOf('/') >= 0;
                    if (!MatchGlob(include, anchored ? rel : Path.GetFileName(file))) continue;
                }
                byte[] buffer;
                try
                {
                    var info = new FileInfo(file);
                    if (info.Length > 2L * 1024 * 1024) continue;
                    buffer = File.ReadAllBytes(file);
                }
                catch { continue; }
                if (IsBinary(buffer)) continue;
                filesScanned += 1;
                string[] lines = SplitLines(Encoding.UTF8.GetString(buffer));
                for (int index = 0; index < lines.Length; index++)
                {
                    string line = lines[index];
                    if (!matcher.IsMatch(line)) continue;
                    total += 1;
                    if (matches.Count < GrepMaxMatches)
                    {
                        string text = line.Length > 400 ? line.Substring(0, 400) : line;
                        matches.Add(Json.Dict("path", rel, "line", index + 1, "text", text));
                    }
                    else truncated = true;
                }
            }
            var grouped = new List<string>();
            string currentPath = "";
            foreach (object matchObj in matches)
            {
                var match = Json.Obj(matchObj);
                string path = Json.Str(match["path"]);
                if (path != currentPath)
                {
                    currentPath = path;
                    grouped.Add(path + ":");
                }
                grouped.Add("  " + Json.Str(match["line"]) + ": " + Json.Str(match["text"]));
            }
            return Json.Dict(
                "pattern", pattern,
                "path", PathUtil.RelativeToRoot(root, baseDir),
                "matches", matches,
                "total", total,
                "truncated", truncated || total > matches.Count,
                "filesScanned", filesScanned,
                "text", string.Join("\n", grouped.ToArray())
            );
        }

        public static Dictionary<string, object> ListDirectory(string root, string dirPath, bool allowOutside)
        {
            string baseDir = PathUtil.ResolveWorkspacePath(root, string.IsNullOrEmpty(dirPath) ? "." : dirPath, allowOutside);
            var items = new List<Dictionary<string, object>>();
            foreach (string full in Directory.GetFileSystemEntries(baseDir))
            {
                bool isDir = Directory.Exists(full);
                double mtime = 0;
                long size = 0;
                try
                {
                    var info = new FileInfo(full);
                    if (isDir)
                    {
                        mtime = MtimeMs(new DirectoryInfo(full));
                    }
                    else
                    {
                        size = info.Length;
                        mtime = MtimeMs(info);
                    }
                }
                catch { }
                items.Add(Json.Dict(
                    "name", Path.GetFileName(full),
                    "path", PathUtil.RelativeToRoot(root, full),
                    "type", isDir ? "dir" : "file",
                    "size", size,
                    "mtimeMs", mtime
                ));
            }
            items.Sort((a, b) =>
            {
                string ta = Json.Str(a["type"]);
                string tb = Json.Str(b["type"]);
                if (ta != tb) return ta == "dir" ? -1 : 1;
                return string.Compare(Json.Str(a["name"]), Json.Str(b["name"]), StringComparison.OrdinalIgnoreCase);
            });
            var list = new List<object>();
            foreach (var item in items) list.Add(item);
            return Json.Dict("path", PathUtil.RelativeToRoot(root, baseDir), "entries", list);
        }

        public static string WorkspaceInstructions(string root)
        {
            string baseDir = PathUtil.NormalizeFull(root);
            string[] candidates = { "AGENTS.md", "CLAUDE.md", Path.Combine(".agents", "AGENTS.md") };
            var chunks = new List<string>();
            foreach (string relative in candidates)
            {
                string full = Path.Combine(baseDir, relative);
                try
                {
                    var info = new FileInfo(full);
                    if (!info.Exists || info.Length > 256L * 1024) continue;
                    string text = File.ReadAllText(full, Encoding.UTF8);
                    if (text.Trim().Length > 0)
                    {
                        chunks.Add("# " + relative.Replace('\\', '/') + "\n" + text.Trim());
                    }
                }
                catch { }
            }
            string joined = string.Join("\n\n", chunks.ToArray());
            return joined.Length > 24000 ? joined.Substring(0, 24000) : joined;
        }
    }
}
