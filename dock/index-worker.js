const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { parentPort: threadPort, workerData } = require("node:worker_threads");
const { createClient } = require("./native");

const parentPort = process.parentPort || threadPort;
const [directory, executable] = process.parentPort
  ? process.argv.slice(2)
  : [workerData.directory, workerData.executable];
const store = createClient(() => Promise.resolve(executable), "index-store", [], 8000, report);
const volumes = new Map();
const ignoredDirectories = new Set(["system volume information", "$recycle.bin"]);
const cacheKey = directory.toLowerCase();
const pauseBelow = 512 * 1024 * 1024;
const resumeAbove = 768 * 1024 * 1024;
let queuedQuery, querying = false;

function notify() {
  parentPort.postMessage({ type: "status", drives: [...volumes.values()].map(({ root, state, count }) => ({ root, state, count })) });
}

function report(error) {
  parentPort.postMessage({ type: "error", message: error.message });
}

function command(drive, name, params) {
  return store.request(name, { file: drive.cache, generation: drive.generation, ...params });
}

function ignored(target) {
  const key = target.toLowerCase();
  return key === cacheKey || key.startsWith(cacheKey + path.sep) || ignoredDirectories.has(path.basename(key));
}

function changed(drive, file) {
  if (drive.closed) return;
  if (!file || drive.pending.size >= 1024) drive.rebuild = true;
  else {
    const target = path.resolve(drive.root, file);
    const key = target.toLowerCase();
    if (ignored(target) || !key.startsWith(drive.root.toLowerCase())) return;
    drive.pending.set(key, target);
  }
  schedule(drive, 350);
}

function watch(drive) {
  if (drive.watcher || drive.closed) return;
  try {
    const watcher = fs.watch(drive.root, { recursive: true }, (event, file) => {
      if (event === "rename" || !file) changed(drive, file);
    });
    drive.watcher = watcher;
    watcher.on("error", () => {
      if (drive.watcher !== watcher) return;
      watcher.close();
      drive.watcher = null;
      drive.rebuild = true;
      schedule(drive, 3000);
    });
  } catch { /* A disconnected drive is retried on the next scan. */ }
}

async function* walk(folder, drive) {
  let entries;
  try { entries = await fsp.opendir(folder); }
  catch (error) {
    if (folder === drive.root) throw error;
    return;
  }

  try {
    for await (const item of entries) {
      if (drive.closed) return;
      if (item.isSymbolicLink()) continue;
      const full = path.join(folder, item.name);
      if (ignored(full)) continue;
      if (item.isDirectory()) {
        yield [full.toLowerCase(), full, item.name.toLowerCase(), 1];
        yield* walk(full, drive);
      } else if (item.isFile()) {
        yield [full.toLowerCase(), full, item.name.toLowerCase(), 0];
      }
    }
  } catch (error) {
    if (folder === drive.root) throw error;
  }
}

async function waitForMemory(drive) {
  if (os.freemem() >= pauseBelow) return !drive.closed;
  drive.state = "paused";
  notify();
  while (!drive.closed && os.freemem() < resumeAbove) await delay(2000);
  if (drive.closed) return false;
  drive.state = "scanning";
  notify();
  return true;
}

async function scan(drive, folder, includeFolder = false) {
  const rows = includeFolder ? [[folder.toLowerCase(), folder, path.basename(folder).toLowerCase(), 1]] : [];
  let characters = includeFolder ? folder.length : 0;
  let inserted = 0;
  for await (const item of walk(folder, drive)) {
    rows.push(item);
    characters += item[1].length;
    if (rows.length < 256 && characters < 64 * 1024) continue;
    if (!await waitForMemory(drive)) return inserted;
    await command(drive, "write", { rows });
    inserted += rows.length;
    rows.length = 0;
    characters = 0;
  }
  if (rows.length && await waitForMemory(drive)) {
    await command(drive, "write", { rows });
    inserted += rows.length;
  }
  return inserted;
}

