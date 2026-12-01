# Exercise desktop hit-testing and hidden-icon handling with isolated windows.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\desk-input.cs'))
function ReplaceRequired([string]$from, [string]$to) {
  if (-not $script:source.Contains($from)) { throw 'Missing input test injection point' }
  $script:source = $script:source.Replace($from, $to)
}
ReplaceRequired 'internal static class DeskInput {' @'
public static class DeskInput {
  public static IntPtr TestRoot, TestDef, TestLeaf, TestList;
  public static bool TestOnDesktop(IntPtr h) { return OnDesktop(h); }
  public static int TestRefreshIcons() { RefreshIcons(); return icons.Length; }
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
  // Feed only the messages our production router passes through to a real
  // offscreen Windows list view. Neither the cursor nor user files are moved.
  static void SendToList(IntPtr hwnd, uint msg, int buttons, int x, int y) {
    POINT p = new POINT { x = x, y = y };
    ClientToScreen(hwnd, ref p);
    if (!RouteMouse(msg, p, 0, !HitIcon(p.x, p.y), false, true, false, 0))
      PostMessage(hwnd, msg, (IntPtr)buttons, (IntPtr)((y << 16) | (x & 65535)));
  }
  static void DragList(IntPtr hwnd, int x, int y, int dx, int dy) {
    var driver = new Thread(() => {
      SendToList(hwnd, WM_LBUTTONDOWN, 1, x, y);
      Thread.Sleep(45);
      for (int i = 1; i <= 12; i++) {
        SendToList(hwnd, WM_MOUSEMOVE, 1, x + dx * i / 12, y + dy * i / 12);
        Thread.Sleep(12);
      }
      SendToList(hwnd, WM_LBUTTONUP, 0, x + dx, y + dy);
    });
    driver.IsBackground = true;
    driver.Start();
    while (driver.IsAlive) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(2); }
    System.Windows.Forms.Application.DoEvents();
  }
  public static void TestMarquee(System.Windows.Forms.ListView list) {
    list.View = System.Windows.Forms.View.LargeIcon;
    list.AutoArrange = false; list.MultiSelect = true;
    list.Items[0].Position = new System.Drawing.Point(70,80);
    list.Items[1].Position = new System.Drawing.Point(165,150);
    System.Windows.Forms.Application.DoEvents(); RefreshIcons();
    DragList(list.Handle, 30, 35, 210, 162);
    if (list.SelectedItems.Count != 2) throw new Exception("Native marquee did not select both items");
    int payload = 0;
    list.ItemDrag += (sender, args) => { payload = list.SelectedItems.Count; };
    var icon = list.Items[0].Bounds;
    DragList(list.Handle, icon.Left + icon.Width/2, icon.Top + icon.Height/2, 50, 25);
    if (payload != 2) throw new Exception("Native drag did not start with both selected items");
    ExpectEvents("");
  }
  static void Check(bool actual, bool expected, string name) {
    if (actual != expected) throw new Exception("Wrong gesture owner: " + name);
  }
  static string Events() {
    string s;
    var result = new List<string>();
    while (queue.TryDequeue(out s)) if (s != "leave") result.Add(s);
    return String.Join("|", result.ToArray());
  }
  static void ExpectEvents(string expected) {
    string actual = Events();
    if (actual != expected) throw new Exception("Expected [" + expected + "], got [" + actual + "]");
  }
  public static void TestGestures() {
    POINT start = new POINT { x = 25, y = 40 }, far = new POINT { x = 425, y = 400 };
    // Start on bare water, cross icons and another monitor, return to the
    // origin. The shell receives the entire marquee, with no pond click.
    Check(RouteMouse(WM_LBUTTONDOWN,start,0,true,false,true,false,0),false,"marquee down");
    Check(RouteMouse(WM_MOUSEMOVE,far,0,true,false,true,false,0),false,"marquee move");
    Check(RouteMouse(WM_MOUSEMOVE,far,1,false,false,true,false,0),false,"marquee outside");
    Check(RouteMouse(WM_LBUTTONUP,start,0,true,false,true,false,0),false,"marquee up");
    ExpectEvents("");
    // A drag starting on an icon or another window remains native over water.
    Check(RouteMouse(WM_LBUTTONDOWN,start,0,false,false,true,false,0),false,"icon down");
    Check(RouteMouse(WM_MOUSEMOVE,far,0,true,false,true,false,0),false,"selected group move");
    Check(RouteMouse(WM_LBUTTONUP,far,0,true,false,true,false,0),false,"group drop");
    ExpectEvents("");
    Check(RouteMouse(WM_LBUTTONDOWN,start,0,true,false,true,true,0),false,"modifier down");
    Check(RouteMouse(WM_LBUTTONUP,start,0,true,false,true,false,0),false,"modifier up");
    ExpectEvents("");
    Check(RouteMouse(WM_LBUTTONDOWN,start,0,true,false,true,false,0),false,"tap down");
    ExpectEvents("");
    Check(RouteMouse(WM_LBUTTONUP,start,0,true,false,true,false,0),false,"tap up");
    ExpectEvents("tap 25 40 0");
    Check(RouteMouse(WM_LBUTTONDOWN,start,0,true,true,true,false,0),true,"editor press");
    Check(RouteMouse(WM_LBUTTONUP,start,0,true,true,true,false,0),true,"editor release");
    ExpectEvents("down 25 40 0|up 25 40 0");
    Check(RouteMouse(WM_LBUTTONDOWN,start,0,true,false,false,false,0),true,"hidden icons");
    Check(RouteMouse(WM_LBUTTONUP,far,1,false,false,true,false,0),true,"cancel across screens");
    ExpectEvents("down 25 40 0|cancel 25 40 0");
    Check(RouteMouse(WM_RBUTTONDOWN,start,0,true,false,true,false,0),true,"pond menu");
    Check(RouteMouse(WM_RBUTTONUP,start,0,true,false,true,false,0),true,"pond menu up");
    ExpectEvents("down 25 40 2|up 25 40 2");
  }
