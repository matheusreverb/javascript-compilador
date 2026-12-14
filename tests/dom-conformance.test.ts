import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage } from "../src/compiler/page";
import { CONFORMANCE_HTML, CONFORMANCE_SCRIPT } from "./dom-conformance";
import { loadEngine } from "./dom-engine-helper";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

describe("conformidade do DOM dinâmico", () => {
  it("no Node (mini navegador em JS)", () => {
    const eng = loadEngine(CONFORMANCE_HTML, {}, CONFORMANCE_SCRIPT);
    expect(eng.calls.titles[eng.calls.titles.length - 1]).toBe("TODOS OK");
  });

  it.runIf(process.platform === "win32").each([0, 4096])("dentro do .exe nativo (coletor: %i)", async (gc) => {
    const html = CONFORMANCE_HTML.replace("<script>/* roteiro */</script>", `<script>${CONFORMANCE_SCRIPT}</script>`);
    const page = buildPage(html, ".", () => "");
    expect(page.dynamic).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jsc-conf-"));
    const exe = join(dir, "conf.exe");
    writeFileSync(exe, compileLoadedPage(page, { gcThreshold: gc }).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
    try {
      const out = execFileSync("powershell", toolArgs(["-SettleMs", gc === 0 ? "800" : "4000"]), { encoding: "utf8", timeout: 60000 })
        .trim()
        .split(/\r?\n/);
      expect(out[0]).toBe("TODOS OK");
    } finally {
      child.kill();
      await exited;
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 120000);
});
