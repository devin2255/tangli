(() => {
  const api = window.tangliDock;
  const panel = document.getElementById("tray-panel");
  const items = document.getElementById("tray-items");
  const status = document.getElementById("tray-status");
  const buttons = new Map();
  let reading = false, acting = false, problem = "";

  async function invoke(entry, context, button) {
    if (acting) return;
    acting = true;
    try {
      const rect = button.getBoundingClientRect();
      await api.trayAction(entry.id, context, rect.x + rect.width / 2, rect.y + rect.height / 2);
    } catch (error) {
      problem = String(error.message).replace(/^Error invoking remote method '[^']+': Error: /, "");
      status.textContent = problem;
    } finally { acting = false; }
  }

  function render(value) {
    panel.dataset.material = value.material || "";
    panel.dataset.night = String(!!value.night);
    const next = new Set(value.entries.map((entry) => entry.id));
    for (const [id, view] of buttons) {
      if (!next.has(id)) { view.button.remove(); buttons.delete(id); }
    }
    for (const [index, entry] of value.entries.entries()) {
      let view = buttons.get(entry.id);
      if (!view) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.id = entry.id;
        const image = document.createElement("img");
        image.alt = "";
        const initial = document.createElement("span");
        initial.setAttribute("aria-hidden", "true");
        button.append(image, initial);
        button.onclick = () => invoke(entry, false, button);
        button.oncontextmenu = (event) => { event.preventDefault(); invoke(entry, true, button); };
        buttons.set(entry.id, view = { button, image, initial, icon: "" });
      }
      const { button, image, initial } = view;
      button.title = entry.name;
      button.setAttribute("aria-label", entry.name);
      if (view.icon !== entry.icon) {
        view.icon = entry.icon;
        if (entry.icon) image.src = "data:image/png;base64," + entry.icon;
        else image.removeAttribute("src");
      }
      image.hidden = !entry.icon;
      initial.hidden = !!entry.icon;
      initial.textContent = Array.from(entry.name)[0] || "·";
      if (items.children[index] !== button) items.insertBefore(button, items.children[index] || null);
    }
    status.textContent = problem || (value.partial ? "系统尚未提供全部隐藏图标" : value.entries.length ? "" : "暂无后台应用");
  }

  async function refresh(manual = false) {
    if (reading || acting) return;
    if (manual) problem = "";
    reading = true;
    try { render(await api.traySnapshot()); }
    catch (error) { status.textContent = String(error.message).replace(/^Error invoking remote method '[^']+': Error: /, ""); }
    finally { reading = false; }
  }

  document.getElementById("tray-refresh").onclick = () => void refresh(true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void api.hideTray();
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      if (!items.contains(document.activeElement)) return;
      event.preventDefault();
      document.activeElement.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    }
  });
  void refresh();
  setInterval(refresh, 1800);
})();
