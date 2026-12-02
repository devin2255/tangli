const path = require("node:path");

const defaults = Object.freeze({
  enabled: false,
  material: "frosted",
  layout: "floating",
  edge: "bottom",
  displayId: null,
  opacity: 78,
  iconSize: 40,
  magnify: false,
  visibilityMode: null,
  hoverPreview: true,
  showTrayInCoexist: false,
  followPond: false,
  pins: [],
  indexRoots: [],
});

function pathKey(value) {
  return path.win32.normalize(value).toLowerCase();
}

function normalizePin(value) {
  if (!value || typeof value !== "object") return null;
  const type = value.type === "app" ? "app" : "path";
  const target = typeof value.target === "string" ? value.target.trim() : "";
  if (!target || target.length > 32767 || target.includes("\0")) return null;
  if (type === "path" && !/^(?:[a-z]:[\\/]|\\\\[^\\.?])/i.test(target)) return null;
  if (type === "app") {
    const simple = /^[\p{L}\p{N}_.!{}+@ -]+$/u.test(target);
    const knownFolder = /^\{[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\}(?:\\[^\\/:*?"<>|\x00-\x1f]+)+$/i.test(target);
    if ((!simple && !knownFolder) || target.split("\\").some((part) => part === "." || part === "..")) return null;
  }
  return {
    id: `${type}:${type === "path" ? pathKey(target) : target.toLowerCase()}`,
    type,
    target,
    name: typeof value.name === "string" && value.name.trim()
      ? value.name.trim().slice(0, 200)
      : type === "path" ? path.win32.basename(target) || target : target,
  };
}

function normalizeSettings(value = {}) {
  if (!value || typeof value !== "object") value = {};
  const choose = (key, choices) => choices.includes(value[key]) ? value[key] : defaults[key];
  const number = (key, min, max) => Number.isFinite(value[key])
    ? Math.max(min, Math.min(max, Math.round(value[key]))) : defaults[key];
  const pins = new Map();
  for (const item of Array.isArray(value.pins) ? value.pins : []) {
    const pin = normalizePin(item);
    if (pin && !pins.has(pin.id) && pins.size < 150) pins.set(pin.id, pin);
  }
  const roots = (Array.isArray(value.indexRoots) ? value.indexRoots : [])
    .filter((root) => typeof root === "string" && /^[a-z]:\\$/i.test(root))
    .map((root) => root.toUpperCase());
  const opacity = number("opacity", 35, 100);
  return {
    enabled: value.enabled === true,
    material: choose("material", ["frosted", "liquid", "transparent", "solid", "lotus"]),
    layout: choose("layout", ["floating", "full"]),
    edge: choose("edge", ["bottom", "left", "right"]),
    displayId: Number.isSafeInteger(value.displayId) ? value.displayId : null,
    opacity,
    // Older profiles share the plate opacity between Lotus and Frosted.
    glassTransparency: Number.isFinite(value.glassTransparency) ? number("glassTransparency", 0, 100)
      : Math.round((100 - opacity) * 100 / 65),
    iconSize: number("iconSize", 28, 56),
    magnify: value.magnify === true,
    visibilityMode: choose("visibilityMode", ["always", "auto", "smart"]) ?? (value.autohide === true ? "auto" : null),
    hoverPreview: value.hoverPreview !== false,
    showTrayInCoexist: value.showTrayInCoexist === true,
    followPond: value.followPond === true,
    takeover: value.takeover === true,
    pins: [...pins.values()],
    indexRoots: [...new Set(roots)].sort(),
  };
}

function dockVisibilityMode(settings, takeover) {
  return settings.visibilityMode ?? (takeover ? "smart" : "always");
}

function dockGeometry(display, settings, appCount, takeover = false) {
  const area = takeover ? display.bounds : display.workArea;
  const edge = settings.edge;
  const full = settings.layout === "full";
  const vertical = edge !== "bottom";
  const gap = full ? 0 : 7;
  const iconThickness = Math.ceil((settings.iconSize - 4) * 1.5) + 4;
  const thickness = Math.max(settings.iconSize + 20, settings.magnify ? iconThickness : 0);
  const room = (vertical ? area.height : area.width) - gap * 2;
  const showTray = takeover || settings.showTrayInCoexist === true;
  const utilities = 3 + Number(takeover) + Number(showTray);
  const magnifySpace = settings.magnify && appCount > 0 ? 24 : 0;
  const content = appCount * (settings.iconSize + 9) + utilities * (settings.iconSize + 2) + 42 + magnifySpace;
  const spare = room - content;
  const ornamentSpace = settings.material !== "lotus" ? 0 : spare >= 64 ? 64 : spare >= 36 ? 36 : 0;
  const desired = content + ornamentSpace;
  const length = Math.max(1, full ? room : Math.min(room, Math.max(180, desired)));
  const width = vertical ? thickness : length;
  const height = vertical ? length : thickness;
  return {
    edge, full, thickness, vertical, ornamentSpace, showStart: takeover, showTray,
    liquidRadius: settings.material === "liquid" ? Math.min(19, Math.floor(Math.min(width, height) / 2)) : 0,
    bounds: {
      x: vertical ? edge === "left" ? area.x + gap : area.x + area.width - width - gap
        : area.x + Math.floor((area.width - width) / 2),
      y: vertical ? area.y + Math.floor((area.height - height) / 2)
        : area.y + area.height - height - gap,
      width, height,
    },
  };
}

function dockPointerZone(display, geometry, pointer, useWorkEdge = true) {
  const { x, y, width, height } = display.bounds;
  if (pointer.x < x || pointer.x >= x + width || pointer.y < y || pointer.y >= y + height) return null;
  const { bounds, edge } = geometry;
  const horizontal = edge === "bottom";
  const distance = (area) => horizontal ? area.y + area.height - 1 - pointer.y
    : edge === "right" ? area.x + area.width - 1 - pointer.x : pointer.x - area.x;
  const along = horizontal ? pointer.x - bounds.x : pointer.y - bounds.y;
  const span = horizontal ? bounds.width : bounds.height;
  const physical = distance(display.bounds);
  const work = distance(display.workArea);
  // Windows can reserve space for its own taskbar between the edge and our Dock.
  if (physical <= 6 || (useWorkEdge && along >= 0 && along < span && work >= 0 && work <= 6)) return "edge";
  const depth = horizontal ? y + height - bounds.y
    : edge === "right" ? x + width - bounds.x : bounds.x + bounds.width - x;
  return along >= -5 && along < span + 5 && physical <= depth + 4 ? "dock" : null;
}

function groupWindows(windows, pins) {
  const matches = new Map();
  for (const pin of pins) {
    if (pin.appKey && !matches.has(pin.appKey)) matches.set(pin.appKey, pin.id);
  }
  const groups = new Map();
  for (const win of windows) {
    const key = matches.get(win.appKey) || win.appKey;
    if (!groups.has(key)) {
      groups.set(key, { id: key, appKey: win.appKey, name: win.name, path: win.path, appId: win.appId, windows: [] });
    }
    groups.get(key).windows.push(win);
  }
  return [...groups.values()];
}

function anchoredPanelBounds(dock, anchor, area, edge, preferredWidth, preferredHeight) {
  const gap = 8;
  const across = edge === "left" ? area.x + area.width - dock.x - dock.width - gap
    : edge === "right" ? dock.x - area.x - gap : area.width;
  const above = edge === "bottom" ? dock.y - area.y - gap : area.height;
  const width = Math.max(1, Math.min(preferredWidth, area.width, across));
  const height = Math.max(1, Math.min(preferredHeight, area.height, above));
  const centerX = dock.x + anchor.x + anchor.width / 2;
  const centerY = dock.y + anchor.y + anchor.height / 2;
  const x = edge === "left" ? dock.x + dock.width + gap : edge === "right" ? dock.x - width - gap : centerX - width / 2;
  const y = edge === "bottom" ? dock.y - height - gap : centerY - height / 2;
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))),
    width, height,
  };
}

module.exports = { defaults, normalizePin, normalizeSettings, pathKey, dockVisibilityMode, dockGeometry, dockPointerZone, groupWindows, anchoredPanelBounds };
