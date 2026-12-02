(() => {
  const api = window.tangliDock;
  const panel = document.getElementById("system-panel");

  api.systemState().then(({ takeover, material, night }) => {
    panel.dataset.material = material;
    panel.dataset.night = String(night);
    panel.querySelector('[data-action="restore-taskbar"]').hidden = !takeover;
  }).catch(() => {});
  panel.addEventListener("click", (event) => {
    const action = event.target.closest("button[data-action]")?.dataset.action;
    if (action) void api.systemAction(action).catch(() => {});
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") void api.hideSystem().catch(() => {});
  });
})();
