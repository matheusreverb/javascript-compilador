import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage, compilePage } from "../src/compiler/compile";
import { buildPage, needsDynamicDom } from "../src/compiler/page";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

describe("detecção do modo dinâmico", () => {
  it("o que o modo estático já faz continua estático", () => {
    expect(needsDynamicDom(`document.getElementById("a").textContent = "x"; document.getElementById('b').onclick = f;`)).toBe(false);
    expect(needsDynamicDom(`document.getElementById("a").addEventListener("click", f); document.title = "t";`)).toBe(false);
  });
  it("DOM de verdade liga o mini navegador", () => {
    expect(needsDynamicDom(`document.querySelector(".x")`)).toBe(true);
    expect(needsDynamicDom(`const e = document.getElementById("a"); e.textContent = "x";`)).toBe(true);
    expect(needsDynamicDom(`el.classList.add("a")`)).toBe(true);
    expect(needsDynamicDom(`el.style.color = "red"`)).toBe(true);
    expect(needsDynamicDom(`document.getElementById(id).textContent = "x"`)).toBe(true);
  });
  it("compila a página de exemplo dinâmica sem avisos", () => {
    const { exe, warnings } = compilePage("examples/tarefas");
    expect(exe.length).toBeGreaterThan(100000);
    expect(warnings).toEqual([]);
  });
});

const HTML = `<html><head><title>Inicio</title><style>
  li.it { background: #00ff00; height: 20px; }
  #l { margin: 0; padding: 0; }
</style></head><body style="margin:0">
<button id="add" style="width:100px;height:30px;background:#ff0000">Add</button>
<ul id="l"></ul>
<script>
let n = 0;
const l = document.querySelector("#l");
document.getElementById("add").addEventListener("click", () => {
  n++;
  const li = document.createElement("li");
  li.className = "it";
  li.textContent = "item " + n;
  l.appendChild(li);
  const t = "n=" + l.children.length + ";c=" + document.querySelectorAll("li.it").length;
  document.title = t;
  setTimeout(() => { document.title = t + ";t"; }, 100);
});
</script></body></html>`;

describe.runIf(process.platform === "win32")("página dinâmica executando", () => {
  it.each([0, 2048])("cliques criam elementos, o layout é refeito e timers mexem no DOM (coletor: %i)", async (gc) => {
    const page = buildPage(HTML, ".", () => "");
    expect(page.dynamic).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jsc-dyn-"));
    const exe = join(dir, "dyn.exe");
    writeFileSync(exe, compileLoadedPage(page, { gcThreshold: gc }).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    try {
      // 3 cliques no botão: surgem 3 itens de 20px logo abaixo dele (y = 30..90)
      const clicks = ["10,10", "10,10", "10,10"].join(";");
      const pixels = ["300,40", "300,70", "300,89", "50,15"].join(";");
      const out = execFileSync("powershell", toolArgs(["-Clicks", clicks, "-Pixels", pixels, "-SettleMs", gc === 0 ? "600" : "3000"]), {
        encoding: "utf8",
        timeout: 60000,
      })
        .trim()
        .split(/\r?\n/);
      expect(out[0]).toBe("n=3;c=3;t");
      expect(out.slice(1)).toEqual(["00FF00", "00FF00", "00FF00", "FF0000"]);
      expect(await exited).toBe(0);
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 120000);
});

const GAME_HTML = `<html><head><title>Jogo</title></head><body style="margin:0"><div id="a" style="width:200px;height:100px;background:#0000ff"></div>
<script>
const teclas = [];
let fps = "";
let eventos = "";
function titulo() { document.title = teclas.join(",") + "|" + fps + "|" + eventos; }
window.addEventListener("keydown", (e) => { teclas.push(e.key + "/" + e.code); titulo(); });
document.getElementById("a").addEventListener("mousemove", (e) => { eventos = "m" + e.offsetX + "," + e.offsetY; titulo(); });
let quadros = 0;
let inicio = 0;
function loop(t) {
  if (inicio === 0) inicio = t;
  quadros++;
  if (fps === "" && t - inicio >= 1000) { fps = "fps=" + quadros; titulo(); }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
</script></body></html>`;

describe.runIf(process.platform === "win32")("teclado, mouse e quadros no .exe", () => {
  it("teclas, mouse e requestAnimationFrame a ~60 Hz", async () => {
    const page = buildPage(GAME_HTML, ".", () => "");
    expect(page.dynamic).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jsc-game-"));
    const exe = join(dir, "game.exe");
    writeFileSync(exe, compileLoadedPage(page).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    try {
      const out = execFileSync(
        "powershell",
        toolArgs(["-Keys", "65;37;32;13", "-Moves", "30,40", "-SettleMs", "1600"]),
        { encoding: "utf8", timeout: 60000 },
      )
        .trim()
        .split(/\r?\n/);
      const m = /^(.*)\|fps=(\d+)\|(.*)$/.exec(out[0]!);
      expect(m, out[0]).not.toBeNull();
      expect(m![1]).toBe("a/KeyA,ArrowLeft/ArrowLeft, /Space,Enter/Enter");
      expect(Number(m![2])).toBeGreaterThanOrEqual(45);
      expect(Number(m![2])).toBeLessThanOrEqual(75);
      expect(m![3]).toBe("m30,40");
    } finally {
      child.kill();
      await exited;
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 120000);
});
