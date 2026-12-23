// Only fixed markup lives here. All gift fields are assigned with textContent.
export function dialog() {
  const stage = document.createElement("dialog");
  stage.id = "lucky-egg";
  stage.className = "busy";
  stage.dataset.mode = "egg";
  stage.setAttribute("aria-labelledby", "egg-name");
  stage.innerHTML = `
  <canvas id="scene" aria-hidden="true"></canvas><canvas id="spark" aria-hidden="true"></canvas><div class="shade"></div>
  <header>
    <div class="brand">
      <svg viewBox="0 0 44 44" aria-hidden="true"><g fill="none" stroke="#fff6d6" stroke-linecap="round"><path d="M36 11A18 18 0 1 0 39.8 24" stroke-width="1.65"/><path d="M12 31Q23 26 30 30M15 34Q23 31 28 33" stroke-width="1.6"/></g><path fill="#fff6d6" fill-rule="evenodd" d="M9 26Q10 16 15 17C19 15 19 11 22 10L22 14Q32 9 34 15Q34 21 23 22Q20 26 16 26L18 22Q13 21 9 26M29 14.8a1.4 1.4 0 1 0 .1 .1"/><circle cx="38" cy="18" r="1.8" fill="#ffd28c"/></svg>
      塘里
    </div>
    <div class="tools">
      <button id="egg-card">查看鱼卡</button>
      <button id="egg-reset" aria-label="重新开始" title="重新开始"><svg viewBox="0 0 24 24"><path d="M3.5 4v6h6M4 10a8.4 8.4 0 1 1 1 6.8"/></svg></button>
      <button id="egg-audio" aria-label="音效" aria-pressed="true" title="关闭音效"><svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 4V5L7 9Z"/><path class="on" d="M15.6 8.6a5 5 0 0 1 0 6.8M18 5.4a9 9 0 0 1 0 13.2"/><path class="off" d="m16 10 5 5m-5 0 5-5"/></svg></button>
    </div>
  </header>
  <div class="intro" aria-live="polite">
    <h1><span id="egg-name">一捏有鱼</span><span class="seal" aria-hidden="true">福</span></h1>
    <p id="story">有人送你一颗好运蛋</p>
  </div>
  <div id="controls">
    <div id="progress" aria-hidden="true" hidden></div>
    <button id="cta" autofocus>
      <svg id="press" viewBox="0 0 26 26"><path d="M6 11a6.7 6.7 0 1 1 12-.25M10.6 15.1V7.7a1.62 1.62 0 0 1 3.24 0V13c.56-1.6 3.25-1.3 3.25.64.6-1.26 3.04-.96 3.04 1.1.8-1 2.87-.35 2.58 1.9l-.58 4c-.46 2.25-2 3.48-4.16 3.48h-4.2c-1.6 0-2.77-.78-4.11-2.43l-4.04-5.33c-1.3-1.86.46-3.58 2.14-2.46l2.84 2.39Z"/></svg>
      <svg id="pondIcon" viewBox="0 0 24 24"><path d="M9 7c0-1.8 3-5.5 3-5.5s3 3.7 3 5.5a3 3 0 0 1-6 0ZM6 12c-6 3 18 3 12 0M5 10c-10 5 1 10 7 10s17-5 7-10"/></svg>
      <svg id="refresh" viewBox="0 0 24 24"><path d="M3.5 4v6h6M4 10a8.4 8.4 0 1 1 1 6.8"/></svg>
      <span id="verb">长按直接捏开</span>
    </button>
    <p id="hint" role="status">从边缘往里揉几次，或用两指反复捏合</p>
    <div id="egg-links" hidden>
      <button id="egg-copy">复制收鱼链接</button>
      <a id="egg-download" target="_blank" rel="noopener noreferrer">下载塘里 · Windows</a>
    </div>
    <button id="egg-cancel" hidden>暂不收下</button>
  </div>
  <div id="loading" role="status">正在准备好运蛋…</div>`;
  return stage;
}
