"use strict";
const { gzip, gzipSync, gunzipSync, brotliDecompressSync } = require("node:zlib");
const { promisify } = require("node:util");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { bytes, rawLimit, linkLimit, prefix, localPrefix, field, metadata, unpack } = require("./web/gift-link");
const cloud = require("./web/gift-cloud");

// Wire v1 carries only a fixed-size, unpremultiplied RGBA paint layer.
// Never ask the renderer to decode an image, URL or dimensions from the file.
const maxSize = 512 * 1024;
const magic = Buffer.from("TangliFish\n");
const invalid = () => { throw new Error("送鱼文件已损坏或格式不正确，请重新获取原文件"); };

function normalize(input) {
  if (!input || input.version !== 1) throw new Error("不支持这份送鱼文件的版本，请检查塘里更新");
  const { paint } = input;
  if (typeof paint !== "string" || paint.length !== bytes / 3 * 4 || /[^A-Za-z0-9+/]/.test(paint)) invalid();
  return { version: 1, ...metadata(input), paint };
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
  // Wrapping is presentation only. Keep IDs stable across old/new readers,
  // different wrappings, re-exports and gzip metadata.
  const { shape, ...identity } = data;
  const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  return { name: data.name, species: data.species, scale: data.scale,
    pixels: new Uint8Array(Buffer.from(data.paint, "base64")),
    gift: { id, sender: data.sender, note: data.note, ...(shape ? { shape } : {}) } };
}

// Link v1: 12-byte checksum + Brotli(RGBA bytes | UTF-8 JSON). Avoid
// base64 inside the compressed stream. File and link share the same gift ID.
const legacy = "https://github.com/devin2255/tangli#fish-v1=";
const compress = promisify(gzip);
const checksum = buf => createHash("sha256").update(buf).digest().subarray(0, 12);

function packPaint(pixels) {
  if (!(pixels instanceof Uint8Array) || pixels.length !== bytes) invalid();
  const paint = Buffer.from(pixels), lengths = Buffer.alloc(bytes / 2), colors = Buffer.alloc(bytes);
  let runs = 0;
  for (let i = 0; i < bytes;) {
    if (6 * (runs + 1) > bytes) return Buffer.concat([Buffer.alloc(2), paint]);
    const color = paint.readUInt32LE(i), start = i;
    do { i += 4; } while (i < bytes && paint.readUInt32LE(i) === color);
    lengths.writeUInt16LE((i - start) / 4, 2 * runs);
    colors.writeUInt32LE(color, 4 * runs++);
  }
  const count = Buffer.alloc(2);
  count.writeUInt16LE(runs);
  return Buffer.concat([count, lengths.subarray(0, 2 * runs), colors.subarray(0, 4 * runs)]);
}

function packLink(data, pixels) {
  const raw = Buffer.concat([packPaint(pixels), Buffer.from(JSON.stringify(metadata(data)))]);
  return compress(raw, { level: 9 });
}

async function encodeLink(data, pixels) {
  const payload = await packLink(data, pixels);
  return prefix + Buffer.concat([checksum(payload), payload]).toString("base64url");
}

function findLink(message) {
  if (typeof message !== "string" || message.length > linkLimit) throw new Error("请只复制一条完整的送鱼链接");
  const parts = message.split(/[^\x21-\x7e]+/);
  const supported = [prefix, localPrefix, legacy, cloud.publicPrefix, cloud.localPrefix];
  const links = parts.filter(s => supported.some(base => s.startsWith(base)));
  if (!links.length) throw new Error("没找到送鱼链接，请复制朋友的完整消息后再试");
  if (links.length !== 1) throw new Error("一次只能收一条鱼，请只复制一条链接");
  const base = supported.find(s => links[0].startsWith(s));
  return { base, token: links[0].slice(base.length) };
}

function decodePayload(payload) {
  const gift = unpack(gunzipSync(payload, { maxOutputLength: rawLimit }));
  return giftFrom(fromPixels(gift, gift.pixels));
}

function decodeLink(message) {
  const { base, token } = findLink(message);
  try {
    const packed = Buffer.from(token, "base64url"), payload = packed.subarray(12);
    if (packed.toString("base64url") !== token || !packed.subarray(0, 12).equals(checksum(payload))) invalid();
    if (base !== legacy) {
      return decodePayload(payload);
    }
    const raw = brotliDecompressSync(payload, { maxOutputLength: bytes + 1024 });
    const meta = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(bytes)));
    if (meta.version !== 1) invalid();
    return giftFrom(fromPixels(meta, raw.subarray(0, bytes)));
  } catch { throw new Error("送鱼链接不完整或已损坏，请重新复制整条消息，或请朋友改发送鱼文件"); }
}

async function readLink(message, service) {
  const { base, token } = findLink(message);
  // Resolve only against the configured service. Clipboard URLs are never requested.
  if (base === cloud.publicPrefix) return decodePayload(await cloud.retrieve(token, service));
  if (base === cloud.localPrefix && service === cloud.localEndpoint) return decodePayload(await cloud.retrieve(token, service));
  return decodeLink(message);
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
module.exports = { encode, decode, packLink, encodeLink, decodeLink, readLink, readGift, saveFile, fileName };
