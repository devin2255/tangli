// Exercise the real Electron windows with isolated settings and a temporary drive.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { createNative } = require("../dock/native");

const run = promisify(execFile);
const root = path.join(__dirname, "..");
const packaged = process.argv.slice(2).find((value) => !value.startsWith("--"));
const exe = packaged ? path.resolve(packaged) : path.join(root, "node_modules", "electron", "dist", "electron.exe");
const testTakeoverRetry = process.argv.includes("--takeover-retry");
const testTrayPanel = process.argv.includes("--tray-panel");
const testRealTray = process.argv.includes("--real-tray");
const testAppsPanel = process.argv.includes("--apps-panel");
const testPreviewOnly = process.argv.includes("--window-preview");
const testVisibility = process.argv.includes("--visibility-modes");
const testDockMenu = process.argv.includes("--dock-menu");
const testDockLayout = process.argv.includes("--dock-layout") || testDockMenu;
const testFrostedGlass = process.argv.includes("--frosted-glass");
const testLiquidGlass = process.argv.includes("--liquid-glass");
const testPopupDismiss = process.argv.includes("--popup-dismiss");
const testFrequent = process.argv.includes("--frequent-apps");
const testAppSwitch = process.argv.includes("--app-switch") || testPreviewOnly;
const testGuard = process.argv.includes("--taskbar") || testTakeoverRetry || testTrayPanel || testAppsPanel || testAppSwitch || testVisibility || testDockLayout || testFrequent || testFrostedGlass || testLiquidGlass || testPopupDismiss;
const testClose = process.argv.includes("--close-window");
const testWallpaper = process.argv.includes("--wallpaper-journal");
const testClash = process.argv.includes("--clash-verge");
const testShowDesktop = process.argv.includes("--show-desktop");
const testToggle = process.argv.includes("--toggle-dock");
const testPondLayout = process.argv.includes("--pond-layout");
const clashAppId = "io.github.clash-verge-rev.clash-verge-rev";

async function wait(label, check, milliseconds = 12000) {
  let last;
  const until = Date.now() + milliseconds;
  while (Date.now() < until) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) { last = error; }
    await delay(100);
  }
  throw new Error(label + (last ? ": " + last.message : " timed out"));
}

async function portNumber() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function debuggerPage(url, isPage = true) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const calls = new Map();
  let id = 0;
  function command(method, params = {}) {
    const request = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { calls.delete(request); reject(new Error(method + " timed out")); }, 8500);
      calls.set(request, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: request, method, params }));
    });
  }
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Page.javascriptDialogOpening") {
      void command("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    }
    if (!calls.has(message.id)) return;
    const call = calls.get(message.id);
    calls.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(new Error(message.error.message));
    else call.resolve(message.result);
  });
  if (isPage) await command("Page.enable");
  return {
    command, close: () => socket.close(),
    async eval(expression) {
      const response = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    },
  };
}

