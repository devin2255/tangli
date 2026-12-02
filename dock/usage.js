const fs = require("node:fs");
const path = require("node:path");
const { normalizePin } = require("./model");

const minute = 60_000;
const day = 24 * 60 * minute;
const maxAge = 30 * day;
const minimumFocus = 6_000;
const focusCreditInterval = 5 * minute;
const sessionCooldown = 30_000;

function appEntry(value) {
  const item = normalizePin(value);
  if (!item) return null;
  const exe = typeof value.exe === "string" && /\.exe$/i.test(value.exe) &&
    normalizePin({ target: value.exe })?.target;
  return exe ? { ...item, exe } : item;
}

function createUsageTracker(file, log = () => {}) {
  const records = new Map();
  let focus, pendingSave;

  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const row of (Array.isArray(saved) ? saved : []).slice(0, 256)) {
      const app = appEntry(row?.app);
      if (!app || !Number.isFinite(row.lastUsed) || !Number.isFinite(row.score) || row.score <= 0) continue;
      records.set(app.id, { app, score: row.score, lastUsed: row.lastUsed });
    }
  } catch (error) {
    if (error.code !== "ENOENT") log(error);
  }

  function scoreAt(row, now) {
    const age = Math.max(0, now - row.lastUsed);
    return row.score * Math.pow(0.5, age / (7 * day));
  }

  function ordered(now) {
    return [...records.values()].filter((row) => now - row.lastUsed <= maxAge)
      .sort((a, b) => scoreAt(b, now) - scoreAt(a, now) || b.lastUsed - a.lastUsed || a.app.id.localeCompare(b.app.id));
  }

  function flush() {
    if (!pendingSave) return;
    clearTimeout(pendingSave);
    pendingSave = undefined;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify(ordered(Date.now()).slice(0, 256)) + "\n");
      fs.renameSync(file + ".tmp", file);
    } catch (error) { log(error); }
  }

  function observe(app, idleMs, now = Date.now()) {
    if (!app || idleMs >= 2 * minute) { focus = undefined; return; }
    if (focus?.id !== app.id || now < focus.since) {
      focus = { id: app.id, since: now, next: now + minimumFocus, first: true };
      return;
    }
    if (now < focus.next || now - focus.since > 30 * minute) return;
    const entry = appEntry(app);
    if (!entry) return;
    const previous = records.get(app.id);
    const initial = focus.first;
    focus.first = false;
    focus.next = now + focusCreditInterval;
    if (initial && previous && now - previous.lastUsed < sessionCooldown) return;
    const score = previous && now - previous.lastUsed <= maxAge ? scoreAt(previous, now) : 0;
    records.set(app.id, { app: entry, score: score + (initial ? 1 : 0.6), lastUsed: now });
    if (records.size > 256) {
      const keep = new Set(ordered(now).slice(0, 256).map((row) => row.app.id));
      for (const id of records.keys()) if (!keep.has(id)) records.delete(id);
    }
    if (!pendingSave) {
      pendingSave = setTimeout(flush, 2500);
      pendingSave.unref();
    }
  }

  return {
    observe,
    flush,
    frequent: (now = Date.now()) => ordered(now).slice(0, 12).map((row) => row.app),
  };
}

module.exports = { createUsageTracker };
