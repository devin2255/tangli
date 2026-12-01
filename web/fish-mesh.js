// Batch the warped bodies into one transparent surface before Canvas2D
// composites fins, bodies and highlights in pond depth order.
window.PondFishMesh = (() => {
  "use strict";
  const extent = 208, left = -110, top = -104, maxStrips = 22;
  const joints = new Float64Array((maxStrips + 1) * 4);
  const vertices = new Float32Array((maxStrips + 1) * 8);
  let renderer;
  function initialize() {
    if (typeof OffscreenCanvas === "undefined") return null;
    const canvas = new OffscreenCanvas(1, 1);
    const gl = canvas.getContext("webgl", { alpha: true, depth: false, stencil: false,
      antialias: false, premultipliedAlpha: true, failIfMajorPerformanceCaveat: true });
    if (!gl) return null;
    canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => { renderer = undefined; });
    const program = gl.createProgram();
    function attach(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      gl.attachShader(program, shader); gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER, "attribute vec2 xy,uv; varying vec2 tex; void main(){tex=uv;gl_Position=vec4(xy,0.,1.);}");
    attach(gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 tex; uniform sampler2D sprite; void main(){gl_FragColor=texture2D(sprite,tex);}");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); return null; }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
    for (const [name, offset] of [["xy", 0], ["uv", 8]]) {
      const attr = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(attr); gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 16, offset);
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return { gl, canvas, textures: new WeakMap(), bitmap: null, tile: 0, columns: 0 };
  }

  function bindSprite(r, image) {
    const { gl, textures } = r;
    let texture = textures.get(image);
    if (texture) { gl.bindTexture(gl.TEXTURE_2D, texture); return; }
    texture = gl.createTexture(); textures.set(image, texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }

  function renderAtlas(fishes, scale, strips, bounds) {
    if (renderer?.bitmap) {
      renderer.bitmap.close();
      renderer.bitmap = null;
    }
    if (!fishes.length) return false;
    if (renderer === undefined) renderer = initialize();
    if (!renderer || renderer.gl.isContextLost()) return false;
    const r = renderer, { gl, canvas } = r;
    const columns = Math.ceil(Math.sqrt(fishes.length)), rows = Math.ceil(fishes.length / columns);
    let largest = 0;
    for (const f of fishes) largest = Math.max(largest, f.scale);
    // The entire school shares one target. Quantize its size to avoid
    // reallocating on minor resize events and cap total pixels on large ponds.
    const budget = Math.floor(Math.sqrt(2 * 1024 * 1024 / (columns * rows)) / 8) * 8;
    const tile = Math.max(8, Math.min(256, budget, Math.ceil(extent * scale * largest / 8) * 8));
    if (canvas.width !== columns * tile) canvas.width = columns * tile;
    if (canvas.height !== rows * tile) canvas.height = rows * tile;
    r.tile = tile; r.columns = columns;
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (let slot = 0; slot < fishes.length; slot++) {
      const f = fishes[slot];
      if (!f.sprite || !f.motion) { f.meshSlot = -1; continue; }
      f.meshSlot = slot;
      PondFishMotion.spine(f.motion, f.species, bounds, strips, joints);
      for (let i = 0; i <= strips; i++) {
        const j = i * 4, angle = joints[j + 2], half = bounds.hh * joints[j + 3];
        const nx = -Math.sin(angle) * half, ny = Math.cos(angle) * half;
        for (let side = 0; side <= 1; side++) {
          const sign = side * 2 - 1, at = i * 8 + side * 4;
          vertices[at] = (joints[j] + nx * sign - left) * 2 / extent - 1;
          vertices[at + 1] = 1 - (joints[j + 1] + ny * sign - top) * 2 / extent;
          vertices[at + 2] = i / strips; vertices[at + 3] = side;
        }
      }
      gl.viewport((slot % columns) * tile, (rows - 1 - Math.floor(slot / columns)) * tile, tile, tile);
      bindSprite(r, f.sprite);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, (strips + 1) * 2);
    }
    if (gl.isContextLost()) return false;
    // Snapshot only once. Sampling a live WebGL canvas separately for
    // every fish forces repeated cross-context synchronization on Windows.
    r.bitmap = canvas.transferToImageBitmap();
    return true;
  }

  function draw(ctx, slot) {
    const { bitmap, tile, columns } = renderer;
    ctx.drawImage(bitmap, (slot % columns) * tile, Math.floor(slot / columns) * tile, tile, tile,
      left, top, extent, extent);
  }
  function prepare(fishes, scale, strips, bounds) {
    try {
      return renderAtlas(fishes, scale, strips, bounds);
    } catch (error) {
      // A driver can refuse a surface allocation or lose its context
      // during the bitmap transfer. Keep animating on the 2D renderer.
      if (!(error instanceof DOMException)) throw error;
      renderer?.bitmap?.close();
      renderer = null;
      return false;
    }
  }
  return { prepare, draw };
})();
