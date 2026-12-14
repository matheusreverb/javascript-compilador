import { describe, expect, it } from "vitest";
import { buildPage } from "../src/compiler/page";
import { loadEngine } from "./dom-engine-helper";

const norm = (items: any[]) =>
  items.map((i) =>
    i.kind === "rect"
      ? `R ${i.x} ${i.y} ${i.w} ${i.h} ${i.color}`
      : `T ${i.x} ${i.y} ${i.color} ${i.text}`,
  );

const FIXTURES: { name: string; html: string; files?: Record<string, string> }[] = [
  {
    name: "basico",
    html: `<html><head><title>T</title><style>body{margin:0;width:300px} h1{color:#00f} .caixa{padding:5px;border:2px solid #000;background:#f00;margin:10px 20px}</style></head><body><h1>Titulo</h1><div class="caixa">Ola mundo, isto e um texto que precisa quebrar em varias linhas ok</div><p>Um <b>negrito</b> e <a href="#">link</a>.</p></body></html>`,
  },
  {
    name: "listas e botao",
    html: `<body style="margin:4px"><ul><li>Um</li><li>Dois <b>forte</b></li></ul><button>Clique</button> <button style="width:90px;background:#0a0">OK</button><p style="text-align:center">Centro</p><p style="text-align:right;font-size:20px">Direita</p></body>`,
  },
  {
    name: "cascata",
    html: `<html><head><style>div p{color:red} div > p.x{color:green !important} p:first-child{font-weight:bold} #a{margin:0 auto;width:100px;background:#333}</style></head><body><div><p class="x" style="color:blue">a</p><p>b</p></div><div id="a">c</div><ul><li>1</li><li>2</li><li>3</li><li>4</li></ul><br>fim<br>mais</body></html>`,
  },
  {
    name: "css externo",
    html: `<html><head><link rel="stylesheet" href="s.css"></head><body><div class="k">ext</div></body></html>`,
    files: { "s.css": `.k{background:#abcdef;padding:10px;width:200px;height:50px;box-sizing:border-box} body{background:#ddd}` },
  },
];

describe("motor DOM (JS dentro do exe) equivale ao layout em TypeScript", () => {
  for (const f of FIXTURES) {
    it(f.name, () => {
      const files = f.files ?? {};
      const ts = buildPage(f.html, ".", (p) => files[p.replace(/^[.\\/]+/, "")] ?? "").model;
      const eng = loadEngine(f.html, files);
      const m = eng.buildModel();
      expect(m.clientW).toBe(ts.clientW);
      expect(m.clientH).toBe(ts.clientH);
      expect(m.background).toBe(ts.background);
      const want = norm(
        ts.items.map((i) => (i.kind === "rect" ? i : { ...i, kind: "text" })),
      );
      expect(norm(m.items)).toEqual(want);
    });
  }
});

describe("DOM dinamico", () => {
  it("cria, insere e remove elementos e reflete no layout", () => {
    const eng = loadEngine(`<body style="margin:0"><div id="a"></div></body>`);
    const { document } = eng;
    const li = document.createElement("p");
    li.textContent = "novo";
    document.getElementById("a").appendChild(li);
    const m = eng.buildModel();
    expect(m.items.some((i: any) => i.kind === "text" && i.text === "novo")).toBe(true);
    li.remove();
    expect(eng.buildModel().items.some((i: any) => i.kind === "text")).toBe(false);
  });

  it("innerHTML, classList, style, atributos e seletores", () => {
    const eng = loadEngine(`<body><ul id="l"><li class="a">x</li></ul></body>`);
    const { document } = eng;
    const ul = document.querySelector("#l");
    ul.innerHTML = `<li class="item on">um</li><li class="item">dois &amp; tres</li>`;
    expect(document.querySelectorAll("li.item").length).toBe(2);
    expect(document.querySelector("li.on").textContent).toBe("um");
    expect(ul.children[1].textContent).toBe("dois & tres");
    const first = ul.firstElementChild;
    first.classList.toggle("on");
    first.classList.add("z");
    expect(first.className).toBe("item z");
    first.style.backgroundColor = "red";
    expect(first.getAttribute("style")).toBe("background-color: red;");
    first.setAttribute("data-id", "7");
    expect(first.dataset.id).toBe("7");
    expect(ul.innerHTML).toBe(`<li class="item z" style="background-color: red;" data-id="7">um</li><li class="item">dois &amp; tres</li>`);
    expect(document.querySelectorAll("li:not(.z)").length).toBe(1);
    expect(first.closest("ul")).toBe(ul);
    expect(() => document.querySelector("li[")).toThrow();
  });

  it("eventos: click com bolha, preventDefault e remocao", () => {
    const eng = loadEngine(`<body style="margin:0"><div id="p"><button id="b" style="width:100px;height:30px">Ok</button></div></body>`);
    const { document } = eng;
    const log: string[] = [];
    const b = document.getElementById("b");
    const h = (e: any) => log.push("b:" + e.target.id);
    b.addEventListener("click", h);
    document.getElementById("p").addEventListener("click", (e: any) => log.push("p:" + e.currentTarget.id));
    b.click();
    b.removeEventListener("click", h);
    b.click();
    expect(log).toEqual(["b:b", "p:p", "p:p"]);
  });

  it("clique do mouse chega ao elemento certo", () => {
    const eng = loadEngine(`<body style="margin:0"><button id="b" style="width:100px;height:30px">Ok</button><div id="d" style="height:40px"></div></body>`);
    let clicks = 0;
    eng.document.getElementById("b").onclick = () => clicks++;
    eng.domStart();
    eng.event(513, 10, 10);
    eng.event(514, 10, 10);
    eng.event(514, 10, 200);
    expect(clicks).toBe(1);
    expect(eng.calls.sets.length).toBeGreaterThan(0);
    expect(eng.calls.sizes[0]![0]).toBe(480);
  });
});

