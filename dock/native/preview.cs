using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed class WindowPreview : Form
{
    [StructLayout(LayoutKind.Sequential)]
    private struct ThumbnailProperties
    {
        public uint Flags;
        public DesktopApi.Rect Destination, Source;
        public byte Opacity;
        [MarshalAs(UnmanagedType.Bool)] public bool Visible, SourceClientAreaOnly;
    }

    [DllImport("dwmapi.dll")] private static extern int DwmRegisterThumbnail(IntPtr destination, IntPtr source, out IntPtr preview);
    [DllImport("dwmapi.dll")] private static extern int DwmUpdateThumbnailProperties(IntPtr preview, ref ThumbnailProperties properties);
    [DllImport("dwmapi.dll")] private static extern int DwmUnregisterThumbnail(IntPtr preview);

    private readonly List<IntPtr> previews = new List<IntPtr>();
    private readonly List<Tile> tiles = new List<Tile>();
    private readonly Timer monitor = new Timer { Interval = 500 };
    private readonly int columns, tileWidth;
    private const int TileHeight = 144;

    private sealed class Tile
    {
        internal IntPtr Handle;
        internal uint Pid;
        internal Button Select, Close;
        internal bool Exists()
        {
            uint pid;
            DesktopApi.GetWindowThreadProcessId(Handle, out pid);
            return pid == Pid && DesktopApi.IsWindowVisible(Handle);
        }
    }

    internal static void Run(string[] args)
    {
        Application.EnableVisualStyles();
        using (var preview = new WindowPreview(args)) Application.Run(preview);
    }

    private WindowPreview(string[] args)
    {
        int parentPid = Int32.Parse(args[1]);
        var handles = new List<IntPtr>();
        foreach (string item in args[2].Split(','))
        {
            IntPtr hwnd = new IntPtr(Int64.Parse(item));
            if (DesktopApi.IsWindowVisible(hwnd)) handles.Add(hwnd);
        }
        if (handles.Count == 0) throw new InvalidOperationException("没有可切换的窗口");
        var anchor = new Point(Int32.Parse(args[3]), Int32.Parse(args[4]));
        var work = Screen.FromPoint(anchor).WorkingArea;
        string edge = args[5];
        columns = Math.Max(1, Math.Min(4, work.Width / 210));
        tileWidth = Math.Min(210, Math.Max(100, work.Width - 20));

        BackColor = Color.FromArgb(26, 41, 46);
        ForeColor = Color.WhiteSmoke;
        Font = new Font("Microsoft YaHei UI", 9);
        Text = "选择窗口";
        FormBorderStyle = FormBorderStyle.FixedToolWindow;
        ShowInTaskbar = false;
        TopMost = true;
        KeyPreview = true;
        AutoScroll = true;
        StartPosition = FormStartPosition.Manual;
        ClientSize = new Size(Math.Min(columns, handles.Count) * tileWidth + 16,
            Math.Min(work.Height - 50, ((handles.Count + columns - 1) / columns) * TileHeight + 8));
        int left = edge == "left" ? anchor.X + 10 : edge == "right" ? anchor.X - Width - 10 : anchor.X - Width / 2;
        int top = edge == "bottom" ? anchor.Y - Height - 8 : anchor.Y - Height / 2;
        Location = new Point(Math.Max(work.Left, Math.Min(left, work.Right - Width)),
            Math.Max(work.Top, Math.Min(top, work.Bottom - Height)));
        KeyDown += delegate(object sender, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Close(); };
        Deactivate += delegate { Close(); };
        monitor.Tick += delegate
        {
            try { using (var p = Process.GetProcessById(parentPid)) if (p.HasExited) { Close(); return; } }
            catch { Close(); return; }
            RemoveClosed();
        };

        foreach (IntPtr hwnd in handles)
        {
            var tile = new Tile { Handle = hwnd };
            DesktopApi.GetWindowThreadProcessId(hwnd, out tile.Pid);
            var title = DesktopApi.Title(hwnd);
            tile.Select = new Button
            {
                Text = title, TextAlign = ContentAlignment.BottomCenter, Padding = new Padding(6, 0, 34, 4),
                ForeColor = Color.WhiteSmoke, BackColor = Color.FromArgb(37, 57, 61),
                FlatStyle = FlatStyle.Flat, AutoEllipsis = true,
            };
            tile.Close = new Button
            {
                Text = "×", AccessibleName = "关闭 " + title, AccessibleDescription = "关闭此窗口",
                Font = new Font("Segoe UI", 13), FlatStyle = FlatStyle.Flat, ForeColor = Color.WhiteSmoke,
                BackColor = Color.FromArgb(55, 72, 76), TextAlign = ContentAlignment.MiddleCenter,
            };
            tile.Close.FlatAppearance.BorderSize = 0;
            tile.Close.FlatAppearance.MouseOverBackColor = Color.FromArgb(159, 57, 57);
            tile.Select.Click += delegate {
                if (!tile.Exists()) { RemoveClosed(); return; }
                if (DesktopApi.SwitchWindow(tile.Handle, tile.Pid, false, flash: true) == "switched") Close();
                else Text = "无法切换到此窗口";
            };
            tile.Close.Click += delegate {
                if (!tile.Exists()) { RemoveClosed(); return; }
                if (!DesktopApi.PostMessage(tile.Handle, DesktopApi.WmClose, IntPtr.Zero, IntPtr.Zero)) Text = "无法关闭此窗口";
            };
            tiles.Add(tile);
            Controls.Add(tile.Select);
            Controls.Add(tile.Close);
            tile.Close.BringToFront();
        }
        LayoutTiles();
        Shown += delegate { Redraw(); monitor.Start(); };
        Scroll += delegate { Redraw(); };
    }

    private void LayoutTiles()
    {
        AutoScrollPosition = Point.Empty;
        for (int i = 0; i < tiles.Count; i++)
        {
            var bounds = new Rectangle(4 + i % columns * tileWidth, 4 + i / columns * TileHeight, tileWidth - 6, TileHeight - 5);
            tiles[i].Select.Bounds = bounds;
            tiles[i].Close.Bounds = new Rectangle(bounds.Right - 30, bounds.Bottom - 29, 25, 24);
        }
    }

    private void RemoveClosed()
    {
        bool changed = false;
        for (int i = tiles.Count - 1; i >= 0; i--)
        {
            Tile tile = tiles[i];
            if (tile.Exists()) continue;
            tiles.RemoveAt(i);
            tile.Select.Dispose();
            tile.Close.Dispose();
            changed = true;
        }
        if (!changed) return;
        if (tiles.Count == 0) { Close(); return; }
        LayoutTiles();
        Redraw();
    }

    private void Redraw()
    {
        Clear();
        foreach (var tile in tiles)
        {
            Rectangle bounds = tile.Select.Bounds;
            var area = Rectangle.Intersect(ClientRectangle, Rectangle.FromLTRB(bounds.Left + 8, bounds.Top + 6, bounds.Right - 8, bounds.Bottom - 35));
            if (area.Height < 24 || area.Width < 24 || !tile.Exists()) continue;
            IntPtr thumbnail;
            if (DwmRegisterThumbnail(Handle, tile.Handle, out thumbnail) != 0) continue;
            previews.Add(thumbnail);
            var properties = new ThumbnailProperties
            {
                Flags = 1 | 4 | 8, Opacity = 255, Visible = true,
                Destination = new DesktopApi.Rect { Left = area.Left, Right = area.Right, Top = area.Top, Bottom = area.Bottom },
            };
            DwmUpdateThumbnailProperties(thumbnail, ref properties);
        }
    }

    private void Clear()
    {
        foreach (IntPtr preview in previews) DwmUnregisterThumbnail(preview);
        previews.Clear();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { Clear(); monitor.Dispose(); }
        base.Dispose(disposing);
    }
}