'@
ReplaceRequired 'static string ClassOf(IntPtr hwnd) {' @'
static string ClassOf(IntPtr hwnd) {
    if (hwnd == TestRoot && hwnd != IntPtr.Zero) return "Progman";
    if (hwnd == TestDef && hwnd != IntPtr.Zero) return "SHELLDLL_DefView";
    if (hwnd == TestLeaf && hwnd != IntPtr.Zero) return "DirectUIHWND";
'@
ReplaceRequired 'static IntPtr FindListView() {' 'static IntPtr FindListView() { if (TestList != IntPtr.Zero) return TestList;'
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition $source
$hostForm = New-Object System.Windows.Forms.Form
$other = New-Object System.Windows.Forms.Form
try {
  $hostForm.StartPosition = 'Manual'; $hostForm.Location = New-Object System.Drawing.Point(-6000, -4000)
  $hostForm.ClientSize = New-Object System.Drawing.Size(800, 600); $hostForm.ShowInTaskbar = $false
  $panel = New-Object System.Windows.Forms.Panel
  $panel.Size = New-Object System.Drawing.Size(500, 450)
  $leaf = New-Object System.Windows.Forms.Button
  $leaf.Location = New-Object System.Drawing.Point(20, 20)
  $panel.Controls.Add($leaf)
  $list = New-Object System.Windows.Forms.ListView
  $list.Location = New-Object System.Drawing.Point(20, 80); $list.Size = New-Object System.Drawing.Size(300, 220)
  [void]$list.Items.Add('Item one'); [void]$list.Items.Add('Item two')
  $panel.Controls.Add($list); $hostForm.Controls.Add($panel)
  $other.StartPosition = 'Manual'; $other.Location = New-Object System.Drawing.Point(-7000, -5000); $other.ShowInTaskbar = $false
  $hostForm.Show(); $other.Show(); [System.Windows.Forms.Application]::DoEvents()
  [DeskInput]::TestRoot = $hostForm.Handle; [DeskInput]::TestDef = $panel.Handle; [DeskInput]::TestLeaf = $leaf.Handle
  if (-not [DeskInput]::TestOnDesktop($leaf.Handle)) { throw 'Nested Windows 11 desktop control was rejected' }
  if ([DeskInput]::TestOnDesktop($other.Handle)) { throw 'Unrelated application was treated as desktop' }
  [DeskInput]::TestList = $list.Handle
  if ([DeskInput]::TestRefreshIcons() -lt 1) { throw 'Visible icon rectangles were not detected' }
  [DeskInput]::TestMarquee($list)
  $list.Hide(); [System.Windows.Forms.Application]::DoEvents()
  if ([DeskInput]::TestRefreshIcons() -ne 0) { throw 'Hidden icons still block clicks' }
  [DeskInput]::TestGestures()
  Write-Output 'OK desktop input: native marquee and group drag, modifiers, pond taps, editor, menus and hidden icons'
} finally { $other.Dispose(); $hostForm.Dispose() }
