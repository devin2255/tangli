const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { app, BrowserWindow, Menu, clipboard, dialog, globalShortcut, ipcMain, screen, shell } = require("electron");
const { normalizePin, normalizeSettings, pathKey, dockGeometry, groupWindows, anchoredPanelBounds } = require("./model");
const { createNative } = require("./native");
const { createSearch } = require("./search");

const runFile = promisify(execFile);
const searchKey = "Control+Alt+K";
const restoreKey = "Control+Alt+Shift+T";
const clashAppId = "io.github.clash-verge-rev.clash-verge-rev";
const classicAcrylic = Number(require("node:os").release().split(".")[2]) < 22621;
const configurable = ["material", "layout", "edge", "displayId", "opacity", "iconSize", "magnify", "autohide", "followPond"];
const web = path.join(__dirname, "..", "web", "dock");
const preload = path.join(__dirname, "preload.js");

function createDock({ refreshTray, toggleDesktop, log }) {
  const directory = path.join(app.getPath("userData"), "dock");
  const pref = path.join(directory, "preferences.json");
  const journal = path.join(directory, "taskbar-restore.txt");
  const native = createNative(directory, log);
  const desktop = native.client("desktop", [String(process.pid)]);
  const launcher = native.client("desktop", [String(process.pid)], 12000);
  const iconService = native.client("icons", [String(process.pid)], 6500);
  const search = createSearch(directory, native, (status) => {
    send(searchWindow, "index", status);
    send(settingsWindow, "index", status);
  }, log);
  const icons = new Map();
  const resolvedPins = new Map();
  let appPaths = new Map();
  let settings = read();
  let dock, searchWindow, searchOpening, settingsWindow, preview, guard, switching, startupRepair;
  let takeoverCancelled = false, restorePending = false;
  let displayLayout = "", dockDisplayId, retryTakeoverAt = 0;
  let takeoverReady = false, stateRevision = 0, backdropKey = "", backdrop = "fallback", shapeKey = "";
  let iconQueue = Promise.resolve(), refreshIcons, nextIconCheck = 0;
  let desktopToggle;
  let windowSwitch = Promise.resolve();
  let popup, trayService, trayIdle;
  let poll, edgeTimer, showUntil = 0, pollPending = false, groups = new Map(), snapshot = "", geometry;
  let running = [], barSession, fullscreen = false, maximized = false, closing = false, night = false, shortcut = false;

  function read() {
    try { return normalizeSettings(JSON.parse(fs.readFileSync(pref, "utf8"))); }
    catch { return normalizeSettings(); }
  }

  function save(next) {
    const safe = normalizeSettings(next);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(pref + ".tmp", JSON.stringify(safe, null, 2) + "\n", "utf8");
    fs.renameSync(pref + ".tmp", pref);
    settings = safe;
  }

  function alive(window) { return !!window && !window.isDestroyed(); }
  function send(window, channel, payload) {
    if (alive(window) && !window.webContents.isLoadingMainFrame()) window.webContents.send("tangli:dock:" + channel, payload);
  }

  function display() {
    if (guard || switching || restorePending) return screen.getPrimaryDisplay();
    return screen.getAllDisplays().find((item) => item.id === settings.displayId) || screen.getPrimaryDisplay();
  }

  function state() {
    return {
      revision: ++stateRevision, settings, takeover: takeoverReady, takingOver: !!switching && !takeoverReady, shortcut, night,
      displays: screen.getAllDisplays().map((item) => ({
        id: item.id, name: item.label || `${item.size.width}×${item.size.height}`,
      })),
    };
  }

  function notify() {
    send(settingsWindow, "settings", state());
    refreshTray();
    renderDock();
  }

  function windowOptions(extra) {
    return {
      show: false, autoHideMenuBar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
      ...extra,
    };
  }

  function load(window, page) {
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    return window.loadFile(path.join(web, page + ".html"));
  }

  function createWindow() {
    if (alive(dock)) return dock;
    const window = new BrowserWindow(windowOptions({
      title: "塘里 Dock", frame: false, transparent: true, resizable: false, skipTaskbar: true,
      focusable: false, alwaysOnTop: true, width: 220, height: 60,
      hasShadow: false, minimizable: false, maximizable: false, fullscreenable: false,
    }));
    dock = window;
    window.on("closed", () => {
      if (dock !== window) return;
      dock = null;
      closePopup();
      barSession = null;
      backdropKey = shapeKey = "";
      backdrop = "fallback";
      if (!closing) stopGuard();
    });
    window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (dock !== window || !barSession || !isMainFrame || isSameDocument) return;
      barSession = null;
      closePopup();
      window.hide();
      if (guard || switching) stopGuard();
    });
    window.webContents.on("render-process-gone", () => {
      if (dock !== window) return;
      barSession = null;
      if (guard || switching) stopGuard();
    });
    load(window, "bar").catch((error) => { if (dock === window) log(error); });
    return window;
  }

  function showSettings() {
    if (!alive(settingsWindow)) {
      settingsWindow = new BrowserWindow(windowOptions({
        title: "塘里 Dock 设置", width: 680, height: 760, minWidth: 520, minHeight: 560,
        backgroundColor: "#eff5ee",
      }));
      settingsWindow.on("closed", () => { settingsWindow = null; });
      settingsWindow.once("ready-to-show", () => { settingsWindow?.show(); });
      load(settingsWindow, "settings").catch(log);
    } else {
      if (settingsWindow.isMinimized()) settingsWindow.restore();
      settingsWindow.show();
      settingsWindow.focus();
    }
  }

  function showSearchError(error) {
    if (closing) return;
    log(error);
    void dialog.showMessageBox({
      type: "error", title: "塘里搜索", message: "全盘搜索暂时无法使用", detail: "请重新打开搜索。错误详情已记录到 dock-error.log。",
    }).catch(log);
  }

  function showSearch() {
    if (closing) return;
    searchOpening ??= openSearch().catch(showSearchError).finally(() => { searchOpening = null; });
    return searchOpening;
  }

  async function openSearch() {
    const target = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(700, target.width - 24);
    const height = Math.min(560, target.height - 36);
    const bounds = { x: target.x + Math.round((target.width - width) / 2), y: target.y + Math.round((target.height - height) * .32), width, height };
    let window = searchWindow;
    if (!alive(window)) {
      window = new BrowserWindow(windowOptions({
        ...bounds, title: "塘里搜索", frame: false, resizable: false, skipTaskbar: true,
        backgroundColor: "#eff5ee", alwaysOnTop: true,
      }));
      searchWindow = window;
      window.on("show", () => search.setVisible(true));
      window.on("hide", () => search.setVisible(false));
      window.on("closed", () => { searchWindow = null; search.setVisible(false); });
      try { await load(window, "search"); }
      catch (error) {
        if (alive(window)) window.destroy();
        throw error;
      }
      if (!alive(window)) return;
      window.webContents.on("render-process-gone", (_event, details) => {
        if (closing || !alive(window)) return;
        const visible = window.isVisible();
        window.destroy();
        const error = new Error(`搜索窗口已退出（${details.reason}，${details.exitCode}）`);
        if (visible) showSearchError(error);
        else log(error);
      });
    } else {
      window.setBounds(bounds);
    }
    if (closing || !alive(window)) return;
    window.show();
    window.focus();
    send(window, "focus");
  }

  function pinAppKey(pin) {
    if (resolvedPins.has(pin.id)) return resolvedPins.get(pin.id);
    let key = "";
    if (pin.type === "app") key = "app:" + pin.target.toLowerCase();
    else if (/\.lnk$/i.test(pin.target)) {
      try {
        const detail = shell.readShortcutLink(pin.target);
        if (detail.appUserModelId) key = "app:" + detail.appUserModelId.toLowerCase();
        else if (/\.exe$/i.test(detail.target)) key = "exe:" + pathKey(detail.target);
      } catch { /* A broken shortcut remains visible so it can be removed. */ }
    } else if (/\.exe$/i.test(pin.target)) key = "exe:" + pathKey(pin.target);
    resolvedPins.set(pin.id, key);
    return key;
  }

  function getIcon(entry, group, forDock = true) {
    const appId = entry.type === "app" ? entry.target : group?.appId || "";
    const file = entry.type === "path" ? entry.target : group?.path || "";
    const handle = group?.windows[0]?.id || "0";
    const key = JSON.stringify([entry.id, appId, file, handle]);
    const cached = icons.get(key);
    if (cached && (!cached.retry || Date.now() < cached.retry)) {
      cached.forDock ||= forDock;
      return cached;
    }
    if (icons.size >= 512) icons.delete(icons.keys().next().value);
    const record = { url: cached?.url || "", retry: 0, forDock };
    icons.set(key, record);
    record.ready = iconQueue = iconQueue.then(async () => {
      if (closing || !alive(dock) || (!record.forDock && popup?.kind !== "apps")) {
        if (icons.get(key) === record) icons.delete(key);
        return;
      }
      let shortcutIcon = "", shortcutIndex = 0, shortcutTarget = "";
      if (/\.lnk$/i.test(file)) {
        try {
          const link = shell.readShortcutLink(file);
          shortcutIcon = link.icon;
          shortcutIndex = link.iconIndex;
          shortcutTarget = link.target;
        } catch { /* Shell can still resolve some virtual shortcuts. */ }
      }
      const png = await iconService.request("icon", { appId, file, handle, shortcutIcon, shortcutIndex, shortcutTarget }).catch(() => "");
      if (png) record.url = "data:image/png;base64," + png;
      else if (file) {
        const image = await app.getFileIcon(shortcutTarget || file, { size: "large" }).catch(() => null);
        if (image && !image.isEmpty()) record.url = image.toDataURL();
      }
      // A newly visible HWND can publish its final WM_SETICON after its first paint.
      if (handle !== "0") record.retry = Date.now() + (cached ? 120000 : 1800);
      else if (!png) record.retry = Date.now() + 60000;
      if (record.forDock && record.url && record.url !== cached?.url && !closing) {
        refreshIcons ||= setTimeout(() => { refreshIcons = null; renderDock(); }, 40);
      }
    }).catch((error) => { record.retry = Date.now() + 60000; log(error); });
    return record;
  }

  function updateBackdrop() {
    const window = dock;
    const enabled = settings.material === "frosted";
    const dark = settings.followPond && night;
    const key = [hwnd(), enabled, dark].join("/");
    if (backdropKey === key) return;
    backdropKey = key;
    backdrop = "fallback";
    desktop.request("backdrop", { handle: hwnd(), enabled, dark }).then((active) => {
      if (dock !== window || backdropKey !== key || !alive(window)) return;
      backdrop = active ? "native" : "fallback";
      renderDock();
    }).catch(log);
  }

  function renderDock() {
    if (!alive(dock) || !barSession) return;
    try {
      const pins = settings.pins.map((pin) => ({ ...pin, appKey: pinAppKey(pin) }));
      const keys = new Set(pins.map((pin) => pin.appKey).filter(Boolean));
      const aliases = new Map();
      for (const pin of pins) {
        const executable = appPaths.get(pin.appKey);
        if (executable && !aliases.has(executable)) aliases.set(executable, pin.appKey);
      }
      const windows = running.map((win) => {
        const appKey = win.appId ? "app:" + win.appId.toLowerCase() : "";
        const exeKey = win.path ? "exe:" + pathKey(win.path) : "";
        return { ...win, appKey: keys.has(appKey) ? appKey : keys.has(exeKey) ? exeKey
          : appKey || aliases.get(exeKey) || exeKey || "window:" + win.id };
      });
      const activeGroups = groupWindows(windows, pins);
      const byId = new Map(activeGroups.map((group) => [group.id, group]));
      // Z-order changes when an app gains focus. Keep existing tiles in place.
      // Windows can report the foreground app first. Refresh group contents in place.
      for (const id of groups.keys()) if (!byId.has(id)) groups.delete(id);
      for (const [id, group] of byId) groups.set(id, group);
      const pinned = new Set(pins.map((pin) => pin.id));
      const toItem = (entry, group) => ({
        id: entry.id,
        name: entry.name,
        icon: getIcon(entry, group).url,
        pin: pinned.has(entry.id),
        count: group?.windows.length || 0,
        active: group?.windows.some((win) => win.active) || false,
      });
      const items = pins.map((pin) => toItem(pin, groups.get(pin.id)));
      const unpinned = [...groups.values()].filter((group) => !pinned.has(group.id)).map((group) => toItem(group, group));
      const target = display();
      if (dockDisplayId !== target.id) {
        dockDisplayId = target.id;
        fullscreen = maximized = false;
        showUntil = 0;
      }
      geometry = dockGeometry(target, settings, items.length + unpinned.length);
      if (JSON.stringify(dock.getBounds()) !== JSON.stringify(geometry.bounds)) dock.setBounds(geometry.bounds);
      updateBackdrop();
      const result = {
        material: settings.material, opacity: settings.opacity, iconSize: settings.iconSize, magnify: settings.magnify,
        night: settings.followPond && night, pondColor: settings.followPond, backdrop, classicAcrylic, ...geometry, items, running: unpinned,
      };
      const serialized = JSON.stringify(result);
      if (barSession.payload !== serialized) {
        dock.webContents.send("tangli:dock:bar", result);
        barSession.payload = serialized;
      }
      updateVisibility();
    } catch (error) { log(error); }
  }

  function updateVisibility() {
    if (!alive(dock) || !geometry || !barSession?.ready) return;
    const hideAtRest = settings.autohide || takeoverReady && !geometry.full && maximized;
    if (fullscreen || !hideAtRest) showUntil = 0;
    const pointer = screen.getCursorScreenPoint();
    const { bounds, edge } = geometry;
    const target = display();
    const area = takeoverReady ? target.bounds : target.workArea;
    const horizontal = edge === "bottom";
    const along = horizontal ? pointer.x - bounds.x : pointer.y - bounds.y;
    const span = horizontal ? bounds.width : bounds.height;
    const edgeDistance = horizontal ? area.y + area.height - 1 - pointer.y
      : edge === "right" ? area.x + area.width - 1 - pointer.x : pointer.x - area.x;
    const dockDepth = horizontal ? area.y + area.height - bounds.y
      : edge === "right" ? area.x + area.width - bounds.x : bounds.x + bounds.width - area.x;
    const edgeHit = along >= 0 && along < span && edgeDistance >= 0 && edgeDistance <= 6;
    // Bridge the space between the physical screen edge and the original Dock position.
    const overDockOrGap = along >= -5 && along < span + 5 && edgeDistance >= -2 && edgeDistance <= dockDepth + 4;
    const now = Date.now();
    if (hideAtRest && !fullscreen && (edgeHit || showUntil > now && overDockOrGap)) {
      showUntil = Math.max(showUntil, now + 520);
    }
    if (fullscreen) closePopup();
    const show = settings.enabled && !fullscreen && (!hideAtRest || showUntil > now || !!preview || !!popup);
    if (show && !dock.isVisible()) dock.showInactive();
    else if (!show && dock.isVisible()) dock.hide();
  }

  function hwnd() { return alive(dock) ? dock.getNativeWindowHandle().readBigUInt64LE().toString() : "0"; }

  async function pollWindows() {
    if (syncDisplayLayout()) notify();
    if (pollPending || !settings.enabled || !alive(dock)) return;
    const window = dock;
    const target = dockDisplayId, layout = displayLayout;
    pollPending = true;
    try {
      const result = await desktop.request("windows", { monitorWindow: hwnd() });
      if (dock !== window || !alive(window) || dockDisplayId !== target || displayLayout !== layout) return;
      const payload = JSON.stringify(result.windows);
      fullscreen = result.fullscreen;
      maximized = result.maximized;
      const now = Date.now();
      const retryIcons = nextIconCheck < now && [...icons.values()].some((icon) => icon.forDock && icon.retry && icon.retry <= now);
      if (retryIcons) nextIconCheck = now + 3000;
      if (snapshot !== payload || retryIcons) {
        snapshot = payload;
        running = result.windows;
        renderDock();
      }
      updateVisibility();
      if (restorePending && settings.takeover && !guard && !switching && !fullscreen && barSession?.ready
        && Date.now() >= retryTakeoverAt) {
        void startTakeover().catch(report);
      }
    } catch (error) {
      log(error);
    } finally { pollPending = false; }
  }

  function setEnabled(value) {
    save({ ...settings, enabled: value === true, takeover: value === true && settings.takeover });
    if (settings.enabled) {
      showUntil = Date.now() + 2000;
      createWindow();
      poll ||= setInterval(pollWindows, 550);
      edgeTimer ||= setInterval(updateVisibility, 100);
      void pollWindows();
    } else {
      restorePending = false;
      stopGuard();
      closePreview();
      closePopup();
      clearInterval(poll); poll = null;
      clearInterval(edgeTimer); edgeTimer = null;
      geometry = null;
      fullscreen = maximized = false;
      if (alive(dock)) dock.destroy();
    }
    notify();
    return state();
  }

  async function open(target) {
    if (!target) return;
    if (target.type === "app") {
      const pin = normalizePin(target);
      if (!pin) throw new Error("这个应用入口无效");
      await launcher.request("open-app", { appId: pin.target });
      return;
    }
    if (!await fsp.stat(target.target).catch(() => null)) throw new Error("文件或文件夹已移动，无法打开");
    const error = await shell.openPath(target.target);
    if (error) throw new Error(error);
  }

  async function addPins(paths) {
    const additions = [];
    for (const target of paths.slice(0, 150)) {
      const pin = normalizePin(target);
      if (!pin) continue;
      if (pin.type === "path" && !await fsp.stat(pin.target).catch(() => null)) continue;
      if (/\.lnk$/i.test(pin.name)) pin.name = pin.name.slice(0, -4);
      additions.push(pin);
    }
    if (!additions.length) throw new Error("没有找到可固定的本地入口");
    save({ ...settings, pins: [...settings.pins, ...additions] });
    if (additions.some((pin) => pinAppKey(pin).startsWith("app:"))) void loadPinApps().catch(log);
    notify();
  }

  async function pick(kind) {
    const options = { title: "固定到塘里 Dock", properties: [kind === "folder" ? "openDirectory" : "openFile", "multiSelections"] };
    const result = await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return;
    await addPins(result.filePaths.map((target) => ({ target })));
  }

  function reorder(id, before) {
    if (id === before) return;
    const source = settings.pins.find((pin) => pin.id === id);
    if (!source) return;
    const pins = settings.pins.filter((pin) => pin.id !== id);
    const index = pins.findIndex((pin) => pin.id === before);
    pins.splice(index === -1 ? pins.length : index, 0, source);
    save({ ...settings, pins });
    notify();
  }

  function entry(id) {
    return settings.pins.find((pin) => pin.id === id) || null;
  }

  function runningTarget(group) {
    if (!group) return null;
    if (normalizePin({ target: group.appId, type: "app" })) return { type: "app", target: group.appId, name: group.name };
    return group.path ? { type: "path", target: group.path, name: group.name } : null;
  }

  function clashTarget(pin, group) {
    const key = pin ? pinAppKey(pin) : "";
    if (key === "app:" + clashAppId || key.startsWith("exe:") && isClashExecutable(key.slice(4))) return pin;
    if (isClashExecutable(group?.path)) return { type: "path", target: group.path };
    if (group?.appId?.toLowerCase() === clashAppId) return { type: "app", target: clashAppId };
    return null;
  }

  function isClashExecutable(file) {
    return !!file && path.win32.basename(file).toLowerCase() === "clash-verge.exe";
  }

  function queueWindowSwitch(switchTarget) {
    const result = windowSwitch.then(switchTarget);
    windowSwitch = result.catch(() => {});
    return result;
  }

  async function retryForeground(args) {
    const window = dock;
    const binary = await native.executable();
    if (closing || !alive(window)) return "blocked";
    // The click can lend our process the foreground so its new helper can activate the target.
    let borrowDock = !BrowserWindow.getFocusedWindow() && window.isVisible();
    const releaseDock = () => {
      if (!borrowDock) return;
      borrowDock = false;
      if (alive(window)) window.setFocusable(false);
    };
    try {
      if (borrowDock) {
        window.setFocusable(true);
        window.setSkipTaskbar(true);
        window.focus();
      }
      const run = runFile(binary, args, { windowsHide: true, timeout: 3500 });
      run.child.stdin?.on("error", () => {});
      run.child.once("spawn", () => {
        // Restore the Dock style before the helper transfers focus to the target.
        releaseDock();
        run.child.stdin.end("switch\n");
      });
      const { stdout } = await run;
      return JSON.parse(stdout);
    } catch (error) {
      log(error);
      return "blocked";
    } finally {
      releaseDock();
    }
  }

  async function wakeClash(target, toggle = false) {
    if (closing || !settings.enabled) return;
    try {
      let result = await desktop.request("switch-clash", { toggle });
      if (result === "missing") {
        // A cold or lightweight instance may have no window to restore.
        await open(target);
        const deadline = Date.now() + 5500;
        while (result === "missing" && !closing && settings.enabled && Date.now() < deadline) {
          await delay(180);
          result = await desktop.request("switch-clash", { toggle: false });
        }
      }
      if (closing || !settings.enabled) return;
      if (result === "blocked") result = await retryForeground(["focus-clash"]);
      if (result !== "switched") throw new Error("Clash Verge 主窗口暂时无法显示");
    } finally {
      void pollWindows();
    }
  }

  function switchWindow(group, win, toggle) {
    return queueWindowSwitch(async () => {
      if (closing || !settings.enabled) return;
      const pin = entry(group.id);
      const clash = clashTarget(pin, group);
      if (clash) return wakeClash(clash, toggle);
      try {
        let result = await desktop.request("activate", { handle: win.id, pid: win.pid, toggle });
        if (result === "blocked" && !closing && settings.enabled) {
          result = await retryForeground(["focus-window", win.id, String(win.pid)]);
        }
        if (closing || !settings.enabled) return;
        if (result === "switched") return;
        if (result === "blocked") throw new Error("暂时无法切换到「" + group.name + "」");
        const target = toggle && (pin || runningTarget(group));
        if (target) return open(target);
        throw new Error("这个窗口已关闭");
      } finally {
        void pollWindows();
      }
    });
  }

  function closePreview() {
    if (preview && preview.exitCode === null) preview.kill();
    preview = null;
  }

  async function activate(id, x, y) {
    closePopup();
    const group = groups.get(id);
    if (!group) {
      const pin = entry(id);
      const clash = clashTarget(pin);
      return clash ? queueWindowSwitch(() => wakeClash(clash)) : open(pin);
    }
    if (group.windows.length === 1) {
      return switchWindow(group, group.windows[0], true);
    }
    const binary = await native.executable();
    if (!alive(dock) || !geometry) return;
    closePreview();
    const rect = dock.getBounds();
    const point = screen.dipToScreenPoint({
      x: rect.x + Math.max(0, Math.min(rect.width, Number(x) || rect.width / 2)),
      y: rect.y + Math.max(0, Math.min(rect.height, Number(y) || rect.height / 2)),
    });
    const instance = spawn(binary, ["preview", String(process.pid), group.windows.slice(0, 64).map((win) => win.id).join(","),
      String(point.x), String(point.y), geometry.edge], { detached: true, windowsHide: true, stdio: "ignore" });
    preview = instance;
    instance.once("error", report);
    instance.once("close", (code) => {
      if (preview !== instance) return;
      preview = null;
      if (code) report(new Error("无法打开窗口选择面板，请重试"));
      updateVisibility();
    });
  }

  function report(error) {
    log(error);
    send(dock, "error", String(error.message || error));
    send(settingsWindow, "error", String(error.message || error));
    send(searchWindow, "error", String(error.message || error));
  }

  function menu(template) {
    if (!alive(dock)) return;
    closePopup();
    showUntil = Date.now() + 6000;
    Menu.buildFromTemplate(template).popup({ window: dock, callback: () => { showUntil = Date.now() + 500; } });
  }

  function context(id) {
    const pin = entry(id);
    const group = groups.get(id);
    if (!pin && !group) return;
    const target = pin || runningTarget(group);
    const entries = [];
    if (target) entries.push({ label: group ? "打开新窗口" : "打开", click: () => open(target).catch(report) });
    if (group?.windows.length) {
      entries.push({ label: "切换到窗口", submenu: group.windows.map((win) => ({
        label: win.title, click: () => switchWindow(group, win, false).catch(report),
      })) });
      entries.push({ label: "关闭窗口", submenu: group.windows.map((win) => ({
        label: win.title, click: () => desktop.request("close", { handle: win.id }).catch(report),
      })) });
    }
    if (target) entries.push({ type: "separator" }, pin ? {
      label: "取消固定", click: () => { save({ ...settings, pins: settings.pins.filter((item) => item.id !== id) }); notify(); },
    } : { label: "固定到 Dock", click: () => addPins([target]).catch(report) });
    if (entries.length) menu(entries);
  }

  function systemMenu() {
    menu([
      { label: "显示桌面", click: () => showDesktop().catch(report) },
      { label: "快速设置", click: () => desktop.request("quick-settings").catch(report) },
      { label: "通知中心", click: () => desktop.request("notifications").catch(report) },
      { label: "Windows 设置", click: () => shell.openExternal("ms-settings:").catch(report) },
      { type: "separator" },
      { label: "Dock 设置", click: showSettings },
      ...(takeoverReady ? [{ label: "恢复 Windows 任务栏", click: restoreTaskbarFromMenu }] : []),
    ]);
  }

  function trayClient() {
    clearTimeout(trayIdle);
    return trayService ??= native.client("tray", [], 4500);
  }

  function closePopup() {
    if (!popup) return;
    const { window, kind } = popup;
    popup = null;
    if (alive(window)) window.destroy();
    send(dock, kind + "-open", false);
    if (kind === "tray" && !closing) {
      clearTimeout(trayIdle);
      trayIdle = setTimeout(() => { trayService?.stop(); trayService = null; }, 15000);
      trayIdle.unref();
    }
  }

  function sizePopup(panel) {
    if (popup !== panel || !alive(dock) || !geometry) return;
    const bounds = dock.getContentBounds();
    const target = display();
    const area = takeoverReady ? target.bounds : target.workArea;
    const next = panel.kind === "tray"
      ? anchoredPanelBounds(bounds, panel.anchor, area, settings.edge, 288, 104 + 52 * Math.min(4, Math.ceil(panel.count / 5)))
      : anchoredPanelBounds(bounds, panel.anchor, area, settings.edge, 420, 362);
    const current = panel.window.getBounds();
    if (Object.keys(next).some((key) => next[key] !== current[key])) panel.window.setBounds(next);
  }

  function readPopupAnchor(anchor, bounds) {
    if (!anchor) return null;
    const { x, y, width, height } = anchor;
    if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 ||
        width <= 0 || height <= 0 || x + width > bounds.width + 1 || y + height > bounds.height + 1) return null;
    return { x, y, width, height };
  }

  async function togglePopup(kind, value) {
    if (popup?.kind === kind) { closePopup(); return; }
    if (!alive(dock) || !geometry || fullscreen) return;
    const anchor = readPopupAnchor(value, dock.getContentBounds());
    if (!anchor) return;
    closePopup();
    closePreview();
    const window = new BrowserWindow(windowOptions({
      title: kind === "tray" ? "塘里 后台应用" : "塘里 应用", parent: dock, frame: false, transparent: true,
      resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      maximizable: false, minimizable: false, fullscreenable: false,
    }));
    const panel = popup = { window, kind, anchor, count: 0, ids: new Set(), shortcuts: new Map() };
    sizePopup(panel);
    window.on("closed", () => { if (popup === panel) closePopup(); });
    window.on("blur", () => {
      if (popup !== panel || !alive(dock)) return;
      const cursor = screen.getCursorScreenPoint();
      const b = dock.getContentBounds();
      const { x, y, width, height } = panel.anchor;
      // A click on the same button belongs to its toggle handler.
      if (cursor.x >= b.x + x && cursor.x < b.x + x + width &&
          cursor.y >= b.y + y && cursor.y < b.y + y + height) return;
      closePopup();
    });
    window.webContents.on("render-process-gone", () => { if (popup === panel) closePopup(); });
    send(dock, kind + "-open", true);
    try {
      await load(window, kind);
      if (popup === panel) window.show();
    } catch (error) {
      if (popup !== panel) return;
      closePopup();
      throw error;
    }
  }

  async function traySnapshot() {
    const panel = popup;
    if (!panel) return { entries: [] };
    const value = await trayClient().request("tray-list");
    if (popup !== panel) return { entries: [] };
    panel.ids = new Set(value.entries.map((entry) => entry.id));
    if (panel.count !== value.entries.length) {
      panel.count = value.entries.length;
      sizePopup(panel);
    }
    return { ...value, material: settings.material, night: settings.followPond && night };
  }

  async function trayAction(id, context, x, y) {
    const panel = popup;
    if (!panel?.ids.has(id) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const b = panel.window.getContentBounds();
    const point = screen.dipToScreenPoint({ x: Math.round(b.x + Math.max(0, Math.min(x, b.width))),
      y: Math.round(b.y + Math.max(0, Math.min(y, b.height))) });
    await trayClient().request(context === true ? "tray-context" : "tray-invoke", { entryId: id, ...point });
    if (popup === panel) closePopup();
  }

  async function readDesktopShortcuts(panel) {
    panel.folders ??= launcher.request("desktop-folders").catch((error) => {
      panel.folders = null;
      throw error;
    });
    const { personal, shared } = await panel.folders;
    const folders = [[personal, "个人桌面"], [shared, "公共桌面"]].filter(([folder]) => folder);
    if (folders.length === 2 && pathKey(personal) === pathKey(shared)) folders.pop();
    const lists = await Promise.allSettled(folders.map(async ([folder, source]) => {
      const files = await fsp.readdir(folder, { withFileTypes: true });
      return files.flatMap((file) => {
        const extension = /\.(?:lnk|url|appref-ms|website)$/i.exec(file.name);
        if (!extension || (!file.isFile() && !file.isSymbolicLink())) return [];
        const shortcut = normalizePin({ target: path.join(folder, file.name), name: file.name.slice(0, extension.index) });
        return shortcut ? [{ ...shortcut, source }] : [];
      });
    }));
    const shortcuts = lists.flatMap((result) => result.status === "fulfilled" ? result.value : [])
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }) || a.id.localeCompare(b.id));
    panel.shortcuts = new Map(shortcuts.map((shortcut) => [shortcut.id, shortcut]));
    return lists.some((result) => result.status === "rejected" && result.reason.code !== "ENOENT");
  }

  async function appsSnapshot(tab) {
    const panel = popup;
    let partial = false;
    if (tab === "desktop") {
      panel.reading ??= readDesktopShortcuts(panel).finally(() => { panel.reading = null; });
      partial = await panel.reading;
    }
    const entries = tab === "desktop" ? [...panel.shortcuts.values()] : settings.pins;
    const pinned = new Set(settings.pins.map((pin) => pin.id));
    return {
      entries: entries.map(({ id, name, source }) => ({ id, name, source, pinned: pinned.has(id) })),
      partial, material: settings.material, night: settings.followPond && night,
    };
  }

  function appsEntry(panel, tab, id) {
    return tab === "desktop" ? panel.shortcuts.get(id) : entry(id);
  }

  async function appsIcons(tab, ids) {
    if (!Array.isArray(ids)) return [];
    const panel = popup;
    return Promise.all(ids.slice(0, 20).map(async (id) => {
      const target = appsEntry(panel, tab, id);
      if (!target) return { id, icon: "" };
      const record = getIcon(target, groups.get(id), false);
      if (!record.url) await record.ready;
      return { id, icon: record.url };
    }));
  }

  async function appsAction(tab, id, action) {
    const panel = popup;
    const target = appsEntry(panel, tab, id);
    if (!target) throw new Error("这个入口已移除，请重新选择");
    if (action === "pin" && tab === "desktop") return addPins([target]);
    if (action !== "open") return;
    const group = tab === "common" ? groups.get(id) : null;
    const existing = group?.windows.find((win) => win.active) || group?.windows[0];
    if (existing) await switchWindow(group, existing, false);
    else {
      const clash = tab === "common" && clashTarget(target);
      if (clash) await queueWindowSwitch(() => wakeClash(clash));
      else await open(target);
    }
    if (popup === panel) closePopup();
  }

  function showDesktop() {
    desktopToggle ??= toggleDesktop((action) => desktop.request("desktop", { action }))
      .finally(() => { desktopToggle = null; void pollWindows(); });
    return desktopToggle;
  }

  async function repairTaskbar() {
    if (!fs.existsSync(journal)) return;
    const binary = await native.executable();
    await runFile(binary, ["repair", journal], { windowsHide: true, timeout: 6000 });
  }

  function stopGuard() {
    takeoverCancelled = true;
    const active = guard;
    if (active && !active.stdin.destroyed) active.stdin.end("stop\n");
    if (!active) void repairTaskbar().catch(report);
  }

  function restoreTaskbar() {
    restorePending = false;
    try { if (settings.takeover) save({ ...settings, takeover: false }); }
    finally { stopGuard(); }
  }

  function restoreTaskbarFromMenu() {
    try { restoreTaskbar(); }
    catch (error) { report(error); }
  }

  async function startTakeover() {
    if (guard || switching) return state();
    if (!settings.enabled || !alive(dock) || !barSession?.ready)
      throw new Error("请先启用 Dock，等 Dock 加载完成后再接管");
    if (!globalShortcut.register(restoreKey, restoreTaskbarFromMenu))
      throw new Error("恢复快捷键被占用，未开始接管");
    takeoverCancelled = false;
    restorePending = false;
    switching = Promise.resolve().then(async () => {
      await startupRepair;
      const binary = await native.executable();
      if (takeoverCancelled || closing || !settings.enabled || !barSession?.ready)
        throw new Error("已取消任务栏接管");
      // The configured coexistence display may differ from the Windows primary display.
      renderDock();
      const result = await desktop.request("windows", { monitorWindow: hwnd() });
      if (takeoverCancelled || closing || !settings.enabled || !barSession?.ready)
        throw new Error("已取消任务栏接管");
      if (result.fullscreen) throw new Error("请先退出主显示器上的全屏应用");
      return binary;
    }).then((binary) => new Promise((resolve, reject) => {
      if (takeoverCancelled || closing) { reject(new Error("已取消任务栏接管")); return; }
      const child = spawn(binary, ["guard", String(process.pid), journal], {
        // libuv terminates non-detached Windows children when the parent process dies.
        detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      });
      guard = child;
      let problem = "";
      const timer = setTimeout(() => {
        stopGuard();
        reject(new Error("Windows 未及时确认任务栏接管"));
      }, 5500);
      child.stderr.setEncoding("utf8").on("data", (text) => { problem += text; });
      child.stdin.on("error", log);
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
      createInterface({ input: child.stdout }).on("line", (line) => {
        let value;
        try { value = JSON.parse(line); } catch { return; }
        if (value.reconfigure && settings.takeover && !takeoverCancelled && !closing) queueTakeoverRetry();
        if (!value.ready || child.stdin.writableEnded || !settings.enabled || closing || !barSession?.ready) return;
        clearTimeout(timer);
        try { if (!settings.takeover) save({ ...settings, takeover: true }); }
        catch (error) { stopGuard(); reject(error); return; }
        takeoverReady = true;
        resolve();
        notify();
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        if (guard === child) {
          guard = null;
          takeoverReady = false;
        }
        globalShortcut.unregister(restoreKey);
        if (!closing) {
          notify();
          startupRepair = repairTaskbar().catch(report);
        }
        reject(new Error(problem.trim() || (code ? "任务栏恢复助手已退出" : "已恢复 Windows 任务栏")));
      });
    })).catch((error) => {
      if (!guard) globalShortcut.unregister(restoreKey);
      log(error);
      throw error;
    }).finally(() => { switching = null; notify(); });
    notify();
    await switching;
    return state();
  }

  async function restoreSavedTakeover() {
    await startupRepair;
    if (closing || !settings.enabled || !settings.takeover) return;
    queueTakeoverRetry(0);
    renderDock();
    void pollWindows();
  }

  function queueTakeoverRetry(delayMs = 1000) {
    restorePending = true;
    retryTakeoverAt = Date.now() + delayMs;
  }

  function syncDisplayLayout() {
    const primary = screen.getPrimaryDisplay().id;
    // Ignore workArea changes triggered by Explorer applying automatic hiding.
    const displays = screen.getAllDisplays().sort((a, b) => a.id - b.id)
      .map(({ id, bounds, scaleFactor, rotation }) => [id, bounds.x, bounds.y, bounds.width, bounds.height, scaleFactor, rotation]);
    const next = JSON.stringify([primary, displays]);
    if (displayLayout === next) return false;
    displayLayout = next;
    if (settings.takeover && (guard || switching || restorePending)) queueTakeoverRetry();
    if (guard || switching) stopGuard();
    closePopup();
    closePreview();
    return true;
  }

  function displaysChanged() {
    if (!syncDisplayLayout()) {
      closePopup();
    }
    renderDock();
    send(settingsWindow, "settings", state());
  }

  function shape(rects, anchor) {
    if (!alive(dock) || !Array.isArray(rects)) return;
    const { width, height } = dock.getBounds();
    const nextAnchor = popup && popup.kind === anchor?.kind && readPopupAnchor(anchor.rect, { width, height });
    if (nextAnchor) {
      popup.anchor = nextAnchor;
      sizePopup(popup);
    }
    const clipped = settings.material === "transparent" ? rects.slice(0, 180).flatMap((r) => {
      if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) return [];
      const x = Math.max(0, Math.floor(r.x));
      const y = Math.max(0, Math.floor(r.y));
      const w = Math.min(width, Math.ceil(r.x + r.width)) - x;
      const h = Math.min(height, Math.ceil(r.y + r.height)) - y;
      return w > 0 && h > 0 ? [{ x, y, width: w, height: h }] : [];
    }) : [];
    let region = clipped;
    const lotus = settings.material === "lotus";
    if (!geometry?.full && (lotus || settings.material === "frosted")) {
      const maxRadius = Math.floor(Math.min(width, height) / 2);
      const r = lotus ? maxRadius : Math.min(classicAcrylic && backdrop === "native" ? 4 : 15, maxRadius);
      if (height > 2 * r) region = [{ x: 0, y: r, width, height: height - 2 * r }];
      for (let y = 0; y < r; y++) {
        const x = Math.round(r - Math.sqrt(r * r - (r - y - .5) ** 2));
        for (const row of [y, height - y - 1]) region.push({ x, y: row, width: width - 2 * x, height: 1 });
      }
    }
    if (settings.material === "transparent" && !region.length) return;
    const key = JSON.stringify(region);
    if (key !== shapeKey) { dock.setShape(region); shapeKey = key; }
  }

  async function searchAction(action, id) {
    const row = search.get(id);
    if (!row) return;
    if (action === "open") {
      await open(row);
      if (alive(searchWindow)) searchWindow.hide();
    } else if (action === "pin") {
      await addPins([row]);
    } else if (action === "copy") {
      clipboard.writeText(row.target);
    } else if (action === "reveal" && row.type !== "app") {
      if (!await fsp.stat(row.target).catch(() => null)) throw new Error("文件或文件夹已移动");
      shell.showItemInFolder(row.target);
    }
  }

  function registerIpc() {
    const handle = (name, owners, fn) => ipcMain.handle("tangli:dock:" + name, async (event, ...args) => {
      if (!owners().some((window) => alive(window) && window.webContents.id === event.sender.id
        && event.senderFrame?.frameTreeNodeId === event.sender.mainFrame.frameTreeNodeId))
        throw new Error("此窗口不能访问塘里 Dock");
      return fn(...args);
    });
    handle("get", () => [dock, settingsWindow, searchWindow], () => state());
    handle("enabled", () => [settingsWindow], setEnabled);
    handle("save", () => [settingsWindow], (values) => {
      const next = { ...settings };
      for (const key of configurable) if (Object.hasOwn(values, key)) next[key] = values[key];
      save(next);
      notify();
      return state();
    });
    handle("takeover", () => [settingsWindow], (value) => value ? startTakeover() : restoreTaskbar());
    handle("bar-connect", () => [dock], () => {
      if (barSession) return;
      barSession = { ready: false, payload: "" };
      renderDock();
    });
    handle("bar-ready", () => [dock], () => {
      if (!barSession?.payload || barSession.ready) return;
      barSession.ready = true;
      updateVisibility();
    });
    const popupOwner = (kind) => () => [popup?.kind === kind ? popup.window : null];
    handle("tray-toggle", () => [dock], (anchor) => togglePopup("tray", anchor));
    handle("tray-snapshot", popupOwner("tray"), traySnapshot);
    handle("tray-action", popupOwner("tray"), trayAction);
    handle("tray-hide", popupOwner("tray"), closePopup);
    handle("apps-toggle", () => [dock], (anchor) => togglePopup("apps", anchor));
    handle("apps-snapshot", popupOwner("apps"), appsSnapshot);
    handle("apps-icons", popupOwner("apps"), appsIcons);
    handle("apps-action", popupOwner("apps"), appsAction);
    handle("apps-hide", popupOwner("apps"), closePopup);
    handle("pick", () => [dock, settingsWindow], pick);
    handle("drop", () => [dock], (paths) => addPins(paths.map((target) => ({ target }))));
    handle("reorder", () => [dock], reorder);
    handle("shape", () => [dock], shape);
    handle("item", () => [dock], activate);
    handle("context", () => [dock], context);
    handle("command", () => [dock], (command) => {
      if (command === "search") return showSearch();
      if (command === "system") return systemMenu();
      if (command === "desktop") return showDesktop();
      if (command === "settings") return showSettings();
      if (command === "start") return desktop.request("start");
    });
    handle("query", () => [searchWindow], (text, type) => search.query(text, ["file", "folder", "app"].includes(type) ? type : "all"));
    handle("search-action", () => [searchWindow], searchAction);
    handle("search-hide", () => [searchWindow], () => searchWindow.hide());
    handle("search-settings", () => [searchWindow], () => { searchWindow.hide(); showSettings(); });
    handle("drives", () => [settingsWindow], () => search.drives());
    handle("index", () => [settingsWindow], async (values) => {
      const drives = await search.drives();
      const available = new Set(drives.map((drive) => drive.root));
      const roots = (Array.isArray(values) ? values : []).filter((root) => available.has(root) || settings.indexRoots.includes(root));
      save({ ...settings, indexRoots: roots });
      search.configure(settings.indexRoots);
      notify();
      return state();
    });
    handle("index-status", () => [searchWindow, settingsWindow], search.status);
  }

  async function loadPinApps() {
    const apps = await search.installedApps();
    if (closing) return;
    appPaths = new Map(apps.filter((row) => row.type === "app" && /\.exe$/i.test(row.executable))
      .map((row) => ["app:" + row.target.toLowerCase(), "exe:" + pathKey(row.executable)]));
    // Earlier versions stored just the basename of AppsFolder known-folder IDs.
    const repaired = settings.pins.map((pin) => {
      if (pin.type !== "app" || !/^[^\\]+\.(lnk|exe)$/i.test(pin.target)) return pin;
      const matches = apps.filter((row) => row.type === "app" && row.target.startsWith("{") &&
        path.win32.basename(row.target).toLowerCase() === pin.target.toLowerCase());
      const match = matches.find((row) => row.name === pin.name) || (matches.length === 1 ? matches[0] : null);
      return match ? { ...pin, target: match.target } : pin;
    });
    if (repaired.some((pin, i) => pin !== settings.pins[i])) { save({ ...settings, pins: repaired }); notify(); }
    else renderDock();
  }

  function start() {
    registerIpc();
    if (settings.pins.some((pin) => pinAppKey(pin).startsWith("app:"))) void loadPinApps().catch(log);
    shortcut = globalShortcut.register(searchKey, showSearch);
    syncDisplayLayout();
    for (const event of ["display-added", "display-removed", "display-metrics-changed"]) screen.on(event, displaysChanged);
    startupRepair = repairTaskbar().catch(report);
    search.configure(settings.indexRoots);
    if (settings.enabled) setEnabled(true);
  }

  function shutdown() {
    closing = true;
    closePopup();
    clearTimeout(trayIdle);
    trayService?.stop();
    if (guard) stopGuard();
    closePreview();
    clearInterval(poll);
    clearInterval(edgeTimer);
    clearTimeout(refreshIcons);
    if (shortcut) globalShortcut.unregister(searchKey);
    search.shutdown();
    desktop.stop();
    launcher.stop();
    iconService.stop();
    for (const window of [dock, searchWindow, settingsWindow]) if (alive(window)) window.destroy();
  }

  function updateHour(hour) {
    if (!Number.isFinite(hour)) return;
    const next = hour < 6 || hour >= 19;
    if (night !== next) { night = next; renderDock(); }
  }

  return { start, shutdown, state, setEnabled, showSettings, showSearch, restoreTaskbar, restoreSavedTakeover, updateHour, report };
}

module.exports = { createDock };
