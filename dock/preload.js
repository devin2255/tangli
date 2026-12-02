const { contextBridge, ipcRenderer, webUtils } = require("electron");
const prefix = "tangli:dock:";
const call = (name) => (...args) => ipcRenderer.invoke(prefix + name, ...args);
const receive = (name) => (fn) => ipcRenderer.on(prefix + name, (_event, value) => fn(value));

contextBridge.exposeInMainWorld("tangliDock", {
  state: call("get"), enabled: call("enabled"), save: call("save"), takeover: call("takeover"),
  choose: call("pick"), reorder: call("reorder"), shape: call("shape"),
  item: call("item"), preview: call("preview"), context: call("context"), command: call("command"),
  drop: (files) => call("drop")(files.map((file) => webUtils.getPathForFile(file)).filter(Boolean)),
  query: call("query"), searchAction: call("search-action"), hideSearch: call("search-hide"),
  openSettings: call("search-settings"), drives: call("drives"), setIndex: call("index"), indexStatus: call("index-status"),
  connectBar: call("bar-connect"), readyBar: call("bar-ready"),
  toggleTray: call("tray-toggle"), traySnapshot: call("tray-snapshot"), trayAction: call("tray-action"), hideTray: call("tray-hide"),
  systemState: call("system-state"), systemAction: call("system-action"), hideSystem: call("system-hide"),
  volumeState: call("volume-get"), setVolume: call("volume-set"), hideVolume: call("volume-hide"),
  toggleApps: call("apps-toggle"), appsSnapshot: call("apps-snapshot"), appsIcons: call("apps-icons"),
  appsAction: call("apps-action"), hideApps: call("apps-hide"),
  onBar: receive("bar"), onSettings: receive("settings"), onIndex: receive("index"),
  onTrayOpen: receive("tray-open"), onAppsOpen: receive("apps-open"),
  onSystemOpen: receive("system-open"),
  onError: receive("error"), onFocus: receive("focus"),
});
