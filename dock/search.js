const fs = require("node:fs/promises");
const path = require("node:path");
const { utilityProcess } = require("electron");
const { parseQuery, mergeResults } = require("./search-model");
const { normalizePin } = require("./model");

const indexIdleMs = 60_000;

function createSearch(directory, native, onStatus, log) {
  const catalog = native.client("search", [], 4500);
  const everything = native.client("search", [], 2400);
  const windows = native.client("search", [], 3600);
  const cache = path.join(directory, "file-index");
  let indexer, opening, retiring, idleTimer, roots = [], drives = [], stopped = false, visible = false, id = 0, retryAt = 0;
  let apps, fetchedAt = 0, pendingApps;
  const pending = new Map();
  const resultRegistry = new Map();

  function status() { return drives; }

  function idleStatus() {
    drives = roots.map((root) => ({ root, state: "idle", count: 0 }));
    onStatus(drives);
  }

  function indexUnavailable(error) {
    retryAt = Date.now() + 5000;
    drives = roots.map((root) => ({ root, state: "offline", count: 0 }));
    onStatus(drives);
    log(error);
  }

  function releaseIndex(instance, error) {
    if (indexer !== instance) return;
    indexer = null;
    clearTimeout(idleTimer);
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.resolve([]);
    }
    pending.clear();
    if (stopped) return;
    if (error) indexUnavailable(error);
    else idleStatus();
  }

  function stopIndex() {
    if (!indexer) return;
    const active = indexer;
    retiring = new Promise((resolve) => active.once("exit", resolve)).finally(() => { retiring = null; });
    releaseIndex(active);
    active.kill();
  }

  function resetIdleTimer() {
    clearTimeout(idleTimer);
    if (!indexer || stopped) return;
    idleTimer = setTimeout(() => {
      if (pending.size || (visible && drives.some((drive) => drive.state === "scanning"))) resetIdleTimer();
      else stopIndex();
    }, indexIdleMs);
    idleTimer.unref();
  }

  async function openIndex() {
    if (stopped || !roots.length) return null;
    if (indexer) return indexer;
    if (Date.now() < retryAt) return null;
    opening ??= (async () => {
      await retiring;
      await fs.mkdir(cache, { recursive: true });
      const binary = await native.executable();
      if (stopped || !roots.length) return null;
      const file = path.join(__dirname.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2"), "index-worker.js");
      const instance = utilityProcess.fork(file, [cache, binary], { serviceName: "Tangli File Index", stdio: "ignore" });
      indexer = instance;
      instance.on("message", (message) => {
        if (indexer !== instance) return;
        if (message.type === "error") { log(new Error(message.message)); return; }
        if (message.type === "status") {
          drives = message.drives.filter((drive) => roots.includes(drive.root));
          onStatus(drives);
          return;
        }
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        clearTimeout(request.timer);
        request.resolve(message.rows || []);
      });
      instance.on("error", (type, location) => log(new Error(`本地索引进程错误（${type}，${location}）`)));
      instance.once("exit", (code) => releaseIndex(instance, new Error(`本地索引进程已退出（${code}）`)));
      instance.postMessage({ type: "roots", roots });
      resetIdleTimer();
      return instance;
    })().catch((error) => {
      if (!stopped && roots.length) indexUnavailable(error);
      return null;
    }).finally(() => { opening = null; });
    return opening;
  }

  function configure(next) {
    if (next.length === roots.length && next.every((root, i) => root === roots[i])) return;
    roots = next;
    retryAt = 0;
    if (!indexer || !roots.length) {
      if (indexer) stopIndex();
      else idleStatus();
      return;
    }
    drives = roots.map((root) => drives.find((drive) => drive.root === root) || { root, state: "scanning", count: 0 });
    onStatus(drives);
    indexer.postMessage({ type: "roots", roots });
    resetIdleTimer();
  }

  function setVisible(value) {
    visible = value;
    if (!value) resetIdleTimer();
  }

  async function localQuery(query, category) {
    if (!roots.length || category === "app") return [];
    const instance = await openIndex();
    if (!instance || indexer !== instance) return [];
    resetIdleTimer();
    return new Promise((resolve) => {
      const requestId = ++id;
      const timer = setTimeout(() => { pending.delete(requestId); resolve([]); }, 8000);
      pending.set(requestId, { resolve, timer });
      instance.postMessage({ type: "query", id: requestId, query, category });
    });
  }

  async function installedApps() {
    if (apps && Date.now() - fetchedAt < 5 * 60_000) return apps;
    pendingApps ??= catalog.request("apps").then((rows) => {
      apps = rows.filter((item) => normalizePin(item));
      fetchedAt = Date.now();
      return apps;
    }).catch((error) => { log(error); return apps || []; }).finally(() => { pendingApps = null; });
    return pendingApps;
  }

  async function query(text, category = "all") {
    const request = parseQuery(text);
    if (!request.terms.length && !request.root && !request.extension) return { rows: [], sources: [], drives };
    const searchApps = !request.root && !request.extension && ["all", "app"].includes(category);
    const unavailable = { available: false, rows: [] };
    const indexed = async () => {
      if (category === "app") return unavailable;
      const options = { ...request, category };
      const result = await everything.request("everything", options).catch(() => unavailable);
      if (result.available) return { ...result, scope: "Everything 已索引位置" };
      const fallback = await windows.request("windows-search", options).catch(() => unavailable);
      return { ...fallback, scope: "Windows 已索引位置" };
    };
    const [foundApps, local, builtin] = await Promise.all([
      searchApps ? installedApps() : [], localQuery(request, category), indexed(),
    ]);
    const rows = mergeResults([foundApps, local, builtin.rows], request, 90, category).map((row) => {
      const key = row.kind + ":" + row.target.toLowerCase();
      resultRegistry.set(key, row);
      return { id: key, name: row.name, target: row.target, kind: row.kind, source: row.source };
    });
    if (resultRegistry.size > 700) {
      for (const key of resultRegistry.keys()) {
        if (resultRegistry.size <= 450) break;
        resultRegistry.delete(key);
      }
    }
    return { rows, sources: builtin.available ? [builtin.scope] : [], drives };
  }

  function shutdown() {
    stopped = true;
    for (const client of [catalog, everything, windows]) client.stop();
    stopIndex();
  }
  return { query, configure, status, setVisible, installedApps, drives: () => catalog.request("drives"), get: (key) => resultRegistry.get(key), shutdown };
}

module.exports = { createSearch };
