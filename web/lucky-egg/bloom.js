import { Surface, pick, rotateShard } from "./surface.js";
import { TAU, mix, smooth, clamp } from "./math.js";
const { cos, sin, pow, max, min, exp, hypot, PI } = Math;
// Each whorl has its own radius and opening angle. The break line in material
// coordinates matches the fine crease in the shader, even on a bent petal.
export class Lotus {
  constructor(frame, sound, fx, open) {
    Object.assign(this, { frame, sound, fx, open });
    this.meshes = [];
    this.parts = [];
    this.touch = new Map();
    this.need = 5;
    this.done = 0;
    this.spread = 0;
    this.wait = 0;
    const rows = [
      // count, turn, height, radial tip, bow, half breadth, base
      [6, 0.1, 0.58, 1.025, 0.265, 0.5, 0.41],
      [7, 0.57, 1.42, 1.377, 0.39, 0.652, 0.298],
      [6, 0.04, 2.035, 0.715, 0.695, 0.736, 0.218],
      [5, 0.44, 2.391, 0.305, 0.664, 0.603, 0.12],
      [4, 0.06, 2.617, 0.05, 0.46, 0.43, 0.08],
    ];
    for (const [layer, [num, turn, h, r, b, w, start]] of rows.entries()) {
      for (let i = 0; i < num; i++) {
        const id = this.parts.length,
          seed = (0.618 * id + 0.183) % 1,
          theta = ((i + turn) * TAU) / num;
        const a = {
          layer,
          theta,
          id,
          seed,
          broken: false,
          age: 0,
          marks: [],
          pressure: 0,
          goal: 0,
          h: h * (1 + 0.055 * (seed - 0.5)),
          r,
          b,
          w,
          start,
        };
        a.sheet = new Surface(24, 32, layer ? 3 : 4, seed, layer ? a : null);
        this.meshes.push(a.sheet);
        this.parts.push(a);
      }
    }
    this.bake();
  }
  hint() {
    if (this.done === 5) return "花开了，看看里面藏着什么";
    if (this.touch.size) return "拉得再远一点，花瓣就会裂开";
    if (!this.done) return "按住一片花瓣，向外掰开";
    return "再掰开 " + (5 - this.done) + " 瓣，看看花心里的礼物";
  }
  assist() {
    if (this.done === this.need) return;
    for (const [x, y] of [
      [-0.8, -0.24],
      [0.85, -0.22],
      [0, -0.47],
      [-0.4, 0.53],
      [0.42, 0.62],
      [0, 0.32],
    ]) {
      const hit = this.locate({ x, y });
      if (hit && !hit.owner.tear) {
        hit.owner.tear = true;
        return;
      }
    }
    const a = this.parts.find((p) => p.layer && !p.broken && !p.tear);
    if (a) a.tear = true;
  }
  locate(p) {
    if (this.done === 5) return null;
    const hit = pick(this, p);
    if (!hit || hit.owner.broken) return null;
    return hit;
  }
  down(id, p) {
    if (this.touch.size >= 2) return false;
    const hit = this.locate(p);
    if (!hit) return false;
    const s = hit.owner;
    if ([...this.touch.values()].some((t) => t.s === s)) return false;
    const mark = { u: hit.u, t: hit.t, d: 0, x: 0, y: 0 };
    if (s.marks.length > 8) {
      const i = s.marks.reduce((best, m, j) => (s.marks[best].d > m.d ? j : best), 0);
      s.marks.splice(i, 1);
    }
    s.marks.push(mark);
    this.touch.set(id, { p, s, mark, reach: 0, age: 0, before: s.goal });
    this.sound.play("tap", 0.46);
    return true;
  }
  move(id, p) {
    const a = this.touch.get(id);
    if (!a) return;
    const dx = p.x - a.p.x,
      dy = p.y - a.p.y,
      drag = hypot(dx, dy);
    a.reach = max(a.reach, drag);
    if (drag >= a.reach) {
      const m = a.mark,
        k = 0.56 * min(1, 0.68 / (drag + 0.0001));
      m.x = dx * k;
      m.y = dy * k;
      a.s.goal = max(a.s.goal, min(1, 0.095 + (0.905 * drag) / 0.62 + a.before * 0.15));
      m.d = max(m.d, 0.32 + 0.68 * min(1, drag / 0.62));
      a.s.changed = true;
    }
  }
  up(id) {
    const a = this.touch.get(id);
    if (a && a.reach >= 0.53 && a.s.goal >= 0.985) a.s.tear = true;
    this.touch.delete(id);
  }
  crack(a) {
    if (this.done >= 5) return;
    a.broken = true;
    a.age = 0;
    a.sheet.visible = false;
    const p = a.sheet.point(0.5, 0.67);
    this.sound.play("petal", this.done);
    this.done++;
    this.fx.scatter("pink", p.x, p.y, 21);
    this.fx.scatter("water", p.x, p.y, 4);
    for (const [id, t] of this.touch) if (t.s === a) this.touch.delete(id);
    a.pieces = [new Surface(28, 15, 3, a.seed), ...Array.from({ length: 3 }, () => new Surface(9, 14, 3, a.seed))];
    this.meshes.push(...a.pieces);
    a.centers = [
      [0.5, 0.24],
      [0.17, 0.8],
      [0.49, 0.76],
      [0.85, 0.8],
    ].map((st) => this.point(a, ...st));
    if (this.done === 5) this.touch.clear();
  }
  tick(dt) {
    let dirty = false;
    for (const t of this.touch.values()) {
      t.age += dt;
      const q = min(1, t.age * 4);
      t.s.goal = max(t.s.goal, 0.08 + 0.13 * q);
      t.mark.d = max(t.mark.d, 0.32 + 0.38 * q);
      if (t.age < 0.34) t.s.changed = true;
      if (t.reach >= 0.53 && t.s.goal >= 0.985) t.s.tear = true;
    }
    for (const a of this.parts) {
      if (a.tear && a.pressure < 0.9 && this.done < 5) a.goal = 1;
      if (a.broken) {
        if (a.age < 1.15) {
          a.age += dt;
          a.changed = true;
          dirty = true;
        }
      } else if (a.pressure < a.goal || a.changed) {
        a.pressure = min(a.goal, a.pressure + dt * 4.3);
        a.changed = true;
        dirty = true;
        if (a.tear && a.pressure > 0.88) this.crack(a);
      }
    }
    if (this.done >= 5 && this.frame.age < 0) {
      this.wait += dt;
      if (this.wait > 0.32) {
        this.open();
        this.sound.play("bloom");
      }
    }
    const next = this.done * 0.2;
    const all =
      next - this.spread > 0.0001 ||
      (this.frame.age >= 0 && (this.frame.age < 1.25 || (this.frame.release > 0 && this.frame.release < 0.999)));
    if (all) this.spread = min(next, this.spread + dt * 1.02);
    if (all || dirty) this.bake(!all);
  }
  point(a, u, t) {
    const l = u * 2 - 1,
      s = sin(PI * t),
      bell = pow(max(0.0002, s), 0.67);
    const lean = a.seed - 0.5;
    const theta =
      a.theta +
      0.092 * (t - 0.32) +
      0.04 * lean +
      smooth(0.12, 0.94, this.frame.age) * [0, -0.21, 0.25, -0.48, 0.605][a.layer];
    let cross = l * a.w * bell * (1.09 - 0.18 * t) + 0.075 * t * lean;
    let radial = mix(a.start, a.r, t) + a.b * s - 0.245 * l * l * bell + 0.056 * bell * l;
    let height = a.h * t + 0.084 * bell * (1 - l * l) + 0.037 * l * s;
    const delay = 0.027 * a.layer + 0.042 * a.seed;
    const grow = smooth(delay, 0.83 + delay, this.frame.age);
    const openRadius = [1.06, 1.84, 2.085, 1.973, 1.868][a.layer];
    const openHeight = [0.21, 0.54, 0.905, 1.215, 1.36][a.layer] - 0.3 * cos(theta);
    const spread = mix(a.start, openRadius, t + 0.16 * s) - 0.11 * bell * l * l;
    const lift = openHeight * pow(t, 1.94) - 0.107 * bell * (1 - l * l);
    cross *= 1 + grow * (a.layer === 4 ? 0.56 : 0.23);
    const bend = a.pressure * 0.67 + (a.broken ? 0.22 * smooth(0, 0.36, a.age) : 0);
    const amount = (0.19 * this.spread * min(1, a.layer) + bend) * (0.48 + 0.52 * t);
    const angle = amount;
    const r = mix(radial * cos(angle) + height * sin(angle), spread, grow);
    let h = mix(height * cos(angle) - radial * sin(angle), lift, grow);
    const depth = r * cos(theta) - cross * sin(theta);
    let x = r * sin(theta) + cross * cos(theta),
      y = -1.185 + 0.942 * h - 0.337 * depth,
      z = 0.337 * h + 0.942 * depth;
    let force = 0,
      pressX = 0,
      pressY = 0;
    for (const m of a.marks) {
      const q = exp(-((u - m.u) ** 2 * 11 + (t - m.t) ** 2 * 18)) * m.d;
      if (q > force) {
        force = q;
        pressX = m.x;
        pressY = m.y;
      }
    }
    x += force * (pressX - 0.118 * sin(theta));
    y += force * (pressY - 0.112);
    z -= 0.218 * force;
    const fade = smooth(0.01 + delay, 0.73 + delay, this.frame.release);
    const p = [x, y, z, (a.layer - 1) * 0.19, a.pressure, u, t];
    if (fade > 0)
      rotateShard(
        p,
        [sin(theta) * 1.27, -1.12 - 0.34 * cos(theta), cos(theta)],
        fade * 0.48,
        fade * 0.23 * lean,
        -1.23 * fade,
        0.45 * fade,
        0,
        1 - fade,
      );
    return p;
  }
  bake(changedOnly = false) {
    for (const a of this.parts) {
      if (changedOnly && !a.changed) continue;
      a.changed = false;
      if (!a.broken) {
        if (this.frame.release > 0.94) a.sheet.visible = false;
        else a.sheet.fill((u, t) => this.point(a, u, t));
        continue;
      }
      for (const [j, m] of a.pieces.entries()) {
        const age = a.age,
          seed = (a.seed + j * 0.347) % 1;
        const fade = 1 - smooth(0.13, 0.6 + 0.33 * seed, age);
        if ((!j && age > 0.93) || (j && fade < 0.001)) {
          m.visible = false;
          continue;
        }
        m.fill((l, v) => {
          const fracture = 0.033 * sin(17 * v) * sin(v * PI) + 0.024 * sin(35 * v) * sin(v * PI);
          const u = j ? clamp((l + j - 1) / 3 + fracture, 0, 1) : l;
          const cut = 0.52 + 0.21 * sin(6 * u + a.seed * 6) + 0.022 * sin(43 * u) + 0.007 * sin(117 * u);
          const t = j ? mix(cut, 1, v) : cut * v;
          const pt = this.point(a, u, t);
          const lateral = (j - 2) * 0.83 + 0.88 * sin(a.theta);
          if (j)
            return rotateShard(
              pt,
              a.centers[j],
              age * (3 + seed * 6),
              age * (seed - 0.5) * 13,
              age * lateral * 1.28,
              age * (2.56 + seed * 1.12 - 5.33 * age),
              age * (1.13 + seed),
              fade,
            );
          return rotateShard(
            pt,
            a.centers[0],
            age * 1.6,
            age * 2 * (a.seed - 0.5),
            0.47 * age * sin(a.theta),
            age * (0.1 - 1.78 * age),
            age * 0.35,
            1 - smooth(0.3, 0.89, age),
          );
        });
      }
    }
  }
}
