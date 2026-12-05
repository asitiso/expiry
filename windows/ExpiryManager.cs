using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Media;
using System.Reflection;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("약국 유효기간 관리")]
[assembly: AssemblyProduct("약국 유효기간 관리")]
[assembly: AssemblyVersion("1.0.6.0")]

internal static class Program
{
    [STAThread]
    private static void Main(string[] arguments)
    {
        EmbeddedHost embedded = null;
        if (Array.IndexOf(arguments, EmbeddedHost.Argument) >= 0)
        {
            embedded = EmbeddedHost.Parse(arguments);
            if (embedded == null)
            {
                EmbeddedHost.Fail("invalid-parent", 2);
                return;
            }
        }
        bool launchInTray = Array.IndexOf(arguments, DesktopStartup.Argument) >= 0;
        string instanceId;
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
        {
            instanceId = @"Local\ExpiryManager-" + identity.User.Value;
        }
        using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, instanceId + "-Show"))
        using (var instance = new Mutex(false, instanceId))
        {
            bool ownsMutex;
            try
            {
                ownsMutex = instance.WaitOne(0);
            }
            catch (AbandonedMutexException)
            {
                ownsMutex = true;
            }
            if (!ownsMutex)
            {
                if (embedded != null)
                {
                    EmbeddedHost.Fail("instance-busy", 3);
                }
                else if (!launchInTray)
                {
                    activate.Set();
                }
                return;
            }
            try
            {
                RunWindow(launchInTray, activate, embedded);
            }
            catch (Exception error)
            {
                if (embedded == null)
                {
                    throw;
                }
                Debug.WriteLine(error);
                EmbeddedHost.Fail("embed-failed", 4);
            }
            finally
            {
                instance.ReleaseMutex();
            }
        }
    }

    private static void RunWindow(bool launchInTray, EventWaitHandle activate, EmbeddedHost embedded)
    {
        if (embedded != null)
        {
            embedded.ApplyParentDpiContext();
        }
        var startup = embedded == null ? new DesktopStartup(Application.ExecutablePath) : null;
        if (!launchInTray && startup != null)
        {
            try
            {
                startup.Initialize();
            }
            catch (Exception error)
            {
                Debug.WriteLine(error);
            }
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = embedded == null ? new ExpiryWindow(startup) : new ExpiryWindow(null, embedded))
        using (var context = new ApplicationContext())
        {
            window.FormClosed += (sender, args) => context.ExitThread();
            if (embedded != null)
            {
                embedded.Run(window, context, activate);
                return;
            }
            if (launchInTray)
            {
                window.StartInTray();
            }
            else
            {
                window.Show();
            }
            RegisteredWaitHandle registration = ThreadPool.RegisterWaitForSingleObject(activate,
                (state, timedOut) => window.RequestActivation(), null, Timeout.Infinite, false);
            try
            {
                Application.Run(context);
            }
            finally
            {
                registration.Unregister(null);
            }
        }
    }
}

internal sealed class ExpiryWindow : Form
{
    private const string RuntimeDownload = "https://developer.microsoft.com/microsoft-edge/webview2/#download";
    private readonly WebView2 webView;
    private readonly FlowLayoutPanel statusPanel;
    private readonly Label status;
    private readonly Button retry;
    private readonly LinkLabel runtimeLink;
    private readonly ContextMenuStrip trayMenu;
    private readonly NotifyIcon trayIcon;
    private readonly SoundPlayer player = new SoundPlayer();
    private readonly LocalDrugCatalog localCatalog = new LocalDrugCatalog();
    private readonly System.Windows.Forms.Timer clock = new System.Windows.Forms.Timer { Interval = 30000 };
    private readonly DesktopStartup startup;
    private readonly EmbeddedHost embedded;
    private MemoryStream tone;
    private ulong? navigationId;
    private FormWindowState restoreState = FormWindowState.Normal;
    private bool dashboardOpened;
    private bool dashboardOpening;
    private bool dashboardLoadedOnce;
    private bool retryInitialDashboard;

