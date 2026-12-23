"use strict";
const el = id => document.getElementById(id);
const statusText = text => { el("status").textContent = text; };
const clean = text => text.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]+/g, " ").trim();
async function image(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function initialize() {
  const data = await fishCard.load();
  if (data.error) throw new Error(data.error);
  if (data.openEgg) document.body.classList.add("opening");
  const [art, fish] = await Promise.all([image("fish-card.svg"), image(data.portrait)]);
  const { mode, name, gift } = data, type = PondFish.nameFor(data.species);
  const sender = el("sender"), note = el("note"), card = el("card");
  const tryEgg = el("try-egg");
  let shape = GiftLink.shapeFor(gift?.shape);
  el("shapes").onchange = event => {
    if (mode !== "send") return;
    shape = GiftLink.shapeFor(event.target.value);
    el("try-label").textContent = shape.preview;
  };
  sender.value = gift?.sender || "";
  note.value = gift?.note || "";
  function render() {
    paintCard(card, art, fish, name, type, clean(sender.value), clean(note.value));
    el("count").textContent = note.value.length + " / 40";
  }
  function page(id, title, intro) {
    for (const key of ["compose", "linked", "saved", "receive"]) el(key).hidden = key !== id;
    el("edit").hidden = id !== "linked" && id !== "saved";
    el("save").hidden = id !== "compose" && id !== "linked";
    tryEgg.hidden = id !== "compose" && id !== "receive";
    el("title").textContent = title;
    el("intro").textContent = intro;
    statusText("");
  }
  function edit() {
    el("try-label").textContent = shape.preview;
    page("compose", "送一条鱼给朋友", "原鱼会留在你的池塘。拿到链接的人都能看到鱼、署名和留言。");
  }
  async function perform(fn, complete) {
    tryEgg.disabled = el("actions").disabled = true;
    statusText("");
    try {
      const result = await fn();
      if (result?.error) statusText(result.error);
      else if (result) complete(result);
    } catch { statusText("操作失败，请重试"); }
    finally { tryEgg.disabled = el("actions").disabled = false; }
  }
  el("group").textContent = (mode === "send" ? "我画的" : "朋友送的") + " / " + name;
  if (mode === "send") edit();
  else {
    const incoming = mode === "receive";
    el("try-label").textContent = incoming ? shape.open : "重玩" + shape.name;
    page("receive", incoming ? "有人送你一条鱼" : "它在你的池塘里",
      incoming ? "收下后，它会和你的鱼一起游、一起抢食。" :
        mode === "duplicate" ? "这份礼物已经收下了，去池塘看看它吧。" : "点一下，水面上的涟漪会告诉你它游到了哪里。");
    el("accept").textContent = incoming ? "放进池塘" : "在池塘里找它";
    el("cancel").hidden = !incoming;
    el("species").textContent = type;
    el("scale").textContent = Math.round(data.scale * 100) + "%";
  }
  sender.oninput = note.oninput = render;
  render();
  el("edit").onclick = edit;
  el("short-link").hidden = el("short-detail").hidden = !data.shortLinks;
  if (data.shortLinks) el("link").classList.remove("primary");
  if (data.localShortLinks) el("short-detail").textContent = "本机短链接验收 · 加密上传";
  let lastShareWasShort = false;
  const share = short => perform(() => fishCard.link(clean(sender.value), clean(note.value), short, shape.id), length => {
    const again = !el("linked").hidden;
    lastShareWasShort = short;
    page("linked", shape.name + "消息已复制", short && data.localShortLinks
      ? "可在这台电脑的浏览器打开鱼卡，再用验收版收鱼。"
      : "把消息发给朋友，手机和电脑都能打开。想养到桌面上，就用 Windows 版塘里收鱼。");
    el("link-length").classList.toggle("long", !short && length > 4000);
    if (short) {
      el("link-length").textContent = data.localShortLinks
        ? "这个验收链接仅供本机打开。"
        : "鱼卡链接长 " + length + " 个字符，30 天有效。已收下的鱼会留在池塘里。";
    } else {
      el("link-length").textContent = "画稿保存在链接里，共 " + length.toLocaleString() +
        " 个字符。如果聊天软件截断消息，可以改发下方的送鱼文件。";
    }
    if (again) statusText("已重新复制");
  });
  el("short-link").onclick = () => share(true);
  el("link").onclick = () => share(false);
  el("again").onclick = () => share(lastShareWasShort);
  el("save").onclick = () => perform(() => fishCard.save(clean(sender.value), clean(note.value), shape.id), file => {
    page("saved", "送鱼文件已保存", "小鱼藏在" + shape.name + "里，请把原文件发给朋友。");
    el("filename").textContent = file;
  });
  el("copy").onclick = () => perform(fishCard.copy, () => statusText("已复制，发给朋友即可"));
  el("reveal").onclick = () => perform(fishCard.reveal, () => {});
  el("picture").onclick = () => perform(() => fishCard.picture(card.toDataURL()), () => statusText("已保存图片。收鱼请发链接或送鱼文件"));
  el("accept").onclick = () => {
    tryEgg.disabled = el("actions").disabled = true;
    document.querySelector("main").classList.add("leaving");
    setTimeout(() => fishCard.done(true), 180);
  };
  el("cancel").onclick = () => fishCard.done(false);
  async function showEgg() {
    tryEgg.disabled = el("actions").disabled = true;
    statusText("");
    try {
      const [{ openEgg }, sprite] = await Promise.all([import("./lucky-egg/egg.js"), image(data.sprite)]);
      const action = await openEgg({
        purpose: mode, shape: shape.id, name, sender: clean(sender.value), note: clean(note.value),
        fish: { ...PondFishArt.customLook(), species: data.species, sprite },
      });
      if (mode === "receive" && action !== "card") {
        fishCard.done(action === "accept");
        return;
      }
    } catch (error) {
      console.warn("礼物预览不可用", error);
      statusText(shape.name + "暂时无法显示，仍可使用鱼卡。");
    }
    document.body.classList.remove("preparing", "opening");
    tryEgg.disabled = el("actions").disabled = false;
  }
  tryEgg.onclick = showEgg;
  if (data.openEgg && (mode === "receive" || mode === "duplicate")) return showEgg();
  document.body.classList.remove("preparing");
  el("actions").disabled = false;
}
document.addEventListener("keydown", e => {
  if (!e.isComposing && e.key === "Escape" && !document.querySelector("#lucky-egg")) fishCard.done(false);
});
initialize().catch(() => {
  document.body.classList.remove("preparing", "opening");
  el("title").textContent = "鱼卡打开失败";
  statusText("请关闭窗口后重试");
});
