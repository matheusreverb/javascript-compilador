import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage, needsDynamicCss } from "../src/compiler/page";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

describe("overflow: detecção do modo dinâmico", () => {
  it("só hidden/clip pedem o mini navegador", () => {
    expect(needsDynamicCss("#a { overflow: hidden }")).toBe(true);
    expect(needsDynamicCss("#a { overflow-x : clip; color: red }")).toBe(true);
    expect(needsDynamicCss("overflow:auto hidden")).toBe(true);
    expect(needsDynamicCss("#a { overflow: visible }")).toBe(false);
    expect(needsDynamicCss("#a { overflow: auto }")).toBe(false);
    expect(needsDynamicCss("#a { color: red }")).toBe(false);
  });

  it("uma página só com CSS (sem JS) vai para o modo dinâmico", () => {
    const html = `<html><head><style>#a { overflow: hidden; width: 10px; height: 10px }</style></head><body><div id="a">x</div></body></html>`;
    expect(buildPage(html, ".", () => "").dynamic).toBe(true);
    const inline = `<html><body><div style="overflow:hidden">x</div></body></html>`;
    expect(buildPage(inline, ".", () => "").dynamic).toBe(true);
    const plain = `<html><body><div style="color:red">x</div></body></html>`;
    expect(buildPage(plain, ".", () => "").dynamic).toBeFalsy();
  });
});

// #c: caixa verde 100x50 com overflow hidden; #k (vermelho, 300 de largura) passa da borda direita.
// #o/#i: recortes aninhados (o interno, de 40px, corta antes do externo, de 100px).
const HTML = `<html><head><title>Inicio</title><style>
  body { margin: 0 }
  #c { width: 100px; height: 50px; overflow: hidden; background: #00ff00 }
  #k { width: 300px; height: 20px; background: #ff0000 }
  #x { width: 100px; height: 20px; background: #0000ff }
  #o { width: 100px; height: 30px; overflow: hidden; background: #cccccc }
  #i { width: 40px; height: 30px; overflow: hidden }
  #m { width: 300px; height: 30px; background: #ff00ff }
</style></head><body>
<div id="c"><div id="k"></div></div>
<div id="x"></div>
<div id="o"><div id="i"><div id="m"></div></div></div>
<script>document.getElementById("k").addEventListener("click", () => { document.title = "k"; });</script>
</body></html>`;

describe.runIf(process.platform === "win32")("overflow: hidden no .exe", () => {
  async function run(args: string[]): Promise<string[]> {
    const page = buildPage(HTML, ".", () => "");
    expect(page.dynamic).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jsc-ovf-"));
    const exe = join(dir, "ovf.exe");
    writeFileSync(exe, compileLoadedPage(page).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    try {
      const out = execFileSync("powershell", toolArgs([...args, "-SettleMs", "800"]), { encoding: "utf8", timeout: 60000 })
        .trim()
        .split(/\r?\n/);
      expect(await exited).toBe(0);
      return out;
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }

  it("o que passa da borda não é desenhado (inclusive em recortes aninhados)", async () => {
    const pixels = ["50,10", "50,40", "200,10", "20,80", "70,80", "150,80"].join(";");
    const out = await run(["-Pixels", pixels]);
    expect(out.slice(1)).toEqual([
      "FF0000", // dentro da caixa: o filho vermelho aparece
      "00FF00", // dentro da caixa, fora do filho: o fundo verde
      "FFFFFF", // 200,10: o filho vermelho passaria daqui, mas foi recortado
      "FF00FF", // dentro dos dois recortes
      "CCCCCC", // dentro do externo, mas o interno (40px) cortou o filho
      "FFFFFF", // fora de tudo
    ]);
  }, 60000);

  it("clicar na parte recortada não atinge o elemento escondido", async () => {
    expect((await run(["-Clicks", "200,10"]))[0]).toBe("Inicio");
  }, 60000);

  it("clicar na parte visível atinge o elemento", async () => {
    expect((await run(["-Clicks", "50,10"]))[0]).toBe("k");
  }, 60000);
});
