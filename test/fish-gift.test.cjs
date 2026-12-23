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

function advanceEgg(egg, seconds, hz = 60) {
  for (let n = 0; n < Math.round(seconds * hz); n++) egg.advance(1 / hz);
}

test("a wrapping travels with the gift, without duplicating the fish or changing legacy eggs", async () => {
  const original = decode(encode(fish, pixels));
  const originalLink = await encodeLink(fish, pixels);
  for (const [shape, name] of [["egg", "好运蛋"], ["pod", "七子莲蓬"], ["lotus", "初绽荷花"]]) {
    const data = { ...fish, shape };
    const file = decode(encode(data, pixels));
    const url = await encodeLink(data, pixels);
    const message = GiftLink.message(url, shape);
    assert.equal(GiftLink.shapeFor(file.gift.shape).id, shape);
    assert.equal(file.gift.id, original.gift.id);
    assert.equal(message.includes(name), true);
    assert.deepEqual(message.match(/https?:\/\/\S+/g), [url, GiftLink.download]);
    assert.deepEqual(decodeLink(message), file);
    assert.equal(url === originalLink, shape === "egg");
    const unpacked = GiftLink.unpack(require("node:zlib").gunzipSync(await packLink(data, pixels)));
    assert.equal(GiftLink.shapeFor(unpacked.shape).id, shape);
  }
  for (const shape of ["unknown", null, "../pod", ["lotus"], "__proto__"]) {
    assert.deepEqual(decode(encode({ ...fish, shape }, pixels)), original);
    assert.equal(await encodeLink({ ...fish, shape }, pixels), originalLink);
  }
});

async function wrapping(name) {
  const Model = name === "pod" ? (await import("../web/lucky-egg/pod.js")).Pod :
    (await import("../web/lucky-egg/bloom.js")).Lotus;
  const frame = {age:-1, release:0};
  let opens = 0;
  const model = new Model(frame, {play(){}}, {scatter(){}}, () => { opens++; frame.age = 0; });
  function advance(seconds) {
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      if (frame.age >= 0) frame.age += 1 / 30;
      model.tick(1 / 30);
    }
    return opens;
  }
  return {model,advance};
}

test("seven independent seeds, a permanent dent and a final sustained pinch", async () => {
  const {model,advance} = await wrapping("pod");
  const first = model.parts[3];
  for(let i=0;i<8;i++){
    assert.ok(model.down(1, model.aim(first)));
    advance(.04);
    model.up(1);
    advance(.12);
  }
  assert.equal(model.done,0);
  assert.ok(first.press > 0);
  for(const n of [3,0,4,1,6,2,5]){
    const p=model.aim(model.parts[n]);
    assert.ok(model.down(1,p));
    model.move(1,{x:p.x,y:p.y-.32});
    model.up(1);
    assert.equal(advance(.36),0);
    assert.ok(model.parts[n].open);
  }
  assert.equal(model.done,7);
  model.down(2,{x:-1.08,y:.02});
  model.move(2,{x:-.53,y:.02});
  advance(.24);
  model.up(2);
  assert.equal(advance(1.3),0);
  assert.ok(model.gel.dented);
  model.down(3,{x:1.08,y:0});
  model.move(3,{x:-.25,y:0});
  assert.equal(advance(.23),0);
  assert.equal(advance(2),1);
});

test("a folded petal holds its shape and five distinct breaks reveal the fish once", async () => {
  const {model,advance}=await wrapping("lotus");
  const p={x:.11,y:.15}, hit=model.locate(p);
  const initial=hit.mesh.point(hit.u,hit.t);
  assert.ok(model.down(1,p));
  model.move(1,{x:.27,y:0});
  advance(.45);
  model.up(1);
  const dent=hit.mesh.point(hit.u,hit.t);
  assert.notDeepEqual(dent,initial);
  advance(1);
  assert.deepEqual(hit.mesh.point(hit.u,hit.t),dent);
  assert.equal(model.done,0);
  for(const [x,y] of [[-.9,-.3],[.86,-.25],[.05,-.48],[.44,.54],[-.36,.62],[.5,0]]){
    if(model.done===5)break;
    if(!model.down(1,{x,y}))continue;
    model.move(1,{x:x+Math.sign(x)*.58,y:y-.55});
    model.up(1);advance(.52);
  }
  assert.equal(model.parts.filter(a=>a.broken).length,5);
  assert.equal(advance(2),1);
});

