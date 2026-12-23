const { app, BrowserWindow, Menu, session, ipcMain, Tray, globalShortcut, nativeImage, screen, dialog, net, shell } = require("electron");
const { execFile, spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { promisify } = require("node:util");
const { createMusicMonitor } = require("./media-monitor");
const { createBeatTracker } = require("./music-beat");
const { checkForUpdate, downloadUpdate } = require("./updater");
const { waitForUpdaterHandoff } = require("./update-handoff");
const { createUpdaterLaunch } = require("./update-launch");
const { matchDisplays, targetAt, normalizedPoint } = require("./desktop-layout");
const { createDock } = require("./dock/controller");
const { previews: timePreviews } = require("./web/pond-light");

app.setName("塘里");
const testUserData = process.env.TANGLI_TEST_MODE === "1" && process.env.TANGLI_TEST_USER_DATA;
const localPreview = require("./package.json").localGiftPreview === true;
app.setPath("userData", testUserData && path.isAbsolute(testUserData) ? path.resolve(testUserData) :
  path.join(app.getPath("appData"), localPreview ? "tangli-gift-preview" : "bitan-pond"));
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

let win = null;
let tray = null;
let wallpaperOn = false;
let savedBounds = null;
let savedMaximized = false;
let savedMinimumSize = null;
let toggleBusy = false;
let detachDone = false;
let musicWatcher = null;
let musicRetry = null;
let musicState = { available: false, playing: false };
const musicMonitor = createMusicMonitor();
let rhythmEnabled = false;
let rhythmProc = null;
let rhythmRetry = null;
let rhythmBuild = null;
let updatePhase = "idle";
let updatePercent = 0;
let updateRelease = null;
let updateDownload = null;
let lastNotifiedUpdate = null;
let installedUpdateNotes;
let updateStartupTimer = null;
let updateInterval = null;
let trayMonitor = null;
let applicationQuitting = false;
let dockTools = null;
let pondHour = null;
const wallpaperWindows = new Map();
let dockGlassLayout = null;
let dockGlassRecipient = null;
let wallpaperStarting = false;
let dockDesktopShown = false;
let displayRefreshTimer = null;
let displayRefreshBusy = false;
let deskHover = null;
const loginArgument = "--tangli-login";
const previewChoices = {
  weather: ["auto", "clear", "wind", "rain", "snow", "drizzle"],
  season: ["auto", "spring", "summer", "autumn", "winter"],
  time: timePreviews.map(([id]) => id),
  moon: ["auto", "crescent", "first", "full", "last", "waning"],
  music: ["auto", "show", "ring", "lotus", "heart", "double", "spiral"],
};
const previewPath = path.join(app.getPath("userData"), "scene-preview.json");
const previewState = readPreviewState();

function broadcast(channel, value) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, value);
  }
}

async function rhythmExe() {
  const dir = app.getPath("userData");
  const files = fs.promises;
  const source = await files.readFile(path.join(__dirname, "music-beat.cs"));
  const stamp = crypto.createHash("sha256").update(source).digest("hex").slice(0, 12);
  const exe = path.join(dir, "music-beat-" + stamp + ".exe");
  if (await files.access(exe).then(() => true, () => false)) return exe;
  await files.mkdir(dir, { recursive: true });
  const scratch = await files.mkdtemp(path.join(dir, "music-beat-build-"));
  const sourceCopy = path.join(scratch, "music-beat.cs");
  const compiled = path.join(scratch, "music-beat.exe");
  const csc = path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  try {
    await files.writeFile(sourceCopy, source);
    await promisify(execFile)(csc, ["/nologo", "/optimize+", "/target:exe", "/out:" + compiled, sourceCopy],
      { windowsHide: true, timeout: 30000 });
    try { await files.rename(compiled, exe); }
    catch (error) { await files.access(exe).catch(() => { throw error; }); }
  } finally {
    await Promise.all([sourceCopy, compiled].map((file) => files.rm(file, { force: true }).catch(() => {})));
    await files.rmdir(scratch).catch(() => {});
  }
  return exe;
}

function stopRhythmCapture() {
  if (rhythmRetry) { clearTimeout(rhythmRetry); rhythmRetry = null; }
  const proc = rhythmProc; rhythmProc = null;
  if (proc) { try { proc.kill(); } catch (_) { /* Already stopped. */ } }
  musicMonitor.resetAudio();
}

function retryRhythmCapture(delay) {
  if (!applicationQuitting && rhythmEnabled) {
    rhythmRetry = setTimeout(() => { rhythmRetry = null; startRhythmCapture(); }, delay);
  }
}

async function startRhythmCapture() {
  if (applicationQuitting || rhythmProc || rhythmRetry || rhythmBuild || !rhythmEnabled || process.platform !== "win32") return;
  const build = rhythmBuild = rhythmExe();
  try {
    const exe = await build;
    if (!applicationQuitting && rhythmEnabled) captureRhythm(exe);
  } catch (_) { retryRhythmCapture(15000); }
  finally { rhythmBuild = null; }
}

function captureRhythm(exe) {
  const tracker = createBeatTracker();
  const proc = spawn(exe, [String(process.pid)], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  rhythmProc = proc;
  let buffer = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    if (rhythmProc !== proc) return;
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1);
      const parts = line.split(/\s+/);
      if (parts.length !== 3) continue;
      const [time, full, low] = parts.map(Number);
      if (![time, full, low].every(Number.isFinite)) continue;
      const event = tracker.update(full, low, time);
      musicMonitor.updateAudio(event, time);
      publishMusicState();
      if (event && musicState.playing) broadcast("system-music-beat", event);
    }
  });
  proc.on("error", () => {});
  proc.on("close", (code) => {
    if (rhythmProc !== proc) return;
    rhythmProc = null;
    musicMonitor.resetAudio();
    publishMusicState();
    retryRhythmCapture(code === 2 ? 250 : 5000);
  });
}

function publishMusicState() {
  const next = musicMonitor.state();
  if (musicState.available === next.available && musicState.playing === next.playing) return;
  musicState = next;
  broadcast("system-music-state", musicState);
}

function updateMusicMedia(raw) {
  musicMonitor.updateMedia(raw, Date.now());
  publishMusicState();
}

function startMusicWatcher() {
  if (applicationQuitting || !rhythmEnabled || musicWatcher || musicRetry || process.platform !== "win32") return;
  let script;
  try { script = fs.readFileSync(path.join(__dirname, "media-watch.ps1"), "utf8"); }
  catch (_) { updateMusicMedia(null); return; }
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const proc = spawn(psExe(), ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  musicWatcher = proc;
  let buffer = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    if (musicWatcher !== proc) return;
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
      if (line === "0" || line === "1") updateMusicMedia(line === "1");
      else if (line === "unavailable") updateMusicMedia(null);
    }
  });
  proc.on("error", () => {});
  proc.on("close", () => {
    if (musicWatcher !== proc) return;
    musicWatcher = null;
    updateMusicMedia(null);
    if (!applicationQuitting && rhythmEnabled) {
      musicRetry = setTimeout(() => { musicRetry = null; startMusicWatcher(); }, 15000);
    }
  });
}

