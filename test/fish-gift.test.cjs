const test = require("node:test");
const assert = require("node:assert/strict");
const { gzipSync, brotliCompressSync } = require("node:zlib");
const { randomBytes, createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { species } = require("../web/fish-species");
const GiftLink = require("../web/gift-link");
const cloud = require("../web/gift-cloud");
const { packLink, readLink } = require("../fish-gift-file");
const { encode, decode, encodeLink, decodeLink, readGift, saveFile, fileName } = require("../fish-gift-file");
const fish = { name: "小满", species: "koi", scale: 1, sender: "阿青", note: "记得摸会儿鱼" };
const pixels = new Uint8Array(378 * 168 * 4);

test("all species transfer their exact paint pixels and scale, never local numbers or feeding history", () => {
  const paint = new Uint8Array(randomBytes(pixels.length));
  for (const { id } of species) {
    const data = decode(encode({ ...fish, species: id, scale: 2.2, num: 42, eaten: 100 }, paint));
    assert.deepEqual(data, { name: fish.name, species: id, scale: 2.2, pixels: paint,
      gift: { id: data.gift.id, sender: fish.sender, note: fish.note } });
  }
});

test("identical gifts match, including anonymous gifts, but new messages and artwork differ", () => {
  const id = (note = "", paint = pixels) => decode(encode({ ...fish, note, sender: "" }, paint)).gift.id;
  assert.match(id(), /^[0-9a-f]{64}$/);
  assert.equal(id(), id("  "));
  assert.notEqual(id(), id("生日快乐"));
  assert.notEqual(id(), id("", pixels.slice().fill(123)));
});

test("corruption, unsupported species and unbounded input are rejected before image creation", () => {
  const buf = encode(fish, pixels);
  const wrap = data => Buffer.concat([Buffer.from("TangliFish\n"), gzipSync(data)]);
  for (const bad of [buf.subarray(0, -1), Buffer.alloc(600000), wrap(Buffer.alloc(600000)), wrap("{")]) {
    assert.throws(() => decode(bad));
  }
  for (const change of [{ version: 2 }, { species: "shark" }, { scale: 9 }, { scale: "1" }, { name: "" },
    { note: "字".repeat(41) }, { sender: "\u202e" }, { paint: "data:image/svg+xml" }, { paint: "=".repeat(338688) }]) {
    assert.throws(() => decode(wrap(JSON.stringify({ version: 1, ...fish, paint: Buffer.from(pixels).toString("base64"), ...change }))));
  }
  assert.throws(() => encode(fish, pixels.subarray(1)));
});

test("file saves require the chosen extension and do not overwrite on failure", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fish-gift-"));
  const file = path.join(dir, "小满.tanglifish");
  t.after(async () => { await fs.unlink(file); await fs.rmdir(dir); });
  const data = encode(fish, pixels);
  await saveFile(file, "tanglifish", data);
  await assert.rejects(saveFile(file, "png", data));
  await assert.rejects(readGift(file + ".png"));
  assert.deepEqual(await readGift(file), decode(data));
  assert.equal(fileName("CON.txt"), "塘里的鱼");
  assert.equal(fileName("红/白*. "), "红_白_");
});

