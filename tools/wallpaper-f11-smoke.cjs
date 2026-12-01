// Run with Electron. --desktop additionally exercises the real Windows shell;
// the default only uses isolated windows and a simulated Explorer service.
const { app } = require("electron");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const root = path.resolve(__dirname, "..");
const desktop = process.argv.includes("--desktop");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tangli-f11-"));
process.env.TANGLI_TEST_MODE = "1"; process.env.TANGLI_TEST_USER_DATA = profile;
const entry = path.join(process.env.TANGLI_F11_APP || root, "main.js");
async function verify(realShell) {
  const assert = require("node:assert/strict");
  let notice = "", attempts = 0, failure = "", remaining = 0;
  balloon = message => { notice = message; };
  startDeskInput = () => {};
  const nativeRun = runPs;
  runPs = async args => {
    const value = key => args[args.indexOf(key) + 1], action = value("-Action");
    if (action === "attach") {
      attempts++;
      if (remaining-- > 0) throw Error(failure);
    }
    if (realShell) return nativeRun(args);
    if (action === "monitors") return "OK displays=" + screen.getAllDisplays().map(display => {
      const r = screen.dipToScreenRect(null, display.bounds);
      return [r.x, r.y, r.width, r.height].join(",");
    }).join(";");
    if (action === "attach" || action === "move") return "OK style=123 ex=0 x=" + value("-Left") +
      " y=" + value("-Top") + " w=" + value("-Width") + " h=" + value("-Height");
    return "OK detached=1";
  };
  // Exercise Electron's documented rejection result without registering a
  // shortcut on the user's desktop.
  globalShortcut.register = () => false;
  globalShortcut.isRegistered = () => false;
  const until = async predicate => {
    const deadline = Date.now() + 35000;
    while (!predicate()) { if (Date.now() > deadline) throw Error("Timeout: " + predicate + " / " + notice); await delay(40); }
  };
  const press = target => {
    target.webContents.sendInputEvent({type:"keyDown", keyCode:"F11"});
    target.webContents.sendInputEvent({type:"keyUp", keyCode:"F11"});
  };
  const settle = () => until(() => !toggleBusy);
  const tick = async (target, spec) => {
    let prevented = false;
    target.webContents.emit("before-input-event", {preventDefault(){prevented=true;}}, {type:"keyDown",key:"Unidentified",code:"F11",...spec});
    await delay(20);return prevented;
  };
  await until(() => win && !win.webContents.isLoading() && win.isVisible());
  const child = new BrowserWindow({width:300,height:220,show:false,skipTaskbar:true});
  try {
    await child.loadURL("data:text/html,F11");
    assert.equal(await tick(child,{isAutoRepeat:true}),true);
    assert.equal(await tick(child,{control:true}),false);
    assert.equal(attempts,0);
    if (!realShell) {
      failure = "ERR host-coverage"; remaining = 1;
      await tick(child,{});await until(()=>notice.includes("已恢复窗口"));await settle();
      assert.equal(wallpaperOn,false);assert.equal(wallpaperWindows.size,0);
      assert.equal(await win.webContents.executeJavaScript("document.body.classList.contains('wallpaper-mode')"),false);
      assert.match(await win.webContents.executeJavaScript("document.getElementById('toast').textContent"),/显示器/);
      failure="ERR no-host";remaining=1;
    }
    win.focus();press(win);
    await until(()=>wallpaperOn);await settle();
    assert.match(notice,/全局 F11 不可用/);
    assert.equal(wallpaperWindows.size,screen.getAllDisplays().length);
    // A focused Tangli tool can restore the pond when registration failed.
    child.show();child.focus();press(child);
    await until(()=>!wallpaperOn&&!toggleBusy);assert.equal(wallpaperWindows.size,0);
    assert.equal(readPref(),false);
    assert.ok(attempts >= (realShell?1:3));
    console.log(JSON.stringify({ok:true,realShell,attempts,displays:screen.getAllDisplays().length}));
  } finally {
    if (wallpaperOn || wallpaperWindows.size) await leaveSpecial(false,false);
    child.destroy();
  }
}
const runner=new Module(entry,module);runner.filename=entry;runner.paths=Module._nodeModulePaths(root);
const injection="\napp.whenReady().then(()=>("+verify.toString()+")("+desktop+")).then(()=>app.quit(),err=>{console.error(err);app.exit(1)});";
runner._compile(fs.readFileSync(entry,"utf8")+injection,entry);
