(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PondFishMotion = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const TAU = 2 * Math.PI;
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
  const approach = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const profiles = {
    koi:       { cycle: 1.70, beat: 1.72, wave: 0.92, delay: 0.42, yaw: 1.58, fan: 0.04 },
    ranchu:    { cycle: 1.12, beat: 2.10, wave: 0.73, delay: 0.32, yaw: 1.98, fan: 0.10 },
    goldfish:  { cycle: 1.35, beat: 1.81, wave: 0.77, delay: 0.36, yaw: 1.85, fan: 0.13 },
    grasscarp: { cycle: 1.88, beat: 1.63, wave: 0.96, delay: 0.45, yaw: 1.52, fan: 0.03 },
    crucian:   { cycle: 1.41, beat: 1.88, wave: 0.83, delay: 0.35, yaw: 1.83, fan: 0.05 },
    guppy:     { cycle: 0.95, beat: 2.35, wave: 0.85, delay: 0.29, yaw: 2.18, fan: 0.16 },
    betta:     { cycle: 1.62, beat: 1.53, wave: 0.75, delay: 0.44, yaw: 1.78, fan: 0.18 },
  };
  const profile = (id) => profiles[id] || profiles.koi;
  const historyRate = 60, historySize = 32;
  function create(baseSpeed, phase, random = Math.random) {
    const factor = 0.72 + random() * 0.42;
    phase = Number.isFinite(phase) ? phase : 0;
    return { cruiseFactor: factor, targetFactor: factor, changeIn: 8 + random() * 52,
      speed: Math.max(0, baseSpeed) * factor, ratio: factor, phase, finPhase: phase * 0.73,
      cyclePhase: (phase / TAU) % 1, effort: 0.65, burstTime: 0, turnRate: 0,
      history: new Float64Array(historySize), cursor: 0, remainder: 0, heading: NaN };
  }

  function advance(m, baseSpeed, weather, boost, dt, species, random = Math.random, brake = 0, performanceEffort = 0) {
    if (!(dt > 0)) return m;
    const p = profile(species), base = Math.max(1, baseSpeed);
    m.changeIn -= dt;
    while (m.changeIn <= 0) {
      m.targetFactor = 0.55 + random() * 0.70;
      m.changeIn += 50 + random() * 20;
    }
    m.cruiseFactor = approach(m.cruiseFactor, m.targetFactor, 0.18, dt);
    m.cyclePhase = (m.cyclePhase + dt * (0.78 + 0.22 * m.cruiseFactor) / p.cycle) % 1;
    const stroke = smooth(m.cyclePhase / 0.12) * (1 - smooth((m.cyclePhase - 0.39) / 0.24));
    m.burstTime = boost ? m.burstTime + dt : 0;
    const burst = smooth(m.burstTime / 0.14);
    const effort = Math.max(stroke * (1 - brake * 0.92), burst, performanceEffort);
    m.effort = approach(m.effort, effort, effort > m.effort ? 10 : 6.1, dt);
    m.phase = (m.phase + dt * TAU * p.beat * (0.29 + 0.71 * m.effort + 0.53 * burst)) % TAU;
    m.finPhase = (m.finPhase + dt * TAU * (p.beat * 0.5 + brake * 0.76 + Math.abs(m.turnRate) * 0.36)) % TAU;
    const thrust = 0.60 + 0.40 * Math.sin(m.phase - 0.75) ** 2;
    const power = (0.235 + 1.57 * m.effort * thrust + 0.92 * burst) * (1 - 0.58 * brake) + 0.14 * brake;
    const drag = 0.93 + 1.05 * brake;
    m.speed = approach(m.speed, base * clamp(weather, 0, 2) * m.cruiseFactor * power / drag, drag, dt);
    m.ratio = clamp(m.speed / base, 0.1, 2.2);
    return m;
  }

  function turn(m, difference, dt, species, boost = false, show = 0) {
    // At full formation strength use the slot follower's original turn
    // response so long-bodied fish can keep up with concave outlines.
    const yaw = profile(species).yaw;
    const limit = boost ? yaw + 3 : yaw + (2.2 - yaw) * show;
    const desired = clamp(difference * (boost ? 4.7 : 2.7 - 0.6 * show), -limit, limit);
    m.turnRate = approach(m.turnRate, desired, boost ? 9.2 : 4.5 - 0.7 * show, dt);
    return m.turnRate * dt;
  }

  // Store unwrapped headings at fixed time intervals even on 20/30 Hz displays.
  function recordHeading(m, angle, dt) {
    if (!Number.isFinite(m.heading)) { m.history.fill(angle); m.heading = angle; }
    const delta = Math.atan2(Math.sin(angle - m.heading), Math.cos(angle - m.heading));
    const ticks = dt * historyRate;
    const elapsed = m.remainder + ticks, count = Math.floor(elapsed);
    for (let i = 1; i <= count; i++) {
      m.cursor = (m.cursor + 1) % historySize;
      m.history[m.cursor] = m.heading + delta * (i - m.remainder) / ticks;
    }
    m.remainder = elapsed - count;
    m.heading += delta;
  }

  function delayedTurn(m, seconds) {
    if (!Number.isFinite(m.heading)) return 0;
    const samples = seconds * historyRate - m.remainder;
    if (samples < 0) return (m.history[m.cursor] - m.heading) * seconds * historyRate / m.remainder;
    const whole = Math.floor(samples), fraction = samples - whole;
    const i = (m.cursor - whole + historySize) % historySize;
    return clamp(m.history[i] * (1 - fraction) + m.history[(i + historySize - 1) % historySize] * fraction - m.heading, -1.12, 1.12);
  }

  function spread(m, x, species) {
    const tail = smooth((25 - x) / 103);
    return 1 - profile(species).fan * tail * (0.2 + 0.8 * m.effort) * (0.5 + 0.5 * Math.sin(m.phase - 2.5 * tail));
  }

  // Integrate a constant-length spine from the nose; its tangent carries the
  // turn history. Both renderers consume the same joints, ordered tail to nose.
  function spine(m, species, bounds, strips, joints) {
    const p = profile(species), ds = (bounds.x1 - bounds.x0) / strips;
    let x = bounds.x1, y = 0, previous = 0;
    for (let i = strips; i >= 0; i--) {
      const u = (strips - i + 0.5) / strips;
      const flex = smooth((u - 0.10) / 0.90);
      const wave = p.wave * flex ** 1.47 * (0.10 + 0.90 * m.effort) * Math.sin(m.phase - flex * (p.delay + 0.40) * 5);
      const angle = delayedTurn(m, p.delay * flex) + wave;
      const j = i * 4;
      joints[j] = x; joints[j + 1] = y; joints[j + 2] = (angle + previous) * 0.5;
      joints[j + 3] = spread(m, bounds.x0 + ds * i, species);
      x -= ds * Math.cos(angle); y -= ds * Math.sin(angle); previous = angle;
    }
    return joints;
  }

  const maxStrips = 22, joints = new Float64Array((maxStrips + 1) * 4);
  function bend(m, x, species) {
    spine(m, species, { x0: -78, x1: 48 }, maxStrips, joints);
    return joints[4 * clamp(Math.round((x + 78) * maxStrips / 126), 0, maxStrips) + 1];
  }

  function draw(ctx, image, m, species, bounds, stripCount = maxStrips) {
    const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
    const strips = clamp(Math.round(stripCount), 6, maxStrips);
    const width = bounds.x1 - bounds.x0, ds = width / strips, height = width * ih / iw;
    spine(m, species, bounds, strips, joints);
    for (let i = 0; i < strips; i++) {
      const j = i * 4, a = Math.max(0, ds * i - 0.18), b = Math.min(width, ds * (i + 1) + 0.18);
      ctx.save();
      ctx.translate((joints[j] + joints[j + 4]) * 0.5, (joints[j + 1] + joints[j + 5]) * 0.5);
      ctx.rotate(Math.atan2(joints[j + 5] - joints[j + 1], joints[j + 4] - joints[j]));
      ctx.scale(1, (joints[j + 3] + joints[j + 7]) * 0.5);
      ctx.drawImage(image, a * iw / width, 0, (b - a) * iw / width, ih, a - ds * (i + 0.5), -height / 2, b - a, height);
      ctx.restore();
    }
  }
  return { create, advance, turn, recordHeading, spine, bend, spread, draw };
});
