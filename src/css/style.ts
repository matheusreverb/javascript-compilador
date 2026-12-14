import type { ElementNode } from "../html/parser";
import { walk } from "../html/parser";
import { parseDeclarations, type ComplexSelector, type Declaration, type Rule } from "./parser";

export type Display = "block" | "inline" | "inline-block" | "none";
export type Length = { px: number } | { pct: number } | null;
export type Box4 = [number, number, number, number]; // topo, direita, baixo, esquerda

export interface Style {
  display: Display;
  color: number; // 0xRRGGBB
  background: number | null;
  fontSize: number;
  bold: boolean;
  textAlign: "left" | "center" | "right";
  lineHeight: number | null; // px; null = normal
  width: Length;
  height: Length;
  margin: Box4;
  marginAuto: [boolean, boolean]; // direita, esquerda
  padding: Box4;
  borderWidth: number;
  borderColor: number;
  borderBox: boolean;
  listItem: boolean;
}

export type StyleMap = Map<ElementNode, Style>;

const NAMED_COLORS: Record<string, number> = {
  black: 0x000000, white: 0xffffff, red: 0xff0000, green: 0x008000, blue: 0x0000ff, yellow: 0xffff00,
  orange: 0xffa500, purple: 0x800080, gray: 0x808080, grey: 0x808080, silver: 0xc0c0c0, navy: 0x000080,
  teal: 0x008080, lime: 0x00ff00, maroon: 0x800000, olive: 0x808000, aqua: 0x00ffff, cyan: 0x00ffff,
  fuchsia: 0xff00ff, magenta: 0xff00ff, pink: 0xffc0cb, brown: 0xa52a2a, gold: 0xffd700,
  lightgray: 0xd3d3d3, lightgrey: 0xd3d3d3, darkgray: 0xa9a9a9, darkgrey: 0xa9a9a9, whitesmoke: 0xf5f5f5,
  crimson: 0xdc143c, tomato: 0xff6347, coral: 0xff7f50, indigo: 0x4b0082, violet: 0xee82ee,
  darkblue: 0x00008b, darkred: 0x8b0000, darkgreen: 0x006400, lightblue: 0xadd8e6, lightgreen: 0x90ee90,
  steelblue: 0x4682b4, royalblue: 0x4169e1, dodgerblue: 0x1e90ff, slategray: 0x708090, dimgray: 0x696969,
  gainsboro: 0xdcdcdc, ivory: 0xfffff0, beige: 0xf5f5dc, khaki: 0xf0e68c, salmon: 0xfa8072,
};

/** Cor como 0xRRGGBB; `null` = transparente; `undefined` = não reconhecida. */
export function parseColor(value: string): number | null | undefined {
  const v = value.trim().toLowerCase();
  if (v === "transparent") return null;
  const named = NAMED_COLORS[v];
  if (named !== undefined) return named;
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) {
    const [r, g, b] = [...m[1]!].map((c) => parseInt(c + c, 16));
    return (r! << 16) | (g! << 8) | b!;
  }
  m = /^#([0-9a-f]{6})$/.exec(v);
  if (m) return parseInt(m[1]!, 16);
  m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*[\d.%]+\s*)?\)$/.exec(v);
  if (m) {
    const c = (s: string) => Math.max(0, Math.min(255, Math.round(parseFloat(s))));
    return (c(m[1]!) << 16) | (c(m[2]!) << 8) | c(m[3]!);
  }
  return undefined;
}

const isColorToken = (v: string): boolean => parseColor(v) !== undefined;

const FONT_SIZE_KEYWORDS: Record<string, number> = {
  "xx-small": 9, "x-small": 10, small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32,
};

/** Converte um valor CSS em px. `em` usa `emBase`; devolve null se não for comprimento. */
function parseLengthPx(token: string, emBase: number): number | null {
  const m = /^(-?[\d.]+)(px|em|rem|pt|%)?$/i.exec(token.trim());
  if (!m) return null;
  const n = parseFloat(m[1]!);
  switch ((m[2] ?? "px").toLowerCase()) {
    case "px": return n;
    case "em": return n * emBase;
    case "rem": return n * 16;
    case "pt": return (n * 4) / 3;
    default: return null; // % tratado à parte
  }
}

