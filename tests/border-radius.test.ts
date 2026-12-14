import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage, needsDynamicCss } from "../src/compiler/page";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

describe("border-radius: detecção do modo dinâmico", () => {
  it("qualquer border-radius liga o mini navegador", () => {
    expect(needsDynamicCss("#a { border-radius: 4px }")).toBe(true);
    expect(needsDynamicCss("#a{border-top-left-radius:50%}")).toBe(true);
    expect(needsDynamicCss("#a { border-bottom-right-radius : 2px 4px }")).toBe(true);
    expect(needsDynamicCss("#a { border: 1px solid red }")).toBe(false);
    expect(needsDynamicCss("#a { border-width: 1px; radius: 3px }")).toBe(false);
  });
});

// Todas as caixas ficam empilhadas em x = 0 (margin 0); y de cada uma: a 0, b 100, c 160, p 240, z 300, d 340.
const HTML = `<html><head><title>R</title><style>
  body { margin: 0 }
  div { box-sizing: border-box }
  #a { width: 100px; height: 100px; background: #ff0000; border-radius: 50% }
  #b { width: 100px; height: 60px; background: #00ff00; border: 4px solid #0000ff; border-radius: 20px }
  #c { width: 80px; height: 80px; border: 4px solid #000000; border-radius: 10px }
  #p { width: 60px; height: 60px; background: #ff00ff; border-radius: 30px 0 0 0 }
  #z { width: 40px; height: 40px; background: #123456; border-radius: 0 }
  #d { display: inline-block; width: 40px; height: 40px; background: #ff8000; border-radius: 50% }
</style></head><body>
<div id="a"></div><div id="b"></div><div id="c"></div><div id="p"></div><div id="z"></div><span id="d"></span>
</body></html>`;

describe.runIf(process.platform === "win32")("border-radius no .exe", () => {
  it("cantos recortados, borda em anel, raios por canto e caixas inline", async () => {
    const page = buildPage(HTML, ".", () => "");
    expect(page.dynamic).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jsc-rad-"));
    const exe = join(dir, "rad.exe");
    writeFileSync(exe, compileLoadedPage(page).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    const checks: [string, string, string][] = [
      // círculo (50%) de 100x100
      ["50,50", "FF0000", "centro do círculo"],
      ["50,1", "FF0000", "topo do círculo (corda curta no meio)"],
      ["1,50", "FF0000", "lado esquerdo do círculo"],
      ["5,5", "FFFFFF", "canto fora do círculo"],
      ["10,10", "FFFFFF", "canto fora do círculo (mais perto)"],
      ["20,20", "FF0000", "dentro do círculo"],
      // caixa verde com borda azul de 4px e raio de 20px (começa em y = 100)
      ["1,101", "FFFFFF", "canto externo cortado"],
      ["50,101", "0000FF", "borda de cima"],
      ["50,130", "00FF00", "fundo"],
      ["1,130", "0000FF", "borda da esquerda"],
      ["7,107", "0000FF", "a borda segue a curva do canto"],
      ["10,110", "00FF00", "dentro da curva interna"],
      // só contorno (sem fundo), em y = 160
      ["40,200", "FFFFFF", "sem fundo: o centro é a cor da página"],
      ["2,200", "000000", "borda da esquerda"],
      ["1,161", "FFFFFF", "canto cortado"],
      ["40,162", "000000", "borda de cima"],
      // só o canto superior esquerdo arredondado (30px), em y = 240
      ["1,241", "FFFFFF", "canto arredondado"],
      ["58,241", "FF00FF", "canto reto (superior direito)"],
      ["1,298", "FF00FF", "canto reto (inferior esquerdo)"],
      ["30,270", "FF00FF", "meio"],
      // border-radius: 0 é uma caixa comum, em y = 300
      ["0,300", "123456", "canto preenchido"],
      ["39,339", "123456", "canto oposto preenchido"],
      // caixa inline-block redonda, em y = 340
      ["20,360", "FF8000", "centro"],
      ["1,341", "FFFFFF", "canto fora do círculo"],
    ];
    try {
      const out = execFileSync("powershell", toolArgs(["-Pixels", checks.map((c) => c[0]).join(";"), "-SettleMs", "800"]), {
        encoding: "utf8",
        timeout: 60000,
      })
        .trim()
        .split(/\r?\n/);
      const got = out.slice(1);
      for (let i = 0; i < checks.length; i++) {
        expect(got[i], `${checks[i]![0]} (${checks[i]![2]})`).toBe(checks[i]![1]);
      }
      expect(await exited).toBe(0);
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 60000);
});
