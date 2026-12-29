using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ProjectNexus.Desktop
{
    internal sealed class RustDeskWindowInfo
    {
        public IntPtr Handle;
        public uint ProcessId;
        public string Title;
        public NativeMethods.RECT Rect;
    }

    internal sealed class RustDeskActionResult
    {
        public bool Found;
        public string Message;
        public bool ExitedFullscreen;
        public int AffectedCount;
    }

    /// <summary>
    /// Non-blocking Win32 controller for active RustDesk remote session windows.
    /// Uses SWP_ASYNCWINDOWPOS and PostMessage so Nexus never hangs even if RustDesk is frozen.
    /// </summary>
    internal static class RustDeskController
    {
        private static readonly Dictionary<IntPtr, Rectangle> SavedWindowBounds = new Dictionary<IntPtr, Rectangle>();

        public static List<RustDeskWindowInfo> FindRemoteSessionWindows()
        {
            List<RustDeskWindowInfo> remoteWindows = new List<RustDeskWindowInfo>();
            List<RustDeskWindowInfo> fallbackWindows = new List<RustDeskWindowInfo>();

            NativeMethods.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                if (!NativeMethods.IsWindowVisible(hwnd)) return true;

                uint pid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
                if (pid == 0) return true;

                string procName = GetProcessNameSafe(pid);
                if (!string.Equals(procName, "rustdesk", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                NativeMethods.RECT rect;
                if (!NativeMethods.GetWindowRect(hwnd, out rect)) return true;
                int width = rect.Right - rect.Left;
                int height = rect.Bottom - rect.Top;
                if (width < 200 || height < 150) return true;

                string title = GetWindowTitleSafe(hwnd);
                RustDeskWindowInfo info = new RustDeskWindowInfo();
                info.Handle = hwnd;
                info.ProcessId = pid;
                info.Title = title;
                info.Rect = rect;

                if (title.IndexOf("Remote Desktop", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    remoteWindows.Add(info);
                }
                else
                {
                    fallbackWindows.Add(info);
                }

                return true;
            }, IntPtr.Zero);

            return remoteWindows.Count > 0 ? remoteWindows : fallbackWindows;
        }

        private static RustDeskWindowInfo SelectPrimaryWindow(List<RustDeskWindowInfo> windows)
        {
            if (windows == null || windows.Count == 0) return null;

            IntPtr fg = NativeMethods.GetForegroundWindow();
            foreach (RustDeskWindowInfo w in windows)
            {
                if (w.Handle == fg) return w;
            }

            // Pick largest visible window
            RustDeskWindowInfo best = windows[0];
            long bestArea = (long)(best.Rect.Right - best.Rect.Left) * (best.Rect.Bottom - best.Rect.Top);
            for (int i = 1; i < windows.Count; i++)
            {
                long area = (long)(windows[i].Rect.Right - windows[i].Rect.Left) * (windows[i].Rect.Bottom - windows[i].Rect.Top);
                if (area > bestArea)
                {
                    best = windows[i];
                    bestArea = area;
                }
            }
            return best;
        }

        public static bool IsWindowFullscreen(IntPtr hwnd, NativeMethods.RECT rect)
        {
            uint style = unchecked((uint)NativeMethods.GetWindowLong(hwnd, NativeMethods.GWL_STYLE));
            bool hasCaption = (style & NativeMethods.WS_CAPTION) == NativeMethods.WS_CAPTION;
            Screen scr = Screen.FromHandle(hwnd);
            Rectangle bounds = scr.Bounds;

            int w = rect.Right - rect.Left;
            int h = rect.Bottom - rect.Top;
            bool coversMonitor = (w >= bounds.Width - 4) && (h >= bounds.Height - 4);

            return (!hasCaption) || coversMonitor;
        }

        /// <summary>
        /// Ctrl+Shift+F: Exits Fullscreen on the active RustDesk remote session (restoring titlebar,
        /// borders, close button, and resizable window), or toggles back into clean Fullscreen if windowed.
        /// Works even if the remote desktop window is frozen.
        /// </summary>
        public static RustDeskActionResult ToggleOrExitFullscreen()
        {
            RustDeskActionResult res = new RustDeskActionResult();
            List<RustDeskWindowInfo> windows = FindRemoteSessionWindows();
            RustDeskWindowInfo target = SelectPrimaryWindow(windows);

            if (target == null)
            {
                res.Found = false;
                res.Message = "No active RustDesk remote window found.";
                return res;
            }

            res.Found = true;
            res.AffectedCount = 1;
            IntPtr hwnd = target.Handle;
            Screen scr = Screen.FromHandle(hwnd);
            Rectangle work = scr.WorkingArea;
            Rectangle full = scr.Bounds;

            bool isFs = IsWindowFullscreen(hwnd, target.Rect);
            uint style = unchecked((uint)NativeMethods.GetWindowLong(hwnd, NativeMethods.GWL_STYLE));

            if (isFs)
            {
                // Restore standard resizable window chrome with titlebar & close button
                uint newStyle = (style & ~NativeMethods.WS_POPUP) | NativeMethods.WS_OVERLAPPEDWINDOW | NativeMethods.WS_VISIBLE;
                NativeMethods.SetWindowLong(hwnd, NativeMethods.GWL_STYLE, unchecked((int)newStyle));

                Rectangle restoreRect;
                if (!SavedWindowBounds.TryGetValue(hwnd, out restoreRect) ||
                    restoreRect.Width < 400 || restoreRect.Height < 260)
                {
                    int w = Math.Max(800, (int)(work.Width * 0.84));
                    int h = Math.Max(520, (int)(work.Height * 0.84));
                    int x = work.Left + (work.Width - w) / 2;
                    int y = work.Top + (work.Height - h) / 2;
                    restoreRect = new Rectangle(x, y, w, h);
                }

                NativeMethods.ShowWindowAsync(hwnd, NativeMethods.SW_RESTORE);
                NativeMethods.SetWindowPos(
                    hwnd,
                    NativeMethods.HWND_NOTOPMOST,
                    restoreRect.Left,
                    restoreRect.Top,
                    restoreRect.Width,
                    restoreRect.Height,
                    NativeMethods.SWP_FRAMECHANGED | NativeMethods.SWP_SHOWWINDOW | NativeMethods.SWP_ASYNCWINDOWPOS
                );

                res.ExitedFullscreen = true;
                res.Message = string.Format("Restored RustDesk to windowed mode ({0}x{1}).", restoreRect.Width, restoreRect.Height);
                Program.LogDesktop("Ctrl+Shift+F: Exited fullscreen for hwnd=" + hwnd + " title='" + target.Title + "'");
            }
            else
            {
                // Save current normal bounds and enter clean borderless fullscreen
                SavedWindowBounds[hwnd] = new Rectangle(
                    target.Rect.Left,
                    target.Rect.Top,
                    target.Rect.Right - target.Rect.Left,
                    target.Rect.Bottom - target.Rect.Top
                );

                uint newStyle = (style & ~NativeMethods.WS_OVERLAPPEDWINDOW) | NativeMethods.WS_POPUP | NativeMethods.WS_VISIBLE;
                NativeMethods.SetWindowLong(hwnd, NativeMethods.GWL_STYLE, unchecked((int)newStyle));
                NativeMethods.SetWindowPos(
                    hwnd,
                    NativeMethods.HWND_TOP,
                    full.Left,
                    full.Top,
                    full.Width,
                    full.Height,
                    NativeMethods.SWP_FRAMECHANGED | NativeMethods.SWP_SHOWWINDOW | NativeMethods.SWP_ASYNCWINDOWPOS
                );

                res.ExitedFullscreen = false;
                res.Message = string.Format("Entered fullscreen for RustDesk ({0}x{1}). Press Ctrl+Shift+F to exit.", full.Width, full.Height);
                Program.LogDesktop("Ctrl+Shift+F: Entered fullscreen for hwnd=" + hwnd + " title='" + target.Title + "'");
            }

            return res;
        }

        /// <summary>
        /// Ctrl+Shift+X: Emergency close all active RustDesk remote session windows.
        /// Sends WM_CLOSE asynchronously, then force-terminates any frozen session PID after 700ms.
        /// </summary>
        public static async Task<RustDeskActionResult> EmergencyCloseSessionsAsync()
        {
            RustDeskActionResult res = new RustDeskActionResult();
            List<RustDeskWindowInfo> windows = FindRemoteSessionWindows();
            if (windows.Count == 0)
            {
                res.Found = false;
                res.Message = "No active RustDesk remote session to close.";
                return res;
            }

            res.Found = true;
            res.AffectedCount = windows.Count;

            HashSet<uint> sessionPids = new HashSet<uint>();
            foreach (RustDeskWindowInfo w in windows)
            {
                sessionPids.Add(w.ProcessId);
                SavedWindowBounds.Remove(w.Handle);
                NativeMethods.PostMessage(w.Handle, NativeMethods.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                Program.LogDesktop("Ctrl+Shift+X: Posted WM_CLOSE to hwnd=" + w.Handle + " pid=" + w.ProcessId + " title='" + w.Title + "'");
            }

            // Wait briefly for graceful close; if a frozen session window didn't close, force-kill its PID
            await Task.Delay(700).ConfigureAwait(false);

            List<RustDeskWindowInfo> remaining = FindRemoteSessionWindows();
            int forcedKills = 0;
            foreach (RustDeskWindowInfo w in remaining)
            {
                if (sessionPids.Contains(w.ProcessId))
                {
                    try
                    {
                        Process p = Process.GetProcessById((int)w.ProcessId);
                        if (!p.HasExited)
                        {
                            p.Kill();
                            forcedKills++;
                            Program.LogDesktop("Ctrl+Shift+X: Force-killed frozen RustDesk PID=" + w.ProcessId);
                        }
                    }
                    catch { }
                }
            }

            res.Message = forcedKills > 0
                ? string.Format("Closed {0} RustDesk session(s) ({1} force-terminated).", windows.Count, forcedKills)
                : string.Format("Closed {0} RustDesk session(s) cleanly.", windows.Count);
            return res;
        }

        private static string GetProcessNameSafe(uint pid)
        {
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    return p.ProcessName ?? "";
                }
            }
            catch
            {
                return "";
            }
        }

        private static string GetWindowTitleSafe(IntPtr hwnd)
        {
            try
            {
                int len = NativeMethods.GetWindowTextLength(hwnd);
                if (len <= 0) return "";
                StringBuilder sb = new StringBuilder(len + 1);
                NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
                return sb.ToString();
            }
            catch
            {
                return "";
            }
        }
    }
}