test("a front poke settles into a permanent shallow dent without cracking the wax", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  const egg = new SoftEgg();
  for (let i = 0; i < 12; i++) {
    egg.down(1, { x: 0, y: 0 }, i % 2 === 0);
    advanceEgg(egg, 0.08);
    egg.release(1);
    advanceEgg(egg, 0.1);
  }
  egg.down(1, { x: 0, y: 0 });
  advanceEgg(egg, 4);
  assert.ok(egg.sample(0, 0, 2) < -0.35);
  assert.ok(egg.sample(0.84, 0, 2) > -0.05);
  assert.ok(egg.sample(0.84, 0, 0) > 0.04, "the sides bulge out");
  assert.equal(egg.damage, 0);
  assert.equal(egg.broken, false);
  const pressed = egg.sample(0, 0, 2);
  egg.release(1);
  advanceEgg(egg, 0.1);
  const easing = egg.sample(0, 0, 2);
  advanceEgg(egg, 1.5);
  const resting = egg.sample(0, 0, 2);
  assert.ok(pressed < easing && easing < resting && resting < -0.15);
  assert.ok(egg.inflation > 1, "the gel displaced by the dent still occupies volume");
  assert.equal(egg.energy, 0);
  const revision = egg.revision;
  advanceEgg(egg, 30);
  assert.equal(egg.revision, revision, "the resting shape needs no ongoing simulation");
  assert.equal(egg.sample(0, 0, 2), resting);
  egg.reset();
  assert.equal(egg.dented, false);
  assert.equal(egg.inflation, 1);
  assert.equal(egg.sample(0, 0, 2), 0);
});

test("a single full drag only cracks the compressed side, even when held and jiggled", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  const egg = new SoftEgg();
  egg.down(1, { x: -0.84, y: 0 });
  advanceEgg(egg, 0.3);
  assert.ok(egg.sample(-0.84, 0, 0) > 0.2);
  egg.move(1, { x: 1.5, y: 0 });
  advanceEgg(egg, 6);
  const pressed = egg.sample(-0.84, 0, 0);
  const crack = egg.sample(-0.84, 0, 3);
  assert.ok(crack > 0.2 && crack < 0.5);
  assert.ok(egg.damage < 0.3);
  assert.equal(egg.sample(0.84, 0, 3), 0);
  assert.ok(egg.inflation > 1);
  for (let i = 0; i < 5; i++) {
    egg.move(1, { x: 0.08, y: 0 });
    advanceEgg(egg, 0.2);
    egg.move(1, { x: 0.2, y: 0 });
    advanceEgg(egg, 0.2);
  }
  egg.release(1);
  advanceEgg(egg, 1.5);
  const crushed = egg.sample(-0.84, 0, 0);
  assert.ok(crushed > pressed * 0.7 && crushed < pressed);
  assert.ok(Math.abs(egg.sample(0.84, 0, 0)) < 0.02, "the opposite rim was not squeezed");
  assert.equal(egg.sample(-0.84, 0, 3), crack);
  assert.equal(egg.broken, false);
  egg.down(1, { x: 0.84, y: 0 });
  advanceEgg(egg, 0.3);
  assert.equal(egg.sample(0.84, 0, 3), 0, "a new poke does not inherit previous cracks");
  egg.move(1, { x: -0.2, y: 0 });
  advanceEgg(egg, 0.5);
  egg.release(1);
  advanceEgg(egg, 1.5);
  assert.equal(egg.sample(-0.84, 0, 0), crushed, "squeezing the right rim keeps the left dent");
  assert.ok(egg.sample(0.84, 0, 0) < -0.35);
  assert.ok(egg.sample(0.84, 0, 3) > 0.2);
  egg.down(1, { x: -0.84 + crushed, y: 0 });
  assert.ok(egg.anchors[0].x < -0.72, "touching the new rim picks the displaced wax");
  egg.move(1, { x: 0.28, y: 0 });
  advanceEgg(egg, 0.6);
  egg.release(1);
  advanceEgg(egg, 1.5);
  assert.ok(egg.sample(-0.84, 0, 0) > crushed, "the same spot can be pressed further in");
  egg.reset();
  assert.ok(egg.rest.every(x => x === 0) && egg.grid.every(x => x === 0));
  assert.equal(egg.damage, 0);
});

test("a shallow vertical squeeze leaves a dent but cannot open the egg", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  for (const hz of [24, 60, 120]) {
    const egg = new SoftEgg();
    egg.down(1, { x: 0, y: 1.05 });
    egg.move(1, { x: 0, y: 0.77 });
    advanceEgg(egg, 0.5, hz);
    egg.cancel();
    advanceEgg(egg, 1.5, hz);
    assert.ok(egg.sample(0, 1.05, 1) < -0.15);
    assert.ok(Math.abs(egg.sample(0, -1.05, 1)) < 0.01);
    assert.equal(egg.damage, 0);
    assert.equal(egg.broken, false);
  }
});

