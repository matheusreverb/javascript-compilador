import { describe, expect, it } from "vitest";
import { parseCss, parseSelector } from "../src/css/parser";
import { computeStyles, parseColor } from "../src/css/style";
import { findFirst, parseHtml, textContent, type ElementNode } from "../src/html/parser";

const el = (root: ElementNode, tag: string): ElementNode => {
  const found = findFirst(root, tag);
  if (!found) throw new Error(`sem <${tag}>`);
  return found;
};

describe("parser de HTML", () => {
  it("monta a árvore, atributos e texto", () => {
    const doc = parseHtml(`<!DOCTYPE html><div id="a" class='x y' data-n=5><p>Olá <b>mundo</b>!</p></div>`);
    const div = el(doc, "div");
    expect(div.attrs).toEqual({ id: "a", class: "x y", "data-n": "5" });
    expect(textContent(div)).toBe("Olá mundo!");
    expect(el(doc, "b").parent?.tag).toBe("p");
  });

  it("trata tags void, comentários e entidades", () => {
    const doc = parseHtml(`<p>a<br>b<!-- ignorado --><img src="x.png"> &amp; &lt;&#65;&nbsp;</p>`);
    const p = el(doc, "p");
    expect(p.children.map((c) => (c.type === "element" ? c.tag : "#text"))).toEqual(["#text", "br", "#text", "img", "#text"]);
    expect(textContent(p)).toBe("ab & <A\u00a0");
  });

  it("não interpreta o conteúdo de <script> e <style>", () => {
    const doc = parseHtml(`<script>if (a < b && c > d) { x = "</p>"; }</script><style>p > a { color: red }</style>`);
    expect(textContent(el(doc, "script"))).toBe(`if (a < b && c > d) { x = "</p>"; }`);
    expect(textContent(el(doc, "style"))).toBe("p > a { color: red }");
  });

  it("é tolerante: fecha <p> implícito, ignora fechamento perdido e deixa tags abertas", () => {
    const doc = parseHtml(`<p>um<p>dois</span><div>aberto`);
    const tags = doc.children.map((c) => (c.type === "element" ? c.tag : "#text"));
    expect(tags).toEqual(["p", "p", "div"]);
    expect(textContent(doc.children[1]!)).toBe("dois");
  });
});

describe("parser de CSS", () => {
  it("faz o parse de regras, listas de seletores e declarações", () => {
    const { rules, warnings } = parseCss(`
      /* comentário */
      h1, .a > p.b#c { color: red; margin: 0 auto !important; background: url(data:image/png;base64,AAAA) }
      @media (max-width: 600px) { p { color: blue } }
      p:hover { color: green }
    `);
    expect(rules).toHaveLength(1);
    const r = rules[0]!;
    expect(r.selectors).toHaveLength(2);
    expect(r.declarations.map((d) => d.prop)).toEqual(["color", "margin", "background"]);
    expect(r.declarations[1]).toMatchObject({ value: "0 auto", important: true });
    expect(r.declarations[2]!.value).toContain("data:image/png;base64");
    expect(warnings.some((w) => w.includes("@media"))).toBe(true);
    expect(warnings.some((w) => w.includes("p:hover"))).toBe(true);
  });

  it("calcula especificidade", () => {
    const w: string[] = [];
    expect(parseSelector("p", w)!.specificity).toBe(1);
    expect(parseSelector(".a", w)!.specificity).toBe(100);
    expect(parseSelector("#x", w)!.specificity).toBe(10000);
    expect(parseSelector("div p.a", w)!.specificity).toBe(102);
    expect(parseSelector("*", w)!.specificity).toBe(0);
  });

  it("entende cores", () => {
    expect(parseColor("#fff")).toBe(0xffffff);
    expect(parseColor("#2f6fe4")).toBe(0x2f6fe4);
    expect(parseColor("rgb(255, 0, 128)")).toBe(0xff0080);
    expect(parseColor("Red")).toBe(0xff0000);
    expect(parseColor("transparent")).toBeNull();
    expect(parseColor("nao-e-cor")).toBeUndefined();
  });
});

describe("cascata e herança", () => {
  const styleOf = (html: string, css: string, tag: string) => {
    const doc = parseHtml(html);
    const warnings: string[] = [];
    const styles = computeStyles(doc, parseCss(css).rules, warnings);
    return { style: styles.get(el(doc, tag))!, warnings };
  };

  it("maior especificidade vence; empate resolve pela ordem", () => {
    const html = `<p id="x" class="c">t</p>`;
    expect(styleOf(html, `p { color: red } .c { color: blue }`, "p").style.color).toBe(0x0000ff);
    expect(styleOf(html, `#x { color: red } .c { color: blue }`, "p").style.color).toBe(0xff0000);
    expect(styleOf(html, `.c { color: red } .c { color: blue }`, "p").style.color).toBe(0x0000ff);
    expect(styleOf(html, `#x { color: red } p { color: blue !important }`, "p").style.color).toBe(0x0000ff);
  });

  it("style inline vence o CSS; color e font-size são herdados", () => {
    const { style } = styleOf(`<div style="color:#00ff00; font-size: 20px"><p><span>t</span></p></div>`, `p { color: red }`, "span");
    expect(style.fontSize).toBe(20);
    expect(style.color).toBe(0xff0000); // herdado de <p>, não do div
  });

  it("interpreta unidades, atalhos de margem/padding e auto", () => {
    const { style } = styleOf(`<div>t</div>`, `div { font-size: 10px; margin: 1em 2px 3px; padding: 4px 8px; width: 2em; }`, "div");
    expect(style.margin).toEqual([10, 2, 3, 2]);
    expect(style.padding).toEqual([4, 8, 4, 8]);
    expect(style.width).toEqual({ px: 20 });
    const centered = styleOf(`<div>t</div>`, `div { margin: 0 auto; }`, "div").style;
    expect(centered.marginAuto).toEqual([true, true]);
  });

  it("estilos padrão do navegador e avisos de recursos não suportados", () => {
    const h = styleOf(`<h1>t</h1>`, ``, "h1").style;
    expect(h).toMatchObject({ display: "block", fontSize: 32, bold: true });
    const w = styleOf(`<p>t</p>`, `p { border-radius: 4px; display: flex }`, "p").warnings;
    expect(w.some((m) => m.includes("border-radius"))).toBe(true);
    expect(w.some((m) => m.includes("flex"))).toBe(true);
  });

  it("seletor descendente e filho direto", () => {
    const html = `<div class="a"><section><p>x</p></section></div><p>y</p>`;
    expect(styleOf(html, `.a p { color: red }`, "p").style.color).toBe(0xff0000);
    expect(styleOf(html, `.a > p { color: red }`, "p").style.color).toBe(0x000000);
  });
});
