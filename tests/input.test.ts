import { afterEach, describe, expect, it } from "vitest";
import { loadEngine } from "./dom-engine-helper";

// a janela nativa é simulada: cada caractere mede 7 px (ver dom-engine-helper.ts)
const engines: ReturnType<typeof loadEngine>[] = [];
function page(body: string, script = "") {
  const eng = loadEngine(`<body style="margin:0">${body}</body>`, {}, script);
  engines.push(eng);
  eng.domStart();
  return eng;
}
afterEach(() => {
  // tira o foco para parar o cursor piscando (setInterval)
  for (const e of engines) {
    const a = e.document.activeElement;
    if (a && a.blur) a.blur();
  }
  engines.length = 0;
});

const VK = { Backspace: 8, Tab: 9, Enter: 13, End: 35, Home: 36, Left: 37, Up: 38, Right: 39, Down: 40, Delete: 46, A: 65 };
const press = (eng: ReturnType<typeof loadEngine>, vk: number, mods = 0) => {
  eng.setMods(mods);
  eng.raw(256, vk, 0);
  eng.raw(257, vk, 0);
  eng.setMods(0);
};
const typeText = (eng: ReturnType<typeof loadEngine>, text: string) => {
  for (const ch of text) eng.raw(258, ch.charCodeAt(0), 0);
};
const at = (x: number, y: number) => ((y & 0xffff) << 16) | (x & 0xffff);
const click = (eng: ReturnType<typeof loadEngine>, x: number, y: number) => {
  eng.raw(513, 1, at(x, y));
  eng.raw(514, 0, at(x, y));
};
const SHIFT = 1;
const CTRL = 2;

describe("<input>: aparência e layout", () => {
  it("é um inline-block com borda, padding e largura de size=20 (padrão)", () => {
    const eng = page(`<input id="i">`);
    const r = eng.document.getElementById("i").getBoundingClientRect();
    // conteúdo 149 x 15 + padding 2/4 + borda 1
    expect(r.width).toBe(149 + 8 + 2);
    expect(r.height).toBe(15 + 4 + 2);
  });

  it("size, width do CSS e box-sizing mudam a largura", () => {
    const eng = page(`<input id="a" size="10"><input id="b" style="width:200px"><input id="c" style="width:200px;box-sizing:border-box">`);
    const w = (id: string) => eng.document.getElementById(id).getBoundingClientRect().width;
    expect(w("a")).toBe(Math.round(10 * 13 * 0.574) + 10);
    expect(w("b")).toBe(210);
    expect(w("c")).toBe(200);
  });

  it("type=hidden some do layout; type=button/submit viram botões com o value como rótulo", () => {
    const eng = page(`<input id="h" type="hidden" value="x"><input id="b" type="button" value="Ok"><input id="s" type="submit">`);
    expect(eng.document.getElementById("h").getBoundingClientRect().width).toBe(0);
    const model = eng.buildModel();
    const texts = model.items.filter((i) => i.kind === "text").map((i) => i.text);
    expect(texts).toEqual(["Ok", "Submit"]);
  });

  it("mostra o value, o placeholder (só com o campo vazio) e bolinhas em type=password", () => {
    const eng = page(`<input id="a" value="Ana"><input id="b" placeholder="nome"><input id="c" type="password" value="abc"><input id="d" value="x" placeholder="nome">`);
    const texts = eng.buildModel().items.filter((i) => i.kind === "text");
    expect(texts.map((t) => t.text)).toEqual(["Ana", "nome", "\u2022\u2022\u2022", "x"]);
    expect(texts[1].color).toBe(0x757575);
    expect(eng.document.getElementById("c").value).toBe("abc");
  });

  it("funciona como bloco (display:block) e dentro de outros elementos", () => {
    const eng = page(`<div><input id="i" style="display:block;width:100px"></div>`);
    const r = eng.document.getElementById("i").getBoundingClientRect();
    expect(r.width).toBe(100 + 10);
    expect(r.height).toBe(21);
  });
});

