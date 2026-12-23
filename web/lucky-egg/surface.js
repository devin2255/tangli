// Mesh vertices are in leaf units, y up, z towards the viewer. Keep their
// deformed positions on the CPU so picking follows the actual moving petals.
const { cos, sin, sqrt, abs, max, min } = Math;
export const meshStride = 12;
export class Surface {
  constructor(n, m, kind, seed = 0, owner = null) {
    this.n = n;
    this.m = m;
    this.kind = kind;
    this.seed = seed;
    this.owner = owner;
    this.v = new Float32Array((n + 1) * (m + 1) * meshStride);
    this.indices = new Uint16Array(n * m * 6);
    let k = 0;
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        const a = i + j * (n + 1),
          b = a + n + 1;
        this.indices.set([a, a + 1, b, b, a + 1, b + 1], k);
        k += 6;
      }
  }
  fill(fn) {
    const { n, m, v } = this;
    this.minX = this.minY = 10;
    this.maxX = this.maxY = -10;
    this.visible = true;
    for (let j = 0, k = 0; j <= m; j++)
      for (let i = 0; i <= n; i++, k += meshStride) {
        const u = i / n,
          t = j / m;
        const pt = fn(u, t);
        const x = pt[0],
          y = pt[1];
        this.minX = min(this.minX, x);
        this.maxX = max(this.maxX, x);
        this.minY = min(this.minY, y);
        this.maxY = max(this.maxY, y);
        v[k] = x;
        v[k + 1] = y;
        v[k + 2] = pt[2];
        v[k + 6] = pt[5] ?? u;
        v[k + 7] = pt[6] ?? t;
        v[k + 8] = this.kind;
        v[k + 9] = this.seed;
        v[k + 10] = pt[3] || 0;
        v[k + 11] = pt[4] || 0;
      }
    const row = (n + 1) * meshStride;
    for (let j = 0, k = 0; j <= m; j++)
      for (let i = 0; i <= n; i++, k += meshStride) {
        const l = i ? k - meshStride : k,
          r = i < n ? k + meshStride : k,
          d = j ? k - row : k,
          h = j < m ? k + row : k;
        const ax = v[r] - v[l],
          ay = v[r + 1] - v[l + 1],
          az = v[r + 2] - v[l + 2];
        const bx = v[h] - v[d],
          by = v[h + 1] - v[d + 1],
          bz = v[h + 2] - v[d + 2];
        const x = ay * bz - az * by,
          y = az * bx - ax * bz,
          z = ax * by - ay * bx;
        const len = 1 / (sqrt(x * x + y * y + z * z) || 1);
        v[k + 3] = x * len;
        v[k + 4] = y * len;
        v[k + 5] = z * len;
      }
    this.dirty = true;
  }
  point(u, t) {
    const k = (Math.round(u * this.n) + Math.round(t * this.m) * (this.n + 1)) * meshStride;
    return { x: this.v[k], y: this.v[k + 1], z: this.v[k + 2] };
  }
  pick(x, y, best) {
    if (!this.visible || x < this.minX || x > this.maxX || y < this.minY || y > this.maxY) return best;
    const { v, indices } = this;
    for (let k = 0; k < indices.length; k += 3) {
      const a = indices[k] * meshStride,
        b = indices[k + 1] * meshStride,
        c = indices[k + 2] * meshStride;
      const dx = v[b] - v[a],
        dy = v[b + 1] - v[a + 1],
        ex = v[c] - v[a],
        ey = v[c + 1] - v[a + 1];
      const det = dx * ey - dy * ex;
      if (abs(det) < 1e-8) continue;
      const s = ((x - v[a]) * ey - (y - v[a + 1]) * ex) / det;
      const t = ((y - v[a + 1]) * dx - (x - v[a]) * dy) / det;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const at = (d) => v[a + d] * (1 - s - t) + s * v[b + d] + t * v[c + d];
      const z = at(2);
      if (!best || z > best.z) best = { z, owner: this.owner, u: at(6), t: at(7), mesh: this };
    }
    return best;
  }
}
export function pick(model, p) {
  let best = null;
  for (const m of model.meshes) if (m.owner) best = m.pick(p.x, p.y, best);
  return best;
}

export function rotateShard(p, center, ax, az, dx, dy, dz, scale = 1) {
  const x = (p[0] - center[0]) * scale,
    y = (p[1] - center[1]) * scale,
    z = (p[2] - center[2]) * scale;
  const y2 = y * cos(ax) - z * sin(ax);
  p[0] = center[0] + dx + x * cos(az) - y2 * sin(az);
  p[1] = center[1] + dy + x * sin(az) + y2 * cos(az);
  p[2] = center[2] + dz + y * sin(ax) + z * cos(ax);
  return p;
}
