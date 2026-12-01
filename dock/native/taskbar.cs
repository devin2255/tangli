using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed class TaskbarGuard : NativeWindow, IDisposable
{
    private const uint ReadState = 4, WriteState = 10;
    private const ulong AutoHide = 1;
    private const int StartupHideTimeout = 2800, RunningHideTimeout = 950;
    private const uint SwpNoSize = 0x0001, SwpNoMove = 0x0002, SwpNoZOrder = 0x0004, SwpNoActivate = 0x0010;
    private const uint SwpHideWindow = 0x0080, SwpNoSendChanging = 0x0400, SwpAsyncWindowPos = 0x4000;
    private const string MutexName = @"Local\Tangli.Dock.TaskbarGuard";
    private static readonly string[] DesktopHosts = { "Progman", "WorkerW" };
    private readonly string journal;
    private readonly int parentPid;
    private readonly System.Windows.Forms.Timer monitor;
    private IntPtr originalShell;
    private uint explorerPid;
    private HashSet<IntPtr> taskbars;
    private IntPtr desktopIcons;
    private IntPtr shellEventHook;
    private readonly WinEvent onShow;
    private ulong before, applied;
    private bool stopping;

    [StructLayout(LayoutKind.Sequential)]
    private struct AppBarData
    {
        public uint Size;
        public IntPtr Hwnd;
        public uint CallbackMessage, Edge;
        public DesktopApi.Rect Area;
        public IntPtr Parameter;
    }

    [DllImport("shell32.dll")] private static extern UIntPtr SHAppBarMessage(uint message, ref AppBarData data);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr handle, int command);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr handle, IntPtr after, int x, int y, int width, int height, uint flags);
    private delegate void WinEvent(IntPtr hook, uint evt, IntPtr window, int obj, int child, uint thread, uint time);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr library, WinEvent callback, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);

    private TaskbarGuard(int pid, string file)
    {
        journal = file;
        parentPid = pid;
        onShow = delegate(IntPtr hook, uint evt, IntPtr window, int obj, int child, uint thread, uint time) {
            if (!stopping && obj == 0 && child == 0 &&
                (window == desktopIcons || taskbars.Contains(window)) && IsWindowVisible(window))
                ShowWindowAsync(window, 0);
        };
        CreateHandle(new CreateParams { Caption = "Tangli taskbar recovery", Style = unchecked((int)0x80000000) });
        monitor = new System.Windows.Forms.Timer { Interval = 350 };
        monitor.Tick += Check;
    }

    private static AppBarData Data(IntPtr handle)
    {
        return new AppBarData { Size = (uint)Marshal.SizeOf(typeof(AppBarData)), Hwnd = handle };
    }

    private static IntPtr Shell { get { return DesktopApi.FindWindow("Shell_TrayWnd", null); } }

    private static HashSet<IntPtr> FindTaskbars(IntPtr primary)
    {
        var windows = new HashSet<IntPtr>();
        if (primary == IntPtr.Zero) return windows;
        windows.Add(primary);
        uint explorer;
        DesktopApi.GetWindowThreadProcessId(primary, out explorer);
        if (explorer == 0) return windows;
        IntPtr secondary = IntPtr.Zero;
        while ((secondary = FindWindowEx(IntPtr.Zero, secondary, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero)
        {
            uint owner;
            DesktopApi.GetWindowThreadProcessId(secondary, out owner);
            if (owner == explorer) windows.Add(secondary);
        }
        return windows;
    }

    private static string MonitorName(IntPtr taskbar)
    {
        return Screen.FromHandle(taskbar).DeviceName;
    }

    private static string Visibility(IntPtr window)
    {
        return IsWindowVisible(window) ? "visible" : "hidden";
    }
    internal static ulong GetState()
    {
        var data = Data(Shell);
        return SHAppBarMessage(ReadState, ref data).ToUInt64();
    }

    private static void SetState(IntPtr handle, ulong value)
    {
        var data = Data(handle);
        data.Parameter = new IntPtr(unchecked((long)value));
        SHAppBarMessage(WriteState, ref data);
    }

    private static bool TakeMutex(Mutex mutex)
    {
        try { return mutex.WaitOne(0); }
        catch (AbandonedMutexException) { return true; }
    }

    internal static int Run(string[] args)
    {
        using (var mutex = new Mutex(false, MutexName))
        {
            if (!TakeMutex(mutex)) throw new InvalidOperationException("任务栏恢复助手正在运行");
            try
            {
                if (!RepairLocked(args[2])) throw new InvalidOperationException("原任务栏状态暂时无法恢复");
                using (var guard = new TaskbarGuard(Int32.Parse(args[1]), args[2]))
                {
                    guard.Start();
                    var input = new Thread(delegate()
                    {
                        string line;
                        while ((line = Console.ReadLine()) != null && line != "stop") { }
                        if (guard.Handle != IntPtr.Zero) DesktopApi.PostMessage(guard.Handle, DesktopApi.WmClose, IntPtr.Zero, IntPtr.Zero);
                    });
                    input.IsBackground = true;
                    input.Start();
                    Application.Run();
                }
                return 0;
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    internal static int Repair(string file)
    {
        using (var mutex = new Mutex(false, MutexName))
        {
            if (!TakeMutex(mutex)) return 0;
            try { return RepairLocked(file) ? 0 : 1; }
            finally { mutex.ReleaseMutex(); }
        }
    }

    private static bool RepairLocked(string file)
    {
        if (!File.Exists(file)) return true;
        string[] values = File.ReadAllLines(file);
        ulong before, applied;
        if (values.Length < 2 || !UInt64.TryParse(values[0], out before) || !UInt64.TryParse(values[1], out applied))
            return false;
        var savedTaskbars = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        for (int i = 4; i < values.Length; i++)
        {
            string[] entry = values[i].Split('\t');
            if (entry.Length != 2 || entry[0].Length == 0 || (entry[1] != "visible" && entry[1] != "hidden"))
                return false;
            savedTaskbars[entry[0]] = entry[1] == "visible";
        }
        IntPtr primary = Shell;
        if (primary == IntPtr.Zero) return false;
        if (before != applied && (GetState() & AutoHide) == (applied & AutoHide))
        {
            ulong current = GetState();
            SetState(primary, (current & ~AutoHide) | (before & AutoHide));
            if ((GetState() & AutoHide) != (before & AutoHide)) return false;
        }
        if (values.Length >= 3)
        {
            var restore = new Dictionary<IntPtr, bool>();
            if (savedTaskbars.Count == 0) restore[primary] = values[2] == "visible"; // Legacy journal.
            else
            {
                foreach (IntPtr window in FindTaskbars(primary))
                {
                    bool show;
                    if (savedTaskbars.TryGetValue(MonitorName(window), out show)) restore[window] = show;
                    else if ((before & AutoHide) == 0) restore[window] = true;
                }
            }
            foreach (var item in restore)
                if (!SetVisible(item.Key, item.Value) && DesktopApi.IsWindow(item.Key)) return false;
            if ((before & AutoHide) == 0 && restore.Values.Any(show => show))
            {
                // Explorer can apply a queued hide after it has already reported the restored state.
                for (int attempt = 0; attempt < 4; attempt++)
                {
                    Thread.Sleep(100);
                    foreach (var item in restore)
                        if (item.Value && DesktopApi.IsWindow(item.Key) && !SetVisible(item.Key, true)) return false;
                }
            }
        }
        if (values.Length >= 4)
        {
            string saved = values[3];
            if (saved == "icons-visible" || saved == "icons-hidden")
            {
                IntPtr icons = FindDesktopIcons();
                if (icons == IntPtr.Zero || !SetVisible(icons, saved == "icons-visible", DesktopIconsVisible)) return false;
            }
            // Takeovers from older versions saved only the Recycle Bin preference.
            else if (ReadBinPreference() == "1") WriteBinPreference(saved);
        }
        if (Shell != primary) return false;
        File.Delete(file);
        return true;
    }

    private static bool SetVisible(IntPtr window, bool show)
    {
        return SetVisible(window, show, IsWindowVisible);
    }

    private static bool SetVisible(IntPtr window, bool show, Func<IntPtr, bool> visible)
    {
        if (visible(window) == show) return true;
        ShowWindowAsync(window, show ? 8 : 0); // SW_SHOWNA preserves the foreground app.
        for (int i = 0; i < 12 && visible(window) != show; i++) Thread.Sleep(20);
        return visible(window) == show;
    }

    private bool HideTaskbars(int timeout, int quietPeriod = 0)
    {
        var clock = Stopwatch.StartNew();
        long hiddenSince = -1, nextRequest = 0;
        do
        {
            if (Shell != originalShell || taskbars.Any(window => !DesktopApi.IsWindow(window))) return false;
            long elapsed = clock.ElapsedMilliseconds;
            if (!taskbars.Any(IsWindowVisible))
            {
                if (hiddenSince < 0) hiddenSince = elapsed;
                if (elapsed - hiddenSince >= quietPeriod) return true;
            }
            else
            {
                hiddenSince = -1;
                if (elapsed >= nextRequest)
                {
                    // Explorer may show the taskbar again while updating the work area.
                    foreach (IntPtr window in taskbars.Where(IsWindowVisible))
                    {
                        if (nextRequest == 0 || !SetWindowPos(window, IntPtr.Zero, 0, 0, 0, 0,
                            SwpHideWindow | SwpNoSize | SwpNoMove | SwpNoZOrder | SwpNoActivate | SwpNoSendChanging | SwpAsyncWindowPos))
                            ShowWindowAsync(window, 0);
                    }
                    nextRequest = elapsed + 80;
                }
            }
            Thread.Sleep(20);
        } while (clock.ElapsedMilliseconds < timeout);
        return false;
    }

    private void Start()
    {
        originalShell = Shell;
        if (originalShell == IntPtr.Zero || !ParentAlive())
            throw new InvalidOperationException("任务栏接管需要可用的 Windows 桌面");
        taskbars = FindTaskbars(originalShell);
        desktopIcons = FindDesktopIcons();
        if (desktopIcons == IntPtr.Zero)
            throw new InvalidOperationException("Windows 桌面图标尚未就绪，请重试");
        DesktopApi.GetWindowThreadProcessId(originalShell, out explorerPid);
        if (explorerPid == 0) throw new InvalidOperationException("Windows 任务栏尚未就绪，请重试");
        before = GetState();
        applied = before | AutoHide;
        Directory.CreateDirectory(Path.GetDirectoryName(journal));
        string temporary = journal + ".tmp";
        File.WriteAllLines(temporary, new[] { before.ToString(CultureInfo.InvariantCulture), applied.ToString(CultureInfo.InvariantCulture),
            Visibility(originalShell), DesktopIconsVisible(desktopIcons) ? "icons-visible" : "icons-hidden" }
            .Concat(taskbars.Select(window => MonitorName(window) + "\t" + Visibility(window))));
        File.Move(temporary, journal);
        shellEventHook = SetWinEventHook(0x8002, 0x8002, IntPtr.Zero, onShow, explorerPid, 0, 0); // EVENT_OBJECT_SHOW
        if (!SetVisible(desktopIcons, false, DesktopIconsVisible))
            throw new InvalidOperationException("Windows 桌面图标未能隐藏，已取消接管");
        if (before != applied) SetState(originalShell, applied);
        if ((GetState() & AutoHide) == 0) throw new InvalidOperationException("Windows 未确认任务栏自动隐藏");
        if (!HideTaskbars(StartupHideTimeout, 240) || !taskbars.SetEquals(FindTaskbars(Shell)))
            throw new InvalidOperationException("Windows 任务栏仍然可见，已取消接管");
        Program.Write(new { ready = true });
        monitor.Start();
    }

    private const string DesktopIcons = @"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel";
    private const string Bin = "{645FF040-5081-101B-9F08-00AA002F954E}";

    private static string ReadBinPreference()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(DesktopIcons))
        {
            object value = key == null ? null : key.GetValue(Bin);
            if (value == null) return "missing";
            if (!(value is int)) throw new InvalidDataException("回收站图标设置格式异常");
            return ((int)value).ToString(CultureInfo.InvariantCulture);
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string name);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr window);

    private static IntPtr FindDesktopIcons()
    {
        foreach (string cls in DesktopHosts)
        {
            IntPtr host = IntPtr.Zero;
            while ((host = FindWindowEx(IntPtr.Zero, host, cls, null)) != IntPtr.Zero)
            {
                IntPtr view = FindWindowEx(host, IntPtr.Zero, "SHELLDLL_DefView", null);
                if (view == IntPtr.Zero) continue;
                IntPtr icons = FindWindowEx(view, IntPtr.Zero, "SysListView32", null);
                if (icons != IntPtr.Zero) return icons;
            }
        }
        return IntPtr.Zero;
    }

    private static bool DesktopIconsVisible(IntPtr window)
    {
        // Read the list's own WS_VISIBLE style, even while its parent is hidden.
        return (DesktopApi.GetWindowLong(window, -16) & 0x10000000) != 0;
    }

    private static void WriteBinPreference(string saved)
    {
        if (ReadBinPreference() == saved) return;
        using (var key = Registry.CurrentUser.CreateSubKey(DesktopIcons))
        {
            if (saved == "missing") key.DeleteValue(Bin, false);
            else key.SetValue(Bin, Int32.Parse(saved, CultureInfo.InvariantCulture), RegistryValueKind.DWord);
            key.Flush();
        }
        IntPtr icons = FindDesktopIcons();
        if (icons != IntPtr.Zero)
            DesktopApi.PostMessage(GetParent(icons), 0x111, new IntPtr(0x7103), IntPtr.Zero);
    }

    private bool ParentAlive()
    {
        try { using (var parent = Process.GetProcessById(parentPid)) return !parent.HasExited; }
        catch { return false; }
    }

    private void Check(object sender, EventArgs args)
    {
        IntPtr primary = Shell;
        uint owner;
        DesktopApi.GetWindowThreadProcessId(primary, out owner);
        if (!ParentAlive() || owner != explorerPid || (GetState() & AutoHide) == 0)
        {
            Stop();
            return;
        }
        if (primary != originalShell || !taskbars.SetEquals(FindTaskbars(primary)))
        {
            Program.Write(new { reconfigure = true });
            Stop();
            return;
        }
        if (!HideTaskbars(RunningHideTimeout)) { Stop(); return; }
        desktopIcons = FindDesktopIcons();
        if (desktopIcons != IntPtr.Zero && !SetVisible(desktopIcons, false, DesktopIconsVisible)) Stop();
    }

    private void Stop()
    {
        if (stopping) return;
        stopping = true;
        monitor.Stop();
        Application.ExitThread();
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == DesktopApi.WmClose) { Stop(); return; }
        base.WndProc(ref message);
    }

    public void Dispose()
    {
        monitor.Dispose();
        stopping = true;
        if (shellEventHook != IntPtr.Zero) UnhookWinEvent(shellEventHook);
        try
        {
            for (int attempt = 0; attempt < 32 && !RepairLocked(journal); attempt++) Thread.Sleep(250);
        }
        finally { DestroyHandle(); }
    }
}
