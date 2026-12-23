"use strict";
const { BrowserWindow, ipcMain, dialog, screen, clipboard, shell } = require("electron");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const files = require("./fish-gift-file");
const GiftLink = require("./web/gift-link");
const cloud = require("./web/gift-cloud");

const cardPath = path.join(__dirname, "web", "fish-card.html");
const pondPath = path.join(__dirname, "web", "index.html");
const giftFilter = { name: "塘里送鱼文件", extensions: ["tanglifish"] };
const pngPrefix = "data:image/png;base64,";

function localFrame(event, file) {
  try {
    return event.senderFrame.frameTreeNodeId === event.sender.mainFrame.frameTreeNodeId &&
      fileURLToPath(event.senderFrame.url) === file;
  } catch { return false; }
}

function register(fromPond, onDesktop, createCard = options => new BrowserWindow(options)) {
  const preview = require("./package.json").localGiftPreview === true && process.env.TANGLI_SHORT_GIFT_PREVIEW === "1";
  const service = preview ? cloud.localEndpoint : cloud.endpoint;
  let active;
  const pond = event => localFrame(event, pondPath) && fromPond(event);
  const card = event => active && event.sender === active.win.webContents && localFrame(event, cardPath);
  function handle(action, allowed, run) {
    ipcMain.handle("fish-gift:" + action, async (event, ...args) => {
      if (!allowed(event)) return { error: "请从塘里重新打开" };
      try { return await run(event, ...args); }
      catch (err) {
        return { error: err.code ? "文件操作失败，请检查文件位置、磁盘空间和权限" : err.message };
      }
    });
  }
  function focusExisting() {
    if (!active) return false;
    active.win.show();
    active.win.focus();
    return true;
  }
  handle("paste", pond, () => {
    if (focusExisting()) return null;
    return files.readLink(clipboard.readText(), service);
  });
  handle("pick", pond, async (event) => {
    if (focusExisting()) return null;
    const options = { title: "收鱼 · 选择朋友发来的送鱼文件", properties: ["openFile"], filters: [giftFilter] };
    const result = onDesktop() ? await dialog.showOpenDialog(options) :
      await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), options);
    return result.canceled ? null : files.readGift(result.filePaths[0]);
  });
  // A wallpaper child of WorkerW can't reliably focus text inputs or the IME.
  // Use a short-lived, independently focusable window on the originating display.
  handle("preview", pond, (event, data) => {
    if (focusExisting()) return null;
    if (!["send", "receive", "review", "duplicate"].includes(data?.mode) ||
        ![data.portrait, data.sprite].every(src => typeof src === "string" &&
          src.startsWith(pngPrefix) && src.length <= 1600000)) throw new Error("鱼卡生成失败");
    const owner = event.sender, parent = BrowserWindow.fromWebContents(owner);
    const area = screen.getDisplayMatching(parent.getBounds()).workArea;
    const width = Math.min(area.width, 910), height = Math.min(area.height, 656);
    const win = createCard({
      width, height, x: area.x + Math.floor((area.width - width) / 2), y: area.y + Math.floor((area.height - height) / 2),
      ...(onDesktop() ? {} : { parent, modal: true }),
      show: false, resizable: false, minimizable: false, maximizable: false, autoHideMenuBar: true,
      backgroundColor: data.openEgg ? "#074440" : "#f8f4e9",
      webPreferences: { preload: path.join(__dirname, "fish-gift-preload.js"), sandbox: true, nodeIntegration: false, contextIsolation: true },
    });
    active = { win, data };
    return new Promise(resolve => {
      const close = () => win.close();
      owner.once("destroyed", close);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", e => e.preventDefault());
      win.webContents.once("render-process-gone", close);
      win.once("closed", () => {
        owner.removeListener("destroyed", close);
        resolve(active.result || null);
        active = null;
      });
      win.once("ready-to-show", () => win.show());
      win.loadFile(cardPath).catch(() => {
        if (!win.isDestroyed()) { active.result = { error: "无法打开鱼卡，请重试" }; close(); }
      });
    });
  });
  handle("load", card, () => {
    const { pixels, ...display } = active.data;
    return { ...display, shortLinks: Boolean(service), localShortLinks: preview };
  });
  async function save(filter, bytes) {
    const session = active;
    const { data, win } = session;
    const ext = filter.extensions[0];
    const result = await dialog.showSaveDialog(win, { title: "保存" + filter.name,
      defaultPath: files.fileName(data.name) + "." + ext, filters: [filter] });
    if (result.canceled || win.isDestroyed()) return null;
    await files.saveFile(result.filePath, ext, bytes);
    if (ext === "tanglifish") session.sentFile = result.filePath;
    return path.basename(result.filePath);
  }
  handle("reveal", card, () => {
    if (active.sentFile) shell.showItemInFolder(active.sentFile);
  });
  handle("save", card, async (_event, sender, note, shape) => {
    const session = active, { data } = session;
    if (data.mode !== "send") throw new Error("请选择自己画的鱼");
    const filename = await save(giftFilter, files.encode({ ...data, sender, note, shape }, data.pixels));
    if (filename) session.sentShape = GiftLink.shapeFor(shape);
    return filename;
  });
  handle("link", card, async (_event, sender, note, short, selected) => {
    const session = active, { data } = session;
    if (data.mode !== "send") throw new Error("请选择自己画的鱼");
    const shape = GiftLink.shapeFor(selected).id;
    const fields = { name: data.name, species: data.species, scale: data.scale, sender, note, shape };
    let link;
    if (short === true) {
      const previous = session.shortLink;
      if (previous && previous.sender === sender && previous.note === note && previous.shape === shape) link = previous.url;
      else {
        link = await cloud.publish(await files.packLink(fields, data.pixels), service);
        session.shortLink = { sender, note, shape, url: link };
      }
    } else {
      link = await files.encodeLink(fields, data.pixels);
    }
    if (active !== session) return null;
    clipboard.writeText(GiftLink.message(link, shape));
    return link.length;
  });
  handle("picture", card, (_event, png) => {
    if (typeof png !== "string" || !png.startsWith(pngPrefix) || png.length > 9000000) throw new Error("鱼卡图片生成失败");
    const bytes = Buffer.from(png.slice(pngPrefix.length), "base64");
    if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("鱼卡图片生成失败");
    return save({ name: "鱼卡图片", extensions: ["png"] }, bytes);
  });
  handle("copy", card, () => {
    if (!active.sentFile) return null;
    clipboard.writeText("我把手绘的小鱼藏进了" + active.sentShape.gift + "！把 .tanglifish 文件存到电脑，在塘里右键水面 → 自绘鱼 → 收鱼 → 选文件，看到小鱼后点「放进池塘」。\n下载塘里（Windows） " + GiftLink.download);
    return true;
  });
  ipcMain.on("fish-gift:done", (event, accept) => {
    if (!card(event)) return;
    active.result = accept === true && active.data.mode !== "send";
    active.win.close();
  });
}
module.exports = { register };
