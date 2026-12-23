import { SoftEgg } from "./body.js";
import { clamp, mix, smooth } from "./math.js";
import { createRenderer, pondImage } from "./render.js";
import { canvasRenderer } from "./canvas.js";
import { createAudio } from "./sound.js";
import { makeSwimmer, companion, swim } from "./fish.js";
import { highlights } from "./effects.js";
import { dialog } from "./dialog.js";

const artwork = ["pond", "leaf", "koi"].map((name) => new URL("./" + name + ".webp", import.meta.url).href);

async function loadShape(shape) {
  if (shape === "egg") return null;
  const [Model, { waxRenderer }, { flatRenderer }] = await Promise.all([
    shape === "pod" ? import("./pod.js").then((m) => m.Pod) : import("./bloom.js").then((m) => m.Lotus),
    import("./wax.js"),
    import("./wax-canvas.js"),
  ]);
  return { Model, waxRenderer, flatRenderer };
}

// Only "receive" can approve an import. Previewing a drawing or opening the
// public page never writes fish. The pond owns persistence and duplicate checks.
export async function openEgg(options) {
  const main = dialog();
  const el = (id) => main.querySelector("#" + id);
  const events = new AbortController();
  const { signal } = events;
  const { purpose } = options;
  const receiving = purpose === "receive";
  const style = GiftLink.shapeFor(options.shape);
  main.dataset.shape = style.id;
  if (style.id !== "egg") {
    el("loading").textContent = "正在准备" + style.name + "…";
    el("verb").textContent = "长按自动拆开";
  }
  main.dataset.purpose = purpose;
  if (purpose === "send") el("egg-card").textContent = "返回编辑";
  el("egg-cancel").hidden = !receiving;
  let committed = false;
  let timer;
  document.body.append(main);
  try {
    main.showModal();
    return await new Promise((resolve, reject) => {
      const leave = () => {
        if (!committed) resolve("card");
      };
      const cancel = () => {
        if (!committed) resolve(receiving ? "cancel" : "card");
      };
      const commit = () => {
        committed = true;
        main.classList.add("committed");
        // A minimized or occluded window may stop getting animation frames.
        timer = setTimeout(() => resolve("accept"), 1900);
      };
      main.addEventListener("cancel", (e) => {
        e.preventDefault();
        cancel();
      });
      main.addEventListener("close", cancel);
      el("egg-cancel").onclick = cancel;
      el("egg-card").onclick = leave;
      if (options.copy)
        el("egg-copy").onclick = async () => {
          await options.copy();
          leave();
        };
      if (options.download) el("egg-download").href = options.download;
      const fail = (error) => (committed ? resolve("accept") : reject(error));
      Promise.all([
        loadShape(style.id),
        ...artwork.slice(0, style.id === "egg" ? 3 : 2).map(async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          return image;
        }),
      ])
        .then(([coatings, ...images]) => {
          if (signal.aborted) return;
          animate(options, main, el, images, signal, commit, () => resolve("accept"), fail, style, coatings);
          el("loading").hidden = true;
          main.classList.remove("busy");
          el("cta").focus({ preventScroll: true });
        })
        .catch(fail);
    });
  } finally {
    clearTimeout(timer);
    events.abort();
    main.close();
    main.remove();
  }
}