test("a share message or bare link transfers the same gift as the original file", async () => {
  for (const { id } of species) {
    const data = { ...fish, species: id, note: "生日快乐 🐟", eaten: 20 };
    const link = await encodeLink(data, pixels);
    assert.equal(new URL(link).search, "");
    const message = GiftLink.message(link);
    assert.deepEqual(message.match(/https?:\/\/\S+/g), [link, GiftLink.download]);
    assert.deepEqual(decodeLink(message), decode(encode(data, pixels)));
    assert.deepEqual(decodeLink(GiftLink.download + "\r\n" + link + "。"), decode(encode(data, pixels)));
    assert.deepEqual(decodeLink(link), decode(encode(data, pixels)));
    assert.match(link, /^https:\/\/devin2255\.github\.io\/tangli\/card\/#fish-v2=/);
    const oldLink = link.replace(GiftLink.prefix, GiftLink.localPrefix);
    assert.deepEqual(decodeLink(oldLink), decodeLink(link));
    assert.throws(() => decodeLink(link + "\n" + oldLink));
  }
  const paint = new Uint8Array(randomBytes(pixels.length));
  const crowded = { ...fish, name: "锦".repeat(14), sender: "鲤".repeat(12), note: "鱼".repeat(40) };
  assert.deepEqual(decodeLink(await encodeLink(crowded, paint)), decode(encode(crowded, paint)));
});

test("reject missing, corrupted, ambiguous and unrelated links, without network access", async () => {
  const link = await encodeLink(fish, pixels);
  for (const bad of ["", GiftLink.download, "x".repeat(360001), link.slice(0, -1), link.replace("v2=", "v2=A"),
    link + "=", link + "\n" + link, link.replace(GiftLink.origin, "https://example.org"),
    "https://example.org/?" + link, "https://github.com/devin2255/tangli/releases/latest"]) {
    assert.throws(() => decodeLink(bad));
  }
});

test("v1 links keep their gift identity and v2 rejects malformed paint runs", () => {
  const meta = Buffer.from(JSON.stringify({ ...fish, version: 1 }));
  const payload = brotliCompressSync(Buffer.concat([pixels, meta]));
  const hash = createHash("sha256").update(payload).digest().subarray(0, 12);
  const old = "https://github.com/devin2255/tangli#fish-v1=" + Buffer.concat([hash, payload]).toString("base64url");
  assert.deepEqual(decodeLink(old), decode(encode(fish, pixels)));
  for (const run of [0, 1, 65535]) {
    const header = Buffer.alloc(8);
    header.writeUInt16LE(1);
    header.writeUInt16LE(run, 2);
    assert.throws(() => GiftLink.unpack(Buffer.concat([header, meta])));
  }
});

test("65-character link keeps paint outside the URL and the decryption seed outside requests", async t => {
  const { start } = require("../tools/short-gift-preview.cjs");
  let now = 1700000000000;
  const { server, stored } = await start(os.tmpdir(), path.resolve(__dirname, "../gift-worker/worker.mjs"), { now: () => now });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const fixture = { ...fish, note: "只有收鱼的人能看到这句话" };
  const body = await packLink(fixture, pixels);
  const link = await cloud.publish(body, cloud.localEndpoint);
  const publicLink = link.replace(cloud.localPrefix, cloud.publicPrefix);
  assert.equal(publicLink.length, 65);
  const [[id, entry]] = stored.entries();
  const token = link.slice(cloud.localPrefix.length);
  assert.equal(entry.expires, now + 30 * 86400000);
  assert.notEqual(token, id);
  assert.ok(!Buffer.from(entry.data).includes(body));
  const expected = decode(encode(fixture, pixels));
  assert.deepEqual(await readLink(GiftLink.message(link), cloud.localEndpoint), expected);
  const offline = await encodeLink(fixture, pixels);
  assert.deepEqual(decodeLink(offline), expected);
  await assert.rejects(readLink(link + "\n" + offline, cloud.localEndpoint), /一次只能/);
  const bytes = new Uint8Array(entry.data);
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(readLink(link, cloud.localEndpoint), /已损坏/);
  bytes[bytes.length - 1] ^= 1;
  now = entry.expires;
  await assert.rejects(readLink(link, cloud.localEndpoint), /已过期/);
  assert.deepEqual(decodeLink(offline), expected);
  await assert.rejects(cloud.publish(new Uint8Array(cloud.limit), cloud.localEndpoint), /超过短链接容量/);
});

test("worker rejects excess uploads and limits exactly which browsers may read", async () => {
  const { default: worker } = await import("../gift-worker/worker.mjs");
  const url = "https://example.invalid/gifts/abcdefghijklmnopqrstuvwx";
  const input = body => new Request(url, { method: "PUT", body,
    headers: { "Content-Type": "application/octet-stream", "CF-Connecting-IP": "192.0.2.9" } });
  const blocked = { GIFT_UPLOADS: { limit: () => ({ success: false }) } };
  assert.equal((await worker.fetch(input("x".repeat(29)), blocked)).status, 429);
  const allowed = { GIFT_UPLOADS: { limit: () => ({ success: true }) } };
  assert.equal((await worker.fetch(input("x".repeat(cloud.limit + 1)), allowed)).status, 413);
  const env = { GIFTS: { get: () => new Uint8Array(31) } };
  const read = Origin => worker.fetch(new Request(url, { headers: { Origin } }), env);
  assert.equal((await read("https://example.invalid")).status, 405);
  const result = await read(new URL(GiftLink.origin).origin);
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), new URL(GiftLink.origin).origin);
  assert.equal(result.status, 200);
});

test("even correctly checksummed links enforce decoded size, text limits and species", () => {
  for (const fields of [{ note: "abc".repeat(1000) }, { note: "\u202e" }, { species: "other" }, { scale: 0 }]) {
    const meta = Buffer.from(JSON.stringify({ ...fish, version: 1, ...fields }));
    const payload = brotliCompressSync(Buffer.concat([pixels, meta]));
    const hash = createHash("sha256").update(payload).digest().subarray(0, 12);
    const link = "https://github.com/devin2255/tangli#fish-v1=" + Buffer.concat([hash, payload]).toString("base64url");
    assert.throws(() => decodeLink(link));
  }
});
