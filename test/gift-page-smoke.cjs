// electron test/gift-page-smoke.cjs <output folder> [--public] [--software]
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const links = require("../web/gift-link");
const online = process.argv.includes("--public");
const software = process.argv.includes("--software");
const origin = online ? links.origin : links.localOrigin;
const download = online ? links.download : links.localDownload;
const prefix = online ? links.prefix : links.localPrefix;
const dest = path.resolve(process.argv[2]);
const out = path.resolve(__dirname, "../dist/gift-test");
const wait = ms => new Promise(r => setTimeout(r, ms));
async function digest(file) {
  const h = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
app.setPath("userData", path.join(out, "page-profile"));
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.commandLine.appendSwitch("mute-audio");
if (software) app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.whenReady().then(async () => {
  const server = online ? null : require(path.join(dest, "preview.cjs")).serve(dest);
  if (server) await once(server, "listening");
  const win = new BrowserWindow({ show: false, width: 1100, height: 750, useContentSize: true,
    webPreferences: { partition: "public-card", sandbox: true, offscreen: true, webgl: !software, backgroundThrottling: false } });
  const wc = win.webContents;
  wc.on("console-message", (_e, level, line) => {
    if (level >= 2 && !line.includes("Electron Security Warning")) console.log(line.slice(0, 180));
  });
  const js = s => wc.executeJavaScript(s, true);
  const click = id => js("document.getElementById('" + id + "').click()");
  const until = async condition => {
    for (let n = 0; n < (online ? 480 : 220); n++) {
      if (await js(condition)) return;
      await wait(60);
    }
    throw Error("Timed out waiting for " + condition + " " + await js("document.body.innerText.slice(-200)"));
  };
  const egg = state => until("!!document.querySelector('#lucky-egg[open]:not(.busy)[data-mode=" + state + "]')");
  const copy = () => js(`(async () => {
    let copied;
    navigator.clipboard.writeText = async value => { copied = value; };
    await document.getElementById("copy").onclick();
    return copied;
  })()`);
  function cardURL(id) {
    return fs.readFileSync(path.join(out, id + ".txt"), "utf8").split(/\s+/)
      .find(s => s.startsWith(links.prefix)).replace(links.prefix, prefix);
  }
  await win.loadURL(origin + "/");
  if (online) {
    for (let n = 0; n < 300 && (!wc.getURL().startsWith(prefix) || wc.isLoading()); n++) await wait(100);
    assert.ok(wc.getURL().startsWith(prefix), "public sample redirected");
    assert.equal(require("../fish-gift-file").decodeLink(wc.getURL()).name, "小满");
    console.log("PASS public landing card");
  } else {
    assert.equal(await copy(), links.message(cardURL("koi")));
    const saved = path.join(out, "browser-setup.exe");
    const received = new Promise(resolve => wc.session.once("will-download", (_event, item) => {
      item.setSavePath(saved);
      item.once("done", (_event, state) => resolve(state));
    }));
    await js('document.querySelector("a[download]").click()');
    assert.equal(await received, "completed");
    assert.equal(await digest(saved), await digest(path.join(dest, path.basename(download))));
  }
  if (!online) {
    const codec = require("../fish-gift-file");
    const koi = codec.decodeLink(cardURL("koi"));
    win.setContentSize(390, 844);
    for (const shape of ["pod", "lotus"]) {
      const shared = await codec.encodeLink({ ...koi, ...koi.gift, shape }, koi.pixels);
      const url = shared.replace(links.prefix, prefix);
      await win.loadURL("about:blank");
      await win.loadURL(url);
      await egg("egg");
      assert.equal(await js('document.getElementById("lucky-egg").dataset.shape'), shape);
      if (software) assert.ok(await js('!!document.getElementById("scene").getContext("2d")'));
      await wait(300);
      const shot = async step => fs.writeFileSync(path.join(dest, shape + "-" + step + ".png"), (await wc.capturePage()).toPNG());
      await shot("mobile");
      wc.debugger.attach();
      await wc.debugger.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
      const touch = (type, ...points) => wc.debugger.sendCommand("Input.dispatchTouchEvent", {
        type, touchPoints: points.map(([x, y], i) => ({ x: 195 + x * 80, y: 401 - y * 80, id: i + 1 }))
      });
      async function drag(x,y,dx,dy) {
        await touch("touchStart",[x,y]);
        for (let n = 1; n <= 5; n++) {
          await touch("touchMove",[x + dx*n/5,y + dy*n/5]);
          await wait(32);
        }
        await touch("touchEnd");
      }
      const done = n => until("document.getElementById('lucky-egg').dataset.done === '" + n + "'");
      // A tap has no drag. Several round trips to a slow renderer are a long press.
      await touch("touchStart",[.04,.32]);
      await touch("touchEnd");
      await wait(360);
      await done(0);
      await click("egg-reset");
      if (shape === "pod") {
        for (let i=0; i<7; i++) {
          const a=(i-1)*Math.PI/3, r=i ? .772 : 0;
          await drag(r*Math.sin(a),.30-.623*r*Math.cos(a),0,-.33);
          await done(i+1);
        }
        await touch("touchStart",[-.88,0],[.88,0]);
        await touch("touchMove",[-.21,0],[.21,0]);
        await egg("breaking");
        await touch("touchEnd");
      } else {
        for (const [i,[x,y]] of [[-.9,-.3],[.86,-.25],[.05,-.48],[.44,.54],[-.36,.62]].entries()) {
          await drag(x,y,Math.sign(x)*.63,-.57);
          await done(i+1);
          await wait(330);
        }
      }
      wc.debugger.detach();
      await egg("gift");
      assert.equal(await js('document.getElementById("egg-name").textContent'), koi.name);
      await wait(420);
      await shot("reveal");
      await click("cta");
      await egg("free");
      await click("egg-card");
      await until('!document.body.classList.contains("preparing")');
      assert.equal(await copy(), url);
      await click("play-egg");
      await egg("egg");
      assert.equal(await js('document.getElementById("lucky-egg").dataset.shape'), shape);
      await click("egg-card");
      console.log("Web touch, reveal, replay PASS",shape);
    }
  }
  for (const { id, name } of require("../web/fish-species").species) {
    win.setContentSize(1100, 750);
    const url = cardURL(id);
    await win.loadURL("about:blank");
    await win.loadURL(url);
    await egg("egg");
    if (software) assert.ok(await js('!!document.getElementById("scene").getContext("2d")'));
    const shot = async key => fs.writeFileSync(path.join(dest, key + ".png"), (await wc.capturePage()).toPNG());
    wc.debugger.attach();
    if (id === "koi") {
      win.setContentSize(390, 844);
      await until("innerWidth === 390 && innerHeight === 844");
      await wait(400);
      await shot("手机好运蛋");
      const touch = (type, xs) => wc.debugger.sendCommand("Input.dispatchTouchEvent", {
        type, touchPoints: xs.map((x, i) => ({ x, y: 396, id: i + 1 }))
      });
      await wc.debugger.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
      await touch("touchStart", [125, 265]);
      await wait(330);
      await shot("夹住");
      await touch("touchMove", [145, 245]);
      await wait(360);
      await egg("egg");
      await shot("双指变形");
      for (let i = 0; i < 3; i++) {
        await touch("touchMove", [172, 218]);
        await wait(630);
        await egg("egg");
        await touch("touchMove", [125, 265]);
        await wait(360);
      }
      await touch("touchEnd", []);
      await wait(1200);
      await egg("egg");
      await shot("双指留痕");
      await touch("touchStart", [125, 265]);
      await touch("touchMove", [172, 218]);
      await egg("breaking");
      await touch("touchEnd", []);
    } else {
      await until("innerWidth === 1100 && innerHeight === 750");
      const mouse = (type, x) => wc.debugger.sendCommand("Input.dispatchMouseEvent", {
        type, x, y: 337, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1
      });
      if (id === "goldfish") {
        for (let i = 0; i < 6; i++) {
          await mouse("mousePressed", 550);
          await mouse("mouseReleased", 550);
        }
        await wait(750);
        await egg("egg");
        await shot("静置");
        await mouse("mousePressed", 550);
        await wait(1700);
        await egg("egg");
        await shot("点按");
        await mouse("mouseReleased", 550);
        await wait(940);
        await shot("正面留痕");
        await mouse("mousePressed", 461);
        await mouse("mouseMoved", 651);
        await mouse("mouseReleased", 651);
        await wait(700);
        await egg("egg");
        await click("egg-reset");
      }
      for (let i = 0; i < 3; i++) {
        const first = id === "goldfish" && i === 0;
        const start = i === 1 ? 639 : 461;
        const end = i === 1 ? 510 : 590;
        await mouse("mousePressed", start);
        if (first) {
          await wait(320);
          await shot("侧压");
        }
        await mouse("mouseMoved", end);
        await wait(first ? 2300 : 630);
        await egg("egg");
        if (first) await shot("裂纹");
        await mouse("mouseReleased", end);
        await wait(first ? 1250 : 260);
        await egg("egg");
        if (first) await shot("留痕");
        if (id === "goldfish" && i === 1) {
          await wait(950);
          await shot("两侧留痕");
        }
      }
      await mouse("mousePressed", 461);
      await mouse("mouseMoved", 590);
      await egg("breaking");
      await mouse("mouseReleased", 590);
    }
    wc.debugger.detach();
    await egg("gift");
    assert.equal(await js('document.getElementById("egg-name").textContent'), "小满");
    assert.ok(await js('document.getElementById("hint").textContent.includes(' + JSON.stringify(name) + ')'));
    assert.equal(await js('document.getElementById("egg-download").href'), download);
    assert.ok(await js('document.getElementById("egg-copy").getBoundingClientRect().bottom <= innerHeight'));
    if (id === "koi") {
      await wait(480);
      await shot("捏开好运蛋");
      await click("cta");
      await egg("free");
      await js('navigator.clipboard.writeText = async value => { window.copied = value; }; void 0');
      await click("egg-copy");
      assert.equal(await js("window.copied"), url);
      win.setContentSize(1100, 750);
    } else await click("egg-card");
    await until('!document.querySelector("#lucky-egg") && !document.body.classList.contains("preparing")');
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
      await click("play-egg");
      await egg("egg");
      await click("egg-card");
      await until('!document.querySelector("#lucky-egg")');
    }
    const copied = await copy();
    assert.equal(copied, url);
    assert.equal(require("../fish-gift-file").decodeLink(copied).species, id);
    console.log("Web card PASS", id);
  }
  await win.loadURL("about:blank");
  await win.loadURL(prefix + "broken");
  await until('!document.body.classList.contains("preparing")');
  assert.equal(await js('document.querySelector("#title").textContent'), "鱼卡没能打开");
  console.log("PASS download destination, copy, mobile layout and corrupted link");
  server?.close();
  win.destroy();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => app.exit(1), online ? 300000 : 190000).unref();
