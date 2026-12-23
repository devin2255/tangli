const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("fishCard", {
  load: () => ipcRenderer.invoke("fish-gift:load"),
  save: (sender, note, shape) => ipcRenderer.invoke("fish-gift:save", sender, note, shape),
  link: (sender, note, short, shape) => ipcRenderer.invoke("fish-gift:link", sender, note, short === true, shape),
  picture: (png) => ipcRenderer.invoke("fish-gift:picture", png),
  copy: () => ipcRenderer.invoke("fish-gift:copy"),
  reveal: () => ipcRenderer.invoke("fish-gift:reveal"),
  done: (accept) => ipcRenderer.send("fish-gift:done", accept),
});