describe("<input>: foco", () => {
  it("clicar foca o campo, dispara focus/focusin e :focus; clicar fora tira o foco", () => {
    const eng = page(`<input id="i"><div id="d" style="height:50px"></div>`);
    const i = eng.document.getElementById("i");
    const log: string[] = [];
    for (const t of ["focus", "focusin", "blur", "focusout"]) i.addEventListener(t, (e: any) => log.push(t + (e.bubbles ? "+" : "")));
    expect(eng.document.activeElement.tagName).toBe("BODY");
    click(eng, 20, 10);
    expect(eng.document.activeElement).toBe(i);
    expect(i.matches(":focus")).toBe(true);
    click(eng, 20, 40);
    expect(eng.document.activeElement.tagName).toBe("BODY");
    expect(i.matches(":focus")).toBe(false);
    expect(log).toEqual(["focus", "focusin+", "blur", "focusout+"]);
  });

  it("mousedown com preventDefault não muda o foco", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    i.addEventListener("mousedown", (e: any) => e.preventDefault());
    click(eng, 20, 10);
    expect(eng.document.activeElement.tagName).toBe("BODY");
  });

  it("focus() e blur() do JS", () => {
    const eng = page(`<input id="a"><input id="b">`);
    const a = eng.document.getElementById("a");
    const b = eng.document.getElementById("b");
    a.focus();
    expect(eng.document.activeElement).toBe(a);
    b.focus();
    expect(eng.document.activeElement).toBe(b);
    b.blur();
    expect(eng.document.activeElement.tagName).toBe("BODY");
  });

  it("autofocus foca ao iniciar", () => {
    const eng = page(`<input id="a"><input id="b" autofocus>`);
    expect(eng.document.activeElement.id).toBe("b");
  });

  it("Tab e Shift+Tab percorrem campos e botões; disabled e hidden ficam de fora", () => {
    const eng = page(`<input id="a"><input id="x" disabled><input type="hidden"><button id="b">Ok</button><input id="c">`);
    const id = () => eng.document.activeElement.id;
    press(eng, VK.Tab);
    expect(id()).toBe("a");
    press(eng, VK.Tab);
    expect(id()).toBe("b");
    press(eng, VK.Tab);
    expect(id()).toBe("c");
    press(eng, VK.Tab);
    expect(id()).toBe("a");
    press(eng, VK.Tab, SHIFT);
    expect(id()).toBe("c");
  });

  it("Tab seleciona o texto do campo que recebe o foco", () => {
    const eng = page(`<input id="a" value="abcd">`);
    press(eng, VK.Tab);
    const a = eng.document.getElementById("a");
    expect([a.selectionStart, a.selectionEnd]).toEqual([0, 4]);
  });

  it("keydown com preventDefault no Tab mantém o foco", () => {
    const eng = page(`<input id="a"><input id="b">`);
    eng.document.getElementById("a").focus();
    eng.document.getElementById("a").addEventListener("keydown", (e: any) => e.key === "Tab" && e.preventDefault());
    press(eng, VK.Tab);
    expect(eng.document.activeElement.id).toBe("a");
  });

  it("remover o campo focado devolve o foco ao corpo", () => {
    const eng = page(`<div id="d"><input id="a"></div>`);
    eng.document.getElementById("a").focus();
    eng.document.getElementById("d").innerHTML = "";
    eng.buildModel();
    expect(eng.document.activeElement.tagName).toBe("BODY");
  });
});

