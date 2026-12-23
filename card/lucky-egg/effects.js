import { TAU, clamp, randomStream, smooth } from "./math.js";
import { drawInPond } from "./fish.js";

export function highlights(canvas) {
  const g = canvas.getContext("2d");
  const rng = randomStream(1851);
  const motes = Array.from({ length: 74 }, () => ({
    x: rng(),
    y: rng(),
    speed: 0.35 + rng(),
    size: 0.32 + rng(),
    phase: rng() * TAU,
  }));
  let debris = [];
  const chips = {
    green: ["#95c058", "#b0d46f", "#fff096"],
    pearl: ["#fff1b7", "#fbd285", "#fffbdf"],
    pink: ["#ff998e", "#ffd7c1", "#fff09a"],
  };
  function scatter(kind, x, y, count) {
    const isWater = kind === "water";
    const colors = chips[kind];
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU,
        speed = (kind === "green" ? 3.3 : isWater || colors ? 1.7 : 2.5) * (0.35 + rng());
      const offset = colors ? 0 : isWater ? 0.12 : 0.7;
      debris.push({
        color: colors?.[i % 3],
        x: x + Math.sin(a) * offset,
        y: y + Math.cos(a) * offset,
        vx: Math.sin(a) * speed,
        vy: 1.6 + Math.cos(a) * speed,
        r: 0.012 + rng() * (isWater ? 0.044 : 0.056),
        life: 0.47 + rng() * 0.59,
        t: 0,
        spin: 1 + rng() * 14,
        kind,
        tone: rng(),
      });
    }
  }
  function flare(x, y, r, opacity) {
    if (opacity <= 0.002) return;
    g.save();
    g.globalCompositeOperation = "lighter";
    g.translate(x, y);
    g.globalAlpha = clamp(opacity, 0, 1);
    let glow = g.createRadialGradient(0, 0, 0, 0, 0, r);
    glow.addColorStop(0, "#ffedb9");
    glow.addColorStop(0.2, "#ffce7555");
    glow.addColorStop(1, "#ffb04c00");
    g.fillStyle = glow;
    g.fillRect(-r, -r, 2 * r, 2 * r);
    g.fillStyle = "#fff9db";
    g.beginPath();
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      g.moveTo(-0.12 * r, 0.0);
      g.quadraticCurveTo(-0.03 * r, -0.04 * r, 0, -r);
      g.quadraticCurveTo(0.03 * r, -0.04 * r, 0.12 * r, 0);
      g.closePath();
    }
    g.fill();
    g.restore();
  }
  function bubble(x, y, r, alpha) {
    g.globalAlpha = alpha;
    g.fillStyle = "#a2fdeb35";
    g.strokeStyle = "#dbffff89";
    g.lineWidth = r * 0.09;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
    g.stroke();
    g.fillStyle = "#fafffce0";
    g.beginPath();
    g.arc(x - 0.36 * r, y - 0.48 * r, r * 0.25, 0, TAU);
    g.fill();
    g.fillStyle = "#e6ffffac";
    g.beginPath();
    g.ellipse(x + 0.34 * r, y + 0.54 * r, r * 0.3, r * 0.12, -0.6, 0, TAU);
    g.fill();
  }
  function draw(f, dt, fish, ambient) {
    const t = f.clock;
    const unit = f.r * f.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.save();
    g.setTransform(unit, 0, 0, unit, f.x * f.dpr, f.y * f.dpr);

    if (f.release >= 1) {
      const u = f.freeAge;
      for (const [i, s] of ambient.entries()) {
        drawInPond(g, s, i === 0 ? 1.48 : 1.63, smooth(0.12, 2.0, u) * (i === 0 ? 0.49 : 0.58), unit);
      }
      drawInPond(g, fish, f.width, 0.96, unit);
      if (u < 2.9) {
        for (let i = 0; i < 2; i++) {
          const p = ((u + i * 0.56) % 1.12) / 1.12;
          g.beginPath();
          g.ellipse(fish.x, -fish.y, 0.55 + p, 0.4 + p * 0.6, 0, 0, TAU);
          g.lineWidth = 0.012;
          g.strokeStyle = "rgba(255,243,180," + (1 - p) * 0.56 * (1 - u / 2.9) + ")";
          g.stroke();
        }
      }
    } else if (f.release > 0) {
      const s = smooth(0.08, 0.475, f.release);
      if (s > 0) drawInPond(g, fish, f.width, s, unit);
    }
    if (f.age >= 0 && f.release < 0.85) {
      const amount = smooth(0.06, 0.78, f.age) * (1 - smooth(0.23, 0.85, f.release));
      for (let i = 0; i < 13; i++) {
        const a = i * 3.878;
        const x = f.bx + Math.sin(a) * (1.08 + 0.055 * Math.sin(t * 3 + i));
        const y = -f.by + Math.cos(a) * 0.537 + 0.028 * Math.sin(t * 2 + i * 0.7);
        bubble(x, y, 0.016 + 0.017 * (i % 3), amount * 0.7);
      }
      g.globalAlpha = 1;
      flare(f.bx - 1.09, -f.by - 0.36, 0.15, amount * (0.55 + Math.sin(t * 3) * 0.31));
    }
    debris = debris.filter((p) => {
      p.t += dt;
      if (p.t >= p.life) return false;
      const alpha = 1 - smooth(0.53, 1, p.t / p.life);
      const x = p.x + p.t * p.vx,
        y = -(p.y + p.vy * p.t - 4.42 * p.t * p.t);
      if (p.kind === "water") bubble(x, y, p.r, alpha);
      else {
        g.save();
        g.globalAlpha = alpha;
        g.translate(x, y);
        g.rotate(p.spin * p.t);
        const r = p.r;
        g.fillStyle = p.color || (p.tone < 0.45 ? "#fff3c5" : "#e8af51");
        g.beginPath();
        g.moveTo(-r, 0);
        g.lineTo(0, -r * 0.82);
        g.lineTo(r * 0.6, r * 0.07);
        g.lineTo(r * 0.42, r * 0.61);
        g.fill();
        g.restore();
      }
      return true;
    });
    g.globalAlpha = 1;

    // Small flashes travel across the gold leaf as the egg rocks in the sun.
    if (f.age < 0) {
      for (const [x, y, o] of [
        [-0.66, -0.43, 0],
        [0.51, 0.36, 1.14],
        [-0.45, 0.78, 3.03],
        [0.73, -0.23, 4.14],
      ]) {
        const a = Math.pow(Math.max(0, Math.sin(t * 1.6 + o)), 13);
        flare(x + f.tilt[0] * 0.7, y + f.tilt[1] * 0.75, 0.08 + 0.091 * a, a * 0.93);
      }
      if (f.damage > 0) {
        for (let i = 0; i < f.marks.length; i += 3) {
          const opening = smooth(0.1, 0.8, f.marks[i + 2]);
          if (!opening) continue;
          const a = Math.max(0, Math.sin(t * 5 + i)) ** 6;
          flare(f.marks[i] + 0.063, -f.marks[i + 1] - 0.075, 0.18, opening * a);
        }
      }
    }
    g.globalCompositeOperation = "lighter";
    for (const m of motes) {
      const x = ((m.x - 0.5) * f.w) / f.r + 0.105 * Math.sin(t * m.speed + m.phase);
      const y = (m.y * f.h - f.y) / f.r + 0.15 * Math.cos(m.phase + t * m.speed * 0.63);
      if (f.age < 0 && x * x + y * y * 0.65 < 1.12) continue;
      const a = (0.5 + 0.5 * Math.sin(t * m.speed * 1.7 + m.phase)) ** 3;
      const r = 0.015 * m.size;
      g.globalAlpha = a * 0.56;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fillStyle = "#ffcf81";
      g.fill();
      if (m.size > 1.12) flare(x, y, 0.09 * m.size, a * 0.47);
    }
    g.restore();
  }
  return {
    draw,
    scatter,
    clear() {
      debris = [];
    },
  };
}
