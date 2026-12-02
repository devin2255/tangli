(() => {
  const api = window.tangliDock;
  const panel = document.getElementById("apps-panel");
  const content = document.getElementById("apps-content");
  const list = document.getElementById("apps-list");
  const items = document.getElementById("apps-items");
  const runningItems = document.getElementById("apps-running");
  const chooser = document.getElementById("apps-chooser");
  const windowName = document.getElementById("apps-window-name");
  const windows = document.getElementById("apps-windows");
  const back = document.getElementById("apps-back");
  const status = document.getElementById("apps-status");
  const tabs = { common: document.getElementById("apps-common"), desktop: document.getElementById("apps-desktop") };
  const views = new Map();
  const pendingIcons = new Set();
  let tab = "common", reading, loadingIcons = false, acting = false, problem = "", rendered = "";
  let selected;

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

  async function useEntry(id, action, windowId) {
    if (acting) return;
    acting = true;
    problem = "";
    try {
      await api.appsAction(tab, id, action, windowId);
      if (action === "pin") await refresh();
    } catch (error) { status.textContent = problem = errorMessage(error); }
    finally { acting = false; }
  }

  function showWindows(entry) {
    const focused = document.activeElement?.dataset.windowId;
    selected = entry.id;
    windowName.textContent = entry.name;
    windows.replaceChildren(...entry.windows.map((win) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.windowId = win.id;
      button.textContent = win.title;
      button.title = win.title;
      button.onclick = () => void useEntry(entry.id, "window", win.id);
      return button;
    }));
    list.hidden = true;
    chooser.hidden = false;
    if (focused) [...windows.children].find((button) => button.dataset.windowId === focused)?.focus();
  }

  function showList() {
    const previous = selected;
    selected = undefined;
    chooser.hidden = true;
    list.hidden = false;
    views.get(previous)?.button.focus();
  }

  function createTile(entry) {
    const tile = document.createElement("li");
    tile.dataset.id = entry.id;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "apps-launch";
    button.onclick = () => {
      if (view.windows?.length > 1) {
        showWindows({ id: entry.id, name: name.textContent, windows: view.windows });
        content.scrollTop = 0;
        back.focus();
      } else void useEntry(entry.id, "open");
    };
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
    pin.type = "button";
    pin.className = "apps-pin";
    pin.onclick = () => { if (pin.getAttribute("aria-disabled") !== "true") void useEntry(entry.id, "pin"); };
    tile.append(pin);
    const view = { tile, button, image, initial, name, source, pin };
    views.set(entry.id, view);
    visibleTiles.observe(tile);
    return view;
  }

  function render(value) {
    panel.dataset.material = value.material;
    panel.dataset.night = String(value.night);
    const title = document.getElementById("apps-title");
    title.hidden = !value.overflow;
    document.getElementById("apps-tabs").hidden = value.overflow;
    document.getElementById("apps-fixed").hidden = !value.overflow || !value.entries.some((entry) => entry.pinned);
    document.getElementById("apps-running-section").hidden = !value.overflow || !value.entries.some((entry) => !entry.pinned);
    if (value.overflow) {
      content.removeAttribute("role");
      content.setAttribute("aria-labelledby", title.id);
    }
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
    let fixedIndex = 0, runningIndex = 0;
    for (const entry of value.entries) {
      const view = views.get(entry.id) || createTile(entry);
      const { tile, button, name, source, pin, initial } = view;
      view.windows = entry.windows;
      name.textContent = entry.name;
      initial.textContent = Array.from(entry.name)[0] || "·";
      button.title = entry.source ? entry.name + " · " + entry.source : entry.name;
      const count = entry.windows?.length;
      source.textContent = count > 1 ? `${count} 个窗口` : count ? "运行中" : entry.frequent ? "近期常用"
        : names.get(entry.name) > 1 ? entry.source || "" : "";
      source.hidden = !source.textContent;
      pin.hidden = tab !== "desktop" && !entry.frequent;
      if (!pin.hidden) {
        pin.setAttribute("aria-disabled", String(entry.pinned));
        pin.title = entry.pinned ? "已固定到 Dock 和常用" : "固定到 Dock 和常用";
        pin.setAttribute("aria-label", pin.title + " · " + entry.name);
        pin.textContent = entry.pinned ? "✓" : "+";
      }
      const isRunning = value.overflow && !entry.pinned;
      const target = isRunning ? runningItems : items;
      const index = isRunning ? runningIndex++ : fixedIndex++;
      if (target.children[index] !== tile) target.insertBefore(tile, target.children[index] || null);
    }
    if (selected) {
      const current = value.entries.find((entry) => entry.id === selected);
      if (current?.windows?.length) showWindows(current);
      else showList();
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
      const empty = value.overflow ? "暂无应用" : tab === "desktop" ? "桌面上暂无快捷方式"
        : "近期使用的应用会显示在这里，也可从「桌面」手动固定。";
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
    if (event.key !== "Escape") return;
    if (selected) showList();
    else void api.hideApps().catch(() => {});
  });
  back.onclick = showList;
  tabs.common.focus();
  void refresh();
  setInterval(refresh, 1800);
})();
