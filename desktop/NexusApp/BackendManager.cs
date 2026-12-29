using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading.Tasks;

namespace ProjectNexus.Desktop
{
    internal sealed class BackendManager : IDisposable
    {
        private readonly string _nexusRoot;
        private readonly string _serverDir;
        private readonly int _port;
        private readonly HttpClient _http;
        private readonly object _logLock = new object();
        private readonly string _logPath;

        private Process _backendProcess;
        private bool _ownsProcess;
        private bool _disposed;

        public string BaseUrl { get { return string.Format("http://localhost:{0}", _port); } }
        public string LoopbackBaseUrl { get { return string.Format("http://127.0.0.1:{0}", _port); } }
        public string HealthEndpoint { get { return LoopbackBaseUrl + "/api/health"; } }
        public string FleetEndpoint { get { return LoopbackBaseUrl + "/api/fleet"; } }
        public string NexusRoot { get { return _nexusRoot; } }
        public string ServerDir { get { return _serverDir; } }
        public string LogPath { get { return _logPath; } }
        public bool OwnsProcess { get { return _ownsProcess; } }

        public BackendManager(int port)
        {
            _port = port;
            _nexusRoot = ResolveNexusRoot();
            _serverDir = Path.Combine(_nexusRoot, "server");

            string localData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ProjectNexus",
                "logs"
            );
            Directory.CreateDirectory(localData);
            _logPath = Path.Combine(localData, "server.log");

            HttpClientHandler handler = new HttpClientHandler();
            handler.UseProxy = false;
            _http = new HttpClient(handler);
            _http.Timeout = TimeSpan.FromMilliseconds(4500);
        }

        private static string ResolveNexusRoot()
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            DirectoryInfo current = new DirectoryInfo(exeDir);
            for (int i = 0; i < 6 && current != null; i++)
            {
                if (Directory.Exists(Path.Combine(current.FullName, "server")) &&
                    Directory.Exists(Path.Combine(current.FullName, "desktop")))
                {
                    return current.FullName;
                }
                current = current.Parent;
            }

            if (Directory.Exists(@"d:\projects\nexus"))
            {
                return @"d:\projects\nexus";
            }

