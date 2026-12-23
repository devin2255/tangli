import { buffer } from "./math.js";
import { cols, rows, step } from "./body.js";
import { canvasRenderer } from "./canvas.js";
import { eggMesh } from "./shell.js";
import { SCREEN_VERTEX, POND_FRAGMENT, EGG_VERTEX, EGG_FRAGMENT } from "./shaders.js";

// The layered pond and the shell use the same unit: the horizontal egg radius.
export function createRenderer(canvas, leaf, print, coatings) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: true });
  if (!gl) return canvasRenderer(canvas, leaf, print, coatings);

  function program(vertex, fragment) {
    const id = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(id, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(id));
    gl.useProgram(id);
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(id, i);
      uniforms[name.replace("[0]", "")] = gl.getUniformLocation(id, name);
    }
    return { id, u: uniforms };
  }
  const pond = program(SCREEN_VERTEX, POND_FRAGMENT);
  const empty = gl.createVertexArray();
  const maps = Array.from({ length: 4 }, () => gl.createTexture());
  function texture(i, img) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, maps[i]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, i === 2 ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (i !== 2) gl.generateMipmap(gl.TEXTURE_2D);
  }
  texture(1, leaf);
  texture(2, new ImageData(1, 1));

  gl.useProgram(pond.id);
  gl.uniform1i(pond.u.backdrop, 0);
  gl.uniform1i(pond.u.padMap, 1);
  gl.uniform1i(pond.u.fishMap, 2);
  const drawShell = coatings ? coatings.waxRenderer(gl, program) : eggRenderer(gl, program, texture, print);
  function common(target, f) {
    gl.useProgram(target.id);
    const u = target.u;
    gl.uniform2f(u.size, canvas.width, canvas.height);
    gl.uniform3f(u.anchor, f.x * f.dpr, f.y * f.dpr, f.r * f.dpr);
    gl.uniform1f(u.time, f.clock);
    if (u.stress) gl.uniform4f(u.stress, f.damage, f.press, f.age, f.body?.inflation ?? 1);
    return u;
  }
  function draw(f) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    if (f.age >= 0 && f.release < 1) texture(2, f.fishImage);
    const pondU = common(pond, f);
    gl.uniform1i(pondU.shape, f.shape === "lotus" ? 2 : f.shape === "pod" ? 1 : 0);
    gl.uniform4fv(pondU.leaf, f.leaf);
    gl.uniform3f(pondU.bubble, f.bx, f.by, f.release);
    gl.uniform3f(pondU.look, f.fishX, f.fishY, f.angle);
    gl.uniform1f(pondU.fishWidth, f.width);
    gl.uniform4fv(pondU.waves, f.waves);
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthFunc(gl.LESS);
    drawShell(f, common);
  }
  return {
    draw,
    resize: (img) => texture(0, img),
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}

function eggRenderer(gl, program, texture, print) {
  const shell = program(EGG_VERTEX, EGG_FRAGMENT);
  const vao = gl.createVertexArray();
  const mesh = eggMesh();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  for (const [i, size, start] of [
    [0, 3, 0],
    [1, 3, 3],
    [2, 4, 6],
  ]) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 40, start * 4);
  }
  gl.bindVertexArray(null);
  texture(3, print);
  gl.useProgram(shell.id);
  gl.uniform1i(shell.u.printMap, 3);
  // The same elastic surface drives all wax fragments, including both sides
  // of every seam. Upload only the small displacement field when it changes.
  const deformation = gl.createTexture();
  gl.activeTexture(gl.TEXTURE4);
  gl.bindTexture(gl.TEXTURE_2D, deformation);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, cols, rows);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(shell.u.deformation, 4);
  gl.uniform2f(shell.u.toUV, 1 / (cols * step), 1 / (rows * step));
  let revision = -1;
  return function drawEgg(f, common) {
    if (f.age < 2.06 && f.release === 0) {
      gl.enable(gl.DEPTH_TEST);
      const eggU = common(shell, f);
      gl.uniform2fv(eggU.tilt, f.tilt);
      if (revision !== f.body.revision) {
        gl.activeTexture(gl.TEXTURE4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.FLOAT, f.body.grid);
        revision = f.body.revision;
      }
      gl.uniform1f(eggU.seed, f.seed);
      gl.bindVertexArray(vao);
      if (f.damage > 0.01 && f.age < 0.085) {
        gl.uniform1i(eggU.filling, 1);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 10);
      }
      gl.uniform1i(eggU.filling, 0);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 10);
    }
  };
}

export function pondImage(art, w, h) {
  const image = buffer(w, h);
  const g = image.getContext("2d");
  const ratio = w / h,
    original = art.width / art.height;
  g.imageSmoothingQuality = "high";
  if (ratio >= 1.34) {
    const height = Math.max(h, w / original);
    g.drawImage(art, 0, (h - height) / 2, w, height);
  } else {
    // Compose the side banks independently so both lotus blossoms frame a tall phone.
    g.drawImage(art, art.width * 0.385, 0, art.width * 0.31, art.height, 0, 0, w, h);
    const size = Math.min(w * 1.47, h * 1.84);
    const height = size / original;
    for (const right of [false, true]) {
      const bank = buffer(w, h),
        ctx = bank.getContext("2d");
      const x = right ? w - size * 0.89 : -0.125 * size;
      const y = right ? 0 : h - height * 0.938;
      ctx.drawImage(art, x, y, size, height);
      ctx.globalCompositeOperation = "destination-in";
      const grad = right ? ctx.createLinearGradient(w, 0, 0, 0) : ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0.226, "black");
      grad.addColorStop(0.468, "transparent");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      const edges = right
        ? ctx.createLinearGradient(0, y + height * 0.65, 0, y + height)
        : ctx.createLinearGradient(0, y + height * 0.35, 0, y);
      edges.addColorStop(0, "black");
      edges.addColorStop(1, "transparent");
      ctx.fillStyle = edges;
      ctx.fillRect(0, 0, w, h);
      g.drawImage(bank, 0, 0);
    }
  }
  return image;
}
