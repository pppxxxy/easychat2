// JSON helpers for the WebView2 bridge (JavaScriptSerializer is built into .NET Framework 4.8).
using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

namespace EasyChat2Lite
{
    public static class Json
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer
        {
            MaxJsonLength = int.MaxValue,
            RecursionLimit = 200,
        };

        public static object Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            try { return Serializer.DeserializeObject(text); }
            catch { return null; }
        }

        public static string Stringify(object value)
        {
            return Serializer.Serialize(value);
        }

        public static Dictionary<string, object> Obj(object value)
        {
            return value as Dictionary<string, object> ?? new Dictionary<string, object>();
        }

        public static object[] Arr(object value)
        {
            return value as object[] ?? new object[0];
        }

        public static string Str(object value, string fallback = "")
        {
            if (value == null) return fallback;
            return Convert.ToString(value);
        }

        public static bool Bool(object value, bool fallback = false)
        {
            if (value == null) return fallback;
            if (value is bool) return (bool)value;
            try { return Convert.ToBoolean(value); }
            catch { return fallback; }
        }

        public static double Num(object value, double fallback = 0)
        {
            if (value == null) return fallback;
            try { return Convert.ToDouble(value); }
            catch { return fallback; }
        }

        public static int Int(object value, int fallback = 0)
        {
            if (value == null) return fallback;
            try { return Convert.ToInt32(value); }
            catch { return fallback; }
        }

        public static long Long(object value, long fallback = 0)
        {
            if (value == null) return fallback;
            try { return Convert.ToInt64(value); }
            catch { return fallback; }
        }

        public static Dictionary<string, object> Dict(params object[] pairs)
        {
            var result = new Dictionary<string, object>();
            for (int i = 0; i + 1 < pairs.Length; i += 2)
            {
                result[Convert.ToString(pairs[i])] = pairs[i + 1];
            }
            return result;
        }
    }
}
