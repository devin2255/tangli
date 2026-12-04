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
  if (fish) g.drawImage(fish, -144, -64, 288, 128);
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