function stopMusicWatcher() {
  stopRhythmCapture();
  if (musicRetry) { clearTimeout(musicRetry); musicRetry = null; }
  const proc = musicWatcher;
  musicWatcher = null;
  if (proc) { try { proc.kill(); } catch (_) { /* Already stopped. */ } }
  updateMusicMedia(null);
}

function psExe() {
  return path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function scriptFile() {
  const source = fs.readFileSync(path.join(__dirname, "wallpaper.ps1"));
  const stamp = crypto.createHash("sha256").update(source).digest("hex").slice(0, 16);
  const dest = path.join(os.tmpdir(), "bitan-wallpaper-" + stamp + ".ps1");
  if (!fs.existsSync(dest)) {
    try { fs.writeFileSync(dest, source, { flag: "wx" }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  return dest;
}

function hwndOf(target) {
  const buf = target.getNativeWindowHandle();
  if (buf.length >= 8) return buf.readBigInt64LE(0).toString();
  return String(buf.readInt32LE(0));
}

function runPs(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(psExe(), [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy", "Bypass",
      "-File", scriptFile(),
      ...args,
    ], { windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d.toString("utf8"); });
    child.stderr.on("data", (d) => { err += d.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (code) => {
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || "";
      if (code !== 0 || line.startsWith("ERR")) reject(new Error((line || err || ("exit " + code)).trim()));
      else resolve(line);
    });
  });
}

function prefPath() {
  return path.join(app.getPath("userData"), "wallpaper.json");
}

function readPref() {
  try {
    return JSON.parse(fs.readFileSync(prefPath(), "utf8")).on === true;
  } catch (err) {
    return false;
  }
}

function writePref(on) {
  try {
    fs.mkdirSync(path.dirname(prefPath()), { recursive: true });
    fs.writeFileSync(prefPath(), JSON.stringify({ on: !!on }));
  } catch (err) { /* ignore */ }
}

function readPreviewState() {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(previewPath, "utf8")); }
  catch { /* Existing profiles may have no saved overrides. */ }
  return Object.fromEntries(Object.entries(previewChoices).map(([key, values]) =>
    [key, values.includes(saved?.[key]) ? saved[key] : "auto"]));
}

let cachedAppIcon = null;
function appIcon() {
  if (!cachedAppIcon) {
    // Read through Electron's asar-aware filesystem, including in portable builds.
    cachedAppIcon = nativeImage.createFromBuffer(fs.readFileSync(path.join(__dirname, "assets", "tangli-icon.png")));
    if (cachedAppIcon.isEmpty()) throw new Error("塘里应用图标加载失败");
  }
  return cachedAppIcon;
}

function makeIcon() {
  return appIcon().resize({ width: 32, height: 32, quality: "best" });
}

function refreshTrayMenu() {
  if (!tray) return;
  const on = wallpaperOn;
  const dockState = dockTools?.state();
  const login = loginMenuItem();
  const updateLabel = updatePhase === "checking" ? "正在检查更新…" :
    updatePhase === "downloading" ? `正在下载更新 ${updatePercent}%` :
    updatePhase === "installing" ? "正在启动更新…" :
    updatePhase === "ready" || updatePhase === "confirming" ? `安装更新 v${updateDownload.version}…` : "检查更新…";
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: on ? "恢复窗口" : "铺到桌面", click: () => toggleWallpaper() },
    ...(login ? [login] : []),
    ...(dockState ? [
      { type: "checkbox", label: "启用塘里 Dock", checked: dockState.settings.enabled, click: (item) => {
        try { dockTools.setEnabled(item.checked); }
        catch (error) { dockTools.report(error); balloon(error.message); refreshTrayMenu(); }
      } },
      { label: "Dock 设置", click: () => dockTools.showSettings() },
      { label: "全盘搜索", click: () => dockTools.showSearch() },
      ...(dockState.takeover ? [{ label: "恢复 Windows 任务栏", click: () => {
        try { dockTools.restoreTaskbar(); }
        catch (error) { dockTools.report(error); balloon(error.message); }
      } }] : []),
      { type: "separator" },
    ] : []),
    { label: updateLabel, enabled: !["checking", "downloading", "prompting", "confirming", "installing"].includes(updatePhase), click: () => checkUpdates(true) },
    { label: `当前版本 ${app.getVersion()} · 更新说明`, click: () => showInstalledUpdateNotes().catch(logWallpaperError) },
    { type: "separator" },
    { label: "退出", click: () => app.quit() },
  ]));
}

function ensureTray() {
  if (tray && !tray.isDestroyed()) return;
  try {
    tray = new Tray(makeIcon());
    tray.setToolTip("塘里 · 单击打开窗口，右键查看菜单");
    const back = () => {
      if (wallpaperOn) toggleWallpaper();
      else if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    };
    tray.on("click", back);
    refreshTrayMenu();
  } catch (error) { tray = null; logWallpaperError(error); }
}

function destroyTray() {
  if (!tray) return;
  tray.destroy();
  tray = null;
}

function setUpdatePhase(phase, percent = 0) {
  updatePhase = phase;
  updatePercent = percent;
  refreshTrayMenu();
}

function portableExecutable() {
  const file = process.env.PORTABLE_EXECUTABLE_FILE;
  if (!app.isPackaged || process.platform !== "win32" || !file || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== ".exe") return null;
  try { return fs.statSync(file).isFile() ? path.resolve(file) : null; } catch (_) { return null; }
}

function loginMenuItem() {
  if (localPreview || !app.isPackaged || process.platform !== "win32") return null;
  const executable = process.env.PORTABLE_EXECUTABLE_FILE ? portableExecutable() : process.execPath;
  if (!executable) return null;
  // Electron 33 uses this path verbatim when building the Windows Run command.
  const options = { path: `"${executable}"`, args: [loginArgument] };
  const name = "TangliDesktopPond";
  const isEnabled = () => app.getLoginItemSettings(options).launchItems.some((item) =>
    item.name === name && item.scope === "user" && item.enabled);
  return {
    type: "checkbox", label: "开机自启并铺到桌面", checked: isEnabled(), click: (item) => {
      try {
        app.setLoginItemSettings({ ...options, name, openAtLogin: item.checked, enabled: item.checked });
        if (isEnabled() !== item.checked) throw new Error("Windows 未应用开机自启设置");
      } catch (error) {
        logWallpaperError(error);
        balloon("开机自启设置失败，请重试。");
      }
      refreshTrayMenu();
    },
  };
}

async function message(options) {
  return dialog.showMessageBox({ title: "塘里", ...options });
}

function markUpdateReady() {
  const argument = process.argv.find((value) => /^--tangli-update-ready=[a-f0-9]{32}$/.test(value));
  if (!argument) return;
  const token = argument.slice(argument.indexOf("=") + 1);
  try { fs.writeFileSync(path.join(os.tmpdir(), `tangli-update-ready-${token}.ok`), "ready", { flag: "wx" }); } catch (_) { /* The updater retains the backup if confirmation fails. */ }
}

