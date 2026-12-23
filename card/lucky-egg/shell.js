import { randomStream } from "./math.js";

// Build a closed shell from spherical Voronoi cells. Each cell is clipped
// in its tangent plane, where its great-circle boundaries are straight.
export function eggMesh(patches) {
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const mul = (a, s) => a.map((x) => x * s);
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (v) => mul(v, 1 / Math.hypot(...v));
  const rng = randomStream(2532);
  const count = 112;
  const sites = Array.from({ length: count }, (_, i) => {
    const y = ((i + 0.5) * 2) / count - 1;
    const r = Math.sqrt(1 - y * y);
    return unit([r * Math.sin(2.4 * i), y, r * Math.cos(2.4 * i)].map((x) => x + (rng() - 0.5) * 0.245));
  });
  const data = [];
  function cell(center) {
    const u = unit(cross(center, [0, 1, 0])),
      v = cross(center, u);
    let corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([x, y]) => add(center, add(mul(u, x), mul(v, y))));
    for (const other of sites) {
      if (dot(center, other) < 0.52 || other === center) continue;
      const plane = sub(center, other),
        next = [];
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i],
          b = corners[(i + 1) % corners.length];
        const da = dot(plane, a),
          db = dot(plane, b);
        if (da >= 0) next.push(a);
        if (da >= 0 !== db >= 0) next.push(add(a, mul(sub(b, a), da / (da - db))));
      }
      corners = next;
    }
    return corners.map(unit);
  }

  // Both pieces on each side of a crack share the same irregular edge.
  function chipped(a, b) {
    const mid = unit(add(a, b)),
      l = Math.hypot(...sub(a, b));
    const hash = Math.sin(dot(mid, [105.3, 291, 81.9])) * Math.cos(dot(mid, [124, 65.1, 208]));
    const axis = unit(cross(a, b));
    const sign = dot(axis, [1, 0.3, 0.5]) < 0 ? -1 : 1;
    return unit(add(mid, mul(axis, 0.116 * l * hash * sign)));
  }
  for (const center of sites) {
    const corners = cell(center),
      seed = rng();
    const rim = [];
    const emit = (p, depth, side, edge) => data.push(...p, ...center, seed, depth, side, edge);
    function segment(a, b) {
      if (patches) {
        rim.push(a);
        return;
      }
      const innerA = unit(add(a, center)),
        innerB = unit(add(b, center));
      emit(center, 0, 0, 1);
      emit(innerA, 0, 0, 0.5);
      emit(innerB, 0, 0, 0.5);
      emit(innerA, 0, 0, 0.5);
      emit(a, 0, 0, 0);
      emit(b, 0, 0, 0);
      emit(innerA, 0, 0, 0.5);
      emit(b, 0, 0, 0);
      emit(innerB, 0, 0, 0.5);
      emit(a, 0, 1, 0);
      emit(a, 1, 1, 0);
      emit(b, 0, 1, 0);
      emit(b, 0, 1, 0);
      emit(a, 1, 1, 0);
      emit(b, 1, 1, 0);
    }
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i],
        b = corners[(i + 1) % corners.length];
      if (dot(a, b) > 0.9999999) continue;
      const m = chipped(a, b);
      const r = chipped(a, m),
        s = chipped(m, b);
      segment(a, r);
      segment(r, m);
      segment(m, s);
      segment(s, b);
    }
    if (patches && rim.some((p) => p[2] >= 0)) {
      const points = rim.map(([x, y, z]) => {
        const scale = z < 0 ? 1 / Math.hypot(x, y) : 1;
        return [x * scale * (1 - 0.155 * y * scale), 1.29 * y * scale];
      });
      patches.push({ points, cx: center[0] * (1 - 0.155 * center[1]), cy: center[1] * 1.29, seed });
    }
  }
  return new Float32Array(data);
}
