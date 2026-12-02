const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Worker } = require("node:worker_threads");
const { setTimeout: delay } = require("node:timers/promises");
const { normalizePin, normalizeSettings, dockVisibilityMode, dockGeometry, dockPointerZone, groupWindows, anchoredPanelBounds } = require("../dock/model");
const { parseQuery, mergeResults } = require("../dock/search-model");
const { buildNative, createClient } = require("../dock/native");
const { createUsageTracker } = require("../dock/usage");

test("frequent applications require real focus, rank by recently weighted usage, and survive restart", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "tangli-frequency-test-"));
  const file = path.join(base, "usage.json");
  const hour = 3_600_000;
  const now = Date.now() - 12 * 24 * hour;
  const editor = normalizePin({ target: "C:\\Apps\\editor.exe", name: "编辑器" });
  const browser = normalizePin({ target: "C:\\Apps\\browser.exe", name: "浏览器" });
  try {
    const usage = createUsageTracker(file);
    usage.observe(editor, 0, now);
    usage.observe(editor, 0, now + 5000);
    usage.observe(browser, 130000, now + 6500);
    assert.deepEqual(usage.frequent(now + 7000), []);
    usage.observe(editor, 0, now + 8000);
    usage.observe({ ...editor, title: "文档标题" }, 0, now + 14000);
    usage.observe(editor, 0, now + 314000);
    assert.deepEqual(usage.frequent(now + 315000), [editor]);

    const later = now + 8 * 24 * hour;
    usage.observe(browser, 0, later);
    usage.observe(browser, 0, later + 6000);
    assert.deepEqual(usage.frequent(later + 7000), [browser, editor]);
    usage.flush();
    assert.doesNotMatch(await fs.readFile(file, "utf8"), /文档标题/);
    assert.deepEqual(createUsageTracker(file).frequent(), [browser, editor]);
    assert.deepEqual(createUsageTracker(file).frequent(now + 40 * 24 * hour), []);
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});

test("keeps Dock settings independent and normalizes duplicate paths", () => {
  const settings = normalizeSettings({
    material: "solid", layout: "full", opacity: 900, iconSize: 33.2,
    pins: [{ target: "D:\\Work" }, { target: "d:/work" }, { target: "../../x" }],
    indexRoots: ["d:\\", "D:\\", "C:", "\\\\shared"],
  });
  assert.equal(settings.enabled, false);
  assert.equal(settings.takeover, false);
  assert.equal(normalizeSettings({ takeover: true }).takeover, true);
  assert.equal(settings.material, "solid");
  assert.equal(settings.layout, "full");
  assert.equal(settings.opacity, 100);
  assert.equal(settings.iconSize, 33);
  assert.deepEqual(settings.pins.map((pin) => pin.id), ["path:d:\\work"]);
  assert.deepEqual(settings.indexRoots, ["D:\\"]);
});

test("migrates legacy plate opacity and keeps Frosted transparency independent", () => {
  assert.equal(normalizeSettings({ opacity: 35 }).glassTransparency, 100);
  assert.equal(normalizeSettings({ opacity: 100 }).glassTransparency, 0);
  const settings = normalizeSettings({ opacity: 67, glassTransparency: 0 });
  assert.equal(settings.opacity, 67);
  assert.equal(settings.glassTransparency, 0);
  assert.equal(normalizeSettings({ ...settings, glassTransparency: 120 }).glassTransparency, 100);
});

test("preserves legacy auto-hide and applies the default for the current taskbar mode", () => {
  for (const legacy of [{}, { autohide: false }, { visibilityMode: "invalid" }]) {
    const settings = normalizeSettings(legacy);
    assert.equal(dockVisibilityMode(settings, false), "always");
    assert.equal(dockVisibilityMode(settings, true), "smart");
    assert.equal(settings.hoverPreview, true);
  }
  assert.equal(dockVisibilityMode(normalizeSettings({ autohide: true }), true), "auto");
  assert.equal(dockVisibilityMode(normalizeSettings({ autohide: true }), false), "auto");
  assert.equal(dockVisibilityMode(normalizeSettings({ autohide: true, visibilityMode: "always" }), true), "always");
  assert.equal(normalizeSettings({ hoverPreview: false }).hoverPreview, false);
});

