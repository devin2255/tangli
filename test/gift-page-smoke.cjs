// electron test/gift-page-smoke.cjs <folder staged by tools/gift-preview.cjs>
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const { origin, download, prefix } = require("../web/gift-link");
const dest = path.resolve(process.argv[2]);
const out = path.resolve(__dirname, "../dist/gift-test");
const wait = ms => new Promise(r => setTimeout(r, ms));
async function digest(file) {
  const h = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
app.setPath("userData", out);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.whenReady().then(async () => {
  const server = require(path.join(dest, "preview.cjs")).serve(dest);
  await once(server, "listening");
  const win = new BrowserWindow({ show: false, width: 1100, height: 750, useContentSize: true,
    webPreferences: { partition: "public-card", sandbox: true, offscreen: true, backgroundThrottling: false } });
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s, true);
  const copy = () => js(`(async () => {
    let copied;
    navigator.clipboard.writeText = async value => { copied = value; };
    await document.getElementById("copy").onclick();
    return copied;
  })()`);
  await win.loadURL(origin);
  const sample = fs.readFileSync(path.join(out, "koi.txt"), "utf8");
  assert.equal(await copy(), sample);
  const saved = path.join(out, "browser-setup.exe");
  const received = new Promise(resolve => wc.session.once("will-download", (_event, item) => {
    item.setSavePath(saved);
    item.once("done", (_event, state) => resolve(state));
  }));
  await js('document.querySelector("a[download]").click()');
  assert.equal(await received, "completed");
  assert.equal(await digest(saved), await digest(path.join(dest, path.basename(download))));
  for (const { id, name } of require("../web/fish-species").species) {
    const url = fs.readFileSync(path.join(out, id + ".txt"), "utf8").split(/\s+/).find(s => s.startsWith(prefix));
    await win.loadURL("about:blank");
    await win.loadURL(url);
    for (let n = 0; n < 80 && await js('document.querySelector("#steps").hidden'); n++) await wait(60);
    assert.equal(await js('document.querySelector("#title").textContent'), "送你一条鱼");
    assert.equal(await js('document.querySelector("#download").href'), download);
    assert.ok((await js('document.querySelector("#art").getAttribute("aria-label")')).includes(name));
    const frame = () => js('document.querySelector("#swim").toDataURL()');
    const before = await frame();
    await wait(300);
    if (!await js('matchMedia("(prefers-reduced-motion: reduce)").matches')) {
      let moved = false;
      for (let i = 0; i < 15 && !moved; i++) { await wait(150); moved = await frame() !== before; }
      assert.ok(moved, "static " + id + " image of length " + before.length);
    }
    if (id === "koi") {
      fs.writeFileSync(path.join(dest, "网页鱼卡.png"), (await wc.capturePage()).toPNG());
      win.setContentSize(390, 844);
      await wait(240);
      assert.ok(await js("document.body.scrollWidth <= innerWidth"));
      fs.writeFileSync(path.join(dest, "窄屏鱼卡.png"), (await wc.capturePage()).toPNG());
    }
    assert.equal(await copy(), url);
    console.log("Web card PASS", id);
  }
  await win.loadURL("about:blank");
  await win.loadURL(prefix + "broken");
  await wait(250);
  assert.equal(await js('document.querySelector("#title").textContent'), "鱼卡没能打开");
  console.log("PASS download, copy, mobile layout and corrupted link");
  server.close();
  win.destroy();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(1), 60000).unref();
