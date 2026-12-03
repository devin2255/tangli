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

// Preview and PNG share the same drawing. Text is rendered as plain text.
function paintCard(canvas, art, fish, name, type, sender, note) {
  const g = canvas.getContext("2d");
  g.save();
  g.scale(3, 3);
  const water = g.createRadialGradient(95, 40, 12, 95, 40, 290);
  water.addColorStop(0, "#528d80");
  water.addColorStop(.75, "#155b5a");
  water.addColorStop(1, "#114146");
  g.fillStyle = "#fffbf0";
  g.fillRect(0, 0, 360, 480);
  g.fillStyle = water;
  g.fillRect(0, 0, 360, 250);
  g.drawImage(art, 0, 0, 360, 250);
  g.fillStyle = "#f5e7b6";
  g.strokeStyle = "#efdfb090";
  g.strokeRect(22, 19, 30, 57);
  g.font = "bold 21px KaiTi";
  g.fillText("塘", 27, 42);
  g.fillText("里", 27, 67);
  g.save();
  g.translate(175, 128);
  g.rotate(-.21);
  g.shadowColor = "#04262860";
  g.shadowOffsetY = 30;
  g.shadowBlur = 26;
  g.drawImage(fish, -144, -64, 288, 128);
  g.restore();
  g.fillStyle = "#173f39";
  g.font = "bold 30px KaiTi";
  if (g.measureText(name).width > 250) g.font = "bold 21px KaiTi";
  g.fillText(name, 24, 290, 250);
  g.font = "15px Microsoft YaHei";
  g.fillStyle = "#59756a";
  g.fillText(type, 25, 318);
  g.font = "17px KaiTi";
  g.fillStyle = "#a24e3c";
  g.strokeStyle = "#c0715e";
  g.strokeRect(291, 269, 44, 25);
  g.fillText("手绘", 296, 287);
  g.font = "20px KaiTi";
  g.fillStyle = "#234c42";
  let line = "", y = 355;
  for (const ch of note) {
    if (g.measureText(line + ch).width > 310 && y < 403) {
      g.fillText(line, 24, y, 310);
      line = "";
      y += 24;
    }
    line += ch;
  }
  g.fillText(line, 24, y, 310);
  g.fillStyle = "#e4dcc4";
  g.fillRect(24, 424, 312, 1);
  g.fillStyle = "#7f6b4a";
  g.font = "16px Microsoft YaHei";
  g.textAlign = "right";
  g.fillText((sender || "一位朋友") + " 赠", 335, 456, 310);
  g.restore();
  canvas.setAttribute("aria-label", [name, type, note, sender].join(" "));
}

async function initialize() {
  const data = await fishCard.load();
  if (data.error) throw new Error(data.error);
  const [art, fish] = await Promise.all([image("fish-card.svg"), image(data.portrait)]);
  const { mode, name, gift } = data, type = PondFish.nameFor(data.species);
  const sender = el("sender"), note = el("note"), card = el("card");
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
    el("title").textContent = title;
    el("intro").textContent = intro;
    statusText("");
  }
  function edit() {
    page("compose", "送你一条鱼", "原鱼会留在你的池塘。拿到链接的人都能看到花纹和留言，也能收下这条鱼。");
  }
  async function perform(fn, complete) {
    el("actions").disabled = true;
    statusText("");
    try {
      const result = await fn();
      if (result?.error) statusText(result.error);
      else if (result) complete(result);
    } catch { statusText("操作失败，请重试"); }
    finally { el("actions").disabled = false; }
  }
  el("group").textContent = (mode === "send" ? "我画的" : "朋友送的") + " / " + name;
  if (mode === "send") edit();
  else {
    const incoming = mode === "receive";
    page("receive", incoming ? "有人送你一条鱼" : "它在你的池塘里",
      incoming ? "收下后，它会和你的鱼一起游、一起抢食。" :
        mode === "duplicate" ? "这份礼物已经收下了，去池塘看看它吧。" : "点一下，水面上的涟漪会告诉你它游到了哪里。");
    el("accept").textContent = incoming ? "放进我的池塘" : "在池塘里找它";
    el("cancel").hidden = !incoming;
    el("species").textContent = type;
    el("scale").textContent = Math.round(data.scale * 100) + "%";
  }
  sender.oninput = note.oninput = render;
  render();
  el("edit").onclick = edit;
  el("again").onclick = el("link").onclick = () => perform(() => fishCard.link(clean(sender.value), clean(note.value)), length => {
    const again = !el("linked").hidden;
    page("linked", "送鱼链接已复制", "直接粘贴发给朋友就好，不用另发文件。");
    el("link-length").classList.toggle("long", length > 4000);
    el("link-length").textContent = "画稿存在链接里，共 " + length.toLocaleString() +
      " 个字符。聊天软件若截断消息，可以改发下方的送鱼文件。";
    if (again) statusText("已重新复制");
  });
  el("save").onclick = () => perform(() => fishCard.save(clean(sender.value), clean(note.value)), file => {
    page("saved", "送鱼文件已保存", "用文件收鱼时，请发送原文件。");
    el("filename").textContent = file;
  });
  el("copy").onclick = () => perform(fishCard.copy, () => statusText("已复制，发给朋友即可"));
  el("reveal").onclick = () => perform(fishCard.reveal, () => {});
  el("picture").onclick = () => perform(() => fishCard.picture(card.toDataURL()), () => statusText("已保存图片。收鱼请发链接或送鱼文件"));
  el("accept").onclick = () => {
    el("actions").disabled = true;
    document.querySelector("main").classList.add("leaving");
    setTimeout(() => fishCard.done(true), 180);
  };
  el("cancel").onclick = () => fishCard.done(false);
  el("actions").disabled = false;
}
document.addEventListener("keydown", e => {
  if (!e.isComposing && e.key === "Escape") fishCard.done(false);
});
initialize().catch(() => { el("title").textContent = "鱼卡打开失败"; statusText("请关闭窗口后重试"); });