            return exeDir;
        }

        public string GetLanUrl()
        {
            string ip = DetectLanIpv4();
            if (string.IsNullOrEmpty(ip)) ip = "127.0.0.1";
            return string.Format("http://{0}:{1}", ip, _port);
        }

        private static string DetectLanIpv4()
        {
            try
            {
                NetworkInterface[] nics = NetworkInterface.GetAllNetworkInterfaces();
                foreach (NetworkInterface nic in nics)
                {
                    if (nic.OperationalStatus != OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    string desc = (nic.Description ?? "").ToLowerInvariant();
                    if (desc.Contains("virtual") || desc.Contains("hyper-v") || desc.Contains("tailscale") || desc.Contains("wsl"))
                    {
                        continue;
                    }

                    IPInterfaceProperties props = nic.GetIPProperties();
                    foreach (UnicastIPAddressInformation ua in props.UnicastAddresses)
                    {
                        if (ua.Address.AddressFamily == AddressFamily.InterNetwork)
                        {
                            string s = ua.Address.ToString();
                            if (s.StartsWith("192.168.") || s.StartsWith("10."))
                            {
                                return s;
                            }
                        }
                    }
                }
            }
            catch
            {
                // Ignore network enumeration issues
            }
            return "127.0.0.1";
        }

        public async Task<bool> IsHealthyAsync()
        {
            try
            {
                using (HttpResponseMessage health = await _http.GetAsync(HealthEndpoint).ConfigureAwait(false))
                {
                    if (!health.IsSuccessStatusCode) return false;
                }
                using (HttpResponseMessage fleet = await _http.GetAsync(FleetEndpoint).ConfigureAwait(false))
                {
                    return fleet.IsSuccessStatusCode;
                }
            }
            catch
            {
                return false;
            }
        }

        public async Task<bool> EnsureBackendRunningAsync(Action<string> onStatus)
        {
            if (await IsHealthyAsync().ConfigureAwait(false))
            {
                if (onStatus != null) onStatus("Connected to live Nexus Engine");
                return true;
            }

            if (!Directory.Exists(_serverDir))
            {
                if (onStatus != null) onStatus("Server directory not found: " + _serverDir);
                return false;
            }

            if (onStatus != null) onStatus("Starting Nexus Engine in production mode...");
            StartServerProcess();

            int maxAttempts = 60; // 60 * 250ms = 15 seconds
            for (int i = 0; i < maxAttempts; i++)
            {
                await Task.Delay(250).ConfigureAwait(false);

                if (await IsHealthyAsync().ConfigureAwait(false))
                {
                    if (onStatus != null) onStatus("Nexus Engine ready · " + GetLanUrl());
                    return true;
                }

                if (_backendProcess != null && _backendProcess.HasExited)
                {
                    if (onStatus != null) onStatus("Backend exited early (see server.log)");
                    return false;
                }
            }

            if (onStatus != null) onStatus("Timed out waiting for http://localhost:" + _port);
            return false;
        }

        private void StartServerProcess()
        {
            StopBackend(false);

            string nodeExe = FindNodeExecutable();
            string entryScript = ResolveServerEntryScript();

            string fileName;
            string arguments;

            if (!string.IsNullOrEmpty(entryScript))
            {
                fileName = nodeExe;
                arguments = "\"" + entryScript + "\"";
            }
            else
            {
                // Fallback to tsx CLI directly via node (no visible cmd window)
                string tsxCli = Path.Combine(_serverDir, "node_modules", "tsx", "dist", "cli.mjs");
                string tsEntry = Path.Combine(_serverDir, "src", "index.ts");
                if (File.Exists(tsxCli) && File.Exists(tsEntry))
                {
                    fileName = nodeExe;
                    arguments = string.Format("\"{0}\" \"{1}\"", tsxCli, tsEntry);
                }
                else
                {
                    // Last resort: npm run start hidden
                    fileName = "cmd.exe";
                    arguments = "/c npm run start";
                }
            }

            try
            {
                File.WriteAllText(_logPath, string.Format(
                    "[{0:yyyy-MM-dd HH:mm:ss}] Launching: {1} {2}\r\n",
                    DateTime.Now, fileName, arguments));
            }
            catch
            {
                // Ignore log init errors
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = fileName;
            psi.Arguments = arguments;
            psi.WorkingDirectory = _serverDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["NODE_ENV"] = "production";
            psi.EnvironmentVariables["NEXUS_PORT"] = _port.ToString();

            Process proc = new Process();
            proc.StartInfo = psi;
            proc.EnableRaisingEvents = true;
            proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (!string.IsNullOrEmpty(e.Data)) AppendLog("[OUT] " + e.Data);
            };
            proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
            {
                if (!string.IsNullOrEmpty(e.Data)) AppendLog("[ERR] " + e.Data);
            };

            proc.Start();
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            _backendProcess = proc;
            _ownsProcess = true;
        }

        private string ResolveServerEntryScript()
        {
            string[] candidates = new string[]
            {
                Path.Combine(_serverDir, "dist", "index.js"),
                Path.Combine(_serverDir, "dist", "server.js"),
                Path.Combine(_serverDir, "dist", "main.js"),
                Path.Combine(_serverDir, "dist", "src", "index.js"),
                Path.Combine(_serverDir, "build", "index.js")
            };

            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }

        private static string FindNodeExecutable()
        {
            string[] commonPaths = new string[]
            {
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe"
            };

            foreach (string p in commonPaths)
            {
                if (File.Exists(p)) return p;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (string dir in dirs)
            {
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch
                {
                    // Skip invalid path entries
                }
            }

            return "node.exe";
        }

        private void AppendLog(string line)
        {
            try
            {
                lock (_logLock)
                {
                    File.AppendAllText(_logPath, string.Format("[{0:HH:mm:ss}] {1}\r\n", DateTime.Now, line));
                }
            }
            catch
            {
                // Ignore logging IO errors
            }
        }

        public async Task<bool> TriggerQuickConnectAsync(string deviceId, bool pip)
        {
            try
            {
                string url = string.Format("{0}/api/devices/{1}/connect", LoopbackBaseUrl, deviceId);
                string payload = pip ? "{\"mode\":\"control\",\"pip\":true}" : "{\"mode\":\"control\",\"pip\":false}";
                using (StringContent content = new StringContent(payload, Encoding.UTF8, "application/json"))
                using (HttpResponseMessage resp = await _http.PostAsync(url, content).ConfigureAwait(false))
                {
                    return resp.IsSuccessStatusCode;
                }
            }
            catch
            {
                return false;
            }
        }

        public void StopBackend(bool forceEvenIfExternal)
        {
            if (_backendProcess != null)
            {
                try
                {
                    if (!_backendProcess.HasExited)
                    {
                        KillProcessTree(_backendProcess.Id);
                    }
                }
                catch
                {
                    // Ignore already-exited errors
                }
                finally
                {
                    try { _backendProcess.Dispose(); } catch { }
                    _backendProcess = null;
                    _ownsProcess = false;
                }
            }
            else if (forceEvenIfExternal)
            {
                StopListeningProcessOnPort(_port);
            }
        }

        private static void KillProcessTree(int pid)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("taskkill", string.Format("/PID {0} /T /F", pid));
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process killer = Process.Start(psi))
                {
                    if (killer != null) killer.WaitForExit(3000);
                }
            }
            catch
            {
                try
                {
                    Process p = Process.GetProcessById(pid);
                    p.Kill();
                }
                catch { }
            }
        }

        private static void StopListeningProcessOnPort(int port)
        {
            try
            {
                string cmd = string.Format(
                    "$c = Get-NetTCPConnection -LocalPort {0} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; " +
                    "if ($c) {{ Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }}",
                    port);
                ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -WindowStyle Hidden -Command \"" + cmd + "\"");
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process ps = Process.Start(psi))
                {
                    if (ps != null) ps.WaitForExit(3000);
                }
            }
            catch
            {
                // Best effort cleanup
            }
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            StopBackend(false);
            try { _http.Dispose(); } catch { }
        }
    }
}