function parseLength(token: string, emBase: number): Length | "auto" | undefined {
  const t = token.trim().toLowerCase();
  if (t === "auto") return "auto";
  const pct = /^(-?[\d.]+)%$/.exec(t);
  if (pct) return { pct: parseFloat(pct[1]!) };
  const px = parseLengthPx(t, emBase);
  return px === null ? undefined : { px };
}

function expandBox<T>(tokens: T[]): [T, T, T, T] | null {
  switch (tokens.length) {
    case 1: return [tokens[0]!, tokens[0]!, tokens[0]!, tokens[0]!];
    case 2: return [tokens[0]!, tokens[1]!, tokens[0]!, tokens[1]!];
    case 3: return [tokens[0]!, tokens[1]!, tokens[2]!, tokens[1]!];
    case 4: return [tokens[0]!, tokens[1]!, tokens[2]!, tokens[3]!];
    default: return null;
  }
}

const tokenize = (value: string): string[] => {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of value.trim()) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
};

const baseStyle = (): Style => ({
  display: "inline",
  color: 0x000000,
  background: null,
  fontSize: 16,
  bold: false,
  textAlign: "left",
  lineHeight: null,
  width: null,
  height: null,
  margin: [0, 0, 0, 0],
  marginAuto: [false, false],
  padding: [0, 0, 0, 0],
  borderWidth: 0,
  borderColor: 0x000000,
  borderBox: false,
  listItem: false,
});

/** Estilos do "user agent" (padrão do navegador) por tag. */
const UA: Record<string, string> = {
  html: "display:block",
  body: "display:block; margin:8px",
  div: "display:block", section: "display:block", article: "display:block", header: "display:block",
  footer: "display:block", main: "display:block", nav: "display:block", aside: "display:block",
  form: "display:block", address: "display:block",
  blockquote: "display:block; margin:16px 40px",
  p: "display:block; margin:16px 0",
  h1: "display:block; font-size:32px; font-weight:bold; margin:21px 0",
  h2: "display:block; font-size:24px; font-weight:bold; margin:20px 0",
  h3: "display:block; font-size:19px; font-weight:bold; margin:19px 0",
  h4: "display:block; font-size:16px; font-weight:bold; margin:21px 0",
  h5: "display:block; font-size:13px; font-weight:bold; margin:22px 0",
  h6: "display:block; font-size:11px; font-weight:bold; margin:25px 0",
  ul: "display:block; margin:16px 0; padding-left:40px",
  ol: "display:block; margin:16px 0; padding-left:40px",
  li: "display:block",
  b: "font-weight:bold", strong: "font-weight:bold", a: "color:#0000ee",
  button:
    "display:inline-block; padding:1px 6px; border:2px solid #767676; background-color:#efefef; " +
    "font-size:13px; text-align:center; color:#000000",
  head: "display:none", script: "display:none", style: "display:none", title: "display:none",
  meta: "display:none", link: "display:none", template: "display:none",
};

const UNSUPPORTED_TAGS = new Set(["table", "img", "input", "select", "textarea", "canvas", "svg", "video", "audio", "iframe"]);

const SILENT_PROPS = new Set([
  "font-family", "cursor", "transition", "user-select", "outline", "overflow", "white-space",
]);

interface Ctx {
  warnings: Set<string>;
}

