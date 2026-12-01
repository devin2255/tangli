(() => {
  const api = window.tangliDock;
  const panel = document.getElementById("apps-panel");
  const content = document.getElementById("apps-content");
  const items = document.getElementById("apps-items");
  const status = document.getElementById("apps-status");
  const tabs = { common: document.getElementById("apps-common"), desktop: document.getElementById("apps-desktop") };
  const views = new Map();
  const pendingIcons = new Set();
  let tab = "common", reading, loadingIcons = false, acting = false, problem = "", rendered = "";

  const visibleTiles = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      visibleTiles.unobserve(target);
      pendingIcons.add(target.dataset.id);
    }
    void loadIcons();
  }, { root: content });

  async function loadIcons() {
    if (loadingIcons || !pendingIcons.size) return;
    const batch = [...pendingIcons].slice(0, 20);
    for (const id of batch) pendingIcons.delete(id);
    const targets = batch.map((id) => views.get(id));
    loadingIcons = true;
    try {
      const icons = await api.appsIcons(tab, batch);
      for (const [index, { id, icon }] of icons.entries()) {
        const view = targets[index];
        if (!icon || !view || views.get(id) !== view) continue;
        view.image.src = icon;
        view.image.hidden = false;
        view.initial.hidden = true;
      }
    } catch { /* Keep the text fallback if the shell icon is unavailable. */ }
    finally {
      loadingIcons = false;
      void loadIcons();
    }
  }

  function errorMessage(error) {
    return String(error.message).replace(/^Error invoking remote method '[^']+': Error: /, "");
  }

  async function useEntry(id, action) {
    if (acting) return;
    acting = true;
    problem = "";
    try {
      await api.appsAction(tab, id, action);
      if (action === "pin") await refresh();
    } catch (error) { status.textContent = problem = errorMessage(error); }
    finally { acting = false; }
  }

  function createTile(entry) {
    const tile = document.createElement("li");
    tile.dataset.id = entry.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "apps-launch";
    button.onclick = () => void useEntry(entry.id, "open");
    const image = new Image();
    image.alt = "";
    image.hidden = true;
    const initial = document.createElement("span");
    initial.className = "apps-initial";
    initial.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "apps-name";
    const source = document.createElement("span");
    source.className = "apps-source";
    button.append(image, initial, name, source);
    tile.append(button);

    const pin = document.createElement("button");
    if (tab === "desktop") {
      pin.type = "button";
      pin.className = "apps-pin";
      pin.onclick = () => { if (pin.getAttribute("aria-disabled") !== "true") void useEntry(entry.id, "pin"); };
      tile.append(pin);
    }
    const view = { tile, button, image, initial, name, source, pin };
    views.set(entry.id, view);
    visibleTiles.observe(tile);
    return view;
  }

  function render(value) {
    panel.dataset.material = value.material;
    panel.dataset.night = String(value.night);
    const names = new Map();
    const ids = new Set();
    for (const entry of value.entries) {
      ids.add(entry.id);
      names.set(entry.name, (names.get(entry.name) || 0) + 1);
    }
    for (const [id, { tile }] of views) {
      if (ids.has(id)) continue;
      visibleTiles.unobserve(tile);
      pendingIcons.delete(id);
      tile.remove();
      views.delete(id);
    }
    for (const [index, entry] of value.entries.entries()) {
      const view = views.get(entry.id) || createTile(entry);
      const { tile, button, name, source, pin, initial } = view;
      name.textContent = entry.name;
      initial.textContent = Array.from(entry.name)[0] || "·";
      button.title = entry.source ? entry.name + " · " + entry.source : entry.name;
      source.textContent = names.get(entry.name) > 1 ? entry.source || "" : "";
      source.hidden = !source.textContent;
      if (tab === "desktop") {
        pin.setAttribute("aria-disabled", String(entry.pinned));
        pin.title = entry.pinned ? "已固定到 Dock 和常用" : "固定到 Dock 和常用";
        pin.setAttribute("aria-label", pin.title + " · " + entry.name);
        pin.textContent = entry.pinned ? "✓" : "+";
      }
      if (items.children[index] !== tile) items.insertBefore(tile, items.children[index] || null);
    }
  }

  async function refresh() {
    if (reading?.tab === tab) return;
    const request = reading = { tab };
    try {
      const value = await api.appsSnapshot(request.tab);
      if (reading !== request) return;
      const snapshot = JSON.stringify(value);
      if (snapshot !== rendered) {
        render(value);
        rendered = snapshot;
      }
      const empty = tab === "desktop" ? "桌面上暂无快捷方式" : "暂无固定项，可从「桌面」添加";
      const message = problem || (value.partial ? "部分桌面快捷方式暂时无法读取" : value.entries.length ? "" : empty);
      if (status.textContent !== message) status.textContent = message;
    } catch (error) {
      if (reading === request) status.textContent = errorMessage(error);
    } finally {
      if (reading === request) reading = null;
    }
  }

  function select(next) {
    if (tab === next) return;
    tab = next;
    problem = "";
    rendered = "";
    for (const [key, button] of Object.entries(tabs)) {
      button.setAttribute("aria-selected", String(key === tab));
      button.tabIndex = key === tab ? 0 : -1;
    }
    content.setAttribute("aria-labelledby", tabs[tab].id);
    visibleTiles.disconnect();
    views.clear();
    pendingIcons.clear();
    items.replaceChildren();
    content.scrollTop = 0;
    status.textContent = tab === "desktop" ? "正在读取桌面快捷方式…" : "正在读取常用应用…";
    void refresh();
  }

  for (const [key, button] of Object.entries(tabs)) {
    button.onclick = () => select(key);
    button.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? "common" : event.key === "End" ? "desktop" : key === "common" ? "desktop" : "common";
      select(next);
      tabs[next].focus();
    };
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void api.hideApps().catch(() => {});
  });
  tabs.common.focus();
  void refresh();
  setInterval(refresh, 1800);
})();
