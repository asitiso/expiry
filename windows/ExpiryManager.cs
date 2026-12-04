using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Media;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("약국 유효기간 관리")]
[assembly: AssemblyProduct("약국 유효기간 관리")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new ExpiryWindow())
        {
            Application.Run(window);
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
    private MemoryStream tone;
    private ulong? navigationId;
    private FormWindowState restoreState = FormWindowState.Normal;

    internal ExpiryWindow()
    {
        Text = "약국 유효기간 관리";
        Size = new Size(1320, 900);
        MinimumSize = new Size(720, 540);
        StartPosition = FormStartPosition.CenterScreen;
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

        statusPanel.Controls.Add(status);
        statusPanel.Controls.Add(retry);
        statusPanel.Controls.Add(runtimeLink);
        Controls.Add(webView);
        Controls.Add(statusPanel);

        Shown += OpenDashboard;
        retry.Click += OpenDashboard;
        runtimeLink.LinkClicked += OpenRuntimeDownload;
        ShowStatus("유효기간 관리 화면을 여는 중입니다…");
    }

    private async void OpenDashboard(object sender, EventArgs args)
    {
        ShowStatus("유효기간 관리 화면을 여는 중입니다…");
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
            }
            webView.CoreWebView2.Navigate(HostPolicy.DashboardUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (!IsDisposed)
            {
                ShowStatus("Microsoft Edge WebView2 Runtime을 설치한 다음 다시 시도해 주세요.", true, true);
            }
        }
        catch (Exception error)
        {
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
        core.WebMessageReceived += ReceiveAlert;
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
            navigationId = args.NavigationId;
            return;
        }
        args.Cancel = true;
        if (args.IsRedirected && args.NavigationId == navigationId)
        {
            navigationId = null;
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
        var core = (CoreWebView2)sender;
        if (args.IsSuccess && args.HttpStatusCode < 400 && HostPolicy.AllowsDocument(core.Source))
        {
            statusPanel.Visible = false;
            webView.Visible = true;
            webView.Focus();
        }
        else
        {
            ShowStatus("유효기간 관리 화면을 열 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.", true);
        }
    }

    private void ReceiveAlert(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        var core = (CoreWebView2)sender;
        string sound;
        double volume;
        if (!HostPolicy.AllowsDocument(core.Source)
            || !HostPolicy.TryReadAlert(args.Source, args.WebMessageAsJson, out sound, out volume)
            || volume == 0)
        {
            return;
        }

        try
        {
            player.Stop();
            if (tone != null)
            {
                tone.Dispose();
            }
            tone = new MemoryStream(AlertTones.CreateWave(sound, volume));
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
            trayIcon.Dispose();
            trayMenu.Dispose();
            player.Dispose();
            localCatalog.Dispose();
            if (tone != null)
            {
                tone.Dispose();
            }
        }
        base.Dispose(disposing);
    }
}
