(() => {
  const api = window.tangliDock;
  const $ = (id) => document.getElementById(id);
  const inputs = ["layout", "edge", "displayId", "iconSize", "opacity", "magnify", "hoverPreview", "showTrayInCoexist", "followPond"];
  const modes = document.querySelectorAll('input[name="visibilityMode"]');
  const glassSample = document.querySelector('[data-material="frosted"] > .sample');
  let state;
  let available = [];
  let categoriesDirty = false;
  let statuses = [];

  function status(text) {
    $("settings-status").textContent = text;
    $("settings-status").hidden = !text;
  }

  function renderDrives() {
    if (!state || categoriesDirty) return;
    const roots = new Map(available.map((drive) => [drive.root, drive.label]));
    for (const root of state.settings.indexRoots) if (!roots.has(root)) roots.set(root, "暂不可用");
    $("drives").replaceChildren(...[...roots].map(([root, name]) => {
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = root;
      box.checked = state.settings.indexRoots.includes(root);
      box.onchange = () => { categoriesDirty = true; };
      const info = statuses.find((item) => item.root === root);
      const hint = info ? {
        idle: " · 搜索时启动", ready: ` · ${info.count.toLocaleString()} 项`, scanning: " · 扫描中", paused: " · 内存不足，已暂停扫描", offline: " · 暂不可用",
      }[info.state] || "" : "";
      label.append(box, ` ${root} ${name}${hint}`);
      return label;
    }));
    if (!roots.size) $("drives").textContent = "暂无可用本地盘符";
  }

  function render(value) {
    if (!value?.settings || (state && value.revision < state.revision)) return;
    state = value;
    const s = value.settings;
    $("enabled").checked = s.enabled;
    const frosted = s.material === "frosted";
    $("liquid-glass-help").hidden = s.material !== "liquid";
    $("opacity-label").textContent = frosted ? "玻璃透明度" : "底板不透明度";
    $("opacity").min = frosted ? 0 : 35;
    glassSample.style.setProperty("--glass-transparency", s.glassTransparency / 100);
    for (const option of document.querySelectorAll("button[data-material]")) {
      option.setAttribute("aria-pressed", String(option.dataset.material === s.material));
    }
    const automatic = new Option("主显示器", "");
    $("displayId").replaceChildren(automatic, ...value.displays.map((d) => new Option(d.name, d.id)));
    for (const key of inputs) {
      const input = $(key);
      if (input.type === "checkbox") input.checked = s[key];
      else if (key === "opacity" && frosted) input.value = s.glassTransparency;
      else input.value = s[key] == null ? "" : String(s[key]);
    }
    for (const mode of modes) mode.checked = mode.value === value.visibilityMode;
    $("displayId").value ||= "";
    $("size-readout").textContent = s.iconSize + " px";
    $("opacity-readout").textContent = $("opacity").value + "%";
    $("opacity").disabled = !["frosted", "lotus"].includes(s.material);
    for (const key of ["layout", "edge", "displayId", "iconSize"]) $(key).disabled = value.takeover || value.takingOver;
    if (value.takeover || value.takingOver) $("displayId").value = "";
    $("shortcut").textContent = value.shortcut ? "全局搜索 Ctrl+Alt+K" : "全局搜索快捷键被占用，可从 Dock 或托盘打开。";
    $("takeover-status").textContent = value.takeover
      ? "各屏的 Windows 任务栏和桌面图标已隐藏，Dock 跟随主显示器。按 Ctrl+Alt+Shift+T 退出接管。"
      : "接管会隐藏各屏的 Windows 任务栏和所有桌面图标，Dock 只显示在主显示器。退出接管后恢复原显示状态。";
    $("takeover").textContent = value.takingOver ? "正在接管…" : value.takeover ? "恢复 Windows 任务栏" : "接管任务栏";
    $("takeover").disabled = value.takingOver || (!value.takeover && !s.enabled);
    renderDrives();
  }

  function update(promise, text) {
    return Promise.resolve(promise).then((value) => {
      render(value);
      if (text) status(text);
    }).catch((error) => {
      status(error.message.replace(/^Error invoking remote method 'tangli:dock:[^']+': Error: /, ""));
      if (state) render(state);
    });
  }

  document.querySelectorAll("button[data-material]").forEach((button) => {
    button.onclick = () => update(api.save({ material: button.dataset.material }));
  });
  document.querySelectorAll("button[data-pick]").forEach((button) => {
    button.onclick = () => update(api.choose(button.dataset.pick));
  });
  for (const key of inputs) {
    const input = $(key);
    input.onchange = () => {
      const value = input.type === "checkbox" ? input.checked
        : input.type === "range" ? Number(input.value)
          : key === "displayId" ? input.value ? Number(input.value) : null : input.value;
      const setting = key === "opacity" && state?.settings.material === "frosted" ? "glassTransparency" : key;
      update(api.save({ [setting]: value }));
    };
  }
  for (const mode of modes) mode.onchange = () => {
    if (mode.checked) update(api.save({ visibilityMode: mode.value }));
  };
  $("iconSize").oninput = () => { $("size-readout").textContent = $("iconSize").value + " px"; };
  $("opacity").oninput = () => {
    const { value } = $("opacity");
    $("opacity-readout").textContent = value + "%";
    if (state?.settings.material === "frosted") glassSample.style.setProperty("--glass-transparency", Number(value) / 100);
  };
  $("enabled").onchange = () => update(api.enabled($("enabled").checked));
  $("takeover").onclick = () => {
    if (!state) return;
    if (!state.takeover && !window.confirm("让塘里 Dock 接管任务栏？可随时在这里恢复，也可按 Ctrl+Alt+Shift+T。")) return;
    status("");
    update(api.takeover(!state.takeover));
  };
  $("save-index").onclick = () => {
    const roots = [...$("drives").querySelectorAll("input:checked")].map((input) => input.value);
    categoriesDirty = false;
    update(api.setIndex(roots), "已应用搜索范围");
  };
  api.onSettings(render);
  api.onIndex((value) => { statuses = value; renderDrives(); });
  api.onError(status);
  update(api.state());
  api.drives().then((value) => { available = value; renderDrives(); }).catch((error) => status(error.message));
  api.indexStatus().then((value) => { statuses = value; renderDrives(); }).catch(() => {});
})();
