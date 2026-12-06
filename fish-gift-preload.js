const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("fishCard", {
  load: () => ipcRenderer.invoke("fish-gift:load"),
  save: (sender, note) => ipcRenderer.invoke("fish-gift:save", sender, note),
  link: (sender, note, short) => ipcRenderer.invoke("fish-gift:link", sender, note, short === true),
  picture: (png) => ipcRenderer.invoke("fish-gift:picture", png),
  copy: () => ipcRenderer.invoke("fish-gift:copy"),
  reveal: () => ipcRenderer.invoke("fish-gift:reveal"),
  done: (accept) => ipcRenderer.send("fish-gift:done", accept),
});
