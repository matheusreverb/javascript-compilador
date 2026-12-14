import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { loadPage } from "../src/compiler/page";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

// compila examples/nave, roda o .exe, aperta as teclas e devolve o título da janela
async function runNave(keys: string): Promise<{ fps: number; pior: number; vidas: number; sprites: number; musica: string }> {
  const dir = mkdtempSync(join(tmpdir(), "jsc-nave-"));
  const exe = join(dir, "nave.exe");
  writeFileSync(exe, compileLoadedPage(loadPage("examples/nave/index.html")).exe);
  const child = spawn(exe, [], { stdio: "ignore" });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  try {
    const out = execFileSync("powershell", toolArgs(["-Keys", keys, "-SettleMs", "3500"]), { encoding: "utf8", timeout: 60000 })
      .trim()
      .split(/\r?\n/);
    const m = /fps=(\d+) pior=(\d+)ms placar=\d+ vidas=(\d+) sprites=(\d+) musica=(\S+)/.exec(out[0] ?? "");
    expect(m, out[0]).not.toBeNull();
    return { fps: +m![1]!, pior: +m![2]!, vidas: +m![3]!, sprites: +m![4]!, musica: m![5]! };
  } finally {
    child.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

describe("examples/nave (WebGL + sprites + HUD em HTML)", () => {
  it("roda perto de 60 fps com o piloto automático", async () => {
    const r = await runNave("65");
    expect(r.fps).toBeGreaterThanOrEqual(45);
    expect(r.vidas).toBeGreaterThan(0);
    expect(r.musica).not.toBe("parada"); // a música em loop segue tocando durante o jogo
  }, 90000);

  it("aguenta ~1000 sprites por quadro", async () => {
    const r = await runNave("65;66");
    expect(r.sprites).toBeGreaterThan(1000);
    expect(r.fps).toBeGreaterThanOrEqual(30);
  }, 90000);
});