async function refreshPath(drive, key, full) {
  drive.count -= await command(drive, "remove", { key });
  if (drive.closed) return;
  let stat;
  try { stat = await fsp.lstat(full); } catch { return; }
  if (drive.closed || stat.isSymbolicLink()) return;
  if (stat.isDirectory()) drive.count += await scan(drive, full, true);
  else if (stat.isFile()) {
    await command(drive, "write", { rows: [[key, full, path.basename(full).toLowerCase(), 0]] });
    drive.count++;
  }
}

function schedule(drive, ms) {
  if (drive.closed || drive.busy || drive.timer) return;
  drive.timer = setTimeout(() => {
    drive.timer = null;
    void synchronize(drive);
  }, ms);
}

async function synchronize(drive) {
  if (drive.closed || drive.busy) return;
  drive.busy = true;
  let retry = 0;
  try {
    if (drive.rebuild) {
      drive.rebuild = false;
      drive.pending.clear();
      drive.state = "scanning";
      notify();
      drive.starting = fsp.access(drive.root).then(() => {
        if (drive.closed) return;
        drive.accessible = true;
        watch(drive);
      });
      try { await drive.starting; }
      finally { drive.starting = null; }
      if (!await waitForMemory(drive)) return;
      drive.generation = await command(drive, "new-scan");
      if (drive.closed) return;
      await scan(drive, drive.root);
      if (drive.closed) return;
      drive.count = await command(drive, "finish");
    }
    const changes = [...drive.pending];
    drive.pending.clear();
    if (changes.length && !await waitForMemory(drive)) return;
    for (const [key, target] of changes) {
      if (drive.closed) return;
      await refreshPath(drive, key, target);
    }
    drive.state = "ready";
    if (!drive.watcher) {
      drive.rebuild = true;
      retry = 30_000;
    }
  } catch (error) {
    if (!drive.closed && !["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) report(error);
    drive.count = 0;
    drive.accessible = false;
    drive.state = "offline";
    drive.rebuild = true;
    retry = 15_000;
  } finally {
    drive.busy = false;
    if (!drive.closed) {
      notify();
      if (drive.pending.size || drive.rebuild) schedule(drive, retry || 400);
    }
  }
}

function configure(roots) {
  for (const [root, drive] of volumes) {
    if (roots.includes(root)) continue;
    drive.closed = true;
    clearTimeout(drive.timer);
    drive.watcher?.close();
    volumes.delete(root);
    void command(drive, "close").catch(report);
  }
  for (const root of roots) {
    if (volumes.has(root)) continue;
    const cache = path.join(directory, createHash("sha256").update(root).digest("hex") + ".sqlite3");
    const drive = { root, cache, pending: new Map(), rebuild: true, state: "scanning", count: 0 };
    volumes.set(root, drive);
    void synchronize(drive);
  }
  notify();
}

function results(id, rows) {
  parentPort.postMessage({ type: "results", id, rows });
}

async function query({ id, query: request, category }) {
  const best = [];
  for (const drive of volumes.values()) {
    if (queuedQuery) return results(id, []);
    if (drive.closed || drive.state === "offline" ||
      (request.root && !drive.root.toLowerCase().startsWith(request.root))) continue;
    try {
      if (!drive.accessible) await drive.starting;
      if (drive.closed || !drive.accessible || queuedQuery) continue;
      const rows = await command(drive, "query", { terms: request.terms, extension: request.extension, category });
      if (!drive.closed) best.push(...rows);
      best.sort((a, b) => b.score - a.score);
      if (best.length > 160) best.length = 160;
    } catch (error) { report(error); }
  }
  results(id, queuedQuery ? [] : best);
}

async function runQueries() {
  querying = true;
  try {
    while (queuedQuery) {
      const next = queuedQuery;
      queuedQuery = null;
      await query(next);
    }
  } finally { querying = false; }
}

function receive(message) {
  if (message.type === "roots") configure(message.roots);
  if (message.type === "query") {
    if (queuedQuery) results(queuedQuery.id, []);
    queuedQuery = message;
    if (!querying) void runQueries();
  }
}

if (process.parentPort) parentPort.on("message", ({ data }) => receive(data));
else parentPort.on("message", receive);
