"use strict";
// Verify that pond windows share performance and music preferences while
// each window remains free to adapt its own rendering budget.
const assert = require("node:assert/strict");
const { app, BrowserWindow, session } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tangli-performance-smoke-"));
app.setPath("userData", profile);
const preload = path.join(profile, "mock-music.cjs");
fs.writeFileSync(preload, `
  const { contextBridge } = require("electron");
  let onChange;
  let capturing = null;
  contextBridge.exposeInMainWorld("musicTest", {
    isCapturing: () => capturing,
    emit: (playing) => onChange({ playing }),
  });
  contextBridge.exposeInMainWorld("systemMusic", {
    onChange: (callback) => { onChange = callback; },
    state: async () => ({ playing: false }),
    setRhythmEnabled: async (enabled) => { capturing = enabled; },
  });
`);

async function waitFor(check, message) {
  const deadline = Date.now() + 10000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

app.whenReady().then(async () => {
  const windows = [];
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: /^https?:/i.test(details.url) }));
    for (let i = 0; i < 2; i++) {
      const win = new BrowserWindow({ width: i ? 1000 : 1280, height: 720, show: false,
        webPreferences: { preload, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false } });
      windows.push(win);
      await win.loadFile(path.join(root, "web", "index.html"));
    }
    const run = (index, code) => windows[index].webContents.executeJavaScript(code);
    const before = await run(0, "({ status: Pond.getPerformanceStatus(), fish: Pond.getFishCounts() })");
    if (before.status.mode !== "auto") throw new Error("Default performance mode is not automatic");
    await run(0, "document.getElementById('btn-fish').click(); const s=document.getElementById('performance-mode'); s.value='smooth'; s.dispatchEvent(new Event('change',{bubbles:true}));");
    await waitFor(async () => (await run(1, "Pond.getPerformanceStatus()")).mode === "smooth",
      "Performance preference did not reach the other screen");
    assert.equal((await run(1, "Pond.getPerformanceStatus()")).profile, "economy");
    const after = await run(0, "({ status: Pond.getPerformanceStatus(), fish: Pond.getFishCounts(), saved: localStorage.getItem('bitan.performance.mode') })");
    if (JSON.stringify(before.fish) !== JSON.stringify(after.fish) || after.saved !== "smooth") throw new Error("Fish counts or saved preference changed unexpectedly");
    await run(0, "Pond.setPerformanceMode('quality')");
    if ((await run(0, "Pond.getPerformanceStatus()")).profile !== "quality") throw new Error("Quality preference was not applied");
    await run(0, "Pond.setPerformanceMode('auto')");
    if ((await run(0, "Pond.getPerformanceStatus()")).mode !== "auto") throw new Error("Automatic mode was not restored");

    await Promise.all(windows.map((_, index) => run(index, `(() => {
      document.getElementById("btn-fish").click();
      const setMusicPlaying = Pond.setMusicPlaying.bind(Pond);
      Pond.setMusicPlaying = (playing) => {
        window.musicShowPlaying = playing;
        setMusicPlaying(playing);
      };
      musicTest.emit(true);
    })()`)));
    const musicState = (index) => run(index, `({
      enabled: document.getElementById("music-rhythm").checked,
      showing: window.musicShowPlaying,
      capturing: musicTest.isCapturing(),
    })`);
    const following = { enabled: true, showing: true, capturing: true };
    const stopped = { enabled: false, showing: false, capturing: false };
    assert.deepEqual(await musicState(0), following);
    assert.deepEqual(await musicState(1), following);
    await run(0, "document.getElementById('music-rhythm').click()");
    assert.deepEqual(await musicState(0), stopped, "Turning off rhythm must stop an active music show");
    await waitFor(async () => !(await musicState(1)).enabled, "Rhythm preference did not reach the other screen");
    assert.deepEqual(await musicState(1), stopped);
    for (const index of [0, 1]) {
      await run(index, "musicTest.emit(false); musicTest.emit(true)");
      assert.deepEqual(await musicState(index), stopped, "Playback changes must respect the disabled preference");
    }
    const selectPreview = (mode) => run(0, `document.querySelector('[data-preview-key="music"][data-preview-value="${mode}"]').click()`);
    await selectPreview("show");
    assert.deepEqual(await musicState(0), { ...stopped, showing: true }, "Explicit previews must work with rhythm disabled");
    await selectPreview("auto");
    assert.deepEqual(await musicState(0), stopped);
    await run(0, "document.getElementById('music-rhythm').click()");
    assert.deepEqual(await musicState(0), following, "Turning on rhythm must resume following current playback");
    await waitFor(async () => (await musicState(1)).enabled, "Re-enabled rhythm preference did not reach the other screen");
    assert.deepEqual(await musicState(1), following);

    console.log(JSON.stringify({ ok: true, screens: 2, fish: Object.values(after.fish).reduce((a, b) => a + b, 0) }));
    windows.forEach((win) => win.destroy());
    app.exit(0);
  } catch (error) {
    console.error(error.stack || error);
    windows.forEach((win) => win.destroy());
    app.exit(1);
  }
});