test("leaves room for a 1.5× magnified icon at the maximum size on every edge", () => {
  const display = { workArea: { x: 0, y: 0, width: 1200, height: 800 } };
  for (const edge of ["bottom", "left", "right"]) {
    const settings = normalizeSettings({ edge, iconSize: 56, magnify: true });
    const magnified = dockGeometry(display, settings, 3);
    const normal = dockGeometry(display, { ...settings, magnify: false }, 3);
    const length = edge === "bottom" ? "width" : "height";
    assert.ok(magnified.thickness >= 78);
    assert.equal(magnified.bounds[length], normal.bounds[length] + 24);
  }
});

test("the visible Dock anchors to the original work area for each edge and layout", () => {
  const display = {
    bounds: { x: -1400, y: -100, width: 1400, height: 900 },
    workArea: { x: -1400, y: -100, width: 1400, height: 860 },
  };
  assert.deepEqual(dockGeometry(display, normalizeSettings({ edge: "right" }), 0).bounds,
    { x: -67, y: 240, width: 60, height: 180 });
  for (const edge of ["bottom", "left", "right"]) {
    for (const layout of ["floating", "full"]) {
      const g = dockGeometry(display, normalizeSettings({ edge, layout }), 2);
      assert.equal(g.full, layout === "full");
      assert.equal(g.edge, edge);
      assert.ok(g.bounds.x >= display.workArea.x && g.bounds.y >= display.workArea.y);
    }
  }
});

test("shows Windows entries in takeover and allows only the tray in coexistence", () => {
  const bounds = { x: 0, y: 0, width: 1400, height: 900 };
  const display = { bounds, workArea: bounds };
  const settings = normalizeSettings({ iconSize: 40 });
  const coexist = dockGeometry(display, settings, 3);
  const withTray = dockGeometry(display, normalizeSettings({ ...settings, showTrayInCoexist: true }), 3);
  const takeover = dockGeometry(display, settings, 3, true);
  assert.deepEqual([coexist.showStart, coexist.showTray], [false, false]);
  assert.deepEqual([withTray.showStart, withTray.showTray], [false, true]);
  assert.deepEqual([takeover.showStart, takeover.showTray], [true, true]);
  assert.equal(takeover.bounds.width - withTray.bounds.width, 42);
  assert.equal(withTray.bounds.width - coexist.bounds.width, 42);
});

test("wakes from a physical edge even when the Windows taskbar reduces the work area", () => {
  const display = {
    bounds: { x: -1400, y: -100, width: 1400, height: 900 },
    workArea: { x: -1400, y: -100, width: 1400, height: 860 },
  };
  const geometry = dockGeometry(display, normalizeSettings(), 2);
  assert.equal(dockPointerZone(display, geometry, { x: -1300, y: 799 }), "edge");
  assert.equal(dockPointerZone(display, geometry, { x: -700, y: 757 }), "edge");
  assert.equal(dockPointerZone(display, geometry, { x: -700, y: 778 }), "dock");
  assert.equal(dockPointerZone(display, geometry, { x: -700, y: geometry.bounds.y + 12 }), "dock");
  assert.equal(dockPointerZone(display, geometry, { x: -700, y: 800 }), null);
  const side = dockGeometry(display, normalizeSettings({ edge: "right" }), 2);
  assert.equal(dockPointerZone(display, side, { x: -1, y: 350 }), "edge");
  assert.equal(dockPointerZone(display, side, { x: 0, y: 350 }), null);
});

