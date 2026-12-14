import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CompileError, compileFile } from "../src/compiler/compile";
import { buildPage } from "../src/compiler/page";
import { compileLoadedPage } from "../src/compiler/compile";

let root: string;
let counter = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "jsc-mod-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Grava os arquivos numa pasta nova (como ESM, para o Node) e devolve o caminho de `main.js`. */
function project(files: Record<string, string>): string {
  const dir = join(root, `p${counter++}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  for (const [name, src] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), src);
  }
  return join(dir, "main.js");
}

const lines = (s: string): string[] => s.split(/\r?\n/).filter((l) => l !== "");

/** Compila o projeto para .exe e executa. */
function runNative(main: string): string[] {
  const exe = main.replace(/main\.js$/, "main.exe");
  writeFileSync(exe, compileFile(main));
  const r = spawnSync(exe, [], { timeout: 10000, encoding: "utf8" });
  expect(r.error).toBeUndefined();
  expect(r.status).toBe(0);
  return lines(r.stdout);
}

/** O mesmo projeto no Node (ESM de verdade), como referência. */
function runNode(main: string): string[] {
  const r = spawnSync(process.execPath, [main], { timeout: 20000, encoding: "utf8" });
  expect(r.status).toBe(0);
  return lines(r.stdout);
}

function same(files: Record<string, string>): string[] {
  const main = project(files);
  const expected = runNode(main);
  expect(runNative(main)).toEqual(expected);
  return expected;
}

describe("módulos: import/export", () => {
  it("exports nomeados, default, alias e ligação viva", () => {
    const out = same({
      "lib.js": `
        export const PI = 3;
        export function dobro(x) { return x * 2; }
        export class Ponto { constructor(x) { this.x = x; } get dobro() { return this.x * 2; } }
        export default function saudacao(n) { return "oi " + n; }
        export let contador = 0;
        export function inc() { contador++; }
      `,
      "main.js": `
        import saudacao, { PI, dobro as d, Ponto, contador, inc } from "./lib.js";
        console.log(saudacao("mundo"), PI, d(4), new Ponto(5).dobro);
        console.log(contador); inc(); inc(); console.log(contador);
        console.log(saudacao.name, Ponto.name, d.name);
        console.log(new Ponto(1));
      `,
    });
    expect(out[0]).toBe("oi mundo 3 8 10");
  });

  it("nomes iguais em módulos diferentes não se misturam (e fn.name continua o original)", () => {
    const out = same({
      "a.js": `const valor = "a"; export function nome() { return valor; } export function util() { return "util-a"; }`,
      "b.js": `const valor = "b"; export function nome() { return valor; } export function util() { return "util-b"; }`,
      "main.js": `
        import { nome as na, util as ua } from "./a.js";
        import { nome as nb, util as ub } from "./b.js";
        const valor = "main";
        function util() { return "main"; }
        console.log(na(), nb(), valor, ua(), ub(), util(), util.name, ub.name, na.name);
      `,
    });
    expect(out[0]).toBe("a b main util-a util-b main util util nome");
  });

  it("classes com o mesmo nome em módulos diferentes", () => {
    same({
      "a.js": `export class Item { who() { return "a"; } }`,
      "b.js": `export class Item { who() { return "b"; } }`,
      "main.js": `
        import { Item as A } from "./a.js";
        import { Item as B } from "./b.js";
        class Item { who() { return "main"; } }
        console.log(new A().who(), new B().who(), new Item().who());
        console.log(new A(), new B(), new Item(), A.name, B.name);
        console.log(new A() instanceof A, new A() instanceof B);
      `,
    });
  });

  it("variáveis locais e parâmetros escondem o nome de topo renomeado", () => {
    const out = same({
      "a.js": `
        export const x = 1;
        export function f(x) { return x + 1; }
        export function g() {
          const r = [];
          for (let i = 0; i < 2; i++) { const x = i * 10; r.push(() => x); }
          return r.map((h) => h()).join(",") + ":" + x;
        }
        export function h() { try { throw 5; } catch (x) { return x + 100; } }
      `,
      "main.js": `
        import { x as ax, f, g, h } from "./a.js";
        const x = 10;
        console.log(ax, x, f(5), g(), h());
      `,
    });
    expect(out[0]).toBe("1 10 6 0,10:1 105");
  });

  it("reexportações, export * e objeto de namespace", () => {
    same({
      "counter.js": `export let n = 0; export function bump() { n += 1; }`,
      "extra.js": `export const e1 = "e1"; export function e2() { return "e2"; } export default "ignorado";`,
      "mid.js": `
        export { n, bump as inc } from "./counter.js";
        export * from "./extra.js";
        export * as extraNs from "./extra.js";
      `,
      "main.js": `
        import { n, inc, e1, e2, extraNs } from "./mid.js";
        import * as all from "./mid.js";
        console.log(n); inc(); console.log(n, all.n);
        console.log(e1, e2(), extraNs.e1, typeof all.default, extraNs.default);
        console.log(Object.keys(all).sort().join(","));
      `,
    });
  });

  it("ordem de execução: dependências primeiro, cada módulo uma vez, ciclos", () => {
    const out = same({
      "shared.js": `console.log("shared"); export const s = 1;`,
      "x.js": `import { s } from "./shared.js"; console.log("x", s); export const x = "X";`,
      "y.js": `import { s } from "./shared.js"; console.log("y", s); export const y = "Y";`,
      "a.js": `import { fromB } from "./b.js"; console.log("a eval"); export function fromA() { return "A"; } console.log(fromB());`,
      "b.js": `import { fromA } from "./a.js"; console.log("b eval"); export function fromB() { return "B+" + fromA(); }`,
      "main.js": `
        import { x } from "./x.js";
        import { y } from "./y.js";
        import "./a.js";
        console.log("main", x, y);
      `,
    });
    expect(out).toEqual(["shared", "x 1", "y 1", "b eval", "a eval", "B+A", "main X Y"]);
  });

  it("export default de expressão, função e classe anônimas", () => {
    same({
      "d1.js": `export default 1;`,
      "d2.js": `export default function () { return 2; }`,
      "d3.js": `export default class { who() { return 3; } }`,
      "d4.js": `const lista = [4, 5]; export default lista;`,
      "main.js": `
        import one from "./d1.js";
        import two from "./d2.js";
        import Three from "./d3.js";
        import four from "./d4.js";
        console.log(one, two(), new Three().who(), four.length, two.name, Three.name);
      `,
    });
  });

  it("export { a as b } e export de desestruturação", () => {
    same({
      "util.js": `const interno = 7; export { interno as publico }; export const { a, b: bb } = { a: 1, b: 2 };`,
      "main.js": `
        import { publico, a, bb } from "./util.js";
        console.log(publico, a, bb);
      `,
    });
  });

  it("import sem extensão e de pasta (index.js): o Node ESM não aceita, o compilador sim", () => {
    const main = project({
      "util/index.js": `export const publico = 7;`,
      "texto.js": `export const t = (s) => "<" + s + ">";`,
      "main.js": `
        import { publico } from "./util";
        import { t } from "./texto";
        console.log(publico, t("x"));
      `,
    });
    expect(runNative(main)).toEqual(["7 <x>"]);
  });

  it("import de arquivo .json (com e sem atributo `with { type: \"json\" }`)", () => {
    const out = same({
      "cfg.json": `{ "nome": "jogo", "versao": 2, "ativo": true, "nada": null, "fases": [1, 2, { "x": 0.5 }], "janela": { "w": 640, "h": 480 } }`,
      "main.js": `
        import cfg from "./cfg.json" with { type: "json" };
        console.log(cfg.nome, cfg.versao + 1, cfg.ativo, cfg.nada, cfg.fases.length, cfg.janela.w * cfg.janela.h);
        console.log(cfg);
        console.log(JSON.stringify(cfg.fases));
      `,
    });
    expect(out[0]).toBe("jogo 3 true null 3 307200");

    // sem o atributo o Node recusa; o compilador aceita
    const main = project({ "d.json": `[1, 2, 3]`, "main.js": `import d from "./d.json"; console.log(d.length, d.join("+"));` });
    expect(runNative(main)).toEqual(["3 1+2+3"]);
  });

  it("módulos com async/await, geradores e Map", () => {
    same({
      "dados.js": `
        export const mapa = new Map([["um", 1], ["dois", 2]]);
        export function* conta(n) { for (let i = 1; i <= n; i++) yield i; }
        export async function soma(a, b) { return a + b; }
      `,
      "main.js": `
        import { mapa, conta, soma } from "./dados.js";
        console.log([...conta(3)].join("-"), mapa.get("dois"));
        console.log(await soma(2, 3));
      `,
    });
  });

  it("erros claros: módulo ou export inexistente, caminho sem './'", () => {
    const sem = project({ "main.js": `import { x } from "./nao-existe.js"; console.log(x);` });
    expect(() => compileFile(sem)).toThrow(CompileError);
    expect(() => compileFile(sem)).toThrow(/não encontrado/);

    const semExport = project({ "a.js": `export const um = 1;`, "main.js": `import { dois } from "./a.js"; console.log(dois);` });
    expect(() => compileFile(semExport)).toThrow(/não exporta "dois"/);

    const bare = project({ "main.js": `import fs from "fs"; console.log(fs);` });
    expect(() => compileFile(bare)).toThrow(/só caminhos relativos/);
  });
});

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

