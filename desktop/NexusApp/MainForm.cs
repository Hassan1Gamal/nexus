using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ProjectNexus.Desktop
{
    internal sealed class MainForm : Form
    {
        private const int NEXUS_PORT = 3780;
        private const int HOTKEY_PIP_ID = 0x4E58;          // Ctrl+Shift+P
        private const int HOTKEY_EXIT_FS_ID = 0x4E59;      // Ctrl+Shift+F
        private const int HOTKEY_CLOSE_REMOTE_ID = 0x4E5A; // Ctrl+Shift+X
        private static readonly Color ObsidianBg = Color.FromArgb(10, 10, 12);

        private readonly BackendManager _backend;
        private readonly WebView2 _webView;
        private readonly Panel _splashPanel;
        private readonly Label _splashTitle;
        private readonly Label _splashStatus;
        private readonly NotifyIcon _trayIcon;
        private readonly ContextMenuStrip _trayMenu;
        private readonly ToolStripMenuItem _pipMenuItem;

        private bool _isPipMode;
        private bool _isExiting;
        private bool _trayHintShown;
        private bool _webViewReady;
        private Rectangle _savedBounds;
        private FormWindowState _savedWindowState;

        public MainForm()
        {
            _backend = new BackendManager(NEXUS_PORT);

            // Base Window Chrome & Obsidian Matte Aesthetics
            Text = "Nexus";
            BackColor = ObsidianBg;
            ForeColor = Color.FromArgb(240, 242, 246);
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(1380, 860);
            MinimumSize = new Size(420, 280);
            KeyPreview = true;
            AllowDrop = true;

            Icon appIcon = LoadAppIcon();
            if (appIcon != null)
            {
                Icon = appIcon;
            }

            // Embedded Edge WebView2 Control
            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.BackColor = ObsidianBg;
            _webView.DefaultBackgroundColor = Color.FromArgb(255, 10, 10, 12);
            _webView.AllowExternalDrop = true;
            _webView.Visible = false;

            // Sleek Obsidian Splash Overlay (zero white flash while Node backend boots)
            _splashPanel = new Panel();
            _splashPanel.Dock = DockStyle.Fill;
            _splashPanel.BackColor = ObsidianBg;

            _splashTitle = new Label();
            _splashTitle.Text = "N E X U S";
            _splashTitle.Font = new Font("Segoe UI Semibold", 22f, FontStyle.Regular);
            _splashTitle.ForeColor = Color.FromArgb(244, 245, 248);
            _splashTitle.AutoSize = true;
            _splashTitle.BackColor = Color.Transparent;

            _splashStatus = new Label();
            _splashStatus.Text = "Initializing Obsidian Desktop Engine...";
            _splashStatus.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            _splashStatus.ForeColor = Color.FromArgb(132, 140, 158);
            _splashStatus.AutoSize = true;
            _splashStatus.BackColor = Color.Transparent;

            _splashPanel.Controls.Add(_splashTitle);
            _splashPanel.Controls.Add(_splashStatus);
            _splashPanel.Resize += delegate { CenterSplashLabels(); };

            Controls.Add(_webView);
            Controls.Add(_splashPanel);
            _splashPanel.BringToFront();

            // Dark-Themed System Tray Menu
            _trayMenu = new ContextMenuStrip();
            _trayMenu.Renderer = new DarkMenuRenderer();
            _trayMenu.ShowImageMargin = true;
            _trayMenu.Font = new Font("Segoe UI", 9.5f);

            ToolStripMenuItem openItem = new ToolStripMenuItem("Open Nexus");
            openItem.Font = new Font("Segoe UI Semibold", 9.5f);
            openItem.Click += delegate { RestoreFromTray(); };

            _pipMenuItem = new ToolStripMenuItem("Always-on-Top / PiP Mode   (Ctrl+Shift+P)");
            _pipMenuItem.CheckOnClick = false;
            _pipMenuItem.Click += delegate { TogglePipMode(); };

            ToolStripMenuItem exitRemoteFsItem = new ToolStripMenuItem("Exit Remote Fullscreen   (Ctrl+Shift+F)");
            exitRemoteFsItem.Click += delegate { HandleExitRemoteFullscreen(); };

            ToolStripMenuItem closeRemoteItem = new ToolStripMenuItem("Close Remote Session   (Ctrl+Shift+X)");
            closeRemoteItem.Click += async delegate { await HandleCloseRemoteSessionAsync(); };

            ToolStripMenuItem fleetMenu = new ToolStripMenuItem("Quick Connect Fleet");
            fleetMenu.DropDownItems.Add(CreateFleetItem("Server Node (Ubuntu)", "server-lab", false));
            fleetMenu.DropDownItems.Add(CreateFleetItem("Windows 7 Node (Win 7)", "fathers-laptop", true));
            fleetMenu.DropDownItems.Add(CreateFleetItem("Windows 8.1 Node (Win 8.1)", "moms-laptop", true));
            fleetMenu.DropDownItems.Add(CreateFleetItem("Linux Mint Node (Mint)", "fatmas-laptop", true));

            ToolStripMenuItem copyLanItem = new ToolStripMenuItem("Copy Mobile LAN URL (" + _backend.GetLanUrl() + ")");
            copyLanItem.Click += delegate
            {
                try
                {
                    string lanUrl = _backend.GetLanUrl();
                    Clipboard.SetText(lanUrl);
                    ShowBalloon("Nexus Mobile URL Copied", lanUrl + " ready for phone browser.");
                }
                catch { }
            };

            ToolStripMenuItem reloadItem = new ToolStripMenuItem("Reload Interface");
            reloadItem.Click += delegate { ReloadWebView(); };

            ToolStripMenuItem restartEngineItem = new ToolStripMenuItem("Restart Backend Engine");
            restartEngineItem.Click += async delegate { await RestartBackendAndReloadAsync(); };

            ToolStripMenuItem quitItem = new ToolStripMenuItem("Quit Nexus (Stop Server)");
            quitItem.Click += delegate { ExitApplication(); };

            _trayMenu.Items.Add(openItem);
            _trayMenu.Items.Add(_pipMenuItem);
            _trayMenu.Items.Add(exitRemoteFsItem);
            _trayMenu.Items.Add(closeRemoteItem);
            _trayMenu.Items.Add(new ToolStripSeparator());
            _trayMenu.Items.Add(fleetMenu);
            _trayMenu.Items.Add(copyLanItem);
            _trayMenu.Items.Add(new ToolStripSeparator());
            _trayMenu.Items.Add(reloadItem);
            _trayMenu.Items.Add(restartEngineItem);
            _trayMenu.Items.Add(new ToolStripSeparator());
            _trayMenu.Items.Add(quitItem);

            _trayIcon = new NotifyIcon();
            _trayIcon.Text = "Project Nexus · Fleet Command";
            _trayIcon.Icon = appIcon != null ? appIcon : SystemIcons.Application;
            _trayIcon.ContextMenuStrip = _trayMenu;
            _trayIcon.Visible = true;
            _trayIcon.MouseDoubleClick += delegate { RestoreFromTray(); };
            _trayIcon.MouseClick += delegate(object s, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) RestoreFromTray();
            };

            Load += MainForm_Load;
            FormClosing += MainForm_FormClosing;
            HandleCreated += delegate { NativeMethods.ApplyObsidianTitleBar(Handle); };
        }

        private ToolStripMenuItem CreateFleetItem(string label, string deviceId, bool launchNativeRemote)
        {
            ToolStripMenuItem item = new ToolStripMenuItem(label);
            item.Click += async delegate
            {
                if (launchNativeRemote)
                {
                    bool ok = await _backend.TriggerQuickConnectAsync(deviceId, false);
                    if (ok)
                    {
                        ShowBalloon("Nexus Quick Connect", "Launching remote session for " + deviceId + "...");
                    }
                    else
                    {
                        RestoreFromTray();
                        NavigateToDevice(deviceId);
                    }
                }
                else
                {
                    RestoreFromTray();
                    NavigateToDevice(deviceId);
                }
            };
            return item;
        }

        private void NavigateToDevice(string deviceId)
        {
            if (_webViewReady && _webView.CoreWebView2 != null)
            {
                _webView.CoreWebView2.Navigate(_backend.BaseUrl + "/?device=" + Uri.EscapeDataString(deviceId));
            }
        }

        private Icon LoadAppIcon()
        {
            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null) return exeIcon;
            }
            catch { }

            try
            {
                string icoPath = Path.Combine(_backend.NexusRoot, "desktop", "assets", "nexus.ico");
                if (File.Exists(icoPath))
                {
                    return new Icon(icoPath);
                }
            }
            catch { }

            return null;
        }

        private void CenterSplashLabels()
        {
            int cx = _splashPanel.ClientSize.Width / 2;
            int cy = _splashPanel.ClientSize.Height / 2;
            _splashTitle.Location = new Point(cx - (_splashTitle.Width / 2), cy - 34);
            _splashStatus.Location = new Point(cx - (_splashStatus.Width / 2), cy + 16);
        }

        private void SetSplashStatus(string text)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action<string>(SetSplashStatus), text); } catch { }
                return;
            }
            _splashStatus.Text = text;
            CenterSplashLabels();
        }

        private async void MainForm_Load(object sender, EventArgs e)
        {
            Program.LogDesktop("MainForm_Load entered");
            NativeMethods.ApplyObsidianTitleBar(Handle);
            CenterSplashLabels();

            // Register global escape & PiP hotkeys (work even when RustDesk is fullscreen or frozen)
            uint modCtrlShift = NativeMethods.MOD_CONTROL | NativeMethods.MOD_SHIFT | NativeMethods.MOD_NOREPEAT;
            bool hkPip = NativeMethods.RegisterHotKey(Handle, HOTKEY_PIP_ID, modCtrlShift, (uint)Keys.P);
            bool hkExitFs = NativeMethods.RegisterHotKey(Handle, HOTKEY_EXIT_FS_ID, modCtrlShift, (uint)Keys.F);
            bool hkClose = NativeMethods.RegisterHotKey(Handle, HOTKEY_CLOSE_REMOTE_ID, modCtrlShift, (uint)Keys.X);
            Program.LogDesktop(string.Format(
                "Global hotkeys registered: Ctrl+Shift+P={0}, Ctrl+Shift+F={1}, Ctrl+Shift+X={2}",
                hkPip, hkExitFs, hkClose));

            // Boot backend and WebView2 concurrently for ultra-fast startup
            Task<bool> backendTask = _backend.EnsureBackendRunningAsync(SetSplashStatus);
            Task webViewTask = InitializeWebViewAsync();

            await Task.WhenAll(backendTask, webViewTask);

            bool backendOk = backendTask.Result;
            if (_webViewReady && _webView.CoreWebView2 != null)
            {
                if (backendOk)
                {
                    SetSplashStatus("Opening Nexus Workspace...");
                    _webView.CoreWebView2.Navigate(_backend.BaseUrl);
                }
                else
                {
                    ShowOfflineFallbackHtml();
                }
            }
        }

        private async Task InitializeWebViewAsync()
        {
            try
            {
                string userDataFolder = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "ProjectNexus",
                    "WebView2"
                );
                Directory.CreateDirectory(userDataFolder);

                CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions(
                    "--enable-gpu-rasterization --enable-zero-copy --disable-features=msWebOOUI"
                );
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
                await _webView.EnsureCoreWebView2Async(env);

                CoreWebView2 core = _webView.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.AreBrowserAcceleratorKeysEnabled = true;

                // Open external LAN web services (Emby, MotionEye, qBittorrent, ntfy) in system browser
                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs args)
                {
                    string uri = args.Uri ?? "";
                    if (!uri.StartsWith(_backend.BaseUrl, StringComparison.OrdinalIgnoreCase))
                    {
                        args.Handled = true;
                        OpenExternalUrl(uri);
                    }
                };

                core.PermissionRequested += delegate(object s, CoreWebView2PermissionRequestedEventArgs args)
                {
                    if ((args.Uri ?? "").StartsWith(_backend.BaseUrl, StringComparison.OrdinalIgnoreCase))
                    {
                        args.State = CoreWebView2PermissionState.Allow;
                    }
                };

                core.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (!_webView.Visible)
                    {
                        _webView.Visible = true;
                        _splashPanel.Visible = false;
                    }
                };

                // In-WebView shortcut fallbacks via WinForms KeyDown (global hotkeys also handle them)
                _webView.KeyDown += async delegate(object s, KeyEventArgs args)
                {
                    if (args.Control && args.Shift)
                    {
                        if (args.KeyCode == Keys.P)
                        {
                            args.Handled = true;
                            args.SuppressKeyPress = true;
                            TogglePipMode();
                        }
                        else if (args.KeyCode == Keys.F)
                        {
                            args.Handled = true;
                            args.SuppressKeyPress = true;
                            HandleExitRemoteFullscreen();
                        }
                        else if (args.KeyCode == Keys.X)
                        {
                            args.Handled = true;
                            args.SuppressKeyPress = true;
                            await HandleCloseRemoteSessionAsync();
                        }
                    }
                };

                _webViewReady = true;
                Program.LogDesktop("WebView2 initialized cleanly: " + env.BrowserVersionString);
            }
            catch (Exception ex)
            {
                Program.LogDesktop("WebView2 init error: " + ex);
                SetSplashStatus("WebView2 init error: " + ex.Message);
            }
        }

        private void ShowOfflineFallbackHtml()
        {
            if (!_webViewReady || _webView.CoreWebView2 == null) return;

            string html =
                "<!doctype html><html><head><meta charset='utf-8'><style>" +
                "body{margin:0;background:#0A0A0C;color:#E4E4E7;font-family:'Segoe UI',sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center}" +
                ".box{max-width:460px;padding:32px;border:1px solid #24252E;border-radius:16px;background:#111216}" +
                "h1{margin:0 0 8px;font-size:20px;letter-spacing:0.18em;font-weight:600}" +
                "p{color:#9CA3AF;font-size:13px;line-height:1.6}" +
                "button{margin-top:16px;padding:10px 20px;border-radius:10px;border:1px solid #38BDF8;background:#0EA5E922;color:#38BDF8;cursor:pointer;font-weight:600}" +
                "</style></head><body><div class='box'><h1>NEXUS</h1>" +
                "<p>The local Nexus backend on <code>http://localhost:3780</code> is not responding yet.<br/>Check <code>" +
                _backend.LogPath.Replace("\\", "\\\\") +
                "</code> or retry once the server is built.</p>" +
                "<button onclick=\"location.href='" + _backend.BaseUrl + "'\">Retry Connection</button></div></body></html>";

            _webView.CoreWebView2.NavigateToString(html);
            _webView.Visible = true;
            _splashPanel.Visible = false;
        }

        private static void OpenExternalUrl(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(url);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch { }
        }

        private void TogglePipMode()
        {
            if (!Visible || WindowState == FormWindowState.Minimized)
            {
                RestoreFromTray();
            }

            if (!_isPipMode)
            {
                _savedWindowState = WindowState;
                _savedBounds = (WindowState == FormWindowState.Normal) ? Bounds : RestoreBounds;

                WindowState = FormWindowState.Normal;
                TopMost = true;

                Rectangle work = Screen.FromControl(this).WorkingArea;
                int pipW = 480;
                int pipH = 340;
                Bounds = new Rectangle(
                    work.Right - pipW - 18,
                    work.Bottom - pipH - 18,
                    pipW,
                    pipH
                );

                Text = "Nexus · PiP Always-on-Top (Ctrl+Shift+P)";
                _isPipMode = true;
                _pipMenuItem.Checked = true;
            }
            else
            {
                TopMost = false;
                if (_savedBounds.Width >= MinimumSize.Width && _savedBounds.Height >= MinimumSize.Height)
                {
                    Bounds = _savedBounds;
                }
                else
                {
                    Size = new Size(1380, 860);
                    CenterToScreen();
                }

                if (_savedWindowState == FormWindowState.Maximized)
                {
                    WindowState = FormWindowState.Maximized;
                }

                Text = "Nexus";
                _isPipMode = false;
                _pipMenuItem.Checked = false;
            }
        }

        private void RestoreFromTray()
        {
            Show();
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            ShowInTaskbar = true;
            Activate();
            NativeMethods.ShowWindow(Handle, NativeMethods.SW_RESTORE);
            NativeMethods.SetForegroundWindow(Handle);
        }

        private void ReloadWebView()
        {
            if (_webViewReady && _webView.CoreWebView2 != null)
            {
                string current = _webView.CoreWebView2.Source ?? "";
                if (current.StartsWith(_backend.BaseUrl, StringComparison.OrdinalIgnoreCase))
                {
                    _webView.CoreWebView2.Reload();
                }
                else
                {
                    _webView.CoreWebView2.Navigate(_backend.BaseUrl);
                }
            }
        }

        private async Task RestartBackendAndReloadAsync()
        {
            _webView.Visible = false;
            _splashPanel.Visible = true;
            _splashPanel.BringToFront();
            SetSplashStatus("Restarting Nexus Engine...");

            _backend.StopBackend(true);
            await Task.Delay(350);

            bool ok = await _backend.EnsureBackendRunningAsync(SetSplashStatus);
            if (_webViewReady && _webView.CoreWebView2 != null)
            {
                if (ok) _webView.CoreWebView2.Navigate(_backend.BaseUrl);
                else ShowOfflineFallbackHtml();
            }
        }

        private void ShowBalloon(string title, string message)
        {
            try
            {
                _trayIcon.BalloonTipTitle = title;
                _trayIcon.BalloonTipText = message;
                _trayIcon.BalloonTipIcon = ToolTipIcon.None;
                _trayIcon.ShowBalloonTip(2500);
            }
            catch { }
        }

        private void HandleExitRemoteFullscreen()
        {
            RustDeskActionResult res = RustDeskController.ToggleOrExitFullscreen();
            if (!res.Found)
            {
                RestoreFromTray();
                ShowBalloon("Nexus Remote Control", res.Message);
            }
            else if (res.ExitedFullscreen)
            {
                ShowBalloon("Exited Remote Fullscreen", res.Message);
            }
        }

        private async Task HandleCloseRemoteSessionAsync()
        {
            RustDeskActionResult res = await RustDeskController.EmergencyCloseSessionsAsync();
            RestoreFromTray();
            ShowBalloon("Nexus Remote Session", res.Message);
        }

        private void UnregisterAllHotkeys()
        {
            try { NativeMethods.UnregisterHotKey(Handle, HOTKEY_PIP_ID); } catch { }
            try { NativeMethods.UnregisterHotKey(Handle, HOTKEY_EXIT_FS_ID); } catch { }
            try { NativeMethods.UnregisterHotKey(Handle, HOTKEY_CLOSE_REMOTE_ID); } catch { }
        }

        private void ExitApplication()
        {
            _isExiting = true;
            UnregisterAllHotkeys();

            try
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
            }
            catch { }

            // Cleanly stop backend when exiting from tray
            _backend.StopBackend(true);
            _backend.Dispose();

            Close();
            Application.Exit();
        }

        private void MainForm_FormClosing(object sender, FormClosingEventArgs e)
        {
            if (!_isExiting && e.CloseReason == CloseReason.UserClosing)
            {
                // Minimize cleanly to System Tray instead of killing the session
                e.Cancel = true;
                Hide();
                ShowInTaskbar = false;
                if (!_trayHintShown)
                {
                    _trayHintShown = true;
                    ShowBalloon("Nexus minimized to Tray", "Click the Nexus icon to restore, or press Ctrl+Shift+P for PiP.");
                }
                return;
            }

            UnregisterAllHotkeys();
            try { _trayIcon.Visible = false; } catch { }
            _backend.Dispose();
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == (Keys.Control | Keys.Shift | Keys.P))
            {
                TogglePipMode();
                return true;
            }
            if (keyData == (Keys.Control | Keys.Shift | Keys.F))
            {
                HandleExitRemoteFullscreen();
                return true;
            }
            if (keyData == (Keys.Control | Keys.Shift | Keys.X))
            {
                BeginInvoke(new Action(async delegate { await HandleCloseRemoteSessionAsync(); }));
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == HOTKEY_PIP_ID)
                {
                    TogglePipMode();
                    return;
                }
                if (id == HOTKEY_EXIT_FS_ID)
                {
                    HandleExitRemoteFullscreen();
                    return;
                }
                if (id == HOTKEY_CLOSE_REMOTE_ID)
                {
                    BeginInvoke(new Action(async delegate { await HandleCloseRemoteSessionAsync(); }));
                    return;
                }
            }

            if (m.Msg == NativeMethods.WM_NEXUS_SHOW)
            {
                RestoreFromTray();
                return;
            }

            if (m.Msg == NativeMethods.WM_NEXUS_EXIT_FS)
            {
                HandleExitRemoteFullscreen();
                return;
            }

            if (m.Msg == NativeMethods.WM_NEXUS_CLOSE_REMOTE)
            {
                BeginInvoke(new Action(async delegate { await HandleCloseRemoteSessionAsync(); }));
                return;
            }

            base.WndProc(ref m);
        }
    }
}
