// Shared by the desktop importer and the static card. No fetch or URL resolution.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./fish-species"));
  else root.GiftLink = factory(root.PondFish);
})(globalThis, function (fish) {
  "use strict";
  const origin = "https://devin2255.github.io/tangli";
  const prefix = origin + "/card/#fish-v2=";
  const download = origin + "/download/";
  const localOrigin = "http://127.0.0.1:41873";
  const localPrefix = localOrigin + "/card/#fish-v2=";
  const localDownload = localOrigin + "/Tangli-Fish-Card-Setup.exe";
  const width = 378, height = 168, bytes = width * height * 4;
  const rawLimit = bytes + 1024, linkLimit = 360000;
  const invalid = () => { throw new Error("鱼卡不完整或已损坏，请让朋友重新发送"); };
  const shapes = [
    { id: "egg", name: "好运蛋", gift: "一颗好运蛋", open: "捏开好运蛋", preview: "试捏好运蛋" },
    { id: "pod", name: "七子莲蓬", gift: "一枚七子莲蓬", open: "捏开七子莲蓬", preview: "试捏七子莲蓬" },
    { id: "lotus", name: "初绽荷花", gift: "一朵初绽荷花", open: "掰开初绽荷花", preview: "试掰初绽荷花" },
  ];
  // Only an absent or unrecognised shape falls back. Never derive asset URLs from a gift.
  function shapeFor(id) {
    return shapes.find(item => item.id === id) || shapes[0];
  }

  function field(s, max) {
    if (typeof s !== "string" || s.length > max || /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(s)) invalid();
    return s.trim();
  }
  function metadata(data) {
    const { species, scale } = data;
    const name = field(data.name, 14), sender = field(data.sender, 12), note = field(data.note, 40);
    if (!name || /[<>]/.test(name) || !fish.species.some(f => f.id === species) ||
        !Number.isFinite(scale) || scale < 0.4 || scale > 2.2) invalid();
    const shape = shapeFor(data.shape).id;
    // Keep the original wire format for all existing gifts.
    return { name, species, scale, sender, note, ...(shape === "egg" ? {} : { shape }) };
  }

  // V2: gzip of [run count uint16 LE, lengths uint16 LE, RGBA, UTF-8 JSON].
  // 0 runs means plain pixels. Grouping flat brush strokes helps gzip; never
  // expand noisy paintings. The canvas fits in one uint16 run.
  function unpack(raw) {
    if (raw.length > rawLimit || raw.length < 8) invalid();
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const runs = view.getUint16(0, true);
    const end = 2 + (runs ? 6 * runs : bytes);
    if (end > 2 + bytes || end >= raw.length || raw.length - end > 1022) invalid();
    const meta = metadata(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(end))));
    if (!runs) return { ...meta, pixels: raw.subarray(2, end) };
    const pixels = new Uint8Array(bytes);
    let p = 0;
    for (let i = 0; i < runs; i++) {
      const len = 4 * view.getUint16(2 + 2 * i, true);
      if (!len || p + len > bytes) invalid();
      const color = 2 + 2 * runs + i * 4;
      const rgba = raw.subarray(color, color + 4);
      for (let n = 0; n < len; n += 4) pixels.set(rgba, p + n);
      p += len;
    }
    if (p !== bytes) invalid();
    return { ...meta, pixels };
  }
  function message(url, shape) {
    const style = shapeFor(shape);
    const local = url.startsWith(localPrefix);
    return "送你" + style.gift + "，里面藏着我画的鱼！\n" + style.open + "（手机也能玩）\n" + url +
      (local ? "\n\n下载塘里（本机验收版）\n" + localDownload :
        "\n\n下载塘里（Windows）\n" + download) +
      "\n\n复制整条消息，在塘里右键水面 → 自绘鱼 → 收鱼 → 粘贴并收下，看到小鱼后点「放进池塘」。";
  }
  return { origin, prefix, download, localOrigin, localPrefix, localDownload, width, height, bytes, rawLimit, linkLimit, field, shapeFor, metadata, unpack, message };
});