    internal ExpiryWindow(DesktopStartup startup) : this(startup, null)
    {
    }

    internal ExpiryWindow(DesktopStartup startup, EmbeddedHost embedded)
    {
        this.startup = startup;
        this.embedded = embedded;
        Text = "약국 유효기간 관리";
        if (embedded == null)
        {
            Size = new Size(1320, 900);
            MinimumSize = new Size(720, 540);
            StartPosition = FormStartPosition.CenterScreen;
        }
        else
        {
            TopLevel = false;
            ShowInTaskbar = false;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
        }
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Malgun Gothic", 10);

        webView = new WebView2 { Dock = DockStyle.Fill, Visible = false };
        statusPanel = new FlowLayoutPanel {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.TopDown,
            WrapContents = false,
            AutoScroll = true,
            BackColor = SystemColors.Window,
            Padding = new Padding(24)
        };
        status = new Label { AutoSize = true, Margin = new Padding(0, 0, 0, 14) };
        retry = new Button { Text = "다시 시도", AutoSize = true, Margin = new Padding(0, 0, 0, 12) };
        runtimeLink = new LinkLabel { Text = "Microsoft Edge WebView2 Runtime 다운로드", AutoSize = true };

        if (embedded == null)
        {
            trayMenu = new ContextMenuStrip();
            trayMenu.Items.Add("열기", null, (sender, args) => RestoreWindow());
            trayMenu.Items.Add("종료", null, (sender, args) => Close());
            trayIcon = new NotifyIcon { Text = Text, Icon = SystemIcons.Application, ContextMenuStrip = trayMenu, Visible = true };
            trayIcon.MouseClick += (sender, args) => {
                if (args.Button == MouseButtons.Left)
                {
                    RestoreWindow();
                }
            };
        }

        statusPanel.Controls.Add(status);
        statusPanel.Controls.Add(retry);
        statusPanel.Controls.Add(runtimeLink);
        Controls.Add(webView);
        Controls.Add(statusPanel);

        Shown += StartDashboard;
        retry.Click += OpenDashboard;
        runtimeLink.LinkClicked += OpenRuntimeDownload;
        clock.Tick += OnClockTick;
        ShowStatus("유효기간 관리 화면을 여는 중입니다…");
    }

