"use strict";
// Loopback-only acceptance fixture. Static card requests never contain the
// URL fragment. No upload, upstream proxy, directory listing or writable API.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");

const assets = ["fish-species.js", "fish-art.js", "fish-motion.js", "fish-card-art.js", "fish-card.svg", "gift-link.js",
  "fish-goldfish.png", "fish-crucian.png", "fish-grasscarp.png", "fish-ranchu.png", "fish-guppy.png", "fish-betta.png"];
const page = ["index.html", "page.css", "page.js"];
const setup = "Tangli-Fish-Card-Setup.exe";
const sample = "小满的送鱼消息.txt";

function stage(dest) {
  const root = path.resolve(__dirname, "..");
  fs.mkdirSync(path.join(dest, "card"), { recursive: true });
  for (const [dir, files] of [["web", assets], ["gift-site", page]]) {
    for (const file of files) fs.copyFileSync(path.join(root, dir, file), path.join(dest, "card", file));
  }
  for (const file of [setup, "Tangli-Fish-Card.exe"]) fs.copyFileSync(path.join(root, "dist", file), path.join(dest, file));
  fs.copyFileSync(path.join(root, "dist/gift-test/koi.txt"), path.join(dest, sample));
  fs.copyFileSync(__filename, path.join(dest, "preview.cjs"));
  fs.writeFileSync(path.join(dest, "开始验收.cmd"), '@echo off\r\nchcp 65001 >nul\r\nnode "%~dp0preview.cjs"\r\nif errorlevel 1 pause\r\n');
}

function serve(dest) {
  const { prefix, origin, download } = require(path.join(dest, "card", "gift-link"));
  const addr = new URL(origin);
  if (addr.hostname !== "127.0.0.1") throw new Error("This fixture may only run on loopback");
  const url = fs.readFileSync(path.join(dest, sample), "utf8").split(/\s/).find(s => s.startsWith(prefix));
  if (!url || !/^[\w-]+$/.test(url.slice(prefix.length))) throw new Error("Missing sample card");
  const routes = new Map([...page, ...assets].map(file => ["/card/" + file, "card/" + file]));
  routes.set("/card/", "card/index.html");
  routes.set("/" + setup, setup);
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
    ".svg": "image/svg+xml", ".exe": "application/octet-stream" };
  const server = http.createServer((req, res) => {
    if (req.headers.host !== addr.host || !["GET", "HEAD"].includes(req.method)) return res.writeHead(403).end();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (req.url === "/") {
      return res.writeHead(200, { "Content-Type": types[".html"] }).end(`<!doctype html>
        <html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>收到一条鱼 · 本机验收</title><link rel="stylesheet" href="/card/page.css">
        <script defer src="/card/fish-species.js"></script><script defer src="/card/gift-link.js"></script>
        <script defer src="/sample.js"></script>
        <main><section><header>塘里 <span>本机验收</span></header><h1>送你一条鱼</h1>
        <p>试试朋友收到消息后的两个入口。</p>
        <a id="url" href="${url}" target="_blank" rel="noopener">查看鱼卡 · 锦鲤小满</a>
        <a href="${download}" download>下载塘里 · Windows 验收版</a>
        <button id="copy">复制整条送鱼消息</button><div id="feedback" role="status"></div>
        <p>打开验收版，右键水面 → 自绘鱼 → 收鱼，点「粘贴并收下」。</p>
        <footer>预览期间请保持命令窗口开启。安装包和便携版都使用独立的验收数据。</footer>
        </section></main></html>`);
    }
    if (req.url === "/sample.js") {
      return res.writeHead(200, { "Content-Type": types[".js"] }).end(`
        document.getElementById("copy").onclick = async () => {
          const feedback = document.getElementById("feedback");
          try {
            await navigator.clipboard.writeText(GiftLink.message(document.getElementById("url").href));
            feedback.textContent = "已复制，去塘里收下小满吧。";
          } catch { feedback.textContent = "请从验收目录里的「小满的送鱼消息.txt」复制。"; }
        };`);
    }
    const file = routes.get(req.url);
    if (!file) return res.writeHead(404).end();
    const target = path.join(dest, file);
    fs.stat(target, (err, stat) => {
      if (err) return res.writeHead(404).end();
      if (file === setup) res.setHeader("Content-Disposition", 'attachment; filename="' + setup + '"');
      res.writeHead(200, { "Content-Type": types[path.extname(file)], "Content-Length": stat.size });
      if (req.method === "HEAD") return res.end();
      const stream = fs.createReadStream(target);
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    });
  });
  return server.listen(Number(addr.port), addr.hostname);
}
if (require.main === module) {
  if (process.argv[2] === "--stage") stage(path.resolve(process.argv[3]));
  else serve(__dirname).on("listening", function () {
    const url = "http://127.0.0.1:" + this.address().port + "/";
    console.log("在本机打开 " + url + "，关闭此窗口即可结束预览。");
    spawn("explorer.exe", [url], { windowsHide: true }).on("error", () => console.log("请手动打开上面的地址。"));
  }).on("error", err => {
    console.error("请检查是否已打开预览，或端口被其他程序占用。", err.code);
    process.exitCode = 1;
  });
}
module.exports = { stage, serve };