function updateReadyToken() {
  const argument = process.argv.find((value) => /^--tangli-update-ready=[a-f0-9]{32}$/.test(value));
  return argument ? argument.slice(argument.indexOf("=") + 1) : null;
}

function programsDirectory() {
  if (process.env.TANGLI_TEST_MODE === "1" && process.env.TANGLI_TEST_PROGRAMS && path.isAbsolute(process.env.TANGLI_TEST_PROGRAMS)) {
    return path.resolve(process.env.TANGLI_TEST_PROGRAMS);
  }
  const result = spawnSync(psExe(), ["-NoProfile", "-NonInteractive", "-Command",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Environment]::GetFolderPath("Programs")'],
  { windowsHide: true, encoding: "utf8", timeout: 8000 });
  const directory = String(result.stdout || "").trim();
  if (result.status !== 0 || !path.isAbsolute(directory)) throw new Error("无法定位开始菜单目录");
  return directory;
}

function ensureUpdatedPortableShortcut() {
  const executable = portableExecutable();
  if (!executable || !updateReadyToken()) return;
  if (fs.existsSync(path.join(path.dirname(executable), "tangli-install.marker"))) return;
  try {
    const directory = programsDirectory();
    const shortcut = path.join(directory, "塘里 - 便携版.lnk");
    // Never replace an existing shortcut. The previous portable filename is
    // updated in place, so a shortcut already pointing to it remains valid.
    if (fs.existsSync(shortcut)) return;
    fs.mkdirSync(directory, { recursive: true });
    if (!shell.writeShortcutLink(shortcut, "create", { target: executable, cwd: path.dirname(executable),
      description: "塘里桌面池塘（便携版）", icon: executable, iconIndex: 0 })) throw new Error("无法创建开始菜单快捷方式");
  } catch (error) { logWallpaperError(error); }
}

async function installDownloadedUpdate() {
  if (!updateDownload || updatePhase !== "ready") return;
  setUpdatePhase("installing");
  const target = portableExecutable();
  if (!target) {
    setUpdatePhase("ready");
    await message({ type: "info", message: "当前运行方式不支持替换程序", detail: "请打开发行页面下载 Windows 便携版。", buttons: ["打开下载页面", "取消"], cancelId: 1 }).then((answer) => {
      if (answer.response === 0 && updateRelease) return shell.openExternal(updateRelease.releaseURL);
    });
    return;
  }
  try {
    // Test the actual destination directory before closing the application.
    const probe = path.join(path.dirname(target), `.tangli-write-${crypto.randomBytes(12).toString("hex")}`);
    const handle = await fs.promises.open(probe, "wx");
    await handle.close();
    await fs.promises.unlink(probe);
    const helper = path.join(updateDownload.dir, "portable-update.ps1");
    await fs.promises.copyFile(path.join(__dirname, "portable-update.ps1"), helper);
    const token = crypto.randomBytes(16).toString("hex");
    const handoff = path.join(updateDownload.dir, `handoff-${token}.txt`);
    const cancel = path.join(updateDownload.dir, `cancel-${token}.txt`);
    const commit = path.join(updateDownload.dir, `commit-${token}.txt`);
    const launch = createUpdaterLaunch(psExe(), helper, {
      ParentId: process.pid, Source: updateDownload.file, Target: target,
      Sha256: updateDownload.sha256, ReadyToken: token, HandoffFile: handoff, CancelFile: cancel, CommitFile: commit,
      StatusFile: path.join(app.getPath("userData"), "update-status.json"),
    });
    // Retain the helper's diagnostics if Windows rejects its startup.
    const log = fs.openSync(path.join(app.getPath("userData"), "update-helper.log"), "w");
    let child;
    try {
      child = spawn(launch.executable, launch.args, { detached: true, windowsHide: true,
        windowsVerbatimArguments: true, cwd: app.getPath("userData"), env: launch.env, stdio: ["ignore", log, log] });
    } finally { fs.closeSync(log); }
    await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    try {
      await waitForUpdaterHandoff(child, handoff, token);
      await fs.promises.writeFile(commit, token, { encoding: "ascii", flag: "wx" });
    }
    catch (error) {
      await fs.promises.writeFile(cancel, token, "ascii").catch(() => {});
      try { child.kill(); } catch (_) {}
      throw error;
    }
    child.unref();
    app.quit();
  } catch (error) {
    setUpdatePhase("ready");
    const answer = await message({ type: "error", message: "更新助手未能启动",
      detail: `当前版本仍在运行。可以稍后重试，或手动下载安装包。\n${error.message}\n日志：${path.join(app.getPath("userData"), "update-helper.log")}`,
      buttons: updateRelease ? ["打开下载页面", "稍后"] : ["知道了"], cancelId: updateRelease ? 1 : 0 });
    if (answer.response === 0 && updateRelease) await shell.openExternal(updateRelease.releaseURL);
  }
}

async function offerInstall() {
  if (!updateDownload) return;
  const release = updateRelease?.version === updateDownload.version ? updateRelease : null;
  setUpdatePhase("confirming");
  const answer = await message({ type: "info", message: `塘里 v${updateDownload.version} 已下载`,
    detail: updatePromptDetail(release?.notes, "更新包已完成校验。重启后会更新当前程序，并保留池塘设置。"),
    buttons: ["立即重启并更新", "稍后", ...(release ? ["查看完整说明"] : [])], defaultId: 0, cancelId: 1 });
  setUpdatePhase("ready");
  if (answer.response === 0) await installDownloadedUpdate();
  else if (answer.response === 2 && release) await shell.openExternal(release.releaseURL);
}