    internal void StartInTray()
    {
        CreateHandle();
        BeginInvoke(new EventHandler(StartDashboard), this, EventArgs.Empty);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams parameters = base.CreateParams;
            if (embedded != null)
            {
                parameters.Parent = embedded.Parent;
                parameters.Style = (parameters.Style | EmbeddedHost.ChildStyle) & ~EmbeddedHost.PopupStyle;
            }
            return parameters;
        }
    }

    internal void RequestActivation()
    {
        try
        {
            BeginInvoke(new Action(RestoreWindow));
        }
        catch (InvalidOperationException error)
        {
            Debug.WriteLine(error);
        }
    }

    private void StartDashboard(object sender, EventArgs args)
    {
        if (!dashboardOpened)
        {
            dashboardOpened = true;
            OpenDashboard(sender, args);
        }
    }

    private async void OpenDashboard(object sender, EventArgs args)
    {
        if (dashboardOpening)
        {
            return;
        }
        dashboardOpening = true;
        clock.Stop();
        if (!retryInitialDashboard)
        {
            ShowStatus("유효기간 관리 화면을 여는 중입니다…");
        }
        retryInitialDashboard = false;
        try
        {
            if (webView.CoreWebView2 == null)
            {
                string profile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "ExpiryManager", "WebView2");
                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, profile);
                if (IsDisposed)
                {
                    return;
                }
                await webView.EnsureCoreWebView2Async(environment);
                if (IsDisposed)
                {
                    return;
                }
                ConfigureWebView(webView.CoreWebView2);
                string release = typeof(Program).Assembly.GetName().Version.ToString();
                string releaseMarker = Path.Combine(Path.GetDirectoryName(environment.UserDataFolder), "ui-version.txt");
                if (!File.Exists(releaseMarker) || File.ReadAllText(releaseMarker) != release)
                {
                    await webView.CoreWebView2.Profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
                    if (IsDisposed)
                    {
                        return;
                    }
                    File.WriteAllText(releaseMarker, release);
                }
            }
            webView.CoreWebView2.Navigate(HostPolicy.DashboardUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            dashboardOpening = false;
            if (!IsDisposed)
            {
                ShowStatus("Microsoft Edge WebView2 Runtime을 설치한 다음 다시 시도해 주세요.", true, true);
            }
        }
        catch (Exception error)
        {
            dashboardOpening = false;
            Debug.WriteLine(error);
            if (!IsDisposed)
            {
                ShowStatus("프로그램 화면을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.", true);
            }
        }
    }

    private void ConfigureWebView(CoreWebView2 core)
    {
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsWebMessageEnabled = true;
        core.NavigationStarting += CheckNavigation;
        core.FrameNavigationStarting += (sender, args) => args.Cancel = !HostPolicy.AllowsDocument(args.Uri);
        core.NewWindowRequested += (sender, args) => args.Handled = true;
        core.NavigationCompleted += DashboardLoaded;
        core.WebMessageReceived += ReceiveMessage;
        core.AddWebResourceRequestedFilter(HostPolicy.CatalogUrlFilter, CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.Document);
        core.WebResourceRequested += ServeCatalog;
    }

    private void ServeCatalog(object sender, CoreWebView2WebResourceRequestedEventArgs args)
    {
        var core = (CoreWebView2)sender;
        string shard = HostPolicy.CatalogShard(args.Request.Uri, args.Request.Method);
        if (shard == null || !HostPolicy.AllowsDocument(core.Source))
        {
            return;
        }

        MemoryStream content = localCatalog.ReadShard(shard);
        if (content != null)
        {
            args.Response = core.Environment.CreateWebResourceResponse(content, 200, "OK",
                "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + content.Length.ToString(CultureInfo.InvariantCulture) + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "X-Expiry-Local-Catalog: 1");
        }
    }

    private void CheckNavigation(object sender, CoreWebView2NavigationStartingEventArgs args)
    {
        if (HostPolicy.AllowsDocument(args.Uri))
        {
            dashboardOpening = true;
            retryInitialDashboard = false;
            clock.Stop();
            navigationId = args.NavigationId;
            return;
        }
        args.Cancel = true;
        if (args.IsRedirected && args.NavigationId == navigationId)
        {
            navigationId = null;
            dashboardOpening = false;
            ShowStatus("유효기간 관리 화면의 주소가 변경되었습니다. 잠시 후 다시 시도해 주세요.", true);
        }
    }

    private void DashboardLoaded(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (args.NavigationId != navigationId)
        {
            return;
        }
        navigationId = null;
        dashboardOpening = false;
        var core = (CoreWebView2)sender;
        if (args.IsSuccess && args.HttpStatusCode < 400 && HostPolicy.AllowsDocument(core.Source))
        {
            dashboardLoadedOnce = true;
            statusPanel.Visible = false;
            webView.Visible = true;
            if (embedded == null && Visible)
            {
                webView.Focus();
            }
            clock.Start();
        }
        else
        {
            ShowStatus("유효기간 관리 화면을 열 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.", true);
            if (!dashboardLoadedOnce)
            {
                retryInitialDashboard = true;
                clock.Start();
            }
        }
    }

    private void OnClockTick(object sender, EventArgs args)
    {
        if (retryInitialDashboard)
        {
            OpenDashboard(sender, args);
            return;
        }
        CoreWebView2 core = webView.CoreWebView2;
        if (core != null && HostPolicy.AllowsDocument(core.Source))
        {
            core.PostWebMessageAsJson("{\"type\":\"expiry-clock\"}");
        }
    }

    private void ReceiveMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        var core = (CoreWebView2)sender;
        if (!HostPolicy.AllowsDocument(core.Source))
        {
            return;
        }
        HostMessage message = HostPolicy.ReadMessage(args.Source, args.WebMessageAsJson);
        if (message == null)
        {
            return;
        }
        switch (message.Kind)
        {
            case HostMessageKind.Alert:
                if (message.Volume > 0)
                {
                    PlayAlert(message);
                }
                break;
            case HostMessageKind.StartupGet:
                SendStartupState(core, null);
                break;
            case HostMessageKind.StopAlert:
                player.Stop();
                break;
            case HostMessageKind.StartupSet:
                SendStartupState(core, message.Enabled);
                break;
            case HostMessageKind.ShowWeekly:
                if (embedded != null)
                {
                    EmbeddedHost.Send("expiry-show-weekly");
                }
                else
                {
                    RestoreWindow();
                    if (!ContainsFocus)
                    {
                        trayIcon.ShowBalloonTip(5000, Text, "목요일 유효기간 알림이 있습니다.", ToolTipIcon.Info);
                    }
                }
                break;
        }
    }

    private void SendStartupState(CoreWebView2 core, bool? requested)
    {
        if (embedded != null)
        {
            core.PostWebMessageAsJson("{\"type\":\"expiry-startup\",\"enabled\":false,\"managedBy\":\"parent\"}");
            return;
        }
        bool failed = false;
        bool enabled = false;
        if (requested.HasValue)
        {
            try
            {
                startup.SetEnabled(requested.Value);
            }
            catch (Exception error)
            {
                failed = true;
                Debug.WriteLine(error);
            }
        }
        try
        {
            enabled = startup.IsEnabled();
        }
        catch (Exception error)
        {
            failed = true;
            Debug.WriteLine(error);
        }
        core.PostWebMessageAsJson("{\"type\":\"expiry-startup\",\"enabled\":" + (enabled ? "true" : "false")
            + (failed ? ",\"error\":true}" : "}"));
    }

    private void PlayAlert(HostMessage message)
    {
        try
        {
            player.Stop();
            if (tone != null)
            {
                tone.Dispose();
            }
            tone = new MemoryStream(AlertTones.CreateWave(message.Sound, message.Volume, message.Repeat));
            player.Stream = tone;
            player.Play();
        }
        catch (InvalidOperationException error)
        {
            Debug.WriteLine(error);
        }
        catch (TimeoutException error)
        {
            Debug.WriteLine(error);
        }
    }

    private void ShowStatus(string message, bool showRetry = false, bool showRuntimeLink = false)
    {
        status.Text = message;
        retry.Visible = showRetry;
        runtimeLink.Visible = showRuntimeLink;
        webView.Visible = false;
        statusPanel.Visible = true;
    }

    private void OpenRuntimeDownload(object sender, LinkLabelLinkClickedEventArgs args)
    {
        Process.Start(new ProcessStartInfo(RuntimeDownload) { UseShellExecute = true });
    }

    protected override void OnResize(EventArgs args)
    {
        base.OnResize(args);
        if (embedded != null)
        {
            return;
        }
        if (WindowState == FormWindowState.Minimized)
        {
            Hide();
            return;
        }
        restoreState = WindowState;
    }

    private void RestoreWindow()
    {
        FormWindowState targetState = restoreState;
        Show();
        WindowState = targetState;
        Activate();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            if (trayIcon != null)
            {
                trayIcon.Dispose();
                trayMenu.Dispose();
            }
            player.Dispose();
            localCatalog.Dispose();
            clock.Dispose();
            if (tone != null)
            {
                tone.Dispose();
            }
        }
        base.Dispose(disposing);
    }
}
