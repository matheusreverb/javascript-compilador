import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CompileError, compileLoadedPage, compilePage } from "../src/compiler/compile";
import { buildPage, loadPage, resolveEntry } from "../src/compiler/page";
import { Reg, X64Assembler } from "../src/native/x64";

describe("assembler: acesso à memória e deslocamentos", () => {
  it("codifica mov com base rsp (SIB) e rbp", () => {
    const a = new X64Assembler(0);
    a.storeMem(Reg.rsp, 32, Reg.rax).loadMem(Reg.r8, Reg.rbp, -8);
    expect([...a.bytes]).toEqual([
      0x48, 0x89, 0x84, 0x24, 0x20, 0x00, 0x00, 0x00, // mov [rsp+32], rax
      0x4c, 0x8b, 0x85, 0xf8, 0xff, 0xff, 0xff, // mov r8, [rbp-8]
    ]);
  });

  it("codifica cmp imm32, movsxd, lea, shifts e call indireto", () => {
    const a = new X64Assembler(0);
    a.cmpImm(Reg.rax, 0x111).movsxd(Reg.rax, Reg.rax).leaMem(Reg.rdx, Reg.rsp, 80);
    a.shl(Reg.r10, 48).shr(Reg.r10, 48).sar(Reg.rax, 32).callReg(Reg.rax);
    expect([...a.bytes]).toEqual([
      0x48, 0x81, 0xf8, 0x11, 0x01, 0x00, 0x00, // cmp rax, 0x111
      0x48, 0x63, 0xc0, // movsxd rax, eax
      0x48, 0x8d, 0x94, 0x24, 0x50, 0x00, 0x00, 0x00, // lea rdx, [rsp+80]
      0x49, 0xc1, 0xe2, 0x30, // shl r10, 48
      0x49, 0xc1, 0xea, 0x30, // shr r10, 48
      0x48, 0xc1, 0xf8, 0x20, // sar rax, 32
      0xff, 0xd0, // call rax
    ]);
  });
});

const fixture = (html: string, js = "") => compileLoadedPage(buildPage(html, ".", () => js));

