const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { app, BrowserWindow, Menu, clipboard, dialog, globalShortcut, ipcMain, screen, shell } = require("electron");
const { normalizePin, normalizeSettings, pathKey, dockVisibilityMode, dockGeometry, dockPointerZone, groupWindows, anchoredPanelBounds } = require("./model");
const { createNative } = require("./native");
const { createSearch } = require("./search");
const { createUsageTracker } = require("./usage");

const runFile = promisify(execFile);
const searchKey = "Control+Alt+K";
const restoreKey = "Control+Alt+Shift+T";
const clashAppId = "io.github.clash-verge-rev.clash-verge-rev";
const shellProcesses = new Set(["shellexperiencehost.exe", "shellhost.exe", "startmenuexperiencehost.exe",
  "searchhost.exe", "searchapp.exe", "textinputhost.exe"]);
const classicAcrylic = Number(require("node:os").release().split(".")[2]) < 22621;
const configurable = ["material", "layout", "edge", "displayId", "opacity", "glassTransparency", "iconSize", "magnify", "visibilityMode", "hoverPreview", "showTrayInCoexist", "followPond"];
const web = path.join(__dirname, "..", "web", "dock");
const preload = path.join(__dirname, "preload.js");

function createDock({ refreshTray, toggleDesktop, updateGlassLayout, log }) {
  const directory = path.join(app.getPath("userData"), "dock");
  const pref = path.join(directory, "preferences.json");
  const journal = path.join(directory, "taskbar-restore.txt");
  const usage = createUsageTracker(path.join(directory, "usage.json"), log);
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
  let glassLayoutKey = "";
  let iconQueue = Promise.resolve(), refreshIcons, nextIconCheck = 0;
  let desktopToggle;
  let windowSwitch = Promise.resolve();
  let popup, trayService, trayIdle;
  let shellFlyout;
  let poll, edgeTimer, showUntil = 0, edgeEnteredAt = null, pollPending = false, groups = new Map(), snapshot = "", geometry;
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
      visibilityMode: dockVisibilityMode(settings, takeoverReady),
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
      closePreview();
      barSession = null;
      backdropKey = shapeKey = "";
      backdrop = "fallback";
      reportGlassLayout(false);
      if (!closing) stopGuard();
    });
    window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (dock !== window || !barSession || !isMainFrame || isSameDocument) return;
      barSession = null;
      reportGlassLayout(false);
      closePopup();
      closePreview();
      window.hide();
      if (guard || switching) stopGuard();
    });
    window.webContents.on("render-process-gone", () => {
      if (dock !== window) return;
      barSession = null;
      closePreview();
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
        edgeEnteredAt = null;
      }
      if (geometry?.edge !== settings.edge) edgeEnteredAt = null;
      const previousBounds = geometry?.bounds;
      geometry = dockGeometry(target, settings, items.length + unpinned.length, takeoverReady);
      if (!geometry.showTray && popup?.kind === "tray") closePopup();
      if (previousBounds && !Object.keys(previousBounds).every((key) => previousBounds[key] === geometry.bounds[key])) closePreview();
      if (JSON.stringify(dock.getBounds()) !== JSON.stringify(geometry.bounds)) {
        dock.setBounds(geometry.bounds);
      }
      updateBackdrop();
      const result = {
        material: settings.material, opacity: settings.opacity, glassTransparency: settings.glassTransparency,
        iconSize: settings.iconSize, magnify: settings.magnify,
        hoverPreview: settings.hoverPreview,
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

  function reportGlassLayout(visible) {
    const layout = visible && geometry?.liquidRadius && !maximized
      ? { displayId: dockDisplayId, radius: geometry.liquidRadius, ...geometry.bounds }
      : null;
    const key = layout ? JSON.stringify(layout) : "";
    if (key === glassLayoutKey) return;
    glassLayoutKey = key;
    updateGlassLayout(layout);
  }

  function updateVisibility() {
    if (!alive(dock) || !geometry || !barSession?.ready) return;
    const mode = dockVisibilityMode(settings, takeoverReady);
    const hideAtRest = mode === "auto" || (mode === "smart" && maximized);
    const now = Date.now();
    if (fullscreen || !hideAtRest) {
      showUntil = 0;
      edgeEnteredAt = null;
    } else {
      const zone = dockPointerZone(display(), geometry, screen.getCursorScreenPoint(), !takeoverReady);
      edgeEnteredAt = zone === "edge" ? edgeEnteredAt ?? now : null;
      if ((edgeEnteredAt !== null && now - edgeEnteredAt >= 150) || (showUntil > now && zone)) {
        showUntil = Math.max(showUntil, now + 720);
      }
    }
    if (fullscreen) {
      closePopup();
      closePreview();
    }
    const show = settings.enabled && !fullscreen && (!hideAtRest || showUntil > now || !!preview?.child || !!popup);
    if (show && !dock.isVisible()) dock.showInactive();
    else if (!show && dock.isVisible()) dock.hide();
    reportGlassLayout(show);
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
      const active = result.windows.find((win) => win.active && !win.minimized);
      const application = active && !shellProcesses.has(path.win32.basename(active.path || "").toLowerCase())
        && normalizePin(runningTarget({ ...active, name: active.path ? active.name : active.appId }));
      usage.observe(application && { ...application, exe: active.path }, result.idleMs, now);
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
      usage.observe(null);
      usage.flush();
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
    const child = preview?.child;
    preview = null;
    if (child?.exitCode === null) child.kill();
  }

  async function showPreview(id, value, hover = false) {
    if (!alive(dock) || !geometry || fullscreen || !dock.isVisible()) return;
    if (hover && (!settings.hoverPreview || popup || !groups.get(id)?.windows[1])) return;
    const bounds = dock.getContentBounds();
    const anchor = readPopupAnchor(value, bounds);
    if (!anchor || preview?.id === id) return;
    closePreview();
    const session = preview = { id };
    try {
      const binary = await native.executable();
      if (preview !== session) return;
      const group = groups.get(id);
      if (!group?.windows[1] || !alive(dock) || !dock.isVisible() || fullscreen || (hover && popup)) {
        closePreview();
        return;
      }
      const point = { x: bounds.x + anchor.x, y: bounds.y + anchor.y };
      if (hover) {
        const cursor = screen.getCursorScreenPoint();
        if (cursor.x < point.x || cursor.y < point.y ||
            cursor.x >= point.x + anchor.width || cursor.y >= point.y + anchor.height) {
          closePreview();
          return;
        }
      }
      const scale = display().scaleFactor;
      const origin = screen.dipToScreenPoint({ x: Math.round(point.x), y: Math.round(point.y) });
      const dockOrigin = screen.dipToScreenPoint({ x: bounds.x, y: bounds.y });
      const theme = settings.material === "solid" || settings.followPond && night ? "dark"
        : settings.material === "lotus" ? "lotus" : "light";
      const target = group.windows.slice(0, 64).map((win) => win.id + ":" + win.pid).join(",");
      const child = session.child = spawn(binary, ["preview", String(process.pid), target,
        String(origin.x), String(origin.y), String(Math.round(anchor.width * scale)), String(Math.round(anchor.height * scale)),
        settings.edge, String(dockOrigin.x), String(dockOrigin.y), String(Math.round(bounds.width * scale)),
        theme, String(scale), hover ? "hover" : "click"],
      { detached: true, windowsHide: true, stdio: "ignore" });
      child.once("error", (error) => {
        if (preview !== session) return;
        closePreview();
        if (hover) log(error); else report(error);
      });
      child.once("close", (code) => {
        if (preview !== session) return;
        preview = null;
        if (code && !hover) report(new Error("无法打开窗口选择面板，请重试"));
        updateVisibility();
      });
      updateVisibility();
    } catch (error) {
      if (preview !== session) return;
      closePreview();
      if (hover) log(error); else throw error;
    }
  }

  async function activate(id, anchor) {
    closePopup();
    const group = groups.get(id);
    if (group?.windows[1]) return showPreview(id, anchor);
    closePreview();
    if (!group?.windows.length) {
      const pin = entry(id);
      const clash = clashTarget(pin);
      return clash ? queueWindowSwitch(() => wakeClash(clash)) : open(pin);
    }
    return switchWindow(group, group.windows[0], true);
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
    closePreview();
    showUntil = Date.now() + 6000;
    Menu.buildFromTemplate(template).popup({ window: dock, callback: () => { showUntil = Date.now() + 500; } });
  }

  function openShellFlyout(command) {
    const flyout = { start: command === "start", openedAt: Date.now() };
    shellFlyout = flyout;
    return desktop.request(command).catch((error) => {
      if (shellFlyout === flyout) shellFlyout = null;
      throw error;
    });
  }

  function dismissSurfaces() {
    closePopup();
    closePreview();
    if (!shellFlyout) return;
    const { start, openedAt } = shellFlyout;
    shellFlyout = null;
    void desktop.request("dismiss-flyout", { start, opening: Date.now() - openedAt < 400 }).catch(log);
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

  function systemAction(action) {
    const anchor = popup.anchor;
    closePopup();
    switch (action) {
      case "file": return pick("file");
      case "folder": return pick("folder");
      case "desktop": return showDesktop();
      case "input": return shell.openExternal("ms-settings:regionlanguage");
      case "volume": return togglePopup("volume", anchor, "system");
      case "network-flyout":
      case "quick-settings":
      case "notifications": return openShellFlyout(action);
      case "windows-settings": return shell.openExternal("ms-settings:");
      case "dock-settings": return showSettings();
      case "restore-taskbar": return restoreTaskbarFromMenu();
    }
  }

  function trayClient() {
    clearTimeout(trayIdle);
    return trayService ??= native.client("tray", [], 4500);
  }

  function closePopup() {
    if (!popup) return;
    const { window, kind, audio } = popup;
    popup = null;
    if (alive(window)) window.destroy();
    audio?.stop();
    send(dock, (kind === "volume" ? "system" : kind) + "-open", false);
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
    const [width, height] = panel.kind === "tray" ? [288, 104 + 52 * Math.min(4, Math.ceil(panel.count / 5))]
      : panel.kind === "volume" ? [314, 122] : panel.kind === "system" ? [238, takeoverReady ? 380 : 345] : [420, 362];
    const next = anchoredPanelBounds(bounds, panel.anchor, area, settings.edge, width, height);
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

  async function togglePopup(kind, value, anchorId = kind) {
    if (popup?.anchorId === anchorId) { closePopup(); return; }
    if (!alive(dock) || !geometry || fullscreen) return;
    if (kind === "tray" && !geometry.showTray) return;
    const anchor = readPopupAnchor(value, dock.getContentBounds());
    if (!anchor) return;
    closePopup();
    closePreview();
    const titles = { tray: "后台应用", volume: "音量", apps: "应用", system: "系统入口" };
    const window = new BrowserWindow(windowOptions({
      title: "塘里 " + titles[kind], parent: dock, frame: false, transparent: true,
      resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      maximizable: false, minimizable: false, fullscreenable: false,
    }));
    const panel = popup = { window, kind, anchorId, anchor, count: 0, ids: new Set(), shortcuts: new Map() };
    if (kind === "volume") panel.audio = native.client("volume", [], 3500);
    sizePopup(panel);
    window.on("closed", () => { if (popup === panel) closePopup(); });
    window.on("blur", () => {
      if (popup !== panel || !alive(dock) || panel.activating) return;
      const cursor = screen.getCursorScreenPoint();
      const b = dock.getContentBounds();
      const { x, y, width, height } = panel.anchor;
      // A click on the same button belongs to its toggle handler.
      if (cursor.x >= b.x + x && cursor.x < b.x + x + width &&
          cursor.y >= b.y + y && cursor.y < b.y + y + height) return;
      closePopup();
    });
    window.webContents.on("render-process-gone", () => { if (popup === panel) closePopup(); });
    send(dock, (kind === "volume" ? "system" : kind) + "-open", kind === "apps" ? anchorId : true);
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

  async function volumeState(command, change = {}) {
    const value = await popup.audio.request(command, change);
    return { ...value, material: settings.material, night: settings.followPond && night };
  }

  function setVolume(value) {
    const { endpoint, level, muted } = value || {};
    if (typeof endpoint !== "string" || !endpoint || endpoint.length > 512 ||
      (level === undefined && muted === undefined) ||
      (level !== undefined && (!Number.isInteger(level) || level < 0 || level > 100)) ||
      (muted !== undefined && typeof muted !== "boolean")) throw new Error("音量设置无效");
    return volumeState("set", { endpoint, level, muted });
  }

  async function trayAction(id, context, x, y) {
    const panel = popup;
    if (!panel?.ids.has(id) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const b = panel.window.getContentBounds();
    const point = screen.dipToScreenPoint({ x: Math.round(b.x + Math.max(0, Math.min(x, b.width))),
      y: Math.round(b.y + Math.max(0, Math.min(y, b.height))) });
    const request = { entryId: id, ...point };
    if (context === true) await trayClient().request("tray-context", request);
    else {
      const binary = await native.executable();
      if (popup !== panel || closing) return;
      // Start from the clicked Electron panel so the helper can activate a window.
      const run = runFile(binary, ["tray"], { windowsHide: true, timeout: 6500 });
      run.child.stdin.on("error", log);
      run.child.stdin.end(JSON.stringify({ id: 1, command: "tray-invoke", ...request }) + "\n");
      const { stdout } = await run;
      const reply = JSON.parse(stdout);
      if (reply.error) throw new Error(reply.error);
      void pollWindows();
    }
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

  function commonApps(panel) {
    panel.frequent ??= usage.frequent();
    const byAppKey = new Map();
    for (const pin of settings.pins) {
      const key = pinAppKey(pin);
      if (key && !byAppKey.has(key)) byAppKey.set(key, pin);
      const alias = appPaths.get(key);
      if (alias && !byAppKey.has(alias)) byAppKey.set(alias, pin);
    }
    const targets = new Map();
    const frequent = new Set();
    for (const app of panel.frequent) {
      const key = pinAppKey(app);
      const alias = app.exe && "exe:" + pathKey(app.exe);
      const target = byAppKey.get(key) || byAppKey.get(alias) || app;
      targets.set(target.id, target);
      frequent.add(target.id);
    }
    for (const pin of settings.pins) if (!targets.has(pin.id)) targets.set(pin.id, pin);
    panel.common = targets;
    return [...targets.values()].map((target) => ({ ...target, frequent: frequent.has(target.id) }));
  }

  async function appsSnapshot(tab) {
    const panel = popup;
    const overflow = panel.anchorId === "overflow";
    let partial = false;
    if (tab === "desktop" && !overflow) {
      panel.reading ??= readDesktopShortcuts(panel).finally(() => { panel.reading = null; });
      partial = await panel.reading;
    }
    const pinned = new Set(settings.pins.map((pin) => pin.id));
    const entries = overflow ? [...settings.pins, ...[...groups.values()].filter((group) => !pinned.has(group.id))]
      : tab === "desktop" ? [...panel.shortcuts.values()] : commonApps(panel);
    return {
      entries: entries.map(({ id, name, source, frequent }) => ({
        id, name, source, frequent, pinned: pinned.has(id),
        windows: overflow ? groups.get(id)?.windows.slice(0, 64).map(({ id, title }) => ({ id, title })) || [] : undefined,
      })),
      overflow, partial, material: settings.material, night: settings.followPond && night,
    };
  }

  function appsEntry(panel, tab, id) {
    if (panel.anchorId === "overflow") return entry(id) || groups.get(id);
    return tab === "desktop" ? panel.shortcuts.get(id) : entry(id) || panel.common?.get(id);
  }

  function appsGroup(panel, tab, target) {
    const group = groups.get(target.id);
    if (group || tab !== "common" || panel.anchorId === "overflow") return group;
    return groups.get(pinAppKey(target)) || (target.exe && groups.get("exe:" + pathKey(target.exe)));
  }

  async function appsIcons(tab, ids) {
    if (!Array.isArray(ids)) return [];
    const panel = popup;
    return Promise.all(ids.slice(0, 20).map(async (id) => {
      const target = appsEntry(panel, tab, id);
      if (!target) return { id, icon: "" };
      const record = getIcon(target, appsGroup(panel, tab, target), false);
      if (!record.url) await record.ready;
      return { id, icon: record.url };
    }));
  }

  async function appsAction(tab, id, action, windowId) {
    const panel = popup;
    const target = appsEntry(panel, tab, id);
    if (!target) throw new Error("这个入口已移除，请重新选择");
    const overflow = panel.anchorId === "overflow";
    if (action === "pin" && !overflow && (tab === "desktop" || panel.common?.has(id))) return addPins([target]);
    if (action !== "open" && !(action === "window" && overflow)) return;
    const group = (tab === "common" || overflow) ? appsGroup(panel, tab, target) : null;
    const existing = action === "window" ? group?.windows.find((win) => win.id === windowId)
      : group?.windows.find((win) => win.active) || group?.windows[0];
    if (action === "window" && !existing) throw new Error("这个窗口已关闭，请重新选择");
    if (existing) {
      panel.activating = true;
      try { await switchWindow(group, existing, false); }
      finally { panel.activating = false; }
    }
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
    const nextAnchor = popup && popup.anchorId === anchor?.kind && readPopupAnchor(anchor.rect, { width, height });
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
    const liquidRadius = geometry?.liquidRadius || 0;
    if (liquidRadius || (!geometry?.full && (lotus || settings.material === "frosted"))) {
      const maxRadius = Math.floor(Math.min(width, height) / 2);
      const radius = liquidRadius || (lotus ? maxRadius : classicAcrylic && backdrop === "native" ? 4 : 15);
      const r = Math.min(radius, maxRadius);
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
      closePreview();
      if (Object.hasOwn(values, "visibilityMode")) {
        showUntil = 0;
        edgeEnteredAt = null;
      }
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
    handle("system-state", popupOwner("system"), () => ({ takeover: takeoverReady, material: settings.material, night: settings.followPond && night }));
    handle("system-action", popupOwner("system"), async (action) => {
      try { await systemAction(action); } catch (error) { report(error); }
    });
    handle("system-hide", popupOwner("system"), closePopup);
    handle("volume-get", popupOwner("volume"), () => volumeState("get"));
    handle("volume-set", popupOwner("volume"), setVolume);
    handle("volume-hide", popupOwner("volume"), closePopup);
    handle("apps-toggle", () => [dock], (anchor, overflow) => togglePopup("apps", anchor, overflow === true ? "overflow" : "apps"));
    handle("apps-snapshot", popupOwner("apps"), appsSnapshot);
    handle("apps-icons", popupOwner("apps"), appsIcons);
    handle("apps-action", popupOwner("apps"), appsAction);
    handle("apps-hide", popupOwner("apps"), closePopup);
    handle("pick", () => [dock, settingsWindow], pick);
    handle("drop", () => [dock], (paths) => addPins(paths.map((target) => ({ target }))));
    handle("reorder", () => [dock], reorder);
    handle("shape", () => [dock], shape);
    handle("item", () => [dock], activate);
    handle("preview", () => [dock], (id, anchor) => showPreview(id, anchor, true));
    handle("context", () => [dock], context);
    handle("command", () => [dock], (command, anchor) => {
      if (command === "dismiss") return dismissSurfaces();
      closePreview();
      if (command === "search") return showSearch();
      if (command === "system") return togglePopup("system", anchor);
      if (command === "desktop") return showDesktop();
      if (command === "settings") return showSettings();
      if (command === "start") {
        closePopup();
        return openShellFlyout("start");
      }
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
    usage.flush();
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

  return { start, shutdown, state, setEnabled, showSettings, showSearch, restoreTaskbar, restoreSavedTakeover, updateHour, dismissSurfaces, report };
}

module.exports = { createDock };
