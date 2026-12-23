import { Surface, pick, rotateShard } from "./surface.js";
import { TAU, mix, smooth, clamp } from "./math.js";
import { SoftEgg } from "./body.js";
const { cos, sin, sqrt, abs, max, min, hypot, PI } = Math;
// A scalloped truncated cone, divided into curved shell sections. Its cap
// and sides share edge points. The pearls are individually scored domes.
export class Pod {
  constructor(frame, sound, fx, open) {
    Object.assign(this, { frame, sound, fx, open });
    this.meshes = [];
    this.parts = [];
    this.need = 7;
    this.done = 0;
    this.hold = 0;
    this.gel = new SoftEgg();
    this.touch = new Map();
    this.heat = 0;
    this.body = { type: "husk" };
    const make = (...arg) => {
      const m = new Surface(...arg);
      this.meshes.push(m);
      return m;
    };
    for (let i = 0; i < 7; i++) {
      const r = i === 0 ? 0 : 0.772,
        ang = ((i - 1) * TAU) / 6;
      const s = { x: r * sin(ang), z: r * cos(ang), id: i, type: "seed", press: 0, goal: 0, open: false, age: 0 };
      s.facets = Array.from({ length: 6 }, (_, j) => make(9, 12, 2, ((i * 6 + j) * 0.147) % 1, s));
      this.parts.push(s);
    }
    this.sections = Array.from({ length: 10 }, (_, i) => ({
      side: make(16, 17, 0, (i * 0.212) % 1, this.body),
      cap: make(25, 32, 1, (i * 0.212) % 1, this.body),
      i,
    }));
    this.bake();
  }
  get ready() {
    return this.done === this.need;
  }
  assist() {
    if (this.ready) {
      if (!this.gel.active) this.down("auto", { x: -1.1, y: 0.04 });
      this.move("auto", { x: 0.23, y: 0 });
      return;
    }
    const seed = this.parts.find((s) => !s.open && s.goal < 1);
    if (seed) seed.goal = 1;
  }
  hint() {
    if (this.ready) return this.gel.travel > 0.66 ? "保持捏紧，莲蓬就要裂开了" : "从边缘往里捏，捏深后停半秒";
    if (this.touch.size) return "继续压，听莲子啵的一声";
    if (this.done === 0) return "按住一颗莲子，或往下轻划";
    return "还剩 " + (7 - this.done) + " 颗莲子，选一颗接着按";
  }
  locate(p) {
    const hit = pick(this, p);
    if (this.ready) return hit || hypot(p.x, p.y) < 1.36 ? this.body : null;
    let near = 1.1,
      chosen = null;
    for (const s of this.parts) {
      if (s.open) continue;
      const q = this.aim(s);
      const d = hypot((p.x - q.x) / 0.34, (p.y - q.y) / 0.28);
      if (d < near) {
        near = d;
        chosen = s;
      }
    }
    if (hit?.owner.type === "seed" && !hit.owner.open) return hit.owner;
    return chosen;
  }
  aim(s) {
    const p = this.project(s.x, 1.51 + 0.09 - 0.19 * s.press, s.z);
    return { x: p[0], y: p[1] };
  }
  down(id, p) {
    const s = this.locate(p);
    if (!s || this.touch.size >= 2) return false;
    if (s === this.body) {
      if (!this.gel.down(id, { x: p.x / 1.28, y: p.y / 0.98 })) return false;
      this.touch.set(id, { s, p });
      this.sound.play("tap");
      return true;
    }
    if ([...this.touch.values()].some((a) => a.s === s)) return false;
    this.touch.set(id, { s, p, age: 0, before: s.goal });
    s.goal = max(s.goal, 0.19);
    this.sound.play("tap", 0.45);
    return true;
  }
  move(id, p) {
    const a = this.touch.get(id);
    if (!a) return;
    if (a.s === this.body) {
      this.gel.move(id, { x: p.x / 1.28, y: p.y / 0.98 });
      return;
    }
    const dx = p.x - a.p.x,
      dy = p.y - a.p.y;
    a.s.goal = clamp(max(a.s.goal, 0.105 + min(0.24, a.before * 0.32) + max(-dy, abs(dx) * 0.68) * 3.5), 0, 1);
  }
  up(id) {
    const a = this.touch.get(id);
    if (a?.s === this.body) this.gel.release(id);
    this.touch.delete(id);
  }
  pop(s) {
    s.open = true;
    this.done++;
    s.age = 0;
    for (const [id, t] of this.touch) if (t.s === s) this.touch.delete(id);
    const p = this.aim(s);
    this.sound.play("pearl", s.id);
    this.fx.scatter("pearl", p.x, p.y, 14);
    this.fx.scatter("water", p.x, p.y, 6);
    if (this.ready) this.sound.play("bloom");
  }
  tick(dt) {
    let dirty = false;
    for (const a of this.touch.values())
      if (a.s.type === "seed") {
        a.age += dt;
        a.s.goal = min(1, max(a.s.goal, 0.19 + 0.2 * min(0.65, a.before) + a.age * 1.82));
      }
    for (const s of this.parts) {
      if (s.open) {
        if (s.age < 0.83) {
          s.age += dt;
          dirty = true;
        }
      } else if (s.press < s.goal) {
        s.press = min(s.goal, s.press + min(dt * 4.3, (s.goal - s.press) * min(1, dt * 20) + dt * 0.33));
        if (s.press >= 0.975) this.pop(s);
        dirty = true;
      }
    }
    if (this.ready && this.frame.age < 0) {
      if (this.gel.active || this.gel.energy > 0) {
        const last = this.heat;
        this.gel.advance(dt);
        this.heat = max(this.heat, this.gel.damage * 2.25);
        if (last < 0.25 && this.heat >= 0.25) this.sound.play("crack", 0.7);
        this.hold = this.gel.travel > 0.71 && this.gel.drive > 0.71 ? this.hold + dt : 0;
        if (this.hold > 0.47 || this.gel.broken) {
          this.touch.clear();
          this.sound.play("burst");
          this.fx.scatter("green", 0, 0.12, 54);
          this.open();
        }
        dirty = true;
      }
    }
    if (dirty || (this.frame.age >= 0 && this.frame.age < 2.1)) this.bake();
  }
  project(x, h, z) {
    const y = -0.878 + 0.738 * h - 0.623 * z,
      d = 0.623 * h + 0.782 * z;
    if (!this.gel.dented && !this.gel.energy) return [x, y, d];
    const u = x / 1.28,
      v = y / 0.98,
      b = this.gel;
    return [x + 1.27 * b.sample(u, v, 0), y + 0.98 * b.sample(u, v, 1), d + b.sample(u, v, 2) * 0.46];
  }
  bake() {
    const split = this.frame.age;
    const tilt = smooth(0.05, 0.53, this.hold);
    const score = min(1, this.heat + 0.42 * tilt);
    const press = this.parts.map((s) => [s.x, s.z, s.open ? 1 : s.press * 0.2]);
    for (const piece of this.sections) {
      const { i, side, cap } = piece;
      const a = (i * TAU) / 10,
        phase = (i * 0.618 + 0.3) % 1,
        age = max(0, split - 0.12 * phase);
      const h = smooth(0, 0.73, age),
        alive = 1 - smooth(0.35, 0.97 + 0.16 * phase, age);
      side.visible = cap.visible = alive > 0.001;
      if (!side.visible) continue;
      const offset = score * 0.026;
      const px = sin(a) * (offset + h * (1.35 + phase)),
        py = -cos(a) * h * 0.42 + age * (0.82 + phase * 1.41) - 3.2 * age * age;
      const pivot = this.project(0.8 * sin(a), 0.968, 0.8 * cos(a));
      const warp = (u, v, top) => {
        const t = top ? v : 1;
        const jitter =
          0.012 * score * (sin(29 * (top ? v : 2 - v) + a) * 0.7 + sin(51 * (top ? v : 2 - v) + a) * 0.33);
        const theta = a + (TAU / 10) * (u - 0.5) + jitter;
        const rim = 1.275 + 0.048 * cos(10 * theta);
        let r,
          h,
          well = 3,
          open = 0;
        if (top) {
          r = rim * max(t, 0.0001);
          const x = r * sin(theta),
            z = r * cos(theta);
          for (let j = 0; j < 7; j++) {
            const s = press[j],
              d = (x - s[0]) ** 2 + (z - s[1]) ** 2;
            if (d < well) {
              well = d;
              open = s[2];
            }
          }
          well = sqrt(well);
          h =
            1.49 +
            0.037 * (1 - t * t) +
            0.023 * smooth(0.948, 0.994, t) -
            0.194 * (1 - smooth(0.208, 0.335, well)) +
            0.027 * Math.exp(-(((well - 0.32) / 0.041) ** 2));
          if (open === 1) h += 0.063 * (1 - smooth(0.09, 0.26, well));
        } else {
          r =
            (0.753 + 0.548 * sin(1.665 * v + 0.075)) * (1 + 0.038 * cos(10 * theta)) +
            0.018 * sin(PI * v) * cos(20 * theta);
          r = mix(r, rim, smooth(0.84, 1, v));
          h = 1.513 * v;
        }
        const p = this.project(r * sin(theta), h, r * cos(theta));
        if (score > 0 || split >= 0)
          rotateShard(
            p,
            pivot,
            age * (2.2 + 4 * phase),
            age * (phase - 0.5) * 10,
            px,
            py,
            0.27 * hypot(px, py) * cos(a),
            alive,
          );
        p[3] = top ? well : score;
        p[4] = top ? open : 0;
        return p;
      };
      side.fill((u, v) => warp(u, v, false));
      cap.fill((u, v) => warp(u, v, true));
    }
    for (const s of this.parts) {
      if (s.open && s.age > 0.78) {
        for (const m of s.facets) m.visible = false;
        continue;
      }
      const age = s.age,
        drop = 0.137 * s.press;
      const origin = this.project(s.x, 1.505 - drop, s.z);
      s.facets.forEach((m, i) => {
        const phi = ((i + 0.5) * TAU) / 6,
          rand = (s.id * 0.273 + i * 0.647) % 1;
        m.fill((u, t) => {
          const angle = ((i + u) * TAU) / 6 + (0.03 * sin(t * 24) + 0.057 * sin(t * 11)) * s.press;
          const elevation = mix(-0.21, PI / 2 - 0.0001, t);
          const r = 0.291 * cos(elevation) * (1 + 0.055 * s.press);
          const h = 1.48 + 0.258 * sin(elevation) * (1 - 0.48 * s.press) - drop;
          const p = this.project(s.x + r * sin(angle), h, s.z + r * cos(angle));
          p[3] = s.press;
          if (s.open) {
            const d = age * (1.48 + 1.16 * rand),
              scale = 0.82 * (1 - smooth(0.08, 0.46 + rand * 0.23, age));
            rotateShard(
              p,
              origin,
              age * (8 + rand * 7),
              age * (rand - 0.5) * 21,
              d * sin(phi),
              age * (1.89 + 1.3 * rand + cos(phi)) - 6.2 * age * age,
              d * cos(phi),
              scale,
            );
          }
          return p;
        });
      });
    }
  }
}
