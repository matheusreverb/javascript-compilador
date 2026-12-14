import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage } from "../src/compiler/page";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

// compila a página, roda o .exe, executa o script de ações e devolve [título, ...pixels]
async function run(html: string, script: string, pixels = "", settleMs = 500): Promise<string[]> {
  const page = buildPage(html, ".", () => "");
  expect(page.dynamic).toBe(true);
  const dir = mkdtempSync(join(tmpdir(), "jsc-input-"));
  const exe = join(dir, "i.exe");
  writeFileSync(exe, compileLoadedPage(page).exe);
  const child = spawn(exe, [], { stdio: "ignore" });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  try {
    const args = ["-Script", script, "-SettleMs", String(settleMs)];
    if (pixels) args.push("-Pixels", pixels);
    return execFileSync("powershell", toolArgs(args), { encoding: "utf8", timeout: 60000 }).trim().split(/\r?\n/);
  } finally {
    child.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

// o título mostra o estado dos campos a cada 40 ms
const SHOW = `
  const ids = ["a", "b"].filter((id) => document.getElementById(id) !== null);
  const log = [];
  for (const id of ids) {
    const el = document.getElementById(id);
    for (const t of ["focus", "blur", "change"]) el.addEventListener(t, () => log.push(id + ":" + t));
    el.addEventListener("input", (e) => log.push(id + ":in"));
  }
  setInterval(function () {
    let s = "";
    for (const id of ids) {
      const el = document.getElementById(id);
      s += id + "=[" + el.value + "]" + el.selectionStart + "-" + el.selectionEnd + " ";
    }
    document.title = s + "foco=" + document.activeElement.id + " log=" + log.join(",");
  }, 40);
`;
const page = (body: string, extra = "") =>
  `<html><head><title>x</title><style>body{margin:10px;font-family:Arial}</style></head><body>${body}<script>${SHOW}${extra}</script></body></html>`;

const VK = { Backspace: 8, Tab: 9, Enter: 13, Left: 37, End: 35, Home: 36, Delete: 46 };

describe("<input> no .exe", () => {
  it("digita (com acentos), apaga e usa as setas; o evento input chega a cada tecla", async () => {
    // campo em (10,10), 70 x 21 px
    const [title = ""] = await run(
      page(`<input id="a" style="width:60px">`),
      `click:30,20;text:Olá ação;key:${VK.Backspace};key:${VK.Left};key:${VK.Left};text:X`,
    );
    expect(title).toContain("a=[Olá aXçã]6-6");
    expect(title).toContain("foco=a");
    expect(title.match(/a:in/g)?.length).toBe(8 + 1 + 1); // 8 caracteres, Backspace e "X"
  }, 90000);

  it("clicar posiciona o cursor pela largura real do texto (GDI)", async () => {
    const [title = ""] = await run(
      page(`<input id="a" style="width:200px" value="abcdef">`),
      // clique no início do conteúdo (x = 10 + 1 + 4 = 15) -> cursor 0; depois um clique à direita do texto -> fim
      `click:16,20;text:X;click:150,20;text:Y`,
    );
    expect(title).toContain("a=[XabcdefY]");
  }, 90000);

  it("Tab troca de campo, Enter dispara change e maxlength limita", async () => {
    const [title = ""] = await run(
      page(`<input id="a" maxlength="3"> <input id="b">`),
      `click:30,20;text:abcdef;key:${VK.Tab};text:ok;key:${VK.Enter};key:${VK.Tab}`,
    );
    expect(title).toContain("a=[abc]");
    expect(title).toContain("b=[ok]");
    expect(title).toContain("foco=a"); // Tab, Tab voltou ao primeiro
    expect(title).toContain("log=a:focus,a:in,a:in,a:in,a:change,a:blur,b:focus,b:in,b:in,b:change,b:blur,a:focus");
  }, 90000);

  it("o texto não vaza para fora do campo; o foco desenha o contorno", async () => {
    // a: x 10..80, y 10..31; contorno de foco de 2 px logo fora da borda (8..10 e 80..82)
    const out = await run(page(`<input id="a" style="width:60px">`), `click:30,20;text:WWWWWWWWWWWWWWWW`, "86,20;9,20;81,20;10,20");
    expect(out[0]).toContain("a=[WWWWWWWWWWWWWWWW]");
    expect(out[1]).toBe("FFFFFF"); // x=86: fora do contorno, sem texto vazando
    expect(out[2]).toBe("1A73E8"); // x=9: contorno
    expect(out[3]).toBe("1A73E8"); // x=81: contorno do lado direito
    expect(out[4]).toBe("767676"); // x=10: borda do campo
  }, 90000);

  it("a seleção pinta o destaque azul-claro", async () => {
    const out = await run(page(`<input id="a" style="width:100px" value="   ">`, `document.getElementById("a").focus(); document.getElementById("a").select();`), "", "17,20;16,20");
    expect(out[1]).toBe("B3D4FC");
  }, 90000);
});