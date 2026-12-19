// Agent skill discovery and durable session store (ports of electron/agent/skills.js
// and electron/agent/sessionStore.js).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace EasyChat2Lite
{
    public static class AgentSkills
    {
        public static readonly string[] SkillRoots = { ".agents/skills", ".claude/skills", ".dsh/skills", ".easychat/skills", "skills" };
        public const string SkillFile = "SKILL.md";
        public const int DescriptionMax = 240;

        public class SkillInfo
        {
            public string Name;
            public string Description;
            public string Root;
            public string DirName;
            public string RelativePath;
            public string AbsolutePath;
        }

        private class ParsedSkill
        {
            public Dictionary<string, string> Meta = new Dictionary<string, string>();
            public string Body;
            public string Description;
        }

        private static ParsedSkill ParseFrontmatter(string text)
        {
            string source = text ?? "";
            var meta = new Dictionary<string, string>();
            string body = source;
            Match match = Regex.Match(source, "^---\r?\n([\\s\\S]*?)\r?\n---\r?\n?");
            if (match.Success)
            {
                body = source.Substring(match.Length);
                foreach (string rawLine in Regex.Split(match.Groups[1].Value, "\r?\n"))
                {
                    string line = rawLine.Trim();
                    if (line.Length == 0 || line.StartsWith("#")) continue;
                    int colon = line.IndexOf(':');
                    if (colon <= 0) continue;
                    string key = line.Substring(0, colon).Trim().ToLowerInvariant();
                    string value = line.Substring(colon + 1).Trim();
                    if (value.Length >= 2 && ((value.StartsWith("\"") && value.EndsWith("\"")) || (value.StartsWith("'") && value.EndsWith("'"))))
                    {
                        value = value.Substring(1, value.Length - 2);
                    }
                    meta[key] = value;
                }
            }
            string firstLine = "";
            foreach (string raw in Regex.Split(body, "\r?\n"))
            {
                string line = raw.Trim();
                if (line.Length > 0 && !line.StartsWith("#") && !line.StartsWith(">")) { firstLine = line; break; }
            }
            string description = meta.ContainsKey("description") ? meta["description"] : firstLine;
            description = description.Trim();
            if (description.Length > DescriptionMax) description = description.Substring(0, DescriptionMax);
            return new ParsedSkill { Meta = meta, Body = body, Description = description };
        }

        public static List<SkillInfo> Scan(string root)
        {
            string baseDir = Path.GetFullPath(string.IsNullOrEmpty(root) ? "." : root);
            var found = new List<SkillInfo>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string relativeRoot in SkillRoots)
            {
                string directory = Path.Combine(baseDir, relativeRoot.Replace('/', Path.DirectorySeparatorChar));
                string[] entries;
                try { entries = Directory.GetDirectories(directory); }
                catch { continue; }
                foreach (string entry in entries)
                {
                    string skillFile = Path.Combine(entry, SkillFile);
                    string text;
                    try
                    {
                        var info = new FileInfo(skillFile);
                        if (!info.Exists || info.Length > 512 * 1024) continue;
                        text = File.ReadAllText(skillFile, Encoding.UTF8);
                    }
                    catch { continue; }
                    ParsedSkill parsed = ParseFrontmatter(text);
                    string dirName = Path.GetFileName(entry);
                    string name = parsed.Meta.ContainsKey("name") ? parsed.Meta["name"].Trim() : dirName;
                    if (string.IsNullOrEmpty(name)) name = dirName;
                    if (seen.Contains(name)) continue;
                    seen.Add(name);
                    found.Add(new SkillInfo
                    {
                        Name = name,
                        Description = parsed.Description,
                        Root = relativeRoot,
                        DirName = dirName,
                        RelativePath = relativeRoot + "/" + dirName + "/" + SkillFile,
                        AbsolutePath = skillFile,
                    });
                }
            }
            found.Sort((a, b) => string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));
            return found;
        }

        public static Dictionary<string, object> Read(string root, string name)
        {
            string wanted = (name ?? "").Trim().ToLowerInvariant();
            foreach (SkillInfo skill in Scan(root))
            {
                if (skill.Name.ToLowerInvariant() == wanted || skill.DirName.ToLowerInvariant() == wanted)
                {
                    string content = File.ReadAllText(skill.AbsolutePath, Encoding.UTF8);
                    return Json.Dict(
                        "name", skill.Name,
                        "description", skill.Description,
                        "root", skill.Root,
                        "dirName", skill.DirName,
                        "path", skill.RelativePath,
                        "absolutePath", skill.AbsolutePath,
                        "content", content
                    );
                }
            }
            throw new BridgeException("Unknown skill: " + name, "UNKNOWN_SKILL");
        }

        public static List<object> ToJson(List<SkillInfo> skills)
        {
            var list = new List<object>();
            foreach (SkillInfo skill in skills)
            {
                list.Add(Json.Dict(
                    "name", skill.Name,
                    "description", skill.Description,
                    "root", skill.Root,
                    "dirName", skill.DirName,
                    "path", skill.RelativePath,
                    "absolutePath", skill.AbsolutePath
                ));
            }
            return list;
        }
    }

    public class SessionStore
    {
        private readonly string directory;
        private readonly object gate = new object();

        public SessionStore(string root)
        {
            if (string.IsNullOrEmpty(root)) throw new BridgeException("session store root required", "SESSION_ROOT");
            directory = Path.GetFullPath(root);
        }

        private static string ValidateId(string id)
        {
            string value = id ?? "";
            if (!Regex.IsMatch(value, "^[A-Za-z0-9_-]{1,80}$"))
            {
                throw new BridgeException("INVALID_SESSION_ID", "INVALID_SESSION_ID");
            }
            return value;
        }

        private string FileFor(string id)
        {
            return Path.Combine(directory, ValidateId(id) + ".json");
        }

        public List<object> List()
        {
            var sessions = new List<Dictionary<string, object>>();
            string[] names;
            try { names = Directory.GetFiles(directory, "*.json"); }
            catch { return new List<object>(); }
            foreach (string file in names)
            {
                try
                {
                    var data = Json.Parse(File.ReadAllText(file, Encoding.UTF8)) as Dictionary<string, object>;
                    if (data == null || !data.ContainsKey("id")) continue;
                    int eventCount = 0;
                    if (data.ContainsKey("events")) eventCount = Json.Arr(data["events"]).Length;
                    sessions.Add(Json.Dict(
                        "id", Json.Str(data["id"]),
                        "title", Json.Str(data.ContainsKey("title") ? data["title"] : null),
                        "createdAt", Json.Num(data.ContainsKey("createdAt") ? data["createdAt"] : null),
                        "updatedAt", Json.Num(data.ContainsKey("updatedAt") ? data["updatedAt"] : null),
                        "workspaceRoot", Json.Str(data.ContainsKey("workspaceRoot") ? data["workspaceRoot"] : null),
                        "eventCount", eventCount,
                        "model", Json.Str(data.ContainsKey("model") ? data["model"] : null)
                    ));
                }
                catch { }
            }
            sessions.Sort((a, b) =>
            {
                int diff = Json.Num(b["updatedAt"]).CompareTo(Json.Num(a["updatedAt"]));
                if (diff != 0) return diff;
                return Json.Num(b["createdAt"]).CompareTo(Json.Num(a["createdAt"]));
            });
            var result = new List<object>();
            foreach (var session in sessions) result.Add(session);
            return result;
        }

        public object Read(string id)
        {
            try
            {
                string raw = File.ReadAllText(FileFor(id), Encoding.UTF8);
                return Json.Parse(raw);
            }
            catch (FileNotFoundException) { return null; }
            catch (DirectoryNotFoundException) { return null; }
        }

        public Dictionary<string, object> Write(string id, object dataObj)
        {
            string sessionId = ValidateId(id);
            var data = dataObj as Dictionary<string, object>;
            var payload = new Dictionary<string, object>();
            if (data != null)
            {
                foreach (var pair in data) payload[pair.Key] = pair.Value;
            }
            payload["id"] = sessionId;
            lock (gate)
            {
                Directory.CreateDirectory(directory);
                string target = FileFor(sessionId);
                string temp = target + "." + System.Diagnostics.Process.GetCurrentProcess().Id + "." + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + ".tmp";
                File.WriteAllText(temp, Json.Stringify(payload), new UTF8Encoding(false));
                if (File.Exists(target)) File.Delete(target);
                File.Move(temp, target);
            }
            return payload;
        }

        public bool Delete(string id)
        {
            try
            {
                File.Delete(FileFor(id));
                return true;
            }
            catch (FileNotFoundException) { return false; }
            catch (DirectoryNotFoundException) { return false; }
        }
    }
}
