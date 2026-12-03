const { contextBridge, ipcRenderer } = require("electron");

// Only the visible pond controls need exclusive desktop mouse input.
// Report normalized rectangles so the main process can map each monitor's DPI.
let stopDeskRegions;
ipcRenderer.on("wallpaper:track-controls", (_event, enabled) => {
  stopDeskRegions?.();
  stopDeskRegions = null;
  if (!enabled) return;
  const controls = document.querySelectorAll("#journal, #demo-menu, #menu, .overlay");
  let last = "";
  function report() {
    if (!innerWidth || !innerHeight) return;
    const regions = [];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) regions.push([r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight]);
    }
    const key = JSON.stringify(regions);
    if (key === last) return;
    last = key;
    ipcRenderer.send("wallpaper:control-regions", regions);
  }
  const resize = new ResizeObserver(report), mutations = new MutationObserver(report);
  for (const el of controls) {
    resize.observe(el);
    mutations.observe(el, { attributes: true });
  }
  window.addEventListener("resize", report);
  stopDeskRegions = () => {
    resize.disconnect(); mutations.disconnect();
    window.removeEventListener("resize", report);
  };
  report();
});

contextBridge.exposeInMainWorld("wallpaper", {
  toggle: () => ipcRenderer.invoke("wallpaper:toggle"),
  state: () => ipcRenderer.invoke("wallpaper:state"),
  dockGlass: () => ipcRenderer.invoke("wallpaper:dock-glass"),
  onDockGlass: (cb) => ipcRenderer.on("wallpaper:dock-glass", (_event, value) => cb(value)),
  onNotice: (cb) => ipcRenderer.on("wallpaper:notice", (_event, message) => cb(message)),
  onChange: (cb) => {
    ipcRenderer.on("wallpaper-state", (_event, on) => cb(!!on));
  },
});

contextBridge.exposeInMainWorld("fishGifts", {
  pick: () => ipcRenderer.invoke("fish-gift:pick"),
  paste: () => ipcRenderer.invoke("fish-gift:paste"),
  preview: (data) => ipcRenderer.invoke("fish-gift:preview", data),
});

contextBridge.exposeInMainWorld("systemMusic", {
  state: () => ipcRenderer.invoke("music:state"),
  onChange: (cb) => ipcRenderer.on("system-music-state", (_event, value) => cb(value)),
  setRhythmEnabled: (enabled) => ipcRenderer.invoke("music:rhythm-enabled", !!enabled),
  onBeat: (cb) => ipcRenderer.on("system-music-beat", (_event, value) => cb(value)),
});

contextBridge.exposeInMainWorld("appUpdates", {
  check: () => ipcRenderer.invoke("update:check"),
});

contextBridge.exposeInMainWorld("scenePreview", {
  state: () => ipcRenderer.invoke("scene:preview-state"),
  set: (key, value) => ipcRenderer.send("scene:preview", key, value),
  onChange: (cb) => ipcRenderer.on("scene:preview", (_event, value) => cb(value)),
  hour: (value) => ipcRenderer.send("scene:hour", value),
});

contextBridge.exposeInMainWorld("desktopTools", {
  open: (action) => ipcRenderer.send("desktop-tools:open", action),
  editTask: () => ipcRenderer.invoke("journal:edit"),
});
