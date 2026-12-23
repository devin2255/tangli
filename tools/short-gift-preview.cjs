"use strict";
// Local acceptance only. No cloud credentials, billing or persistent uploads.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pathToFileURL } = require("node:url");

const host = "127.0.0.1:41874";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript",
  ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };

async function start(directory, workerPath, { now = Date.now } = {}) {
  const { default: worker } = await import(pathToFileURL(workerPath).href);
  const stored = new Map();
  const env = {
    GIFTS: {
      get(id) {
        const entry = stored.get(id);
        if (!entry) return null;
        if (now() >= entry.expires) { stored.delete(id); return null; }
        return entry.data;
      },
      put(id, data, { expirationTtl }) {
        stored.set(id, { data, expires: now() + 1000 * expirationTtl });
      }
    },
    GIFT_UPLOADS: { limit: () => ({ success: true }) }
  };
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== host) return res.writeHead(403).end();
      const { pathname } = new URL(req.url, "http://" + host);
      if (pathname.startsWith("/api/")) {
        const headers = { ...req.headers, "CF-Connecting-IP": "127.0.0.1" };
        // The local static page and its API are same-origin.
        if (headers.origin === "http://" + host && req.method === "GET") delete headers.origin;
        const request = new Request("http://" + host + pathname.slice(4), {
          method: req.method, headers, ...(req.method === "PUT" ? { body: Readable.toWeb(req), duplex: "half" } : {})
        });
        const response = await worker.fetch(request, env);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
        return;
      }
      if (req.method !== "GET") return res.writeHead(405).end();
      const rel = pathname === "/card/" ? "index.html" : /^\/card\/((?:lucky-egg\/)?[a-z0-9-]+\.[a-z0-9]+)$/i.exec(pathname)?.[1];
      const type = rel && types[path.extname(rel)];
      if (!type) return res.writeHead(404).end();
      const content = fs.readFileSync(path.join(directory, "card", rel));
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(content);
    } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(41874, "127.0.0.1", resolve);
  });
  return { server, stored };
}
module.exports = { start };

async function main() {
  const { spawnSync, spawn } = require("node:child_process");
  if (process.argv[2] === "--stage") {
    const output = path.resolve(process.argv[3]);
    const repo = path.resolve(__dirname, "..");
    const staticSite = spawnSync(process.execPath, [path.join(__dirname, "gift-preview.cjs"), "--public", output],
      { cwd: repo, stdio: "inherit" });
    if (staticSite.status !== 0) throw new Error("无法生成验收网页");
    const codec = require("../fish-gift-file");
    const fish = codec.decodeLink(fs.readFileSync(path.join(repo, "dist/gift-test/koi.txt"), "utf8"));
    fs.writeFileSync(path.join(output, "sample.gz"), await codec.packLink({ ...fish, ...fish.gift }, fish.pixels));
    fs.copyFileSync(path.join(repo, "gift-worker/worker.mjs"), path.join(output, "worker.mjs"));
    fs.copyFileSync(__filename, path.join(output, "preview.cjs"));
    const portable = process.argv[4] ? path.resolve(process.argv[4]) : path.join(repo, "dist/Tangli-Short-Gift-Test.exe");
    fs.copyFileSync(portable, path.join(output, "Tangli-Short-Gift-Test.exe"));
    fs.writeFileSync(path.join(output, "开始短链接验收.cmd"),
      '@echo off\r\nchcp 65001 >nul\r\nset "TANGLI_SHORT_GIFT_PREVIEW=1"\r\n' +
      'set "TANGLI_TEST_MODE=1"\r\nset "TANGLI_TEST_USER_DATA=%~dp0profile"\r\n' +
      'node "%~dp0preview.cjs"\r\nif errorlevel 1 pause\r\n');
    return;
  }
  const cloud = require("./card/gift-cloud");
  const { server } = await start(__dirname, path.join(__dirname, "worker.mjs"));
  try {
    const link = await cloud.publish(fs.readFileSync(path.join(__dirname, "sample.gz")), cloud.localEndpoint);
    console.log("本机示例鱼卡 " + link + "\n请保持此窗口开启。");
    spawn("explorer.exe", [link], { windowsHide: true }).on("error", () => {});
    spawn(path.join(__dirname, "Tangli-Short-Gift-Test.exe"), [], { detached: true, windowsHide: true, stdio: "ignore" })
      .on("error", error => console.error(error.message)).unref();
  } catch (error) { server.close(); throw error; }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