test("a two-finger pinch keeps both impressions after both fingers lift", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  const egg = new SoftEgg();
  for (const side of [-1, 1]) egg.down(side, { x: side * 0.85, y: 0 });
  for (const side of [-1, 1]) egg.move(side, { x: side * 0.25, y: 0 });
  advanceEgg(egg, 0.6);
  egg.release(-1);
  egg.release(1);
  advanceEgg(egg, 1.5);
  assert.ok(egg.sample(-0.85, 0, 0) > 0.37 && egg.sample(0.85, 0, 0) < -0.37);
  assert.equal(egg.energy, 0);
  assert.equal(egg.broken, false);
});

test("two fingers squeeze by closing their gap, not by pressing, translating or lifting one finger", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  const egg = new SoftEgg();
  for (let i = 1; i <= 2; i++) egg.down(i, { x: i === 1 ? -0.84 : 0.84, y: 0 });
  egg.move(1, { x: -0.84, y: 0.2 });
  egg.move(2, { x: 0.84, y: 0.2 });
  advanceEgg(egg, 2);
  assert.equal(egg.damage, 0);
  egg.move(1, { x: -0.6, y: 0.2 });
  egg.move(2, { x: 0.6, y: 0.2 });
  advanceEgg(egg, 0.5);
  assert.ok(egg.sample(-0.84, 0, 0) > 0.3 && egg.sample(0.84, 0, 0) < -0.3);
  assert.ok(egg.damage > 0);
  egg.release(2);
  egg.move(1, { x: -0.6, y: 0.2 });
  advanceEgg(egg, 0.5);
  assert.equal(egg.travel, 0);
  assert.equal(egg.broken, false);
  egg.down(2, { x: 0.6, y: 0.2 });
  for (let i = 0; i < 4; i++) {
    egg.move(1, { x: -0.17, y: 0.2 });
    egg.move(2, { x: 0.17, y: 0.2 });
    advanceEgg(egg, 0.48);
    assert.equal(egg.broken, false);
    if (i < 3) {
      egg.move(1, { x: -0.6, y: 0.2 });
      egg.move(2, { x: 0.6, y: 0.2 });
      advanceEgg(egg, 0.3);
    }
  }
  advanceEgg(egg, 0.55);
  assert.equal(egg.broken, true);
});

test("shallow strokes cannot crack the shell, partial releases restore only part of a squeeze", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  const egg = new SoftEgg();
  egg.down(1, { x: -0.9, y: 0 });
  const push = distance => {
    egg.move(1, { x: -0.9 + distance, y: 0 });
    advanceEgg(egg, 0.45);
  };
  for (let i = 0; i < 10; i++) {
    push(0.35);
    push(0);
  }
  assert.equal(egg.damage, 0);
  push(1.1);
  const first = egg.damage;
  push(0.5);
  push(1.1);
  assert.ok(egg.damage > first && egg.damage < first * 2);
  assert.equal(egg.broken, false);
});

test("flicks cannot auto-open the egg and releasing the final deep squeeze cancels the split", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  for (const hz of [24, 60, 120]) {
    const egg = new SoftEgg();
    for (const cancel of [true, false]) {
      egg.down(1, { x: 0, y: 1 });
      egg.move(1, { x: 0, y: -0.06 });
      if (cancel) egg.cancel();
      else egg.release(1);
      advanceEgg(egg, 0.4, hz);
      assert.equal(egg.broken, false);
      assert.equal(egg.damage, 0);
    }
    const push = seconds => {
      egg.down(1, { x: -0.84, y: 0 });
      egg.move(1, { x: 0.25, y: 0 });
      advanceEgg(egg, seconds, hz);
    };
    for (let i = 0; i < 4; i++) {
      push(0.55);
      egg.release(1);
      advanceEgg(egg, 0.3, hz);
      assert.equal(egg.broken, false);
    }
    assert.equal(egg.damage, 1);
    push(0.45);
    egg.cancel();
    advanceEgg(egg, 1, hz);
    assert.equal(egg.broken, false);
    push(0.25);
    assert.equal(egg.broken, false);
    advanceEgg(egg, 0.55, hz);
    assert.equal(egg.broken, true);
  }
});

test("the dedicated shortcut can still open the egg with one uninterrupted hold", async () => {
  const { SoftEgg } = await import("../web/lucky-egg/body.js");
  for (const hz of [24, 60, 120]) {
    const egg = new SoftEgg();
    egg.down("key", null, true);
    advanceEgg(egg, 1.25, hz);
    egg.release("key");
    advanceEgg(egg, 1, hz);
    assert.equal(egg.broken, false);
    egg.down("key", null, true);
    advanceEgg(egg, 2.1, hz);
    assert.equal(egg.broken, true);
  }
});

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
    assert.match(message, /好运蛋/);
    assert.match(message, /粘贴并收下.*放进池塘/);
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
