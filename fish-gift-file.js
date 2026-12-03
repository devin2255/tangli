"use strict";
const { gzipSync, gunzipSync } = require("node:zlib");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { species } = require("./web/fish-species");

// Wire v1 carries only a fixed-size, unpremultiplied RGBA paint layer.
// Never ask the renderer to decode an image, URL or dimensions from the file.
const bytes = 378 * 168 * 4;
const maxSize = 512 * 1024;
const magic = Buffer.from("TangliFish\n");
const invalid = () => { throw new Error("送鱼文件已损坏或格式不正确，请重新获取原文件"); };

function field(s, max) {
  if (typeof s !== "string" || s.length > max || /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(s)) invalid();
  return s.trim();
}

function normalize(input) {
  if (!input || input.version !== 1) throw new Error("不支持这份送鱼文件的版本，请检查塘里更新");
  const { species: type, scale, paint } = input;
  const name = field(input.name, 14), sender = field(input.sender, 12), note = field(input.note, 40);
  if (!name || /[<>]/.test(name) || !species.some(s => s.id === type) ||
      !Number.isFinite(scale) || scale < 0.4 || scale > 2.2 ||
      typeof paint !== "string" || paint.length !== bytes / 3 * 4 || /[^A-Za-z0-9+/]/.test(paint)) invalid();
  return { version: 1, name, species: type, scale, sender, note, paint };
}

function encode(data, pixels) {
  if (!(pixels instanceof Uint8Array) || pixels.length !== bytes) invalid();
  const fields = normalize({ ...data, version: 1, paint: Buffer.from(pixels).toString("base64") });
  return Buffer.concat([magic, gzipSync(JSON.stringify(fields))]);
}

function decode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length > maxSize || !buf.subarray(0, magic.length).equals(magic)) invalid();
  let parsed;
  try {
    const raw = gunzipSync(buf.subarray(magic.length), { maxOutputLength: maxSize });
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch { invalid(); }
  const data = normalize(parsed);
  // Stable across renames, re-exports and gzip metadata. Not an author signature.
  const id = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return { name: data.name, species: data.species, scale: data.scale,
    pixels: new Uint8Array(Buffer.from(data.paint, "base64")), gift: { id, sender: data.sender, note: data.note } };
}

async function readGift(file) {
  if (path.extname(file).toLowerCase() !== ".tanglifish") throw new Error("请选择 .tanglifish 原文件，鱼卡图片不能放养");
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxSize || !stat.size) invalid();
    const buf = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset);
      if (!bytesRead) invalid();
      offset += bytesRead;
    }
    return decode(buf);
  } finally { await handle.close(); }
}

function fileName(name) {
  const safe = field(name, 14).replace(/[<>:"/\\|?*]/g, "_").replace(/[ .]+$/, "");
  return !safe || /^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$)(\.|$)/i.test(safe) ? "塘里的鱼" : safe;
}

async function saveFile(file, ext, buf) {
  if (path.extname(file).toLowerCase() !== "." + ext) throw new Error("请保留 ." + ext + " 文件后缀");
  const tmp = path.join(path.dirname(file), ".tangli-" + randomUUID() + ".tmp");
  const handle = await fs.open(tmp, "wx");
  try {
    try { await handle.writeFile(buf); } finally { await handle.close(); }
    await fs.rename(tmp, file);
  } finally { await fs.unlink(tmp).catch(() => {}); }
}
module.exports = { encode, decode, readGift, saveFile, fileName };
