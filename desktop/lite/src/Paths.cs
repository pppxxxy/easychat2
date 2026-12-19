// Path boundary and file-URL helpers, matching electron/paths.js semantics.
using System;
using System.Collections.Generic;
using System.IO;

namespace EasyChat2Lite
{
    public class BridgeException : Exception
    {
        public string Code { get; private set; }
        public BridgeException(string message, string code = "ERROR") : base(message)
        {
            Code = code;
        }
    }

    public class PathOutsideRootException : BridgeException
    {
        public PathOutsideRootException(string uri) : base("Path is outside the allowed roots", "PATH_OUTSIDE_ROOT")
        {
            Uri = uri;
        }
        public string Uri { get; private set; }
    }

    public static class PathUtil
    {
        public static string NormalizeFull(string value)
        {
            string full = Path.GetFullPath(value);
            if (full.Length > 3) full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return full;
        }

        public static bool IsInside(string parent, string child)
        {
            if (string.IsNullOrEmpty(parent) || string.IsNullOrEmpty(child)) return false;
            string p = NormalizeFull(parent);
            string c = NormalizeFull(child);
            if (string.Equals(p, c, StringComparison.OrdinalIgnoreCase)) return true;
            string prefix = p + Path.DirectorySeparatorChar;
            return c.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }

        public static string ToSystemPath(string uri)
        {
            string raw = uri == null ? "" : uri;
            if (raw.StartsWith("file://", StringComparison.OrdinalIgnoreCase))
            {
                try { return new Uri(raw).LocalPath; }
                catch { throw new PathOutsideRootException(raw); }
            }
            if (Path.IsPathRooted(raw)) return raw;
            throw new PathOutsideRootException(raw);
        }

        public static string ToFileUrl(string systemPath, bool trailingSlash = false)
        {
            string url = new Uri(Path.GetFullPath(systemPath)).AbsoluteUri;
            if (!trailingSlash) return url;
            return url.EndsWith("/") ? url : url + "/";
        }

        public static string RelativeToRoot(string root, string absolutePath)
        {
            string p = NormalizeFull(root);
            string c = NormalizeFull(absolutePath);
            if (string.Equals(p, c, StringComparison.OrdinalIgnoreCase)) return ".";
            string prefix = p + Path.DirectorySeparatorChar;
            if (c.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                return c.Substring(prefix.Length).Replace(Path.DirectorySeparatorChar, '/');
            }
            // Fallback for unrelated roots: return the absolute path in forward slashes.
            return c.Replace(Path.DirectorySeparatorChar, '/');
        }

        public static string ResolveWorkspacePath(string root, string inputPath, bool allowOutside)
        {
            string baseDir = NormalizeFull(root);
            if (string.IsNullOrEmpty(root) || !Path.IsPathRooted(root))
            {
                throw new BridgeException("Workspace root must be an absolute path", "INVALID_WORKSPACE_ROOT");
            }
            string raw = string.IsNullOrEmpty(inputPath) ? "." : inputPath;
            string resolved = Path.IsPathRooted(raw) ? Path.GetFullPath(raw) : Path.GetFullPath(Path.Combine(baseDir, raw));
            if (!allowOutside && !IsInside(baseDir, resolved))
            {
                throw new BridgeException("PATH_OUTSIDE_WORKSPACE: path is outside the workspace", "PATH_OUTSIDE_WORKSPACE");
            }
            return resolved;
        }
    }

    public class PathResolver
    {
        private readonly List<string> allowed = new List<string>();

        public PathResolver(IEnumerable<string> roots)
        {
            foreach (string root in roots)
            {
                allowed.Add(PathUtil.NormalizeFull(root));
            }
        }

        public string Resolve(string uri)
        {
            string resolved = PathUtil.NormalizeFull(PathUtil.ToSystemPath(uri));
            foreach (string root in allowed)
            {
                if (PathUtil.IsInside(root, resolved)) return resolved;
            }
            throw new PathOutsideRootException(uri);
        }

        public bool IsInside(string uri)
        {
            try { Resolve(uri); return true; }
            catch { return false; }
        }
    }
}
