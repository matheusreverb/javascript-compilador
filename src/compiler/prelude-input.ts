/**
 * Campos de texto do mini navegador: `<input>` (text, password, search, email, url, tel, number) e `<input type="button|submit|reset">`,
 * foco (clique, Tab, `focus()`/`blur()`, eventos focus/blur/focusin/focusout), edição (digitar, Backspace, Delete, setas,
 * Home/End, Ctrl+setas por palavra, Shift para selecionar, Ctrl+A, mouse para posicionar e arrastar), `value`,
 * `placeholder`, `maxlength`, `readonly`, `disabled` e os eventos `input`, `change`, `keypress`.
 *
 * O texto digitado chega por WM_CHAR (o Windows ja resolve teclas mortas e acentos); as teclas de edicao chegam por
 * keydown. O layout (prelude-layout.ts) chama `emitInput` para pintar o campo e `inputBox` para medir. As larguras do
 * texto no campo vem do proprio GDI (`__pgmeasure`), as mesmas que o desenho usa, para o cursor cair no lugar certo.
 *
 * Fora do escopo por enquanto: copiar/colar, `<textarea>`, `checkbox`/`radio`, selecao por duplo clique, IME.
 */
export const INPUT_SOURCE = String.raw`
let __caretOn = true;
let __caretTimer = 0;
let __dragIn = null;
let __suppressChar = false;

function __inType(el) { return el.attrs.type === undefined ? "text" : String(el.attrs.type).toLowerCase(); }
function __inIsButton(el) { const t = __inType(el); return t === "button" || t === "submit" || t === "reset"; }
function __inIsText(el) { return el !== null && el.nodeType === 1 && el.tag === "input" && !__inIsButton(el); }
function __inIsEditable(el) { return __inIsText(el) && el.attrs.disabled === undefined && el.attrs.readonly === undefined; }
function __inLabel(el) {
  if (el.attrs.value !== undefined) return el.attrs.value;
  const t = __inType(el);
  return t === "submit" ? "Submit" : t === "reset" ? "Reset" : "";
}

// ---------- estado ----------
function __inState(el) {
  if (el._in === null) {
    const v = el.attrs.value === undefined ? "" : el.attrs.value;
    el._in = { dirty: false, val: v, caret: v.length, anchor: v.length, scroll: 0, cx: 0, cw: 0, font: 0, fv: v };
  }
  return el._in;
}
function __inValue(el) {
  const st = __inState(el);
  if (!st.dirty) st.val = el.attrs.value === undefined ? "" : el.attrs.value;
  return st.val;
}
function __inCaret(el) {
  const v = __inValue(el);
  return Math.max(0, Math.min(el._in.caret, v.length));
}
function __inAnchor(el) {
  const v = __inValue(el);
  return Math.max(0, Math.min(el._in.anchor, v.length));
}
function __inSetValue(el, v) {
  const st = __inState(el);
  st.dirty = true;
  st.val = v;
  st.caret = v.length;
  st.anchor = v.length;
  st.fv = v;
  __mark();
}
function __inSelect(el, a, b) {
  const st = __inState(el);
  const n = __inValue(el).length;
  st.anchor = Math.max(0, Math.min(a, n));
  st.caret = Math.max(0, Math.min(b, n));
  __caretReset();
  __mark();
}
function __inDisplay(el, v) {
  if (__inType(el) !== "password") return v;
  let s = "";
  for (let i = 0; i < v.length; i++) s += "\u2022";
  return s;
}

// substitui [a, b) por text respeitando maxlength; move o cursor e avisa com o evento input
function __inEdit(el, a, b, text, kind) {
  const st = __inState(el);
  const v = __inValue(el);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const max = el.attrs.maxlength === undefined ? -1 : parseInt(el.attrs.maxlength, 10);
  if (max >= 0 && text !== "") {
    const room = max - (v.length - (hi - lo));
    if (room <= 0) text = "";
    else if (text.length > room) text = text.slice(0, room);
  }
  if (text === "" && lo === hi) return;
  st.val = v.slice(0, lo) + text + v.slice(hi);
  st.dirty = true;
  st.caret = lo + text.length;
  st.anchor = st.caret;
  __caretReset();
  __mark();
  __dispatch(el, new __Event("input", { data: text === "" ? null : text, inputType: kind }));
}

// o valor mudou desde o foco (ou desde o ultimo Enter)? entao dispara change
function __inCommit(el) {
  if (!__inIsText(el) || el._in === null) return;
  const st = el._in;
  if (st.dirty && st.val !== st.fv) {
    st.fv = st.val;
    __dispatch(el, new __Event("change"));
  }
}

function __isWordCh(c) { return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_" || c > "\u007f"; }
function __inWordLeft(v, i) {
  while (i > 0 && !__isWordCh(v.charAt(i - 1))) i--;
  while (i > 0 && __isWordCh(v.charAt(i - 1))) i--;
  return i;
}
function __inWordRight(v, i) {
  while (i < v.length && !__isWordCh(v.charAt(i))) i++;
  while (i < v.length && __isWordCh(v.charAt(i))) i++;
  return i;
}

// ---------- cursor piscando ----------
function __caretBlink() { __caretOn = !__caretOn; __mark(); }
function __caretReset() {
  __caretOn = true;
  if (__caretTimer !== 0) {
    clearInterval(__caretTimer);
    __caretTimer = 0;
  }
  if (__inIsText(__focusEl)) __caretTimer = setInterval(__caretBlink, 530);
}

// ---------- foco ----------
function __focusable(el, byClick) {
  if (el.nodeType !== 1) return false;
  if (el.attrs.disabled !== undefined && (el.tag === "input" || el.tag === "button")) return false;
  if (el.tag === "input") return __inType(el) !== "hidden";
  if (el.tag === "button") return true;
  const ti = el.attrs.tabindex;
  if (ti !== undefined) {
    const n = parseInt(ti, 10);
    if (n === n) return byClick || n >= 0;
  }
  return false;
}

function __setFocus(el) {
  if (el === __focusEl) return;
  const old = __focusEl;
  __focusEl = el;
  __dragIn = null;
  if (old !== null) {
    __inCommit(old);
    if (old._in !== null) old._in.scroll = 0;
    __dispatch(old, new __Event("blur", { bubbles: false }));
    __dispatch(old, new __Event("focusout"));
  }
  if (el !== null) {
    if (__inIsText(el)) __inState(el).fv = __inValue(el);
    __dispatch(el, new __Event("focus", { bubbles: false }));
    __dispatch(el, new __Event("focusin"));
  }
  __caretReset();
  __mark();
}

// Tab / Shift+Tab: proximo campo ou botao na ordem do documento
function __focusMove(dir) {
  __relayoutNow();
  const list = [];
  __walkEl(document, (el) => { if (el._box !== null && __focusable(el, false)) list.push(el); });
  if (list.length === 0) return false;
  let i = list.indexOf(__focusEl);
  if (i < 0) i = dir > 0 ? 0 : list.length - 1;
  else i = (i + dir + list.length) % list.length;
  const el = list[i];
  __setFocus(el);
  if (__inIsText(el)) __inSelect(el, 0, __inValue(el).length);
  return true;
}

// ---------- teclado ----------
// depois do keydown (se nenhum ouvinte chamou preventDefault)
function __keyDefault(el, e) {
  const k = e.key;
  if (k === "Tab") {
    if (__focusMove(e.shiftKey ? -1 : 1)) e.preventDefault();
    return;
  }
  if (el.nodeType !== 1) return;
  if (el.tag === "button" || (el.tag === "input" && __inIsButton(el))) {
    if (k === "Enter") el.click();
    return;
  }
  if (!__inIsText(el)) return;
  const v = __inValue(el);
  const c = __inCaret(el);
  const a = __inAnchor(el);
  const lo = Math.min(a, c);
  const hi = Math.max(a, c);
  const st = el._in;
  const shift = e.shiftKey;
  const ctrl = e.ctrlKey;
  const go = (to) => {
    st.caret = to;
    if (!shift) st.anchor = to;
    __caretReset();
    __mark();
  };
  if (k === "ArrowLeft") {
    if (!shift && lo !== hi) go(lo);
    else go(ctrl ? __inWordLeft(v, c) : Math.max(0, c - 1));
  } else if (k === "ArrowRight") {
    if (!shift && lo !== hi) go(hi);
    else go(ctrl ? __inWordRight(v, c) : Math.min(v.length, c + 1));
  } else if (k === "Home" || k === "ArrowUp") {
    go(0);
  } else if (k === "End" || k === "ArrowDown") {
    go(v.length);
  } else if ((k === "a" || k === "A") && ctrl) {
    __inSelect(el, 0, v.length);
  } else if (k === "Backspace" && __inIsEditable(el)) {
    if (lo !== hi) __inEdit(el, lo, hi, "", "deleteContentBackward");
    else if (c > 0) __inEdit(el, ctrl ? __inWordLeft(v, c) : c - 1, c, "", "deleteContentBackward");
  } else if (k === "Delete" && __inIsEditable(el)) {
    if (lo !== hi) __inEdit(el, lo, hi, "", "deleteContentForward");
    else if (c < v.length) __inEdit(el, c, ctrl ? __inWordRight(v, c) : c + 1, "", "deleteContentForward");
  } else if (k === "Enter") {
    __inCommit(el);
    let f = el.parentNode;
    while (f !== null && f.nodeType === 1 && f.tag !== "form") f = f.parentNode;
    if (f !== null && f.nodeType === 1) __dispatch(f, new __Event("submit"));
  }
}

function __keyUpDefault(el, e) {
  if (e.key === " " && el.nodeType === 1 && (el.tag === "button" || (el.tag === "input" && __inIsButton(el)))) el.click();
}

// WM_CHAR: um caractere digitado (o Windows ja resolveu acentos e teclas mortas)
function __charEvent(code) {
  if (code < 32 || code === 127) return;
  if (__suppressChar) return;
  const el = __focusEl !== null ? __focusEl : document.body;
  const ch = String.fromCharCode(code);
  const evt = new __Event("keypress", {
    key: ch, code: "", keyCode: code, which: code, charCode: code,
    shiftKey: (__mods & 1) !== 0, ctrlKey: (__mods & 2) !== 0, altKey: (__mods & 4) !== 0, metaKey: false,
  });
  if (!__dispatch(el, evt)) return;
  if (!__inIsEditable(el)) return;
  if (__inType(el) === "number" && "0123456789+-.eE".indexOf(ch) < 0) return;
  __inEdit(el, __inAnchor(el), __inCaret(el), ch, "insertText");
}

// ---------- mouse ----------
// indice do caractere mais proximo da coordenada x da janela
function __inIndexAt(el, x) {
  const st = __inState(el);
  const text = __inDisplay(el, __inValue(el));
  if (st.font === 0) return text.length;
  const rel = x - st.cx + st.scroll;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (__pgmeasure(st.font, text.slice(0, mid)) < rel) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && rel - __pgmeasure(st.font, text.slice(0, lo - 1)) < __pgmeasure(st.font, text.slice(0, lo)) - rel) lo--;
  return lo;
}

// mousedown sem preventDefault: foca o campo/botao sob o mouse (ou tira o foco) e posiciona o cursor
function __mouseFocus(target, x, shift) {
  let n = target;
  while (n !== null && n.nodeType === 1 && !__focusable(n, true)) n = n.parentNode;
  if (n === null || n.nodeType !== 1) {
    __setFocus(null);
    return;
  }
  __setFocus(n);
  if (__inIsText(n)) {
    const st = __inState(n);
    const idx = __inIndexAt(n, x);
    st.caret = idx;
    if (!shift) st.anchor = idx;
    __dragIn = n;
    __caretReset();
    __mark();
  }
}

function __mouseDrag(x) {
  if (__dragIn === null) return;
  const st = __inState(__dragIn);
  st.caret = __inIndexAt(__dragIn, x);
  __mark();
}

// ---------- layout e pintura (chamados por prelude-layout.ts) ----------
function __inputBoxSize(el, s, availW, resolve) {
  const extraW = s.padding[1] + s.padding[3] + 2 * s.borderWidth;
  const extraH = s.padding[0] + s.padding[2] + 2 * s.borderWidth;
  const sw = resolve(s.width, availW);
  const sh = resolve(s.height, 0);
  let w;
  if (sw !== null) w = s.borderBox ? sw - extraW : sw;
  else if (__inIsButton(el)) w = __textW(__inLabel(el), s.fontSize, s.bold);
  else {
    let n = parseInt(el.attrs.size, 10);
    if (!(n > 0)) n = 20;
    w = n * s.fontSize * 0.574;
  }
  const h = sh !== null ? (s.borderBox ? sh - extraH : sh) : __lineH(s);
  return { w: Math.max(0, Math.round(w)), h: Math.max(0, Math.round(h)), img: null };
}

// contorno de foco: 2px logo fora da borda
function __inRing(items, el, cx, cy, cw, ch, s) {
  if (__focusEl !== el || s.noOutline) return;
  const bw = s.borderWidth;
  const x = cx - s.padding[3] - bw - 2;
  const y = cy - s.padding[0] - bw - 2;
  const w = cw + s.padding[1] + s.padding[3] + 2 * bw + 4;
  const h = ch + s.padding[0] + s.padding[2] + 2 * bw + 4;
  const c = 0x1a73e8;
  items.push({ kind: "rect", x: x, y: y, w: w, h: 2, color: c });
  items.push({ kind: "rect", x: x, y: y + h - 2, w: w, h: 2, color: c });
  items.push({ kind: "rect", x: x, y: y + 2, w: 2, h: h - 4, color: c });
  items.push({ kind: "rect", x: x + w - 2, y: y + 2, w: 2, h: h - 4, color: c });
}

// conteudo do campo na area (cx, cy, cw, ch): selecao, texto (ou placeholder) e cursor, recortados na area
function __inputItems(items, clipParent, el, cx, cy, cw, ch, s) {
  __inRing(items, el, cx, cy, cw, ch, s);
  const size = Math.round(s.fontSize * 100) / 100;
  const cell = Math.round(s.fontSize * 1.117);
  const ty = Math.round(cy + (ch - cell) / 2);
  const color = el.attrs.disabled !== undefined ? 0x777777 : s.color;
  if (__inIsButton(el)) {
    const label = __inLabel(el);
    if (label !== "") {
      const tw = __textW(label, s.fontSize, s.bold);
      items.push({ kind: "text", x: Math.round(cx + (cw - tw) / 2), y: ty, text: label, color: color, size: size, bold: s.bold });
    }
    return;
  }
  const st = __inState(el);
  const focused = __focusEl === el;
  const text = __inDisplay(el, __inValue(el));
  const font = __fontOf(s.fontSize, s.bold);
  st.cx = cx;
  st.cw = cw;
  st.font = font;
  // rolagem horizontal: o cursor sempre aparece (so no campo com foco; sem foco o texto volta ao inicio)
  let caretX = 0;
  if (focused) {
    const caret = __inCaret(el);
    caretX = __pgmeasure(font, text.slice(0, caret));
    let sc = st.scroll;
    if (caretX - sc > cw - 1) sc = caretX - cw + 1;
    if (caretX - sc < 0) sc = caretX;
    const maxSc = Math.max(0, __pgmeasure(font, text) - cw + 1);
    if (sc > maxSc) sc = maxSc;
    st.scroll = Math.max(0, sc);
  } else {
    st.scroll = 0;
  }
  const clip = { kind: "clip", x: cx, y: cy, w: cw, h: ch, parent: clipParent };
  items.push(clip);
  if (text === "") {
    const ph = el.attrs.placeholder;
    if (ph !== undefined && ph !== "") items.push({ kind: "text", x: cx, y: ty, text: ph, color: 0x757575, size: size, bold: s.bold });
  } else {
    if (focused) {
      const a = __inAnchor(el);
      const c = __inCaret(el);
      if (a !== c) {
        const x1 = cx - st.scroll + __pgmeasure(font, text.slice(0, Math.min(a, c)));
        const x2 = cx - st.scroll + __pgmeasure(font, text.slice(0, Math.max(a, c)));
        items.push({ kind: "rect", x: x1, y: cy, w: x2 - x1, h: ch, color: 0xb3d4fc });
      }
    }
    items.push({ kind: "text", x: cx - st.scroll, y: ty, text: text, color: color, size: size, bold: s.bold });
  }
  if (focused && __caretOn && __inAnchor(el) === __inCaret(el)) {
    const lh = Math.min(ch, __lineH(s));
    items.push({ kind: "rect", x: cx - st.scroll + caretX, y: Math.round(cy + (ch - lh) / 2), w: 1, h: lh, color: s.color });
  }
  items.push({ kind: "unclip" });
}
`;