function animate(options, main, el, [pond, leaf, print], signal, commit, finish, fail, style, coatings) {
  const { name, sender, note, fish, purpose } = options;
  const receiving = purpose === "receive",
    web = purpose === "web";
  const intro = main.querySelector(".intro"),
    title = el("egg-name"),
    story = el("story");
  const controls = el("controls"),
    cta = el("cta"),
    hint = el("hint"),
    spark = el("spark");
  const sound = createAudio(),
    fx = highlights(spark);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hero = makeSwimmer(fish);
  const companions = receiving ? [] : [companion("gold"), companion("tricolor")];
  let render, animation;
  function useCanvas() {
    const other = document.createElement("canvas");
    el("scene").replaceWith(other);
    other.id = "scene";
    other.setAttribute("aria-hidden", "true");
    render = canvasRenderer(other, leaf, print, coatings);
  }
  try {
    render = createRenderer(el("scene"), leaf, print, coatings);
  } catch {
    useCanvas();
  }
  el("scene").addEventListener(
    "webglcontextlost",
    () => {
      if (signal.aborted) return;
      try {
        useCanvas();
        resize();
      } catch (err) {
        fail(err);
      }
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(animation);
    sound.close();
    render.dispose?.();
  });
  const body = coatings ? null : new SoftEgg();
  const f = {
    shape: style.id,
    model: null,
    clock: 0,
    age: -1,
    freeAge: 0,
    release: 0,
    press: 0,
    damage: 0,
    body,
    marks: new Float32Array(6),
    waves: new Float32Array(16),
    tilt: [0, 0],
    bx: 0,
    by: 0,
    fishX: 0,
    fishY: 0,
    angle: 0,
    fishImage: hero.image,
    width: 1,
    leaf: [0, -1.15, 4.28, 1],
    seed: 0,
  };
  let mode = "egg",
    prior = 0,
    target,
    waveIndex = 0;
  let velocity = 0,
    yaw = 0,
    pitch = 0,
    peelStage = 0,
    travel = 0;
  const instruction = hint.textContent;
  const shortcut = el("verb").textContent;
  const progress = el("progress");
  let assisted = null;
  function updateProgress() {
    const m = f.model;
    if (!m || mode !== "egg") return;
    if (progress.childElementCount !== m.need) {
      progress.replaceChildren(...Array.from({ length: m.need }, () => document.createElement("i")));
    }
    if (main.dataset.done !== String(m.done)) {
      main.dataset.done = m.done;
      for (let i = 0; i < m.need; i++) progress.children[i].classList.toggle("filled", i < m.done);
    }
    const text = assisted ? "保持按住，松手可暂停" : m.hint();
    if (hint.textContent !== text) hint.textContent = text;
  }
  let releaseOrigin;
  function resize() {
    const { width, height } = main.getBoundingClientRect();
    if (!width || !height) return;
    const dpr = Math.min(2, devicePixelRatio, Math.sqrt(3300000 / (width * height)));
    const w = Math.round(width * dpr),
      h = Math.round(height * dpr);
    for (const c of [el("scene"), spark]) {
      c.width = w;
      c.height = h;
    }
    f.dpr = dpr;
    f.h = height;
    f.w = width;
    f.r = coatings ? Math.min(height * 0.143, width * 0.205) : Math.min(height * 0.143, width * 0.211);
    f.x = width * 0.5;
    f.y = height * (width / height < 0.75 ? 0.475 : 0.45);
    render.resize(pondImage(pond, w, h));
  }
  function wave(x, y, power = 1) {
    f.waves.set([x, y, 0, power], 4 * (waveIndex++ % 4));
  }
  function change(next) {
    main.dataset.mode = mode = next;
    progress.hidden = next !== "egg" || !coatings;
    const waiting = next === "breaking" || next === "sliding";
    controls.classList.toggle("vanish", waiting);
    intro.classList.toggle("vanish", waiting);
    cta.disabled = waiting;
    el("egg-links").hidden = !web || !["gift", "free"].includes(next);
    main.style.cursor = "";
    if (waiting) return;
    if (document.activeElement === document.body || document.activeElement === main) {
      cta.focus({ preventScroll: true });
    }
    if (next === "egg") {
      title.classList.remove("long");
      title.textContent = coatings ? style.name : "一捏有鱼";
      story.textContent = (purpose === "send" ? "送给朋友" : "有人送你") + style.gift;
      if (coatings) story.textContent = style.id === "pod" ? "七颗莲子，藏一尾好运" : "一朵初荷，捎一尾心意";
      el("verb").textContent = shortcut;
      hint.textContent = instruction;
      updateProgress();
    }
    if (next === "gift") {
      title.textContent = name;
      title.classList.toggle("long", name.length > 6);
      story.textContent = note || "一尾小鱼，游来陪你。";
      el("verb").textContent = receiving ? "放进池塘" : "预览入塘";
      const byline = (sender || "一位朋友") + " 赠 · " + PondFish.nameFor(fish.species);
      hint.textContent = purpose === "duplicate" ? "已在池塘里 · " + byline : byline;
    }
    if (next === "free") {
      title.classList.remove("long");
      title.textContent = "好运入塘";
      story.textContent = "点点水面，唤它游过来";
      el("verb").textContent = coatings ? "再玩一次" : "再捏一次";
      hint.textContent = web ? "复制链接，在 Windows 版塘里收下它" : "仅供预览";
    }
  }
  function squeezeHint() {
    if (body.assisted) return "保持按住，直接捏开";
    if (body.damage === 1) return body.hold ? "保持捏紧，马上就开了" : "最后往里捏深一点，停半秒";
    if (body.stroke > 0.12) return "松一松，换个地方接着捏";
    if (body.active) return body.fingers.size === 2 ? "两指一松一合，慢慢捏" : "往里推一推，再往回松一松";
    if (peelStage >= 3) return "裂纹快连起来了，再揉一揉";
    return peelStage ? "有裂纹了，沿着裂纹再捏一捏" : instruction;
  }
  function cancelInput() {
    main.classList.remove("pressed");
    if (coatings) {
      assisted = null;
      if (f.model) for (const id of [...f.model.touch.keys()]) f.model.up(id);
      updateProgress();
      return;
    }
    body.cancel();
    if (mode === "egg") hint.textContent = squeezeHint();
  }
  function reset() {
    cancelInput();
    body?.reset();
    sound.stop();
    fx.clear();
    velocity = 0;
    peelStage = 0;
    target = null;
    travel = 0;
    f.age = -1;
    f.release = 0;
    if (coatings) f.model = new coatings.Model(f, sound, fx, startBreak);
    f.damage = 0;
    f.press = 0;
    f.freeAge = 0;
    f.marks.fill(0);
    f.waves.fill(0);
    f.seed = Math.random();
    hero.phase = 0.87;
    hero.motion.heading = NaN;
    yaw = pitch = 0;
    f.tilt = [0, 0];
    companions.forEach((s, i) => {
      s.x = (i === 0 ? 1 : -1) * Math.min(f.w / (2 * f.r) + 0.55, 3.8);
      s.y = i === 0 ? 0.61 : -0.94;
      s.angle = i === 0 ? Math.PI : -0.35;
      s.phase = i * 0.83;
      s.motion.heading = NaN;
    });
    change("egg");
    wave(0, -1.18, 0.3);
  }
  function startBreak() {
    cancelInput();
    f.damage = 1;
    f.age = 0;
    velocity = 5.6;
    change("breaking");
    if (!coatings) sound.play("burst");
    fx.scatter("shell", 0, 0, 42);
    wave(0.02, -1.23, 0.82);
  }
  function putInPond() {
    if (mode !== "gift") return;
    if (receiving) commit();
    cancelInput();
    releaseOrigin = { x: f.fishX, y: f.fishY, angle: f.angle, width: f.width };
    travel = 0;
    change("sliding");
    sound.play("drop", 0.7);
  }
  function point(e) {
    return { x: (e.clientX - f.x) / f.r, y: (f.y - e.clientY) / f.r };
  }
  function hits(p) {
    if (mode === "egg" && f.model) return !!f.model.locate(p);
    const w = mode === "gift" ? 1.9 : 1.15;
    const h = mode === "gift" ? 0.96 : 1.42;
    const y = mode === "gift" ? p.y - f.by : p.y;
    return (p.x / w) ** 2 + (y / h) ** 2 < 1;
  }
  function touchShell(id, p, assist) {
    if (f.model) {
      if (assisted || f.model.touch.size >= 2 || (assist && f.model.touch.size)) return false;
      sound.wake();
      if (assist) {
        assisted = { id, remaining: 0.33 };
        main.classList.add("pressed");
        sound.play("tap");
      } else if (!f.model.down(id, p)) return false;
      updateProgress();
      return true;
    }
    if (!body.down(id, p, assist)) return;
    sound.wake();
    main.classList.toggle("pressed", assist);
    hint.textContent = squeezeHint();
    sound.play("tap");
    return true;
  }
  function lift(id) {
    if (f.model) {
      if (assisted?.id === id) cancelInput();
      else f.model.up(id);
      updateProgress();
      return;
    }
    body.release(id);
    if (!body.active && mode === "egg") cancelInput();
  }
  function activate() {
    sound.wake();
    if (mode === "gift") putInPond();
    else if (mode === "free") reset();
  }
  function callFish(p) {
    target = {
      x: clamp(p.x, -f.w / (2 * f.r) + 0.42, f.w / (2 * f.r) - 0.42),
      y: clamp(p.y, (-0.44 * f.h) / f.r, (0.37 * f.h) / f.r),
      until: f.clock + 3.6,
    };
    wave(p.x, p.y, 1.24);
    fx.scatter("water", p.x, p.y, 7);
    sound.play("drop", 0.4);
  }

  main.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".tools, #egg-links, #egg-cancel")) return;
    const p = point(e);
    const onButton = !!e.target.closest("#cta");
    sound.wake();
    if (mode === "free" && !onButton) {
      callFish(p);
      return;
    }
    if (mode === "gift" && !onButton && hits(p)) {
      velocity = 8;
      fx.scatter("water", p.x, p.y, 6);
      sound.play("drop", 0.45);
      hero.motion.phase += 0.85;
      return;
    }
    if (mode !== "egg" || body?.fingers.has("key") || body?.fingers.size >= 2) return;
    if (!onButton && !hits(p) && (!body?.active || Math.hypot(p.x, p.y) > 1.65)) {
      wave(p.x, p.y, 0.63);
      sound.play("drop", 0.3);
      return;
    }
    e.preventDefault();
    if (touchShell(e.pointerId, p, onButton)) main.setPointerCapture(e.pointerId);
  });
  main.addEventListener("pointermove", (e) => {
    const p = point(e);
    main.style.cursor =
      mode === "egg" && activeInput()
        ? "grabbing"
        : mode === "free" || (hits(p) && ["egg", "gift"].includes(mode))
          ? "pointer"
          : "";
    if (mode !== "egg") return;
    if (f.model) {
      f.model.move(e.pointerId, p);
      return;
    }
    yaw = clamp(p.x * 0.077, -0.125, 0.125);
    pitch = clamp(-p.y * 0.055, -0.095, 0.095);
    body.move(e.pointerId, p);
  });
  function release(e) {
    if (e.type === "pointerup" && f.model?.touch.has(e.pointerId)) f.model.move(e.pointerId, point(e));
    if (body?.fingers.has(e.pointerId) || f.model?.touch.has(e.pointerId) || assisted?.id === e.pointerId)
      lift(e.pointerId);
  }
  main.addEventListener("pointerup", release);
  main.addEventListener("pointercancel", cancelInput);
  main.addEventListener("lostpointercapture", release);
  main.addEventListener("pointerleave", () => {
    yaw = pitch = 0;
  });
  main.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener("blur", cancelInput, { signal });
  main.addEventListener("keydown", (e) => {
    if (e.target.closest(".tools, #egg-links, #egg-cancel") || ![" ", "Enter"].includes(e.key)) return;
    e.preventDefault();
    if (e.repeat || activeInput()) return;
    if (mode !== "egg") {
      activate();
      return;
    }
    touchShell("key", null, true);
  });
  main.addEventListener("keyup", (e) => {
    if ((body?.fingers.has("key") || assisted?.id === "key") && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      lift("key");
    }
  });
  cta.addEventListener("click", (e) => {
    if (mode === "egg" && !coatings && !body.active && e.detail === 0) {
      touchShell("tap", { x: 0, y: 0 }, false);
      lift("tap");
    } else if (mode !== "egg") activate();
  });
  el("egg-reset").addEventListener("click", reset);
  el("egg-audio").addEventListener("click", () => {
    const on = sound.toggle();
    el("egg-audio").setAttribute("aria-pressed", String(on));
    el("egg-audio").title = on ? "关闭音效" : "开启音效";
  });
  window.addEventListener("resize", resize, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      prior = 0;
      if (document.hidden) {
        cancelInput();
        sound.stop();
      }
    },
    { signal },
  );

  function activeInput() {
    return !!(body?.active || assisted || f.model?.touch.size);
  }
  function fold(dt, elapsed) {
    if (f.model) {
      if (assisted) {
        assisted.remaining -= Math.min(elapsed, 0.15);
        if (assisted.remaining <= 0) {
          f.model.assist();
          assisted.remaining = style.id === "pod" ? 0.175 : 0.27;
        }
      }
      if (mode === "egg" || mode === "breaking" || mode === "sliding") f.model.tick(Math.min(elapsed, 0.12));
      if (mode === "egg") {
        updateProgress();
        return;
      }
    }
    if (mode === "egg") {
      body.advance(elapsed);
      f.damage = body.damage;
      f.marks.fill(0);
      body.anchors.forEach(({ x, y }, i) => {
        f.marks.set([x + body.sample(x, y, 0), y + body.sample(x, y, 1), body.sample(x, y, 3)], i * 3);
      });
      const stage = f.damage === 1 ? 4 : f.damage > 0.68 ? 3 : f.damage > 0.41 ? 2 : f.damage > 0.13 ? 1 : 0;
      if (stage > peelStage) {
        peelStage = stage;
        sound.play("crack", 0.32 + 0.17 * stage);
      }
      const text = squeezeHint();
      if (hint.textContent !== text) hint.textContent = text;
      if (body.broken) startBreak();
    } else {
      velocity -= (f.press * 115 + velocity * 12) * dt;
      f.press = clamp(f.press + velocity * dt, -0.23, 1.27);
    }
    const sway = reduced ? 0 : Math.sin(f.clock * 0.87) * 0.029;
    f.tilt[0] = mix(f.tilt[0], yaw + sway, Math.min(1, dt * 4));
    f.tilt[1] = mix(f.tilt[1], pitch - sway * 0.57, Math.min(1, dt * 4));
  }
  function transform(dt, elapsed) {
    const last = f.age;
    f.age += elapsed;
    if (last < 0.27 && f.age >= 0.27) {
      fx.scatter("water", 0, -0.52, 24);
      sound.play("splash", 0.59);
    }
    if (last < 0.95 && f.age >= 0.95) sound.play("bloom");
    if (mode === "breaking" && f.age >= 1.68) change("gift");
    const spreading = smooth(0.24, 1.67, f.age);
    f.bx = 0;
    const drop = style.id === "lotus" ? 0.32 : 0.46;
    f.by = -0.076 - drop * spreading + 0.09 * Math.sin(f.age * 11) * Math.exp(-f.age * 1.6) - 0.13 * f.press;
    if (mode !== "sliding" && mode !== "free") {
      f.fishX = 0.085 * Math.sin(f.clock * 1.41);
      f.fishY = f.by + 0.055 * Math.sin(f.clock * 2.14);
      f.angle = -0.135 + 0.093 * Math.cos(f.clock * 1.9);
      f.width = 1.51 + 1.08 * spreading;
      hero.draw(dt, f.angle, f.age < 0.94);
      return;
    }
    if (f.release < 1) {
      const r = (f.release = smooth(0, 1.16, travel));
      const offset = Math.sin(Math.PI * r);
      f.bx = 0.29 * r;
      f.by = mix(-0.076 - drop, -1.65, r);
      f.angle = mix(releaseOrigin.angle, -0.79, r) + 1.12 * offset;
      f.fishX = releaseOrigin.x + Math.min(1.66, f.w / (2 * f.r) - 1.21) * r;
      f.fishY = releaseOrigin.y - 0.73 * r - 0.54 * offset;
      f.width = mix(releaseOrigin.width, 2.02, r) + 0.28 * offset;
      hero.x = f.fishX;
      hero.y = f.fishY;
      hero.angle = f.angle;
      hero.draw(dt, f.angle, true);
      if (r === 1) {
        sound.play("splash");
        fx.scatter("water", hero.x, hero.y, 35);
        wave(hero.x, hero.y, 1.55);
        wave(0.12, -1.55, 0.74);
      }
    } else {
      f.freeAge += elapsed;
      if (receiving && f.freeAge > 0.22) return finish();
      if (f.freeAge > 0.53 && mode !== "free") change("free");
      if (target && (f.clock > target.until || Math.hypot(hero.x - target.x, hero.y - target.y) < 0.32))
        target = null;
      swim(hero, f, dt, 0, target);
      companions.forEach((fish, i) => swim(fish, f, dt, i + 1));
    }
  }

  function frame(now) {
    // Keep the spring and spine stable, but let a slow GPU advance the
    // interaction on wall time. A dropped frame must not extend a long press.
    const elapsed = prior ? clamp((now - prior) / 1000, 0, 1) : 1 / 60;
    const dt = Math.min(0.055, elapsed);
    prior = now;
    f.clock += elapsed;
    for (let i = 2; i < 16; i += 4) f.waves[i] += elapsed;
    const opening = f.age >= 0;
    fold(dt, elapsed);
    if (f.age >= 0) transform(dt, opening ? elapsed : 0);
    const drift = reduced ? 0 : Math.sin(f.clock * 1.46) * 0.02;
    if (mode === "sliding" || mode === "free") travel += elapsed;
    const away = smooth(0.1, 1.48, travel);
    f.leaf = [-away * 2.2, -1.14 + drift + away * 0.93, (coatings ? 4.48 : 4.34) - away * 1.37, 1 - away];
    render.draw(f);
    fx.draw(f, elapsed, hero, companions);
    animation = requestAnimationFrame(tick);
  }
  function tick(now) {
    // The idle pond doesn't need to run at a gaming monitor's refresh rate.
    const interactive =
      activeInput() || (body?.energy > 0.01 && mode === "egg") || mode === "breaking" || mode === "sliding";
    if (prior && now - prior < (interactive ? 15 : 31)) {
      animation = requestAnimationFrame(tick);
      return;
    }
    try {
      frame(now);
    } catch (error) {
      fail(error);
    }
  }
  resize();
  reset();
  frame(performance.now());
}
