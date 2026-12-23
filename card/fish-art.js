const PondFishArt = (() => {
  "use strict";
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const KOI = { x0: -78, x1: 48, hh: 28, res: 3 };
  const speciesArt = {};

  function shade(hex, amt) {
    const n = parseInt(String(hex).replace("#", ""), 16);
    if (!Number.isFinite(n)) return hex;
    const r = clamp((n >> 16) + amt, 0, 255);
    const g = clamp(((n >> 8) & 255) + amt, 0, 255);
    const b = clamp((n & 255) + amt, 0, 255);
    return "rgb(" + r + "," + g + "," + b + ")";
  }
  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  function prepareSpeciesArt(art) {
    // The final swimming sprite is under 400 px wide. Downsample the source
    // before scanning its alpha so adding fish types does not stall startup.
    const sampleScale = Math.min(1, 640 / Math.max(art.img.naturalWidth, art.img.naturalHeight));
    const source = makeCanvas(art.img.naturalWidth * sampleScale, art.img.naturalHeight * sampleScale);
    const sg = source.getContext("2d", { willReadFrequently: true });
    sg.drawImage(art.img, 0, 0, source.width, source.height);
    const pixels = sg.getImageData(0, 0, source.width, source.height).data;
    let x0 = source.width, y0 = source.height, x1 = -1, y1 = -1;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      if (pixels[(y * source.width + x) * 4 + 3] < 20) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < x0 || y1 < y0) return;
    const sw = x1 - x0 + 1, sh = y1 - y0 + 1;
    // Keep the body scale when replacing art whose splayed fins used to determine its height.
    const fitHeight = Math.max(sh, source.height * (art.minFitHeight || 0));
    const filters = ["none", "brightness(0.92) saturate(0.92)", "brightness(1.08) saturate(1.08)"];
    art.variants = (art.single ? ["none"] : filters).map((filter) => {
      const c = makeCanvas((KOI.x1 - KOI.x0) * KOI.res, KOI.hh * 2 * KOI.res);
      const g = c.getContext("2d");
      const k = Math.min((c.width - 12) / sw, (c.height - 12) / fitHeight);
      const dw = sw * k, dh = sh * k;
      art.noseX = (KOI.x0 + KOI.x1) / 2 + dw / (2 * KOI.res);
      g.filter = filter;
      g.drawImage(source, x0, y0, sw, sh, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
      g.filter = "none";
      return { sprite: c, shadow: makeShadow(c) };
    });
  }

  function load(item, single) {
    if (!item.image) return Promise.resolve();
    if (speciesArt[item.id]) return speciesArt[item.id].ready;
    const art = { id: item.id, img: new Image(), variants: null, minFitHeight: item.minFitHeight, single };
    speciesArt[item.id] = art;
    art.img.src = item.image;
    art.ready = art.img.decode().then(() => prepareSpeciesArt(art)).catch(() => { delete speciesArt[item.id]; });
    return art.ready;
  }

  function rgba(hex, a) {
    const n = parseInt(String(hex).replace("#", ""), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }

  function koiBodyPath(g) {
    if (g.beginPath) g.beginPath();
    g.moveTo(47, 0);
    g.bezierCurveTo(47, -4.8, 43, -9.2, 35, -10.8);
    g.bezierCurveTo(26, -12.2, 14, -12, 2, -10);
    g.bezierCurveTo(-10, -7.8, -22, -4.4, -31, -2.6);
    g.lineTo(-31, 2.6);
    g.bezierCurveTo(-22, 4.4, -10, 7.8, 2, 10);
    g.bezierCurveTo(14, 12, 26, 12.2, 35, 10.8);
    g.bezierCurveTo(43, 9.2, 47, 4.8, 47, 0);
    g.closePath();
  }

  function koiTailPath(g) {
    if (g.beginPath) g.beginPath();
    g.moveTo(-28, -2.8);
    g.bezierCurveTo(-40, -2.1, -49, -4.2, -59, -4.2);
    g.bezierCurveTo(-64, -4.2, -68, -2.9, -69.5, -0.6);
    g.bezierCurveTo(-70, 0.2, -69.2, 1.1, -67.5, 1.7);
    g.bezierCurveTo(-57, 5.1, -43, 1.9, -28, 2.8);
    g.closePath();
  }

  function blobPath(g, s) {
    g.beginPath();
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const k = 1 + 0.16 * Math.sin(a * 3 + s.seed) + 0.09 * Math.sin(a * 5 + s.seed * 2.3);
      const px = Math.cos(a) * s.rx * k;
      const py = Math.sin(a) * s.ry * k;
      const x = s.x + px * Math.cos(s.rot) - py * Math.sin(s.rot);
      const y = s.y + px * Math.sin(s.rot) + py * Math.cos(s.rot);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
  }

  function buildKoiSprite(f, paint, noShadow) {
    const BW = KOI.x1 - KOI.x0;
    const R = KOI.res;
    const c = document.createElement("canvas");
    c.width = (KOI.x1 - KOI.x0) * R;
    c.height = KOI.hh * 2 * R;
    const g = c.getContext("2d");
    g.scale(R, R);
    g.translate(-KOI.x0, KOI.hh);

    g.fillStyle = rgba(f.fin, 0.55);
    [-1, 1].forEach((side) => {
      g.beginPath();
      g.ellipse(-10, side * 10.5, 6.5, 2.6, side * 0.55, 0, Math.PI * 2);
      g.fill();
    });

    const tg = g.createLinearGradient(-28, 0, -70, 0);
    const warm = f.pattern === "orange" || f.pattern === "gold";
    tg.addColorStop(0, rgba(warm ? f.body : f.fin, 0.92));
    tg.addColorStop(0.18, warm ? rgba(f.body, 0.7) : rgba(f.color, f.pattern === "white" ? 0.05 : 0.22));
    tg.addColorStop(0.5, rgba(f.fin, 0.5));
    tg.addColorStop(1, rgba(f.fin, 0.26));
    g.fillStyle = tg;
    g.filter = "blur(0.45px)";
    koiTailPath(g);
    g.fill();
    g.filter = "none";
    g.save();
    koiTailPath(g);
    g.clip();
    if (paint) {
      g.save();
      // Existing paint used a flat fork. Fold its colors towards the dorsal centerline.
      if (f.v === 2) g.scale(1, 0.18);
      g.globalAlpha = 0.6;
      g.drawImage(paint, KOI.x0, -KOI.hh, BW, KOI.hh * 2);
      g.restore();
    }
    g.strokeStyle = "rgba(255,255,255,0.38)";
    g.lineWidth = 0.3;
    for (let k = -2; k <= 2; k++) {
      g.beginPath();
      g.moveTo(-29, k * 0.35);
      g.quadraticCurveTo(-48, k, -67 + Math.abs(k) * 2, k * 1.15 - 0.5);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.lineWidth = 0.35;
    koiTailPath(g);
    g.stroke();

    g.save();
    koiBodyPath(g);
    g.clip();
    g.fillStyle = f.body;
    g.fillRect(-40, -20, 90, 40);
    g.filter = "blur(1.2px)";
    f.spots.forEach((s) => {
      const sg = g.createRadialGradient(s.x - s.rx * 0.25, s.y - s.ry * 0.3, 0.5, s.x, s.y, Math.max(s.rx, s.ry) * 1.15);
      sg.addColorStop(0, shade(f.color, 34));
      sg.addColorStop(0.6, f.color);
      sg.addColorStop(1, shade(f.color, -14));
      g.fillStyle = sg;
      blobPath(g, s);
      g.fill();
    });
    g.fillStyle = "#28211d";
    (f.ink || []).forEach((s) => {
      blobPath(g, s);
      g.fill();
    });
    g.filter = "none";
    if (paint) g.drawImage(paint, KOI.x0, -KOI.hh, BW, KOI.hh * 2);
    for (let row = -4; row <= 4; row++) {
      for (let col = 0; col < 14; col++) {
        const x = -26 + col * 3.6 + (row % 2 ? 1.8 : 0);
        if (x > 23) continue;
        const y = row * 3.1;
        g.strokeStyle = "rgba(110,40,10,0.11)";
        g.lineWidth = 0.35;
        g.beginPath();
        g.arc(x, y, 2.3, Math.PI - 1.15, Math.PI + 1.15);
        g.stroke();
        g.strokeStyle = "rgba(255,255,255,0.2)";
        g.beginPath();
        g.arc(x + 0.45, y, 2.3, Math.PI - 1, Math.PI + 1);
        g.stroke();
      }
    }
    const side = g.createLinearGradient(0, -13, 0, 13);
    side.addColorStop(0, "rgba(20,70,70,0.30)");
    side.addColorStop(0.28, "rgba(20,70,70,0)");
    side.addColorStop(0.7, "rgba(20,70,70,0)");
    side.addColorStop(1, "rgba(20,70,70,0.36)");
    g.fillStyle = side;
    g.fillRect(-40, -20, 90, 40);
    g.strokeStyle = "rgba(60,30,20,0.12)";
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(25, -11);
    g.quadraticCurveTo(30, 0, 25, 11);
    g.stroke();
    g.fillStyle = "rgba(255,255,255,0.6)";
    g.beginPath();
    g.ellipse(-4, 0, 15, 1.2, 0, 0, Math.PI * 2);
    g.fill();
    g.filter = "blur(2.5px)";
    g.fillStyle = "rgba(255,255,255,0.5)";
    g.beginPath();
    g.ellipse(12, -4.2, 22, 2.4, -0.04, 0, Math.PI * 2);
    g.fill();
    g.filter = "none";
    g.restore();

    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineWidth = 0.45;
    koiBodyPath(g);
    g.stroke();
    [-1, 1].forEach((sd) => {
      g.fillStyle = "#1d1916";
      g.beginPath();
      g.arc(38.5, sd * 6.6, 1.15, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.9)";
      g.beginPath();
      g.arc(38.8, sd * 6.6 - 0.4, 0.4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "rgba(60,30,20,0.3)";
      g.beginPath();
      g.arc(43.5, sd * 3, 0.55, 0, Math.PI * 2);
      g.fill();
    });
    f.sprite = c;
    f.shadow = noShadow ? null : makeShadow(c);
    f.thumb = null;
  }

  function editorFrame(w, h) {
    const BW = KOI.x1 - KOI.x0;
    const s = Math.min(w / BW, h / (KOI.hh * 2));
    return { s: s, ox: (w - BW * s) / 2, oy: (h - KOI.hh * 2 * s) / 2 };
  }

  function koiClipPath(w, h) {
    const fr = editorFrame(w, h);
    const m = new DOMMatrix().translate(fr.ox, fr.oy).scale(fr.s).translate(-KOI.x0, KOI.hh);
    const shape = new Path2D();
    const add = (draw) => {
      const p = new Path2D();
      draw(p);
      shape.addPath(p, m);
    };
    add(koiBodyPath);
    add(koiTailPath);
    add((p) => {
      p.ellipse(-10, 10.5, 7, 3, 0.55, 0, Math.PI * 2);
      p.ellipse(-10, -10.5, 7, 3, -0.55, 0, Math.PI * 2);
    });
    return shape;
  }

  function paintFromView(view) {
    const fr = editorFrame(view.width, view.height);
    const BW = KOI.x1 - KOI.x0;
    const c = document.createElement("canvas");
    c.width = BW * KOI.res;
    c.height = KOI.hh * 2 * KOI.res;
    c.getContext("2d").drawImage(view, fr.ox, fr.oy, BW * fr.s, KOI.hh * 2 * fr.s, 0, 0, c.width, c.height);
    return c;
  }

  function legacyPaint(img) {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const src = document.createElement("canvas");
    src.width = w;
    src.height = h;
    const sg = src.getContext("2d");
    sg.drawImage(img, 0, 0);
    sg.clearRect(w * 0.72 - 9, h * 0.48 - 9, 18, 18);
    const data = sg.getImageData(0, 0, w, h);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      const mx = Math.max(px[i], px[i + 1], px[i + 2]);
      const mn = Math.min(px[i], px[i + 1], px[i + 2]);
      if (mx - mn < 28 && (px[i] + px[i + 1] + px[i + 2]) / 3 > 140) px[i + 3] = 0;
    }
    sg.putImageData(data, 0, 0);
    const BW = KOI.x1 - KOI.x0;
    const R = KOI.res;
    const c = document.createElement("canvas");
    c.width = BW * R;
    c.height = KOI.hh * 2 * R;
    const g = c.getContext("2d");
    const cy = h * 0.52;
    const ry = h * 0.28;
    const unitY = ry / 12.4;
    const sy = cy - KOI.hh * unitY;
    const sh = KOI.hh * 2 * unitY;
    const bodyL = w * 0.34;
    const bodyR = w * 0.78;
    const tailL = bodyL - 78;
    const toX = (u) => (u - KOI.x0) * R;
    g.drawImage(src, tailL, sy, bodyL - tailL, sh, toX(-70), 0, toX(-31) - toX(-70), c.height);
    g.drawImage(src, bodyL, sy, bodyR - bodyL, sh, toX(-31), 0, toX(47) - toX(-31), c.height);
    return c;
  }

  function customLook() {
    return { pattern: "custom", body: "#fbf8f2", color: "#fbf8f2", fin: "#fffaf4", spots: [], ink: [] };
  }

  function buildCustomSprite(fish, paint, noShadow) {
    if (fish.species === "koi") {
      buildKoiSprite(fish, paint, noShadow);
      return true;
    }
    const base = speciesArt[fish.species]?.variants?.[0]?.sprite;
    if (!base) return false;
    const c = makeCanvas(base.width, base.height);
    const g = c.getContext("2d");
    g.drawImage(base, 0, 0);
    // Keep the species silhouette and leave the original fin rays visible under the color.
    g.globalCompositeOperation = "source-atop";
    g.globalAlpha = 0.8;
    g.drawImage(paint, 0, 0, c.width, c.height);
    fish.sprite = c;
    fish.shadow = noShadow ? null : makeShadow(c);
    fish.thumb = null;
    return true;
  }

  function drawPectorals(g, f, flap) {
    [-1, 1].forEach((side) => {
      g.save();
      g.translate(24, side * 9.5);
      g.rotate(side * (Math.PI - 0.8 + flap));
      const fg = g.createLinearGradient(0, 0, 17, 0);
      fg.addColorStop(0, rgba(f.fin, 0.85));
      fg.addColorStop(1, rgba(f.fin, 0.22));
      g.fillStyle = fg;
      g.beginPath();
      g.moveTo(0, -2.2);
      g.quadraticCurveTo(9, -5.5, 16, -3.2);
      g.quadraticCurveTo(18.5, 0.5, 15, 4.2);
      g.quadraticCurveTo(8, 4.4, 0, 2.2);
      g.closePath();
      g.fill();
      g.strokeStyle = "rgba(255,255,255,0.45)";
      g.lineWidth = 0.35;
      for (let k = -2; k <= 2; k++) {
        g.beginPath();
        g.moveTo(0.5, k * 0.6);
        g.lineTo(15.5, k * 1.6);
        g.stroke();
      }
      g.restore();
    });
  }

  function drawCustomFishPreview(g, view, paintLayer, species) {
    const look = { ...customLook(), species };
    if (!buildCustomSprite(look, paintFromView(paintLayer), true)) return false;
    const fr = editorFrame(view.width, view.height);
    g.save();
    g.translate(fr.ox, fr.oy);
    g.scale(fr.s, fr.s);
    g.translate(-KOI.x0, KOI.hh);
    g.save();
    g.translate(4, 6);
    g.globalAlpha = 0.18;
    g.filter = "blur(" + fr.s * 2 + "px)";
    g.drawImage(look.sprite, KOI.x0, -KOI.hh, KOI.x1 - KOI.x0, KOI.hh * 2);
    g.restore();
    if (species === "koi") drawPectorals(g, look, 0);
    g.drawImage(look.sprite, KOI.x0, -KOI.hh, KOI.x1 - KOI.x0, KOI.hh * 2);
    g.restore();
    // The gift animation needs the same painted body before the preview's
    // shadow and (for koi) animated pectoral fins have been composited.
    return look.sprite;
  }

  function makeShadow(src, blur) {
    const s = document.createElement("canvas");
    s.width = src.naturalWidth || src.width;
    s.height = src.naturalHeight || src.height;
    const g = s.getContext("2d");
    g.filter = "blur(" + (blur || 3 * KOI.res) + "px)";
    g.drawImage(src, 0, 0);
    g.filter = "none";
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "rgb(14,66,60)";
    g.fillRect(0, 0, s.width, s.height);
    return s;
  }

  return { load, KOI, speciesArt, buildKoiSprite, legacyPaint, buildCustomSprite, customLook, drawPectorals, drawCustomFishPreview, paintFromView, makeShadow, koiClipPath };
})();
