"use strict";
const el = id => document.getElementById(id);
async function readCard(url) {
  const online = url.startsWith(GiftCloud.publicPrefix);
  const local = url.startsWith(GiftCloud.localPrefix);
  if (online || local) {
    const prefix = online ? GiftCloud.publicPrefix : GiftCloud.localPrefix;
    const token = url.slice(prefix.length);
    const payload = await GiftCloud.retrieve(token, local ? GiftCloud.localEndpoint : GiftCloud.endpoint);
    return unpackPayload(payload);
  }
  const prefix = [GiftLink.prefix, GiftLink.localPrefix].find(base => url.startsWith(base));
  if (!prefix || url.length > GiftLink.linkLimit) throw new Error();
  const token = url.slice(prefix.length);
  if (!/^[\w-]+$/.test(token)) throw new Error();
  const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  if (btoa(bin).replace(/=+$/, "") !== b64 || bin.length < 13) throw new Error();
  const packed = Uint8Array.from(bin, c => c.charCodeAt(0)), payload = packed.subarray(12);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
  if (!packed.subarray(0, 12).every((b, i) => b === hash[i])) throw new Error();
  return unpackPayload(payload);
}

async function unpackPayload(payload) {
  // Bound output and feed small chunks to the native decompressor.
  const raw = new Uint8Array(GiftLink.rawLimit);
  let pos = 0, length = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (pos >= payload.length) return controller.close();
      controller.enqueue(payload.subarray(pos, pos + 256));
      pos += 256;
    }
  });
  await stream.pipeThrough(new DecompressionStream("gzip")).pipeTo(new WritableStream({
    write(chunk) {
      if (length + chunk.length > raw.length) throw new Error();
      raw.set(chunk, length);
      length += chunk.length;
    }
  }));
  return GiftLink.unpack(raw.subarray(0, length));
}

function animate(fish) {
  const g = el("swim").getContext("2d");
  const motion = PondFishMotion.create(47, 0);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let last = 0, t = 0, animation;
  function frame(now) {
    if (!reduced.matches) animation = requestAnimationFrame(frame);
    if (last && now - last < 32 && !reduced.matches) return;
    const dt = Math.min(.06, (now - last) / 1000);
    t += dt;
    last = now;
    PondFishMotion.advance(motion, 47, 1, false, dt, fish.species);
    const heading = -.21 + .06 * Math.sin(t * 1.1);
    PondFishMotion.recordHeading(motion, heading, dt);
    g.clearRect(0, 0, 720, 500);
    g.save();
    g.translate(406 + Math.sin(t * .82) * 29, 244 + Math.cos(t * .95) * 15);
    g.rotate(heading);
    g.scale(4.35, 4.35);
    if (fish.species === "koi") PondFishArt.drawPectorals(g, fish, Math.sin(motion.finPhase) * .21);
    PondFishMotion.draw(g, fish.sprite, motion, fish.species, PondFishArt.KOI);
    g.restore();
  }
  frame(performance.now());
  return () => cancelAnimationFrame(animation);
}

async function loadBase(item) {
  if (!item.image) return;
  // Use the pond's pre-rendered neutral sprite so a phone needn't fetch
  // and downsample the megabyte-sized source texture to show one fish.
  const sprite = new Image();
  sprite.src = "sprite-" + item.id + ".png";
  await sprite.decode();
  PondFishArt.speciesArt[item.id] = { variants: [{ sprite }] };
}

async function openCard() {
  const url = location.href;
  const data = await readCard(url);
  const shape = GiftLink.shapeFor(data.shape);
  document.title = shape.name + " · 塘里";
  el("play-egg").textContent = "重玩" + shape.name;
  const item = PondFish.species.find(f => f.id === data.species);
  const layer = document.createElement("canvas");
  layer.width = GiftLink.width;
  layer.height = GiftLink.height;
  layer.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(data.pixels), layer.width, layer.height), 0, 0);
  const art = new Image();
  art.src = "fish-card.svg";
  await Promise.all([art.decode(), loadBase(item)]);
  const fish = { ...PondFishArt.customLook(), species: item.id };
  if (!PondFishArt.buildCustomSprite(fish, layer, true)) throw new Error();
  paintCard(el("art"), art, null, data.name, item.name, data.sender, data.note);
  el("title").textContent = "送你一条鱼";
  el("description").textContent = "把「" + data.name + "」养在你的 Windows 桌面上。";
  el("download").href = GiftLink.download;
  if (url.startsWith(GiftLink.localPrefix)) {
    el("download").href = GiftLink.localDownload;
    el("download").textContent = "下载塘里 · 本机验收版";
    el("notice").hidden = true;
  }
  const copy = el("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      el("copy").textContent = "已复制 · 再复制一次";
      el("feedback").textContent = "已复制，回塘里就能收下。";
    }
    catch { el("feedback").textContent = "请复制地址栏里的完整链接，或复制朋友发来的整条消息。"; }
  };
  el("paper").hidden = el("steps").hidden = false;
  let stopCard;
  async function play() {
    const button = el("play-egg");
    button.disabled = true;
    stopCard?.();
    el("feedback").textContent = "";
    try {
      const { openEgg } = await import("./lucky-egg/egg.js?v=shapes");
      await openEgg({ purpose: "web", shape: shape.id, fish, name: data.name, sender: data.sender, note: data.note,
        copy, download: el("download").href });
    } catch {
      el("feedback").textContent = shape.name + "暂时无法显示，仍可复制链接收鱼。";
    }
    document.body.classList.remove("preparing");
    stopCard = animate(fish);
    button.disabled = false;
    if (el("feedback").textContent) el("feedback").scrollIntoView({ block: "nearest" });
  }
  el("play-egg").onclick = play;
  await play();
}
window.addEventListener("hashchange", () => location.reload());
openCard().catch(error => {
  document.body.classList.remove("preparing");
  el("title").textContent = "鱼卡没能打开";
  const short = [GiftCloud.publicPrefix, GiftCloud.localPrefix].some(prefix => location.href.startsWith(prefix));
  el("description").textContent = short && /^鱼卡|^暂时/.test(error.message) ? error.message :
    "请确认链接完整，再用新版浏览器打开。也可以复制整条消息，在塘里选「先看鱼卡」。";
});
