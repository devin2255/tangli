// Run with electron test/fish-gift-smoke.cjs [path-to-app.asar].
// Real preload/renderer/IPC, isolated ponds, deterministic file dialogs.
const { app, BrowserWindow, dialog, ipcMain, clipboard, shell } = require("electron");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const out = path.resolve(__dirname, "../dist/gift-test");
const shortPreview = process.argv.includes("--short-preview");
if (shortPreview) process.env.TANGLI_SHORT_GIFT_PREVIEW = "1";
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", out);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
const js = (w, s) => w.webContents.executeJavaScript(s);
const click = (w, sel) => js(w, "document.querySelector(" + JSON.stringify(sel) + ").click()");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 200; i++) {
    const result = await fn();
    if (result) return result;
    await sleep(50);
  }
  for (const w of BrowserWindow.getAllWindows()) {
    console.log(await js(w, 'document.getElementById("toast")?.textContent || document.body.innerText.slice(-250)'));
  }
  throw new Error("Timeout: " + what);
}
const waitFor = (w, s) => until(() => js(w, s), s);
app.whenReady().then(async () => {
  const preview = shortPreview ? await require("../tools/short-gift-preview.cjs").start(
    path.resolve(__dirname, "../dist/short-gift-preview"), path.resolve(__dirname, "../gift-worker/worker.mjs")
  ) : null;
  app.on("browser-window-created", (_e, w) => {
    w.show = () => {};
    w.webContents.backgroundThrottling = false;
  });
  for (const k of ["wallpaper:state", "wallpaper:dock-glass", "music:state", "scene:preview-state", "music:rhythm-enabled"])
    ipcMain.handle(k, () => ({}));
  const ponds = new Set();
  async function pond(partition) {
    const w = new BrowserWindow({ show: false, width: 1120, height: 720,
      webPreferences: { preload: path.join(root, "preload.js"), partition, sandbox: true } });
    ponds.add(w);
    await w.loadFile(path.join(root, "web/index.html"));
    return w;
  }
  let desktop = false, file, copied, revealed;
  shell.showItemInFolder = file => { revealed = file; };
  clipboard.writeText = text => { copied = text; };
  clipboard.readText = () => copied;
  require(path.join(root, "fish-gift-window")).register(e => ponds.has(BrowserWindow.fromWebContents(e.sender)), () => desktop);
  dialog.showSaveDialog = async (_w, opts) => ({ filePath: path.join(out, opts.defaultPath) });
  dialog.showOpenDialog = async () => ({ filePaths: [file] });
  async function card(w, sel) {
    await click(w, sel);
    const c = await until(() => BrowserWindow.getAllWindows().find(x => !ponds.has(x)), "card");
    await waitFor(c, "document.getElementById('actions')?.disabled === false");
    return c;
  }
  async function finish(c, accept) {
    if (accept) await click(c, "#accept");
    else c.close();
    await until(() => c.isDestroyed(), "close");
    await sleep(120);
  }
  const sender = await pond("send"), receiver = await pond("receive"), other = await pond("receive");
  const roster = w => js(w, 'JSON.parse(localStorage.getItem("bitan.customs") || "[]")');
  for (const [i, { id }] of require("../web/fish-species").species.entries()) {
    desktop = i > 0;
    await click(sender, "#btn-koi");
    await js(sender, `(() => {
      const p = document.createElement("canvas"); p.width = 640; p.height = 280;
      const g = p.getContext("2d"); g.fillStyle = "#e94d38";
      g.fill(new Path2D("M430 126 C403 91 374 116 389 140 C400 155 415 163 430 173 C451 157 476 143 474 127 C472 105 447 102 430 126"));
      for (const [x,y,r] of [[532,137,30],[303,105,37],[235,157,19]]) { g.beginPath(); g.arc(x,y,r,0,6.29); g.fill(); }
      Pond.addCustom({name:"小满",species:"${id}",scale:1.15,v:${i ? 3 : 2},src:Pond.exportPaint(p)});
    })()`);
    await waitFor(sender, '(()=>{try{return !!Pond.customPaint(Pond.getCustoms().at(-1).num)}catch{return false}})()');
    if (id !== "koi") {
      // Stage the exact neutral base used at runtime (no user paint).
      const base = await js(sender, `PondFishArt.speciesArt["${id}"].variants[0].sprite.toDataURL()`);
      fs.writeFileSync(path.join(out, "sprite-" + id + ".png"), Buffer.from(base.split(",")[1], "base64"));
    }
    const before = await roster(sender);
    let shortMessage;
    let c = await card(sender, "#gallery .g-card:last-child .gift-action");
    await js(c, 'sender.value="阿青";note.value="忙的时候，也记得摸会儿鱼。";note.oninput()');
    if (!i) {
      await sleep(240);
      fs.writeFileSync(path.join(out, "send.png"), (await c.webContents.capturePage()).toPNG());
      await click(c, "#picture");
      await waitFor(c, 'document.getElementById("status").textContent.includes("已保存")');
    }
    if (preview && !i) {
      await click(c, "#short-link");
      await waitFor(c, '!document.getElementById("linked").hidden');
      shortMessage = copied;
      const url = shortMessage.match(/http:\/\/127\.0\.0\.1:\d+\/card\/#[^\s]+/)[0];
      await click(c, "#again");
      await waitFor(c, 'document.getElementById("status").textContent.includes("已重新复制")');
      assert.equal(copied, shortMessage);
      assert.equal(preview.stored.size, 1);
      await click(c, "#edit");
      const web = new BrowserWindow({ show: false, width: 900, height: 700,
        webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true } });
      ponds.add(web);
      await web.loadURL(url);
      await waitFor(web, '!document.getElementById("steps").hidden');
      assert.match(await js(web, 'document.getElementById("art").getAttribute("aria-label")'), /小满.*阿青/);
      web.destroy();
    }
    await click(c, "#link");
    await waitFor(c, '!document.getElementById("linked").hidden');
    const message = copied;
    const [url, download] = message.match(/https?:\/\/\S+/g);
    assert.match(url, /#fish-v2=/);
    assert.equal(download, "https://github.com/devin2255/tangli/releases/latest");
    fs.writeFileSync(path.join(out, id + ".txt"), message);
    if (!i) {
      fs.writeFileSync(path.join(out, "小满的送鱼链接.txt"), message);
      await sleep(240);
      fs.writeFileSync(path.join(out, "linked.png"), (await c.webContents.capturePage()).toPNG());
    }
    await click(c, "#save");
    await waitFor(c, '!document.getElementById("saved").hidden');
    if (!i) {
      await click(c, "#reveal");
      await until(() => revealed?.endsWith("小满.tanglifish"), "reveal");
      await waitFor(c, 'document.getElementById("actions").disabled === false');
    }
    await click(c, "#copy");
    await until(() => copied?.includes(".tanglifish 文件") && copied.includes(download), "copy");
    await finish(c, false);
    assert.deepEqual(await roster(sender), before);
    if (shortMessage) {
      copied = shortMessage;
      const shortReceiver = await pond("short-link");
      await click(shortReceiver, "#btn-koi");
      await click(shortReceiver, "#gift-paste");
      await waitFor(shortReceiver, "Pond.getCustoms().length === 1");
      assert.equal((await roster(shortReceiver))[0].src, before.at(-1).src);
      assert.equal((await roster(shortReceiver))[0].gift.note, "忙的时候，也记得摸会儿鱼。");
      console.log("PASS short link upload, copy again, web preview, clipboard import and saved pixels");
      shortReceiver.destroy();
    }
    file = path.join(out, "小满.tanglifish");
    await click(receiver, "#btn-koi");
    if (!i) {
      fs.copyFileSync(file, path.join(out, "锦鲤小满.tanglifish"));
      copied = message.replace(url, url.slice(0, -1));
      await click(receiver, "#gift-paste");
      await waitFor(receiver, 'document.getElementById("toast").textContent.includes("不完整")');
      assert.deepEqual(await roster(receiver), []);
      c = await card(receiver, "#gift-pick");
      await finish(c, false);
      assert.deepEqual(await roster(receiver), []);
      await js(receiver, 'window.original=Storage.prototype.setItem; Storage.prototype.setItem=()=>{throw Error()};void 0');
      await finish(await card(receiver, "#gift-pick"), true);
      assert.equal(await js(receiver, "Pond.getCustoms().length"), 0);
      await js(receiver, "Storage.prototype.setItem=window.original;void 0");
    }
    copied = message;
    c = await card(receiver, "#gift-preview");
    if (!i) {
      await sleep(240);
      fs.writeFileSync(path.join(out, "receive.png"), (await c.webContents.capturePage()).toPNG());
      c.setContentSize(660, 420);
      await sleep(200);
      assert.ok(await js(c, "accept.getBoundingClientRect().bottom < innerHeight && document.body.scrollWidth <= innerWidth"));
    }
    assert.equal(await js(c, "accept.textContent"), "放进我的池塘");
    await finish(c, false);
    assert.equal((await roster(receiver)).length, i);
    await click(receiver, "#gift-paste");
    await waitFor(other, "Pond.getCustoms().length === " + (i + 1));
    const last = (await roster(receiver)).at(-1);
    assert.equal(last.species, id);
    assert.equal(last.scale, 1.15);
    assert.equal(last.src, before.at(-1).src);
    assert.equal(last.gift.sender, "阿青");
    copied = url;
    await click(receiver, "#btn-koi");
    await click(receiver, "#gift-paste");
    await waitFor(receiver, 'document.getElementById("toast").textContent.includes("已经收过")');
    await click(receiver, "#btn-koi");
    c = await card(receiver, "#gift-pick");
    assert.match(await js(c, "intro.textContent"), /已经收下/);
    await finish(c, false);
    assert.equal((await roster(receiver)).length, i + 1);
    console.log("PASS", id);
  }
  await receiver.loadFile(path.join(root, "web/index.html"));
  await click(receiver, "#btn-koi");
  const c = await card(receiver, "#gift-pick");
  assert.match(await js(c, "intro.textContent"), /已经收下/);
  await finish(c, true);
  await click(receiver, "#btn-koi");
  const review = await card(receiver, "#gift-gallery-list .gift-action");
  assert.equal(await js(review, "note.value"), "忙的时候，也记得摸会儿鱼。");
  assert.equal(await js(review, "accept.textContent"), "在池塘里找它");
  await finish(review, true);
  assert.equal((await roster(receiver)).length, 7);
  await click(receiver, "#btn-koi");
  file = path.join(out, "broken.tanglifish");
  fs.writeFileSync(file, "broken");
  await click(receiver, "#gift-pick");
  await waitFor(receiver, 'document.getElementById("toast").textContent.includes("损坏")');
  await click(receiver, "#gift-gallery-list .g-card button:last-child");
  assert.equal((await roster(receiver)).length, 7);
  await click(receiver, "#gift-gallery-list .g-card button:first-of-type");
  assert.equal((await roster(receiver)).length, 6);
  await waitFor(other, "Pond.getCustoms().length === 6");
  console.log("PASS reload, duplicate, review, locate, cancel, quota failure and sync");
  preview?.server.close();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