function updatePromptDetail(notes, instructions) {
  const lines = (notes || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (/^#\s+塘里\s+v\d+\.\d+\.\d+$/i.test(lines[0] || "")) lines.shift();
  const bullets = lines.filter((line) => /^[-*+]\s+/.test(line));
  const changes = (bullets.length ? bullets : lines).map((line) => line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "• ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .trim()).filter(Boolean);
  const excerpt = [...changes.slice(0, 5).join("\n")];
  const text = excerpt.length > 420 || changes.length > 5
    ? excerpt.slice(0, 420).join("").trimEnd() + "…" : excerpt.join("");
  return [text ? `本次更新\n${text}` : "", instructions].filter(Boolean).join("\n\n");
}

async function showInstalledUpdateNotes(upToDate = false) {
  const version = app.getVersion();
  if (installedUpdateNotes === undefined) {
    try { installedUpdateNotes = fs.readFileSync(path.join(__dirname, "docs", "releases", `v${version}.md`), "utf8"); }
    catch { installedUpdateNotes = ""; }
  }
  const answer = await message({ type: "info", message: upToDate ? "当前已是最新版本" : `塘里 v${version} 更新说明`,
    detail: updatePromptDetail(installedUpdateNotes, upToDate ? `当前版本：${version}` : ""),
    buttons: ["知道了", "查看完整说明"], defaultId: 0, cancelId: 0 });
  if (answer.response === 1) {
    const { repository } = require("./update-channel.json");
    await shell.openExternal(`${repository}/releases/tag/v${version}`);
  }
}

async function checkUpdates(interactive = false) {
  if (localPreview) {
    if (interactive) await dialog.showMessageBox({ message: "本地验收版使用独立数据，暂不检查正式版更新。" });
    return;
  }
  if (updatePhase === "ready") { if (interactive) await offerInstall(); return; }
  if (["prompting", "confirming"].includes(updatePhase)) return;
  if (["checking", "downloading", "installing"].includes(updatePhase)) {
    if (interactive) await message({ type: "info", message: updatePhase === "checking" ? "正在检查更新" :
      updatePhase === "installing" ? "正在启动更新，请稍候" : `正在下载更新（${updatePercent}%）`, buttons: ["知道了"] });
    return;
  }
  setUpdatePhase("checking");
  let downloading = false;
  try {
    const release = await checkForUpdate((url, options) => net.fetch(url, options), app.getVersion());
    if (!release) {
      setUpdatePhase("idle");
      if (interactive) await showInstalledUpdateNotes(true);
      return;
    }
    updateRelease = release;
    setUpdatePhase("available");
    if (!interactive && lastNotifiedUpdate === release.version) return;
    lastNotifiedUpdate = release.version;
    const portable = portableExecutable();
    setUpdatePhase("prompting");
    const answer = await message({ type: "info", message: `发现新版本 v${release.version}`,
      detail: updatePromptDetail(release.notes, portable ? "下载完成后，可选择重启并更新。" : "可以打开发行页面，查看说明并下载新版。"),
      buttons: portable ? ["下载更新", "稍后", "查看完整说明"] : ["打开下载页面", "稍后"],
      defaultId: 0, cancelId: 1 });
    if (portable && answer.response === 2) {
      setUpdatePhase("available");
      await shell.openExternal(release.releaseURL);
      return;
    }
    if (answer.response !== 0) { setUpdatePhase("available"); return; }
    if (!portable) { setUpdatePhase("available"); await shell.openExternal(release.releaseURL); return; }
    downloading = true;
    setUpdatePhase("downloading");
    balloon("正在下载更新，右键托盘图标可以查看进度。");
    updateDownload = await downloadUpdate((url, options) => net.fetch(url, options), release, {
      onProgress: (percent) => setUpdatePhase("downloading", percent),
    });
    setUpdatePhase("ready");
    await offerInstall();
  } catch (error) {
    setUpdatePhase("idle");
    if (interactive || downloading) await message({ type: "error", message: "更新未完成", detail: `原程序没有改变。请检查网络后重试。\n${error.message}`, buttons: ["知道了"] });
  }
}

function parseOk(line) {
  const out = {};
  String(line).replace(/\b([a-zA-Z]+)=(-?\d+)/g, (_, key, value) => {
    out[key] = value;
    return _;
  });
  return out;
}

function sendState() {
  broadcast("wallpaper-state", wallpaperOn);
  syncDockGlass();
}

function dockGlassFor(entry) {
  if (!wallpaperOn || !entry || dockGlassLayout?.displayId !== entry.id) return null;
  const { x, y, width, height, radius } = dockGlassLayout;
  return { x: x - entry.bounds.x, y: y - entry.bounds.y, width, height, radius };
}

function syncDockGlass() {
  const entry = dockGlassLayout && wallpaperWindows.get(dockGlassLayout.displayId);
  const layout = dockGlassFor(entry);
  const recipient = layout && !entry.window.isDestroyed() ? entry.window.webContents : null;
  if (dockGlassRecipient !== recipient && dockGlassRecipient && !dockGlassRecipient.isDestroyed()) {
    dockGlassRecipient.send("wallpaper:dock-glass", null);
  }
  dockGlassRecipient = recipient;
  if (recipient) recipient.send("wallpaper:dock-glass", layout);
}

function registerWallpaperHotkey() {
  if (globalShortcut.isRegistered("F11")) return true;
  try {
    return globalShortcut.register("F11", () => {
      if (wallpaperOn) toggleWallpaper();
    });
  } catch (err) { logWallpaperError(err); return false; }
}

function unregisterWallpaperHotkey() {
  if (globalShortcut.isRegistered("F11")) globalShortcut.unregister("F11");
}

function logWallpaperError(err) {
  try {
    fs.writeFileSync(path.join(app.getPath("userData"), "wallpaper-error.log"), new Date().toISOString() + "\n" + String(err && err.stack || err));
  } catch (e) { /* ignore */ }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUnmaximize() {
  if (win.isFullScreen()) {
    await Promise.race([
      new Promise((resolve) => {
        win.once("leave-full-screen", resolve);
        win.setFullScreen(false);
      }),
      delay(800),
    ]);
  }
  if (win.isMaximized()) {
    await Promise.race([
      new Promise((resolve) => {
        win.once("unmaximize", resolve);
        win.unmaximize();
      }),
      delay(800),
    ]);
  }
}

function balloon(content) {
  if (!tray) return;
  tray.displayBalloon({ title: "塘里", content });
}

let deskProc = null;
let deskBuf = "";
let deskRetry = null;
let deskFailures = 0;

const DESK_BOOT = `window.__desk=function(type,x,y,b){
  if(type==="leave"){
    var pond=document.getElementById("pond");
    if(pond) pond.dispatchEvent(new PointerEvent("pointerleave",{bubbles:true}));
    return;
  }
  var el=document.elementFromPoint(x,y);
  if(!el) return;
  var base={bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,button:b,view:window};
  if(type==="tap"){
    if(el.id!=="pond") return;
    window.__desk("down",x,y,0);
    window.__desk("up",x,y,0);
    return;
  }
  if(type==="cancel"){
    window.dispatchEvent(new PointerEvent("pointercancel",base));
    return;
  }
  if(type==="move"){
    el.dispatchEvent(new PointerEvent("pointermove",Object.assign({},base,{buttons:0})));
    el.dispatchEvent(new MouseEvent("mousemove",Object.assign({},base,{buttons:0})));
    return;
  }
  if(type==="down"){
    var down=Object.assign({},base,{buttons:b===2?2:1});
    el.dispatchEvent(new PointerEvent("pointerdown",down));
    el.dispatchEvent(new MouseEvent("mousedown",down));
    return;
  }
  if(type==="up"){
    el.dispatchEvent(new PointerEvent("pointerup",base));
    el.dispatchEvent(new MouseEvent("mouseup",base));
    if(b===2) el.dispatchEvent(new MouseEvent("contextmenu",base));
    else el.dispatchEvent(new MouseEvent("click",base));
    return;
  }
  if(type==="wheel"){
    if(!el.dispatchEvent(new WheelEvent("wheel",Object.assign({},base,{deltaY:b})))) return;
    // A synthetic wheel event does not perform Chromium's default scroll.
    for(var target=el;target;target=target.parentElement){
      var style=getComputedStyle(target);
      if(!/^(auto|scroll)$/.test(style.overflowY)) continue;
      var before=target.scrollTop;
      target.scrollTop+=b;
      if(target.scrollTop!==before || style.overscrollBehaviorY!=="auto") break;
    }
  }
};
undefined;`;

function installDeskClient(target = win) {
  if (!target || target.isDestroyed()) return Promise.resolve();
  if (deskProc) target.webContents.send("wallpaper:track-controls", true);
  return target.webContents.executeJavaScript(DESK_BOOT).catch(() => {});
}

function hookExe() {
  const dir = app.getPath("userData");
  fs.mkdirSync(dir, { recursive: true });
  const source = fs.readFileSync(path.join(__dirname, "desk-input.cs"));
  const stamp = crypto.createHash("sha256").update(source).digest("hex").slice(0, 16);
  const exe = path.join(dir, "desk-input-" + stamp + ".exe");
  if (fs.existsSync(exe)) return exe;
  // Compile a new filename so a previous version's running hook never locks
  // the executable needed by an update.
  const tempBase = path.join(dir, "desk-input-build-" + stamp + "-" + process.pid);
  const srcCopy = tempBase + ".cs", tempExe = tempBase + ".exe";
  fs.writeFileSync(srcCopy, source);
  const csc = path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  try {
    const result = spawnSync(csc, ["/nologo", "/optimize+", "/out:" + tempExe, srcCopy], { windowsHide: true, timeout: 30000 });
    if (result.status !== 0) throw new Error(((result.stdout && result.stdout.toString()) || "") + ((result.stderr && result.stderr.toString()) || "") || "编译桌面点击助手失败");
    try { fs.renameSync(tempExe, exe); }
    catch (error) { if (!fs.existsSync(exe)) throw error; }
  } finally {
    try { fs.unlinkSync(srcCopy); } catch (_) { /* Only our temporary build files are removed. */ }
    try { fs.unlinkSync(tempExe); } catch (_) { /* The file was renamed or never created. */ }
  }
  return exe;
}

function stopDeskInput() {
  if (deskRetry) { clearTimeout(deskRetry); deskRetry = null; }
  const proc = deskProc;
  deskProc = null;
  deskBuf = "";
  deskHover = null;
  for (const entry of wallpaperWindows.values()) {
    if (!entry.window.isDestroyed()) entry.window.webContents.send("wallpaper:track-controls", false);
  }
  if (!proc) return;
  try { proc.kill(); } catch (err) { /* ignore */ }
}

function sendDeskRegions() {
  if (!deskProc?.stdin.writable) return;
  const regions = [];
  for (const { rect, controlRegions = [] } of wallpaperWindows.values()) {
    for (const [l, t, r, b] of controlRegions) {
      regions.push([Math.floor(rect.x + l * rect.width), Math.floor(rect.y + t * rect.height),
        Math.ceil(rect.x + r * rect.width), Math.ceil(rect.y + b * rect.height)].join(","));
    }
  }
  deskProc.stdin.write(regions.join(";") + "\n");
}

ipcMain.on("wallpaper:control-regions", (event, regions) => {
  if (!fromPond(event) || !Array.isArray(regions) || regions.length > 32 ||
      !regions.every(r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite))) return;
  const entry = [...wallpaperWindows.values()].find(e => !e.window.isDestroyed() && e.window.webContents === event.sender);
  if (!entry) return;
  entry.controlRegions = regions;
  sendDeskRegions();
});

function retryDeskInput(error) {
  if (error) logWallpaperError(error);
  if (!wallpaperOn || deskRetry) return;
  const wait = Math.min(30000, 2000 * (1 + deskFailures++));
  deskRetry = setTimeout(() => { deskRetry = null; if (wallpaperOn) startDeskInput(); }, wait);
}

function deskSend(entry, type, x, y, extra) {
  if (!entry || !entry.window || entry.window.isDestroyed()) return;
  const target = entry.window;
  const js = "window.__desk&&window.__desk(" + JSON.stringify(type) + "," + Number(x) + "*innerWidth," + Number(y) + "*innerHeight," + (extra | 0) + ")";
  if (type !== "move") {
    target.webContents.executeJavaScript(js).catch(() => {});
    return;
  }
  entry.movePending = js;
  if (entry.moveBusy) return;
  const run = () => {
    if (!entry.movePending || target.isDestroyed()) {
      entry.moveBusy = false;
      return;
    }
    const code = entry.movePending;
    entry.movePending = null;
    entry.moveBusy = true;
    target.webContents.executeJavaScript(code).catch(() => {}).then(run);
  };
  run();
}

function onDeskLine(line) {
  const parts = String(line).trim().split(/\s+/);
  if (!parts[0]) return;
  if (parts[0] === "ready") { deskFailures = 0; return; }
  if (parts[0] === "origin") return;
  if (parts[0] === "leave") {
    if (deskHover) { deskHover.movePending = null; deskSend(deskHover, "leave", 0, 0, 0); deskHover = null; }
    return;
  }
  const sx = Number(parts[1]), sy = Number(parts[2]);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
  const entry = targetAt([...wallpaperWindows.values()], sx, sy);
  if (entry !== deskHover) {
    if (deskHover) { deskHover.movePending = null; deskSend(deskHover, "leave", 0, 0, 0); }
    deskHover = entry;
  }
  if (!entry) return;
  // WorkerW clicks can be consumed by our mouse hook without moving focus.
  if (parts[0] === "down" || parts[0] === "tap") dockTools?.dismissSurfaces();
  const [x, y] = normalizedPoint(entry.rect, sx, sy);
  if (parts[0] === "wheel") {
    const delta = Number(parts[3]) || 0;
    deskSend(entry, "wheel", x, y, delta > 0 ? -80 : 80);
    return;
  }
  deskSend(entry, parts[0], x, y, Number(parts[3]) || 0);
}

function startDeskInput() {
  stopDeskInput();
  try {
    const exe = hookExe();
    const entries = [...wallpaperWindows.values()].filter((entry) => !entry.window.isDestroyed());
    if (!entries.length) return;
    const screens = entries.map(({ window, rect }) => [hwndOf(window), rect.x, rect.y, rect.width, rect.height].join(",")).join(";");
    const proc = spawn(exe, [hwndOf(entries[0].window), String(process.pid), screens], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    deskProc = proc;
    proc.stdin.on("error", () => {}); // The helper can exit while a resize is in flight.
    sendDeskRegions();
    for (const entry of entries) entry.window.webContents.send("wallpaper:track-controls", true);
    let errorOutput = "";
    proc.stderr.on("data", (chunk) => { errorOutput = (errorOutput + chunk.toString("utf8")).slice(-4000); });
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      if (deskProc !== proc) return;
      deskBuf += chunk;
      let idx;
      while ((idx = deskBuf.indexOf("\n")) >= 0) {
        const line = deskBuf.slice(0, idx);
        deskBuf = deskBuf.slice(idx + 1);
        onDeskLine(line);
      }
    });
    proc.on("error", (error) => { if (deskProc === proc) { deskProc = null; retryDeskInput(error); } });
    proc.on("exit", (code) => { if (deskProc === proc) {
      deskProc = null;
      retryDeskInput(new Error("桌面交互助手已退出 (" + code + ") " + errorOutput));
    } });
  } catch (err) {
    retryDeskInput(err);
  }
}

async function getWallpaperDisplays() {
  const line = await runPs(["-Action", "monitors"]);
  if (!line.startsWith("OK displays=")) throw new Error("Cannot enumerate Windows monitors: " + line);
  const monitors = line.slice("OK displays=".length).split(";").map((part) => {
    const [x, y, width, height] = part.split(",").map(Number);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error("Invalid monitor bounds");
    return { x, y, width, height };
  });
  const displays = matchDisplays(screen.getAllDisplays(), monitors, (point) => screen.dipToScreenPoint(point));
  const primary = screen.getPrimaryDisplay().id;
  displays.sort((a, b) => (a.id === primary ? -1 : 0) - (b.id === primary ? -1 : 0));
  return displays;
}

function positionArgs(rect) {
  return ["-Left", String(rect.x), "-Top", String(rect.y), "-Width", String(rect.width), "-Height", String(rect.height)];
}

function actualRect(info) {
  return { x: Number(info.x), y: Number(info.y), width: Number(info.w), height: Number(info.h) };
}

function checkPosition(actual, expected) {
  if (["x", "y", "width", "height"].some((key) => !Number.isFinite(actual[key]) || Math.abs(actual[key] - expected[key]) > 2)) {
    throw new Error("Desktop window does not cover its monitor: " + JSON.stringify({ actual, expected }));
  }
}

async function attachWallpaperWindow(target, display) {
  const line = await runPs(["-Action", "attach", "-Hwnd", hwndOf(target), ...positionArgs(display.rect)]);
  const info = parseOk(line);
  if (info.style == null || info.ex == null) throw new Error("Missing desktop window style: " + line);
  const entry = { id: display.id, window: target, style: info.style, ex: info.ex, rect: actualRect(info), bounds: display.bounds };
  try { checkPosition(entry.rect, display.rect); }
  catch (error) { await detachWallpaperWindow(entry); throw error; }
  wallpaperWindows.set(display.id, entry);
  await installDeskClient(target);
  target.webContents.executeJavaScript("window.dispatchEvent(new Event('resize'))").catch(() => {});
  return entry;
}

async function detachWallpaperWindow(entry) {
  if (!entry || !entry.window || entry.window.isDestroyed()) return;
  await runPs(["-Action", "detach", "-Hwnd", hwndOf(entry.window), "-Style", String(entry.style), "-Ex", String(entry.ex), "-NoRestore"]);
}

async function createWallpaperWindow(display) {
  const target = new BrowserWindow({
    ...display.bounds, frame: false, show: false, skipTaskbar: true, focusable: false,
    backgroundColor: "#4fc2b4", autoHideMenuBar: true, icon: appIcon(),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true,
      nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  target.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await target.loadFile(path.join(__dirname, "web", "index.html"));
    target.webContents.on("did-finish-load", () => installDeskClient(target));
    await attachWallpaperWindow(target, display);
    // Native ShowWindow alone does not update Chromium's own window lifecycle.
    // Explicitly show each additional renderer, then restore desktop z-order.
    target.showInactive();
    await moveWallpaperWindow(wallpaperWindows.get(display.id), display);
    return target;
  } catch (error) {
    if (!target.isDestroyed()) target.destroy();
    throw error;
  }
}

async function moveWallpaperWindow(entry, display) {
  const info = parseOk(await runPs(["-Action", "move", "-Hwnd", hwndOf(entry.window), ...positionArgs(display.rect)]));
  const rect = actualRect(info);
  checkPosition(rect, display.rect);
  entry.rect = rect;
  entry.bounds = display.bounds;
  entry.window.webContents.executeJavaScript("window.dispatchEvent(new Event('resize'))").catch(() => {});
}

async function clearWallpaperWindows() {
  const entries = [...wallpaperWindows.values()];
  wallpaperWindows.clear();
  syncDockGlass();
  for (const entry of entries) {
    try { await detachWallpaperWindow(entry); } catch (error) { logWallpaperError(error); }
    if (entry.window !== win && !entry.window.isDestroyed()) entry.window.destroy();
  }
}

async function enterWallpaper(atLogin) {
  savedBounds = win.getNormalBounds();
  savedMaximized = win.isMaximized() || win.isFullScreen();
  savedMinimumSize = win.getMinimumSize();
  await waitUnmaximize();
  // A smaller external or laptop display must not inherit the normal window's
  // minimum size. Restore it when leaving desktop mode.
  win.setMinimumSize(1, 1);
  win.setSkipTaskbar(true);
  win.setAlwaysOnTop(false);
  win.setMenuBarVisibility(false);
  wallpaperStarting = true;
  try {
    const displays = await getWallpaperDisplays();
    if (!displays.length) throw new Error("No displays available");
    win.setBounds(displays[0].bounds);
    for (let attempt = 0; ; attempt++) {
      try {
        await attachWallpaperWindow(win, displays[0]);
        break;
      } catch (error) {
        if (error.message !== "ERR no-host" || attempt >= (atLogin ? 5 : 2)) throw error;
        await delay(1000);
        if (applicationQuitting || !win || win.isDestroyed()) return;
      }
    }
    for (const display of displays.slice(1)) await createWallpaperWindow(display);
    win.showInactive();
    await moveWallpaperWindow(wallpaperWindows.get(displays[0].id), displays[0]);
    wallpaperOn = true;
    detachDone = false;
    writePref(true);
    ensureTray();
    refreshTrayMenu();
    const canRestoreWithF11 = registerWallpaperHotkey();
    sendState();
    startDeskInput();
    const message = canRestoreWithF11 ? "已铺到桌面，按 F11 或点击托盘图标可恢复窗口。" :
      "已铺到桌面。全局 F11 不可用，点击塘里托盘图标可恢复窗口。";
    broadcast("wallpaper:notice", message);
    balloon(message);
  } catch (error) {
    await clearWallpaperWindows();
    if (savedMinimumSize && win && !win.isDestroyed()) win.setMinimumSize(...savedMinimumSize);
    throw error;
  } finally { wallpaperStarting = false; }
}

async function refreshWallpaperDisplays() {
  // A display can be connected while the initial windows are still attaching.
  // Keep the notification until that transaction has finished.
  if (wallpaperStarting) { scheduleDisplayRefresh(); return; }
  if (!wallpaperOn || toggleBusy || displayRefreshBusy) { if (wallpaperOn) scheduleDisplayRefresh(); return; }
  displayRefreshBusy = true;
  stopDeskInput();
  try {
    const displays = await getWallpaperDisplays();
    if (!displays.length) throw new Error("No displays available");
    const primary = displays[0];
    let mainEntry = [...wallpaperWindows.values()].find((entry) => entry.window === win);
    if (!mainEntry) throw new Error("Main desktop window is missing");
    if (mainEntry.id !== primary.id) {
      const displaced = wallpaperWindows.get(primary.id);
      if (displaced) {
        wallpaperWindows.delete(primary.id);
        await detachWallpaperWindow(displaced);
        if (!displaced.window.isDestroyed()) displaced.window.destroy();
      }
      wallpaperWindows.delete(mainEntry.id);
      mainEntry.id = primary.id;
      wallpaperWindows.set(primary.id, mainEntry);
    }
    const wanted = new Set(displays.map((display) => display.id));
    for (const [id, entry] of wallpaperWindows) {
      if (wanted.has(id)) continue;
      wallpaperWindows.delete(id);
      try { await detachWallpaperWindow(entry); } finally { if (!entry.window.isDestroyed()) entry.window.destroy(); }
    }
    for (const display of displays) {
      const entry = wallpaperWindows.get(display.id);
      if (!entry) await createWallpaperWindow(display);
      else if (["x", "y", "width", "height"].some((key) => entry.rect[key] !== display.rect[key] || entry.bounds[key] !== display.bounds[key])) {
        await moveWallpaperWindow(entry, display);
      }
    }
  } catch (error) {
    logWallpaperError(error);
    await leaveSpecial();
    balloon("显示器布局更新失败，已恢复窗口；可以按 F11 重试。");
  } finally {
    displayRefreshBusy = false;
    if (wallpaperOn) { syncDockGlass(); startDeskInput(); }
  }
}

function scheduleDisplayRefresh() {
  if (displayRefreshTimer) clearTimeout(displayRefreshTimer);
  displayRefreshTimer = setTimeout(() => { displayRefreshTimer = null; refreshWallpaperDisplays(); }, 350);
}

function detachSync() {
  stopDeskInput();
  if (displayRefreshTimer) { clearTimeout(displayRefreshTimer); displayRefreshTimer = null; }
  if (detachDone || !wallpaperWindows.size) return;
  detachDone = true;
  wallpaperOn = false;
  for (const entry of wallpaperWindows.values()) {
    if (entry.window.isDestroyed()) continue;
    spawnSync(psExe(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptFile(),
      "-Action", "detach", "-Hwnd", hwndOf(entry.window), "-Style", String(entry.style), "-Ex", String(entry.ex), "-NoRestore"],
    { windowsHide: true, timeout: 8000 });
    if (entry.window !== win && !entry.window.isDestroyed()) entry.window.destroy();
  }
  wallpaperWindows.clear();
}

async function leaveSpecial(savePreference = true, activate = true) {
  dockDesktopShown = false;
  stopDeskInput();
  unregisterWallpaperHotkey();
  if (displayRefreshTimer) { clearTimeout(displayRefreshTimer); displayRefreshTimer = null; }
  try {
    if (wallpaperOn || wallpaperWindows.size) {
      wallpaperOn = false;
      detachDone = true;
      await clearWallpaperWindows();
    }
  } finally {
    wallpaperOn = false;
    detachDone = false;
    if (win && !win.isDestroyed()) {
      win.setSkipTaskbar(false);
      win.setMenuBarVisibility(false);
      if (savedMinimumSize) win.setMinimumSize(...savedMinimumSize);
      if (savedBounds) win.setBounds(savedBounds);
      if (savedMaximized) win.maximize();
      if (activate) { win.show(); win.focus(); }
      else win.showInactive();
      sendState();
    }
    refreshTrayMenu();
    savedMinimumSize = null;
    if (savePreference) writePref(false);
  }
}

async function toggleWallpaper(atLogin = false) {
  if (toggleBusy || !win || win.isDestroyed()) return { on: wallpaperOn };
  toggleBusy = true;
  try {
    while (displayRefreshBusy) await delay(50);
    if (wallpaperOn) {
      await leaveSpecial();
    } else {
      broadcast("wallpaper:notice", "正在将鱼塘铺到桌面…");
      try {
        await enterWallpaper(atLogin);
      } catch (err) {
        logWallpaperError(err);
        if (applicationQuitting || !win || win.isDestroyed()) return { on: false };
        await leaveSpecial(false, !atLogin);
        const reason = /ERR no-host/.test(err.message) ? "Windows 桌面尚未就绪" :
          /host-coverage|monitor|display|ERR bounds/i.test(err.message) ? "未能匹配显示器和桌面范围" :
          "Windows 未完成桌面挂载";
        const message = reason + "，已恢复窗口。可按 F11 重试，详情见 wallpaper-error.log。";
        broadcast("wallpaper:notice", message);
        balloon(message);
      }
    }
    return { on: wallpaperOn };
  } finally {
    setTimeout(() => { toggleBusy = false; }, 350);
  }
}

async function showDockDesktop(request) {
  while (toggleBusy && !applicationQuitting) await delay(50);
  if (applicationQuitting) return;
  if (!wallpaperOn) return request("toggle");
  const show = !dockDesktopShown;
  await request(show ? "minimize" : "restore");
  dockDesktopShown = show && wallpaperOn;
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1280, workArea.width),
    height: Math.min(800, workArea.height),
    minWidth: Math.min(360, workArea.width),
    minHeight: Math.min(320, workArea.height),
    title: "塘里",
    icon: appIcon(),
    backgroundColor: "#4fc2b4",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  win.webContents.setBackgroundThrottling(false);
  win.webContents.on("did-finish-load", () => { installDeskClient(); });

  win.once("ready-to-show", () => {
    const atLogin = process.platform === "win32" && process.argv.includes(loginArgument);
    let restoringWallpaper;
    if (atLogin) {
      restoringWallpaper = toggleWallpaper(true);
    } else if (readPref()) {
      win.show();
      restoringWallpaper = toggleWallpaper();
    } else {
      win.maximize();
      win.show();
    }
    if (updateReadyToken()) {
      // Older updaters started the portable launcher hidden. Explicitly show
      // the new interactive window and add a searchable, non-destructive link.
      if (!wallpaperOn) { win.show(); win.focus(); }
      ensureUpdatedPortableShortcut();
    }
    markUpdateReady();
    Promise.resolve(restoringWallpaper).then(() => dockTools?.restoreSavedTakeover()).catch(logWallpaperError);
  });

  win.on("close", () => detachSync());
  win.on("closed", () => {
    win = null;
    if (!applicationQuitting) app.quit();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.loadFile(path.join(__dirname, "web", "index.html"));
}

// The portable launcher unpacks ~600 MB into %TEMP% on every start and only removes it on a clean exit,
// so shutdowns and killed processes leave copies behind until the system drive fills up.
async function sweepPortableLeftovers() {
  if (!process.env.PORTABLE_EXECUTABLE_FILE) return;
  // Electron's fs opens any app.asar it touches and keeps the handle, which would block deleting it.
  const ofs = require("original-fs");
  const tmp = os.tmpdir();
  const exeName = path.basename(process.execPath);
  const mine = path.dirname(process.execPath).toLowerCase();
  const has = (...parts) => ofs.existsSync(path.join(...parts));
  // This launch's own staging folder is created just before we start; anything that recent is left alone.
  const cutoff = Date.now() - process.uptime() * 1000 - 5 * 60 * 1000;
  let entries = [];
  try { entries = await ofs.promises.readdir(tmp, { withFileTypes: true }); } catch (err) { return; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(tmp, entry.name);
    if (mine.startsWith(dir.toLowerCase())) continue;
    const unpacked = has(dir, exeName) && has(dir, "resources", "app.asar");
    const staging = has(dir, "app-64.7z") && has(dir, "7z-out", exeName);
    if (!unpacked && !staging) continue;
    try {
      const st = await ofs.promises.stat(dir);
      if (Math.max(st.birthtimeMs, st.mtimeMs) > cutoff) continue;
    } catch (err) { continue; }
    if (unpacked) {
      // A running exe cannot be opened for writing, so this skips folders another live instance is using.
      try { ofs.closeSync(ofs.openSync(path.join(dir, exeName), "r+")); } catch (err) { continue; }
    }
    try { await ofs.promises.rm(dir, { recursive: true, force: true, maxRetries: 1 }); } catch (err) { /* ignore */ }
  }
}

ipcMain.handle("wallpaper:toggle", () => toggleWallpaper());
ipcMain.handle("wallpaper:state", () => ({ on: wallpaperOn }));
ipcMain.handle("update:check", () => checkUpdates(true));
ipcMain.handle("music:state", () => musicState);
ipcMain.handle("music:rhythm-enabled", (event, enabled) => {
  if (!fromPond(event)) return rhythmEnabled;
  rhythmEnabled = !!enabled;
  if (rhythmEnabled) {
    startMusicWatcher();
    void startRhythmCapture();
  } else stopMusicWatcher();
  return rhythmEnabled;
});
ipcMain.handle("scene:preview-state", () => ({ ...previewState }));
function updateDockTime() {
  const preview = timePreviews.find(([id]) => id === previewState.time);
  dockTools?.updateHour(preview?.[2] ?? pondHour);
}

function fromPond(event) {
  return event.senderFrame?.frameTreeNodeId === event.sender.mainFrame.frameTreeNodeId &&
    (win?.webContents.id === event.sender.id || [...wallpaperWindows.values()].some((entry) =>
      !entry.window.isDestroyed() && entry.window.webContents.id === event.sender.id));
}

require("./fish-gift-window").register(fromPond, () => wallpaperOn);

ipcMain.handle("wallpaper:dock-glass", (event) => {
  if (!fromPond(event) || !dockGlassLayout) return null;
  const entry = wallpaperWindows.get(dockGlassLayout.displayId);
  return entry && !entry.window.isDestroyed() && entry.window.webContents === event.sender ? dockGlassFor(entry) : null;
});

ipcMain.on("scene:hour", (event, hour) => {
  if (event.sender.id !== win?.webContents.id || !fromPond(event) || !Number.isInteger(hour) || hour < 0 || hour > 24) return;
  pondHour = hour % 24;
  updateDockTime();
});
let journalEditor, finishJournalEntry;
ipcMain.on("desktop-tools:open", (event, action) => {
  if (!fromPond(event)) return;
  if (action === "dock") dockTools?.showSettings();
  if (action === "search") dockTools?.showSearch();
});
ipcMain.handle("journal:edit", (event) => {
  if (!fromPond(event)) return null;
  if (journalEditor && !journalEditor.isDestroyed()) { journalEditor.show(); journalEditor.focus(); return null; }
  return new Promise((resolve) => {
    const owner = event.sender;
    journalEditor = new BrowserWindow({ width: 400, height: 152, useContentSize: true, show: false,
      resizable: false, autoHideMenuBar: true, backgroundColor: "#f6f4ef",
      webPreferences: { preload: path.join(__dirname, "journal-editor-preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    finishJournalEntry = resolve;
    const close = () => journalEditor?.close();
    owner.once("destroyed", close);
    journalEditor.once("ready-to-show", () => { journalEditor?.show(); });
    journalEditor.once("closed", () => { owner.removeListener("destroyed", close); journalEditor = finishJournalEntry = null; resolve(null); });
    journalEditor.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    journalEditor.webContents.on("will-navigate", (e) => e.preventDefault());
    journalEditor.loadFile(path.join(__dirname, "web", "journal-entry.html")).catch((error) => { logWallpaperError(error); close(); });
  });
});
ipcMain.handle("journal:submit", (event, text) => {
  if (event.sender !== journalEditor?.webContents || event.senderFrame?.frameTreeNodeId !== event.sender.mainFrame.frameTreeNodeId) return;
  if (typeof text === "string" && text.trim()) {
    finishJournalEntry(text.trim().slice(0, 120));
    journalEditor.close();
  }
});
ipcMain.on("scene:preview", (event, key, value) => {
  if (!fromPond(event) || !Object.hasOwn(previewChoices, key) || !previewChoices[key].includes(value) || previewState[key] === value) return;
  previewState[key] = value;
  try {
    fs.writeFileSync(previewPath + ".tmp", JSON.stringify(previewState), "utf8");
    fs.renameSync(previewPath + ".tmp", previewPath);
  } catch (error) { logWallpaperError(error); }
  broadcast("scene:preview", { key, value });
  if (key === "time") updateDockTime();
});

// A focused Dock/settings window receives its own keyboard events. Listen on
// every Tangli window without reserving other programs' F11 in windowed mode.
app.on("browser-window-created", (_event, window) => {
  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || (input.key !== "F11" && input.code !== "F11") ||
        input.control || input.alt || input.shift || input.meta) return;
    event.preventDefault();
    if (!input.isAutoRepeat) toggleWallpaper();
  });
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "geolocation");
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    const url = details.url || "";
    if (url.startsWith("https://api.open-meteo.com/") || url.startsWith("https://geocoding-api.open-meteo.com/") || url.startsWith("https://ipwho.is/")) {
      headers["access-control-allow-origin"] = ["*"];
    }
    callback({ responseHeaders: headers });
  });
  if (process.platform === "win32") {
    dockTools = createDock({
      refreshTray: refreshTrayMenu,
      toggleDesktop: showDockDesktop,
      updateGlassLayout: (layout) => { dockGlassLayout = layout; syncDockGlass(); },
      log: (error) => {
        try { fs.appendFileSync(path.join(app.getPath("userData"), "dock-error.log"), new Date().toISOString() + " " + String(error.stack || error) + "\n"); }
        catch { /* Keep the pond available if the error log cannot be written. */ }
      },
    });
    dockTools.start();
    updateDockTime();
  }
  ensureTray();
  screen.on("display-added", scheduleDisplayRefresh);
  screen.on("display-removed", scheduleDisplayRefresh);
  screen.on("display-metrics-changed", scheduleDisplayRefresh);
  trayMonitor = setInterval(ensureTray, 30000);
  createWindow();
  if (app.isPackaged && !localPreview) {
    updateStartupTimer = setTimeout(() => checkUpdates(false), 20000);
    updateInterval = setInterval(() => checkUpdates(false), 6 * 60 * 60 * 1000);
  }
  setTimeout(() => { sweepPortableLeftovers().catch(() => {}); }, 8000);
});


app.on("before-quit", () => {
  applicationQuitting = true;
  dockTools?.shutdown();
  if (updateStartupTimer) clearTimeout(updateStartupTimer);
  if (updateInterval) clearInterval(updateInterval);
  if (trayMonitor) clearInterval(trayMonitor);
  stopMusicWatcher();
  unregisterWallpaperHotkey();
  detachSync();
});

app.on("will-quit", () => {
  destroyTray();
});

app.on("window-all-closed", () => app.quit());
