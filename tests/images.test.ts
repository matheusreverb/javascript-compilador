import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage, loadPage } from "../src/compiler/page";
import { pixelLiteral } from "../src/image/embed";
import { buildPng, decodePng, encodePng, type Bitmap } from "../src/image/png";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

const solid = (w: number, h: number, r: number, g: number, b: number, a = 255): Bitmap => {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([r, g, b, a], i * 4);
  return { width: w, height: h, rgba };
};

describe("decodificador de PNG", () => {
  it("RGBA com os cinco filtros (aleatório) volta igual", () => {
    const w = 17;
    const h = 11;
    const rgba = new Uint8Array(w * h * 4);
    let seed = 12345;
    for (let i = 0; i < rgba.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      rgba[i] = seed >> 16;
    }
    const png = encodePng({ width: w, height: h, rgba }, true);
    const back = decodePng(png);
    expect(back.width).toBe(w);
    expect(back.height).toBe(h);
    expect(Array.from(back.rgba)).toEqual(Array.from(rgba));
  });

  it("cinza 8 bits e 1 bit", () => {
    const g8 = decodePng(buildPng(2, 1, 8, 0, Uint8Array.of(0, 10, 200)));
    expect(Array.from(g8.rgba)).toEqual([10, 10, 10, 255, 200, 200, 200, 255]);
    const g1 = decodePng(buildPng(8, 1, 1, 0, Uint8Array.of(0, 0b10100000)));
    expect(Array.from(g1.rgba.filter((_, i) => i % 4 === 0))).toEqual([255, 0, 255, 0, 0, 0, 0, 0]);
  });

  it("paleta de 4 bits com transparência (tRNS)", () => {
    const png = buildPng(2, 1, 4, 3, Uint8Array.of(0, 0x01), [
      ["PLTE", Uint8Array.of(255, 0, 0, 0, 255, 0)],
      ["tRNS", Uint8Array.of(128)],
    ]);
    expect(Array.from(decodePng(png).rgba)).toEqual([255, 0, 0, 128, 0, 255, 0, 255]);
  });

  it("cinza com alfa e RGB de 16 bits", () => {
    expect(Array.from(decodePng(buildPng(1, 1, 8, 4, Uint8Array.of(0, 100, 50))).rgba)).toEqual([100, 100, 100, 50]);
    expect(Array.from(decodePng(buildPng(1, 1, 16, 2, Uint8Array.of(0, 0xff, 0xff, 0x80, 0x00, 0x00, 0x00))).rgba)).toEqual([255, 128, 0, 255]);
  });

  it("rejeita o que não suporta", () => {
    expect(() => decodePng(Uint8Array.of(1, 2, 3))).toThrow("não é um arquivo PNG");
    const png = Uint8Array.from(encodePng(solid(2, 2, 0, 0, 0)));
    png[28] = 1; // interlace = Adam7
    expect(() => decodePng(png)).toThrow("entrelaçado");
  });
});

