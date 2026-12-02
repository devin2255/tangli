(() => {
  const api = window.tangliDock;
  const panel = document.getElementById("volume-panel");
  const slider = document.getElementById("volume-level");
  const mute = document.getElementById("volume-mute");
  const readout = document.getElementById("volume-value");
  const status = document.getElementById("volume-status");
  let state, pending, busy = false;

  function drawMute(muted) {
    mute.setAttribute("aria-pressed", String(muted));
    mute.textContent = muted ? "取消静音" : "静音";
  }

  function render(value) {
    state = value;
    panel.dataset.material = value.material;
    panel.dataset.night = String(value.night);
    slider.disabled = mute.disabled = !value.available;
    const next = pending?.endpoint === value.endpoint ? pending : undefined;
    if (value.available) slider.value = next?.level ?? value.level;
    readout.textContent = value.available ? slider.value + "%" : "—";
    drawMute(next?.muted ?? value.muted ?? false);
    status.textContent = value.available ? "" : "未检测到音频输出设备";
  }

  async function update() {
    if (busy) return;
    busy = true;
    const change = pending;
    pending = undefined;
    try {
      render(await (change ? api.setVolume(change) : api.volumeState()));
    } catch {
      status.textContent = change ? "暂时无法调整音量" : "暂时无法读取系统音量";
    } finally {
      busy = false;
      if (pending) void update();
    }
  }

  function queue(change) {
    if (!state?.available) return;
    pending = { ...(pending?.endpoint === state.endpoint ? pending : undefined), ...change, endpoint: state.endpoint };
    void update();
  }

  slider.oninput = () => {
    readout.textContent = slider.value + "%";
    queue({ level: Number(slider.value) });
  };
  mute.onclick = () => {
    const muted = mute.getAttribute("aria-pressed") !== "true";
    drawMute(muted);
    queue({ muted });
  };
  const close = () => void api.hideVolume().catch(() => {});
  document.getElementById("volume-close").onclick = close;
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") close(); });
  void update();
  setInterval(update, 750);
})();