describe("<input>: digitação e edição", () => {
  it("digitar insere no cursor, atualiza value e dispara input (com data) e keypress", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    const log: string[] = [];
    i.addEventListener("input", (e: any) => log.push(`input:${e.data}:${e.inputType}:${i.value}`));
    i.addEventListener("keypress", (e: any) => log.push(`keypress:${e.key}`));
    i.focus();
    typeText(eng, "Oi!");
    expect(i.value).toBe("Oi!");
    expect(log).toEqual(["keypress:O", "input:O:insertText:O", "keypress:i", "input:i:insertText:Oi", "keypress:!", "input:!:insertText:Oi!"]);
    expect(i.getAttribute("value")).toBeNull(); // o atributo (valor padrão) não muda
  });

  it("caracteres de controle de WM_CHAR (Backspace, Tab, Enter, Ctrl+letra) não são inseridos", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    i.focus();
    for (const c of [8, 9, 13, 27, 1, 3, 127]) eng.raw(258, c, 0);
    expect(i.value).toBe("");
  });

  it("acentos e Unicode chegam como caracteres (WM_CHAR)", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    i.focus();
    typeText(eng, "ação é ótima");
    expect(i.value).toBe("ação é ótima");
  });

  it("Backspace e Delete apagam; setas, Home e End movem o cursor", () => {
    const eng = page(`<input id="i" value="abcd">`);
    const i = eng.document.getElementById("i");
    i.focus(); // cursor no fim
    press(eng, VK.Backspace);
    expect(i.value).toBe("abc");
    press(eng, VK.Left);
    press(eng, VK.Left);
    press(eng, VK.Delete);
    expect(i.value).toBe("ac");
    typeText(eng, "X");
    expect(i.value).toBe("aXc");
    press(eng, VK.Home);
    press(eng, VK.Delete);
    expect(i.value).toBe("Xc");
    press(eng, VK.End);
    typeText(eng, "!");
    expect(i.value).toBe("Xc!");
    press(eng, VK.Home);
    press(eng, VK.Backspace); // no início não faz nada
    expect(i.value).toBe("Xc!");
    press(eng, VK.Down);
    press(eng, VK.Backspace);
    expect(i.value).toBe("Xc");
    press(eng, VK.Up);
    expect(i.selectionStart).toBe(0);
  });

  it("Shift+setas seleciona; digitar ou apagar substitui a seleção; seta sem Shift recolhe", () => {
    const eng = page(`<input id="i" value="abcdef">`);
    const i = eng.document.getElementById("i");
    i.focus();
    press(eng, VK.Left, SHIFT);
    press(eng, VK.Left, SHIFT);
    expect([i.selectionStart, i.selectionEnd]).toEqual([4, 6]);
    typeText(eng, "Z");
    expect(i.value).toBe("abcdZ");
    press(eng, VK.Home, SHIFT);
    expect([i.selectionStart, i.selectionEnd]).toEqual([0, 5]);
    press(eng, VK.Backspace);
    expect(i.value).toBe("");
    i.value = "xyz";
    press(eng, VK.Left, SHIFT);
    press(eng, VK.Left);
    expect([i.selectionStart, i.selectionEnd]).toEqual([2, 2]); // recolhe no início da seleção
  });

  it("Ctrl+A seleciona tudo; Ctrl+setas e Ctrl+Backspace/Delete andam por palavras", () => {
    const eng = page(`<input id="i" value="um dois  tres">`);
    const i = eng.document.getElementById("i");
    i.focus();
    press(eng, VK.A, CTRL);
    expect([i.selectionStart, i.selectionEnd]).toEqual([0, 13]);
    press(eng, VK.End);
    press(eng, VK.Left, CTRL);
    expect(i.selectionStart).toBe(9);
    press(eng, VK.Left, CTRL);
    expect(i.selectionStart).toBe(3);
    press(eng, VK.Right, CTRL);
    expect(i.selectionStart).toBe(7);
    press(eng, VK.Backspace, CTRL);
    expect(i.value).toBe("um   tres");
    press(eng, VK.Delete, CTRL);
    expect(i.value).toBe("um ");
  });

  it("maxlength limita a digitação (inclusive a substituição de uma seleção)", () => {
    const eng = page(`<input id="i" maxlength="4" value="ab">`);
    const i = eng.document.getElementById("i");
    i.focus();
    typeText(eng, "cdef");
    expect(i.value).toBe("abcd");
    press(eng, VK.Left, SHIFT);
    typeText(eng, "XY");
    expect(i.value).toBe("abcX");
    expect(i.maxLength).toBe(4);
  });

  it("readonly e disabled não editam; disabled nem recebe foco", () => {
    const eng = page(`<input id="r" readonly value="ro"><input id="d" disabled value="off">`);
    const r = eng.document.getElementById("r");
    r.focus();
    typeText(eng, "x");
    press(eng, VK.Backspace);
    expect(r.value).toBe("ro");
    press(eng, VK.Left);
    expect(r.selectionStart).toBe(1); // mover o cursor continua valendo
    click(eng, 0, 0);
    const d = eng.document.getElementById("d");
    const box = d.getBoundingClientRect();
    click(eng, box.x + 20, box.y + 10);
    expect(eng.document.activeElement.tagName).toBe("BODY");
    expect(d.disabled).toBe(true);
    expect(r.readOnly).toBe(true);
  });

  it("type=number só aceita dígitos e sinais", () => {
    const eng = page(`<input id="i" type="number">`);
    const i = eng.document.getElementById("i");
    i.focus();
    typeText(eng, "a1b2.5-x");
    expect(i.value).toBe("12.5-");
  });

  it("keydown com preventDefault bloqueia a tecla e o caractere que ela geraria", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    i.focus();
    i.addEventListener("keydown", (e: any) => e.key === "a" && e.preventDefault());
    eng.raw(256, 65, 0); // A (o stub de teclado devolve 'a')
    eng.raw(258, 97, 0);
    eng.raw(257, 65, 0);
    eng.raw(256, 66, 0); // B
    eng.raw(258, 98, 0);
    expect(i.value).toBe("b");
  });

  it("keypress com preventDefault bloqueia a inserção", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    i.focus();
    i.addEventListener("keypress", (e: any) => e.key === "x" && e.preventDefault());
    typeText(eng, "axb");
    expect(i.value).toBe("ab");
  });

  it("sem campo em foco, o texto digitado só gera eventos de teclado", () => {
    const eng = page(`<input id="i">`);
    const log: string[] = [];
    eng.window.addEventListener("keypress", (e: any) => log.push(e.key));
    typeText(eng, "ab");
    expect(eng.document.getElementById("i").value).toBe("");
    expect(log).toEqual(["a", "b"]);
  });
});

