using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class DeskInput {
  const int WH_MOUSE_LL = 14;
  const int GA_ROOT = 2;
  const uint WM_MOUSEMOVE = 0x0200;
  const uint WM_LBUTTONDOWN = 0x0201;
  const uint WM_LBUTTONUP = 0x0202;
  const uint WM_RBUTTONDOWN = 0x0204;
  const uint WM_RBUTTONUP = 0x0205;
  const uint WM_MOUSEWHEEL = 0x020A;
  const uint LVM_GETITEMCOUNT = 0x1004;
  const uint LVM_GETITEMRECT = 0x100E;

  [StructLayout(LayoutKind.Sequential)]
  struct POINT { public int x; public int y; }

  [StructLayout(LayoutKind.Sequential)]
  struct RECT { public int left, top, right, bottom; }

  [StructLayout(LayoutKind.Sequential)]
  struct MSLLHOOKSTRUCT {
    public POINT pt;
    public uint mouseData;
    public uint flags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct MSG {
    public IntPtr hwnd;
    public uint message;
    public IntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public POINT pt;
  }

  delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

  [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int value);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr mod, uint tid);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG msg);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG msg);
  [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr hwnd, IntPtr id, uint ms, IntPtr fn);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT pt);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string name);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT pt);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr hwnd, IntPtr rgn, bool redraw);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr VirtualAllocEx(IntPtr proc, IntPtr addr, uint size, uint type, uint protect);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteProcessMemory(IntPtr proc, IntPtr addr, byte[] buf, uint size, out UIntPtr written);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr proc, IntPtr addr, byte[] buf, uint size, out UIntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  static IntPtr hook;
  static HookProc keep;
  static IntPtr target;
  static readonly HashSet<IntPtr> targets = new HashSet<IntPtr>();
  static readonly List<RECT> screens = new List<RECT>();
  static IntPtr listView;
  static IntPtr proc;
  static IntPtr remote;
  static RECT[] icons = new RECT[0];
  static IntPtr defHost;
  static int lastMoveTick;
  static bool overPond;
  enum Route { Idle, Shell, Tap, Pond }
  static Route left, right;
  static POINT leftStart, rightStart;
  static int leftScreen, rightScreen, dragX, dragY;
  static IntPtr iconView;
  static volatile RECT[] controls = new RECT[0];
  static readonly ConcurrentQueue<string> queue = new ConcurrentQueue<string>();

  [STAThread]
  static int Main(string[] args) {
    try { SetProcessDpiAwareness(2); } catch { }
    if (args.Length < 2) return 2;
    target = new IntPtr(long.Parse(args[0]));
    if (args.Length >= 3) {
      foreach (string item in args[2].Split(';')) {
        string[] fields = item.Split(',');
        long hwnd; int x, y, w, h;
        if (fields.Length != 5 || !long.TryParse(fields[0], out hwnd) || !int.TryParse(fields[1], out x) ||
            !int.TryParse(fields[2], out y) || !int.TryParse(fields[3], out w) || !int.TryParse(fields[4], out h) || w <= 0 || h <= 0) continue;
        targets.Add(new IntPtr(hwnd));
        screens.Add(new RECT { left = x, top = y, right = x + w, bottom = y + h });
      }
    }
    if (screens.Count == 0) return 2;
    int parentPid = int.Parse(args[1]);
    try {
      var parent = Process.GetProcessById(parentPid);
      var watcher = new Thread(() => {
        try { parent.WaitForExit(); } catch { }
        Environment.Exit(0);
      });
      watcher.IsBackground = true;
      watcher.Start();
    } catch { }
    var writer = new Thread(Writer);
    writer.IsBackground = true;
    writer.Start();
    var reader = new Thread(ReadControls);
    reader.IsBackground = true;
    reader.Start();
    SetWindowRgn(target, IntPtr.Zero, true);
    RefreshIcons();
    RECT wr;
    GetWindowRect(target, out wr);
    keep = OnMouse;
    hook = SetWindowsHookEx(WH_MOUSE_LL, keep, IntPtr.Zero, 0);
    if (hook == IntPtr.Zero) return 3;
    Emit("ready " + wr.left + " " + wr.top);
    SetTimer(IntPtr.Zero, new IntPtr(1), 700, IntPtr.Zero);
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
      if (msg.message == 0x0113) {
        RefreshIcons();
        GetWindowRect(target, out wr);
        Emit("origin " + wr.left + " " + wr.top);
        continue;
      }
      TranslateMessage(ref msg);
      DispatchMessage(ref msg);
    }
    if (hook != IntPtr.Zero) UnhookWindowsHookEx(hook);
    if (proc != IntPtr.Zero) CloseHandle(proc);
    return 0;
  }

  static void Writer() {
    while (true) {
      string line;
      bool any = false;
      while (queue.TryDequeue(out line)) {
        Console.WriteLine(line);
        any = true;
      }
      if (any) Console.Out.Flush();
      Thread.Sleep(8);
    }
  }

  static void Emit(string line) { queue.Enqueue(line); }

  static void ReadControls() {
    string line;
    while ((line = Console.ReadLine()) != null) {
      var next = new List<RECT>();
      foreach (string item in line.Split(';')) {
        string[] fields = item.Split(',');
        RECT r = new RECT();
        if (fields.Length == 4 && int.TryParse(fields[0], out r.left) && int.TryParse(fields[1], out r.top) &&
            int.TryParse(fields[2], out r.right) && int.TryParse(fields[3], out r.bottom)) next.Add(r);
      }
      controls = next.ToArray();
    }
  }

  static string ClassOf(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) return "";
    var sb = new StringBuilder(128);
    GetClassName(hwnd, sb, sb.Capacity);
    return sb.ToString();
  }

  static bool OnDesktop(IntPtr hwnd) {
    string root = ClassOf(GetAncestor(hwnd, GA_ROOT));
    bool desktopRoot = root == "Progman" || root == "WorkerW";
    // Windows 11 may put additional shell child windows above DefView.
    // Walk their ancestry instead of recognizing only the leaf class.
    for (IntPtr p = hwnd; p != IntPtr.Zero; p = GetParent(p)) {
      if (targets.Contains(p)) return true;
      string cls = ClassOf(p);
      if ((desktopRoot || root == "") && (cls == "SysListView32" || cls == "SHELLDLL_DefView")) return true;
      if (desktopRoot && (cls == "Progman" || cls == "WorkerW")) return true;
    }
    return false;
  }

  static bool OnEnum(IntPtr hwnd, IntPtr lParam) {
    string cls = ClassOf(hwnd);
    if (cls != "Progman" && cls != "WorkerW") return true;
    IntPtr def = FindWindowEx(hwnd, IntPtr.Zero, "SHELLDLL_DefView", null);
    if (def != IntPtr.Zero) defHost = hwnd;
    return true;
  }

  static IntPtr FindListView() {
    IntPtr progman = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Progman", null);
    defHost = IntPtr.Zero;
    EnumWindows(OnEnum, IntPtr.Zero);
    IntPtr parent = defHost != IntPtr.Zero ? defHost : progman;
    if (parent == IntPtr.Zero) return IntPtr.Zero;
    IntPtr def = FindWindowEx(parent, IntPtr.Zero, "SHELLDLL_DefView", null);
    if (def == IntPtr.Zero) return IntPtr.Zero;
    IntPtr lv = FindWindowEx(def, IntPtr.Zero, "SysListView32", "FolderView");
    if (lv == IntPtr.Zero) lv = FindWindowEx(def, IntPtr.Zero, "SysListView32", null);
    return lv;
  }

  static void EnsureRemote(IntPtr lv) {
    if (lv == IntPtr.Zero) return;
    if (lv != listView) {
      if (proc != IntPtr.Zero) CloseHandle(proc);
      proc = IntPtr.Zero;
      remote = IntPtr.Zero;
      listView = lv;
    }
    if (proc != IntPtr.Zero && remote != IntPtr.Zero) return;
    int pid;
    GetWindowThreadProcessId(lv, out pid);
    proc = OpenProcess(0x0008 | 0x0010 | 0x0020 | 0x0400, false, pid);
    if (proc == IntPtr.Zero) return;
    remote = VirtualAllocEx(proc, IntPtr.Zero, 32, 0x1000 | 0x2000, 0x04);
  }

  static bool ReadItemRect(int index, out RECT rect) {
    rect = new RECT();
    byte[] buf = new byte[16];
    UIntPtr wrote;
    if (!WriteProcessMemory(proc, remote, buf, 16, out wrote)) return false;
    SendMessage(listView, LVM_GETITEMRECT, new IntPtr(index), remote);
    UIntPtr read;
    if (!ReadProcessMemory(proc, remote, buf, 16, out read)) return false;
    rect.left = BitConverter.ToInt32(buf, 0);
    rect.top = BitConverter.ToInt32(buf, 4);
    rect.right = BitConverter.ToInt32(buf, 8);
    rect.bottom = BitConverter.ToInt32(buf, 12);
    if (rect.right <= rect.left || rect.bottom <= rect.top) return false;
    POINT a = new POINT { x = rect.left, y = rect.top };
    POINT b = new POINT { x = rect.right, y = rect.bottom };
    ClientToScreen(listView, ref a);
    ClientToScreen(listView, ref b);
    rect.left = a.x - 6;
    rect.top = a.y - 6;
    rect.right = b.x + 6;
    rect.bottom = b.y + 6;
    return true;
  }

  static void RefreshIcons() {
    try {
      IntPtr lv = FindListView();
      iconView = lv;
      // A hidden icon list can still report old item rectangles. They must not
      // make invisible icons block the pond's controls.
      if (lv == IntPtr.Zero || !IsWindowVisible(lv)) { icons = new RECT[0]; return; }
      EnsureRemote(lv);
      if (proc == IntPtr.Zero || remote == IntPtr.Zero) return;
      int count = (int)SendMessage(lv, LVM_GETITEMCOUNT, IntPtr.Zero, IntPtr.Zero);
      if (count < 0 || count > 400) count = 0;
      var next = new RECT[count];
      int n = 0;
      for (int i = 0; i < count; i++) {
        RECT r;
        if (ReadItemRect(i, out r)) next[n++] = r;
      }
      if (n != count) {
        var trimmed = new RECT[n];
        Array.Copy(next, trimmed, n);
        next = trimmed;
      }
      icons = next;
    } catch { }
  }

  static bool HitIcon(int x, int y) {
    return HitRect(icons, x, y);
  }

  static bool HitRect(RECT[] list, int x, int y) {
    for (int i = 0; i < list.Length; i++) {
      if (x >= list[i].left && x < list[i].right && y >= list[i].top && y < list[i].bottom) return true;
    }
    return false;
  }

  static int ScreenAt(POINT p) {
    for (int i = 0; i < screens.Count; i++) {
      RECT r = screens[i];
      if (p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom) return i;
    }
    return -1;
  }

  static void LeavePond() {
    if (overPond) { overPond = false; Emit("leave"); }
  }

  static void Button(string action, POINT p, int button) {
    Emit(action + " " + p.x + " " + p.y + " " + button);
  }

  // Decide ownership on press and keep it through release, including when the
  // cursor crosses an icon, a window or a monitor during an Explorer drag.
  static bool RouteMouse(uint msg, POINT p, int screen, bool water, bool control, bool shellVisible, bool modifier, int wheel) {
    if (left == Route.Tap && (!water || control || modifier || screen != leftScreen || msg == WM_RBUTTONDOWN ||
        Math.Abs(p.x - leftStart.x) >= dragX || Math.Abs(p.y - leftStart.y) >= dragY)) left = Route.Shell;
    if (msg == WM_LBUTTONDOWN) {
      leftStart = p; leftScreen = screen;
      if (!water || right != Route.Idle || (shellVisible && modifier)) left = Route.Shell;
      else if (control || !shellVisible) left = Route.Pond;
      else {
        left = Route.Tap;
        dragX = Math.Max(1, GetSystemMetrics(68)); // SM_CXDRAG / SM_CYDRAG
        dragY = Math.Max(1, GetSystemMetrics(69));
      }
      if (left == Route.Pond) Button("down", p, 0);
      else LeavePond();
      return left == Route.Pond;
    }
    if (msg == WM_LBUTTONUP) {
      Route owner = left; left = Route.Idle;
      if (owner == Route.Tap) Button("tap", leftStart, 0);
      if (owner == Route.Pond) {
        if (water && screen == leftScreen) Button("up", p, 0);
        else Button("cancel", leftStart, 0);
      }
      return owner == Route.Pond;
    }
    if (msg == WM_RBUTTONDOWN) {
      rightStart = p; rightScreen = screen;
      right = water && left == Route.Idle ? Route.Pond : Route.Shell;
      if (right == Route.Pond) Button("down", p, 2);
      return right == Route.Pond;
    }
    if (msg == WM_RBUTTONUP) {
      Route owner = right; right = Route.Idle;
      if (owner == Route.Pond && water && screen == rightScreen) Button("up", p, 2);
      else if (owner == Route.Pond) Button("cancel", rightStart, 2);
      return owner == Route.Pond;
    }
    if (!water || left == Route.Tap || left == Route.Shell || right == Route.Shell ||
        (left == Route.Pond && leftScreen != screen)) { LeavePond(); return false; }
    overPond = true;
    if (msg == WM_MOUSEMOVE) {
      int now = Environment.TickCount;
      if (unchecked(now - lastMoveTick) >= 16) {
        lastMoveTick = now;
        Emit("move " + p.x + " " + p.y);
      }
    } else if (msg == WM_MOUSEWHEEL) {
      Button("wheel", p, wheel); return true;
    }
    return false;
  }

  static IntPtr OnMouse(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode < 0 || target == IntPtr.Zero) return CallNextHookEx(hook, nCode, wParam, lParam);
    var info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
    uint msg = unchecked((uint)wParam.ToInt64());
    POINT p = info.pt;
    int screen = ScreenAt(p);
    if (msg == WM_MOUSEMOVE && (left == Route.Shell || right == Route.Shell)) {
      LeavePond();
      return CallNextHookEx(hook, nCode, wParam, lParam);
    }
    // Explorer may be rebuilding its view. Default to native gestures until
    // a known icon layer is explicitly hidden (e.g. by Dock takeover).
    bool knownView = iconView != IntPtr.Zero && IsWindow(iconView);
    bool visible = !knownView || IsWindowVisible(iconView);
    bool water = screen >= 0 && OnDesktop(WindowFromPoint(p)) && !(knownView && visible && HitIcon(p.x, p.y));
    bool modifier = (msg == WM_LBUTTONDOWN || left == Route.Tap) &&
      (GetAsyncKeyState(0x11) < 0 || GetAsyncKeyState(0x10) < 0 || GetAsyncKeyState(0x12) < 0);
    if (RouteMouse(msg, p, screen, water, HitRect(controls, p.x, p.y), visible, modifier, (short)(info.mouseData >> 16)))
      return (IntPtr)1;
    return CallNextHookEx(hook, nCode, wParam, lParam);
  }
}
