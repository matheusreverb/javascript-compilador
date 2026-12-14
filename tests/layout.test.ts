import { describe, expect, it } from "vitest";
import { buildPage } from "../src/compiler/page";
import { textWidth } from "../src/layout/metrics";
import type { RectItem, TextItem } from "../src/layout/layout";

const page = (body: string, css = "") =>
  buildPage(`<html><head><title>T</title><style>${css}</style></head><body>${body}</body></html>`, ".", () => "").model;

const rects = (m: ReturnType<typeof page>) => m.items.filter((i): i is RectItem => i.kind === "rect");
const texts = (m: ReturnType<typeof page>) => m.items.filter((i): i is TextItem => i.kind === "text");

describe("layout", () => {
  it("posiciona blocos com margem, padding, borda e fundo", () => {
    const m = page(
      `<div style="margin:10px 20px; padding:5px; border:2px solid #000; background:#f00; width:100px; height:40px"></div>`,
      `body { margin: 0; width: 300px }`,
    );
    const r = rects(m);
    // fundo do div + 4 bordas (o fundo da janela é desenhado à parte, pelo runtime)
    expect(r).toHaveLength(5);
    const bg = r.find((i) => i.color === 0xff0000)!;
    expect(bg).toMatchObject({ x: 22, y: 12, w: 110, h: 50 }); // dentro da borda de 2px; content-box + padding
    const border = r.filter((i) => i.color === 0x000000);
    expect(border).toHaveLength(4);
    expect(border[0]).toMatchObject({ x: 20, y: 10, w: 114, h: 2 });
    expect(m.clientW).toBe(300);
    expect(m.clientH).toBe(10 + 2 + 5 + 40 + 5 + 2 + 10); // margem + borda + padding + conteúdo
    expect(m.background).toBe(0xffffff);
  });

  it("colapsa a margem vertical entre irmãos", () => {
    const m = page(
      `<div style="height:10px; margin-bottom:30px; background:#111"></div><div style="height:10px; margin-top:20px; background:#222"></div>`,
      `body { margin: 0 }`,
    );
    const [a, b] = ["#111", "#222"].map((c) => rects(m).find((i) => i.color === parseInt(c.slice(1).replace(/(.)/g, "$1$1"), 16))!);
    expect(b!.y - (a!.y + a!.h)).toBe(30); // max(30, 20), não 50
  });

  it("quebra o texto em linhas e centraliza", () => {
    const words = "um dois tres quatro cinco seis sete oito";
    const m = page(`<p style="width:120px; text-align:center; margin:0">${words}</p>`, `body { margin: 0 }`);
    const t = texts(m);
    expect(t.length).toBeGreaterThan(1);
    expect(t.map((x) => x.text).join(" ")).toBe(words);
    for (const line of t) {
      const w = textWidth(line.text, 16, false);
      expect(w).toBeLessThanOrEqual(120.5);
      expect(line.x + w / 2).toBeCloseTo(60, -0.5); // centro da linha no centro da caixa
    }
    expect(t[1]!.y).toBeGreaterThan(t[0]!.y);
  });

  it("margin: 0 auto centraliza um bloco de largura fixa", () => {
    const m = page(`<div style="width:100px; height:10px; margin:0 auto; background:#abc"></div>`, `body { margin: 0; width: 300px }`);
    const box = rects(m).find((i) => i.color === 0xaabbcc)!;
    expect(box.x).toBe(100);
  });

  it("botões inline-block lado a lado, com margem, e ids viram regiões clicáveis", () => {
    const m = page(
      `<button id="a" style="width:60px; height:20px; margin:0 5px">A</button><button id="b" style="width:60px; height:20px; margin:0 5px">B</button>`,
      `body { margin: 0 }`,
    );
    expect(m.ids).toEqual(["a", "b"]);
    const [ha, hb] = m.hits;
    // content-box: 60 + padding 12 + borda 4 = 76; 20 + 2 + 4 = 26
    expect(ha).toMatchObject({ elem: 0, x: 5, w: 76, h: 26 });
    expect(hb!.x).toBeGreaterThanOrEqual(ha!.x + ha!.w + 10); // 5 + 5 de margem (+ espaço)
    expect(hb!.y).toBe(ha!.y);
  });

  it("elementos com id geram texto substituível; só o primeiro pedaço não é 'cont'", () => {
    const m = page(`<p id="p" style="width:60px; margin:0">aaaa bbbb cccc dddd</p>`, `body { margin: 0 }`);
    const t = texts(m);
    expect(t.length).toBeGreaterThan(1);
    expect(t.every((x) => x.elem === 0)).toBe(true);
    expect(t.map((x) => x.cont)).toEqual(t.map((_, i) => i > 0));
  });

  it("usa o título do documento, ignora display:none e avisa sobre tags não suportadas", () => {
    const loaded = buildPage(
      `<html><head><title>Minha Página</title></head><body><p style="display:none">oculto</p><img src="a.png"><p>visível</p></body></html>`,
      ".",
      () => "",
    );
    expect(loaded.model.title).toBe("Minha Página");
    expect(texts(loaded.model).map((t) => t.text)).toEqual(["visível"]);
    expect(loaded.model.warnings.some((w) => w.includes("<img>"))).toBe(true);
  });

  it("lê CSS e JS de arquivos referenciados e onclick inline", () => {
    const files: Record<string, string> = { "s.css": "p { color: red }", "a.js": "function f() {}" };
    const loaded = buildPage(
      `<link rel="stylesheet" href="s.css"><p>x</p><button id="b" onclick="f()">b</button><script src="a.js"></script><script>var z = 1;</script>`,
      "dir",
      (p) => files[p.replace(/^dir[\\/]/, "")] ?? "",
    );
    expect(texts(loaded.model)[0]!.color).toBe(0xff0000);
    expect(loaded.js).toContain("function f() {}");
    expect(loaded.js).toContain("var z = 1;");
    expect(loaded.inlineHandlers).toEqual([{ elem: 0, fn: "f" }]);
  });
});