describe.runIf(process.platform === "win32")("módulos em páginas: executando a janela", () => {
  // `n` existe nos dois módulos: o do script da página fica com o nome, o do contador é renomeado
  const files: Record<string, string> = {
    "contador.js": `let n = 0; export function contar() { n++; return n; }`,
  };
  const page = (app: string): string => {
    files["app.js"] = app;
    return `<html><head><title>Inicio</title></head><body style="margin:0">
      <button id="add" style="width:100px;height:30px;background:#ff0000">Add</button>
      <script type="module" src="app.js"></script></body></html>`;
  };
  const read = (p: string): string => {
    const v = files[p.replace(/^[.\\/]+/, "")];
    if (v === undefined) throw new Error("ENOENT " + p);
    return v;
  };

  it.each([
    ["estático", `import { contar } from "./contador.js"; const n = 100;
      document.getElementById("add").addEventListener("click", () => { document.title = "n=" + n + ";c=" + contar(); });`, false],
    ["dinâmico", `import { contar } from "./contador.js"; const n = 100; const b = document.querySelector("#add");
      b.addEventListener("click", () => { document.title = "n=" + n + ";c=" + contar(); });`, true],
  ])("%s: o clique chama a função do outro módulo", async (_nome, app, dynamic) => {
    const loaded = buildPage(page(app), ".", read);
    expect(!!loaded.dynamic).toBe(dynamic);
    const dir = mkdtempSync(join(tmpdir(), "jsc-modpage-"));
    const exe = join(dir, "pagina.exe");
    writeFileSync(exe, compileLoadedPage(loaded).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    try {
      const out = execFileSync("powershell", toolArgs(["-Clicks", "10,10;10,10;10,10", "-Pixels", "50,15", "-SettleMs", "800"]), {
        encoding: "utf8",
        timeout: 60000,
      })
        .trim()
        .split(/\r?\n/);
      expect(out[0]).toBe("n=100;c=3");
      expect(out[1]).toBe("FF0000");
      expect(await exited).toBe(0);
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 120000);
});

describe("módulos em páginas HTML", () => {
  const html = (script: string) =>
    `<html><body><p id="t">x</p><button id="b">ok</button>${script}</body></html>`;

  it("<script type=\"module\" src> liga o módulo, inclusive no modo estático", () => {
    const files: Record<string, string> = {
      "app.js": `import { texto } from "./msg.js"; document.getElementById("t").textContent = texto("oi");`,
      "msg.js": `export const texto = (s) => s + "!";`,
    };
    const read = (p: string): string => {
      const v = files[p.replace(/^[.\\/]+/, "")];
      if (v === undefined) throw new Error("ENOENT " + p);
      return v;
    };
    const page = buildPage(html(`<script type="module" src="app.js"></script>`), ".", read);
    expect(page.program).toBeDefined();
    expect(page.dynamic).toBeFalsy();
    expect(() => compileLoadedPage(page)).not.toThrow();
  });

  it("modo dinâmico: módulos convivem com o mini navegador", () => {
    const files: Record<string, string> = {
      "jogo.js": `import { cria } from "./ui.js"; cria("ola");`,
      "ui.js": `export function cria(s) { const d = document.createElement("div"); d.textContent = s; document.body.appendChild(d); }`,
    };
    const read = (p: string): string => {
      const v = files[p.replace(/^[.\\/]+/, "")];
      if (v === undefined) throw new Error("ENOENT " + p);
      return v;
    };
    const page = buildPage(html(`<script type="module" src="jogo.js"></script>`), ".", read);
    expect(page.dynamic).toBe(true);
    expect(page.program).toBeDefined();
    expect(() => compileLoadedPage(page)).not.toThrow();
  });
});
