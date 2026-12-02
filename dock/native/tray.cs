using Accessibility;
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;

internal static class ShellTray
{
    private const int Limit = 128;
    private const uint ClientObject = 0xfffffffc;
    private const uint ToolbarCount = 0x418, ToolbarButton = 0x417;
    private static readonly string[] OverflowClasses = { "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland" };

    private delegate bool EnumChild(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumChild visitor, IntPtr parameter);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr handle, StringBuilder result, int size);
    [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromWindow(IntPtr window, uint id, ref Guid iid,
        [MarshalAs(UnmanagedType.Interface)] out IAccessible accessible);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr Send(IntPtr window, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint flags, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] private static extern IntPtr VirtualAllocEx(IntPtr process, IntPtr address, UIntPtr size, uint flags, uint protection);
    [DllImport("kernel32.dll")] private static extern bool VirtualFreeEx(IntPtr process, IntPtr address, UIntPtr size, uint flags);
    [DllImport("kernel32.dll")] private static extern bool ReadProcessMemory(IntPtr process, IntPtr address, [Out] byte[] data, UIntPtr size, out UIntPtr read);
    [DllImport("user32.dll")] private static extern IntPtr CopyIcon(IntPtr original);
    [DllImport("user32.dll")] private static extern bool DestroyIcon(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint pid);

    internal static object Execute(Dictionary<string, object> command)
    {
        string action = Convert.ToString(command["command"]);
        var entries = new List<Entry>();
        IntPtr taskbar = DesktopApi.FindWindow("Shell_TrayWnd", null);
        uint explorer;
        if (DesktopApi.GetWindowThreadProcessId(taskbar, out explorer) == 0)
            throw new InvalidOperationException("Windows 系统托盘暂时不可用");

        var surfaces = new List<IntPtr>();
        foreach (string name in OverflowClasses)
        {
            IntPtr window = IntPtr.Zero;
            while ((window = FindWindowEx(IntPtr.Zero, window, name, null)) != IntPtr.Zero)
                if (ProcessOf(window) == explorer) surfaces.Add(window);
        }
        bool overflowAvailable = false;
        foreach (IntPtr surface in surfaces)
            overflowAvailable |= ReadSurface(surface, explorer, entries);
        IntPtr notify = FindWindowEx(taskbar, IntPtr.Zero, "TrayNotifyWnd", null);
        ReadSurface(notify != IntPtr.Zero ? notify : taskbar, explorer, entries);

        if (action == "tray-list")
        {
            var result = new List<object>();
            var artwork = entries.Exists(entry => entry is ModernEntry) ? ReadArtwork() : null;
            foreach (Entry entry in entries)
            {
                string icon = entry.Icon();
                if (entry is ModernEntry && artwork != null) artwork.TryGetValue(entry.Name, out icon);
                result.Add(new { id = entry.Id, name = entry.Name, icon = icon ?? "" });
            }
            return new { entries = result, partial = !overflowAvailable };
        }

        string id = Convert.ToString(command["entryId"]);
        Entry selected = entries.Find(item => item.Id == id);
        if (selected == null || ProcessOf(DesktopApi.FindWindow("Shell_TrayWnd", null)) != explorer)
            throw new InvalidOperationException("这个后台应用的托盘图标已变化，请刷新后重试");
        bool context = action == "tray-context";
        var position = new Point(Convert.ToInt32(command["x"]), Convert.ToInt32(command["y"]));
        if (!(context ? selected.Invoke(true, position) : Activate(selected, explorer, position)))
            throw new InvalidOperationException(context ? "这个托盘图标暂时无法打开应用菜单" : "这个托盘图标暂时无法打开");
        return true;
    }

    private static bool Activate(Entry entry, uint explorer, Point position)
    {
        uint pid = entry.OwnerProcess;
        string executable = pid == 0 ? "" : Path.GetFileName(DesktopApi.ImagePath(pid)).ToLowerInvariant();
        bool restoreWindow = DesktopApi.SupportsTrayWindow(executable);
        if (restoreWindow && DesktopApi.SwitchTrayWindow(executable, pid, flash: true) == "switched") return true;

        // Let the receiving process use the click to show its own UI.
        AllowSetForegroundWindow(pid == 0 ? explorer : pid);
        bool invoked = entry.Invoke(false, position);
        if (!restoreWindow) return invoked;
        for (int attempt = 0; attempt < 3; attempt++)
        {
            System.Threading.Thread.Sleep(150);
            string result = DesktopApi.SwitchTrayWindow(executable, pid, flash: true);
            if (result == "switched") return true;
            if (result == "blocked") break;
        }
        return false;
    }

    private static uint ProcessOf(IntPtr window)
    {
        uint pid;
        return DesktopApi.GetWindowThreadProcessId(window, out pid) == 0 ? 0 : pid;
    }

    private static string ClassOf(IntPtr window)
    {
        var name = new StringBuilder(128);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }

    private static bool ReadSurface(IntPtr surface, uint explorer, List<Entry> entries)
    {
        bool toolbarFound = false;
        int before = entries.Count;
        EnumChildWindows(surface, delegate(IntPtr window, IntPtr unused)
        {
            if (ProcessOf(window) == explorer && ClassOf(window) == "ToolbarWindow32")
            {
                toolbarFound = true;
                ReadToolbar(window, explorer, entries);
            }
            return entries.Count < Limit;
        }, IntPtr.Zero);
        if (entries.Count != before) return true;
        bool found = false;
        var candidates = new List<IntPtr> { surface };
        EnumChildWindows(surface, delegate(IntPtr window, IntPtr unused)
        {
            string cls = ClassOf(window);
            if (ProcessOf(window) == explorer && (cls == "Windows.UI.Input.InputSite.WindowClass" ||
                cls == "Windows.UI.Composition.DesktopWindowContentBridge")) candidates.Add(window);
            return candidates.Count < 24;
        }, IntPtr.Zero);
        foreach (IntPtr candidate in candidates)
        {
            try
            {
                var root = AutomationElement.FromHandle(candidate);
                var icons = root.FindAll(TreeScope.Descendants,
                    new PropertyCondition(AutomationElement.AutomationIdProperty, "NotifyItemIcon"));
                foreach (AutomationElement icon in icons)
                {
                    if (entries.Count >= Limit) break;
                    object invoke;
                    if ((uint)icon.Current.ProcessId != explorer || !icon.Current.IsEnabled ||
                        !icon.TryGetCurrentPattern(InvokePattern.Pattern, out invoke)) continue;
                    var entry = new ModernEntry(candidate, explorer, icon);
                    Add(entries, entry);
                    found = true;
                }
            }
            catch (Exception error)
            {
                if (!(error is COMException || error is ElementNotAvailableException || error is InvalidOperationException ||
                    error is ArgumentException || error is UnauthorizedAccessException)) throw;
            }
        }
        return toolbarFound || found;
    }

    private static void Add(List<Entry> entries, Entry entry)
    {
        if (!entries.Exists(item => item.Id == entry.Id)) entries.Add(entry);
    }

    private static bool Message(IntPtr hwnd, uint message, int index, IntPtr data, out IntPtr result)
    {
        return Send(hwnd, message, new IntPtr(index), data, 0x22, 160, out result) != IntPtr.Zero;
    }

    private static bool ReadMemory(IntPtr proc, IntPtr address, byte[] buffer)
    {
        UIntPtr read;
        return address != IntPtr.Zero && ReadProcessMemory(proc, address, buffer, new UIntPtr((uint)buffer.Length), out read)
            && read.ToUInt64() == (uint)buffer.Length;
    }

    private static void ReadToolbar(IntPtr toolbar, uint explorer, List<Entry> entries)
    {
        IntPtr count;
        if (!Message(toolbar, ToolbarCount, 0, IntPtr.Zero, out count) || count.ToInt64() <= 0) return;
        // TB_GETBUTTON requires a buffer in the toolbar owner's address space.
        // Only the validated Explorer toolbar writes to this scratch page.
        IntPtr process = OpenProcess(0x18, false, explorer);
        if (process == IntPtr.Zero) return;
        IntPtr scratch = VirtualAllocEx(process, IntPtr.Zero, new UIntPtr(32), 0x3000, 4);
        IAccessible accessible = null;
        bool canReleaseScratch = true;
        try
        {
            if (scratch == IntPtr.Zero) return;
            var iid = typeof(IAccessible).GUID;
            bool listMatches = AccessibleObjectFromWindow(toolbar, ClientObject, ref iid, out accessible) == 0
                && accessible != null && accessible.accChildCount == count.ToInt64();
            var button = new byte[32];
            var data = new byte[32];
            for (int row = 0; row < Math.Min(count.ToInt64(), Limit) && entries.Count < Limit; row++)
            {
                IntPtr result;
                if (!Message(toolbar, ToolbarButton, row, scratch, out result))
                {
                    // Keep the page mapped if Explorer may still be processing the message.
                    canReleaseScratch = Message(toolbar, 0 /* WM_NULL */, 0, IntPtr.Zero, out result);
                    break;
                }
                if (result == IntPtr.Zero || !ReadMemory(process, scratch, button)) break;
                if ((button[8] & 0x08) != 0 || (button[9] & 1) != 0 ||
                    !ReadMemory(process, new IntPtr(BitConverter.ToInt64(button, 16)), data)) continue;
                var owner = new IntPtr(BitConverter.ToInt64(data, 0));
                int callback = BitConverter.ToInt32(data, 12);
                uint version = BitConverter.ToUInt32(data, 20);
                uint pid = ProcessOf(owner);
                if (pid == 0 || pid == explorer || callback < 0x400 || callback > 0xffff || version > 4) continue;
                string name = null;
                if (listMatches)
                {
                    try { name = accessible.get_accName(row + 1); }
                    catch (COMException) { }
                }
                Add(entries, new LegacyEntry(owner, pid, BitConverter.ToUInt32(data, 8), callback,
                    version, new IntPtr(BitConverter.ToInt64(data, 24)), name));
            }
        }
        catch (COMException) { }
        finally
        {
            if (accessible != null) Marshal.ReleaseComObject(accessible);
            if (scratch != IntPtr.Zero && canReleaseScratch) VirtualFreeEx(process, scratch, UIntPtr.Zero, 0x8000);
            CloseHandle(process);
        }
    }

    private static string Title(string value, uint owner = 0)
    {
        string first = (value ?? "").Split('\r', '\n')[0].Trim();
        if (first.Length == 0 && owner != 0)
        {
            string executable = DesktopApi.ImagePath(owner);
            if (executable.Length != 0)
            {
                try { first = FileVersionInfo.GetVersionInfo(executable).FileDescription ?? ""; }
                catch (IOException) { }
                if (String.IsNullOrWhiteSpace(first)) first = Path.GetFileNameWithoutExtension(executable);
            }
        }
        if (first.Length == 0) first = "后台应用";
        return first.Substring(0, Math.Min(first.Length, 96));
    }

    private static Dictionary<string, string> ReadArtwork()
    {
        var icons = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var ambiguous = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using (var root = Registry.CurrentUser.OpenSubKey(@"Control Panel\NotifyIconSettings"))
            {
                if (root == null) return icons;
                foreach (string name in System.Linq.Enumerable.Take(root.GetSubKeyNames(), 256))
                using (var key = root.OpenSubKey(name))
                {
                    if (key == null) continue;
                    var hint = key.GetValue("InitialTooltip") as string;
                    if (String.IsNullOrWhiteSpace(hint)) continue;
                    hint = Title(hint);
                    if (icons.ContainsKey(hint)) { ambiguous.Add(hint); continue; }
                    var image = key.GetValue("IconSnapshot") as byte[];
                    if (image == null || image.Length < 24 || image.Length > 65536 ||
                        image[0] != 137 || image[1] != 80 || image[2] != 78 || image[3] != 71 ||
                        image[12] != 73 || image[13] != 72 || image[14] != 68 || image[15] != 82 ||
                        image[16] != 0 || image[17] != 0 || image[18] != 0 || image[19] > 128 ||
                        image[20] != 0 || image[21] != 0 || image[22] != 0 || image[23] > 128) continue;
                    icons.Add(hint, Convert.ToBase64String(image));
                }
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        foreach (string name in ambiguous) icons.Remove(name);
        return icons;
    }

    private abstract class Entry
    {
        internal string Id, Name;
        internal virtual uint OwnerProcess { get { return 0; } }
        internal virtual string Icon() { return ""; }
        internal abstract bool Invoke(bool context, Point position);
    }

    private sealed class LegacyEntry : Entry
    {
        private readonly IntPtr owner, icon;
        private readonly int callback;
        private readonly uint pid, tag, version;

        internal LegacyEntry(IntPtr owner, uint pid, uint tag, int callback, uint version, IntPtr icon, string name)
        {
            this.owner = owner;
            this.pid = pid; this.tag = tag; this.callback = callback; this.version = version; this.icon = icon;
            Id = String.Format("w:{0}:{1}:{2}", owner.ToInt64(), pid, tag);
            Name = Title(name, pid);
        }

        internal override string Icon()
        {
            IntPtr copy = CopyIcon(icon);
            try
            {
                using (var image = copy != IntPtr.Zero ? System.Drawing.Icon.FromHandle(copy) :
                    System.Drawing.Icon.ExtractAssociatedIcon(DesktopApi.ImagePath(pid)))
                using (var bitmap = new Bitmap(48, 48))
                using (var buffer = new MemoryStream())
                {
                    if (image == null) return "";
                    using (var source = image.ToBitmap())
                    using (var graphics = Graphics.FromImage(bitmap))
                        graphics.DrawImage(source, new Rectangle(Point.Empty, bitmap.Size));
                    bitmap.Save(buffer, ImageFormat.Png);
                    return Convert.ToBase64String(buffer.ToArray());
                }
            }
            catch (Exception error)
            {
                if (!(error is ArgumentException || error is ExternalException || error is IOException ||
                    error is UnauthorizedAccessException || error is InvalidOperationException)) throw;
                return "";
            }
            finally { if (copy != IntPtr.Zero) DestroyIcon(copy); }
        }

        internal override uint OwnerProcess { get { return pid; } }

        internal override bool Invoke(bool context, Point position)
        {
            if (ProcessOf(owner) != pid) return false;
            // Explorer stores the Shell_NotifyIcon protocol version with the button.
            // Version 4 adds screen coordinates and packs the icon ID with the event.
            IntPtr anchor = version == 4 ? new IntPtr((position.Y << 16) | (position.X & 0xffff)) : new IntPtr((long)tag);
            uint messageId = version == 4 ? tag << 16 : 0;
            if (context && version == 4)
                return DesktopApi.PostMessage(owner, callback, anchor, new IntPtr(unchecked((int)(messageId | 0x007b))));
            uint down = context ? 0x0204U : 0x0201U;
            return DesktopApi.PostMessage(owner, callback, anchor, new IntPtr(unchecked((int)(messageId | down)))) &&
                DesktopApi.PostMessage(owner, callback, anchor, new IntPtr(unchecked((int)(messageId | (down + 1)))));
        }
    }

    private sealed class ModernEntry : Entry
    {
        private readonly IntPtr root;
        private readonly AutomationElement element;
        private readonly int[] runtimeId;

        internal ModernEntry(IntPtr root, uint explorer, AutomationElement element)
        {
            this.root = root; this.element = element;
            runtimeId = element.GetRuntimeId();
            Id = "u:" + explorer + ":" + String.Join(".", runtimeId);
            Name = Title(element.Current.Name);
        }

        internal override bool Invoke(bool context, Point position)
        {
            if (context) return TrayAutomation.ShowContextMenu(root, runtimeId);
            object pattern;
            if (!element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return false;
            ((InvokePattern)pattern).Invoke();
            return true;
        }
    }
}

// Windows exposes ShowContextMenu through IUIAutomationElement3. The managed
// .NET Framework client does not project that interface.
internal static class TrayAutomation
{
    private static readonly Guid AutomationClass = new Guid("e22ad333-b25f-460c-83d0-0581107395c9");
    private static readonly Guid AutomationInterface = new Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee");
    private static readonly Guid Element3 = new Guid("8471df34-aee0-4a01-a7de-7db9af12c296");
    private delegate int ElementFromHandle(IntPtr self, IntPtr window, out IntPtr element);
    private delegate int TrueCondition(IntPtr self, out IntPtr condition);
    private delegate int FindAll(IntPtr self, int scope, IntPtr condition, out IntPtr elements);
    private delegate int Length(IntPtr self, out int count);
    private delegate int ElementAt(IntPtr self, int index, out IntPtr element);
    private delegate int RuntimeId(IntPtr self, [MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_I4)] out int[] id);
    private delegate int ShowMenu(IntPtr self);

    private static T Method<T>(IntPtr instance, int slot) where T : class
    {
        var address = Marshal.ReadIntPtr(Marshal.ReadIntPtr(instance), slot * IntPtr.Size);
        return (Marshal.GetDelegateForFunctionPointer(address, typeof(T)) as T);
    }

    private static void Release(IntPtr instance)
    {
        if (instance != IntPtr.Zero) Marshal.Release(instance);
    }

    internal static bool ShowContextMenu(IntPtr hwnd, int[] runtimeId)
    {
        object client = null;
        IntPtr unknown = IntPtr.Zero, automation = IntPtr.Zero, root = IntPtr.Zero;
        IntPtr condition = IntPtr.Zero, items = IntPtr.Zero;
        try
        {
            client = Activator.CreateInstance(Type.GetTypeFromCLSID(AutomationClass, true));
            unknown = Marshal.GetIUnknownForObject(client);
            var iid = AutomationInterface;
            if (Marshal.QueryInterface(unknown, ref iid, out automation) != 0 ||
                Method<ElementFromHandle>(automation, 6)(automation, hwnd, out root) < 0 ||
                Method<TrueCondition>(automation, 21)(automation, out condition) < 0 ||
                Method<FindAll>(root, 6)(root, 4 /* descendants */, condition, out items) < 0) return false;
            int count;
            if (Method<Length>(items, 3)(items, out count) < 0) return false;
            for (int index = 0; index < Math.Min(count, 600); index++)
            {
                IntPtr entry;
                if (Method<ElementAt>(items, 4)(items, index, out entry) < 0 || entry == IntPtr.Zero) continue;
                IntPtr menu = IntPtr.Zero;
                try
                {
                    int[] id;
                    if (Method<RuntimeId>(entry, 4)(entry, out id) < 0 || id == null ||
                        !System.Linq.Enumerable.SequenceEqual(id, runtimeId)) continue;
                    iid = Element3;
                    return Marshal.QueryInterface(entry, ref iid, out menu) == 0 &&
                        Method<ShowMenu>(menu, 91)(menu) >= 0;
                }
                finally { Release(menu); Release(entry); }
            }
            return false;
        }
        catch (COMException) { return false; }
        finally
        {
            Release(items); Release(condition); Release(root); Release(automation); Release(unknown);
            if (client != null) Marshal.ReleaseComObject(client);
        }
    }
}