test("takeover geometry remains at the physical edge while Explorer changes its work area", () => {
  const bounds = { x: -1300, y: -100, width: 1300, height: 900 };
  const reserved = { bounds, workArea: { ...bounds, height: 860 } };
  const restored = { bounds, workArea: bounds };
  const settings = normalizeSettings({ material: "lotus" });
  const dock = dockGeometry(reserved, settings, 2, true);
  assert.deepEqual(dock, dockGeometry(restored, settings, 2, true));
  assert.equal(dockPointerZone(reserved, dock, { x: -650, y: 799 }, false), "edge");
  assert.notEqual(dockPointerZone(reserved, dock, { x: -650, y: 757 }, false), "edge");
});

test("opens the panel inward and keeps it on screen even when the preferred size does not fit", () => {
  const area = { x: -350, y: -80, width: 350, height: 300 };
  for (const edge of ["left", "right", "bottom"]) {
    const dock = dockGeometry({ workArea: area }, normalizeSettings({ edge }), 0).bounds;
    const anchor = { x: 8, y: 8, width: 41, height: 41 };
    const panel = anchoredPanelBounds(dock, anchor, area, edge, 420, 362);
    assert.ok(panel.x >= area.x && panel.x + panel.width <= area.x + area.width);
    assert.ok(panel.y >= area.y && panel.y + panel.height <= area.y + area.height);
    if (edge === "bottom") assert.ok(panel.y + panel.height < dock.y);
    if (edge === "left") assert.ok(panel.x > dock.x + dock.width);
    if (edge === "right") assert.ok(panel.x + panel.width < dock.x);
  }
});

test("combines windows with a fixed application into one Dock item", () => {
  const windows = [
    { id: "1", appKey: "exe:notepad", title: "测试一" },
    { id: "2", appKey: "exe:notepad", title: "测试二" },
  ];
  const [group] = groupWindows(windows, [{ id: "pin", appKey: "exe:notepad" }]);
  assert.equal(group.id, "pin");
  assert.deepEqual(group.windows.map((window) => window.title), ["测试一", "测试二"]);
});

test("gives the lotus Dock room for both koi on each edge without changing full layout", () => {
  const display = { workArea: { x: 0, y: 0, width: 1200, height: 800 } };
  for (const edge of ["bottom", "left", "right"]) {
    const settings = normalizeSettings({ material: "lotus", edge });
    const plain = normalizeSettings({ edge });
    assert.equal(settings.material, "lotus");
    const length = edge === "bottom" ? "width" : "height";
    const themed = dockGeometry(display, settings, 3);
    const standard = dockGeometry(display, plain, 3);
    assert.equal(themed.bounds[length], standard.bounds[length] + 64);
    assert.equal(themed.thickness, standard.thickness);
    assert.deepEqual(dockGeometry(display, { ...settings, layout: "full" }, 3).bounds,
      dockGeometry(display, { ...plain, layout: "full" }, 3).bounds);
    assert.equal(dockGeometry(display, settings, 48).ornamentSpace, 0);
    const compact = { workArea: { x: 0, y: 0, width: 380, height: 380 } };
    assert.equal(dockGeometry(compact, settings, 3).ornamentSpace, 36);
  }
});

test("combines search sources with drive, extension, path and Chinese word filtering", () => {
  const query = parseQuery('D: ext:PDF "合同"' );
  const results = mergeResults([
    [{ kind: "file", target: "D:\\合同\\报价.pdf" }, { kind: "file", target: "C:\\合同.pdf" }],
    [{ kind: "file", target: "D:\\合同.pdf" }, { kind: "file", target: "d:\\合同\\报价.PDF" },
      { kind: "folder", target: "D:\\合同.pdf" }],
  ], query);
  assert.deepEqual(results.map((row) => row.name), ["合同.pdf", "报价.pdf"]);
});