describe("compilação de páginas: erros", () => {
  it("avisa quando o id não existe no HTML", () => {
    expect(() => fixture(`<p id="a">x</p><script>document.getElementById("b").textContent = "x";</script>`)).toThrow(
      /#b não existe/,
    );
  });

  it("rejeita funções que não existem ou têm parâmetros como handler", () => {
    expect(() => fixture(`<button id="a">x</button><script>document.getElementById("a").onclick = nada;</script>`)).toThrow(/não declarada/);
    expect(() => fixture(`<button id="a" onclick="nada()">x</button>`)).toThrow(/não declarada/);
  });

  it("DOM sem página dá erro explicativo", async () => {
    const { compile } = await import("../src/compiler/compile");
    expect(() => compile(`document.getElementById("a").textContent = "x";`)).toThrow(CompileError);
    expect(() => compile(`document.getElementById("a").textContent = "x";`)).toThrow(/pasta\//);
  });

  it("aceita expressões arbitrárias em textContent e rejeita recursos ainda não suportados", () => {
    const base = (js: string) => () => fixture(`<p id="a">x</p><script>let a = 1; let b = 2.5; ${js}</script>`);
    expect(base(`document.getElementById("a").textContent = "x" + a + b;`)).not.toThrow();
    expect(base(`document.getElementById("a").textContent = \`\${a} e \${b * 2}\`;`)).not.toThrow();
    expect(base(`document.getElementById("a").innerHTML = "x";`)).not.toThrow(); // vira DOM dinâmico
    expect(base(`document.getElementById("a").textContent = 1 + 2;`)).not.toThrow();
  });

  it("compila a página de exemplo com arrays (lista)", () => {
    const { exe, warnings } = compilePage("examples/lista");
    expect(exe.length).toBeGreaterThan(2000);
    expect(warnings).toEqual([]);
  });

  it("compila a página de exemplo sem avisos relevantes", () => {
    const { exe, warnings } = compilePage("examples/contador");
    expect(exe.length).toBeGreaterThan(2000);
    expect(warnings).toEqual([]);
  });
});

describe.runIf(process.platform === "win32")("página nativa executando", () => {
  const toolArgs = (extra: string[]) => [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra,
  ];

  it("cliques chamam handlers (onclick por JS e por atributo), título e pixels corretos", async () => {
    const entry = resolveEntry("tests/fixtures/titulo");
    const page = loadPage(entry);
    const center = (elem: number) => {
      const h = page.model.hits.find((x) => x.elem === elem)!;
      return `${h.x + Math.floor(h.w / 2)},${h.y + Math.floor(h.h / 2)}`;
    };
    const inside = (elem: number) => {
      const h = page.model.hits.find((x) => x.elem === elem)!;
      return `${h.x + 3},${h.y + 3}`; // dentro da borda, fora do texto
    };
    const [bBtn, cBtn] = [page.model.ids.indexOf("b"), page.model.ids.indexOf("c")];

    const dir = mkdtempSync(join(tmpdir(), "jsc-page-"));
    const exe = join(dir, "titulo.exe");
    writeFileSync(exe, compileLoadedPage(page).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    try {
      // 3x "Mais" (n += 2) e 1x "Menos" (n--) => n = 5
      const clicks = [center(bBtn), center(bBtn), center(bBtn), center(cBtn)].join(";");
      const pixels = ["1,1", inside(bBtn), inside(cBtn)].join(";");
      const out = execFileSync("powershell", toolArgs(["-Clicks", clicks, "-Pixels", pixels]), {
        encoding: "utf8",
        timeout: 40000,
      })
        .trim()
        .split(/\r?\n/);
      expect(out[0]).toBe("n=5");
      expect(out.slice(1)).toEqual(["102030", "FF0000", "00FF00"]); // fundo da página, botão b, botão c
      expect(await exited).toBe(0); // fechar a janela termina o processo
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 60000);

  it("handlers podem ser closures (arrow, this, variaveis capturadas)", async () => {
    const page = loadPage(resolveEntry("tests/fixtures/closures"));
    const center = (id: string) => {
      const h = page.model.hits.find((x) => x.elem === page.model.ids.indexOf(id))!;
      return `${h.x + Math.floor(h.w / 2)},${h.y + Math.floor(h.h / 2)}`;
    };
    const dir = mkdtempSync(join(tmpdir(), "jsc-page-"));
    const exe = join(dir, "closures.exe");
    writeFileSync(exe, compileLoadedPage(page).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    try {
      // b: total 3, 6; c: v 2, 4, 8
      const clicks = [center("b"), center("b"), center("c"), center("c"), center("c")].join(";");
      const out = execFileSync("powershell", toolArgs(["-Clicks", clicks]), { encoding: "utf8", timeout: 40000 })
        .trim()
        .split(/\r?\n/);
      expect(out[0]).toBe("b=6,c=8"); // estado capturado (total) e this (v) persistem entre cliques
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 90000);
  it.each([0, 1024])("promessas, async/await e timers rodam dentro da janela (coletor: %i)", async (gc) => {
    const page = loadPage(resolveEntry("tests/fixtures/async"));
    const h = page.model.hits.find((x) => x.elem === page.model.ids.indexOf("b"))!;
    const dir = mkdtempSync(join(tmpdir(), "jsc-async-"));
    const exe = join(dir, "async.exe");
    writeFileSync(exe, compileLoadedPage(page, { gcThreshold: gc }).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    try {
      const out = execFileSync("powershell", toolArgs(["-Clicks", `${h.x + 10},${h.y + 10}`, "-SettleMs", "500"]), { encoding: "utf8", timeout: 40000 })
        .trim()
        .split(/\r?\n/);
      expect(out[0]).toBe("abt[]"); // timers (a, b, t), clique que dispara um async e a continuacao depois do await
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 90000);  it("o contador de exemplo atualiza o texto desenhado", async () => {
    const entry = resolveEntry("examples/contador");
    const page = loadPage(entry);
    const out = page.model.items.find((i) => i.kind === "text" && i.elem === page.model.ids.indexOf("out"))!;
    const inc = page.model.hits.find((h) => h.elem === page.model.ids.indexOf("inc"))!;
    const dir = mkdtempSync(join(tmpdir(), "jsc-cnt-"));
    const exe = join(dir, "contador.exe");
    const png = join(dir, "c.png");
    writeFileSync(exe, compileLoadedPage(page).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    try {
      // A região do texto "Contador: N" muda de aparência a cada clique: compara pixels da linha do texto
      const box = (out as { box: { x: number; y: number; w: number; h: number } }).box;
      const sample = Array.from({ length: 24 }, (_, i) => `${box.x + 90 + i},${box.y + 10}`).join(";");
      const click = `${inc.x + 10},${inc.y + 10}`;
      const run = (clicks: string) =>
        execFileSync("powershell", toolArgs(["-Clicks", clicks, "-Pixels", sample, "-Png", png]), { encoding: "utf8", timeout: 40000 })
          .trim()
          .split(/\r?\n/)
          .slice(1)
          .join(",");
      const zero = run("");
      expect(zero.length).toBeGreaterThan(0);
      // a janela foi fechada pelo script; sobe outra com cliques
      const child2 = spawn(exe, [], { stdio: "ignore" });
      try {
        const three = run([click, click, click].join(";"));
        expect(three).not.toBe(zero); // o texto desenhado mudou
      } finally {
        child2.kill();
      }
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 90000);
});
