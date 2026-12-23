import { TAU, clamp, buffer } from "./math.js";

export function companion(pattern) {
  const fish = { ...PondFishArt.customLook(), species: "koi" };
  const layer = buffer(640, 280);
  const g = layer.getContext("2d");
  g.lineJoin = "round";
  g.lineCap = "round";
  g.strokeStyle = "#e23b32";
  function stroke(width, points) {
    g.beginPath();
    g.lineWidth = width;
    g.moveTo(...points[0]);
    for (const pt of points.slice(1)) g.lineTo(...pt);
    g.stroke();
  }
  if (pattern === "gold") {
    fish.body = "#ffb433";
    fish.fin = "#ffcb67";
    fish.color = "#f09c19";
    fish.pattern = "gold";
  } else {
    stroke(77, [
      [530, 106],
      [485, 125],
      [453, 183],
    ]);
    stroke(61, [
      [386, 124],
      [337, 166],
      [302, 111],
    ]);
    stroke(46, [
      [224, 160],
      [195, 146],
    ]);
    g.strokeStyle = "#272323";
    stroke(45, [
      [450, 122],
      [458, 131],
    ]);
    stroke(35, [
      [340, 132],
      [325, 115],
    ]);
    stroke(23, [
      [270, 157],
      [265, 146],
    ]);
  }
  PondFishArt.buildCustomSprite(fish, PondFishArt.paintFromView(layer), true);
  return makeSwimmer(fish);
}

export function makeSwimmer(fish) {
  // Leave room on both sides for the tip of the tail during a tight turn.
  const image = buffer(576, 576),
    pen = image.getContext("2d");
  const motion = PondFishMotion.create(47, Math.random() * TAU);
  const strips = 38;
  const spine = new Float64Array(4 * (strips + 1));
  const bounds = PondFishArt.KOI;
  const step = (bounds.x1 - bounds.x0) / strips;
  function paintBody() {
    PondFishMotion.spine(motion, fish.species, bounds, strips, spine);
    for (let i = 0; i < strips; i++) {
      const j = 4 * i;
      const angle = Math.atan2(spine[j + 5] - spine[j + 1], spine[j + 4] - spine[j]);
      // Cover the wedge on the outside of a bend. The margin follows the
      // local tangent change and narrows at the translucent tail.
      const halfDepth = fish.species === "koi" ? (i < 15 ? 4.4 : 11) : 17;
      const left = 0.17 + halfDepth * Math.abs(Math.sin(angle - spine[j + 2]));
      const right = 0.17 + halfDepth * Math.abs(Math.sin(angle - spine[j + 6]));
      const start = Math.max(0, i * step - left);
      const end = Math.min(strips * step, (i + 1) * step + right);
      pen.save();
      pen.translate((spine[j] + spine[j + 4]) / 2, (spine[j + 1] + spine[j + 5]) / 2);
      pen.rotate(angle);
      pen.scale(1, (spine[j + 3] + spine[j + 7]) * 0.5);
      pen.drawImage(
        fish.sprite,
        start * bounds.res,
        0,
        (end - start) * bounds.res,
        fish.sprite.height,
        start - (i + 0.5) * step,
        -bounds.hh,
        end - start,
        2 * bounds.hh,
      );
      pen.restore();
    }
  }
  function draw(dt, a, burst) {
    PondFishMotion.advance(motion, 47, 1, burst, dt, fish.species);
    PondFishMotion.recordHeading(motion, a, dt);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, image.width, image.height);
    pen.translate(image.width * 0.5, image.height * 0.5);
    pen.scale(image.width / 139, image.width / 139);
    pen.translate(12, 0);
    if (fish.species === "koi") PondFishArt.drawPectorals(pen, fish, Math.sin(motion.finPhase) * 0.24);
    paintBody();
  }
  return { draw, motion, image, angle: 0, x: 0, y: 0, phase: 0 };
}

export function swim(s, f, dt, index, target) {
  const side = index === 0 ? 1 : -1;
  const hw = Math.min(2.55, f.w / (2 * f.r) - 0.79);
  const hh = Math.min(1.18, (0.21 * f.h) / f.r);
  const chasing = target && !index;
  const speed = chasing ? 1.66 : 0.78;
  s.phase += side * dt * (0.4 + 0.25 * s.motion.ratio);
  const dx = (chasing ? target.x : hw * Math.sin(s.phase)) - s.x;
  const dy = (chasing ? target.y : -0.24 + hh * Math.cos(s.phase * 1.23 + index)) - s.y;
  const distance = Math.hypot(dx, dy);
  const turn = Math.atan2(-dy, dx) - s.angle;
  const delta = Math.atan2(Math.sin(turn), Math.cos(turn));
  const limit = chasing ? 4.5 : 2.32;
  s.angle += clamp(delta, -limit * dt, limit * dt);
  s.draw(dt, s.angle, chasing && distance > 1.2);
  const step = speed * (0.41 + 0.62 * s.motion.ratio) * dt * clamp(distance * 0.98, 0.42, 1.67);
  s.x += Math.cos(s.angle) * step;
  s.y -= Math.sin(s.angle) * step;
}

export function drawInPond(g, s, width, opacity, light = 0) {
  g.save();
  g.translate(s.x, -s.y);
  g.rotate(s.angle);
  g.globalAlpha = opacity;
  g.shadowColor = "rgba(0,24,19,.68)";
  g.shadowOffsetX = width * 0.024 * light;
  g.shadowOffsetY = width * 0.061 * light;
  g.shadowBlur = width * 0.035 * light;
  g.drawImage(s.image, -width / 2, -width / 2, width, width);
  g.restore();
}