test("local indexing observes create, rename and delete in a real directory", { timeout: 14000, skip: process.platform !== "win32" }, async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "tangli-index-test-"));
  const cache = path.join(base, "cache");
  const root = path.join(base, "volume") + path.sep;
  const group = path.join(root, "nested");
  await fs.mkdir(cache);
  await fs.mkdir(group, { recursive: true });
  const count = 540;
  await Promise.all(Array.from({ length: count }, (_, i) => fs.writeFile(path.join(group, `${i}-索引分批写入.txt`), "fixture")));
  const executable = await buildNative(base);
  const database = path.join(cache, createHash("sha256").update(root).digest("hex") + ".sqlite3");
  const previous = createClient(() => Promise.resolve(executable), "index-store");
  const cached = path.join(group, "旧缓存记录.txt");
  try {
    const generation = await previous.request("new-scan", { file: database });
    await previous.request("write", { file: database, generation, rows: [[cached.toLowerCase(), cached, "旧缓存记录.txt", 0]] });
    await previous.request("finish", { file: database, generation });
    await previous.request("close", { file: database });
  } finally { previous.stop(); }
  const memory = new Int32Array(new SharedArrayBuffer(4));
  Atomics.store(memory, 0, 400);
  const entry = path.join(__dirname, "..", "dock", "index-worker.js");
  const worker = new Worker(`const { workerData } = require('node:worker_threads');
    require('node:os').freemem = () => Atomics.load(workerData.memory, 0) * 1024 * 1024;
    require(workerData.entry);`, { eval: true, workerData: { directory: cache, executable, memory, entry } });
  let ready;
  let paused;
  const result = new Map();
  worker.on("message", (message) => {
    if (message.type === "status") {
      ready = message.drives.find((drive) => drive.state === "ready");
      paused = message.drives.some((drive) => drive.state === "paused");
    }
    if (message.type === "results") result.set(message.id, message.rows);
  });
  let id = 0;
  async function waitFor(check) {
    for (let retry = 0; retry < 55; retry++) {
      if (await check()) return;
      await delay(60);
    }
    assert.fail("index change not observed");
  }
  async function find(name) {
    const current = ++id;
    worker.postMessage({ type: "query", id: current, category: "file", query: parseQuery(name) });
    await waitFor(() => result.has(current));
    const rows = result.get(current);
    result.delete(current);
    return rows.length;
  }
  try {
    worker.postMessage({ type: "roots", roots: [root] });
    await waitFor(() => paused);
    assert.equal(await find("旧缓存记录"), 1, "the disk cache can still answer queries while scanning is paused");
    assert.equal(await find("索引分批写入"), 0, "the scan has not added new entries while paused");
    Atomics.store(memory, 0, 960);
    await waitFor(() => ready);
    assert.equal(ready.count, count + 1, "the disk index contains every batch and the directory");
    assert.equal(await find("旧缓存记录"), 0, "an entry missing from the new scan is removed");
    assert.equal(await find("索引分批写入 ext:txt"), 160, "query bounds the number of matches sent back");
    const original = path.join(group, "塘里奇特示例.csv");
    const renamed = path.join(group, "塘里替换示例.csv");
    await fs.writeFile(original, "fixture");
    await waitFor(async () => await find("奇特示例") === 1);
    await fs.rename(original, renamed);
    await waitFor(async () => await find("替换示例") === 1 && await find("奇特示例") === 0);
    await fs.unlink(renamed);
    await waitFor(async () => await find("替换示例") === 0);
    const snapshot = await fs.open(database);
    try {
      const header = Buffer.alloc(16);
      await snapshot.read(header, 0, header.length, 0);
      assert.equal(header.toString(), "SQLite format 3\0");
    } finally { await snapshot.close(); }
  } finally {
    await worker.terminate();
    assert.match(path.relative(os.tmpdir(), base), /^tangli-index-test-[^\\/]+$/);
    await fs.rm(base, { force: true, recursive: true, maxRetries: 8 });
  }
});
