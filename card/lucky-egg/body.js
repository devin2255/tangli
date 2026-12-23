import { clamp, smooth } from "./math.js";

// Units are egg radii in the plane of the leaf. The grid stores the lateral
// displacement of each column, the change in its front depth and its wax cracks.
export const cols = 33,
  rows = 41,
  step = 0.07;
const stride = cols * 4,
  count = rows * cols;
// A stroke is the inward half of a squeeze. Another stroke needs the
// fingers to ease off, even though the wax stays crushed.
const maxStroke = 0.27;
const finalHold = 0.55;
const strokeLoad = (grip) => maxStroke * smooth(0.35, 0.94, grip);
const X = (i) => (i - (cols - 1) / 2) * step;
const Y = (j) => (j - (rows - 1) / 2) * step;
const thickness = new Float32Array(count);
let volume = 0;
for (let j = 0; j < rows; j++)
  for (let i = 0; i < cols; i++) {
    const y = Y(j) / 1.29;
    const z = Math.sqrt(Math.max(0, (1 - 0.155 * y) ** 2 * (1 - y * y) - X(i) ** 2));
    thickness[j * cols + i] = z;
    volume += 2 * thickness[j * cols + i];
  }

export class SoftEgg {
  constructor() {
    this.grid = new Float32Array(count * 4);
    // Plastic displacement in the shell's original material coordinates.
    // Springs only account for the remaining (recoverable) movement.
    this.rest = new Float32Array(count * 4);
    this.speed = new Float32Array(count * 4);
    this.goal = new Float32Array(count * 4);
    this.fingers = new Map();
    this.reset();
  }
  reset() {
    this.fingers.clear();
    this.grid.fill(0);
    this.rest.fill(0);
    this.dented = false;
    this.speed.fill(0);
    this.goal.fill(0);
    this.inflation = 1;
    this.energy = this.depth = this.travel = this.damage = this.drive = this.age = 0;
    this.axis = { x: 0, y: 1 };
    this.anchors = [];
    this.starts = [];
    this.pullX = this.pullY = 0;
    this.assisted = this.broken = false;
    this.stroke = this.hold = 0;
    this.pulse = 0;
    this.revision = (this.revision || 0) + 1;
  }
  get active() {
    return this.fingers.size > 0;
  }
  // A fingertip on a dent touches wax that used to be closer to the rim.
  // Invert the current projected deformation, keeping the point on the egg.
  materialPoint(p) {
    if (!this.dented) return p;
    let { x, y } = p;
    for (let n = 0; n < 6; n++) {
      const dx = this.sample(x, y, 0);
      const dy = this.sample(x, y, 1);
      x += 0.8 * (p.x - x - dx);
      y += 0.8 * (p.y - y - dy);
      const scale = Math.max(1, Math.hypot(x / (1 - (0.155 * y) / 1.29), y / 1.29));
      x /= scale;
      y /= scale;
    }
    return { x, y };
  }
  // New input always starts from the current finger positions. An interrupted
  // pinch cannot turn into a one-finger squeeze with a stale starting point.
  down(id, p, assist = false) {
    if (this.broken || this.fingers.size >= 2 || (this.active && (this.assisted || assist))) return false;
    this.fingers.set(id, p);
    this.assisted = assist;
    this.stroke = this.hold = 0;
    this.age = this.drive = this.travel = this.pullX = this.pullY = 0;
    this.starts = assist
      ? [
          { x: -0.87, y: 0.03 },
          { x: 0.87, y: 0.03 },
        ]
      : [...this.fingers.values()];
    this.anchors = this.starts.map((p) => this.materialPoint(p));
    const [a, b] = this.anchors;
    const x = b ? b.x - a.x : a.x,
      y = b ? b.y - a.y : a.y;
    const len = Math.hypot(x, y);
    this.axis = len < 0.37 ? { x: 0, y: 1 } : { x: x / len, y: y / len };
    // A dented rim is closer to the centre. Scale a new stroke to the
    // remaining travel instead of asking the finger to cross the far side.
    if (b) {
      this.gap = Math.hypot(this.starts[1].x - this.starts[0].x, this.starts[1].y - this.starts[0].y);
      this.range = clamp(this.gap * 0.63, 0.5, 1.28);
    } else {
      this.range = (1.04 + 0.14 * Math.abs(this.axis.y)) * clamp(1 + Math.hypot(p.x, p.y) - len, 0.6, 1);
    }
    this.energy = 1;
    // Even a very short tap delivers a local impulse. Repeated taps replace
    // this pulse, never add to the compression required to open the egg.
    this.pulse = assist ? 0 : 0.065;
    return true;
  }
  move(id, p) {
    if (!this.fingers.has(id) || this.assisted || this.broken) return;
    this.fingers.set(id, p);
    const [a, b] = this.starts;
    const [u, v] = this.fingers.values();
    let dx = u.x - a.x,
      dy = u.y - a.y;
    if (b) {
      const gap = Math.hypot(v.x - u.x, v.y - u.y);
      this.drive = (this.gap - gap) / this.range;
      dx = (dx + v.x - b.x) * 0.5;
      dy = (dy + v.y - b.y) * 0.5;
    } else {
      // The egg rests on its base. A central downstroke presses against the
      // pad. At the rim only displacement toward the core counts as pinching.
      this.drive = -(dx * this.axis.x + dy * this.axis.y) / this.range;
    }
    this.drive = clamp(this.drive, 0, 1.16);
    this.pullX = clamp(dx, -0.92, 0.92);
    this.pullY = clamp(dy, -0.92, 0.92);
  }
  release(id) {
    if (!this.fingers.delete(id)) return;
    if (this.fingers.size) {
      const [remaining, p] = this.fingers.entries().next().value;
      this.fingers.clear();
      this.down(remaining, p);
    } else this.cancel();
  }
  cancel() {
    this.fingers.clear();
    this.drive = this.travel = this.age = this.pullX = this.pullY = 0;
    this.stroke = this.hold = 0;
    this.assisted = false;
  }
  fracture(dt) {
    if (!this.active) return 0;
    const before = this.damage;
    if (this.assisted) {
      // Only the dedicated button / keyboard shortcut opens on a single hold.
      this.damage = Math.max(before, smooth(0.3, 0.97, this.travel));
      this.broken = this.travel >= 0.97;
    } else {
      const grip = Math.min(this.travel, this.drive);
      // Measure unloading from the gesture, independently of the silhouette.
      // A partial release restores part of a stroke. Ignore small tremors.
      this.stroke = Math.min(this.stroke, strokeLoad(this.travel + 0.14));
      // Shallow kneading is unlimited. Rate-limit how fast a crack spreads,
      // even when a pointer crosses the entire egg between animation frames.
      const gain = clamp(strokeLoad(grip) - this.stroke, 0, dt * 0.72);
      this.stroke += gain;
      this.damage = Math.min(1, before + gain);
      // Keep the fully cracked shell playable. Releasing the last deep grip
      // stops the split immediately and preserves all existing cracks.
      this.hold = before === 1 && grip >= 0.8 ? this.hold + dt : 0;
      this.broken = this.hold >= finalHold;
    }
    return this.damage - before;
  }
  advance(dt) {
    if (this.broken || (!this.active && this.energy === 0)) return;
    this.age += dt;
    if (this.assisted) this.drive = 1.14 * smooth(0.1, 2.3, this.age);
    this.travel += (this.drive - this.travel) * (1 - Math.exp(-dt * 14));
    const contact = this.active || this.pulse > 0;
    this.pulse -= dt;
    this.depth = contact ? Math.min(1, 0.64 + this.age * 1.7) : 0;
    if (contact) {
      // Contact springs let adjacent parts lag behind the fingertip.
      const gain = this.fracture(Math.min(dt, 0.08));
      this.targets(gain);
      const delta = Math.min(0.14, dt);
      const n = Math.max(1, Math.ceil(delta * 120));
      for (let i = 0; i < n; i++) this.integrate(delta / n);
    } else this.settle(dt);
    this.conserveVolume();
    this.revision++;
  }
  targets(gain) {
    const axis = this.axis,
      press = this.depth,
      grip = Math.min(1, this.travel);
    const reduce = (0.09 * press + 0.074 * grip) * (1 - 0.52 * Math.abs(axis.y));
    const across = 0.055 * press + 0.062 * grip;
    const xx = across - (across + reduce) * axis.x * axis.x;
    const xy = -(across + reduce) * axis.x * axis.y;
    const yy = across - (across + reduce) * axis.y * axis.y;
    const drop = 1.29 * Math.min(0.035, Math.hypot(1 + yy, xy / 1.29) - 1);
    const reach = 0.45 + 1.45 * this.damage + 0.4 * grip;
    const spread = 0.66 * smooth(0, finalHold, this.hold);
    // A light poke makes a shallow impression. With a deep grip nearly
    // all the local compression stays, even before the first visible crack.
    const keep = (0.55 * press + 0.37 * smooth(0, 0.8, grip)) * (this.assisted ? grip : 1);
    const squeeze = 0.245 * press + (0.31 + 0.06 * this.damage) * grip;
    const rest = this.rest;
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0; i < cols; i++, k += 4) {
        const x = X(i),
          y = Y(j);
        let sx = 0,
          sy = 0,
          dent = 0,
          pressure = 0;
        for (const a of this.anchors) {
          const rx = x - a.x,
            ry = y - a.y,
            d2 = rx * rx + ry * ry;
          // A wider contact patch along the axis of compression prevents
          // the rim from folding through the wax directly behind it.
          const radial = rx * a.x + ry * a.y;
          const weight = Math.exp(-3.55 * d2 + Math.min(2.4 * d2, 1.42 * radial * radial));
          sx = Math.max(sx, weight * Math.min(1, 1.5 * Math.abs(a.x)));
          sy = Math.max(sy, weight * Math.min(1, 1.24 * Math.abs(a.y)));
          dent = Math.max(dent, Math.exp(-4.75 * d2));
          if (gain) pressure = Math.max(pressure, 1 - smooth(0.06, reach, d2));
        }
        // Compress toward the core without pushing opposing faces through
        // each other. Store the deepest imprint at each point independently.
        const dx = -x * sx * squeeze;
        const dy = -y * sy * squeeze;
        const dz = -(0.56 * press + 0.11 * grip) * dent;
        if (Math.abs(dx * keep) > Math.abs(rest[k])) rest[k] = dx * keep;
        if (Math.abs(dy * keep) > Math.abs(rest[k + 1])) rest[k + 1] = dy * keep;
        rest[k + 2] = Math.min(rest[k + 2], dz * keep);
        const u = x + (Math.abs(dx) > Math.abs(rest[k]) ? dx : rest[k]);
        const v = y + (Math.abs(dy) > Math.abs(rest[k + 1]) ? dy : rest[k + 1]);
        this.goal[k] = u - x + xx * u + xy * v + 0.065 * dent * this.pullX;
        this.goal[k + 1] = v - y + xy * u + yy * v + drop + 0.065 * dent * this.pullY;
        this.goal[k + 2] = Math.min(dz, rest[k + 2]);
        // Only the new work goes into this contact patch. Moving a finger
        // must not stamp all the previous cracks on an untouched part.
        this.grid[k + 3] = Math.max(spread, Math.min(1, this.grid[k + 3] + gain * pressure * 1.32));
      }
    if (keep > 0) this.dented = true;
  }
  integrate(dt) {
    const g = this.grid,
      v = this.speed;
    for (let i = 0; i < count; i++) {
      const k = 4 * i;
      const inner = i >= cols && i < count - cols && i % cols > 0 && i % cols < cols - 1;
      for (let a = k; a < k + 3; a++) {
        const laplace = inner ? g[a - 4] + g[a + 4] + g[a - stride] + g[a + stride] - 4 * g[a] : 0;
        v[a] += dt * ((this.goal[a] - g[a]) * 630 + laplace * 475 - 35 * v[a]);
      }
    }
    for (let k = 0; k < g.length; k += 4) {
      g[k] += v[k] * dt;
      g[k + 1] += v[k + 1] * dt;
      g[k + 2] += v[k + 2] * dt;
    }
  }
  settle(dt) {
    // The core slowly refills the dent up to the wax, without overshoot.
    // Once still, keep the deformed geometry and stop updating the grid.
    const g = this.grid,
      rest = this.rest,
      decay = Math.exp(-7 * dt);
    let energy = 0;
    this.speed.fill(0);
    for (let k = 0; k < g.length; k += 4)
      for (let a = k; a < k + 3; a++) {
        const residual = (g[a] - rest[a]) * decay;
        g[a] = rest[a] + (Math.abs(residual) > 0.0005 ? residual : 0);
        energy = Math.max(energy, Math.abs(g[a] - rest[a]));
      }
    this.energy = energy;
  }
  conserveVolume() {
    // Integrate the change of projected area (Jacobian) times thickness.
    // Re-distribute what the finger displaced across the rest of the shell.
    const g = this.grid,
      h = 0.5 / step;
    let area = 0,
      dent = 0;
    for (let i = 0; i < count; i++) {
      if (!thickness[i]) continue;
      const k = i * 4;
      const xx = 1 + h * (g[k + 4] - g[k - 4]),
        xy = h * (g[k + stride] - g[k - stride]);
      const yx = h * (g[k + 5] - g[k - 3]),
        yy = 1 + h * (g[k + stride + 1] - g[k - stride + 1]);
      const weight = Math.max(0, xx * yy - xy * yx) * thickness[i];
      area += 2 * weight;
      dent += weight * g[k + 2];
    }
    this.inflation = clamp((volume - dent) / area, 0.78, 1.85);
  }
  sample(x, y, channel) {
    const u = clamp(x / step + (cols - 1) / 2, 0, cols - 1.001),
      v = clamp(y / step + (rows - 1) / 2, 0, rows - 1.001);
    const i = Math.floor(u),
      j = Math.floor(v),
      k = (i + j * cols) * 4 + channel;
    const g = this.grid,
      a = u - i,
      b = v - j;
    return (1 - b) * ((1 - a) * g[k] + a * g[k + 4]) + b * ((1 - a) * g[k + stride] + a * g[k + stride + 4]);
  }
}