describe("teclado, mouse e quadros", () => {
  it("keydown/keyup chegam ao body, ao document e ao window com key/code/repeat/modificadores", () => {
    const eng = loadEngine(`<body style="margin:0"><div id="a" style="height:40px"></div></body>`);
    const log: string[] = [];
    eng.window.addEventListener("keydown", (e: any) => log.push(`w:${e.key}:${e.code}:${e.repeat}:${e.shiftKey}`));
    eng.document.addEventListener("keyup", (e: any) => log.push(`d:${e.key}`));
    eng.document.body.addEventListener("keydown", (e: any) => log.push(`b:${e.currentTarget.tagName}`));
    eng.domStart();
    eng.raw(256, 65, 0); // A
    eng.raw(256, 65, 1 << 30); // repeticao
    eng.setMods(1);
    eng.raw(256, 16, 0x2a << 16); // Shift
    eng.raw(257, 32, 0);
    eng.raw(256, 37, 0); // seta
    eng.raw(256, 13, 0); // Enter
    eng.raw(256, 112, 0); // F1
    expect(log).toEqual([
      "b:BODY", "w:a:KeyA:false:false",
      "b:BODY", "w:a:KeyA:true:false",
      "b:BODY", "w:Shift:ShiftLeft:false:true",
      "d: ",
      "b:BODY", "w:ArrowLeft:ArrowLeft:false:true",
      "b:BODY", "w:Enter:Enter:false:true",
      "b:BODY", "w:F1:F1:false:true",
    ]);
  });

  it("mouse: botoes, offsetX/Y, wheel e mousemove com coordenadas negativas", () => {
    const eng = loadEngine(`<body style="margin:0"><div id="a" style="width:100px;height:50px;margin-left:20px"></div></body>`);
    const log: string[] = [];
    const a = eng.document.getElementById("a");
    for (const t of ["mousedown", "mouseup", "click", "contextmenu", "mousemove", "wheel"]) {
      a.addEventListener(t, (e: any) => log.push(`${t}:${e.button}:${e.buttons}:${e.offsetX},${e.offsetY}:${e.deltaY ?? ""}`));
    }
    eng.domStart();
    const at = (x: number, y: number) => ((y & 0xffff) << 16) | (x & 0xffff);
    eng.raw(513, 0, at(30, 5)); // esquerdo: a caixa comeca em x=20
    eng.raw(514, 0, at(30, 15));
    eng.raw(516, 0, at(25, 20));
    eng.raw(517, 0, at(25, 20));
    eng.raw(512, 0, at(50, 30));
    eng.raw(522, 0xff880000, 0); // roda para baixo (-120)
    expect(log[0]).toBe("mousedown:0:1:10,5:");
    expect(log).toContain("mouseup:0:0:10,15:");
    expect(log).toContain("click:0:0:10,15:");
    expect(log).toContain("mousedown:2:2:5,20:");
    expect(log).toContain("contextmenu:2:0:5,20:");
    expect(log).toContain("mousemove:0:0:30,30:");
    expect(log[log.length - 1]).toBe("wheel:0:0:30,30:100");
  });

  it("requestAnimationFrame: ~60 Hz, ordem, cancelamento e timestamp", async () => {
    const eng = loadEngine(`<body></body>`, {}, `
      globalThis.__r = { ts: [], order: [] };
      const w = performance.now();
      function quadro(t) { __r.ts.push(t); __r.order.push("q"); if (__r.ts.length < 6) requestAnimationFrame(quadro); }
      requestAnimationFrame(quadro);
      requestAnimationFrame(() => __r.order.push("b"));
      const x = requestAnimationFrame(() => __r.order.push("nao"));
      cancelAnimationFrame(x);
    `);
    await new Promise((r) => setTimeout(r, 250));
    const r = (globalThis as any).__r;
    expect(r.order.slice(0, 3)).toEqual(["q", "b", "q"]);
    expect(r.order).not.toContain("nao");
    expect(r.ts.length).toBe(6);
    const gaps = r.ts.slice(1).map((t: number, i: number) => t - r.ts[i]);
    for (const g of gaps) expect(g).toBeGreaterThan(8);
    expect(gaps.reduce((a: number, b: number) => a + b, 0) / gaps.length).toBeLessThan(40);
  });
});
