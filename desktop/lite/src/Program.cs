// Entry point for the lightweight Windows shell (WebView2 + .NET Framework 4.8).
using System;
using System.IO;
using System.Text;
using System.Windows.Forms;

namespace EasyChat2Lite
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) =>
            {
                try { File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "lite-error.log"), DateTime.Now + " " + e.Exception + "\n"); } catch { }
                MessageBox.Show(e.Exception.Message, "EasyChat2", MessageBoxButtons.OK, MessageBoxIcon.Error);
            };

            bool smoke = Environment.GetEnvironmentVariable("EASYCHAT2_DESKTOP_SMOKE") == "1";
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string userData = Path.Combine(appData, "EasyChat2");
            if (smoke)
            {
                userData = Path.Combine(userData, "smoke-profile");
                try
                {
                    if (Directory.Exists(userData)) Directory.Delete(userData, true);
                }
                catch { }
            }
            Directory.CreateDirectory(userData);

            string distDir = Path.Combine(baseDir, "dist");
            if (!Directory.Exists(distDir)) distDir = Path.GetFullPath(Path.Combine(baseDir, "..", "dist"));
            string assetsDir = Path.Combine(baseDir, "assets");
            if (!Directory.Exists(assetsDir)) assetsDir = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "assets"));
            string bridgePath = Path.Combine(baseDir, "bridge.js");
            if (!File.Exists(bridgePath)) bridgePath = Path.Combine(baseDir, "..", "bridge.js");
            string versionPath = Path.Combine(baseDir, "version.txt");
            string version = File.Exists(versionPath) ? File.ReadAllText(versionPath, Encoding.UTF8).Trim() : "0.1.0";
            string bridgeScript = File.ReadAllText(bridgePath, Encoding.UTF8);

            var form = new MainForm(userData, distDir, assetsDir, bridgeScript, version, smoke);
            Application.Run(form);
        }
    }
}
