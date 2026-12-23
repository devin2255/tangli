import { TAU, buffer, clamp, smooth } from "./math.js";
import { eggMesh } from "./shell.js";
import { cols, rows, step } from "./body.js";

// CPU triangle rasterization avoids hundreds of antialiased clip seams. Only
// the egg-sized patch is redrawn, and only while the elastic grid is changing.
function deformShell(source, chips) {
  const scale = 138,
    w = 384,
    h = 472;
  const result = buffer(w, h),
    ctx = result.getContext("2d");
  const pixels = new Uint32Array(
    source.getContext("2d").getImageData(0, 0, source.width, source.height).data.buffer,
  );
  const frame = ctx.createImageData(w, h),
    out = new Uint32Array(frame.data.buffer);
  const points = Array.from({ length: cols * rows }, (_, i) => ({
    u: ((i % cols) - (cols - 1) / 2) * step,
    v: (Math.floor(i / cols) - (rows - 1) / 2) * step,
  }));
  function triangle(a, b, c) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      ex = c.x - a.x,
      ey = c.y - a.y;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-5) return;
    const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x))),
      x1 = Math.min(w - 1, Math.max(a.x, b.x, c.x));
    const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y))),
      y1 = Math.min(h - 1, Math.max(a.y, b.y, c.y));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const s = ((x - a.x) * ey - (y - a.y) * ex) / det;
        const t = (dx * (y - a.y) - dy * (x - a.x)) / det;
        if (s < -0.00001 || t < -0.00001 || s + t > 1.00001) continue;
        const u = Math.round(425 + 400 * (a.u + s * (b.u - a.u) + t * (c.u - a.u)));
        const v = Math.round(530 - 400 * (a.v + s * (b.v - a.v) + t * (c.v - a.v)));
        if (u < 0 || v < 0 || u >= source.width || v >= source.height) continue;
        const pos = y * w + x;
        out[pos] = pixels[v * source.width + u];
        const light = a.light + s * (b.light - a.light) + t * (c.light - a.light);
        if (Math.abs(light) < 0.002) continue;
        const k = pos * 4;
        for (let ch = k; ch < k + 3; ch++) {
          const color = frame.data[ch];
          frame.data[ch] = color + (light > 0 ? 255 - color : color) * light;
        }
      }
  }
  let revision = -1;
  function update(body) {
    if (revision === body.revision) return;
    revision = body.revision;
    out.fill(0);
    points.forEach((p, i) => {
      const grid = body.grid,
        k = i * 4;
      p.x = w / 2 + scale * (p.u + grid[k]);
      p.y = h / 2 - scale * (p.v + grid[k + 1]);
      // Interpolate shading from the entire depth field, including dents
      // left behind by earlier fingers. Light falls from the upper left.
      const dx = i % cols ? (grid[k + 2] - grid[k - 2]) / step : 0;
      const dy = i >= cols ? (grid[k + 2] - grid[k + 2 - 4 * cols]) / step : 0;
      p.light = clamp(0.44 * grid[k + 2] + 0.18 * dx - 0.24 * dy, -0.47, 0.36);
      if (i >= cols && i % cols) {
        triangle(p, points[i - 1], points[i - cols]);
        triangle(points[i - cols - 1], points[i - 1], points[i - cols]);
      }
    });
    ctx.putImageData(frame, 0, 0);
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, w / 2, h / 2);
    ctx.globalCompositeOperation = "source-atop";
    ctx.lineJoin = "round";
    for (const chip of chips) {
      const { cx, cy } = chip;
      chip.damage = body.sample(cx, cy, 3);
      if (!body.broken && chip.damage < 0.01) continue;
      chip.x = cx + body.sample(cx, cy, 0);
      chip.y = -cy - body.sample(cx, cy, 1);
      chip.path = new Path2D();
      for (const [x, y] of chip.points) chip.path.lineTo(x + body.sample(x, y, 0), -y - body.sample(x, y, 1));
      chip.path.closePath();
      ctx.globalAlpha = chip.damage;
      ctx.strokeStyle = "#654123";
      ctx.lineWidth = 0.008 + 0.044 * chip.damage;
      ctx.stroke(chip.path);
      const gel = smooth(0.25, 0.85, chip.damage);
      if (gel) {
        ctx.globalAlpha = gel;
        ctx.strokeStyle = "#37b7ac";
        ctx.lineWidth *= 0.68;
        ctx.stroke(chip.path);
        ctx.strokeStyle = "#cafcef";
        ctx.lineWidth *= 0.32;
        ctx.stroke(chip.path);
      }
    }
    ctx.restore();
  }
  return {
    update,
    draw(g) {
      g.drawImage(result, -w / 2 / scale, -h / 2 / scale, w / scale, h / scale);
    },
  };
}