describe("<input>: value, seleção e eventos change/submit", () => {
  it("value reflete o atributo até ser alterado; defaultValue segue o atributo", () => {
    const eng = page(`<input id="i" value="a">`);
    const i = eng.document.getElementById("i");
    expect(i.value).toBe("a");
    i.setAttribute("value", "b");
    expect(i.value).toBe("b");
    i.value = "c";
    i.setAttribute("value", "d");
    expect(i.value).toBe("c");
    expect(i.defaultValue).toBe("d");
    i.value = null;
    expect(i.value).toBe("");
  });

  it("atribuir value leva o cursor ao fim, sem disparar input nem change", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    const log: string[] = [];
    i.addEventListener("input", () => log.push("input"));
    i.addEventListener("change", () => log.push("change"));
    i.focus();
    i.value = "abc";
    expect([i.selectionStart, i.selectionEnd]).toEqual([3, 3]);
    i.blur();
    expect(log).toEqual([]);
  });

  it("select(), setSelectionRange() e selectionStart/End", () => {
    const eng = page(`<input id="i" value="abcdef">`);
    const i = eng.document.getElementById("i");
    i.select();
    expect([i.selectionStart, i.selectionEnd]).toEqual([0, 6]);
    i.setSelectionRange(2, 4);
    expect([i.selectionStart, i.selectionEnd]).toEqual([2, 4]);
    i.setSelectionRange(3, 99);
    expect([i.selectionStart, i.selectionEnd]).toEqual([3, 6]);
    i.selectionEnd = 4;
    expect([i.selectionStart, i.selectionEnd]).toEqual([3, 4]);
  });

  it("change dispara ao sair do campo (e no Enter) só se o texto mudou desde o foco", () => {
    const eng = page(`<input id="i" value="x"><input id="j">`);
    const i = eng.document.getElementById("i");
    const log: string[] = [];
    i.addEventListener("change", () => log.push(`change:${i.value}`));
    i.focus();
    i.blur();
    expect(log).toEqual([]); // não mexeu
    i.focus();
    typeText(eng, "yz");
    press(eng, VK.Enter);
    expect(log).toEqual(["change:xyz"]);
    i.blur(); // já confirmado no Enter
    expect(log).toEqual(["change:xyz"]);
    i.focus();
    press(eng, VK.Backspace);
    eng.document.getElementById("j").focus();
    expect(log).toEqual(["change:xyz", "change:xy"]);
  });

  it("Enter dentro de um <form> dispara submit", () => {
    const eng = page(`<form id="f"><input id="i"></form>`);
    let submits = 0;
    eng.document.getElementById("f").addEventListener("submit", (e: any) => {
      submits++;
      e.preventDefault();
    });
    eng.document.getElementById("i").focus();
    press(eng, VK.Enter);
    expect(submits).toBe(1);
  });

  it("onkeydown, oninput e onchange como propriedades", () => {
    const eng = page(`<input id="i">`);
    const i = eng.document.getElementById("i");
    const log: string[] = [];
    i.oninput = () => log.push("oninput");
    i.onchange = () => log.push("onchange");
    i.onfocus = () => log.push("onfocus");
    i.onblur = () => log.push("onblur");
    i.focus();
    typeText(eng, "a");
    i.blur();
    expect(log).toEqual(["onfocus", "oninput", "onchange", "onblur"]);
  });

  it("botões: Enter e Espaço clicam o botão em foco", () => {
    const eng = page(`<button id="b">Ok</button><input id="x" type="button" value="Go">`);
    let n = 0;
    eng.document.getElementById("b").onclick = () => n++;
    eng.document.getElementById("x").onclick = () => n += 10;
    eng.document.getElementById("b").focus();
    press(eng, VK.Enter);
    press(eng, 32);
    expect(n).toBe(2);
    eng.document.getElementById("x").focus();
    press(eng, VK.Enter);
    expect(n).toBe(12);
  });
});

