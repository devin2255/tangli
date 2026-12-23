import { meshStride } from "./surface.js";
import { mix, smooth, buffer } from "./math.js";
const { min, max, abs, pow, sin, sqrt } = Math;
export function flatRenderer(g) {
  let previous = null,
    cache,
    ctx,
    rgba,
    depth;
  const palette = [
    [96, 148, 57],
    [142, 190, 103],
    [246, 207, 127],
    [255, 154, 147],
    [164, 197, 78],
  ];
  function project(m, ratio, half) {
    const n = m.v.length / meshStride,
      s = m.v;
    const v = m.cpu || (m.cpu = new Float32Array(n * 6));
    const col = palette[m.kind] || palette[2];
    for (let i = 0, j = 0; i < s.length; i += meshStride, j += 6) {
      v[j] = s[i] * ratio + half;
      v[j + 1] = half - s[i + 1] * ratio;
      v[j + 2] = s[i + 2];
      const front = s[i + 5] < 0 ? -1 : 1;
      const nx = front * s[i + 3],
        ny = front * s[i + 4],
        nz = front * s[i + 5];
      const light = 0.67 + 0.36 * (-0.51 * nx + 0.72 * ny + 0.55 * nz);
      const shine = pow(max(0, -0.28 * nx + 0.406 * ny + 0.869 * nz), 30) * 64;
      const u = s[i + 6],
        t = s[i + 7],
        d = s[i + 10];
      const wet = m.kind === 1 && s[i + 11] > 0.94 && d < 0.26;
      const foil =
        (m.kind === 1 && (t > 0.977 || abs(d - 0.326) < 0.015)) ||
        (m.kind === 0 && t > 0.926 && t < 0.995) ||
        (m.kind === 3 && (u < 0.014 || u > 0.989));
      const cc = foil ? [249, 194, 94] : wet ? [48, 206, 181] : col;
      for (let c = 0; c < 3; c++) {
        const base =
          m.kind === 3 && !foil ? mix([255, 244, 210][c], [255, 92, 118][c], smooth(0.36, 0.96, t)) : cc[c];
        v[j + 3 + c] = base * light + shine + 9 + (m.kind === 2 ? 32 * t : 0);
      }
    }
    return v;
  }
  function raster(m, half, r) {
    const w = half * 2,
      v = project(m, r, half),
      indices = m.indices,
      D = rgba.data;
    m.dirty = false;
    for (let i = 0; i < indices.length; i += 3) {
      const a = 6 * indices[i],
        b = 6 * indices[i + 1],
        c = 6 * indices[i + 2];
      const x = v[a],
        y = v[a + 1],
        u = v[b] - x,
        k = v[b + 1] - y,
        l = v[c] - x,
        t = v[c + 1] - y;
      const den = u * t - k * l;
      if (abs(den) < 0.0005) continue;
      const x1 = max(0, Math.ceil(x + min(0, u, l))),
        x2 = min(w - 1, x + max(0, u, l));
      const y1 = max(0, Math.ceil(y + min(0, k, t))),
        y2 = min(w - 1, y + max(0, k, t));
      for (let j = y1; j <= y2; j++)
        for (let h = x1; h <= x2; h++) {
          const f1 = ((h - x) * t - (j - y) * l) / den,
            f2 = ((j - y) * u - (h - x) * k) / den;
          if (f1 < -0.0001 || f2 < -0.0001 || f1 + f2 > 1.0001) continue;
          const idx = j * w + h,
            f0 = 1 - f1 - f2;
          const z = f0 * v[a + 2] + f1 * v[b + 2] + f2 * v[c + 2];
          if (z < depth[idx]) continue;
          depth[idx] = z;
          const out = 4 * idx;
          for (let q = 3; q < 6; q++) D[out + q - 3] = f0 * v[a + q] + f1 * v[b + q] + f2 * v[c + q];
          D[out + 3] = 255;
        }
    }
  }
  return function draw(f) {
    const model = f.model;
    if (f.release > 0.98 || (f.shape === "pod" && f.age > 1.4)) return;
    if (f.age < 0) {
      g.save();
      g.translate(0.08, 1.2);
      g.scale(1.34, 0.33);
      const shadow = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      shadow.addColorStop(0, "#000b");
      shadow.addColorStop(1, "#00100000");
      g.fillStyle = shadow;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    }
    const r = min(149, Math.ceil(f.r * f.dpr * 1.125)),
      half = Math.ceil(2.85 * r);
    if (!cache || cache.width !== 2 * half) {
      cache = buffer(2 * half, 2 * half);
      ctx = cache.getContext("2d");
      rgba = ctx.createImageData(half * 2, half * 2);
      depth = new Float32Array(half * half * 4);
    }
    if (
      previous !== model ||
      model.meshes.some((m) => m.visible && m.dirty) ||
      (f.age >= 0 && f.age < 2.07) ||
      f.release > 0
    ) {
      depth.fill(-99);
      rgba.data.fill(0);
      if (f.shape === "lotus" && f.age >= 0) {
        const spread = smooth(0.2, 1.54, f.age),
          size = (0.64 + 0.36 * smooth(0, 0.34, f.age)) * (1 - smooth(0.45, 1, f.release));
        const rx = (0.92 + 0.69 * spread + 0.17 * f.press) * size * r,
          ry = (1.11 - 0.38 * spread + 0.026 * sin(6 * f.clock) - 0.14 * f.press) * size * r;
        const h = half - f.by * r;
        for (let y = max(0, Math.floor(h - ry)); y < min(2 * half, h + ry); y++) {
          const span = rx * sqrt(max(0, 1 - ((y - h) / ry) ** 2));
          const i = 2 * y * half + half + Math.round(f.bx * r);
          depth.fill(mix(-4, 1.58, smooth(0.26, 0.81, f.age)), i - Math.floor(span), i + Math.ceil(span));
        }
      }
      for (const m of model.meshes) if (m.visible) raster(m, half, r);
      ctx.putImageData(rgba, 0, 0);
      previous = model;
    }
    g.drawImage(cache, -half / r, -half / r, (2 * half) / r, (2 * half) / r);
  };
}