// A 2D path keeps the same timing, controls and gift on machines that have
// disabled graphics acceleration. Reuse an offscreen painted shell per frame.
export function canvasRenderer(canvas, leaf, print, coatings) {
  const g = canvas.getContext("2d");
  const drawShell = coatings ? coatings.flatRenderer(g) : flatEgg(g, print);
  let bg;
  function draw(f) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(bg, 0, 0);
    const k = f.r * f.dpr;
    g.setTransform(k, 0, 0, k, f.x * f.dpr, f.y * f.dpr);
    g.save();
    for (let i = 0; i < 16; i += 4) {
      const t = f.waves[i + 2];
      if (!f.waves[i + 3] || t < 0.025 || t > 2) continue;
      g.globalAlpha = 0.42 * (1 - t * 0.5);
      g.strokeStyle = "#d6ffe6";
      g.lineWidth = 0.014;
      g.beginPath();
      g.ellipse(f.waves[i], -f.waves[i + 1], t * 2.18, t * 1.2, 0, 0, TAU);
      g.stroke();
    }
    const [x, y, w, a] = f.leaf;
    g.globalAlpha = a;
    g.shadowColor = "#082b27bb";
    g.shadowBlur = k * 0.25;
    g.shadowOffsetY = k * 0.19;
    g.drawImage(leaf, x - w * 0.5, -y - w * 0.2175, w, w * 0.435);
    g.restore();
    if (f.age >= 0 && f.release < 1) {
      g.save();
      g.translate(f.bx, -f.by);
      const spread = smooth(0.2, 1.54, f.age),
        r = (0.64 + 0.36 * smooth(0, 0.34, f.age)) * (1 - smooth(0.45, 1, f.release));
      g.beginPath();
      g.ellipse(
        0,
        0,
        (0.92 + 0.69 * spread + 0.17 * f.press) * r,
        (1.11 - 0.38 * spread + 0.026 * Math.sin(6 * f.clock) - 0.14 * f.press) * r,
        0,
        0,
        TAU,
      );
      const glass = g.createLinearGradient(0, -0.8, 0, 0.8);
      glass.addColorStop(0, "#eaffff");
      glass.addColorStop(0.21, "#2fcac6c9");
      glass.addColorStop(0.58, "#00635cda");
      glass.addColorStop(1, "#93ffe7ee");
      g.fillStyle = glass;
      g.fill();
      g.strokeStyle = "#dffffe";
      g.lineWidth = 0.02;
      g.stroke();
      g.clip();
      g.translate(f.fishX - f.bx, -f.fishY + f.by);
      g.rotate(f.angle);
      g.drawImage(f.fishImage, -f.width * 0.5, -f.width * 0.5, f.width, f.width);
      g.restore();
    }
    drawShell(f);
  }
  return {
    draw,
    resize: (image) => {
      bg = image;
    },
  };
}

function flatEgg(g, print) {
  const surface = buffer(850, 1060);
  const ctx = surface.getContext("2d");
  ctx.translate(425, 530);
  ctx.scale(400, 400);
  const outline = new Path2D();
  for (let i = 0; i <= 144; i++) {
    const a = (i / 144) * TAU;
    outline.lineTo(Math.cos(a) * (1 - 0.155 * Math.sin(a)), -1.29 * Math.sin(a));
  }
  outline.closePath();
  ctx.save();
  ctx.clip(outline);
  ctx.fillStyle = "#fff6df";
  ctx.fillRect(-2, -2, 4, 4);
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(print, -0.77, -0.9, 1.54, 1.925);
  const shadow = ctx.createRadialGradient(-0.32, -0.61, 0.04, 0, -0.27, 1.51);
  shadow.addColorStop(0, "#ffffff");
  shadow.addColorStop(0.42, "#fdf5ef");
  shadow.addColorStop(0.73, "#d6b58b");
  shadow.addColorStop(0.96, "#927753");
  ctx.fillStyle = shadow;
  ctx.fillRect(-2, -2, 4, 4);
  ctx.restore();
  const chips = [];
  eggMesh(chips);
  const shell = deformShell(surface, chips);
  return function draw(f) {
    if (f.age > 1.1) return;
    g.save();
    g.rotate(f.tilt[0] * 0.42);
    const displaced = f.body.energy || f.body.dented;
    if (displaced) shell.update(f.body);
    if (f.age < 0) {
      g.save();
      g.translate(0.17, 1.27);
      g.scale(1, 0.24);
      const contact = g.createRadialGradient(0, 0, 0, 0, 0, 0.97);
      contact.addColorStop(0, "#121509ef");
      contact.addColorStop(1, "#14220b00");
      g.fillStyle = contact;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
      if (displaced) shell.draw(g);
      else g.drawImage(surface, -1.0625, -1.325, 2.125, 2.65);
    } else {
      for (const { path, x, y, seed, damage } of chips) {
        const t = Math.max(0, f.age - seed * 0.12 - 0.18 * (1 - damage));
        g.save();
        g.globalAlpha = 1 - smooth(0.42, 0.98, t);
        g.translate(
          x + t * (x * (1.38 + seed * 2) + (seed - 0.5) * 1.5),
          y + t * (y * 1.83 - 1.13) + t * t * 3.44,
        );
        g.rotate(t * (seed - 0.5) * 9);
        g.scale(Math.cos((2 + seed * 3.4) * t), 1 - t * 0.68);
        g.translate(-x, -y);
        g.lineWidth = 0.022;
        g.strokeStyle = "#d6a05b";
        g.stroke(path);
        g.clip(path);
        shell.draw(g);
        g.restore();
      }
    }
    g.restore();
  };
}
