/**
 * Layout e pintura do mini navegador: larguras de glifos da Arial, caixas de bloco, linhas de texto, lista de
 * desenho para o runtime nativo, hit-test do mouse e laco de eventos (ver prelude-dom.ts e prelude-css.ts).
 * E um port fiel de src/layout/layout.ts (os testes comparam as duas implementacoes).
 */
export const LAYOUT_SOURCE = String.raw`
const __ARIAL = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const __SPECIAL = { "\u2022": 350, "\u2014": 1000, "\u2013": 556, "\u2026": 1000, "\u00a9": 737, "\u00ae": 737, "\u20ac": 556, "\u00d7": 584, "\u00b7": 278, "\u00ab": 556, "\u00bb": 556, "\u00a0": 278 };
const __ACC_FROM = "\u00e0\u00e1\u00e2\u00e3\u00e4\u00e5\u00e7\u00e8\u00e9\u00ea\u00eb\u00ec\u00ed\u00ee\u00ef\u00f1\u00f2\u00f3\u00f4\u00f5\u00f6\u00f9\u00fa\u00fb\u00fc\u00fd\u00ff\u00c0\u00c1\u00c2\u00c3\u00c4\u00c5\u00c7\u00c8\u00c9\u00ca\u00cb\u00cc\u00cd\u00ce\u00cf\u00d1\u00d2\u00d3\u00d4\u00d5\u00d6\u00d9\u00da\u00db\u00dc\u00dd";
const __ACC_TO = "aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY";

function __glyphW(ch) {
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return __ARIAL[code - 32];
  const sp = __SPECIAL[ch];
  if (typeof sp === "number") return sp;
  const k = __ACC_FROM.indexOf(ch);
  if (k >= 0) return __ARIAL[__ACC_TO.charCodeAt(k) - 32];
  return 556;
}

function __textW(text, size, bold) {
  let units = 0;
  for (let i = 0; i < text.length; i++) units += __glyphW(text.charAt(i));
  return (units * size * (bold ? 1.07 : 1)) / 1000;
}
function __spaceW(size, bold) { return __textW(" ", size, bold); }
function __lineH(s) { return Math.round(s.lineHeight === null ? s.fontSize * 1.15 : s.lineHeight); }

function __textOf(node) {
  if (node.nodeType === 3) return node.data;
  let s = "";
  for (let i = 0; i < node.childNodes.length; i++) s += __textOf(node.childNodes[i]);
  return s;
}

const __SKIP = { head: 1, script: 1, style: 1, title: 1, meta: 1, link: 1, template: 1 };

// Raios dos cantos de uma caixa w x h: [rxTL, ryTL, rxTR, ryTR, rxBR, ryBR, rxBL, ryBL], inteiros. Porcentagem vale sobre a
// largura (horizontal) e a altura (vertical); se a soma dos raios de um lado passa do lado, todos diminuem pelo mesmo fator (CSS).
function __radii(s, w, h) {
  const r = s.radius;
  const out = [];
  for (let c = 0; c < 4; c++) {
    const a = r[c][0];
    const b = r[c][1];
    out.push(Math.max(0, a.px !== undefined ? a.px : (a.pct / 100) * w));
    out.push(Math.max(0, b.px !== undefined ? b.px : (b.pct / 100) * h));
  }
  let f = 1;
  const top = out[0] + out[2];
  const bottom = out[6] + out[4];
  const left = out[1] + out[7];
  const right = out[3] + out[5];
  if (top > w) f = Math.min(f, w / top);
  if (bottom > w) f = Math.min(f, w / bottom);
  if (left > h) f = Math.min(f, h / left);
  if (right > h) f = Math.min(f, h / right);
  for (let i = 0; i < 8; i++) out[i] = Math.round(out[i] * f);
  return out;
}

class __Layouter {
  constructor() {
    this.items = [];
    this.hits = [];
    // recorte (overflow: hidden) aberto no ponto atual: lista encadeada (parent), usada no hit-test
    this.clip = null;
  }
  resolve(len, base) {
    if (len === null) return null;
    return len.px !== undefined ? len.px : (len.pct / 100) * base;
  }

  // posiciona e desenha uma caixa de bloco; devolve o y da borda inferior
  layoutBlock(el, containerX, y, availW) {
    const s = el._sty;
    const bw = s.borderWidth;
    const pt = s.padding[0];
    const pr = s.padding[1];
    const pb = s.padding[2];
    const pl = s.padding[3];
    const extraW = pl + pr + 2 * bw;
    let specifiedW = this.resolve(s.width, availW);
    // <img> como bloco: o tamanho do conteudo vem da imagem
    const im = el.tag === "img" || el.tag === "canvas" ? this.imgBox(el, s, availW) : el.tag === "input" ? this.inputBox(el, s, availW) : null;
    if (im !== null) specifiedW = s.borderBox ? im.w + extraW : im.w;
    let contentW;
    if (specifiedW !== null) contentW = s.borderBox ? specifiedW - extraW : specifiedW;
    else contentW = availW - s.margin[1] - s.margin[3] - extraW;
    contentW = Math.max(0, contentW);
    let marL = s.margin[3];
    if (specifiedW !== null) {
      const free = availW - (contentW + extraW + marL + s.margin[1]);
      if (s.marginAuto[0] && s.marginAuto[1]) marL = free / 2;
      else if (s.marginAuto[1]) marL = free;
    }
    const boxX = Math.round(containerX + marL);
    const boxW = Math.round(contentW + extraW);

    const hitAt = this.hits.length;
    this.hits.push(null);

    const decor = [];
    let bgItem = null;
    let rbox = null;
    if (s.radius !== null) {
      // border-radius: fundo e borda saem num item so (o runtime pinta os cantos); a altura e os raios saem no fim
      rbox = { kind: "rbox", x: boxX, y: y, w: boxW, h: 0, bg: s.background !== null ? s.background : -1, r: null, bw: bw, bc: s.borderColor };
      this.items.push(rbox);
    } else {
      if (bw > 0) {
        for (let k = 0; k < 4; k++) decor.push({ kind: "rect", x: boxX, y: y, w: boxW, h: 0, color: s.borderColor });
      }
      if (s.background !== null) bgItem = { kind: "rect", x: boxX + bw, y: y + bw, w: Math.max(0, boxW - 2 * bw), h: 0, color: s.background };
      if (bgItem !== null) this.items.push(bgItem);
      for (let k = 0; k < decor.length; k++) this.items.push(decor[k]);
    }

    const contentX = boxX + bw + pl;
    const contentY = y + bw + pt;
    // overflow: hidden/clip: o que passar da borda interna (padding box) nao aparece nem recebe o mouse
    const outerClip = this.clip;
    let clipItem = null;
    if (s.clipX || s.clipY) {
      clipItem = { kind: "clip", x: boxX + bw, y: y + bw, w: Math.max(0, boxW - 2 * bw), h: 0, parent: outerClip };
      if (!s.clipX) { clipItem.x = -1000000; clipItem.w = 2000000; }
      this.items.push(clipItem);
      this.clip = clipItem;
    }
    const bottom = this.layoutChildren(el, s, contentX, contentY, contentW);

    let contentH = bottom - contentY;
    const specifiedH = this.resolve(s.height, 0);
    if (specifiedH !== null) contentH = s.borderBox ? specifiedH - pt - pb - 2 * bw : specifiedH;
    if (im !== null) {
      contentH = im.h;
      if (im.img !== null && im.w > 0 && im.h > 0) this.items.push({ kind: "img", x: contentX, y: contentY, w: contentW, h: im.h, img: im.img });
      if (el.tag === "input") __inputItems(this.items, this.clip, el, contentX, contentY, contentW, im.h, s);
    }
    contentH = Math.max(0, Math.round(contentH));
    const boxH = contentH + pt + pb + 2 * bw;

    if (rbox !== null) {
      rbox.h = boxH;
      rbox.r = __radii(s, boxW, boxH);
    }
    if (bgItem !== null) bgItem.h = Math.max(0, boxH - 2 * bw);
    if (decor.length > 0) {
      decor[0].h = bw;
      decor[1].y = y + boxH - bw;
      decor[1].h = bw;
      decor[2].w = bw;
      decor[2].h = boxH;
      decor[3].x = boxX + boxW - bw;
      decor[3].w = bw;
      decor[3].h = boxH;
    }
    if (clipItem !== null) {
      if (s.clipY) clipItem.h = Math.max(0, boxH - 2 * bw);
      else { clipItem.y = -1000000; clipItem.h = 2000000; }
      this.items.push({ kind: "unclip" });
      this.clip = outerClip;
    }
    el._box = { x: boxX, y: y, w: boxW, h: boxH };
    this.hits[hitAt] = { el: el, x: boxX, y: y, w: boxW, h: boxH, clip: outerClip };
    return y + boxH;
  }

  layoutChildren(el, s, x, y, w) {
    let cursor = y;
    let pending = null;
    let run = [];
    const self = this;
    const flushRun = () => {
      if (run.length === 0) return;
      const atoms = [];
      if (s.listItem) {
        atoms.push(self.wordAtom("\u2022", s, null));
        atoms.push(self.spaceAtom(s));
      }
      self.collectInline(run, atoms, null);
      run = [];
      const gap = pending === null ? 0 : pending;
      const h = self.layoutInline(atoms, s, x, cursor + gap, w);
      if (h > 0) {
        cursor += gap + h;
        pending = 0;
      }
    };
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === 3) {
        run.push(child);
        continue;
      }
      if (child.nodeType !== 1) continue;
      if (__SKIP[child.tag] === 1) continue;
      const cs = child._sty;
      if (cs.display === "none") continue;
      if (cs.display === "block") {
        flushRun();
        const gap = pending === null ? cs.margin[0] : Math.max(pending, cs.margin[0]);
        const bottom = this.layoutBlock(child, x, cursor + gap, w);
        cursor = bottom;
        pending = cs.margin[2];
      } else {
        run.push(child);
      }
    }
    flushRun();
    return cursor + (pending === null ? 0 : pending);
  }

  spaceAtom(s) { return { kind: "space", width: __spaceW(s.fontSize, s.bold), style: s }; }
  wordAtom(text, s, owner) { return { kind: "word", text: text, width: __textW(text, s.fontSize, s.bold), style: s, owner: owner }; }

  collectInline(nodes, out, owner) {
    for (let n = 0; n < nodes.length; n++) {
      const node = nodes[n];
      if (node.nodeType === 3) {
        const s = node.parentNode._sty;
        const norm = node.data.replace(/\s+/g, " ");
        if (norm === "") continue;
        const words = norm.split(" ");
        for (let i = 0; i < words.length; i++) {
          const word = words[i];
          if (word === "") {
            if (i === 0 || i === words.length - 1) out.push(this.spaceAtom(s));
            continue;
          }
          if (i > 0) out.push(this.spaceAtom(s));
          out.push(this.wordAtom(word, s, owner));
        }
        continue;
      }
      if (node.nodeType !== 1) continue;
      if (__SKIP[node.tag] === 1) continue;
      const s = node._sty;
      if (s.display === "none") continue;
      if (node.tag === "br") {
        out.push({ kind: "br", style: s });
        continue;
      }
      if (s.display === "inline-block" || node.tag === "img" || node.tag === "canvas" || node.tag === "input") {
        out.push(this.boxAtom(node, s));
        continue;
      }
      this.collectInline(node.childNodes, out, node);
    }
  }

  // tamanho do conteudo de um <img> (sem padding/borda): CSS width/height, senao os atributos, senao o tamanho natural;
  // se so um dos lados e dado, o outro segue a proporcao da imagem
  imgBox(el, s, availW) {
    const info = __imgInfo(el);
    const extraW = s.padding[1] + s.padding[3] + 2 * s.borderWidth;
    const extraH = s.padding[0] + s.padding[2] + 2 * s.borderWidth;
    const nw = info !== null ? info.w : 0;
    const nh = info !== null ? info.h : 0;
    let w = null;
    let h = null;
    const sw = this.resolve(s.width, availW);
    const sh = this.resolve(s.height, 0);
    // no <canvas> os atributos width/height sao o tamanho do desenho (ja em nw/nh), nao um pedido de tamanho na tela
    const aw = el.tag === "canvas" ? NaN : parseFloat(el.attrs.width);
    const ah = el.tag === "canvas" ? NaN : parseFloat(el.attrs.height);
    if (sw !== null) w = s.borderBox ? sw - extraW : sw;
    else if (!isNaN(aw)) w = aw;
    if (sh !== null) h = s.borderBox ? sh - extraH : sh;
    else if (!isNaN(ah)) h = ah;
    if (w === null && h === null) {
      w = nw;
      h = nh;
    } else if (h === null) h = nw > 0 ? (w * nh) / nw : nh;
    else if (w === null) w = nh > 0 ? (h * nw) / nh : nw;
    return { w: Math.max(0, Math.round(w)), h: Math.max(0, Math.round(h)), img: info };
  }

  // tamanho do conteudo de um <input> (sem padding/borda): CSS width/height; senao size="n" (20) caracteres de largura e uma linha de altura
  inputBox(el, s, availW) {
    return __inputBoxSize(el, s, availW, (len, base) => this.resolve(len, base));
  }

  boxAtom(el, s) {
    const text = __textOf(el).replace(/\s+/g, " ").trim();
    const bw = s.borderWidth;
    const pt = s.padding[0];
    const pr = s.padding[1];
    const pb = s.padding[2];
    const pl = s.padding[3];
    if (el.tag === "input") {
      const im = this.inputBox(el, s, 0);
      const iw = im.w + pl + pr + 2 * bw;
      return { kind: "box", el: el, style: s, width: iw + s.margin[1] + s.margin[3], innerW: iw, height: im.h + pt + pb + 2 * bw, text: "", img: null, imgW: im.w, imgH: im.h };
    }
    if (el.tag === "img" || el.tag === "canvas") {
      const im = this.imgBox(el, s, 0);
      const iw = im.w + pl + pr + 2 * bw;
      return { kind: "box", el: el, style: s, width: iw + s.margin[1] + s.margin[3], innerW: iw, height: im.h + pt + pb + 2 * bw, text: "", img: im.img, imgW: im.w, imgH: im.h };
    }
    const specW = this.resolve(s.width, 0);
    const specH = this.resolve(s.height, 0);
    const tw = __textW(text, s.fontSize, s.bold);
    const width = Math.round(specW !== null ? (s.borderBox ? specW : specW + pl + pr + 2 * bw) : tw + pl + pr + 2 * bw);
    const height = Math.round(specH !== null ? (s.borderBox ? specH : specH + pt + pb + 2 * bw) : __lineH(s) + pt + pb + 2 * bw);
    return { kind: "box", el: el, style: s, width: width + s.margin[1] + s.margin[3], innerW: width, height: height, text: text, img: null, imgW: 0, imgH: 0 };
  }

  // quebra em linhas, alinha e emite; devolve a altura usada
  layoutInline(atoms, blockStyle, x, y, availW) {
    const lines = [];
    let line = { pieces: [], width: 0, height: 0 };
    let pendingSpace = null;
    const finish = (minHeight) => {
      if (line.pieces.length > 0 || minHeight > 0) {
        line.height = Math.max(line.height, minHeight);
        lines.push(line);
      }
      line = { pieces: [], width: 0, height: 0 };
      pendingSpace = null;
    };
    for (let i = 0; i < atoms.length; i++) {
      const atom = atoms[i];
      if (atom.kind === "space") {
        if (line.pieces.length > 0) pendingSpace = atom;
        continue;
      }
      if (atom.kind === "br") {
        finish(__lineH(atom.style));
        continue;
      }
      const gap = pendingSpace !== null ? pendingSpace.width : 0;
      if (line.pieces.length > 0 && line.width + gap + atom.width > availW + 0.01) {
        finish(0);
        pendingSpace = null;
      }
      const g = line.pieces.length > 0 ? gap : 0;
      line.pieces.push({ atom: atom, gapBefore: g });
      line.width += g + atom.width;
      line.height = Math.max(line.height, atom.kind === "word" ? __lineH(atom.style) : atom.height);
      pendingSpace = null;
    }
    finish(0);
    if (lines.length === 0) return 0;
    let top = y;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      let startX = x;
      if (blockStyle.textAlign === "center") startX = x + (availW - ln.width) / 2;
      else if (blockStyle.textAlign === "right") startX = x + availW - ln.width;
      this.emitLine(ln.pieces, startX, top, ln.height);
      top += ln.height;
    }
    return top - y;
  }

  emitLine(pieces, startX, top, lineH) {
    let cx = startX;
    let group = null;
    let hit = null;
    const self = this;
    const flushHit = () => {
      if (hit !== null) {
        self.hits.push({ el: hit.el, x: Math.round(hit.x0), y: Math.round(top), w: Math.max(1, Math.round(hit.x1 - hit.x0)), h: lineH, clip: self.clip });
        hit = null;
      }
    };
    const flush = () => {
      if (group === null) return;
      const a = group.atom;
      const cell = Math.round(a.style.fontSize * 1.117);
      const ty = Math.round(top + (lineH - cell) / 2);
      self.items.push({ kind: "text", x: Math.round(group.x), y: ty, text: group.text, color: a.style.color, size: Math.round(a.style.fontSize * 100) / 100, bold: a.style.bold });
      group = null;
    };
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      cx += p.gapBefore;
      const a = p.atom;
      if (a.kind === "word") {
        const same = group !== null && group.atom.style.color === a.style.color && group.atom.style.fontSize === a.style.fontSize && group.atom.style.bold === a.style.bold;
        if (group !== null && same) {
          group.text += (p.gapBefore > 0 ? " " : "") + a.text;
          group.width = cx + a.width - group.x;
        } else {
          flush();
          group = { x: cx, text: a.text, width: a.width, atom: a };
        }
        if (a.owner !== null) {
          if (hit !== null && hit.el === a.owner) hit.x1 = cx + a.width;
          else {
            flushHit();
            hit = { el: a.owner, x0: cx, x1: cx + a.width };
          }
        } else flushHit();
        cx += a.width;
      } else {
        flush();
        flushHit();
        this.emitInlineBox(a, Math.round(cx + a.style.margin[3]), Math.round(top + (lineH - a.height) / 2));
        cx += a.width;
      }
    }
    flush();
    flushHit();
  }

  emitInlineBox(a, x, y) {
    const s = a.style;
    const bw = s.borderWidth;
    if (s.radius !== null) {
      this.items.push({ kind: "rbox", x: x, y: y, w: a.innerW, h: a.height, bg: s.background !== null ? s.background : -1, r: __radii(s, a.innerW, a.height), bw: bw, bc: s.borderColor });
    } else {
      if (s.background !== null) this.items.push({ kind: "rect", x: x + bw, y: y + bw, w: Math.max(0, a.innerW - 2 * bw), h: Math.max(0, a.height - 2 * bw), color: s.background });
      if (bw > 0) {
        const c = s.borderColor;
        this.items.push({ kind: "rect", x: x, y: y, w: a.innerW, h: bw, color: c });
        this.items.push({ kind: "rect", x: x, y: y + a.height - bw, w: a.innerW, h: bw, color: c });
        this.items.push({ kind: "rect", x: x, y: y, w: bw, h: a.height, color: c });
        this.items.push({ kind: "rect", x: x + a.innerW - bw, y: y, w: bw, h: a.height, color: c });
      }
    }
    if (a.img !== null && a.imgW > 0 && a.imgH > 0) {
      this.items.push({ kind: "img", x: x + bw + s.padding[3], y: y + bw + s.padding[0], w: a.imgW, h: a.imgH, img: a.img });
    }
    if (a.el.tag === "input") __inputItems(this.items, this.clip, a.el, x + bw + s.padding[3], y + bw + s.padding[0], a.imgW, a.imgH, s);
    if (a.text !== "") {
      const tw = __textW(a.text, s.fontSize, s.bold);
      const cell = Math.round(s.fontSize * 1.117);
      this.items.push({
        kind: "text", x: Math.round(x + (a.innerW - tw) / 2), y: Math.round(y + (a.height - cell) / 2), text: a.text,
        color: s.color, size: Math.round(s.fontSize * 100) / 100, bold: s.bold,
      });
    }
    a.el._box = { x: x, y: y, w: a.innerW, h: a.height };
    this.hits.push({ el: a.el, x: x, y: y, w: a.innerW, h: a.height, clip: this.clip });
  }
}

// layout do documento inteiro: itens de desenho, hits, tamanho da janela e fundo
function __buildModel() {
  // o elemento com foco saiu do documento (removido, innerHTML...): o foco volta para o corpo
  if (__focusEl !== null && !__focusEl.isConnected) {
    __focusEl = null;
    __dragIn = null;
    __caretReset();
  }
  const rules = __collectRules();
  const html = document.documentElement;
  const body = document.body;
  __styleTree(html, null, rules);
  const L = new __Layouter();
  const bs = body._sty;
  const hs = html._sty;
  const background = bs.background !== null ? bs.background : hs.background !== null ? hs.background : 0xffffff;
  let clientW = 480;
  if (bs.width !== null && bs.width.px !== undefined) {
    const extra = bs.margin[1] + bs.margin[3] + bs.padding[1] + bs.padding[3] + 2 * bs.borderWidth;
    clientW = Math.round(bs.borderBox ? bs.width.px + bs.margin[1] + bs.margin[3] : bs.width.px + extra);
  }
  const bottom = L.layoutBlock(body, 0, bs.margin[0], clientW);
  let clientH = Math.ceil(bottom + bs.margin[2]);
  if (bs.height !== null && bs.height.px !== undefined) clientH = Math.round(bs.height.px + bs.margin[0] + bs.margin[2] + bs.padding[0] + bs.padding[2]);
  clientH = Math.max(clientH, 60);
  return { items: L.items, hits: L.hits, clientW: clientW, clientH: clientH, background: background };
}

// ---------- ponte com o runtime nativo ----------
let __model = null;
let __curW = 0;
let __curH = 0;
const __fontCache = {};
function __fontOf(size, bold) {
  const px = Math.max(1, Math.round(size));
  const key = px + (bold ? "b" : "r");
  let f = __fontCache[key];
  if (f === undefined) {
    f = __pgfont(px, bold ? 1 : 0);
    __fontCache[key] = f;
  }
  return f;
}

function __relayout() {
  __dirty = false;
  const m = __buildModel();
  __model = m;
  const dl = [];
  for (let i = 0; i < m.items.length; i++) {
    const it = m.items[i];
    if (it.kind === "rect") {
      dl.push(0, it.x, it.y, it.w, it.h, it.color);
    } else if (it.kind === "clip") {
      dl.push(2, it.x, it.y, it.w, it.h, 0);
    } else if (it.kind === "unclip") {
      dl.push(3, 0, 0, 0, 0, 0);
    } else if (it.kind === "img") {
      // 2 grupos de 6: [5, x, y, w, h, bitmap] [largura da imagem, altura da imagem, 0, 0, 0, 0]
      dl.push(5, it.x, it.y, it.w, it.h, it.img.hdc);
      dl.push(it.img.w, it.img.h, 0, 0, 0, 0);
    } else if (it.kind === "rbox") {
      // 3 grupos de 6: [4, x, y, w, h, fundo(-1 = nenhum)] [TL, TR, BR: rx, ry] [BL: rx, ry, borda, cor da borda]
      const r = it.r;
      dl.push(4, it.x, it.y, it.w, it.h, it.bg);
      dl.push(r[0], r[1], r[2], r[3], r[4], r[5]);
      dl.push(r[6], r[7], it.bw, it.bc, 0, 0);
    } else {
      dl.push(1, it.x, it.y, it.color, __fontOf(it.size, it.bold), it.text);
    }
  }
  __pgset(dl, m.background);
  if (m.clientW !== __curW || m.clientH !== __curH) {
    __curW = m.clientW;
    __curH = m.clientH;
    __pgsize(m.clientW, m.clientH);
  }
  __pginval();
}
function __relayoutNow() { if (__dirty || __model === null) __relayout(); }
function __pgflush() { if (__started && __dirty) __relayout(); }

// ---------- mouse ----------
// o ponto esta dentro de todos os recortes (overflow: hidden) que cercam o item?
function __clipOk(c, x, y) {
  for (; c !== null; c = c.parent) {
    if (x < c.x || x >= c.x + c.w || y < c.y || y >= c.y + c.h) return false;
  }
  return true;
}
function __hitTest(x, y) {
  __relayoutNow();
  const hits = __model.hits;
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i];
    if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h && __clipOk(h.clip, x, y)) return h.el;
  }
  return document.body;
}

let __buttons = 0;
let __lastX = 0;
let __lastY = 0;
let __mods = 0;

function __mouseEvent(type, el, x, y, button) {
  const b = el._box;
  return new __Event(type, {
    clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y,
    offsetX: b === null ? x : x - b.x, offsetY: b === null ? y : y - b.y,
    button: button, buttons: __buttons,
    shiftKey: (__mods & 1) !== 0, ctrlKey: (__mods & 2) !== 0, altKey: (__mods & 4) !== 0, metaKey: false,
  });
}

// ---------- teclado ----------
const __VK_KEYS = {
  8: ["Backspace", "Backspace"], 9: ["Tab", "Tab"], 13: ["Enter", "Enter"], 16: ["Shift", "ShiftLeft"], 17: ["Control", "ControlLeft"],
  18: ["Alt", "AltLeft"], 19: ["Pause", "Pause"], 20: ["CapsLock", "CapsLock"], 27: ["Escape", "Escape"], 32: [" ", "Space"],
  33: ["PageUp", "PageUp"], 34: ["PageDown", "PageDown"], 35: ["End", "End"], 36: ["Home", "Home"],
  37: ["ArrowLeft", "ArrowLeft"], 38: ["ArrowUp", "ArrowUp"], 39: ["ArrowRight", "ArrowRight"], 40: ["ArrowDown", "ArrowDown"],
  44: ["PrintScreen", "PrintScreen"], 45: ["Insert", "Insert"], 46: ["Delete", "Delete"], 91: ["Meta", "MetaLeft"], 92: ["Meta", "MetaRight"],
  93: ["ContextMenu", "ContextMenu"], 106: ["*", "NumpadMultiply"], 107: ["+", "NumpadAdd"], 109: ["-", "NumpadSubtract"],
  110: [".", "NumpadDecimal"], 111: ["/", "NumpadDivide"], 144: ["NumLock", "NumLock"], 145: ["ScrollLock", "ScrollLock"],
  186: [";", "Semicolon"], 187: ["=", "Equal"], 188: [",", "Comma"], 189: ["-", "Minus"], 190: [".", "Period"], 191: ["/", "Slash"],
  192: ["\u0060", "Backquote"], 219: ["[", "BracketLeft"], 220: ["\\", "Backslash"], 221: ["]", "BracketRight"], 222: ["'", "Quote"],
};

function __keyEvent(type, vk, l) {
  const packed = __pgkey(vk, l);
  const ch = packed & 65535;
  __mods = (packed >> 16) & 15;
  let key = "Unidentified";
  let code = "";
  const ext = ((l >> 24) & 1) === 1;
  const scan = (l >> 16) & 255;
  if (vk >= 65 && vk <= 90) {
    const letter = String.fromCharCode(vk);
    code = "Key" + letter;
    key = ch >= 32 ? String.fromCharCode(ch) : ((__mods & 1) !== 0) !== ((__mods & 8) !== 0) ? letter : letter.toLowerCase();
  } else if (vk >= 48 && vk <= 57) {
    code = "Digit" + String.fromCharCode(vk);
    key = ch >= 32 ? String.fromCharCode(ch) : String.fromCharCode(vk);
  } else if (vk >= 96 && vk <= 105) {
    code = "Numpad" + (vk - 96);
    key = String(vk - 96);
  } else if (vk >= 112 && vk <= 135) {
    key = "F" + (vk - 111);
    code = key;
  } else {
    const k = __VK_KEYS[vk];
    if (k !== undefined) {
      key = k[0];
      code = k[1];
      if (ch >= 32 && vk >= 186) key = String.fromCharCode(ch);
    } else if (ch >= 32) {
      key = String.fromCharCode(ch);
    }
    if (vk === 16 && scan === 54) code = "ShiftRight";
    if (vk === 17 && ext) code = "ControlRight";
    if (vk === 18 && ext) code = "AltRight";
    if (vk === 13 && ext) code = "NumpadEnter";
  }
  const evt = new __Event(type, {
    key: key, code: code, keyCode: vk, which: vk, charCode: 0, repeat: type === "keydown" && ((l >> 30) & 1) === 1,
    shiftKey: (__mods & 1) !== 0, ctrlKey: (__mods & 2) !== 0, altKey: (__mods & 4) !== 0, metaKey: false, location: 0,
  });
  const target = __focusEl !== null ? __focusEl : document.body;
  const ok = __dispatch(target, evt);
  // acao padrao (campos de texto, Tab, Enter em botoes) so se nenhum ouvinte chamou preventDefault
  if (type === "keydown") {
    __suppressChar = !ok;
    if (ok) __keyDefault(target, evt);
  } else if (ok) {
    __keyUpDefault(target, evt);
  }
}

function __pgevent(msg, w, l) {
  if (msg === 256 || msg === 260) { __keyEvent("keydown", w, l); return true; }
  if (msg === 257 || msg === 261) { __keyEvent("keyup", w, l); return true; }
  if (msg === 258) { __charEvent(w); return true; }
  if (msg === 8) {
    __buttons = 0;
    __dispatch(window, new __Event("blur"));
    return true;
  }
  if (msg === 7) {
    __dispatch(window, new __Event("focus"));
    return true;
  }
  if (msg === 522) {
    const delta = w >> 16;
    const target = __hoverEl !== null ? __hoverEl : document.body;
    const we = __mouseEvent("wheel", target, __lastX, __lastY, 0);
    we.deltaY = (-delta * 100) / 120;
    we.deltaX = 0;
    we.deltaMode = 0;
    __dispatch(target, we);
    return true;
  }
  const x = (l << 16) >> 16;
  const y = l >> 16;
  if (msg === 513 || msg === 516 || msg === 519) {
    const button = msg === 513 ? 0 : msg === 516 ? 2 : 1;
    __buttons = __buttons | (button === 0 ? 1 : button === 2 ? 2 : 4);
    __lastX = x;
    __lastY = y;
    const el = __hitTest(x, y);
    if (button === 0) {
      __activeEl = el;
      __downEl = el;
      if (__hasHover) __mark();
    }
    const down = __dispatch(el, __mouseEvent("mousedown", el, x, y, button));
    if (down && button === 0) __mouseFocus(el, x, (__mods & 1) !== 0);
    return true;
  }
  if (msg === 514 || msg === 517 || msg === 520) {
    const button = msg === 514 ? 0 : msg === 517 ? 2 : 1;
    __buttons = __buttons & ~(button === 0 ? 1 : button === 2 ? 2 : 4);
    __lastX = x;
    __lastY = y;
    const el = __hitTest(x, y);
    if (button === 0) {
      __activeEl = null;
      __dragIn = null;
      if (__hasHover) __mark();
    }
    __dispatch(el, __mouseEvent("mouseup", el, x, y, button));
    if (button === 0) __dispatch(el, __mouseEvent("click", el, x, y, 0));
    else if (button === 2) __dispatch(el, __mouseEvent("contextmenu", el, x, y, 2));
    __downEl = null;
    return true;
  }
  if (msg === 512) {
    __lastX = x;
    __lastY = y;
    const el = __hitTest(x, y);
    if (el !== __hoverEl) {
      const old = __hoverEl;
      __hoverEl = el;
      if (old !== null) __dispatch(old, __mouseEvent("mouseout", old, x, y, 0));
      __dispatch(el, __mouseEvent("mouseover", el, x, y, 0));
      if (__hasHover) __mark();
    }
    __dispatch(el, __mouseEvent("mousemove", el, x, y, 0));
    if ((__buttons & 1) !== 0) __mouseDrag(x);
    return true;
  }
  return false;
}
let __downEl = null;

function __domStart() {
  __inlineList = null;
  __regpg(__pgflush, __pgevent);
  __started = true;
  const t0 = document.title;
  __pgtitle(t0 === "" ? "Aplicativo" : t0);
  __dispatch(document, new __Event("DOMContentLoaded"));
  __dispatch(window, new __Event("load"));
  const auto = document.querySelector("[autofocus]");
  if (auto !== null) __setFocus(auto);
  __relayout();
}

// ---------- requestAnimationFrame: quadros a ~60 Hz com cadencia estavel ----------
let __rafQueue = [];
let __rafId = 0;
let __frameAt = 0;
let __rafTimer = false;
function __rafRun() {
  __rafTimer = false;
  const now = performance.now();
  const q = __rafQueue;
  __rafQueue = [];
  for (let i = 0; i < q.length; i++) {
    if (q[i].dead) continue;
    try {
      q[i].cb(now);
    } catch (e) {
      console.error(e);
    }
  }
}
function requestAnimationFrame(cb) {
  const entry = { id: ++__rafId, cb: cb, dead: false };
  __rafQueue.push(entry);
  if (!__rafTimer) {
    __rafTimer = true;
    const now = performance.now();
    let at = __frameAt + 1000 / 60;
    if (at < now - 1000 / 60) at = now; // atrasou: recomeca a cadencia
    __frameAt = at;
    setTimeout(__rafRun, Math.max(0, Math.ceil(at - now)));
  }
  return entry.id;
}
function cancelAnimationFrame(id) {
  for (let i = 0; i < __rafQueue.length; i++) if (__rafQueue[i].id === id) __rafQueue[i].dead = true;
}

class __Window extends __Node {  constructor() {
    super(9);
    this.document = document;
    this.innerWidth = 480;
    this.innerHeight = 600;
  }
  requestAnimationFrame(cb) { return requestAnimationFrame(cb); }
  cancelAnimationFrame(id) { cancelAnimationFrame(id); }
  getComputedStyle(el) {
    __relayoutNow();
    const s = el._sty === null ? __baseStyle() : el._sty;
    const css = (n) => "rgb(" + ((n >> 16) & 255) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ")";
    const b = el._box;
    return {
      display: s.display, color: css(s.color), fontSize: s.fontSize + "px", fontWeight: s.bold ? "700" : "400",
      backgroundColor: s.background === null ? "rgba(0, 0, 0, 0)" : css(s.background),
      width: b === null ? "auto" : b.w + "px", height: b === null ? "auto" : b.h + "px",
    };
  }
}
const window = new __Window();
`;
