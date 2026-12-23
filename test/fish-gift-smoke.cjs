// Run with electron test/fish-gift-smoke.cjs [path-to-app.asar] [--short-preview [staged-directory]].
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
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion,IntensiveWakeUpThrottling");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("mute-audio");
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
    path.resolve(process.argv[process.argv.indexOf("--short-preview") + 1] || path.join(__dirname, "../dist/short-gift-preview")),
    path.resolve(__dirname, "../gift-worker/worker.mjs")
  ) : null;
  app.on("browser-window-created", (_e, w) => {
    w.show = () => {};
    w.webContents.setBackgroundThrottling(false);
    w.webContents.on("console-message", (_e, level, line) => {
      if (level >= 2 && !line.includes("Electron Security Warning")) console.log(line.slice(0, 220));
    });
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
  // A never-shown native window can suspend requestAnimationFrame even with
  // background throttling disabled. Render the real card to an offscreen surface.
  require(path.join(root, "fish-gift-window")).register(
    e => ponds.has(BrowserWindow.fromWebContents(e.sender)), () => desktop,
    options => new BrowserWindow({ ...options, webPreferences: {
      ...options.webPreferences, offscreen: true, backgroundThrottling: false,
    } })
  );
  dialog.showSaveDialog = async (_w, opts) => ({ filePath: path.join(out, opts.defaultPath) });
  dialog.showOpenDialog = async () => ({ filePaths: [file] });
  const eggReady = "!!document.querySelector('#lucky-egg[open]:not(.busy)[data-mode=egg]')";
  const eggRevealed = "!!document.querySelector('#lucky-egg[data-mode=gift]')";
  async function card(w, sel, egg = false) {
    await click(w, sel);
    const c = await until(() => BrowserWindow.getAllWindows().find(x => !ponds.has(x)), "card");
    await waitFor(c, egg ? eggReady : "document.getElementById('actions')?.disabled === false");
    return c;
  }
  async function crack(c, purpose, shape = "egg") {
    await waitFor(c, eggReady);
    assert.equal(await js(c, 'document.getElementById("lucky-egg").dataset.purpose'), purpose);
    assert.equal(await js(c, 'document.getElementById("lucky-egg").dataset.shape'), shape);
    assert.equal(await js(c, 'document.getElementById("egg-name").textContent'),
      {egg:"一捏有鱼",pod:"七子莲蓬",lotus:"初绽荷花"}[shape]);
    await click(c, "#cta");
    await click(c, "#cta");
    await click(c, "#cta");
    assert.ok(await js(c, eggReady), "three taps must not open the egg");
    const wc = c.webContents;
    wc.debugger.attach();
    const { x, y } = await js(c, `(() => {
      const r = document.getElementById("cta").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    const mouse = (type, buttons) => wc.debugger.sendCommand("Input.dispatchMouseEvent", {
      type, button: "left", buttons, clickCount: 1, x, y
    });
    await mouse("mousePressed", 1);
    await waitFor(c, "!!document.querySelector('#lucky-egg[data-mode=breaking]')");
    await mouse("mouseReleased", 0);
    wc.debugger.detach();
    await waitFor(c, eggRevealed);
    assert.equal(await js(c, 'document.getElementById("egg-name").textContent'), "小满");
    assert.equal(await js(c, 'document.getElementById("story").textContent'), "忙的时候，也记得摸会儿鱼。");
    assert.match(await js(c, 'document.getElementById("hint").textContent'), /阿青/);
  }
  async function acceptEgg(c) {
    assert.equal(await js(c, 'document.getElementById("verb").textContent'), "放进池塘");
    await click(c, "#cta");
    await until(() => c.isDestroyed(), "egg released");
    await sleep(140);
  }
  async function finish(c, accept) {
    if (accept) await click(c, "#accept");
    else c.close();
    await until(() => c.isDestroyed(), "close");
    await sleep(120);
  }
  const [sender, receiver, other] = await Promise.all([pond("send"), pond("receive"), pond("receive")]);
  console.log("PASS isolated ponds loaded");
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
    const wrappedGifts = [];
    let c = await card(sender, "#gallery .g-card:last-child .gift-action");
    await js(c, 'sender.value="阿青";note.value="忙的时候，也记得摸会儿鱼。";note.oninput()');
    if (!i) {
      await sleep(240);
      fs.writeFileSync(path.join(out, "send.png"), (await c.webContents.capturePage()).toPNG());
      await click(c, "#picture");
      await waitFor(c, 'document.getElementById("status").textContent.includes("已保存")');
      await click(c, "#try-egg");
      await crack(c, "send");
      await click(c, "#cta");
      await waitFor(c, '!!document.querySelector("#lucky-egg[data-mode=free]")');
      await click(c, "#egg-card");
      await waitFor(c, '!document.querySelector("#lucky-egg")');
      assert.equal(await js(c, "sender.value"), "阿青");
      assert.deepEqual(await roster(sender), before);
      console.log("PASS sender egg preview and return to draft");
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
      await crack(web, "web");
      await click(web, "#egg-card");
      await waitFor(web, '!document.getElementById("steps").hidden');
      assert.match(await js(web, 'document.getElementById("art").getAttribute("aria-label")'), /小满.*阿青/);
      web.destroy();
    }
    if (!i) {
      for (const [shape, label] of [["pod", "七子莲蓬"], ["lotus", "初绽荷花"]]) {
        await click(c, 'input[value="' + shape + '"]');
        assert.ok((await js(c, 'document.getElementById("try-label").textContent')).includes(label));
        await click(c, "#try-egg");
        await waitFor(c, eggReady);
        await sleep(200);
        fs.writeFileSync(path.join(out, shape + "-send.png"), (await c.webContents.capturePage()).toPNG());
        await crack(c, "send", shape);
        await click(c, "#egg-card");
        await waitFor(c, '!document.getElementById("actions").disabled');
        assert.equal(await js(c, 'document.querySelector("[name=shape]:checked").value'), shape);
        assert.equal(await js(c, "note.value"), "忙的时候，也记得摸会儿鱼。");
        assert.deepEqual(await roster(sender), before);
        if (preview) {
          const previousSize = preview.stored.size;
          await click(c, "#short-link");
          await waitFor(c, '!document.getElementById("linked").hidden');
          assert.equal(preview.stored.size, previousSize + 1);
          assert.ok(copied.includes(label));
          const wrapped = copied;
          await click(c, "#again");
          await waitFor(c, 'document.getElementById("status").textContent.includes("已重新复制")');
          assert.equal(copied, wrapped);
          const web = new BrowserWindow({ show: false, width: 390, height: 844, useContentSize: true,
            webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true } });
          ponds.add(web);
          await web.loadURL(wrapped.match(/http:\/\/127\.0\.0\.1:\d+\/card\/#[^\s]+/)[0]);
          await crack(web, "web", shape);
          await click(web, "#egg-card");
          await waitFor(web, '!document.body.classList.contains("preparing")');
          assert.ok((await js(web, 'document.getElementById("play-egg").textContent')).includes(label));
          web.destroy();
          await click(c, "#edit");
        }
        await click(c, "#link");
        await waitFor(c, '!document.getElementById("linked").hidden');
        const wrappedMessage = copied;
        assert.ok(wrappedMessage.includes(label));
        fs.writeFileSync(path.join(out, shape + ".txt"), wrappedMessage);
        await click(c, "#save");
        await waitFor(c, '!document.getElementById("saved").hidden');
        file = path.join(out,"小满.tanglifish");
        assert.equal(require("../fish-gift-file").decode(fs.readFileSync(file)).gift.shape, shape);
        fs.copyFileSync(file, path.join(out, shape + ".tanglifish"));
        await click(c, "#copy");
        await until(() => copied?.includes(".tanglifish 文件") && copied.includes(label), "shape instructions");
        await click(c, "#edit");
        wrappedGifts.push({shape,wrappedMessage});
      }
      await click(c, 'input[value="egg"]');
    }
    await click(c, "#link");
    await waitFor(c, '!document.getElementById("linked").hidden');
    const message = copied;
    const [url, download] = message.match(/https?:\/\/\S+/g);
    assert.match(url, /#fish-v2=/);
    assert.equal(download, require("../web/gift-link").download);
    assert.match(message, /好运蛋/);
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
    // The application only allows one active desktop card across all screens.
    for (const { shape, wrappedMessage } of wrappedGifts) {
      file = path.join(out, shape + ".tanglifish");
      copied = wrappedMessage;
      const dest = await pond("wrapped-" + shape);
      await click(dest, "#btn-koi");
      const incoming = await card(dest, shape === "pod" ? "#gift-pick" : "#gift-paste", true);
      await crack(incoming, "receive", shape);
      await sleep(380);
      fs.writeFileSync(path.join(out, shape + "-receive.png"), (await incoming.webContents.capturePage()).toPNG());
      assert.deepEqual(await roster(dest), []);
      await acceptEgg(incoming);
      await waitFor(dest, "Pond.getCustoms().length === 1");
      assert.equal((await roster(dest))[0].gift.shape, shape);
      await dest.loadFile(path.join(root, "web/index.html"));
      await waitFor(dest, "window.Pond?.getCustoms().length === 1");
      await click(dest, "#btn-koi");
      const review = await card(dest, "#gift-gallery-list .gift-action");
      await click(review, "#try-egg");
      await waitFor(review, eggReady);
      assert.equal(await js(review, 'document.getElementById("lucky-egg").dataset.shape'), shape);
      await finish(review,false);
      const otherStyle = wrappedGifts.find(item => item.shape !== shape);
      copied = otherStyle.wrappedMessage;
      await click(dest, "#btn-koi");
      const rewrapped = await card(dest, "#gift-paste", true);
      assert.equal(await js(rewrapped,'document.getElementById("lucky-egg").dataset.purpose'), "duplicate");
      assert.equal(await js(rewrapped,'document.getElementById("lucky-egg").dataset.shape'), otherStyle.shape);
      await click(rewrapped, "#egg-card");
      await waitFor(rewrapped, '!document.getElementById("actions").disabled');
      await finish(rewrapped,true);
      assert.deepEqual((await roster(dest)).map(f => f.gift.shape), [shape]);
      dest.destroy();
      console.log("PASS wrapping preview, share, accept and replay", shape);
    }
    if (shortMessage) {
      copied = shortMessage;
      const shortReceiver = await pond("short-link");
      await click(shortReceiver, "#btn-koi");
      const received = await card(shortReceiver, "#gift-paste", true);
      await crack(received, "receive");
      assert.deepEqual(await roster(shortReceiver), []);
      await acceptEgg(received);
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
      c = await card(receiver, "#gift-pick", true);
      await crack(c, "receive");
      await click(c, "#egg-cancel");
      await until(() => c.isDestroyed(), "cancel");
      await sleep(140);
      assert.deepEqual(await roster(receiver), []);
      await js(receiver, 'window.original=Storage.prototype.setItem; Storage.prototype.setItem=()=>{throw Error()};void 0');
      c = await card(receiver, "#gift-pick", true);
      await click(c, "#egg-card");
      await waitFor(c, '!document.getElementById("actions").disabled');
      await finish(c, true);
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
    assert.equal(await js(c, "accept.textContent"), "放进池塘");
    await finish(c, false);
    assert.equal((await roster(receiver)).length, i);
    c = await card(receiver, i === 1 ? "#gift-pick" : "#gift-paste", true);
    if (!i) {
      await sleep(280);
      fs.writeFileSync(path.join(out, "egg.png"), (await c.webContents.capturePage()).toPNG());
    }
    await crack(c, "receive");
    assert.equal((await roster(receiver)).length, i);
    await sleep(400);
    fs.writeFileSync(path.join(out, "egg-" + id + ".png"), (await c.webContents.capturePage()).toPNG());
    await acceptEgg(c);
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
  await click(review, "#try-egg");
  await crack(review, "review");
  await click(review, "#egg-card");
  await waitFor(review, '!document.getElementById("actions").disabled');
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
