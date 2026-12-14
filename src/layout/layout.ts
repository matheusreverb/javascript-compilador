import type { ElementNode, HtmlNode } from "../html/parser";
import { findFirst, textContent, walk } from "../html/parser";
import type { Length, Style, StyleMap } from "../css/style";
import { CELL_HEIGHT_FACTOR, LINE_HEIGHT_FACTOR, spaceWidth, textWidth } from "./metrics";

export interface FontSpec {
  size: number;
  bold: boolean;
}

export interface RectItem {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  color: number; // 0xRRGGBB
}

export interface TextItem {
  kind: "text";
  x: number;
  y: number;
  text: string;
  color: number;
  font: number; // índice em PageModel.fonts
  /** Índice do elemento (com id) cujo texto pode ser trocado por JS, ou -1. */
  elem: number;
  /** Continuação de um texto de `elem` já iniciado (some quando o texto é substituído). */
  cont: boolean;
  /** Retângulo e alinhamento usados ao desenhar um texto substituído. */
  box: { x: number; y: number; w: number; h: number; align: "left" | "center" | "right" };
}

export type Item = RectItem | TextItem;

export interface Hit {
  x: number;
  y: number;
  w: number;
  h: number;
  elem: number;
}

export interface PageModel {
  title: string;
  clientW: number;
  clientH: number;
  background: number;
  items: Item[];
  fonts: FontSpec[];
  /** ids do HTML, na ordem do documento; o índice é o "número do elemento". */
  ids: string[];
  hits: Hit[];
  warnings: string[];
}

type Owner = { elem: number; kind: "block" | "inline" } | null;

interface WordAtom {
  kind: "word";
  text: string;
  width: number;
  style: Style;
  owner: Owner;
}
interface SpaceAtom {
  kind: "space";
  width: number;
  style: Style;
}
interface BoxAtom {
  kind: "box";
  el: ElementNode;
  style: Style;
  /** Largura externa (inclui margens laterais); usada na quebra de linha. */
  width: number;
  /** Largura da caixa em si (sem margens). */
  innerW: number;
  height: number;
  text: string;
}
interface BreakAtom {
  kind: "br";
  style: Style;
}
type Atom = WordAtom | SpaceAtom | BoxAtom | BreakAtom;

const SKIP_TAGS = new Set(["head", "script", "style", "title", "meta", "link", "template"]);
const DEFAULT_WIDTH = 480;

const lineHeightOf = (s: Style): number => Math.round(s.lineHeight ?? s.fontSize * LINE_HEIGHT_FACTOR);

class Layouter {
  items: Item[] = [];
  fonts: FontSpec[] = [];
  hits: Hit[] = [];
  ids: string[] = [];
  private idIndex = new Map<ElementNode, number>();
  private seenElem = new Set<number>();

  constructor(private styles: StyleMap) {}

  indexIds(root: ElementNode): void {
    walk(root, (el) => {
      const id = el.attrs["id"];
      if (id && !this.ids.includes(id)) {
        this.idIndex.set(el, this.ids.length);
        this.ids.push(id);
      }
    });
  }

  private style(el: ElementNode): Style {
    return this.styles.get(el)!;
  }

  private fontIndex(s: Style): number {
    const size = Math.round(s.fontSize * 100) / 100;
    let i = this.fonts.findIndex((f) => f.size === size && f.bold === s.bold);
    if (i < 0) {
      i = this.fonts.length;
      this.fonts.push({ size, bold: s.bold });
    }
    return i;
  }

  private resolve(len: Length, base: number): number | null {
    if (!len) return null;
    return "px" in len ? len.px : (len.pct / 100) * base;
  }

