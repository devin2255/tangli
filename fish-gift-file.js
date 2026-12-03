"use strict";
const { gzipSync, gunzipSync, brotliCompress, brotliDecompressSync, constants } = require("node:zlib");
const { promisify } = require("node:util");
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

function fromPixels(data, pixels) {
  if (!(pixels instanceof Uint8Array) || pixels.length !== bytes) invalid();
  return normalize({ ...data, version: 1, paint: Buffer.from(pixels).toString("base64") });
}

function encode(data, pixels) {
  const fields = fromPixels(data, pixels);
  return Buffer.concat([magic, gzipSync(JSON.stringify(fields))]);
}

function decode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length > maxSize || !buf.subarray(0, magic.length).equals(magic)) invalid();
  let parsed;
  try {
    const raw = gunzipSync(buf.subarray(magic.length), { maxOutputLength: maxSize });
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch { invalid(); }
  return giftFrom(normalize(parsed));
}

function giftFrom(data) {
  // Stable across renames, re-exports and gzip metadata. Not an author signature.
  const id = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return { name: data.name, species: data.species, scale: data.scale,
    pixels: new Uint8Array(Buffer.from(data.paint, "base64")), gift: { id, sender: data.sender, note: data.note } };
}

// Link v1: 12-byte checksum + Brotli(RGBA bytes | UTF-8 JSON). Avoid
// base64 inside the compressed stream. File and link share the same gift ID.
const prefix = "https://github.com/devin2255/tangli#fish-v1=";
const compress = promisify(brotliCompress);
const checksum = buf => createHash("sha256").update(buf).digest().subarray(0, 12);
const linkLimit = 360000;

async function encodeLink(data, pixels) {
  const { paint, ...meta } = fromPixels(data, pixels);
  const raw = Buffer.concat([pixels, Buffer.from(JSON.stringify(meta))]);
  const payload = await compress(raw, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 18
  } });
  return prefix + Buffer.concat([checksum(payload), payload]).toString("base64url");
}

// Only extract our own fragment. Never request a URL or open clipboard content.
function decodeLink(message) {
  if (typeof message !== "string" || message.length > linkLimit) throw new Error("请只复制一条完整的送鱼链接");
  const parts = message.split(/[^\x21-\x7e]+/);
  const links = parts.filter(s => s.startsWith(prefix));
  if (!links.length) throw new Error("没找到送鱼链接，请复制朋友的完整消息后再试");
  if (links.length !== 1) throw new Error("一次只能收一条鱼，请只复制一条链接");
  const token = links[0].slice(prefix.length);
  try {
    const packed = Buffer.from(token, "base64url"), payload = packed.subarray(12);
    if (packed.toString("base64url") !== token || !packed.subarray(0, 12).equals(checksum(payload))) invalid();
    const raw = brotliDecompressSync(payload, { maxOutputLength: bytes + 1024 });
    const meta = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(bytes)));
    if (meta.version !== 1) invalid();
    return giftFrom(fromPixels(meta, raw.subarray(0, bytes)));
  } catch { throw new Error("送鱼链接不完整或已损坏，请重新复制整条消息，或请朋友改发送鱼文件"); }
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
module.exports = { encode, decode, encodeLink, decodeLink, readGift, saveFile, fileName };
