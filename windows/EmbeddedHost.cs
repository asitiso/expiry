using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

internal sealed class EmbeddedHost
{
    internal const string Argument = "--embedded";
    internal const int ChildStyle = 0x40000000;
    internal const int PopupStyle = unchecked((int)0x80000000);
    private const uint NoZOrder = 0x0004;
    private const uint NoActivate = 0x0010;
    private const uint FrameChanged = 0x0020;
    private const int StandardInputHandle = -10;

    internal readonly IntPtr Parent;
    private readonly uint parentProcess;

    private EmbeddedHost(IntPtr parent, uint parentProcess)
    {
        Parent = parent;
        this.parentProcess = parentProcess;
    }

    internal static EmbeddedHost Parse(string[] arguments)
    {
        long handle;
        uint process;
        if (arguments.Length != 3 || arguments[0] != Argument
            || !long.TryParse(arguments[1], NumberStyles.None, CultureInfo.InvariantCulture, out handle) || handle <= 0
            || !uint.TryParse(arguments[2], NumberStyles.None, CultureInfo.InvariantCulture, out process) || process == 0)
        {
            return null;
        }
        var embedded = new EmbeddedHost(new IntPtr(handle), process);
        return embedded.ParentIsAlive() ? embedded : null;
    }

    internal void ApplyParentDpiContext()
    {
        try
        {
            IntPtr context = GetWindowDpiAwarenessContext(Parent);
            if (context != IntPtr.Zero)
            {
                SetThreadDpiAwarenessContext(context);
            }
        }
        catch (EntryPointNotFoundException)
        {
            // Windows versions before these DPI APIs use the application's manifest settings.
        }
    }

    internal void Run(ExpiryWindow window, ApplicationContext context, EventWaitHandle activate)
    {
        IntPtr child = window.Handle;
        if (!ParentIsAlive())
        {
            Fail("invalid-parent", 2);
            return;
        }
        SetParent(child, Parent);
        if (GetParent(child) != Parent || !FitToParent(child, true))
        {
            Fail("embed-failed", 4);
            return;
        }

        using (var bounds = new System.Windows.Forms.Timer { Interval = 150 })
        {
            bounds.Tick += (sender, args) => {
                if (!window.IsHandleCreated || !ParentIsAlive() || GetParent(child) != Parent || !FitToParent(child, false))
                {
                    Close(window, context);
                }
            };
            window.Show();
            Send("expiry-embedded-ready", ",\"hwnd\":" + child.ToInt64().ToString(CultureInfo.InvariantCulture));
            var input = new Thread(() => ListenForClose(window, context)) { IsBackground = true };
            input.Start();
            RegisteredWaitHandle registration = ThreadPool.RegisterWaitForSingleObject(activate,
                (state, timedOut) => Send("expiry-embedded-activate"), null, Timeout.Infinite, false);
            try
            {
                bounds.Start();
                Application.Run(context);
            }
            finally
            {
                registration.Unregister(null);
            }
        }
    }

    internal static void Send(string type, string fields = "")
    {
        try
        {
            Console.WriteLine("{\"type\":\"" + type + "\"" + fields + "}");
            Console.Out.Flush();
        }
        catch (IOException error)
        {
            Debug.WriteLine(error);
        }
    }

    internal static void Fail(string code, int exitCode)
    {
        Send("expiry-embedded-error", ",\"code\":\"" + code + "\"");
        Environment.ExitCode = exitCode;
    }

    private bool ParentIsAlive()
    {
        uint owner;
        return GetWindowThreadProcessId(Parent, out owner) != 0 && owner == parentProcess;
    }

    private bool FitToParent(IntPtr child, bool first)
    {
        Rect target;
        Rect current;
        if (!GetClientRect(Parent, out target) || !GetClientRect(child, out current))
        {
            return false;
        }
        if (!first && target.Right == current.Right && target.Bottom == current.Bottom)
        {
            return true;
        }
        uint flags = NoActivate | NoZOrder | (first ? FrameChanged : 0);
        return SetWindowPos(child, IntPtr.Zero, 0, 0, target.Right, target.Bottom, flags);
    }

    private static void Close(ExpiryWindow window, ApplicationContext context)
    {
        if (!window.IsDisposed)
        {
            window.Close();
        }
        context.ExitThread();
    }

    private static void ListenForClose(ExpiryWindow window, ApplicationContext context)
    {
        try
        {
            // Read the Qt process pipe directly. The .NET Framework console stream can wait
            // indefinitely for console input even when this GUI process received a pipe.
            using (var handle = new SafeFileHandle(GetStdHandle(StandardInputHandle), false))
            {
                if (handle.IsInvalid)
                {
                    return;
                }
                using (var stream = new FileStream(handle, FileAccess.Read))
                using (var input = new StreamReader(stream, Encoding.UTF8))
                {
                    string line;
                    while ((line = input.ReadLine()) != null)
                    {
                        if (IsCloseRequest(line))
                        {
                            window.BeginInvoke(new Action(() => Close(window, context)));
                            return;
                        }
                    }
                }
            }
        }
        catch (IOException error)
        {
            Debug.WriteLine(error);
        }
        catch (InvalidOperationException error)
        {
            Debug.WriteLine(error);
        }
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int handle);

    private static bool IsCloseRequest(string line)
    {
        if (line.Length > 128)
        {
            return false;
        }
        try
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = 128, RecursionLimit = 3 };
            var fields = serializer.DeserializeObject(line) as IDictionary<string, object>;
            object type;
            return fields != null && fields.Count == 1 && fields.TryGetValue("type", out type)
                && (type as string) == "close";
        }
        catch (ArgumentException)
        {
            return false;
        }
        catch (InvalidOperationException)
        {
            return false;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        internal int Left;
        internal int Top;
        internal int Right;
        internal int Bottom;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetParent(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr SetParent(IntPtr window, IntPtr parent);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    [DllImport("user32.dll")]
    private static extern bool GetClientRect(IntPtr window, out Rect rect);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
}