describe("<input>: mouse e pintura", () => {
  // conteúdo começa em x=5, y=3 (borda 1 + padding 4 / 2); cada caractere mede 7 px
  it("clicar posiciona o cursor no limite de caractere mais próximo", () => {
    const eng = page(`<input id="i" value="abcdef">`);
    const i = eng.document.getElementById("i");
    click(eng, 5 + 7 * 3 + 1, 10);
    expect(i.selectionStart).toBe(3);
    click(eng, 5 + 7 * 3 + 4, 10);
    expect(i.selectionStart).toBe(4);
    click(eng, 150, 10);
    expect(i.selectionStart).toBe(6);
    click(eng, 2, 10);
    expect(i.selectionStart).toBe(0);
  });

  it("arrastar o mouse seleciona; Shift+clique estende", () => {
    const eng = page(`<input id="i" value="abcdef">`);
    const i = eng.document.getElementById("i");
    eng.raw(513, 1, at(5 + 7 * 1, 10));
    eng.raw(512, 1, at(5 + 7 * 4, 10));
    eng.raw(514, 0, at(5 + 7 * 4, 10));
    expect([i.selectionStart, i.selectionEnd]).toEqual([1, 4]);
    eng.raw(512, 0, at(5 + 7 * 6, 10)); // sem botão: não muda
    expect([i.selectionStart, i.selectionEnd]).toEqual([1, 4]);
    eng.setMods(SHIFT);
    eng.raw(256, 16, 0);
    click(eng, 5 + 7 * 6, 10);
    expect([i.selectionStart, i.selectionEnd]).toEqual([1, 6]);
  });

  it("o campo com foco pinta o contorno e o cursor; a seleção pinta um destaque", () => {
    const eng = page(`<input id="i" value="abc">`);
    const i = eng.document.getElementById("i");
    const rects = () => eng.buildModel().items.filter((it) => it.kind === "rect");
    const before = rects().length;
    i.focus();
    const items = eng.buildModel().items;
    expect(rects().length).toBe(before + 4 + 1); // contorno (4 lados) + cursor
    const caret = items.filter((it) => it.kind === "rect" && it.w === 1).pop();
    expect(caret.x).toBe(5 + 3 * 7);
    expect(caret.h).toBe(15);
    i.setSelectionRange(1, 3);
    const sel = eng.buildModel().items.filter((it) => it.kind === "rect" && it.color === 0xb3d4fc);
    expect(sel.length).toBe(1);
    expect([sel[0].x, sel[0].w]).toEqual([5 + 7, 14]);
    expect(eng.buildModel().items.some((it) => it.kind === "rect" && it.w === 1 && it.h === 15)).toBe(false); // com seleção não há cursor
  });

  it("outline:none tira o contorno de foco; :focus e outras regras de CSS valem", () => {
    const eng = loadEngine(`<body style="margin:0"><style>#i { outline: none } #i:focus { background-color: #ffeecc }</style><input id="i"></body>`);
    engines.push(eng);
    eng.domStart();
    const i = eng.document.getElementById("i");
    const bg = () => eng.buildModel().items.filter((it: any) => it.kind === "rect" && it.color === 0xffeecc).length;
    expect(bg()).toBe(0);
    i.focus();
    expect(bg()).toBe(1);
    const sizes = eng.buildModel().items.filter((it: any) => it.kind === "rect" && (it.w === 2 || it.h === 2));
    expect(sizes.length).toBe(0);
  });

  it("texto maior que o campo rola para mostrar o cursor e volta ao início sem foco", () => {
    const eng = page(`<input id="i" style="width:70px" value="0123456789abcdef">`);
    const i = eng.document.getElementById("i");
    const text = () => eng.buildModel().items.find((it: any) => it.kind === "text");
    expect(text().x).toBe(5);
    i.focus(); // cursor no fim: 16 * 7 = 112 px de texto, janela de 70 px
    expect(text().x).toBe(5 - (112 - 70 + 1));
    press(eng, VK.Home);
    expect(text().x).toBe(5);
    i.blur();
    expect(text().x).toBe(5);
  });

  it("o texto fica dentro de um recorte do tamanho do conteúdo", () => {
    const eng = page(`<input id="i" style="width:70px" value="abc">`);
    const items = eng.buildModel().items;
    const k = items.findIndex((it: any) => it.kind === "clip");
    expect(items[k]).toMatchObject({ x: 5, y: 3, w: 70, h: 15 });
    expect(items[k + 1].kind).toBe("text");
    expect(items[k + 2].kind).toBe("unclip");
  });
});