function applyDeclaration(style: Style, parent: Style | null, d: Declaration, ctx: Ctx): void {
  const { prop, value } = d;
  const parentSize = parent?.fontSize ?? 16;
  const v = value.trim();
  const lower = v.toLowerCase();
  const warn = (msg: string) => ctx.warnings.add(msg);

  switch (prop) {
    case "display": {
      if (lower === "none") style.display = "none";
      else if (lower === "block" || lower === "flex" || lower === "grid" || lower === "list-item") {
        style.display = "block";
        if (lower === "flex" || lower === "grid") warn(`display:${lower} tratado como block (layout flex/grid ainda não existe)`);
      } else if (lower === "inline-block" || lower === "inline-flex") style.display = "inline-block";
      else if (lower === "inline") style.display = "inline";
      else warn(`display:${v} não suportado`);
      return;
    }
    case "color": {
      if (isColorToken(v)) style.color = parseColor(v) ?? style.color;
      else if (lower !== "inherit") warn(`Cor não reconhecida: ${v}`);
      return;
    }
    case "background":
    case "background-color": {
      const tok = tokenize(v).find(isColorToken);
      if (tok !== undefined) style.background = parseColor(tok) ?? null;
      else if (!/gradient|url\(/i.test(v)) warn(`Fundo não reconhecido: ${v}`);
      else warn(`background com imagem/gradiente ainda não é suportado`);
      return;
    }
    case "font-size": {
      const kw = FONT_SIZE_KEYWORDS[lower];
      if (kw !== undefined) return void (style.fontSize = kw);
      const pct = /^([\d.]+)%$/.exec(lower);
      if (pct) return void (style.fontSize = (parseFloat(pct[1]!) / 100) * parentSize);
      const px = parseLengthPx(lower, parentSize);
      if (px !== null && px > 0) style.fontSize = px;
      else warn(`font-size não suportado: ${v}`);
      return;
    }
    case "font-weight": {
      const n = parseInt(lower, 10);
      style.bold = lower === "bold" || lower === "bolder" || (Number.isFinite(n) && n >= 600);
      return;
    }
    case "font": {
      // atalho: usamos só o peso e o tamanho
      for (const t of tokenize(v)) {
        if (t.toLowerCase() === "bold" || /^[6-9]00$/.test(t)) style.bold = true;
        const px = /^[\d.]+(px|pt|em|rem)$/i.test(t.split("/")[0]!) ? parseLengthPx(t.split("/")[0]!, parentSize) : null;
        if (px !== null) style.fontSize = px;
      }
      return;
    }
    case "text-align": {
      style.textAlign = lower === "center" ? "center" : lower === "right" || lower === "end" ? "right" : "left";
      return;
    }
    case "line-height": {
      if (lower === "normal") return void (style.lineHeight = null);
      const num = /^[\d.]+$/.exec(lower);
      if (num) return void (style.lineHeight = parseFloat(lower) * style.fontSize);
      const px = parseLengthPx(lower, style.fontSize);
      if (px !== null) style.lineHeight = px;
      else warn(`line-height não suportado: ${v}`);
      return;
    }
    case "width":
    case "height": {
      const len = parseLength(lower, style.fontSize);
      if (len === "auto") style[prop] = null;
      else if (len === undefined) warn(`${prop} não suportado: ${v}`);
      else style[prop] = len;
      return;
    }
    case "box-sizing":
      style.borderBox = lower === "border-box";
      return;
    case "margin":
    case "margin-top":
    case "margin-right":
    case "margin-bottom":
    case "margin-left":
    case "padding":
    case "padding-top":
    case "padding-right":
    case "padding-bottom":
    case "padding-left": {
      const isMargin = prop.startsWith("margin");
      const target = isMargin ? style.margin : style.padding;
      const toks = tokenize(lower);
      const vals = toks.map((t) => parseLength(t, style.fontSize));
      if (vals.some((x) => x === undefined || (x !== "auto" && x !== null && "pct" in x))) {
        warn(`${prop} com valor não suportado: ${v}`);
        return;
      }
      const num = (x: Length | "auto" | undefined): number => (x === "auto" || !x || !("px" in x) ? 0 : x.px);
      const side = prop.split("-")[1];
      if (!side) {
        const box = expandBox(vals);
        if (!box) return void warn(`${prop} inválido: ${v}`);
        for (let k = 0; k < 4; k++) target[k] = num(box[k]);
        if (isMargin) style.marginAuto = [box[1] === "auto", box[3] === "auto"];
      } else {
        const idx = { top: 0, right: 1, bottom: 2, left: 3 }[side as "top"]!;
        target[idx] = num(vals[0]);
        if (isMargin && idx === 1) style.marginAuto[0] = vals[0] === "auto";
        if (isMargin && idx === 3) style.marginAuto[1] = vals[0] === "auto";
      }
      return;
    }
    case "border":
    case "border-top":
    case "border-right":
    case "border-bottom":
    case "border-left": {
      if (prop !== "border") warn(`${prop} aplicado aos quatro lados (só bordas uniformes por enquanto)`);
      if (lower === "none" || lower === "0") return void (style.borderWidth = 0);
      let width: number | null = null;
      let color: number | null | undefined;
      let styleKw = "";
      for (const t of tokenize(lower)) {
        const px = parseLengthPx(t, style.fontSize);
        if (px !== null) width = px;
        else if (/^(solid|dashed|dotted|double|groove|ridge|inset|outset|none|hidden)$/.test(t)) styleKw = t;
        else if (isColorToken(t)) color = parseColor(t);
      }
      style.borderWidth = styleKw === "none" || styleKw === "hidden" ? 0 : (width ?? 3);
      if (color !== undefined) style.borderColor = color ?? style.borderColor;
      else style.borderColor = style.color;
      return;
    }
    case "border-width": {
      const px = parseLengthPx(lower, style.fontSize);
      if (px !== null) style.borderWidth = px;
      return;
    }
    case "border-color": {
      if (isColorToken(v)) style.borderColor = parseColor(v) ?? style.borderColor;
      return;
    }
    case "border-style": {
      if (lower === "none" || lower === "hidden") style.borderWidth = 0;
      return;
    }
    default:
      if (!SILENT_PROPS.has(prop)) warn(`Propriedade CSS ignorada: ${prop}`);
  }
}

// ---------- seletores ----------
function matchesCompound(el: ElementNode, c: ComplexSelector["parts"][number]["compound"]): boolean {
  if (c.tag && el.tag !== c.tag) return false;
  if (c.id && el.attrs["id"] !== c.id) return false;
  if (c.classes.length) {
    const have = (el.attrs["class"] ?? "").split(/\s+/);
    if (!c.classes.every((k) => have.includes(k))) return false;
  }
  return true;
}

function matchesFrom(el: ElementNode, sel: ComplexSelector, idx: number): boolean {
  const part = sel.parts[idx]!;
  if (!matchesCompound(el, part.compound)) return false;
  if (idx === 0) return true;
  if (part.combinator === ">") {
    const p = el.parent;
    return !!p && p.tag !== "#document" && matchesFrom(p, sel, idx - 1);
  }
  for (let p = el.parent; p && p.tag !== "#document"; p = p.parent) {
    if (matchesFrom(p, sel, idx - 1)) return true;
  }
  return false;
}

export const matchesSelector = (el: ElementNode, sel: ComplexSelector): boolean =>
  matchesFrom(el, sel, sel.parts.length - 1);

/** Calcula o estilo de cada elemento (UA + autor + atributo style + herança). */
export function computeStyles(root: ElementNode, rules: Rule[], warnings: string[]): StyleMap {
  const map: StyleMap = new Map();
  const ctx: Ctx = { warnings: new Set() };

  const visit = (el: ElementNode, parent: Style | null) => {
    const style = baseStyle();
    if (parent) {
      style.color = parent.color;
      style.fontSize = parent.fontSize;
      style.bold = parent.bold;
      style.textAlign = parent.textAlign;
      style.lineHeight = parent.lineHeight;
    }
    if (UNSUPPORTED_TAGS.has(el.tag)) ctx.warnings.add(`Elemento <${el.tag}> ainda não é suportado (ignorado)`);

    const apply = (decls: Declaration[]) => {
      for (const d of decls) applyDeclaration(style, parent, d, ctx);
    };
    const ua = UA[el.tag];
    if (ua) apply(parseDeclarations(ua));
    if (el.tag === "ul" || el.tag === "ol") style.padding[3] = 40;
    if (el.tag === "li") style.listItem = true;

    const matched: { rule: Rule; spec: number }[] = [];
    for (const rule of rules) {
      let best = -1;
      for (const sel of rule.selectors) if (matchesSelector(el, sel)) best = Math.max(best, sel.specificity);
      if (best >= 0) matched.push({ rule, spec: best });
    }
    matched.sort((a, b) => a.spec - b.spec || a.rule.order - b.rule.order);
    const decls = matched.flatMap((m) => m.rule.declarations);
    apply(decls.filter((d) => !d.important));
    const inline = el.attrs["style"] ? parseDeclarations(el.attrs["style"]) : [];
    apply(inline.filter((d) => !d.important));
    apply(decls.filter((d) => d.important));
    apply(inline.filter((d) => d.important));

    map.set(el, style);
    for (const c of el.children) if (c.type === "element") visit(c, style);
  };

  for (const c of root.children) if (c.type === "element") visit(c, null);
  walk(root, () => {});
  warnings.push(...ctx.warnings);
  return map;
}
