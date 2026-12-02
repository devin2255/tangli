(() => {
  if (!window.wallpaper?.onDockGlass) return;

  const highContrast = matchMedia("(forced-colors: active)");
  const bandCount = 7;
  let layout, lens, context, bands;
  let lastPaint = -Infinity;

  function setLayout(next) {
    if (!next || highContrast.matches) {
      layout = null;
      if (lens) { lens.width = lens.height = 0; lens.remove(); }
      lens = context = bands = null;
      return;
    }

    layout = next;
    const { x, y, width, height, radius } = layout;
    if (!lens) {
      lens = document.createElement("canvas");
      lens.id = "dock-glass";
      lens.setAttribute("aria-hidden", "true");
      context = lens.getContext("2d");
      document.getElementById("pond").after(lens);
    }
    Object.assign(lens.style, { left: x + "px", top: y + "px", width: width + "px", height: height + "px", visibility: "hidden" });

    // Narrow rings approximate a convex edge. Keep the middle clear so the
    // undistorted pond shows through without drawing it a second time.
    const bevel = Math.min(13, radius * .75);
    bands = Array.from({ length: bandCount }, (_, index) => {
      const outer = bevel * index / bandCount;
      const inner = bevel * (index + 1) / bandCount;
      const clip = new Path2D();
      for (const inset of [outer, inner + .18]) {
        clip.roundRect(inset, inset, width - 2 * inset, height - 2 * inset, Math.max(0, radius - inset));
      }
      const depth = (outer + inner) / (2 * bevel);
      return { clip, bend: 10 * (1 - depth) ** 2 };
    }).reverse();
    lastPaint = -Infinity;
  }

  function draw(source, viewWidth, viewHeight, now, profile) {
    if (!layout || !context || !source.width || !source.height || !viewWidth || !viewHeight) return;
    const interval = profile === "quality" ? 1000 / 30 : profile === "balanced" ? 46 : 64;
    if (now - lastPaint < interval - 1) return;
    lastPaint = now;

    const { x, y, width, height } = layout;
    if (x < 0 || y < 0 || x + width > viewWidth + 2 || y + height > viewHeight + 2) {
      lens.style.visibility = "hidden";
      return;
    }
    const sourceScaleX = source.width / viewWidth, sourceScaleY = source.height / viewHeight;
    const scale = Math.min(1.5, sourceScaleX, sourceScaleY, Math.sqrt(320000 / (width * height)));
    const outputWidth = Math.max(1, Math.round(width * scale)), outputHeight = Math.max(1, Math.round(height * scale));
    if (lens.width !== outputWidth) lens.width = outputWidth;
    if (lens.height !== outputHeight) lens.height = outputHeight;
    context.setTransform(outputWidth / width, 0, 0, outputHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const { clip, bend } of bands) {
      const left = Math.max(0, x - bend), top = Math.max(0, y - bend);
      const right = Math.min(viewWidth, x + width + bend), bottom = Math.min(viewHeight, y + height + bend);
      context.save();
      context.clip(clip, "evenodd");
      context.drawImage(source, left * sourceScaleX, top * sourceScaleY,
        (right - left) * sourceScaleX, (bottom - top) * sourceScaleY, 0, 0, width, height);
      context.restore();
    }
    if (lens.style.visibility) lens.style.visibility = "";
  }

  let revision = 0;
  window.wallpaper.onDockGlass((layout) => { revision++; setLayout(layout); });
  function sync() {
    const version = revision;
    window.wallpaper.dockGlass().then((layout) => { if (revision === version) setLayout(layout); }).catch(() => {});
  }
  highContrast.addEventListener("change", sync);
  sync();

  window.PondDockGlass = { draw };
})();
