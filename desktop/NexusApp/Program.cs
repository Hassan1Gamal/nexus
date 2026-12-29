using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace ProjectNexus.Desktop
{
    internal static class Program
    {
        private const string SingleInstanceMutexName = "Local\\ProjectNexusDesktopApp_SingleInstance_V1";

        internal static void LogDesktop(string message)
        {
            try
            {
                string logDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "ProjectNexus",
                    "logs"
                );
                Directory.CreateDirectory(logDir);
                File.AppendAllText(
                    Path.Combine(logDir, "desktop.log"),
                    string.Format("[{0:yyyy-MM-dd HH:mm:ss.fff}] {1}\r\n", DateTime.Now, message)
                );
            }
            catch { }
        }

        [STAThread]
        private static void Main()
        {
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e)
            {
                LogDesktop("UI ThreadException: " + e.Exception);
            };
            AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e)
            {
                LogDesktop("AppDomain UnhandledException: " + e.ExceptionObject);
            };

            bool createdNew;
            using (Mutex mutex = new Mutex(true, SingleInstanceMutexName, out createdNew))
            {
                if (!createdNew)
                {
                    NativeMethods.PostMessage(
                        NativeMethods.HWND_BROADCAST,
                        NativeMethods.WM_NEXUS_SHOW,
                        IntPtr.Zero,
                        IntPtr.Zero
                    );
                    return;
                }

                LogDesktop("Starting Nexus Desktop Shell (x64)");
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm());
            }
        }
    }
}