describe("imagens na página", () => {
  it("o literal dos pixels usa só escapes seguros", () => {
    const lit = pixelLiteral({ width: 1, height: 1, rgba: Uint8Array.of(0x22, 0x5c, 0xff, 0xd8) });
    expect(lit).toBe('"\\u5c22\\ud8ff\\u0000\\u0000"');
  });

  it("<img> leva a página para o modo dinâmico e embute o PNG", () => {
    const b64 = Buffer.from(encodePng(solid(3, 2, 1, 2, 3))).toString("base64");
    const page = buildPage(`<html><body><img src="data:image/png;base64,${b64}"></body></html>`, ".", () => "");
    expect(page.dynamic).toBe(true);
    expect(page.js).toContain("__domBoot(");
    expect(page.js).toMatch(/\[3,2,"/);
  });

  it("imagem que não existe vira aviso, não erro", () => {
    const page = buildPage(`<html><body><img src="nada.png"></body></html>`, ".", () => "");
    expect(page.dynamic).toBe(true);
    expect(page.model.warnings.join("\n")).toContain("Imagem ignorada (nada.png)");
  });
});

// A: 2x2 mostrada em 40x40 (quadrantes vermelho, verde, azul e preto com 50% de opacidade); B: 8x8 magenta no tamanho natural.
const A: Bitmap = {
  width: 2,
  height: 2,
  rgba: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 128),
};
const dataUri = (b: Bitmap) => `data:image/png;base64,${Buffer.from(encodePng(b)).toString("base64")}`;

const HTML = `<html><head><title>I</title><style>
  body { margin: 0 }
  #a { display: block; width: 40px; height: 40px }
  #c { display: block; width: 10px; height: 10px; padding: 3px; border: 2px solid #000000 }
</style></head><body>
<img id="a" src="${dataUri(A)}">
<div><img id="b" src="${dataUri(solid(8, 8, 255, 0, 255))}"></div>
<img id="c" src="${dataUri(solid(8, 8, 255, 0, 255))}">
</body></html>`;

const near = (got: string, want: string, tol = 2): boolean =>
  [0, 2, 4].every((i) => Math.abs(parseInt(got.slice(i, i + 2), 16) - parseInt(want.slice(i, i + 2), 16)) <= tol);

async function runExe(page: ReturnType<typeof buildPage>, args: string[]): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), "jsc-img-"));
  const exe = join(dir, "img.exe");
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

describe.runIf(process.platform === "win32")("imagens no .exe", () => {
  it("escala, transparência, tamanho natural, padding e borda", async () => {
    const page = buildPage(HTML, ".", () => "");
    expect(page.dynamic).toBe(true);
    const checks: [string, string][] = [
      ["10,10", "FF0000"], // quadrante vermelho (2x2 esticado para 40x40)
      ["30,10", "00FF00"],
      ["10,30", "0000FF"],
      ["30,30", "7F7F7F"], // preto com 50% de opacidade sobre o branco da página
      ["4,44", "FF00FF"], // 8x8 no tamanho natural (y = 40..48)
      ["9,44", "FFFFFF"], // fora da imagem
      ["4,52", "FFFFFF"], // 8x8 não passa de y = 48 (começa a próxima)
      ["1,49", "000000"], // borda do #c (y = 48): 2px de borda
      ["3,60", "FFFFFF"], // padding
      ["8,58", "FF00FF"], // a imagem fica dentro do padding (10x10 a partir de 5,53)
      ["19,58", "000000"], // borda da direita
    ];
    const out = await runExe(page, ["-Pixels", checks.map((c) => c[0]).join(";")]);
    for (let i = 0; i < checks.length; i++) {
      const got = out[i + 1]!;
      expect(near(got, checks[i]![1]), `${checks[i]![0]}: ${got} (esperado ${checks[i]![1]})`).toBe(true);
    }
  }, 60000);

  it("arquivo PNG do disco, naturalWidth e imagem criada pelo JS", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jsc-imgp-"));
    try {
      mkdirSync(join(dir, "img"));
      writeFileSync(join(dir, "img", "pic.png"), encodePng(solid(8, 6, 255, 0, 255)));
      writeFileSync(join(dir, "img", "dyn.png"), encodePng(solid(4, 4, 0, 200, 0)));
      writeFileSync(
        join(dir, "index.html"),
        `<html><head><title>x</title></head><body style="margin:0"><img id="p" src="img/pic.png"><script>
          const p = document.getElementById("p");
          document.title = "n" + p.naturalWidth + "x" + p.naturalHeight;
          const d = document.createElement("img");
          d.src = "img/dyn.png";
          document.body.appendChild(d);
        </script></body></html>`,
      );
      const page = loadPage(join(dir, "index.html"));
      const checks = ["4,3", "9,3", "10,3", "4,7"]; // pic: x 0..8, y 0..6; dyn: x 8..12, y 1..5 (centrada na linha)
      const out = await runExe(page, ["-Pixels", checks.join(";")]);
      expect(out[0]).toBe("n8x6");
      expect(out.slice(1)).toEqual(["FF00FF", "00C800", "00C800", "FFFFFF"]);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 60000);
});