  // ---------- caixas de bloco ----------
  /** Posiciona e desenha uma caixa de bloco. Retorna o fundo (y) da borda inferior. */
  layoutBlock(el: ElementNode, containerX: number, y: number, availW: number): number {
    const s = this.style(el);
    const bw = s.borderWidth;
    const [pt, pr, pb, pl] = s.padding;
    const extraW = pl + pr + 2 * bw;

    const specifiedW = this.resolve(s.width, availW);
    let contentW: number;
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

    // fundo e bordas primeiro (altura corrigida depois)
    const decor: RectItem[] = [];
    const bg = s.background;
    if (bw > 0) {
      for (let k = 0; k < 4; k++) decor.push({ kind: "rect", x: boxX, y, w: boxW, h: 0, color: s.borderColor });
    }
    let bgItem: RectItem | null = null;
    if (bg !== null) {
      bgItem = { kind: "rect", x: boxX + bw, y: y + bw, w: Math.max(0, boxW - 2 * bw), h: 0, color: bg };
    }
    // com borda e fundo, o fundo é desenhado primeiro e as 4 bordas por cima
    if (bgItem) this.items.push(bgItem);
    this.items.push(...decor);

    const contentX = boxX + bw + pl;
    const contentY = y + bw + pt;
    const bottom = this.layoutChildren(el, s, contentX, contentY, contentW);

    let contentH = bottom - contentY;
    const specifiedH = this.resolve(s.height, 0);
    if (specifiedH !== null) contentH = s.borderBox ? specifiedH - pt - pb - 2 * bw : specifiedH;
    contentH = Math.max(0, Math.round(contentH));
    const boxH = contentH + pt + pb + 2 * bw;

    if (bgItem) bgItem.h = Math.max(0, boxH - 2 * bw);
    if (bw > 0) {
      const [top, bottomE, left, right] = decor as [RectItem, RectItem, RectItem, RectItem];
      top.h = bw;
      bottomE.y = y + boxH - bw;
      bottomE.h = bw;
      left.w = bw;
      left.h = boxH;
      right.x = boxX + boxW - bw;
      right.w = bw;
      right.h = boxH;
    }

    const idx = this.idIndex.get(el);
    if (idx !== undefined) this.hits.push({ x: boxX, y, w: boxW, h: boxH, elem: idx });
    return y + boxH;
  }