async function main() {
  assert.equal(process.platform, "win32");
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "tangli-dock-ui-"));
  const data = path.join(directory, "profile");
  const fixture = path.join(directory, "fixtures");
  await fs.mkdir(data);
  await fs.mkdir(fixture);
  const port = await portNumber();
  const file = path.join(fixture, "塘里独立索引烟测.txt");
  await fs.writeFile(file, "Tangli test fixture");
  await fs.mkdir(path.join(fixture, "塘里验收文件夹"));
  const native = createNative(path.join(directory, "helper"));
  const binary = await native.executable();
  const sys = path.join(process.env.SystemRoot, "System32");
  const subst = path.join(sys, "subst.exe");
  const ps = path.join(sys, "WindowsPowerShell", "v1.0", "powershell.exe");
  const compiler = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const probe = path.join(directory, "visual-probe.exe");
  const uiLibraries = ["WindowsBase", "UIAutomationClient", "UIAutomationTypes"].map(name => "/r:" + path.join(path.dirname(compiler), "WPF", name + ".dll"));
  await run(compiler, ["/nologo", "/codepage:65001", "/target:exe", "/out:" + probe, "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll",
    "/r:System.Web.Extensions.dll", ...uiLibraries, path.join(root, "tools", "dock-visual-fixture.cs")], { windowsHide: true });
  const inspect = async (pid, png) => JSON.parse((await run(probe, ["inspect", String(pid), ...(png ? [png] : [])], { windowsHide: true })).stdout);
  const proofs = process.env.TANGLI_DOCK_PROOFS || directory;
  await fs.mkdir(proofs, { recursive: true });
  const nativeDir = path.join(data, "dock", "taskbar-restore.txt");
  const taskbar = async () => Number((await run(binary, ["taskbar-state"], { windowsHide: true })).stdout.trim());
  const workHeight = async () => Number((await run(ps, ["-NoProfile", "-Command",
    "Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.Screen]::PrimaryScreen.WorkingArea.Height"], { windowsHide: true })).stdout.trim());
  const before = await taskbar();
  const previousArea = testGuard ? await workHeight() : null;
  const desktopIcons = async (...names) => (await run(probe, ["desktop-icons", ...names], { windowsHide: true })).stdout.trim();
  const desktopIconsBefore = testGuard ? await desktopIcons() : null;
  const desktop = testGuard ? (await run(ps, ["-NoProfile", "-Command",
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); [Environment]::GetFolderPath('DesktopDirectory')"], { windowsHide: true })).stdout.trim() : "";
  if (testGuard) assert.ok(path.isAbsolute(desktop), "Windows desktop folder is available");
  const shortcutName = path.basename(directory);
  const desktopLink = path.join(desktop, shortcutName + ".lnk");
  const newDesktopLink = path.join(desktop, shortcutName + "-new.lnk");
  const makeDesktopLink = (link, target = path.join(sys, "notepad.exe"), args = "") => run(ps, ["-NoProfile", "-Command",
    "$link=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TANGLI_DESKTOP_LINK); $link.TargetPath=$env:TANGLI_TEST_TARGET; $link.Arguments=$env:TANGLI_TEST_ARGS; $link.Save()"],
    { windowsHide: true, env: { ...process.env, TANGLI_DESKTOP_LINK: link, TANGLI_TEST_TARGET: target, TANGLI_TEST_ARGS: args } });
  const cursor = (...values) => run(probe, ["cursor", ...values.map(String)], { windowsHide: true });
  const previousCursor = testGuard ? JSON.parse((await cursor()).stdout) : null;
  let drive, child, appFixture, secondFixture, maximizedFixture, plate, browser, browserPid;
  const pages = [];
  let consoleErrors = "";
  let targets;
  async function page(ending) {
    const target = await wait("window " + ending, async () => {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return targets.find((candidate) => candidate.url.endsWith(ending));
    });
    const opened = await debuggerPage(target.webSocketDebuggerUrl);
    pages.push(opened);
    return opened;
  }
  function launch() {
    const args = [`--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1"];
    if (!packaged) args.push(root);
    child = spawn(exe, args, {
      cwd: root, windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, TANGLI_TEST_MODE: "1", TANGLI_TEST_USER_DATA: data },
    });
    child.stderr.setEncoding("utf8").on("data", (part) => { consoleErrors = (consoleErrors + part).slice(-4000); });
  }
  async function stop() {
    if (browser) {
      await Promise.race([browser.command("Browser.close").catch(() => {}), delay(700)]);
      await delay(400);
      if (browserPid) {
        const reachable = await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false);
        if (reachable) {
          try { process.kill(browserPid); } catch { /* Already closed. */ }
        }
      }
    }
    if (child?.exitCode === null) child.kill();
  }
  async function openedSettings() {
    const pond = await page("/web/index.html");
    await wait("Pond ready", () => pond.eval("document.readyState === 'complete' && !!window.Pond && !!window.desktopTools"));
    const clicked = await pond.eval(`(() => { document.getElementById("pond").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 200, clientY: 200 }));
      const button = [...document.querySelectorAll("#menu button")].find(b => b.textContent === "Dock 设置");
      if (button) button.click(); return !!button; })()`);
    assert.equal(clicked, true, "settings reachable from the normal pond menu");
    const settings = await page("/web/dock/settings.html");
    await wait("Dock settings ready", () => settings.eval("document.readyState === 'complete' && !!document.querySelector('[data-material][aria-pressed=true]')"));
    return { pond, settings };
  }
  async function checkFrostedGlass(settings) {
    await settings.eval("window.tangliDock.save({material:'frosted',layout:'full',edge:'bottom',visibilityMode:'always'})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await wait("frosted Dock is visible", async () => (await inspect(browserPid)).visible);
    assert.equal(await settings.eval("document.getElementById('opacity-label').textContent"), "玻璃透明度");
    const modeFile = path.join(directory, "plate-mode.txt");
    plate = spawn(probe, ["plate", path.join(root, "web", "pond-bed.jpg"), modeFile], { windowsHide: true, stdio: "ignore" });
    await delay(600);
    const measured = {};
    for (const level of [0, 50, 100]) {
      const preview = await settings.eval(`(() => {
        const slider = document.getElementById('opacity');
        slider.value = ${level};
        slider.dispatchEvent(new Event('input', {bubbles: true}));
        slider.dispatchEvent(new Event('change', {bubbles: true}));
        return [document.getElementById('opacity-readout').textContent,
          document.querySelector('[data-material=frosted] .sample').style.getPropertyValue('--glass-transparency')];
      })()`);
      assert.deepEqual(preview, [level + "%", String(level / 100)]);
      await wait("transparency is applied and saved", () => settings.eval(`window.tangliDock.state().then(s => s.settings.glassTransparency === ${level})`));
      await fs.writeFile(modeFile, "pattern");
      await delay(600);
      measured[level] = await inspect(browserPid, path.join(proofs, `frosted-${level}-pattern.png`));
      await fs.writeFile(modeFile, "scene");
      await delay(500);
      await inspect(browserPid, path.join(proofs, `frosted-${level}.png`));
    }
    await settings.eval("document.querySelector('[data-material=transparent]').click()");
    await wait("clear Dock is rendered", () => dock.eval("document.getElementById('bar').dataset.material === 'transparent'"));
    await fs.writeFile(modeFile, "pattern");
    await delay(600);
    const clear = await inspect(browserPid, path.join(proofs, "clear-pattern.png"));
    await settings.eval("document.querySelector('[data-material=lotus]').click()");
    await wait("lotus keeps its own bottom-plate opacity", () => settings.eval(`document.getElementById('opacity-readout').textContent === '78%'`));
    await settings.eval("document.querySelector('[data-material=frosted]').click()");
    await wait("frosted transparency is kept on switching materials", () => settings.eval(`document.getElementById('opacity-readout').textContent === '100%'`));
    await delay(250);
    const engine = await dock.eval("document.getElementById('bar').dataset.backdrop");
    console.log("Glass pixel probe", JSON.stringify({ engine, measured, clear }));
    assert.ok(clear.broad > 55, "test pattern is visible on the screen");
    assert.ok(measured[100].broad > measured[50].broad && measured[50].broad > measured[0].broad, "each step reveals more of the background");
    assert.ok(measured[100].broad > clear.broad * .35, "maximum transparency reveals broad background shapes");
    if (engine === "native") assert.ok(measured[100].fine < clear.fine * .25, "fine details remain blurred at maximum transparency");
    console.log("PASS the real Dock gets clearer along the slider with independent Lotus settings");
    await settings.eval("window.tangliDock.save({layout:'floating',edge:'right'})");
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      await wait("side Dock stays frosted during takeover", async () =>
        !(await inspect(browserPid)).taskbarVisible && await dock.eval(`(() => {
          const bar = document.getElementById('bar');
          return bar.dataset.material === 'frosted' && bar.dataset.edge === 'right'
            && bar.style.getPropertyValue('--glass-transparency') === '1';
        })()`));
      console.log("PASS the floating side Dock keeps the glass setting during taskbar takeover");
    } finally {
      await settings.eval("window.tangliDock.takeover(false)");
      await wait("Windows restores the previous taskbar and desktop icon settings", async () =>
        await taskbar() === before && await desktopIcons() === desktopIconsBefore);
    }
  }

  async function checkPopupDismiss(pond, settings) {
    const shell = native.client("desktop", ["0"]);
    try {
      await shell.request("dismiss-flyout", { start: true, opening: false });
      await shell.request("dismiss-flyout", { start: false, opening: false });
    } finally { shell.stop(); }
    await settings.eval("window.tangliDock.save({layout:'full',edge:'bottom',visibilityMode:'always'})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock is ready before takeover", async () => (await inspect(browserPid)).visible);
    const open = (id) => dock.eval(`document.getElementById(${JSON.stringify(id)}).getAttribute('aria-expanded') === 'true'`);
    const foreground = async () => {
      const { stdout } = await run(probe, ["foreground-info"], { windowsHide: true });
      return JSON.parse(stdout);
    };
    const onStart = async () => /^(StartMenuExperienceHost|SearchApp|SearchHost|SearchUI)$/i.test((await foreground()).process);
    const onNetwork = async () => {
      const { process, cls } = await foreground();
      return /^(ShellExperienceHost|ShellHost)$/i.test(process) ||
        (/^explorer$/i.test(process) && cls === "XamlExplorerHostIslandWindow");
    };
    let desktopShown = false, wallpaper = false, stage = "takeover";
    const showDesktop = () => dock.eval("window.tangliDock.command('desktop')");
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      wallpaper = await pond.eval("window.wallpaper.toggle().then(s => s.on)");
      assert.equal(wallpaper, true);
      await showDesktop();
      desktopShown = true;
      const bounds = await wait("visible Dock under takeover", async () => {
        const result = await inspect(browserPid);
        return result.visible && !result.taskbarVisible && result;
      });
      const [width, height, dpr] = await pond.eval("[innerWidth, innerHeight, devicePixelRatio]");
      const monitorY = bounds.y + bounds.height - Math.round(height * dpr);
      async function clickButton(page, id, originX, originY) {
        const [x, y] = await page.eval(`(() => {
          const r = document.querySelector(${JSON.stringify(id)}).getBoundingClientRect();
          return [${originX} + r.left + r.width / 2, ${originY} + r.top + r.height / 2];
        })()`);
        await cursor(Math.round(bounds.x + x * dpr), Math.round(monitorY + y * dpr), "click");
      }
      const tapDock = (id) => clickButton(dock, "#" + id, 0, height - bounds.height / dpr);
      const [dockX, dockY] = await dock.eval("[screenX, screenY]");
      const clickPanelButton = async (panel, id) => {
        const [x, y] = await panel.eval("[screenX, screenY]");
        await clickButton(panel, id, x - dockX, y - dockY + height - bounds.height / dpr);
      };
      const showSystem = async () => {
        await tapDock("system");
        const panel = await page("/web/dock/system.html");
        await wait("the system panel is visible", () => panel.eval("document.visibilityState === 'visible' && !!document.querySelector('#system-panel[data-material]')"));
        return panel;
      };
      const outside = () => cursor(Math.round(bounds.x + width * dpr * .75), Math.round(monitorY + height * dpr * .28), "click");
      await pond.eval(`window.waterPresses = 0;
        document.getElementById('pond').addEventListener('pointerdown', () => window.waterPresses++)`);
      await outside();
      await wait("Windows forwards a real click to the wallpaper", () => pond.eval("window.waterPresses === 1"));

      stage = "Apps";
      await tapDock("apps");
      await wait("Apps panel opens", () => open("apps"));
      const apps = await page("/web/dock/apps.html");
      await wait("Apps panel is ready for clicks", () => apps.eval("document.readyState === 'complete' && document.visibilityState === 'visible'"));
      await clickPanelButton(apps, "#apps-desktop");
      await wait("click inside Apps switches tabs", () => apps.eval("document.getElementById('apps-desktop').getAttribute('aria-selected') === 'true'"));
      assert.equal(await open("apps"), true);
      await outside();
      await wait("outside click closes Apps and still reaches the pond", async () => !await open("apps") && await pond.eval("window.waterPresses === 2"));
      console.log("PASS click inside Apps switches tabs and click outside still reaches the pond");

      stage = "Background Apps";
      await tapDock("tray");
      await wait("background apps opens", () => open("tray"));
      await outside();
      await wait("outside click closes background apps", async () => !await open("tray"));

      stage = "system menu";
      await showSystem();
      await outside();
      await wait("outside click closes the system menu", async () => !await open("system"));

      stage = "volume";
      await clickPanelButton(await showSystem(), '[data-action="volume"]');
      const volume = await page("/web/dock/volume.html");
      await wait("volume popup opens", () => volume.eval("document.visibilityState === 'visible'"));
      await outside();
      await wait("outside click closes the volume popup", async () => !await open("system"));

      stage = "Windows Start";
      await dock.eval(`document.getElementById('start').addEventListener('click', () => { window.startWasClicked = true; }, {once:true})`);
      await tapDock("start");
      await wait("the Start button receives the click", () => dock.eval("window.startWasClicked === true"));
      await wait("native Windows Start opens", onStart);
      await outside();
      await wait("outside click closes the native Windows Start menu", async () => !await onStart());

      stage = "network";
      await clickPanelButton(await showSystem(), '[data-action="network-flyout"]');
      await wait("Windows network flyout opens", onNetwork);
      await outside();
      await wait("outside click closes the network flyout", async () => !await onNetwork());
      console.log("PASS real wallpaper clicks dismiss Apps, Background Apps, the system menu, Volume, Windows Start, and Network");
    } catch (error) {
      console.error("Popup dismissal test at " + stage + ":", error.message, await foreground().catch(() => null));
      throw error;
    } finally {
      await dock.eval("window.tangliDock.command('dismiss')").catch(() => {});
      if (desktopShown) await showDesktop().catch(() => {});
      await settings.eval("window.tangliDock.takeover(false)").catch((error) => console.error("Restore taskbar:", error.message));
      if (wallpaper) await pond.eval("window.wallpaper.toggle()").catch((error) => console.error("Leave wallpaper:", error.message));
      await wait("Windows restores the previous taskbar state", async () => await taskbar() === before);
    }
  }

  async function checkLiquidGlass(pond, settings) {
    await settings.eval("window.tangliDock.save({layout:'floating',edge:'bottom',visibilityMode:'always'})");
    await settings.eval("window.tangliDock.enabled(true)");
    await settings.eval("document.querySelector('[data-material=liquid]').click()");
    const dock = await page("/web/dock/bar.html");
    await wait("liquid material appears on the Dock", () => dock.eval("document.querySelector('#bar').dataset.material === 'liquid'"));
    assert.equal(await pond.eval("!!document.getElementById('dock-glass')"), false, "the lens is inactive in an ordinary pond window");

    let wallpaper = false, desktopShown = false;
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      await pond.eval(`for (const [key, value] of [['season','summer'],['time','noon'],['weather','rain']]) window.scenePreview.set(key, value);
        document.getElementById('journal-hide').click()`);
      wallpaper = await pond.eval("window.wallpaper.toggle().then(s => s.on)");
      assert.equal(wallpaper, true);
      await wait("pond displays the lens at the bottom Dock", () => pond.eval(`(() => {
        const lens = document.querySelector('#dock-glass');
        return lens?.width > 100 && lens.getBoundingClientRect().bottom >= innerHeight - 9;
      })()`));
      const measured = await pond.eval(`(() => {
        const lens = document.getElementById('dock-glass');
        const bounds = lens.getBoundingClientRect();
        const pattern = document.createElement('canvas');
        pattern.width = innerWidth;
        pattern.height = innerHeight;
        const grid = pattern.getContext('2d');
        grid.fillStyle = '#101010';
        grid.fillRect(0, 0, pattern.width, pattern.height);
        for (let row = -12; row <= 16; row++) {
          grid.fillStyle = 'rgb(' + (88 + row * 7) + ' 76 24)';
          grid.fillRect(0, bounds.top + row, pattern.width, 1);
        }
        window.PondDockGlass.draw(pattern, innerWidth, innerHeight, performance.now() + 50, 'quality');
        const effect = lens.getContext('2d');
        const mid = Math.floor(lens.width / 2);
        return { edge: [...effect.getImageData(mid, 3, 1, 1).data],
          center: effect.getImageData(mid, Math.floor(lens.height / 2), 1, 1).data[3],
          corner: effect.getImageData(0, 0, 1, 1).data[3] };
      })()`);
      assert.ok(measured.edge[3] > 180 && measured.edge[0] < 95, `glass edge samples the scene above it: ${JSON.stringify(measured)}`);
      assert.equal(measured.center, 0, "the middle leaves the original pond entirely visible");
      assert.equal(measured.corner, 0, "the lens stays inside the rounded corner");
      console.log("PASS the live pond lens bends background pixels inside the rounded border");
      await dock.eval("window.tangliDock.command('desktop')");
      desktopShown = true;
      await pond.eval(`(() => {
        const lens = document.getElementById('dock-glass').getBoundingClientRect();
        const marker = document.createElement('div');
        marker.id = 'glass-visual-probe';
        Object.assign(marker.style, {position:'fixed', left:lens.left + 'px', top:(lens.top - 48) + 'px',
          width:lens.width + 'px', height:'32px', zIndex:999999, background:'#fa13de'});
        document.body.append(marker);
      })()`);
      const bounds = await inspect(browserPid);
      const dpr = await pond.eval("devicePixelRatio");
      await wait("the real desktop shows the pond behind the Dock", async () => {
        const pixel = JSON.parse((await run(probe, ["pixel", String(Math.round(bounds.x + bounds.width / 2)),
          String(Math.round(bounds.y - 32 * dpr))], { windowsHide: true })).stdout);
        return pixel.every((color, i) => Math.abs(color - [250, 19, 222][i]) <= 2);
      });
      await pond.eval(`document.getElementById('glass-visual-probe').remove();
        for (const id of ['hint', 'toast']) document.getElementById(id).classList.add('hidden')`);
      await delay(1300);
      await inspect(browserPid, path.join(proofs, "liquid-glass-rain.png"));

      await settings.eval("window.tangliDock.save({edge:'right'})");
      await wait("lens follows the right Dock", () => pond.eval(`(() => {
        const lens = document.getElementById('dock-glass');
        const rect = lens?.getBoundingClientRect();
        return rect?.height > rect?.width && rect.right >= innerWidth - 9;
      })()`));
      await settings.eval("window.tangliDock.save({visibilityMode:'auto'})");
      await cursor(120, 110);
      await wait("autohide clears the lens", () => pond.eval("!document.getElementById('dock-glass')"));
      await settings.eval("window.tangliDock.save({visibilityMode:'always'})");
      await wait("making the Dock visible restores the lens", () => pond.eval("!!document.getElementById('dock-glass')"));
      await settings.eval("document.querySelector('[data-material=frosted]').click()");
      await wait("changing the material releases the lens", () => pond.eval("!document.getElementById('dock-glass')"));
      await settings.eval("document.querySelector('[data-material=liquid]').click()");
      await wait("switching back recreates the lens", () => pond.eval("!!document.getElementById('dock-glass')"));
      await dock.eval("window.tangliDock.command('desktop')");
      desktopShown = false;
      wallpaper = await pond.eval("window.wallpaper.toggle().then(s => s.on)");
      assert.equal(wallpaper, false);
      await wait("returning to the window releases the lens", () => pond.eval("!document.getElementById('dock-glass')"));
      console.log("PASS the lens follows the Dock and stops on autohide, other materials, and leaving wallpaper mode");
    } finally {
      if (desktopShown) await dock.eval("window.tangliDock.command('desktop')").catch(() => {});
      if (wallpaper) await pond.eval("window.wallpaper.toggle()").catch(() => {});
      await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
      await wait("Windows restores the previous desktop", async () => await taskbar() === before && await desktopIcons() === desktopIconsBefore);
    }
  }
  async function checkToggle(settings) {
    const visible = async () => (await inspect(browserPid)).visible;
    const clickToggle = () => settings.eval("document.querySelector('#enabled').click()");
    const saved = () => settings.eval("window.tangliDock.state().then(s => s.settings)");
    const barReady = (dock) => dock.eval(`(() => {
      const bar = document.getElementById('bar');
      const tiles = [...bar.querySelectorAll('.item')];
      const pin = tiles.find(tile => tile.title === 'Shortcut fixture');
      return !bar.hidden && bar.dataset.material === 'lotus' && bar.dataset.magnify === 'true'
        && bar.style.getPropertyValue('--glass-opacity') === '0.67'
        && pin?.querySelector('img').naturalWidth > 0
        && tiles.some(tile => tile.title === 'visual-probe' && tile.dataset.running === 'true');
    })()`);
    await settings.eval("window.tangliDock.save({ material: 'lotus', magnify: true, opacity: 67 })");
    appFixture = spawn(probe, ["foreground"], { windowsHide: true, stdio: "ignore" });
    const original = await saved();
    for (let cycle = 1; cycle <= 6; cycle++) {
      await clickToggle();
      const dock = await page("/web/dock/bar.html");
      await wait(`visible Dock ${cycle} restores style, pin icon and running app`, async () => await visible() && await barReady(dock));
      assert.deepEqual(await saved(), { ...original, enabled: true });
      if (cycle === 6) {
        await dock.command("Page.reload");
        await wait("reloaded Dock is repopulated", async () => await visible() && await barReady(dock));
      }
      await clickToggle();
      await wait(`Dock ${cycle} closes`, async () => {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        return !targets.some((target) => target.url.endsWith("/web/dock/bar.html")) && !await visible();
      });
      assert.deepEqual(await saved(), original);
    }
    console.log("PASS six Dock toggle cycles restore saved lotus appearance, pin icons and running windows; live Dock reload succeeds");
  }
  async function checkTakeoverRetry(settings) {
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock initializes", () => dock.eval("!!document.querySelector('#bar').dataset.edge"));
    const shellBefore = await inspect(browserPid);
    const restored = async () => await taskbar() === before && await desktopIcons() === desktopIconsBefore &&
      (await inspect(browserPid)).taskbarVisible === shellBefore.taskbarVisible &&
      !await fs.access(nativeDir).then(() => true, () => false);
    appFixture = spawn(probe, ["reshow-taskbar", nativeDir], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
    let messages = "";
    appFixture.stdout.setEncoding("utf8").on("data", (chunk) => { messages += chunk; });
    await wait("watch taskbar transition", () => messages.includes("watching"));
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      assert.equal(appFixture.exitCode, 0, "The taskbar show burst completed before takeover was confirmed");
      assert.equal((await taskbar()) & 1, 1);
      assert.equal((await inspect(browserPid)).taskbarVisible, false);
      assert.equal(await desktopIcons(), "hidden");
      await delay(450);
      assert.equal(await settings.eval("window.tangliDock.state().then(s => s.takeover)"), true);
      assert.equal((await inspect(browserPid)).taskbarVisible, false);
    } finally {
      if (appFixture.exitCode === null) appFixture.kill();
      await settings.eval("window.tangliDock.takeover(false)");
      await wait("taskbar and desktop icons restored", restored);
    }
    assert.equal(await workHeight(), previousArea);
    await wait("takeover can be enabled again after restoring", async () =>
      (await settings.eval("window.tangliDock.takeover(true)")).takeover);
    assert.equal((await inspect(browserPid)).taskbarVisible, false);
    await run(path.join(sys, "taskkill.exe"), ["/F", "/PID", String(browserPid)], { windowsHide: true });
    await wait("taskbar and desktop icons restore after forced exit", restored);
    assert.equal(await workHeight(), previousArea);
    console.log("PASS takeover retries taskbar hiding and restores Explorer after normal and forced exit");
  }
  async function checkTrayPanel(settings) {
    const fixtureName = "Tangli tray acceptance " + path.basename(directory).slice(-6);
    const events = path.join(directory, "tray-events.txt");
    await settings.eval("window.tangliDock.save({material:'lotus', edge:'bottom', visibilityMode:null})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock ready", () => dock.eval("document.querySelector('#bar').dataset.material === 'lotus'"));
    const open = () => dock.eval("document.getElementById('tray').click()");
    const reopen = async () => {
      await wait("Previous tray target has closed", async () => {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        return !list.some((entry) => entry.url.endsWith("/web/dock/tray.html"));
      });
      await open();
      return page("/web/dock/tray.html");
    };
    const target = `[...document.querySelectorAll('#tray-items button')].find(el => el.title === ${JSON.stringify(fixtureName)})`;
    const present = (panel) => wait("application registers a live tray tile", () =>
      panel.eval(`(${target})?.querySelector('img').naturalWidth > 0`));
    const shellHidden = async () => !(await inspect(browserPid)).taskbarVisible &&
      (await run(probe, ["tray-overflow"], { windowsHide: true })).stdout.trim() === "False";
    const geometry = (panel) => panel.eval("({left:screenX, top:screenY, right:screenX+outerWidth,bottom:screenY+outerHeight})");
    const eventsContain = (kind) => wait("native tray event " + kind, async () =>
      (await fs.readFile(events, "utf8").catch(() => "")).split(/\r?\n/).includes(kind));
    const anchor = () => dock.eval(`(() => {
      const r=document.getElementById('tray').getBoundingClientRect();
      return {x:screenX+r.x+r.width/2, y:screenY+r.y+r.height/2, left:screenX, top:screenY, right:screenX+outerWidth};
    })()`);
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      await open();
      const first = await page("/web/dock/tray.html");
      await wait("tray panel is ready", () => first.eval("document.querySelector('#tray-panel').dataset.material === 'lotus'"));
      assert.ok(await shellHidden(), "Opening the Dock popup must keep both native shell surfaces hidden");
      assert.equal(await first.eval(`Boolean(${target})`), false);
      appFixture = spawn(probe, ["tray-fixture", fixtureName, events], { windowsHide: true, stdio: "ignore" });
      await present(first);
      const a = await anchor(), p = await geometry(first);
      assert.ok(p.bottom <= a.top && p.left < a.x && p.right > a.x, JSON.stringify({ a, p }));
      await first.eval(`(${target}).click()`);
      await eventsContain("invoke");
      await wait("popup dismissed after activation", () => dock.eval("document.querySelector('#tray').getAttribute('aria-expanded') === 'false'"));
      assert.ok(await shellHidden());

      const second = await reopen();
      await present(second);
      const tile = await second.eval(`(() => {
        const r=(${target}).getBoundingClientRect();
        return [Math.round((screenX + r.x + r.width / 2) * devicePixelRatio),
          Math.round((screenY + r.y + r.height / 2) * devicePixelRatio)];
      })()`);
      await cursor(...tile, "right");
      await eventsContain("context");
      assert.ok(await shellHidden(), "Native app menus must keep the Windows taskbar hidden");
      await wait("popup dismissed after context", () => dock.eval("document.querySelector('#tray').getAttribute('aria-expanded') === 'false'"));

      if (testRealTray) {
        const client = native.client("desktop", ["0"]);
        const windows = async () => (await client.request("windows", { monitorWindow: "0" })).windows;
        try {
          for (const [name, executable] of [["微信", /\\(?:weixin|wechat)\.exe$/i], ["Clash Verge", /\\clash-verge\.exe$/i]]) {
            const match = (item) => executable.test(item.path || "");
            const original = (await windows()).filter(match).find((item) => item.title.startsWith(name));
            try {
              if (original) {
                await run(probe, ["hide", original.id], { windowsHide: true });
                await wait(name + " window is hidden", async () => !(await windows()).some((item) => item.id === original.id));
              }
              const panel = await reopen();
              const tile = `[...document.querySelectorAll('#tray-items button')].find(el => el.title.startsWith(${JSON.stringify(name)}))`;
              await wait(name + " tray entry appears", () => panel.eval(`Boolean(${tile})`));
              await panel.eval(`(${tile}).click()`).catch(() => {});
              await wait(name + " becomes foreground through the Dock tray", async () =>
                (await windows()).some((item) => match(item) && item.active && !item.minimized));
              assert.ok(await shellHidden(), "Activating " + name + " must keep the Windows taskbar and overflow hidden");
              console.log("PASS Dock tray opens " + name);
            } finally {
              if (original && !(await windows()).some((item) => item.id === original.id))
                await run(probe, ["show", original.id], { windowsHide: true }).catch(() => {});
            }
          }
        } finally { client.stop(); }
      }

      await settings.eval("window.tangliDock.takeover(false)");
      await wait("Windows taskbar restored", async () => await taskbar() === before && !(await fs.access(nativeDir).then(() => true, () => false)));
      await settings.eval("window.tangliDock.save({showTrayInCoexist:true})");
      await wait("Optional tray is visible in coexistence", () => dock.eval("!document.querySelector('#tray').hidden"));
      for (const edge of ["left", "right"]) {
        await settings.eval(`window.tangliDock.save({edge:${JSON.stringify(edge)}})`);
        await wait("Dock changes edge", () => dock.eval(`document.querySelector('#bar').dataset.edge === ${JSON.stringify(edge)}`));
        const side = await reopen();
        await present(side);
        const sideAnchor = await anchor(), sidePanel = await geometry(side);
        const opensInward = edge === "left" ? sidePanel.left >= sideAnchor.right : sidePanel.right <= sideAnchor.left;
        assert.ok(opensInward && sidePanel.top < sideAnchor.y && sidePanel.bottom > sideAnchor.y, JSON.stringify({ sideAnchor, sidePanel }));
        if (edge === "left") await side.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))").catch(() => {});
        else await open();
        await wait("Popup dismisses", () => dock.eval("document.querySelector('#tray').getAttribute('aria-expanded') === 'false'"));
      }
    } finally {
      if (appFixture?.exitCode === null) appFixture.kill();
      await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
    }
    console.log("PASS Dock tray anchors to bottom and side, discovers a new app, invokes and opens the native context menu, keeps the shell hidden");
  }
  async function checkAppsPanel(settings) {
    const marker = path.join(directory, "shortcut-opened.txt");
    const newName = shortcutName + "-new";
    const sharedName = shortcutName + "-public";
    const publicDesktop = (await run(ps, ["-NoProfile", "-Command",
      "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); [Environment]::GetFolderPath('CommonDesktopDirectory')"],
      { windowsHide: true })).stdout.trim();
    const publicLink = path.isAbsolute(publicDesktop) ? path.join(publicDesktop, sharedName + ".lnk") : null;
    let sharedCreated = false;
    const tile = (name) => `[...document.querySelectorAll('#apps-items .apps-launch')].find(el=>el.querySelector('.apps-name').textContent===${JSON.stringify(name)})`;
    const activateTab = (panel, name) => panel.eval(`document.querySelector('#apps-${name}').click()`);
    await makeDesktopLink(desktopLink);
    await settings.eval("window.tangliDock.save({material:'lotus', edge:'bottom', visibilityMode:null})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock Apps button is visible", () => dock.eval("!document.querySelector('#bar').hidden"));
    const toggle = () => dock.eval("document.querySelector('#apps').click()");
    const dismissed = () => wait("Apps panel dismissed", () => dock.eval("document.querySelector('#apps').getAttribute('aria-expanded') === 'false'"));
    const open = async () => {
      await toggle();
      const panel = await page("/web/dock/apps.html");
      await wait("Apps panel renderer is initialized", () => panel.eval("!!document.querySelector('#apps-panel[data-material]')"));
      return panel;
    };
    const measure = (panel) => panel.eval("({x:screenX,y:screenY,width:outerWidth,height:outerHeight})");
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      const panel = await open();
      await wait("Common shows configured pins with their icons", () => panel.eval(`(${tile("Shortcut fixture")})?.querySelector('img').naturalWidth > 0`));
      const bar = await measure(dock);
      const bounds = await measure(panel);
      const anchorX = await dock.eval("screenX + document.querySelector('#apps').getBoundingClientRect().x + document.querySelector('#apps').offsetWidth/2");
      assert.ok(bounds.y + bounds.height < bar.y && bounds.x <= anchorX && bounds.x + bounds.width >= anchorX);
      const hidden = await inspect(browserPid);
      assert.equal(hidden.taskbarVisible, false);
      assert.equal(await desktopIcons(), "hidden");
      await activateTab(panel, "desktop");
      await wait("A hidden desktop shortcut is visible in the panel", () => panel.eval(`Boolean(${tile(shortcutName)})`));
      if (publicLink) {
        await makeDesktopLink(publicLink).catch(() => {});
        sharedCreated = await fs.access(publicLink).then(() => true, () => false);
        if (sharedCreated) {
          await wait("Public desktop shortcut appears in the panel", () => panel.eval(`(${tile(sharedName)})?.title.endsWith('公共桌面')`));
          console.log("PASS Dock Apps panel reads the public desktop");
        }
      }
      await makeDesktopLink(newDesktopLink, probe, `shortcut-marker "${marker}"`);
      await wait("New desktop shortcut appears without reopening", () => panel.eval(`Boolean(${tile(newName)})`));
      await fs.unlink(desktopLink);
      await wait("Removed shortcut disappears", () => panel.eval(`!(${tile(shortcutName)})`));
      await panel.eval(`(${tile(newName)}).parentElement.querySelector('.apps-pin').click()`);
      await activateTab(panel, "common");
      await wait("Pinned desktop shortcut appears in Common", () => panel.eval(`Boolean(${tile(newName)})`));
      await activateTab(panel, "desktop");
      await wait("Original desktop shortcut still exists", () => panel.eval(`Boolean(${tile(newName)})`));
      if (process.env.TANGLI_DOCK_PROOFS) {
        const shot = await panel.command("Page.captureScreenshot", { format: "png" });
        await fs.writeFile(path.join(proofs, "apps-desktop.png"), Buffer.from(shot.data, "base64"));
      }
      await panel.eval(`(${tile(newName)}).click()`);
      await wait("Shortcut launches its original target with its arguments", () => fs.readFile(marker, "utf8").then((value) => value === "launched", () => false));
      await dismissed();
      assert.equal((await inspect(browserPid)).taskbarVisible, false);
      await settings.eval("window.tangliDock.takeover(false)");
      await wait("Windows taskbar restored", async () => await taskbar() === before);
      for (const edge of ["left", "right"]) {
        await settings.eval(`window.tangliDock.save({edge:${JSON.stringify(edge)}})`);
        await wait("Dock changes edge", () => dock.eval(`document.querySelector('#bar').dataset.edge === ${JSON.stringify(edge)}`));
        const side = await open();
        const [bar, panel] = await Promise.all([measure(dock), measure(side)]);
        assert.ok(edge === "left" ? panel.x >= bar.x + bar.width : panel.x + panel.width <= bar.x);
        if (edge === "left") await side.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))").catch(() => {});
        else await toggle();
        await wait("Apps panel dismissed on the " + edge, () => dock.eval("document.querySelector('#apps').getAttribute('aria-expanded') === 'false'"));
      }
    } finally {
      await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
      if (sharedCreated) await fs.rm(publicLink, { force: true });
    }
    console.log("PASS Dock Apps panel displays pins and live desktop shortcuts during takeover, pins and launches shortcuts, and anchors to all supported edges");
  }
  async function checkPondLayout(pond) {
    const click = (id) => pond.eval(`document.getElementById(${JSON.stringify(id)}).click()`);
    const measure = () => pond.eval(`(() => {
      const card = document.getElementById('journal');
      const area = card.querySelector('.j-content');
      const rect = card.getBoundingClientRect();
      const visible = (id) => {
        const el = document.getElementById(id);
        const {x, y, width, height} = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      };
      return { width: rect.width, font: parseFloat(getComputedStyle(card).fontSize),
        fits: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth,
        noHorizontalScroll: area.scrollWidth === area.clientWidth, canScroll: area.scrollHeight > area.clientHeight,
        top: area.scrollTop, toggle: visible('journal-toggle'), settings: visible('btn-fish') };
    })()`);
    const setViewport = (width, height) => pond.command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await pond.eval(`(() => {
      const now = new Date();
      const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-');
      for (let i = 0; i < 40; i++) {
        localStorage.setItem('bitan.journal.task.' + date + '.fixture-' + i,
          JSON.stringify({ text: '事项 ' + (i + 1) + '，完成后检查小记可滚动区域', created: i }));
      }
    })()`);
    await click("journal-toggle");
    await setViewport(1920, 1016);
    const large = await measure();
    for (const [width, height] of [[1366, 682], [1093, 552], [800, 430]]) {
      await setViewport(width, height);
      const small = await measure();
      assert.ok(small.fits && small.width < large.width && small.font < large.font, `${width}×${height} journal fits and scales`);
      assert.ok(small.noHorizontalScroll && small.canScroll && small.toggle && small.settings, JSON.stringify(small));
    }
    await click("journal-toggle");
    assert.ok((await measure()).fits, "Compact journal fits the smallest viewport");
    await click("journal-toggle");
    await setViewport(1093, 552);
    if (process.env.TANGLI_DOCK_PROOFS) {
      const shot = await pond.command("Page.captureScreenshot", { format: "png" });
      await fs.writeFile(path.join(proofs, "journal-small.png"), Buffer.from(shot.data, "base64"));
    }
    await click("btn-fish");
    assert.equal(await pond.eval("document.getElementById('fish-size-value').value"), "100%");
    const baseline = await pond.eval(`(() => {
      const ordinary = Pond.getFishCounts();
      const src = Pond.exportPaint(document.getElementById('koi-view'));
      window.layoutFixtureFish = Pond.addCustom({ name: '自绘验收锦鲤', src, scale: 1.3, v: 2 });
      return { ordinary, total: Pond.getRanking().guests };
    })()`);
    await pond.eval(`(() => {
      const draw = PondFishMotion.draw;
      const sizes = new Map();
      window.checkDrawnFishSize = async (factor) => {
        let matched = false;
        PondFishMotion.draw = (ctx, image, motion, species, ...args) => {
          if (species === 'goldfish') {
            const { a, b } = ctx.getTransform();
            const size = Math.hypot(a, b) / Pond.getPerformanceStatus().scale;
            if (factor === 1) sizes.set(motion, size);
            else if (Math.abs(size / sizes.get(motion) - factor) < 0.001) matched = true;
          }
          draw(ctx, image, motion, species, ...args);
        };
        for (let frame = 0; frame < 4; frame++) await new Promise(requestAnimationFrame);
        PondFishMotion.draw = draw;
        return factor === 1 ? sizes.size > 0 : matched;
      };
    })()`);
    await wait("sample a real goldfish canvas transform", () => pond.eval("checkDrawnFishSize(1)"));
    await click("fish-size-down");
    assert.equal(await pond.eval("document.getElementById('fish-size-value').value"), "95%");
    await click("fish-save");
    assert.equal(await pond.eval("Pond.getFishSize()"), 95);
    await wait("the same live fish renders smaller", () => pond.eval("checkDrawnFishSize(0.95)"));
    await click("btn-fish");
    await pond.eval(`(() => {
      const size = document.getElementById('fish-size');
      size.value = '180';
      size.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click("fish-save");
    assert.deepEqual(await pond.eval("({ ordinary: Pond.getFishCounts(), total: Pond.getRanking().guests, size: Pond.getFishSize(), customSize: layoutFixtureFish.scale })"),
      { ...baseline, size: 180, customSize: 1.3 });
    await wait("the same live fish renders 1.8 times bigger", () => pond.eval("checkDrawnFishSize(1.8)"));
    await pond.command("Page.reload");
    await wait("saved fish size survives reload", () => pond.eval("window.pondJournal && Pond.getFishSize() === 180"));
    await click("btn-fish");
    assert.equal(await pond.eval("document.getElementById('fish-size-value').value"), "180%");
    await click("fish-defaults");
    assert.equal(await pond.eval("document.getElementById('fish-size-value').value"), "100%");
    await click("fish-save");
    assert.equal(await pond.eval("Pond.getFishSize()"), 100);

    await pond.command("Emulation.clearDeviceMetricsOverride");
    try {
      assert.equal(await pond.eval("window.wallpaper.toggle().then(s => s.on)"), true);
      await wait("wallpaper input forwarding ready", () => pond.eval("document.body.classList.contains('wallpaper-mode') && typeof window.__desk === 'function'"));
      await setViewport(1093, 552);
      const begin = await measure();
      await pond.eval(`(() => {
        const r = document.querySelector('.j-content').getBoundingClientRect();
        window.__desk('wheel', r.x + r.width / 2, r.y + r.height / 2, 80);
      })()`);
      const end = await measure();
      assert.ok(end.top > begin.top && end.toggle && end.settings, "Wallpaper wheel scrolls the journal while keeping controls accessible");
    } finally {
      await pond.command("Emulation.clearDeviceMetricsOverride");
      if (await pond.eval("window.wallpaper.state().then(s => s.on)")) await pond.eval("window.wallpaper.toggle()");
    }
    console.log("PASS responsive journal, desktop wallpaper scrolling, fish sizing, custom fish protection and preference reload");
  }
  async function checkShowDesktop(pond, settings) {
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await pond.eval('document.title = "塘里显示桌面验收"');
    const client = native.client("desktop", ["0"]);
    const marker = [250, 19, 222];
    const [x, y] = await dock.eval("[Math.round((screen.availLeft + screen.availWidth / 2) * devicePixelRatio), Math.round((screen.availTop + screen.availHeight / 2) * devicePixelRatio)]");
    const pixel = async () => JSON.parse((await run(probe, ["pixel", String(x), String(y)], { windowsHide: true })).stdout);
    const matches = (value) => value.every((channel, i) => Math.abs(channel - marker[i]) <= 2);
    const windows = async () => (await client.request("windows", { monitorWindow: "0" })).windows;
    const fixtureWindow = async () => (await windows()).find((win) => win.title === "Tangli foreground fixture");
    let toggled = false;
    const command = async () => {
      await dock.eval("window.tangliDock.command('desktop')");
      toggled = !toggled;
    };
    try {
      const normalPond = async () => (await windows()).find((win) => win.title === "塘里显示桌面验收");
      await wait("Pond begins as a normal maximized window", async () => (await normalPond())?.minimized === false);
      await command();
      await wait("Show Desktop minimizes the normal pond window", async () => (await normalPond())?.minimized);
      assert.equal(await pond.eval("window.wallpaper.state().then(s => s.on)"), false);
      await command();
      await wait("the normal pond window restores on a second press", async () => (await normalPond())?.minimized === false);
      assert.equal(await pond.eval("window.wallpaper.toggle().then(s => s.on)"), true);
      await wait("pond is attached to the desktop", async () =>
        JSON.parse(await fs.readFile(path.join(data, "wallpaper.json"), "utf8")).on);
      await pond.eval(`(() => {
        const marker = document.createElement("div");
        Object.assign(marker.style, {position:"fixed",left:"45%",top:"45%",width:"10%",height:"10%",zIndex:"999999",background:"#fa13de"});
        document.body.append(marker);
      })()`);
      if (testGuard) {
        await settings.eval("window.tangliDock.takeover(true)");
        await wait("taskbar takeover is ready", () => settings.eval("window.tangliDock.state().then(s => s.takeover)"));
      }
      appFixture = spawn(probe, ["foreground"], { windowsHide: true, stdio: "ignore" });
      const fixture = await wait("normal foreground window", fixtureWindow);
      if (!fixture.active) await client.request("activate", { handle: fixture.id, toggle: false });
      await wait("normal window covers the pond", async () => !matches(await pixel()));
      await command();
      await wait("Show Desktop minimizes the normal window", async () => (await fixtureWindow())?.minimized);
      await wait("pond is still painted behind desktop icons", async () => matches(await pixel()));
      assert.equal(await pond.eval("window.wallpaper.state().then(s => s.on)"), true);
      await command();
      await wait("second press restores just-minimized window", async () => (await fixtureWindow())?.minimized === false);
    } finally {
      if (toggled) await command().catch(() => {});
      client.stop();
      if (testGuard) await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
    }
    console.log("PASS Show Desktop minimizes normal Pond windows and preserves the desktop wallpaper");
  }
  async function checkClash(settings) {
    await settings.eval("document.querySelector('#enabled').click()");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock visible", async () => (await inspect(browserPid)).visible);
    await settings.eval("document.querySelector('#takeover').click()");
    await wait("takeover ready", () => settings.eval("window.tangliDock.state().then(s => s.takeover)"));
    const client = native.client("desktop", ["0"]);
    const pin = `[...document.querySelectorAll('.item')].find(i => i.dataset.id === "app:${clashAppId}")`;
    const runningTile = "[...document.querySelectorAll('.item')].find(i => i.title === 'Clash Verge' && i.dataset.running === 'true')";
    const windows = async () => (await client.request("windows", { monitorWindow: "0" })).windows;
    const windowState = async () => (await windows()).find((win) => /\\clash-verge\.exe$/i.test(win.path));
    const activeWindow = async () => {
      const win = await windowState();
      return win?.active && !win.minimized && win;
    };
    const activateTile = (button) => dock.eval(`(${button}).click()`);
    try {
      appFixture = spawn(probe, ["foreground"], { windowsHide: true, stdio: "ignore" });
      const fixture = await wait("independent foreground fixture", async () =>
        (await windows()).find((win) => win.title === "Tangli foreground fixture"));
      if (!fixture.active) await client.request("activate", { handle: fixture.id, toggle: false });
      await wait("Clash Verge running tile is inactive", () => dock.eval(`(${runningTile})?.dataset.active === "false"`));
      await activateTile(runningTile);
      const existing = await wait("Clash Verge comes to the foreground", activeWindow);
      await activateTile(runningTile);
      await wait("Clash Verge is minimized", async () => (await windowState())?.minimized);
      await activateTile(runningTile);
      assert.equal((await wait("Clash Verge restored from minimization", activeWindow)).id, existing.id);

      await dock.eval("document.querySelector('#search').click()");
      const search = await page("/web/dock/search.html");
      await search.eval(`(async () => {
        const { rows } = await window.tangliDock.query("Clash Verge", "app");
        const item = rows.find(row => row.target.toLowerCase() === "${clashAppId}");
        await window.tangliDock.searchAction("pin", item.id);
        await window.tangliDock.hideSearch();
      })()`);
      await wait("Clash Verge is pinned", () => dock.eval(`(${pin})?.dataset.running === "true"`));
      await run(probe, ["hide", existing.id], { windowsHide: true });
      await wait("the main window is hidden in the tray", async () => !await windowState());
      await wait("the pinned entry is still present", () => dock.eval(`(${pin})?.dataset.running === "false"`));
      await activateTile(pin);
      assert.equal((await wait("Clash Verge shown from the tray", activeWindow)).id, existing.id);
      assert.equal(await dock.eval("document.querySelector('#bar-status').textContent"), "");
    } catch (error) {
      console.error("Clash Verge state", {
        windows: (await windows()).filter((win) => win.active || /\\clash-verge\.exe$/i.test(win.path))
          .map(({ name, id, active, minimized }) => ({ name, id, active, minimized })),
        notice: await dock.eval("document.querySelector('#bar-status').textContent"),
      });
      throw error;
    } finally {
      client.stop();
      if (appFixture?.exitCode === null) appFixture.kill();
      await settings.eval("window.tangliDock.takeover(false)");
      await wait("taskbar restored after Clash Verge check", async () =>
        await taskbar() === before && !await fs.access(nativeDir).then(() => true, () => false));
    }
    console.log("PASS Clash Verge window switching, minimization and tray reactivation");
  }
  async function checkAppSwitch(settings) {
    await settings.eval("window.tangliDock.save({material:'lotus', layout:'full', edge:'bottom', visibilityMode:null})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    const client = native.client("desktop", ["0"]);
    const windows = async () => (await client.request("windows", { monitorWindow: "0" })).windows;
    const find = (list, handle) => list.find((item) => item.id === handle);
    const apps = testPreviewOnly ? [] : [
      ["ChatGPT", (win) => /\\chatgpt\.exe$/i.test(win.path)],
      ["Codex++", (win) => /\\codex-plus-plus\.exe$/i.test(win.path)],
    ];
    try {
      await wait("Dock is ready", () => dock.eval("!document.querySelector('#bar').hidden"));
      await dock.eval(`window.lastAppClick = null; document.addEventListener("click", event => {
        window.lastAppClick = event.target.closest("button")?.dataset.id || event.target.id;
      }, true)`);
      await settings.eval("window.tangliDock.takeover(true)");
      const initial = await windows();
      const targets = apps.map(([name, match]) => {
        const candidates = initial.filter(match);
        assert.equal(candidates.length, 1, `Run with a single visible ${name} window`);
        const window = candidates[0];
        const id = window.appId ? "app:" + window.appId.toLowerCase()
          : "exe:" + path.win32.normalize(window.path).toLowerCase();
        const selector = `[...document.querySelectorAll('.item')].find(el=>el.dataset.id===${JSON.stringify(id)})`;
        return { name, window, selector };
      });
      const tilePoint = async ({ name, selector }) => {
        const rect = await wait(name + " has a Dock tile", () => dock.eval(`(() => {
          const r=(${selector})?.getBoundingClientRect();
          return r && [r.x+r.width/2,r.y+r.height/2,innerWidth,innerHeight];
        })()`));
        const p = await inspect(browserPid);
        return [Math.round(p.x + rect[0] * p.width / rect[2]), Math.round(p.y + rect[1] * p.height / rect[3])];
      };
      const click = async (target) => cursor(...await tilePoint(target), "click");
      const switchTo = async (target) => {
        await click(target);
        try {
          let activeSince;
          await wait(target.name + " becomes foreground", async () => {
            const result = find(await windows(), target.window.id);
            if (!result?.active || result.minimized) { activeSince = undefined; return false; }
            activeSince ??= Date.now();
            return Date.now() - activeSince >= 325;
          }, 5000);
        } catch (error) {
          console.error("Dock switch state", {
            expected: target.window.id,
            actual: (await windows()).filter((item) => item.active || item.id === target.window.id)
              .map(({ name, id, active, minimized }) => ({ name, id, active, minimized })),
            bar: await dock.eval(`({click:window.lastAppClick, notice:document.querySelector('#bar-status').textContent})`),
            bounds: await inspect(browserPid),
          });
          throw error;
        }
      };
      if (targets[0]?.window.active) targets.reverse();
      for (let i = 0; i < 4; i++) for (const target of targets) await switchTo(target);
      for (const target of targets) {
        await switchTo(target);
        await click(target);
        await wait(target.name + " minimizes on its active tile", async () => find(await windows(), target.window.id)?.minimized);
        await switchTo(target);
      }
      assert.equal(await dock.eval("document.querySelector('#bar-status').textContent"), "");
      if (targets.length) console.log("PASS real Dock clicks repeatedly switch, minimize and restore ChatGPT and Codex++ during takeover");

      const firstTitle = "Tangli preview foreground first";
      const secondTitle = "Tangli preview foreground second";
      appFixture = spawn(probe, ["foreground", firstTitle], { windowsHide: true, stdio: "ignore" });
      const first = await wait("first preview fixture", async () => (await windows()).find((item) => item.title === firstTitle));
      secondFixture = spawn(probe, ["foreground", secondTitle], { windowsHide: true, stdio: "ignore" });
      const second = await wait("second preview fixture is active", async () =>
        (await windows()).find((item) => item.title === secondTitle && item.active));
      const selector = `[...document.querySelectorAll('.item')].find(el=>el.dataset.id===${JSON.stringify("exe:" + probe.toLowerCase())})`;
      await wait("two preview windows are grouped", () => dock.eval(`(${selector})?.querySelector('.window-count')?.textContent === '2'`));
      const pointFor = async (title, ...options) =>
        JSON.parse((await run(probe, ["preview-button", title, ...options], { windowsHide: true })).stdout);
      const anchor = await tilePoint({ name: "Window previews", selector });
      await cursor(...anchor);
      const point = await wait("hover shows the native window preview", () => pointFor(firstTitle));
      const beforeSelection = await windows();
      assert.equal(find(beforeSelection, second.id).active, true,
        "opening a preview by hover preserves foreground: " + beforeSelection.find((item) => item.active)?.title);
      await cursor(...point);
      await delay(650);
      await pointFor(firstTitle);
      await cursor(...point, "click");
      await wait("selecting the preview activates the existing window", async () => find(await windows(), first.id)?.active);
      await wait("preview closes after selection", async () => !await pointFor(firstTitle).then(() => true, () => false));
      await cursor(...anchor);
      await wait("hover preview can reopen", () => pointFor(secondTitle));
      const close = await pointFor(firstTitle, "close");
      await cursor(...close, "click");
      await wait("close removes only the selected window", async () => {
        const list = await windows();
        return !find(list, first.id) && !!find(list, second.id);
      });
      console.log("PASS native hover preview preserves focus, stays open across the gap, switches and closes an individual window");
    } finally {
      client.stop();
      await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
      await wait("taskbar restored", async () => await taskbar() === before && !await fs.access(nativeDir).then(() => true, () => false));
    }
  }
  async function checkDockLayout(settings) {
    await settings.eval("window.tangliDock.save({material:'lotus',edge:'bottom',visibilityMode:'always'})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock and overflow button are ready", () =>
      dock.eval("!document.querySelector('#bar').hidden && !document.querySelector('#overflow').hidden"));
    const utilities = () => dock.eval("[...document.querySelectorAll('.system-tile:not([hidden])')].map(button => button.id)");
    assert.deepEqual(await utilities(), ["apps", "overflow", "search", "system"]);
    await settings.eval("window.tangliDock.save({showTrayInCoexist:true})");
    await wait("optional background entry appears", async () => (await utilities()).includes("tray"));
    await settings.eval("window.tangliDock.save({showTrayInCoexist:false})");
    try {
      await settings.eval("window.tangliDock.takeover(true)");
      await wait("all five takeover utilities and overflow are in order", async () => {
        const buttons = await utilities();
        return buttons.join() === "start,apps,overflow,search,tray,system";
      });
      if (testDockMenu) return await checkQuickControls();
      appFixture = spawn(probe, ["foreground", "Tangli overflow first"], { windowsHide: true, stdio: "ignore" });
      secondFixture = spawn(probe, ["foreground", "Tangli overflow second"], { windowsHide: true, stdio: "ignore" });
      const id = JSON.stringify("exe:" + probe.toLowerCase());
      const group = `[...document.querySelectorAll('#items .item')].find(i=>i.dataset.id === ${id})`;
      await wait("the fixtures have a shared two-window tile", () => dock.eval(`(${group})?.querySelector('.window-count')?.textContent === '2'`));
      await dock.eval("document.getElementById('overflow').click()");
      const overflow = await page("/web/dock/apps.html");
      await wait("overflow lists the last fixed entry and the running group", () => overflow.eval(`!document.querySelector('#apps-title').hidden
        && [...document.querySelectorAll('#apps-items .apps-name')].some(i=>i.textContent === '布局测试 45')
        && [...document.querySelectorAll('#apps-running li')].filter(i=>i.dataset.id === ${id}).length === 1`));
      const selected = await dock.eval("document.querySelector('#overflow').getAttribute('aria-expanded')");
      assert.equal(selected, "true");
      await overflow.eval(`[...document.querySelectorAll('#apps-running li')].find(i=>i.dataset.id===${id}).querySelector('button').click()`);
      await wait("overflow lets the user select a specific window", () =>
        overflow.eval("[...document.querySelectorAll('#apps-windows button')].some(i=>i.textContent === 'Tangli overflow first')"));
      await overflow.eval(`document.addEventListener("click", event => {
        window.lastOverflowClick = event.target.closest("button")?.dataset.windowId || "";
      }, { capture:true, once:true })`);
      const destination = await overflow.eval(`(() => {
        const button = [...document.querySelectorAll('#apps-windows button')].find(i => i.textContent === 'Tangli overflow first');
        const rect = button.getBoundingClientRect();
        return [Math.round((screenX + rect.x + rect.width / 2) * devicePixelRatio),
          Math.round((screenY + rect.y + rect.height / 2) * devicePixelRatio)];
      })()`);
      await cursor(...destination, "click");
      const client = native.client("desktop", ["0"]);
      try {
        await wait("selected window becomes foreground", async () =>
          (await client.request("windows", { monitorWindow: "0" })).windows.some((win) => win.title === "Tangli overflow first" && win.active));
      } catch (error) {
        console.error("Overflow selection state", {
          point: destination,
          foreground: JSON.parse((await run(probe, ["foreground-info"], { windowsHide: true })).stdout),
          fixtureWindows: (await client.request("windows", { monitorWindow: "0" })).windows
            .filter((win) => win.title.startsWith("Tangli overflow")).map(({ title, active }) => ({ title, active })),
          panel: await overflow.eval(`({click:window.lastOverflowClick || "",status:document.querySelector('#apps-status').textContent})`).catch(() => null),
        });
        throw error;
      } finally { client.stop(); }
      await wait("overflow panel closed", () => dock.eval("document.querySelector('#overflow').getAttribute('aria-expanded') === 'false'"));
      async function checkQuickControls() {
        const client = native.client("desktop", ["0"]);
        const audio = native.client("volume", []);
        let original;
        try {
          const windows = async () => (await client.request("windows", { monitorWindow: "0" })).windows;
          const title = "Tangli quick controls fixture";
          appFixture = spawn(probe, ["foreground", title], { windowsHide: true, stdio: "ignore" });
          const fixture = await wait("foreground fixture opened", async () => (await windows()).find((win) => win.title === title));
          const chooseMenu = async (action) => {
            const p = await inspect(browserPid);
            const [x, y, w, h] = await dock.eval(`(() => {
              const r = document.querySelector('#system').getBoundingClientRect();
              return [r.x + r.width / 2, r.y + r.height / 2, innerWidth, innerHeight];
            })()`);
            await client.request("activate", { handle: fixture.id, pid: fixture.pid, toggle: false });
            await wait("fixture has focus before opening " + action, async () => (await windows()).some((win) => win.id === fixture.id && win.active));
            await cursor(Math.round(p.x + x * p.width / w), Math.round(p.y + y * p.height / h), "click");
            const panel = await page("/web/dock/system.html");
            const [dockX, dockY] = await dock.eval("[screenX, screenY]");
            const point = await wait(action + " is in the system panel", () => panel.eval(`(() => {
              const button = document.querySelector('[data-action="' + ${JSON.stringify(action)} + '"]');
              if (!button || document.visibilityState !== 'visible') return null;
              const r = button.getBoundingClientRect();
              return [screenX - ${dockX} + r.x + r.width / 2, screenY - ${dockY} + r.y + r.height / 2];
            })()`));
            await cursor(Math.round(p.x + point[0] * p.width / w), Math.round(p.y + point[1] * p.height / h), "click");
          };
          await chooseMenu("input");
          await wait("Input method opens Windows Settings", async () => (await windows()).some((win) =>
            win.active && (/\\systemsettings\.exe$/i.test(win.path) || /windows\.immersivecontrolpanel/i.test(win.appId))));
          original = await audio.request("get");
          assert.equal(original.available, true, "the test machine needs an active audio output");
          await chooseMenu("volume");
          const panel = await page("/web/dock/volume.html");
          await wait("volume panel is initialized", () => panel.eval("!document.querySelector('#volume-level').disabled"));
          const [box, anchor] = await Promise.all([
            panel.eval("({x:screenX,right:screenX+outerWidth,bottom:screenY+outerHeight})"),
            dock.eval("({top:screenY,x:screenX+document.querySelector('#system').getBoundingClientRect().x+document.querySelector('#system').offsetWidth/2})"),
          ]);
          assert.ok(box.bottom < anchor.top && box.x <= anchor.x && anchor.x <= box.right, "volume is anchored above the Dock menu");
          const level = original.level > 1 ? original.level - 1 : original.level + 1;
          await panel.eval(`(() => { const slider=document.querySelector('#volume-level'); slider.value=${level}; slider.dispatchEvent(new Event('input',{bubbles:true})); })()`);
          await wait("slider writes the system volume", async () => (await audio.request("get")).level === level);
          await panel.eval("document.querySelector('#volume-mute').click()");
          await wait("mute changes the system output", async () => (await audio.request("get")).muted === !original.muted);
          await audio.request("set", { endpoint: original.endpoint, level: original.level, muted: original.muted });
          await wait("panel follows changes made outside the Dock", () => panel.eval(
            `Number(document.querySelector('#volume-level').value) === ${original.level}
              && document.querySelector('#volume-mute').getAttribute('aria-pressed') === '${original.muted}'`));
          await panel.eval("document.querySelector('#volume-close').click()");
          await wait("volume popup closes with its Dock anchor", () =>
            dock.eval("document.querySelector('#system').getAttribute('aria-expanded') === 'false'"));
          console.log("PASS Dock volume opens in place, changes the system slider and mute, and follows external changes");

          await chooseMenu("network-flyout");
          try {
            await wait("Network opens the Windows flyout", async () => {
              const { process, cls } = JSON.parse((await run(probe, ["foreground-info"], { windowsHide: true })).stdout);
              return /^(ShellExperienceHost|ShellHost|explorer)$/i.test(process) &&
                /^(Windows\.UI\.Core\.CoreWindow|XamlExplorerHostIslandWindow)$/i.test(cls);
            });
            assert.equal((await inspect(browserPid)).taskbarVisible, false, "the Windows taskbar stays hidden");
            console.log("PASS Dock network opens the Windows flyout during takeover");
          } finally {
            await run(probe, ["dismiss-network"], { windowsHide: true }).catch(() => {});
          }
        } finally {
          if (original?.available) await audio.request("set", { endpoint: original.endpoint, level: original.level, muted: original.muted }).catch(() => {});
          audio.stop();
          client.stop();
        }
      }
      await settings.eval("window.tangliDock.takeover(false)");
      await wait("Windows taskbar comes back", async () => await taskbar() === before);
      await settings.eval("window.tangliDock.save({edge:'right'})");
      await wait("vertical Dock keeps the overflow and utilities visible", () => dock.eval(
        "document.querySelector('#bar').dataset.edge === 'right' && !document.querySelector('#overflow').hidden"));
      await dock.eval("document.getElementById('overflow').click()");
      const side = await page("/web/dock/apps.html");
      await wait("vertical overflow opens inside the right edge", async () => {
        const [dockEdge, popupEdge] = await Promise.all([
          dock.eval("screenX"), side.eval("screenX + outerWidth"),
        ]);
        return popupEdge <= dockEdge;
      });
      console.log("PASS the Dock switches layouts, preserves fixed entries in overflow, selects an individual window, and works on the right edge");
    } finally {
      await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
    }
  }
  async function checkFrequent(settings) {
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    const pins = () => dock.eval("[...document.querySelectorAll('#items .item[draggable=true]')].map(button=>button.dataset.id)");
    await wait("fixture pin is visible", async () => (await pins()).length);
    const beforePins = await pins();
    const client = native.client("desktop", ["0"]);
    try {
      const title = "Tangli frequent app fixture";
      appFixture = spawn(probe, ["foreground", title], { windowsHide: true, stdio: "ignore" });
      const fixture = await wait("usage fixture opened", async () => (await client.request("windows", { monitorWindow: "0" }))
        .windows.find((win) => win.title === title));
      const point = JSON.parse((await run(probe, ["window-center", fixture.id], { windowsHide: true })).stdout);
      await cursor(...point, "click");
      await wait("actual foreground use is recorded", async () => {
        const rows = JSON.parse(await fs.readFile(path.join(data, "dock", "usage.json"), "utf8"));
        return rows.some(({ app }) => (app.exe || app.target).toLowerCase() === probe.toLowerCase());
      }, 16000);
      await dock.eval("document.getElementById('apps').click()");
      const panel = await page("/web/dock/apps.html");
      const name = JSON.stringify(fixture.name);
      const recommended = `[...document.querySelectorAll('#apps-items li')].find(tile=>tile.querySelector('.apps-name').textContent===${name}
        && tile.querySelector('.apps-source').textContent === '近期常用')`;
      await wait("unpinned foreground application appears as frequent", () => panel.eval(`Boolean(${recommended})`));
      assert.deepEqual(await pins(), beforePins);
      await panel.eval(`(${recommended}).querySelector('.apps-pin').click()`);
      await wait("manual pin appends the recommendation", async () => (await pins()).length === beforePins.length + 1);
      assert.deepEqual((await pins()).slice(0, -1), beforePins);
      console.log("PASS actual foreground use appears in Common, preserves Dock positions, and can be pinned");
    } finally { client.stop(); }
  }
  async function checkVisibility(settings) {
    await settings.eval("window.tangliDock.save({material:'lotus',edge:'bottom',visibilityMode:null})");
    await settings.eval("window.tangliDock.enabled(true)");
    const dock = await page("/web/dock/bar.html");
    const visible = async () => (await inspect(browserPid)).visible;
    const setMode = async (mode) => {
      await settings.eval(`document.querySelector('input[name="visibilityMode"][value="${mode}"]').click()`);
      await wait(mode + " is selected", () => settings.eval(`window.tangliDock.state().then(s => s.visibilityMode === '${mode}')`));
    };
    await wait("Dock ready in coexistence", visible);
    const p = await inspect(browserPid);
    await cursor(p.x + Math.floor(p.width / 2), p.y - 150);
    let exclusive;
    try {
      const value = await settings.eval("window.tangliDock.takeover(true)");
      assert.equal(value.visibilityMode, "smart");
      maximizedFixture = spawn(probe, ["max", "hold"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      let measurement = "";
      maximizedFixture.stdout.setEncoding("utf8").on("data", (part) => { measurement += part; });
      const { screen, work } = await wait("separate native window is maximized", () => measurement.includes("\n") && JSON.parse(measurement));
      assert.deepEqual(work, screen, "the native taskbar gives the full screen to maximized windows");
      const [left, top, right, bottom] = screen;
      const edgeX = left + Math.floor((right - left) / 2);
      const dpi = await dock.eval("devicePixelRatio");
      const inApp = () => cursor(left + 50, top + 50);
      for (const mode of ["smart", "auto"]) {
        await setMode(mode);
        for (let i = 0; i < 3; i++) {
          await inApp();
          await wait(mode + " hides over maximized foreground", async () => !await visible());
          await cursor(edgeX, bottom - 1);
          await wait(mode + " wakes at the physical screen edge", visible);
          const dockBounds = await inspect(browserPid);
          assert.ok(Math.abs(dockBounds.y + dockBounds.height - bottom + 7 * dpi) <= 2);
          await cursor(edgeX, dockBounds.y + Math.floor(dockBounds.height / 2));
          await delay(830);
          assert.equal(await visible(), true, "the Dock stays visible under the pointer");
        }
      }
      await setMode("always");
      await inApp();
      await wait("always mode is visible over maximized foreground", visible);
      exclusive = spawn(probe, ["foreground", "Tangli fullscreen fixture", "fullscreen"], { windowsHide: true, stdio: "ignore" });
      await wait("fullscreen suppresses always mode", async () => !await visible());
      await cursor(edgeX, bottom - 1);
      await delay(850);
      assert.equal(await visible(), false, "screen edge does not reveal Dock during fullscreen");
      exclusive.kill();
      await wait("Dock returns after fullscreen exits", visible);
    } finally {
      if (exclusive?.exitCode === null) exclusive.kill();
      if (maximizedFixture?.exitCode === null) maximizedFixture.kill();
      await settings.eval("window.tangliDock.takeover(false)").catch(() => {});
      await wait("taskbar and icons restored after mode tests", async () =>
        await taskbar() === before && await desktopIcons() === desktopIconsBefore && !await fs.access(nativeDir).then(() => true, () => false));
    }
    console.log("PASS all three Dock visibility modes, physical edge reveal over a maximized window, fullscreen suppression and taskbar restoration");
  }
  try {
    for (const letter of "QRSTUVXYZ") {
      const candidate = letter + ":";
      if (await fs.access(candidate + "\\").then(() => true, () => false)) continue;
      if (await run(subst, [candidate, fixture], { windowsHide: true }).then(() => true, () => false)) {
        drive = candidate;
        break;
      }
    }
    assert.ok(drive, "available temporary drive");
    const legacy = { type: "app", target: "notepad.exe", name: "记事本" };
    const calculator = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
    const ids = (await run(ps, ["-NoProfile", "-Command", "(Get-StartApps).AppID"], { windowsHide: true })).stdout.toLowerCase();
    const checkCalc = ids.includes(calculator.toLowerCase());
    const checkLegacy = ids.includes("}\\notepad.exe");
    const link = path.join(directory, "custom.lnk");
    const makeShortcut = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TANGLI_ICON_LINK);" +
      "$s.TargetPath=$env:SystemRoot+'\\System32\\notepad.exe';$s.IconLocation=$env:SystemRoot+'\\System32\\shell32.dll,167';$s.Save()";
    await run(ps, ["-NoProfile", "-Command", makeShortcut], { windowsHide: true, env: { ...process.env, TANGLI_ICON_LINK: link } });
    await fs.mkdir(path.join(data, "dock"));
    const seed = [{ type: "path", target: link, name: "Shortcut fixture" }];
    if (testDockLayout) {
      for (let i = 1; i <= 45; i++) {
        const target = path.join(fixture, "layout-" + i + ".txt");
        await fs.writeFile(target, "");
        seed.push({ type: "path", target, name: "布局测试 " + i });
      }
    }
    if (testClash) assert.ok(testGuard && ids.includes(clashAppId), "Clash Verge must be installed and tested with --taskbar");
    if (checkCalc) seed.push({ type: "app", target: calculator, name: "计算器" });
    if (checkLegacy) seed.push(legacy);
    await fs.writeFile(path.join(data, "dock", "preferences.json"), JSON.stringify({ pins: seed }));
    launch();
    const version = await wait("Electron starts", async () =>
      (await fetch(`http://127.0.0.1:${port}/json/version`)).json(), 55000);
    const { pond, settings } = await openedSettings();
    browser = await debuggerPage(version.webSocketDebuggerUrl, false);
    pages.push(browser);
    const list = await browser.command("SystemInfo.getProcessInfo");
    browserPid = list.processInfo.find((process) => process.type === "browser")?.id;
    assert.ok(browserPid > 0);
    if (!packaged) assert.equal(browserPid, child.pid);
    if (testShowDesktop) return await checkShowDesktop(pond, settings);
    if (testClash) return await checkClash(settings);
    if (testToggle) return await checkToggle(settings);
    if (testTakeoverRetry) return await checkTakeoverRetry(settings);
    if (testTrayPanel) return await checkTrayPanel(settings);
    if (testAppsPanel) return await checkAppsPanel(settings);
    if (testAppSwitch) return await checkAppSwitch(settings);
    if (testDockLayout) return await checkDockLayout(settings);
    if (testFrequent) return await checkFrequent(settings);
    if (testFrostedGlass) return await checkFrostedGlass(settings);
    if (testPopupDismiss) return await checkPopupDismiss(pond, settings);
    if (testLiquidGlass) return await checkLiquidGlass(pond, settings);
    if (testVisibility) return await checkVisibility(settings);
    if (testPondLayout) return await checkPondLayout(pond);
    await pond.command("Page.addScriptToEvaluateOnNewDocument", { source: `
      localStorage.setItem('bitan.place',JSON.stringify({name:'杭州',lat:30.27,lon:120.15,tz:'Asia/Shanghai'}));
      const originalFetch=window.fetch;
      window.fetch=(url,...args)=>String(url).startsWith('https://api.open-meteo.com/v1/forecast?')
        ? Promise.resolve(Response.json({current:{temperature_2m:18,weather_code:1,wind_speed_10m:5},
            daily:{weather_code:[1,3,61],temperature_2m_min:[12,13,11],temperature_2m_max:[18,19,16]},timezone:'Asia/Shanghai'}))
        : originalFetch(url,...args);` });
    await pond.command("Page.reload");
    await wait("current weather in compact card", () => pond.eval("document.querySelector('#now-label')?.textContent.includes('18°C')"));
    async function checkCard(view) {
      await wait("journal " + view, () => pond.eval(`document.querySelector('#journal').dataset.view === '${view}' && !document.querySelector('#journal').hidden && document.querySelector('#journal-detail').hidden === ${view === "compact"}`));
    }
    const press = (id) => pond.eval("document.getElementById(" + JSON.stringify(id) + ").click()");
    async function journalShot(view) {
      if (!process.env.TANGLI_DOCK_PROOFS) return;
      const clip = await pond.eval("(() => {const r=document.querySelector('#journal').getBoundingClientRect();return {x:r.x-6,y:r.y-6,width:r.width+12,height:r.height+12,scale:1}})()");
      const shot = await pond.command("Page.captureScreenshot", { format:"png", clip });
      await fs.writeFile(path.join(proofs, "journal-" + view + ".png"), Buffer.from(shot.data,"base64"));
    }
    await checkCard("compact");
    await press("journal-toggle");
    await checkCard("expanded");
    assert.deepEqual(await pond.eval("[...document.querySelectorAll('#days .day em')].map(x=>x.textContent)"), ["多云","阴","小雨"]);
    await press("task-add");
    await pond.eval("document.querySelector('#task-input').value='整理今天的笔记'; document.querySelector('#task-form').requestSubmit()");
    await pond.eval("document.querySelector('#task-list input').click()");
    await press("timer-toggle");
    await press("journal-toggle");
    assert.ok((await pond.eval("document.querySelector('#timer-status').textContent")).includes("专注中"));
    await journalShot("compact");
    await press("journal-toggle");
    await press("timer-toggle");
    assert.ok((await pond.eval("document.querySelector('#timer-status').textContent")).includes("已暂停"));
    await press("journal-hide");
    await pond.command("Page.reload");
    await wait("hidden journal survives reload", () => pond.eval("!!window.pondJournal && document.querySelector('#journal').hidden"));
    await pond.eval("document.querySelector('#pond').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:200,clientY:200})); [...document.querySelectorAll('#menu button')].find(b=>b.textContent==='显示池畔小记').click()");
    await checkCard("expanded");
    assert.equal(await pond.eval("document.querySelector('#task-list input').checked"), true);
    await press("btn-fish");
    assert.ok(await pond.eval("!document.querySelector('#overlay-fish').classList.contains('hidden')"));
    await pond.eval("document.querySelector('[data-close=overlay-fish]').click()");
    if (testWallpaper) {
      assert.equal(await pond.eval("window.wallpaper.toggle().then(s => s.on)"), true);
      await wait("wallpaper input forwarding ready", () => pond.eval("document.body.classList.contains('wallpaper-mode') && typeof window.__desk === 'function'"));
      await pond.eval("(() => { const r=document.querySelector('#task-add').getBoundingClientRect(); for(const type of ['down','up']) window.__desk(type,r.x+r.width/2,r.y+r.height/2,0) })()");
    } else {
      await pond.eval("document.body.classList.add('wallpaper-mode'); document.querySelector('#task-add').click()");
    }
    const editor = await page("/web/journal-entry.html");
    await wait("editor form and isolated preload ready", () => editor.eval("document.readyState === 'complete' && !!document.querySelector('#task-form')?.onsubmit && !!window.journalEditor?.submit"));
    await editor.eval("document.querySelector('#task-input').value='给锦鲤投喂'; document.querySelector('#task-form').requestSubmit()");
    await wait("wallpaper editor saves back into the card", async () => {
      const names = await pond.eval("[...document.querySelectorAll('#task-list label')].map(x=>x.textContent)");
      assert.ok(names.includes("给锦鲤投喂"), JSON.stringify(names));
      return true;
    });
    if (testWallpaper) await wait("restored pond window", () => pond.eval("window.wallpaper.toggle().then(s => !s.on)"));
    else await pond.eval("document.body.classList.remove('wallpaper-mode')");
    await journalShot("expanded");
    await settings.eval("document.querySelector('#enabled').click()");
    const dock = await page("/web/dock/bar.html");
    await wait("Dock material initial", () => dock.eval("document.querySelector('#bar').dataset.edge === 'bottom'"));
    const iconClient = native.client("icons", ["0"]);
    try {
      async function checkIcon(name, identity) {
        const expected = await iconClient.request("icon", { appId: "", file: "", handle: "0", shortcutIcon: "", shortcutIndex: 0, shortcutTarget: "", ...identity });
        assert.ok(expected.length > 150, name + " resolves to a shell image");
        const target = "([...document.querySelectorAll('.item')].find(i=>i.title.startsWith(" + JSON.stringify(name) + ")))";
        try {
          await wait(name + " matches the actual native icon", () => dock.eval(
            "(" + target + "?.querySelector('img')?.src || '') === " + JSON.stringify("data:image/png;base64," + expected)));
        } catch (error) {
          console.error("Icon mismatch", name, await dock.eval(target + "?.dataset.id"));
          const actual = await dock.eval(target + "?.querySelector('img')?.src || ''");
          await fs.writeFile(path.join(proofs, "actual-pin.png"), Buffer.from(actual.split(",")[1] || "", "base64"));
          await fs.writeFile(path.join(proofs, "expected-pin.png"), Buffer.from(expected, "base64"));
          throw error;
        }
        return expected;
      }
      const custom = await checkIcon("Shortcut fixture", { file: link, shortcutIcon: path.join(sys, "shell32.dll"), shortcutIndex: 167 });
      if (checkCalc) assert.notEqual(await checkIcon("计算器", { appId: calculator }), custom);
      if (checkLegacy) assert.notEqual(await checkIcon("记事本", { appId: "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\notepad.exe" }), custom);
    } finally { iconClient.stop(); }
    const modeFile = path.join(directory, "plate-mode.txt");
    plate = spawn(probe, ["plate", path.join(root, "web", "pond-bed.jpg"), modeFile], { windowsHide: true, stdio: "ignore" });
    await delay(600);
    const measured = {};
    for (const material of ["lotus", "transparent", "solid", "frosted"]) {
      await settings.eval(`document.querySelector('[data-material="${material}"]').click()`);
      await wait("material " + material, () => dock.eval(`document.querySelector('#bar').dataset.material === ${JSON.stringify(material)}`));
      if (material === "lotus") {
        assert.equal(await settings.eval("document.querySelector('#opacity').disabled"), false);
        const saved = JSON.parse(await fs.readFile(path.join(data, "dock", "preferences.json"), "utf8"));
        assert.equal(saved.material, "lotus");
        assert.equal(await dock.eval(`Promise.all(['lotus-leaf.webp', 'lotus-koi.webp'].map(async name => {
          const image = new Image();
          image.src = name;
          await image.decode();
          return image.naturalWidth > 0;
        })).then(results => results.every(Boolean))`), true);
        assert.match(await dock.eval("getComputedStyle(document.querySelector('.item'), '::before').backgroundImage"), /lotus-leaf\.webp/);
        assert.match(await dock.eval("getComputedStyle(document.querySelector('#bar'), '::after').backgroundImage"), /lotus-koi\.webp/);
      }
      await fs.writeFile(modeFile, "pattern");
      await delay(700);
      measured[material] = await inspect(browserPid, path.join(proofs, material + "-pattern.png"));
      await fs.writeFile(modeFile, "scene");
      await delay(450);
      await inspect(browserPid, path.join(proofs, material + ".png"));
    }
    const glass = measured.frosted, clear = measured.transparent;
    const engine = await dock.eval("document.querySelector('#bar').dataset.backdrop");
    console.log("Desktop pixel probe", JSON.stringify({ engine, measured }));
    assert.ok(clear.fine > 55 && clear.broad > 55, "pattern visible through the clear Dock");
    if (engine === "native") {
      assert.ok(glass.fine < clear.fine * .24, "native glass diffuses fine background detail");
      assert.ok(glass.broad > 8 && glass.broad > glass.fine * 2, "broad tones remain visible through glass");
    }
    assert.ok(measured.solid.broad < 4, "graphite blocks the background");
    plate.kill();
    await settings.eval("document.querySelector('#layout').value='full'; document.querySelector('#layout').dispatchEvent(new Event('change'))");
    await wait("full style", () => dock.eval("document.querySelector('#bar').dataset.full === 'true'"));
    await settings.eval("document.querySelector('#followPond').click()");
    await pond.eval("window.scenePreview.set('time', 'night')");
    await wait("Pond night styling", () => dock.eval("document.querySelector('#bar').dataset.scene === 'night'"));
    await wait("native running app items", () => dock.eval("document.querySelectorAll('[data-running=true]').length > 0"));

    const source = path.join(directory, "dock-fixture.cs");
    const appFixtureExecutable = path.join(directory, "TangliDockFixture.exe");
    await fs.writeFile(source, 'using System; using System.Drawing; using System.Windows.Forms; class Fixture { [STAThread] static void Main(string[] args) { Application.Run(new Form { Text = "Tangli Dock smoke fixture", Icon = new Icon(args[0]), Width = 400, Height = 160 }); } }');
    const csc = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    await run(csc, ["/nologo", "/target:winexe", "/out:" + appFixtureExecutable, "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", source], { windowsHide: true });
    const appIcon = path.join(root, "assets", "tangli-icon.ico");
    appFixture = spawn(appFixtureExecutable, [appIcon], { stdio: "ignore" });
    const fixtureButton = `[...document.querySelectorAll(".item")].find(i => i.dataset.id.endsWith("tanglidockfixture.exe"))`;
    await wait("fixture appears on Dock", () => dock.eval(`!!(${fixtureButton})`));
    const windowClient = native.client("desktop", ["0"]);
    try {
      const windows = (await windowClient.request("windows", { monitorWindow: "0" })).windows;
      const handle = windows.find(w => w.title === "Tangli Dock smoke fixture").id;
      const spec = { appId: "", handle, file: "", shortcutIcon: "", shortcutTarget: "", shortcutIndex: 0 };
      const live = await windowClient.request("icon", spec);
      assert.ok(live.length > 250);
      try {
        await wait("live custom window icon is actually displayed", () => dock.eval(
          `(${fixtureButton})?.querySelector('img')?.src === ${JSON.stringify("data:image/png;base64," + live)}`));
      } catch (error) {
        const actual = await dock.eval(`(${fixtureButton})?.querySelector('img')?.src || ''`);
        await fs.writeFile(path.join(proofs, "actual-window-icon.png"), Buffer.from(actual.split(",")[1] || "", "base64"));
        await fs.writeFile(path.join(proofs, "expected-window-icon.png"), Buffer.from(live, "base64"));
        throw error;
      }
    } finally { windowClient.stop(); }
    const wasActive = await dock.eval(`(${fixtureButton}).dataset.active === "true"`);
    await dock.eval(`(${fixtureButton}).click()`);
    await wait("native app window switches", () => dock.eval(`(${fixtureButton})?.dataset.active === "${!wasActive}"`));
    await dock.eval(`(${fixtureButton}).click()`);
    await wait("native app window toggles back", () => dock.eval(`(${fixtureButton})?.dataset.active === "${wasActive}"`));
    secondFixture = spawn(appFixtureExecutable, [appIcon], { stdio: "ignore" });
    await wait("second window is grouped", () => dock.eval(`(${fixtureButton})?.querySelector(".window-count")?.textContent === "2"`));
    await dock.eval(`(${fixtureButton}).click()`);
    const previewProbe = [
      "Add-Type 'using System; using System.Runtime.InteropServices; public static class PreviewWindowProbe {",
      '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string name, string title);',
      '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd); }\'',
      "[PreviewWindowProbe]::IsWindowVisible([PreviewWindowProbe]::FindWindow([NullString]::Value, '选择窗口'))",
    ].join("\n");
    const encoded = Buffer.from(previewProbe, "utf16le").toString("base64");
    await wait("native window preview is visible", async () =>
      (await run(ps, ["-NoProfile", "-EncodedCommand", encoded], { windowsHide: true })).stdout.trim() === "True");
    secondFixture.kill();
    appFixture.kill();
    await wait("closed window is removed", () => dock.eval(`!(${fixtureButton})`));

    const searchFromMenu = await pond.eval(`(() => {
      document.getElementById("pond").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 200, clientY: 200 }));
      const button = [...document.querySelectorAll("#menu button")].find((entry) => entry.textContent === "全盘搜索");
      if (!button) return false;
      button.click();
      return true;
    })()`);
    assert.equal(searchFromMenu, true, "search is reachable from the pond context menu");
    const search = await page("/web/dock/search.html");
    await wait("search window shows a focused input", () => search.eval("document.visibilityState === 'visible' && document.activeElement?.id === 'query'"));
    await wait("temporary drive recognized", () => settings.eval(`[...document.querySelectorAll('#drives input')].some(x => x.value.startsWith(${JSON.stringify(drive)}))`));
    await settings.eval(`[...document.querySelectorAll('#drives input')].find(x => x.value.startsWith(${JSON.stringify(drive)})).click(); document.querySelector('#save-index').click()`);
    const typeQuery = (text) => search.eval(`document.querySelector('#query').value = ${JSON.stringify(text)}; document.querySelector('#query').dispatchEvent(new Event('input'))`);
    await wait("configured local index stays idle", () => search.eval(`window.tangliDock.indexStatus().then(list => list.some(d => d.root.startsWith(${JSON.stringify(drive)}) && d.state === 'idle'))`));
    await typeQuery(drive + " ext:txt 独立索引");
    await wait("local result", () => search.eval("document.querySelector('.result strong')?.textContent === '塘里独立索引烟测.txt'"));
    await search.eval("document.querySelector('.result').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, clientX:100, clientY:120})); [...document.querySelectorAll('#result-menu button')].find(b => b.textContent === '固定到 Dock').click();");
    await wait("result pinned to Dock", () => dock.eval("[...document.querySelectorAll('.item')].some(x => x.title === '塘里独立索引烟测.txt')"));
    await typeQuery(drive + " 验收文件夹");
    await wait("folder from selected disk", () => search.eval("document.querySelector('.result strong')?.textContent === '塘里验收文件夹'"));
    await search.eval("document.querySelector('.result').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, clientX:100, clientY:120})); [...document.querySelectorAll('#result-menu button')].find(b => b.textContent === '固定到 Dock').click();");
    await wait("folder pinned to Dock", () => dock.eval("[...document.querySelectorAll('.item')].some(x => x.title === '塘里验收文件夹')"));
    await fs.rename(file, path.join(fixture, "塘里变更跟踪.txt"));
    await wait("rename reflected in search", async () => {
      await typeQuery(drive + " 变更跟踪");
      await delay(440);
      return search.eval("document.querySelector('.result strong')?.textContent === '塘里变更跟踪.txt'");
    });

    if (testGuard) {
      await settings.eval("window.tangliDock.save({layout:'floating',edge:'bottom',visibilityMode:null})");
      await wait("floating before takeover", () => dock.eval("document.querySelector('#bar').dataset.full === 'false'"));
      const floating = await inspect(browserPid);
      await makeDesktopLink(desktopLink);
      if (desktopIconsBefore === "visible")
        await wait("existing desktop shortcut is visible before takeover", async () => await desktopIcons(shortcutName) === "visible");
      await search.eval("window.tangliDock.hideSearch()");
      await cursor(floating.x + Math.floor(floating.width / 2), floating.y - 150);
      await settings.eval("window.tangliDock.takeover(true)");
      await wait("takeover ready", async () => {
        const message = await settings.eval("document.querySelector('#settings-status')?.textContent");
        if (message && !message.startsWith("已应用")) assert.fail(message);
        const observed = await settings.eval("window.tangliDock.state().then(s => [s.takeover,s.takingOver,document.querySelector('#takeover').disabled,document.querySelector('#takeover').textContent])");
        assert.deepEqual(observed.slice(0, 3), [true,false,false], JSON.stringify(observed));
        assert.equal((await taskbar()) & 1, 1);
        return true;
      });
      const active = await inspect(browserPid);
      assert.equal(active.taskbarVisible, false, "Explorer taskbar HWND hidden");
      assert.equal(active.height, floating.height, "floating Dock keeps its thickness");
      assert.ok(Math.abs((active.x + active.width / 2) - (floating.x + floating.width / 2)) <= 1,
        "floating Dock stays centered while the app list changes");
      maximizedFixture = spawn(probe, ["max", "hold"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      let output = "", fixtureError;
      maximizedFixture.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
      maximizedFixture.on("error", (error) => { fixtureError = error; });
      const maximized = await wait("maximized fixture measures its frame", () => {
        if (fixtureError) throw fixtureError;
        return output.includes("\n") && JSON.parse(output);
      });
      await wait("the entire desktop icon layer is hidden", async () => await desktopIcons() === "hidden");
      await makeDesktopLink(newDesktopLink);
      await wait("shortcuts created during takeover stay hidden", async () =>
        await desktopIcons() === "hidden" && await desktopIcons(shortcutName + "-new") === "hidden");
      console.log("Maximized DWM frame and desktop icons", maximized, desktopIconsBefore, await desktopIcons());
      assert.deepEqual(maximized.work, maximized.screen, "Dock leaves the full monitor available");
      for (let i = 0; i < 4; i++) assert.ok(Math.abs(maximized.frame[i] - maximized.screen[i]) <= 2, "maximized frame meets screen edge");
      const [left, top, rightEdge, bottom] = maximized.screen;
      const dpi = await dock.eval("devicePixelRatio");
      assert.ok(Math.abs(active.y + active.height - (bottom - 7 * dpi)) <= 2, "floating Dock is anchored to the physical bottom");
      const edgeX = active.x + Math.floor(active.width / 2);
      const selectMode = async (mode) => {
        const selector = JSON.stringify(`input[name="visibilityMode"][value="${mode}"]`);
        assert.equal(await settings.eval(`document.querySelector(${selector}).disabled`), false);
        await settings.eval(`document.querySelector(${selector}).click()`);
        await wait(`${mode} applies during takeover`, () => settings.eval(`window.tangliDock.state().then(s => s.visibilityMode === '${mode}')`));
      };
      await cursor(left + 10, top + 10);
      await wait("maximized foreground hides floating Dock", async () => !(await inspect(browserPid)).visible);
      await cursor(edgeX, bottom - 1);
      await wait("physical screen edge reveals Dock over maximized window", async () => (await inspect(browserPid)).visible);
      await cursor(edgeX, active.y + Math.floor(active.height / 2));
      await delay(650);
      assert.equal((await inspect(browserPid)).visible, true, "Dock stays visible with pointer over icons");
      const maxButton = "[...document.querySelectorAll('.item')].find(i => i.title === 'visual-probe')";
      await wait("maximized fixture has an active Dock tile", () => dock.eval(`(${maxButton})?.dataset.active === "true"`));
      const clickTile = async (button) => {
        const rect = await dock.eval(`(() => { const r=(${button}).getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2,innerWidth,innerHeight]; })()`);
        const p = await inspect(browserPid);
        await cursor(Math.round(p.x + rect[0] * p.width / rect[2]), Math.round(p.y + rect[1] * p.height / rect[3]), "click");
      };
      await clickTile(maxButton);
      await wait("native Dock click minimizes the foreground window", () => dock.eval(`(${maxButton})?.dataset.active === "false"`));
      await clickTile(maxButton);
      await wait("native Dock click restores the minimized window to foreground", () => dock.eval(`(${maxButton})?.dataset.active === "true"`));
      await cursor(left + 10, top + 10);
      await wait("floating Dock hides again when pointer leaves", async () => !(await inspect(browserPid)).visible);
      await selectMode("auto");
      await cursor(edgeX, bottom - 1);
      await wait("auto-hide wakes over a maximized window", async () => (await inspect(browserPid)).visible);
      await cursor(left + 10, top + 10);
      await selectMode("smart");
      maximizedFixture.kill();
      await wait("floating Dock returns without a maximized window", async () => (await inspect(browserPid)).visible);
      if (checkLegacy) {
        const apps = native.client("desktop", ["0"]);
        let launched = [];
        try {
          const notepad = async () => (await apps.request("windows", { monitorWindow: "0" })).windows
            .filter((win) => /\\notepad\.exe$/i.test(win.path));
          if (!(await notepad()).length) {
            const pin = "[...document.querySelectorAll('.item')].find(i => i.dataset.id.startsWith('app:{') && i.dataset.id.endsWith('notepad.exe'))";
            await dock.eval(`(${pin}).click()`);
            launched = await wait("a fixed Start menu app launches from its Shell ID during takeover", async () => {
              const found = await notepad();
              return found.length && found;
            });
          }
        } finally {
          for (const win of launched) await apps.request("close", { handle: win.id }).catch(() => {});
          apps.stop();
        }
      }
      await selectMode("auto");
      await wait("takeover auto-hide hides with a normal foreground window", async () => !(await inspect(browserPid)).visible);
      await cursor(edgeX, bottom - 1);
      await wait("takeover auto-hide reveals from the physical screen edge", async () => (await inspect(browserPid)).visible);
      await cursor(left + Math.floor((rightEdge - left) / 2), top + 10);
      await wait("takeover auto-hide hides after leaving the Dock", async () => !(await inspect(browserPid)).visible);
      await selectMode("always");
      await wait("the always show preference displays the Dock", async () => (await inspect(browserPid)).visible);
      maximizedFixture = spawn(probe, ["foreground", "Tangli fullscreen fixture", "fullscreen"], { windowsHide: true, stdio: "ignore" });
      await wait("even the always show Dock hides over fullscreen", async () => !(await inspect(browserPid)).visible);
      await cursor(edgeX, bottom - 1);
      await delay(850);
      assert.equal((await inspect(browserPid)).visible, false, "physical edge cannot wake the Dock over fullscreen");
      maximizedFixture.kill();
      await wait("Dock shows after exiting fullscreen", async () => (await inspect(browserPid)).visible);
      await selectMode("smart");
      await wait("desktop icons stay hidden after Dock interactions", async () => await desktopIcons() === "hidden");
      await settings.eval("document.querySelector('#takeover').click()");
      try {
        await wait("normal restoration", async () => !(await settings.eval("window.tangliDock.state().then(s => s.takeover)")) && await taskbar() === before);
      } catch (error) {
        console.error("restoration", { before, now: await taskbar(), guard: await settings.eval("window.tangliDock.state().then(s=>[s.takeover,s.takingOver])"),
          button: await settings.eval("[document.querySelector('#takeover').disabled,document.querySelector('#settings-status').textContent]"),
          journal: await fs.readFile(nativeDir, "utf8").catch(() => ""), shell: await inspect(browserPid) });
        throw error;
      }
      assert.equal(await workHeight(), previousArea, "work area after normal restoration");
      await wait("desktop icons restored", async () => await desktopIcons() === desktopIconsBefore);
      if (desktopIconsBefore === "visible")
        await wait("both shortcuts appear after takeover", async () => await desktopIcons(shortcutName) === "visible" &&
          await desktopIcons(shortcutName + "-new") === "visible");
      assert.equal((await inspect(browserPid)).taskbarVisible, floating.taskbarVisible);
      await settings.eval("window.tangliDock.save({layout:'full',edge:'right'})");
      await wait("right before takeover", () => dock.eval("document.querySelector('#bar').dataset.edge === 'right' && document.querySelector('#bar').dataset.full === 'true'"));
      const right = await inspect(browserPid);
      await settings.eval("document.querySelector('#takeover').click()");
      await wait("second takeover", () => settings.eval("window.tangliDock.state().then(s => s.takeover)"));
      const side = await inspect(browserPid);
      assert.equal(side.taskbarVisible, false);
      assert.ok(Math.abs(side.x + side.width - rightEdge) <= 2 && Math.abs(side.y - top) <= 2 &&
        Math.abs(side.y + side.height - bottom) <= 2, "right Dock occupies the configured physical edge");
      assert.equal((await fs.readFile(nativeDir, "utf8")).split(/\r?\n/)[2], right.taskbarVisible ? "visible" : "hidden");
      await run(path.join(sys, "taskkill.exe"), ["/F", "/PID", String(browserPid)], { windowsHide: true });
      try {
        await wait("crash restoration", async () => await taskbar() === before && !await fs.access(nativeDir).then(() => true, () => false));
      } catch (error) {
        const record = await fs.readFile(nativeDir, "utf8").catch(() => "");
        console.error({ before, current: await taskbar(), record, electronExited: child.exitCode !== null });
        throw error;
      }
      assert.equal(await workHeight(), previousArea, "work area after forced exit");
      await wait("desktop icons restored after crash", async () => await desktopIcons() === desktopIconsBefore);
      assert.equal((await inspect(0)).taskbarVisible, right.taskbarVisible, "Explorer visibility after forced exit");
      console.log("Native Dock bounds before / during takeover", JSON.stringify({ bottom: [floating, active], right: [right, side] }));
    }
    const preferences = JSON.parse(await fs.readFile(path.join(data, "dock", "preferences.json"), "utf8"));
    assert.ok(preferences.pins.some((pin) => pin.name === "塘里独立索引烟测.txt"));
    assert.ok(preferences.pins.some((pin) => pin.name === "塘里验收文件夹"));
    assert.equal(preferences.layout, "full");
    if (testClose && !testGuard) {
      await pond.eval("setTimeout(() => window.close(), 100)");
      await wait("closing the pond also exits Dock", async () =>
        !await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false));
    }
    console.log("PASS Dock materials, layout, Pond palette, live window switching and multi-window preview, file/folder search and pinning, live rename" +
      (testGuard ? ", normal and forced-exit taskbar restoration" : testClose ? ", clean app exit with Dock open" : ""));
  } catch (error) {
    if (consoleErrors) console.error(consoleErrors);
    const events = await fs.readFile(path.join(data, "dock-error.log"), "utf8").catch(() => "");
    if (events) console.error(events.slice(-4000));
    throw error;
  } finally {
    if (appFixture?.exitCode === null) appFixture.kill();
    if (secondFixture?.exitCode === null) secondFixture.kill();
    if (maximizedFixture?.exitCode === null) maximizedFixture.kill();
    if (plate?.exitCode === null) plate.kill();
    await stop().catch(() => {});
    pages.forEach((page) => page.close());
    if (testGuard) {
      await run(binary, ["repair", nativeDir], { windowsHide: true }).catch(() => {});
      await cursor(...previousCursor).catch(() => {});
      await Promise.all([desktopLink, newDesktopLink].map((link) => fs.rm(link, { force: true })));
      assert.equal(await taskbar(), before, "final native taskbar state");
    }
    if (drive) await run(subst, [drive, "/D"], { windowsHide: true });
    assert.match(path.relative(os.tmpdir(), directory), /^tangli-dock-ui-[^\\/]+$/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }).catch(() => {});
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
