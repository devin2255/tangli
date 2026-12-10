using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed class WindowPreview : Form
{
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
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
    [DllImport("dwmapi.dll")] private static extern int DwmQueryThumbnailSourceSize(IntPtr preview, out Size size);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);

    private readonly List<Tile> tiles = new List<Tile>();
    private readonly Timer monitor = new Timer();
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly Rectangle anchor;
    private readonly string edge;
    private readonly bool hover;
    private readonly double scale;
    private readonly int columns, tileWidth, tileHeight, padding, headingHeight;
    private readonly Label heading;
    private readonly Color card, border, highlight;
    private long nextRefresh, outsideSince = -1;
    private bool escapeDown;

    protected override bool ShowWithoutActivation { get { return hover; } }
    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= 0x80; // WS_EX_TOOLWINDOW
            if (hover) parameters.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            return parameters;
        }
    }

    private int Scale(int value) { return (int)Math.Round(value * scale); }

    private sealed class Tile
    {
        internal IntPtr Handle;
        internal IntPtr Thumbnail;
        internal Rectangle Destination, Source;
        internal uint Pid;
        internal Button Select, Close;
        internal Label Fallback;
        internal void ReleaseThumbnail()
        {
            if (Thumbnail == IntPtr.Zero) return;
            DwmUnregisterThumbnail(Thumbnail);
            Thumbnail = IntPtr.Zero;
            Destination = Source = Rectangle.Empty;
        }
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
        hover = args[13] == "hover";
        edge = args[7];
        scale = Double.Parse(args[12], CultureInfo.InvariantCulture);
        padding = Scale(8);
        headingHeight = Scale(30);
        tileHeight = Scale(122);
        anchor = new Rectangle(Int32.Parse(args[3]), Int32.Parse(args[4]), Int32.Parse(args[5]), Int32.Parse(args[6]));
        var center = new Point(anchor.Left + anchor.Width / 2, anchor.Top + anchor.Height / 2);
        var work = Screen.FromPoint(center).WorkingArea;
        int dockLeft = Int32.Parse(args[8]), dockTop = Int32.Parse(args[9]), dockWidth = Int32.Parse(args[10]);
        int gap = Scale(8);
        int maxWidth = edge == "left" ? work.Right - dockLeft - dockWidth - gap
            : edge == "right" ? dockLeft - gap - work.Left : work.Width;
        int maxHeight = edge == "bottom" ? dockTop - gap - work.Top : work.Height;
        if (maxWidth < Scale(100) || maxHeight < Scale(80)) throw new InvalidOperationException("当前屏幕没有足够空间显示预览");

        var matching = new List<Tile>();
        foreach (string item in args[2].Split(','))
        {
            string[] identity = item.Split(':');
            var tile = new Tile { Handle = new IntPtr(Int64.Parse(identity[0])), Pid = UInt32.Parse(identity[1]) };
            if (tile.Exists()) matching.Add(tile);
        }
        if (matching.Count == 0) throw new InvalidOperationException("没有可切换的窗口");
        int gutter = padding * 2 + Scale(18);
        columns = Math.Max(1, Math.Min(Math.Min(4, matching.Count), (maxWidth - gutter) / Scale(180)));
        tileWidth = Math.Min(Scale(186), (maxWidth - gutter) / columns);
        bool dark = args[11] == "dark";
        bool lotus = args[11] == "lotus";
        BackColor = dark ? Color.FromArgb(38, 59, 53) : lotus ? Color.FromArgb(237, 245, 233) : Color.FromArgb(242, 247, 243);
        ForeColor = dark ? Color.FromArgb(239, 248, 238) : Color.FromArgb(23, 59, 48);
        card = dark ? Color.FromArgb(49, 72, 64) : Color.FromArgb(250, 253, 248);
        border = dark ? Color.FromArgb(77, 105, 94) : Color.FromArgb(179, 201, 180);
        highlight = dark ? Color.FromArgb(65, 96, 83) : Color.FromArgb(215, 232, 214);
        if (SystemInformation.HighContrast)
        {
            BackColor = card = SystemColors.Window;
            ForeColor = border = SystemColors.WindowText;
            highlight = SystemColors.Control;
        }
        AutoScaleMode = AutoScaleMode.None;
        Font = new Font("Microsoft YaHei UI", Scale(12), GraphicsUnit.Pixel);
        Text = "选择窗口";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        KeyPreview = true;
        AutoScroll = true;
        StartPosition = FormStartPosition.Manual;
        int contentHeight = headingHeight + ((matching.Count + columns - 1) / columns) * tileHeight + padding;
        ClientSize = new Size(columns * tileWidth + padding * 2 + (contentHeight > maxHeight ? Scale(18) : 0),
            Math.Min(maxHeight, contentHeight));
        int left = edge == "left" ? dockLeft + dockWidth + gap : edge == "right" ? dockLeft - Width - gap : center.X - Width / 2;
        int top = edge == "bottom" ? dockTop - Height - gap : center.Y - Height / 2;
        Location = new Point(Math.Max(work.Left, Math.Min(left, work.Right - Width)),
            Math.Max(work.Top, Math.Min(top, work.Bottom - Height)));
        using (var outline = Outline(Scale(12))) Region = new Region(outline);
        heading = new Label {
            Text = "选择窗口", AutoEllipsis = true, Location = new Point(padding, Scale(5)),
            Size = new Size(columns * tileWidth, Scale(22)), TextAlign = ContentAlignment.MiddleLeft,
        };
        Controls.Add(heading);
        KeyDown += delegate(object sender, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Close(); };
        Deactivate += delegate { if (!hover) Close(); };
        monitor.Interval = hover ? 60 : 500;
        escapeDown = GetAsyncKeyState((int)Keys.Escape) < 0;
        monitor.Tick += delegate
        {
            if (hover)
            {
                bool escape = GetAsyncKeyState((int)Keys.Escape) < 0;
                if (escape && !escapeDown) { Close(); return; }
                escapeDown = escape;
                if (WithinHover(Cursor.Position)) outsideSince = -1;
                else if (outsideSince < 0) outsideSince = clock.ElapsedMilliseconds;
                else if (clock.ElapsedMilliseconds - outsideSince >= 330) { Close(); return; }
            }
            if (clock.ElapsedMilliseconds < nextRefresh) return;
            nextRefresh = clock.ElapsedMilliseconds + 500;
            try { using (var p = Process.GetProcessById(parentPid)) if (p.HasExited) { Close(); return; } }
            catch { Close(); return; }
            RemoveClosed();
            if (!IsDisposed) Redraw();
        };

        foreach (var tile in matching)
        {
            var title = DesktopApi.Title(tile.Handle);
            if (String.IsNullOrWhiteSpace(title)) title = "应用窗口";
            tile.Select = new Button
            {
                Text = title, TextAlign = ContentAlignment.BottomLeft, Padding = new Padding(Scale(6), 0, Scale(33), Scale(4)),
                ForeColor = ForeColor, BackColor = card,
                FlatStyle = FlatStyle.Flat, AutoEllipsis = true,
            };
            tile.Select.FlatAppearance.BorderColor = border;
            tile.Select.FlatAppearance.MouseOverBackColor = highlight;
            tile.Close = new Button
            {
                Text = "×", AccessibleName = "关闭 " + title, AccessibleDescription = "关闭此窗口",
                Font = new Font("Segoe UI", Scale(17), GraphicsUnit.Pixel),
                FlatStyle = FlatStyle.Flat, ForeColor = ForeColor,
                BackColor = card, TextAlign = ContentAlignment.MiddleCenter,
            };
            tile.Fallback = new Label { Text = "预览暂不可用", ForeColor = ForeColor, BackColor = card, TextAlign = ContentAlignment.MiddleCenter };
            tile.Fallback.Click += delegate { tile.Select.PerformClick(); };
            tile.Close.FlatAppearance.BorderSize = 0;
            tile.Close.FlatAppearance.MouseOverBackColor = highlight;
            tile.Select.Click += delegate {
                if (!tile.Exists()) { RemoveClosed(); return; }
                if (DesktopApi.SwitchWindow(tile.Handle, tile.Pid, false, flash: true) == "switched") Close();
                else heading.Text = "无法切换到此窗口";
            };
            tile.Close.Click += delegate {
                if (!tile.Exists()) { RemoveClosed(); return; }
                if (!DesktopApi.PostMessage(tile.Handle, DesktopApi.WmClose, IntPtr.Zero, IntPtr.Zero)) heading.Text = "无法关闭此窗口";
            };
            tiles.Add(tile);
            Controls.Add(tile.Select);
            Controls.Add(tile.Close);
            Controls.Add(tile.Fallback);
            tile.Fallback.BringToFront();
            tile.Close.BringToFront();
        }
        LayoutTiles();
        Shown += delegate { Redraw(); monitor.Start(); };
        Scroll += delegate { Redraw(); };
    }

    private void LayoutTiles()
    {
        AutoScrollPosition = Point.Empty;
        AutoScrollMinSize = new Size(0, headingHeight + ((tiles.Count + columns - 1) / columns) * tileHeight + padding);
        for (int i = 0; i < tiles.Count; i++)
        {
            var bounds = new Rectangle(padding + i % columns * tileWidth, headingHeight + i / columns * tileHeight,
                tileWidth - Scale(5), tileHeight - Scale(5));
            tiles[i].Select.Bounds = bounds;
            tiles[i].Close.Bounds = new Rectangle(bounds.Right - Scale(30), bounds.Bottom - Scale(26), Scale(25), Scale(23));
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
            tile.ReleaseThumbnail();
            tile.Select.Dispose();
            tile.Close.Dispose();
            tile.Fallback.Dispose();
            changed = true;
        }
        if (!changed) return;
        if (tiles.Count == 0) { Close(); return; }
        LayoutTiles();
    }

    private void Redraw()
    {
        // Showing a label normally relayouts the scrollable form and scrolls the
        // focused button into view. The tiles already have explicit bounds.
        SuspendLayout();
        try
        {
            foreach (var tile in tiles)
            {
                var bounds = tile.Select.Bounds;
                var area = new Rectangle(bounds.Left + Scale(6), bounds.Top + Scale(6), bounds.Width - Scale(12), bounds.Height - Scale(37));
                if (!ClientRectangle.IntersectsWith(area) || !tile.Exists())
                {
                    tile.ReleaseThumbnail();
                    tile.Fallback.Visible = false;
                    continue;
                }
                if (tile.Fallback.Bounds != area) tile.Fallback.Bounds = area;
                tile.Fallback.Visible = !UpdateThumbnail(tile, area);
            }
        }
        finally { ResumeLayout(false); }
    }

    private bool UpdateThumbnail(Tile tile, Rectangle area)
    {
        // DWM can supply the last composed frame even while the source is minimized.
        if (tile.Thumbnail == IntPtr.Zero && DwmRegisterThumbnail(Handle, tile.Handle, out tile.Thumbnail) != 0)
            return false;
        Size size;
        if (DwmQueryThumbnailSourceSize(tile.Thumbnail, out size) != 0 || size.Width <= 0 || size.Height <= 0)
        {
            tile.ReleaseThumbnail();
            return false;
        }
        double ratio = Math.Min((double)area.Width / size.Width, (double)area.Height / size.Height);
        int w = Math.Max(1, (int)(size.Width * ratio)), h = Math.Max(1, (int)(size.Height * ratio));
        var fit = new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
        var dest = Rectangle.Intersect(fit, ClientRectangle);
        if (dest.Width <= 0 || dest.Height <= 0)
        {
            tile.ReleaseThumbnail();
            return false;
        }
        var src = Rectangle.FromLTRB(
            (int)Math.Floor((dest.Left - fit.Left) * (double)size.Width / w),
            (int)Math.Floor((dest.Top - fit.Top) * (double)size.Height / h),
            (int)Math.Ceiling((dest.Right - fit.Left) * (double)size.Width / w),
            (int)Math.Ceiling((dest.Bottom - fit.Top) * (double)size.Height / h));
        if (tile.Destination == dest && tile.Source == src) return true;
        var properties = new ThumbnailProperties {
            Flags = 1 | 2 | 4 | 8, Opacity = 255, Visible = true,
            Destination = new DesktopApi.Rect { Left = dest.Left, Top = dest.Top, Right = dest.Right, Bottom = dest.Bottom },
            Source = new DesktopApi.Rect { Left = src.Left, Top = src.Top, Right = src.Right, Bottom = src.Bottom },
        };
        if (DwmUpdateThumbnailProperties(tile.Thumbnail, ref properties) != 0)
        {
            tile.ReleaseThumbnail();
            return false;
        }
        tile.Destination = dest;
        tile.Source = src;
        return true;
    }

    private bool WithinHover(Point cursor)
    {
        var source = Rectangle.Inflate(anchor, Scale(5), Scale(5));
        if (source.Contains(cursor) || Bounds.Contains(cursor)) return true;
        bool bottom = edge == "bottom";
        int near = bottom ? source.Top : edge == "left" ? source.Right : source.Left;
        int far = bottom ? Bottom : edge == "left" ? Left : Right;
        if (near == far) return false;
        double travel = (double)((bottom ? cursor.Y : cursor.X) - near) / (far - near);
        if (travel < 0 || travel > 1) return false;
        int across = bottom ? cursor.X : cursor.Y;
        int start = bottom ? source.Left : source.Top, end = bottom ? source.Right : source.Bottom;
        int panelStart = bottom ? Left : Top, panelEnd = bottom ? Right : Bottom;
        return across >= start + (panelStart - start) * travel && across < end + (panelEnd - end) * travel;
    }

    private GraphicsPath Outline(int radius)
    {
        int span = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(0, 0, span, span, 180, 90);
        path.AddArc(Width - span - 1, 0, span, span, 270, 90);
        path.AddArc(Width - span - 1, Height - span - 1, span, span, 0, 90);
        path.AddArc(0, Height - span - 1, span, span, 90, 90);
        path.CloseFigure();
        return path;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        using (var outline = Outline(Scale(12)))
        using (var pen = new Pen(border))
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            e.Graphics.DrawPath(pen, outline);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            monitor.Dispose();
            foreach (var tile in tiles) tile.ReleaseThumbnail();
        }
        base.Dispose(disposing);
    }
}
