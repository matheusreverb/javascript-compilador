import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage } from "../src/compiler/page";
import { encodePng } from "../src/image/png";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

async function runExe(html: string, args: string[]): Promise<string[]> {
  const page = buildPage(html, ".", () => "");
  expect(page.dynamic).toBe(true);
  const dir = mkdtempSync(join(tmpdir(), "jsc-gl-"));
  const exe = join(dir, "gl.exe");
  writeFileSync(exe, compileLoadedPage(page).exe);
  const child = spawn(exe, [], { stdio: "ignore" });
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  try {
    const out = execFileSync("powershell", toolArgs([...args, "-SettleMs", "1200"]), { encoding: "utf8", timeout: 60000 })
      .trim()
      .split(/\r?\n/);
    expect(await exited).toBe(0);
    return out;
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

// fundo azul; triângulo vermelho cobrindo a metade inferior esquerda (x + y <= 0 no espaço de tela do WebGL)
const HTML = `<html><head><title>gl</title></head><body style="margin:0">
<canvas id="c" width="100" height="100"></canvas>
<script>
const gl = document.getElementById("c").getContext("webgl");
function fail(m) { document.title = "ERRO " + m; }
function main() {
  if (!gl) return fail("sem contexto");
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }");
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) return fail("vs: " + gl.getShaderInfoLog(vs));
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, "precision mediump float; uniform vec4 uColor; void main() { gl_FragColor = uColor; }");
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) return fail("fs: " + gl.getShaderInfoLog(fs));
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return fail("link: " + gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  const vb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1]), gl.STATIC_DRAW);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.uniform4f(gl.getUniformLocation(prog, "uColor"), 1, 0, 0, 1);

  gl.viewport(0, 0, 100, 100);
  gl.clearColor(0, 0, 1, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 0);
  const err = gl.getError();
  document.title = err === 0 ? "ok " + gl.drawingBufferWidth + "x" + gl.drawingBufferHeight : "erro GL " + err;
}
main();
</script></body></html>`;

// textura 2x2 de um PNG (vermelho, verde / azul, branco), desenhada em um quadrado com atributos intercalados (posição + uv)
const TEX = encodePng({
  width: 2,
  height: 2,
  rgba: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255),
});
const TEX_HTML = `<html><head><title>gl</title></head><body style="margin:0">
<img id="t" style="display:none" src="data:image/png;base64,${Buffer.from(TEX).toString("base64")}">
<canvas id="c" width="100" height="100"></canvas>
<script>
const gl = document.getElementById("c").getContext("webgl");
function sh(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const prog = gl.createProgram();
gl.attachShader(prog, sh(gl.VERTEX_SHADER, "attribute vec2 p; attribute vec2 t; varying vec2 uv; void main() { uv = t; gl_Position = vec4(p, 0.0, 1.0); }"));
gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 uv; uniform sampler2D tex; void main() { gl_FragColor = texture2D(tex, uv); }"));
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
gl.useProgram(prog);

const vb = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, vb);
// x, y, u, v
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0,  1, -1, 1, 0,  -1, 1, 0, 1,  1, 1, 1, 1]), gl.STATIC_DRAW);
const pl = gl.getAttribLocation(prog, "p");
const tl = gl.getAttribLocation(prog, "t");
gl.enableVertexAttribArray(pl);
gl.enableVertexAttribArray(tl);
gl.vertexAttribPointer(pl, 2, gl.FLOAT, false, 16, 0);
gl.vertexAttribPointer(tl, 2, gl.FLOAT, false, 16, 8);

const tex = gl.createTexture();
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, tex);
gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, document.getElementById("t"));
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
gl.uniform1i(gl.getUniformLocation(prog, "tex"), 0);

function draw(r, g, b) {
  gl.clearColor(r, g, b, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
draw(0, 0, 0);
document.title = gl.getError() === 0 ? "ok" : "erro GL " + gl.getError();
// depois de um tempo, escurece um pedaço: o canvas precisa ser redesenhado por um evento posterior
setTimeout(() => {
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, 0, 100, 10);
  gl.clearColor(0, 1, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  document.title = "depois";
}, 200);
</script></body></html>`;

describe("WebGL: detecção", () => {
  it("getContext traz o prelude do WebGL; sem ele a página não carrega o código de GL", () => {
    expect(buildPage(HTML, ".", () => "").js).toContain("__WebGL");
    const plain = buildPage(`<html><body><canvas id="c"></canvas></body></html>`, ".", () => "");
    expect(plain.dynamic).toBe(true);
    expect(plain.js).not.toContain("__WebGL");
  });
});

describe.runIf(process.platform === "win32" && !process.env["SKIP_GPU_TESTS"])("WebGL no .exe", () => {
  it("shaders, buffers, uniform e drawElements aparecem no canvas", async () => {
    const out = await runExe(HTML, ["-Pixels", ["20,50", "80,50", "50,80", "50,20", "120,50"].join(";")]);
    expect(out[0]).toBe("ok 100x100");
    expect(out.slice(1)).toEqual([
      "FF0000", // dentro do triângulo
      "0000FF", // fora (fundo azul do clear)
      "FF0000",
      "0000FF",
      "FFFFFF", // fora do canvas: o fundo da página
    ]);
  }, 60000);

  it("textura de PNG com flipY, atributos intercalados e redesenho por evento posterior", async () => {
    const out = await runExe(TEX_HTML, ["-Pixels", ["25,25", "75,25", "25,75", "75,75", "50,95", "10,96"].join(";")]);
    expect(out[0]).toBe("depois");
    expect(out.slice(1)).toEqual([
      "FF0000", // topo esquerdo: vermelho (a imagem sai em pé por causa do flipY)
      "00FF00",
      "0000FF",
      "FFFFFF",
      "00FF00", // faixa de baixo (scissor de 10 pixels) limpa de verde pelo setTimeout
      "00FF00",
    ]);
  }, 60000);
});
