(() => {
  const api = window.tangliDock;
  const bar = document.getElementById("bar");
  const items = document.getElementById("items");
  const strip = document.getElementById("app-strip");
  const start = document.getElementById("start");
  const tray = document.getElementById("tray");
  const system = document.getElementById("system");
  const overflow = document.getElementById("overflow");
  const message = document.getElementById("bar-status");
  const tiles = new Map();
  const divider = document.createElement("div");
  divider.className = "bar-divider";
  divider.setAttribute("role", "separator");
  let state, pending, dragging, scheduled, timer, hoverTimer;
  let statusText = "";

  function status(text) {
    statusText = String(text);
    message.textContent = statusText;
    message.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { message.hidden = true; statusText = ""; reportShape(); }, 4500);
    reportShape();
  }

  function action(promise) {
    return Promise.resolve(promise).catch((error) =>
      status(String(error.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")));
  }

  function tileAnchor(button) {
    const rect = button.getBoundingClientRect();
    const viewport = items.getBoundingClientRect();
    const x = Math.max(rect.left, viewport.left), y = Math.max(rect.top, viewport.top);
    return { x, y, width: Math.min(rect.right, viewport.right) - x, height: Math.min(rect.bottom, viewport.bottom) - y };
  }

  function updateOverflow() {
    const first = items.firstElementChild;
    const last = items.lastElementChild;
    if (!first || !last) { overflow.hidden = true; return; }
    const vertical = state.vertical;
    const extra = overflow.hidden ? 0 : (vertical ? overflow.offsetHeight : overflow.offsetWidth) + 4;
    const space = (vertical ? items.clientHeight : items.clientWidth) + extra;
    const length = vertical ? last.offsetTop + last.offsetHeight - first.offsetTop
      : last.offsetLeft + last.offsetWidth - first.offsetLeft;
    overflow.hidden = length + (state.magnify ? 24 : 0) <= space + 1;
  }

  function reportShape() {
    if (scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      if (!state) return;
      updateOverflow();
      const viewport = items.getBoundingClientRect();
      const magnifiedShape = state.material === "transparent" && state.magnify;
      const hoverScale = magnifiedShape ? Number(getComputedStyle(bar).getPropertyValue("--hover-scale")) : 1;
      const rects = [...bar.querySelectorAll(".tile")].map((button) => {
        const r = button.getBoundingClientRect();
        const clipped = items.contains(button);
        let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
        if (magnifiedShape && clipped && button.matches(":hover, :focus-visible")) {
          const icon = button.querySelector("img:not([hidden]), .app-letter:not([hidden])");
          if (icon) {
            const extraX = Math.max(0, (icon.offsetWidth * hoverScale - r.width) / 2);
            const extraY = Math.max(0, (icon.offsetHeight * hoverScale - r.height) / 2);
            left -= extraX;
            right += extraX;
            top -= extraY;
            bottom += extraY;
          }
        }
        if (clipped) {
          left = Math.max(left, viewport.left);
          top = Math.max(top, viewport.top);
          right = Math.min(right, viewport.right);
          bottom = Math.min(bottom, viewport.bottom);
        }
        return { x: left, y: top, width: right - left, height: bottom - top };
      });
      if (statusText && !message.hidden) {
        const r = message.getBoundingClientRect();
        rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
      }
      const popup = bar.querySelector("button[aria-expanded='true']:not([hidden])");
      api.shape(rects.filter((rect) => rect.width > 0 && rect.height > 0),
        popup && { kind: popup.id, rect: popup.getBoundingClientRect().toJSON() }).catch(() => {});
    });
  }

  function tile(item) {
    if (tiles.has(item.id)) return tiles.get(item.id);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tile item";
    button.dataset.id = item.id;
    const image = new Image();
    image.alt = "";
    image.draggable = false;
    const fallback = document.createElement("span");
    fallback.className = "app-letter";
    const count = document.createElement("span");
    count.className = "window-count";
    count.setAttribute("aria-hidden", "true");
    button.append(image, fallback, count);
    button.addEventListener("click", () => {
      clearTimeout(hoverTimer);
      action(api.item(item.id, tileAnchor(button)));
    });
    button.addEventListener("pointerenter", (event) => {
      clearTimeout(hoverTimer);
      if (event.pointerType !== "mouse" || dragging || !state?.hoverPreview || count.hidden) return;
      hoverTimer = setTimeout(() => {
        if (button.isConnected && button.matches(":hover") && !count.hidden && !dragging && state.hoverPreview)
          void api.preview(item.id, tileAnchor(button)).catch(() => {});
      }, 350);
    });
    button.addEventListener("pointerleave", () => clearTimeout(hoverTimer));
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      clearTimeout(hoverTimer);
      action(api.context(item.id));
    });
    button.addEventListener("dragstart", (event) => {
      clearTimeout(hoverTimer);
      dragging = item.id;
      event.dataTransfer.setData("application/x-tangli-dock-item", item.id);
      event.dataTransfer.effectAllowed = "move";
    });
    button.addEventListener("dragend", () => {
      dragging = null;
      if (pending) { const next = pending; pending = null; render(next); }
    });
    const view = { button, image, fallback, count };
    tiles.set(item.id, view);
    return view;
  }

  function updateTile(item) {
    const { button, image, fallback, count } = tile(item);
    button.dataset.active = String(item.active);
    button.dataset.running = String(item.count > 0);
    button.draggable = item.pin;
    const title = item.name + (item.count > 1 ? `，${item.count} 个窗口` : "");
    button.title = title;
    button.setAttribute("aria-label", title);
    if (item.icon && image.src !== item.icon) image.src = item.icon;
    image.hidden = !item.icon;
    fallback.hidden = !!item.icon;
    fallback.textContent = [...item.name][0] || "·";
    count.hidden = item.count <= 1;
    count.textContent = item.count;
    return button;
  }

  function render(value) {
    if (dragging) { pending = value; return; }
    state = value;
    bar.dataset.material = value.material;
    bar.dataset.classic = String(value.classicAcrylic);
    bar.dataset.backdrop = value.backdrop;
    bar.dataset.full = String(value.full);
    bar.dataset.edge = value.edge;
    bar.dataset.magnify = String(value.magnify);
    bar.dataset.ornaments = String(value.ornamentSpace);
    bar.dataset.scene = value.pondColor ? value.night ? "night" : "day" : "neutral";
    bar.style.setProperty("--tile-size", (value.iconSize + 8) + "px");
    bar.style.setProperty("--glass-opacity", value.opacity / 100);
    bar.style.setProperty("--glass-transparency", value.glassTransparency / 100);
    bar.style.setProperty("--liquid-radius", value.liquidRadius + "px");
    start.hidden = !value.showStart;
    tray.hidden = !value.showTray;
    const { scrollLeft, scrollTop } = items;
    const content = value.items.map(updateTile);
    if (value.items.length && value.running.length) content.push(divider);
    content.push(...value.running.map(updateTile));
    strip.hidden = !content.length;
    const keep = new Set(content);
    for (const [id, view] of tiles) {
      if (keep.has(view.button)) continue;
      view.button.remove();
      tiles.delete(id);
    }
    if (!keep.has(divider)) divider.remove();
    for (const [index, node] of content.entries()) {
      if (items.children[index] !== node) items.insertBefore(node, items.children[index] || null);
    }
    items.scrollLeft = scrollLeft;
    items.scrollTop = scrollTop;
    if (bar.hidden) {
      bar.hidden = false;
      action(api.readyBar());
    }
    reportShape();
  }

  bar.addEventListener("dragover", (event) => {
    if (event.dataTransfer.types.includes("Files") || dragging) event.preventDefault();
  });
  bar.addEventListener("drop", (event) => {
    event.preventDefault();
    const pin = event.dataTransfer.getData("application/x-tangli-dock-item");
    if (pin) action(api.reorder(pin, event.target.closest(".tile")?.dataset.id || ""));
    else if (event.dataTransfer.files.length) action(api.drop([...event.dataTransfer.files]));
  });
  items.addEventListener("wheel", (event) => {
    if (!state || state.vertical || items.scrollWidth <= items.clientWidth) return;
    event.preventDefault();
    items.scrollLeft += event.deltaY || event.deltaX;
  }, { passive: false });
  items.addEventListener("scroll", () => { clearTimeout(hoverTimer); reportShape(); });
  for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) {
    items.addEventListener(type, () => {
      if (state?.material === "transparent" && state.magnify) reportShape();
    });
  }
  bar.addEventListener("contextmenu", (event) => {
    if (!event.target.closest(".item")) { event.preventDefault(); openSystemMenu(); }
  });
  bar.addEventListener("pointerdown", (event) => {
    if (!event.target.closest("button")) action(api.command("dismiss"));
  });
  start.onclick = () => action(api.command("start"));
  document.getElementById("search").onclick = () => action(api.command("search"));
  const apps = document.getElementById("apps");
  for (const button of [apps, overflow]) {
    button.onclick = () => action(api.toggleApps(button.getBoundingClientRect().toJSON(), button === overflow));
  }
  api.onAppsOpen((anchor) => {
    for (const button of [apps, overflow]) button.setAttribute("aria-expanded", String(anchor === button.id));
    reportShape();
  });
  tray.onclick = () => action(api.toggleTray(tray.getBoundingClientRect().toJSON()));
  api.onTrayOpen((open) => { tray.setAttribute("aria-expanded", String(open)); reportShape(); });
  function openSystemMenu() { action(api.command("system", system.getBoundingClientRect().toJSON())); }
  system.onclick = openSystemMenu;
  api.onSystemOpen((open) => { system.setAttribute("aria-expanded", String(open)); reportShape(); });
  window.addEventListener("resize", reportShape);
  api.onError(status);
  api.onBar(render);
  action(api.connectBar());
})();