  /** Posiciona os filhos de um bloco; retorna o y logo abaixo do último filho. */
  private layoutChildren(el: ElementNode, s: Style, x: number, y: number, w: number): number {
    let cursor = y;
    let pending: number | null = null; // margem inferior do irmão anterior
    let run: HtmlNode[] = [];

    const flushRun = () => {
      if (run.length === 0) return;
      const ownerBase: Owner = this.idIndex.has(el) ? { elem: this.idIndex.get(el)!, kind: "block" } : null;
      const atoms: Atom[] = [];
      if (s.listItem) {
        atoms.push(...this.wordAtoms("•", s, ownerBase), this.spaceAtom(s));
      }
      this.collectInline(run, atoms, ownerBase);
      run = [];
      const h = this.layoutInline(atoms, s, x, cursor + (pending ?? 0), w);
      if (h > 0) {
        cursor += (pending ?? 0) + h;
        pending = 0;
      }
    };

    for (const child of el.children) {
      if (child.type === "text") {
        run.push(child);
        continue;
      }
      if (SKIP_TAGS.has(child.tag)) continue;
      const cs = this.style(child);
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
    return cursor + (pending ?? 0);
  }

  // ---------- conteúdo em linha ----------
  private spaceAtom(s: Style): SpaceAtom {
    return { kind: "space", width: spaceWidth(s.fontSize, s.bold), style: s };
  }

  private wordAtoms(text: string, s: Style, owner: Owner): Atom[] {
    return [{ kind: "word", text, width: textWidth(text, s.fontSize, s.bold), style: s, owner }];
  }

  private collectInline(nodes: HtmlNode[], out: Atom[], owner: Owner): void {
    for (const node of nodes) {
      if (node.type === "text") {
        const s = this.style(node.parent!);
        const norm = node.text.replace(/\s+/g, " ");
        if (norm === "") continue;
        const words = norm.split(" ");
        words.forEach((word, i) => {
          if (word === "") {
            if (i === 0 || i === words.length - 1) out.push(this.spaceAtom(s));
            return;
          }
          if (i > 0) out.push(this.spaceAtom(s));
          out.push(...this.wordAtoms(word, s, owner));
        });
        continue;
      }
      if (SKIP_TAGS.has(node.tag)) continue;
      const s = this.style(node);
      if (s.display === "none") continue;
      if (node.tag === "br") {
        out.push({ kind: "br", style: s });
        continue;
      }
      if (s.display === "inline-block") {
        out.push(this.boxAtom(node, s));
        continue;
      }
      const idx = this.idIndex.get(node);
      this.collectInline(node.children, out, idx !== undefined ? { elem: idx, kind: "inline" } : owner);
    }
  }

  private boxAtom(el: ElementNode, s: Style): BoxAtom {
    const text = textContent(el).replace(/\s+/g, " ").trim();
    const bw = s.borderWidth;
    const [pt, pr, pb, pl] = s.padding;
    const specW = this.resolve(s.width, 0);
    const specH = this.resolve(s.height, 0);
    const tw = textWidth(text, s.fontSize, s.bold);
    const width = Math.round(specW !== null ? (s.borderBox ? specW : specW + pl + pr + 2 * bw) : tw + pl + pr + 2 * bw);
    const height = Math.round(specH !== null ? (s.borderBox ? specH : specH + pt + pb + 2 * bw) : lineHeightOf(s) + pt + pb + 2 * bw);
    return { kind: "box", el, style: s, width: width + s.margin[1] + s.margin[3], innerW: width, height, text };
  }

  /** Quebra em linhas, alinha e emite. Retorna a altura total usada. */
  private layoutInline(atoms: Atom[], blockStyle: Style, x: number, y: number, availW: number): number {
    interface Piece {
      atom: WordAtom | BoxAtom;
      gapBefore: number; // espaço antes (px) e se é só um espaço lógico
    }
    interface Line {
      pieces: Piece[];
      width: number;
      height: number;
    }
    const lines: Line[] = [];
    let line: Line = { pieces: [], width: 0, height: 0 };
    let pendingSpace: SpaceAtom | null = null;

    const finish = (minHeight = 0) => {
      if (line.pieces.length > 0 || minHeight > 0) {
        line.height = Math.max(line.height, minHeight);
        lines.push(line);
      }
      line = { pieces: [], width: 0, height: 0 };
      pendingSpace = null;
    };

    for (const atom of atoms) {
      if (atom.kind === "space") {
        if (line.pieces.length > 0) pendingSpace = atom;
        continue;
      }
      if (atom.kind === "br") {
        finish(lineHeightOf(atom.style));
        continue;
      }
      const gap: number = pendingSpace ? (pendingSpace as SpaceAtom).width : 0;
      if (line.pieces.length > 0 && line.width + gap + atom.width > availW + 0.01) {
        finish();
        pendingSpace = null;
      }
      const g = line.pieces.length > 0 ? gap : 0;
      line.pieces.push({ atom, gapBefore: g });
      line.width += g + atom.width;
      line.height = Math.max(line.height, atom.kind === "word" ? lineHeightOf(atom.style) : atom.height);
      pendingSpace = null;
    }
    finish();
    if (lines.length === 0) return 0;

    let top = y;
    for (const ln of lines) {
      let startX = x;
      if (blockStyle.textAlign === "center") startX = x + (availW - ln.width) / 2;
      else if (blockStyle.textAlign === "right") startX = x + availW - ln.width;
      this.emitLine(ln.pieces, startX, top, ln.height, blockStyle, x, availW);
      top += ln.height;
    }
    return top - y;
  }

  private emitLine(
    pieces: { atom: WordAtom | BoxAtom; gapBefore: number }[],
    startX: number,
    top: number,
    lineH: number,
    blockStyle: Style,
    blockX: number,
    blockW: number,
  ): void {
    let cx = startX;
    let group: { x: number; text: string; width: number; atom: WordAtom } | null = null;

    const flush = () => {
      if (!group) return;
      const a = group.atom;
      const cell = Math.round(a.style.fontSize * CELL_HEIGHT_FACTOR);
      const ty = Math.round(top + (lineH - cell) / 2);
      const elem = a.owner ? a.owner.elem : -1;
      const cont = elem >= 0 && this.seenElem.has(elem);
      if (elem >= 0) this.seenElem.add(elem);
      const blockOwned = a.owner?.kind === "block";
      this.items.push({
        kind: "text",
        x: Math.round(group.x),
        y: ty,
        text: group.text,
        color: a.style.color,
        font: this.fontIndex(a.style),
        elem,
        cont,
        box: blockOwned
          ? { x: Math.round(blockX), y: Math.round(top), w: Math.round(blockW), h: lineH, align: blockStyle.textAlign }
          : { x: Math.round(group.x), y: Math.round(top), w: Math.max(Math.round(group.width), 1), h: lineH, align: "left" },
      });
      group = null;
    };

    for (const p of pieces) {
      cx += p.gapBefore;
      const a = p.atom;
      if (a.kind === "word") {
        const same =
          group &&
          group.atom.style.color === a.style.color &&
          group.atom.style.fontSize === a.style.fontSize &&
          group.atom.style.bold === a.style.bold &&
          (group.atom.owner?.elem ?? -1) === (a.owner?.elem ?? -1);
        if (group && same) {
          group.text += (p.gapBefore > 0 ? " " : "") + a.text;
          group.width = cx + a.width - group.x;
        } else {
          flush();
          group = { x: cx, text: a.text, width: a.width, atom: a };
        }
        cx += a.width;
      } else {
        flush();
        this.emitInlineBox(a, Math.round(cx + a.style.margin[3]), Math.round(top + (lineH - a.height) / 2));
        cx += a.width;
      }
    }
    flush();
  }

  private emitInlineBox(a: BoxAtom, x: number, y: number): void {
    const s = a.style;
    const bw = s.borderWidth;
    const bgColor = s.background;
    if (bgColor !== null) this.items.push({ kind: "rect", x: x + bw, y: y + bw, w: Math.max(0, a.innerW - 2 * bw), h: Math.max(0, a.height - 2 * bw), color: bgColor });
    if (bw > 0) {
      const c = s.borderColor;
      this.items.push(
        { kind: "rect", x, y, w: a.innerW, h: bw, color: c },
        { kind: "rect", x, y: y + a.height - bw, w: a.innerW, h: bw, color: c },
        { kind: "rect", x, y, w: bw, h: a.height, color: c },
        { kind: "rect", x: x + a.innerW - bw, y, w: bw, h: a.height, color: c },
      );
    }
    const idx = this.idIndex.get(a.el);
    if (a.text !== "") {
      const tw = textWidth(a.text, s.fontSize, s.bold);
      const cell = Math.round(s.fontSize * CELL_HEIGHT_FACTOR);
      const elem = idx ?? -1;
      this.items.push({
        kind: "text",
        x: Math.round(x + (a.innerW - tw) / 2),
        y: Math.round(y + (a.height - cell) / 2),
        text: a.text,
        color: s.color,
        font: this.fontIndex(s),
        elem,
        cont: false,
        box: { x, y, w: a.innerW, h: a.height, align: "center" },
      });
      if (elem >= 0) this.seenElem.add(elem);
    }
    if (idx !== undefined) this.hits.push({ x, y, w: a.innerW, h: a.height, elem: idx });
  }
}

export function layoutPage(doc: ElementNode, styles: StyleMap, warnings: string[]): PageModel {
  const L = new Layouter(styles);
  L.indexIds(doc);

  const html = findFirst(doc, "html");
  const body = findFirst(doc, "body") ?? doc;
  const bs = styles.get(body);
  if (!bs) throw new Error("Documento HTML sem conteúdo");
  const hs = html ? styles.get(html) : undefined;
  const background = bs.background ?? hs?.background ?? 0xffffff;

  // largura do cliente: width do body (se houver) ou 480px
  let clientW = DEFAULT_WIDTH;
  if (bs.width && "px" in bs.width) {
    const extra = bs.margin[1] + bs.margin[3] + bs.padding[1] + bs.padding[3] + 2 * bs.borderWidth;
    clientW = Math.round(bs.borderBox ? bs.width.px + bs.margin[1] + bs.margin[3] : bs.width.px + extra);
  }

  // o body inteiro é uma caixa de bloco; margens do body são tratadas como o espaço do documento
  const gap = bs.margin[0];
  const bottom = L.layoutBlock(body, 0, gap, clientW);
  let clientH = Math.ceil(bottom + bs.margin[2]);
  if (bs.height && "px" in bs.height) clientH = Math.round(bs.height.px + bs.margin[0] + bs.margin[2] + bs.padding[0] + bs.padding[2]);
  clientH = Math.max(clientH, 60);

  const title = (findFirst(doc, "title") ? textContent(findFirst(doc, "title")!).trim() : "") || "Aplicativo";
  return {
    title,
    clientW,
    clientH,
    background,
    items: L.items,
    fonts: L.fonts,
    ids: L.ids,
    hits: L.hits,
    warnings,
  };
}
