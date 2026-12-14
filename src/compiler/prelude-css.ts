/** CSS do mini navegador: parser de folhas e seletores, cascata e estilos calculados (ver prelude-dom.ts). */
export const CSS_SOURCE = String.raw`
// ---------- parser de CSS ----------
function __stripComments(css) {
  if (css.indexOf("/*") < 0) return css;
  const parts = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    const s = css.indexOf("/*", i);
    if (s === -1) { parts.push(css.slice(i)); break; }
    parts.push(css.slice(i, s));
    const e = css.indexOf("*/", s + 2);
    i = e === -1 ? n : e + 2;
  }
  return parts.join("");
}

function __splitTop(text, sep) {
  const out = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quote !== "") {
      if (ch === quote) quote = "";
    } else if (ch === "\"" || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
    } else if (ch === sep && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

const __declCache = {};
function __parseDecls(block) {
  const cached = __declCache[block];
  if (cached !== undefined) return cached;
  const out = [];
  const parts = __splitTop(__stripComments(block), ";");
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    const idx = raw.indexOf(":");
    if (idx < 0) continue;
    const prop = raw.slice(0, idx).trim().toLowerCase();
    let value = raw.slice(idx + 1).trim();
    if (prop === "" || value === "") continue;
    let important = false;
    const m = /\s*!\s*important\s*$/i.exec(value);
    if (m !== null) {
      important = true;
      value = value.slice(0, m.index).trim();
    }
    out.push({ prop: prop, value: value, important: important });
  }
  __declCache[block] = out;
  return out;
}

function __readIdent(src, i) {
  let j = i;
  while (j < src.length) {
    const c = src.charAt(j);
    if (__isNameCh(c) || c === "\\" || c.charCodeAt(0) > 127) j++;
    else break;
  }
  return src.slice(i, j);
}

const __PSEUDOS = { hover: 1, active: 1, focus: 1, "first-child": 1, "last-child": 1, "only-child": 1, "nth-child": 1, "nth-last-child": 1, not: 1, empty: 1, root: 1, checked: 1, disabled: 1, enabled: 1, "first-of-type": 1, "last-of-type": 1 };

function __parseAttrSel(text) {
  const m = /^\s*([A-Za-z_][\w-]*)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?\s*$/.exec(text);
  if (m === null) return null;
  const val = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : m[5];
  return { name: m[1].toLowerCase(), op: m[2] === undefined ? "" : m[2], val: val === undefined ? "" : val };
}

function __parseComplex(src) {
  if (src === "") return null;
  const parts = [];
  const n = src.length;
  let i = 0;
  let a = 0;
  let b = 0;
  let c = 0;
  let pending = " ";
  let first = true;
  while (i < n) {
    while (i < n && __isSpace(src.charAt(i))) i++;
    if (i >= n) break;
    const ch = src.charAt(i);
    if (ch === ">" || ch === "+" || ch === "~") { pending = ch; i++; continue; }
    const comp = { tag: null, id: null, classes: [], attrs: [], pseudos: [] };
    let any = false;
    while (i < n) {
      const k = src.charAt(i);
      if (k === "*") { i++; any = true; }
      else if (k === "#") {
        const r = __readIdent(src, i + 1);
        if (r === "") return null;
        comp.id = r; i += 1 + r.length; a++; any = true;
      } else if (k === ".") {
        const r = __readIdent(src, i + 1);
        if (r === "") return null;
        comp.classes.push(r); i += 1 + r.length; b++; any = true;
      } else if (k === "[") {
        const e = src.indexOf("]", i);
        if (e === -1) return null;
        const at = __parseAttrSel(src.slice(i + 1, e));
        if (at === null) return null;
        comp.attrs.push(at); i = e + 1; b++; any = true;
      } else if (k === ":") {
        if (src.charAt(i + 1) === ":") return null;
        const name = __readIdent(src, i + 1).toLowerCase();
        if (name === "" || __PSEUDOS[name] !== 1) return null;
        i += 1 + name.length;
        let arg = null;
        if (src.charAt(i) === "(") {
          let depth = 0;
          let j = i;
          while (j < n) {
            const cj = src.charAt(j);
            if (cj === "(") depth++;
            else if (cj === ")") { depth--; if (depth === 0) break; }
            j++;
          }
          if (j >= n) return null;
          arg = src.slice(i + 1, j).trim();
          i = j + 1;
        }
        const ps = { name: name, arg: arg, sel: null };
        if (name === "not") {
          ps.sel = __parseSelectors(arg);
          if (ps.sel.length === 0) return null;
        }
        comp.pseudos.push(ps); b++; any = true;
      } else if (__isAlpha(k) || k === "_") {
        const r = __readIdent(src, i);
        comp.tag = r.toLowerCase(); i += r.length; c++; any = true;
      } else break;
    }
    if (!any) return null;
    parts.push({ compound: comp, combinator: first ? null : pending });
    first = false;
    pending = " ";
  }
  if (parts.length === 0) return null;
  return { parts: parts, specificity: a * 10000 + b * 100 + c };
}

function __parseSelectors(text) {
  const out = [];
  const list = __splitTop(text, ",");
  for (let i = 0; i < list.length; i++) {
    const s = __parseComplex(list[i].trim());
    if (s !== null) out.push(s);
  }
  return out;
}

const __selCache = {};
function __selList(sel) {
  const key = String(sel);
  let list = __selCache[key];
  if (list === undefined) {
    list = __parseSelectors(key);
    if (list.length === 0) {
      const e = new SyntaxError("'" + key + "' is not a valid selector");
      e.name = "SyntaxError";
      throw e;
    }
    __selCache[key] = list;
  }
  return list;
}

function __parseCss(source, rules) {
  const css = __stripComments(source);
  const n = css.length;
  let i = 0;
  while (i < n) {
    while (i < n && __isSpace(css.charAt(i))) i++;
    if (i >= n) break;
    if (css.charAt(i) === "@") {
      const brace = css.indexOf("{", i);
      const semi = css.indexOf(";", i);
      if (semi !== -1 && (brace === -1 || semi < brace)) { i = semi + 1; continue; }
      if (brace === -1) break;
      let depth = 0;
      let k = brace;
      for (; k < n; k++) {
        const ck = css.charAt(k);
        if (ck === "{") depth++;
        else if (ck === "}") { depth--; if (depth === 0) { k++; break; } }
      }
      i = k;
      continue;
    }
    const open = css.indexOf("{", i);
    if (open === -1) break;
    const close = css.indexOf("}", open);
    const selectorText = css.slice(i, open);
    const block = css.slice(open + 1, close === -1 ? n : close);
    i = close === -1 ? n : close + 1;
    const selectors = __parseSelectors(selectorText);
    if (selectors.length === 0) continue;
    rules.push({ selectors: selectors, decls: __parseDecls(block), order: rules.length });
  }
}

// ---------- selecao ----------
function __elKids(p) { return p.childNodes.filter((x) => x.nodeType === 1); }
function __prevEl(el) {
  const p = el.parentNode;
  if (p === null) return null;
  const k = p.childNodes;
  let i = k.indexOf(el) - 1;
  while (i >= 0 && k[i].nodeType !== 1) i--;
  return i >= 0 ? k[i] : null;
}

function __nthMatch(arg, idx) {
  const a = arg.replace(/\s+/g, "").toLowerCase();
  if (a === "odd") return idx % 2 === 1;
  if (a === "even") return idx % 2 === 0;
  const m = /^([+-]?\d*)n([+-]\d+)?$/.exec(a);
  if (m !== null) {
    const step = m[1] === "" || m[1] === "+" ? 1 : m[1] === "-" ? -1 : parseInt(m[1], 10);
    const off = m[2] === undefined ? 0 : parseInt(m[2], 10);
    if (step === 0) return idx === off;
    const d = idx - off;
    return d % step === 0 && d / step >= 0;
  }
  return idx === parseInt(a, 10);
}

function __matchPseudo(el, ps) {
  const name = ps.name;
  if (name === "hover") return __hoverEl !== null && el.contains(__hoverEl);
  if (name === "active") return __activeEl !== null && el.contains(__activeEl);
  if (name === "focus") return __focusEl === el;
  if (name === "root") return el.parentNode === document;
  if (name === "empty") return el.childNodes.length === 0;
  if (name === "checked") return el.attrs.checked !== undefined || el._checked === true;
  if (name === "disabled") return el.attrs.disabled !== undefined;
  if (name === "enabled") return el.attrs.disabled === undefined;
  if (name === "not") return !__matchesAny(el, ps.sel);
  const p = el.parentNode;
  if (p === null) return false;
  const sibs = name === "first-of-type" || name === "last-of-type" ? __elKids(p).filter((x) => x.tag === el.tag) : __elKids(p);
  const idx = sibs.indexOf(el);
  if (name === "first-child" || name === "first-of-type") return idx === 0;
  if (name === "last-child" || name === "last-of-type") return idx === sibs.length - 1;
  if (name === "only-child") return sibs.length === 1;
  if (name === "nth-child") return __nthMatch(ps.arg, idx + 1);
  if (name === "nth-last-child") return __nthMatch(ps.arg, sibs.length - idx);
  return false;
}

function __matchCompound(el, c) {
  if (c.tag !== null && el.tag !== c.tag) return false;
  if (c.id !== null && el.attrs.id !== c.id) return false;
  if (c.classes.length > 0) {
    const have = (el.attrs["class"] === undefined ? "" : el.attrs["class"]).split(" ");
    for (let i = 0; i < c.classes.length; i++) if (have.indexOf(c.classes[i]) < 0) return false;
  }
  for (let i = 0; i < c.attrs.length; i++) {
    const at = c.attrs[i];
    const v = el.attrs[at.name];
    if (v === undefined) return false;
    const op = at.op;
    if (op === "=" && v !== at.val) return false;
    if (op === "~=" && v.split(" ").indexOf(at.val) < 0) return false;
    if (op === "^=" && !v.startsWith(at.val)) return false;
    if (op === "$=" && !v.endsWith(at.val)) return false;
    if (op === "*=" && v.indexOf(at.val) < 0) return false;
    if (op === "|=" && v !== at.val && !v.startsWith(at.val + "-")) return false;
  }
  for (let i = 0; i < c.pseudos.length; i++) if (!__matchPseudo(el, c.pseudos[i])) return false;
  return true;
}

function __matchFrom(el, sel, idx) {
  const part = sel.parts[idx];
  if (!__matchCompound(el, part.compound)) return false;
  if (idx === 0) return true;
  const comb = part.combinator;
  if (comb === ">") {
    const p = el.parentNode;
    return p !== null && p.nodeType === 1 && __matchFrom(p, sel, idx - 1);
  }
  if (comb === "+") {
    const s = __prevEl(el);
    return s !== null && __matchFrom(s, sel, idx - 1);
  }
  if (comb === "~") {
    for (let s = __prevEl(el); s !== null; s = __prevEl(s)) if (__matchFrom(s, sel, idx - 1)) return true;
    return false;
  }
  for (let p = el.parentNode; p !== null && p.nodeType === 1; p = p.parentNode) if (__matchFrom(p, sel, idx - 1)) return true;
  return false;
}

function __matchesAny(el, list) {
  for (let i = 0; i < list.length; i++) if (__matchFrom(el, list[i], list[i].parts.length - 1)) return true;
  return false;
}

// ---------- valores ----------
const __COLORS = {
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

// cor como 0xRRGGBB; null = transparente; undefined = nao reconhecida (resultados guardados: as regex sao caras)
const __colorCache = {};
function __parseColor(value) {
  const hit = __colorCache[value];
  if (hit !== undefined) return hit[0];
  const r = __parseColorSlow(value);
  __colorCache[value] = [r];
  return r;
}
function __parseColorSlow(value) {
  const v = value.trim().toLowerCase();
  if (v === "transparent") return null;
  const named = __COLORS[v];
  if (typeof named === "number") return named;
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m !== null) {
    const h = m[1];
    return (parseInt(h.charAt(0) + h.charAt(0), 16) << 16) | (parseInt(h.charAt(1) + h.charAt(1), 16) << 8) | parseInt(h.charAt(2) + h.charAt(2), 16);
  }
  m = /^#([0-9a-f]{6})$/.exec(v);
  if (m !== null) return parseInt(m[1], 16);
  m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*[\d.%]+\s*)?\)$/.exec(v);
  if (m !== null) {
    const c = (s) => Math.max(0, Math.min(255, Math.round(parseFloat(s))));
    return (c(m[1]) << 16) | (c(m[2]) << 8) | c(m[3]);
  }
  return undefined;
}
function __isColorTok(v) { return __parseColor(v) !== undefined; }

const __FONT_KW = { "xx-small": 9, "x-small": 10, small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32 };

const __lenCache = {};
function __lenPx(token, emBase) {
  let ent = __lenCache[token];
  if (ent === undefined) {
    const m = /^(-?[\d.]+)(px|em|rem|pt|%)?$/i.exec(token.trim());
    ent = m === null ? [null] : [parseFloat(m[1]), m[2] === undefined ? "px" : m[2].toLowerCase()];
    __lenCache[token] = ent;
  }
  if (ent[0] === null) return null;
  const n = ent[0];
  const u = ent[1];
  if (u === "px") return n;
  if (u === "em") return n * emBase;
  if (u === "rem") return n * 16;
  if (u === "pt") return (n * 4) / 3;
  return null;
}

// { px } | { pct } | "auto" | undefined
const __pctCache = {};
function __parseLen(token, emBase) {
  const t = token.trim().toLowerCase();
  if (t === "auto") return "auto";
  let pc = __pctCache[t];
  if (pc === undefined) {
    const pct = /^(-?[\d.]+)%$/.exec(t);
    pc = pct === null ? [null] : [parseFloat(pct[1])];
    __pctCache[t] = pc;
  }
  if (pc[0] !== null) return { pct: pc[0] };
  const px = __lenPx(t, emBase);
  return px === null ? undefined : { px: px };
}

function __expandBox(t) {
  if (t.length === 1) return [t[0], t[0], t[0], t[0]];
  if (t.length === 2) return [t[0], t[1], t[0], t[1]];
  if (t.length === 3) return [t[0], t[1], t[2], t[1]];
  if (t.length === 4) return [t[0], t[1], t[2], t[3]];
  return null;
}

const __tokCache = {};
function __tokenize(value) {
  let r = __tokCache[value];
  if (r === undefined) {
    r = __tokenizeSlow(value);
    __tokCache[value] = r;
  }
  return r;
}
function __tokenizeSlow(value) {
  const out = [];
  let depth = 0;
  let cur = "";
  const v = value.trim();
  for (let i = 0; i < v.length; i++) {
    const ch = v.charAt(i);
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (__isSpace(ch) && depth === 0) {
      if (cur !== "") out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur !== "") out.push(cur);
  return out;
}

function __baseStyle() {
  return {
    display: "inline", color: 0x000000, background: null, fontSize: 16, bold: false, textAlign: "left", lineHeight: null,
    width: null, height: null, margin: [0, 0, 0, 0], marginAuto: [false, false], padding: [0, 0, 0, 0],
    borderWidth: 0, borderColor: 0x000000, borderBox: false, listItem: false,
    clipX: false, clipY: false, noOutline: false,
    // border-radius: [[rx, ry] x 4] na ordem TL, TR, BR, BL; cada medida e { px } ou { pct }; null = cantos retos
    radius: null,
  };
}

// 1 a 4 medidas (px/em/%) de um raio, expandidas para os 4 cantos (TL, TR, BR, BL); null se invalido
function __radiusList(text, em) {
  const toks = __tokenize(text.trim());
  if (toks.length === 0 || toks.length > 4) return null;
  const vals = [];
  for (let i = 0; i < toks.length; i++) {
    const v = __parseLen(toks[i], em);
    if (v === undefined || v === "auto" || v === null) return null;
    if ((v.px !== undefined && v.px < 0) || (v.pct !== undefined && v.pct < 0)) return null;
    vals.push(v);
  }
  return __expandBox(vals);
}

const __UA = {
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
  button: "display:inline-block; padding:1px 6px; border:2px solid #767676; background-color:#efefef; font-size:13px; text-align:center; color:#000000",
  input: "display:inline-block; padding:2px 4px; border:1px solid #767676; background-color:#ffffff; font-size:13px; color:#000000",
  hiddeninput: "display:none",
  head: "display:none", script: "display:none", style: "display:none", title: "display:none",
  meta: "display:none", link: "display:none", template: "display:none",
};

const __SILENT = { "font-family": 1, cursor: 1, transition: 1, "user-select": 1, outline: 1, overflow: 1, "white-space": 1 };

function __applyDecl(style, parent, d) {
  const prop = d.prop;
  const v = d.value.trim();
  const lower = v.toLowerCase();
  const parentSize = parent === null ? 16 : parent.fontSize;
  if (prop === "display") {
    if (lower === "none") style.display = "none";
    else if (lower === "block" || lower === "flex" || lower === "grid" || lower === "list-item") style.display = "block";
    else if (lower === "inline-block" || lower === "inline-flex") style.display = "inline-block";
    else if (lower === "inline") style.display = "inline";
    return;
  }
  if (prop === "color") {
    if (__isColorTok(v)) {
      const c = __parseColor(v);
      style.color = c === null || c === undefined ? style.color : c;
    }
    return;
  }
  if (prop === "background" || prop === "background-color") {
    const toks = __tokenize(v);
    for (let i = 0; i < toks.length; i++) {
      if (__isColorTok(toks[i])) {
        const c = __parseColor(toks[i]);
        style.background = c === undefined ? null : c;
        break;
      }
    }
    return;
  }
  if (prop === "font-size") {
    const kw = __FONT_KW[lower];
    if (typeof kw === "number") { style.fontSize = kw; return; }
    const pct = /^([\d.]+)%$/.exec(lower);
    if (pct !== null) { style.fontSize = (parseFloat(pct[1]) / 100) * parentSize; return; }
    const px = __lenPx(lower, parentSize);
    if (px !== null && px > 0) style.fontSize = px;
    return;
  }
  if (prop === "font-weight") {
    const n = parseInt(lower, 10);
    style.bold = lower === "bold" || lower === "bolder" || (n === n && n >= 600);
    return;
  }
  if (prop === "font") {
    const toks = __tokenize(v);
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.toLowerCase() === "bold" || /^[6-9]00$/.test(t)) style.bold = true;
      const first = t.split("/")[0];
      if (/^[\d.]+(px|pt|em|rem)$/i.test(first)) {
        const px = __lenPx(first, parentSize);
        if (px !== null) style.fontSize = px;
      }
    }
    return;
  }
  if (prop === "text-align") {
    style.textAlign = lower === "center" ? "center" : lower === "right" || lower === "end" ? "right" : "left";
    return;
  }
  if (prop === "line-height") {
    if (lower === "normal") { style.lineHeight = null; return; }
    if (/^[\d.]+$/.test(lower)) { style.lineHeight = parseFloat(lower) * style.fontSize; return; }
    const px = __lenPx(lower, style.fontSize);
    if (px !== null) style.lineHeight = px;
    return;
  }
  if (prop === "width" || prop === "height") {
    const len = __parseLen(lower, style.fontSize);
    if (len === "auto") style[prop] = null;
    else if (len !== undefined) style[prop] = len;
    return;
  }
  if (prop === "box-sizing") { style.borderBox = lower === "border-box"; return; }
  if (prop === "outline" || prop === "outline-style") {
    // so interessa o contorno de foco dos campos: "none"/"0" o desliga
    const first = __tokenize(lower)[0];
    if (first !== undefined) style.noOutline = first === "none" || first === "0" || first === "0px";
    return;
  }
  if (prop === "border-radius") {
    // "a b c d / e f g h": horizontais antes da barra, verticais depois (sem barra, os dois sao iguais)
    const parts = lower.split("/");
    const hz = __radiusList(parts[0], style.fontSize);
    const vt = parts.length > 1 ? __radiusList(parts[1], style.fontSize) : hz;
    if (hz === null || vt === null) return;
    style.radius = [[hz[0], vt[0]], [hz[1], vt[1]], [hz[2], vt[2]], [hz[3], vt[3]]];
    return;
  }
  if (prop === "border-top-left-radius" || prop === "border-top-right-radius" ||
      prop === "border-bottom-right-radius" || prop === "border-bottom-left-radius") {
    const toks = __tokenize(lower);
    if (toks.length < 1 || toks.length > 2) return;
    const hz = __radiusList(toks[0], style.fontSize);
    const vt = toks.length > 1 ? __radiusList(toks[1], style.fontSize) : hz;
    if (hz === null || vt === null) return;
    const idx = prop === "border-top-left-radius" ? 0 : prop === "border-top-right-radius" ? 1 : prop === "border-bottom-right-radius" ? 2 : 3;
    if (style.radius === null) style.radius = [[{ px: 0 }, { px: 0 }], [{ px: 0 }, { px: 0 }], [{ px: 0 }, { px: 0 }], [{ px: 0 }, { px: 0 }]];
    style.radius[idx] = [hz[0], vt[0]];
    return;
  }
  if (prop === "overflow" || prop === "overflow-x" || prop === "overflow-y") {
    // so "hidden"/"clip" recortam; "auto"/"scroll" seguem visiveis ate existir rolagem (recortar sem rolar esconderia conteudo)
    const toks = __tokenize(lower);
    if (toks.length === 0) return;
    const clips = (t) => t === "hidden" || t === "clip";
    if (prop === "overflow-x") style.clipX = clips(toks[0]);
    else if (prop === "overflow-y") style.clipY = clips(toks[0]);
    else {
      style.clipX = clips(toks[0]);
      style.clipY = clips(toks.length > 1 ? toks[1] : toks[0]);
    }
    return;
  }
  if (prop === "margin" || prop === "margin-top" || prop === "margin-right" || prop === "margin-bottom" || prop === "margin-left" ||
      prop === "padding" || prop === "padding-top" || prop === "padding-right" || prop === "padding-bottom" || prop === "padding-left") {
    const isMargin = prop.startsWith("margin");
    const target = isMargin ? style.margin : style.padding;
    const toks = __tokenize(lower);
    const vals = toks.map((t) => __parseLen(t, style.fontSize));
    for (let i = 0; i < vals.length; i++) {
      const x = vals[i];
      if (x === undefined || (x !== "auto" && x !== null && x.pct !== undefined)) return;
    }
    const num = (x) => (x === "auto" || x === null || x === undefined || x.px === undefined ? 0 : x.px);
    const dash = prop.indexOf("-");
    if (dash < 0) {
      const box = __expandBox(vals);
      if (box === null) return;
      for (let k = 0; k < 4; k++) target[k] = num(box[k]);
      if (isMargin) style.marginAuto = [box[1] === "auto", box[3] === "auto"];
    } else {
      const side = prop.slice(dash + 1);
      const idx = side === "top" ? 0 : side === "right" ? 1 : side === "bottom" ? 2 : 3;
      target[idx] = num(vals[0]);
      if (isMargin && idx === 1) style.marginAuto[0] = vals[0] === "auto";
      if (isMargin && idx === 3) style.marginAuto[1] = vals[0] === "auto";
    }
    return;
  }
  if (prop === "border" || prop === "border-top" || prop === "border-right" || prop === "border-bottom" || prop === "border-left") {
    if (lower === "none" || lower === "0") { style.borderWidth = 0; return; }
    let width = null;
    let color;
    let styleKw = "";
    const toks = __tokenize(lower);
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      const px = __lenPx(t, style.fontSize);
      if (px !== null) width = px;
      else if (/^(solid|dashed|dotted|double|groove|ridge|inset|outset|none|hidden)$/.test(t)) styleKw = t;
      else if (__isColorTok(t)) color = __parseColor(t);
    }
    style.borderWidth = styleKw === "none" || styleKw === "hidden" ? 0 : width === null ? 3 : width;
    if (color !== undefined) style.borderColor = color === null ? style.borderColor : color;
    else style.borderColor = style.color;
    return;
  }
  if (prop === "border-width") {
    const px = __lenPx(lower, style.fontSize);
    if (px !== null) style.borderWidth = px;
    return;
  }
  if (prop === "border-color") {
    if (__isColorTok(v)) {
      const c = __parseColor(v);
      if (c !== null && c !== undefined) style.borderColor = c;
    }
    return;
  }
  if (prop === "border-style") {
    if (lower === "none" || lower === "hidden") style.borderWidth = 0;
    return;
  }
}

function __applyAll(style, parent, decls, important) {
  for (let i = 0; i < decls.length; i++) if (decls[i].important === important) __applyDecl(style, parent, decls[i]);
}

// Com regras "simples" (cada seletor olha so para o proprio elemento: tag, id, classes), o estilo calculado depende
// apenas do estilo do pai e dos atributos do elemento: elementos iguais compartilham o mesmo objeto (somente leitura).
let __rulesSimple = false;
let __styleMemo = new Map();
let __styleIds = 0;
function __computeStyle(el, parent, rules) {
  if (!__rulesSimple) return __computeStyleNow(el, parent, rules);
  const a = el.attrs;
  const key = (parent === null ? 0 : parent._id) + "|" + el.tag + "|" + a.id + "|" + a["class"] + "|" + a.style + "|" + (a.hidden !== undefined) + "|" + a.type;
  const hit = __styleMemo.get(key);
  if (hit !== undefined) return hit;
  const st = __computeStyleNow(el, parent, rules);
  st._id = ++__styleIds;
  if (__styleMemo.size > 2000) __styleMemo.clear();
  __styleMemo.set(key, st);
  return st;
}

function __computeStyleNow(el, parent, rules) {
  const style = __baseStyle();
  if (parent !== null) {
    style.color = parent.color;
    style.fontSize = parent.fontSize;
    style.bold = parent.bold;
    style.textAlign = parent.textAlign;
    style.lineHeight = parent.lineHeight;
  }
  let uaKey = el.tag;
  if (uaKey === "input") {
    const it = __inType(el);
    uaKey = it === "button" || it === "submit" || it === "reset" ? "button" : it === "hidden" ? "hiddeninput" : "input";
  }
  const ua = __UA[uaKey];
  if (typeof ua === "string") {
    const d = __parseDecls(ua);
    __applyAll(style, parent, d, false);
  }
  if (el.tag === "ul" || el.tag === "ol") style.padding[3] = 40;
  if (el.tag === "li") style.listItem = true;
  if (el.attrs.hidden !== undefined) style.display = "none";

  const matched = [];
  for (let r = 0; r < rules.length; r++) {
    const rule = rules[r];
    let best = -1;
    for (let s = 0; s < rule.selectors.length; s++) {
      const sel = rule.selectors[s];
      if (sel.specificity > best && __matchFrom(el, sel, sel.parts.length - 1)) best = sel.specificity;
    }
    if (best >= 0) matched.push({ rule: rule, spec: best });
  }
  matched.sort((a, b) => a.spec - b.spec || a.rule.order - b.rule.order);
  const decls = [];
  for (let m = 0; m < matched.length; m++) for (let d = 0; d < matched[m].rule.decls.length; d++) decls.push(matched[m].rule.decls[d]);
  const inline = el.attrs.style !== undefined ? __parseDecls(el.attrs.style) : [];
  __applyAll(style, parent, decls, false);
  __applyAll(style, parent, inline, false);
  __applyAll(style, parent, decls, true);
  __applyAll(style, parent, inline, true);
  return style;
}

// regras: <style> do documento e <link rel=stylesheet> (arquivos embutidos pelo compilador), em ordem
let __rulesKey = null;
let __rules = [];
let __hasHover = false;
function __collectRules() {
  const texts = [];
  __walkEl(document, (el) => {
    if (el.tag === "style") texts.push(el.textContent);
    else if (el.tag === "link" && (el.attrs.rel || "").toLowerCase().indexOf("stylesheet") >= 0) {
      const css = __links[el.attrs.href];
      if (typeof css === "string") texts.push(css);
    }
  });
  const key = texts.join("\u0001");
  if (key !== __rulesKey) {
    __rulesKey = key;
    __rules = [];
    for (let i = 0; i < texts.length; i++) __parseCss(texts[i], __rules);
    __hasHover = key.indexOf(":hover") >= 0 || key.indexOf(":active") >= 0 || key.indexOf(":focus") >= 0;
    __styleMemo = new Map();
    __rulesSimple = true;
    for (let i = 0; i < __rules.length && __rulesSimple; i++) {
      const sels = __rules[i].selectors;
      for (let j = 0; j < sels.length; j++) {
        const parts = sels[j].parts;
        if (parts.length !== 1 || parts[0].compound.pseudos.length > 0 || parts[0].compound.attrs.length > 0) __rulesSimple = false;
      }
    }
  }
  return __rules;
}

function __styleTree(el, parent, rules) {
  const s = __computeStyle(el, parent, rules);
  el._sty = s;
  el._box = null;
  const kids = el.childNodes;
  for (let i = 0; i < kids.length; i++) if (kids[i].nodeType === 1) __styleTree(kids[i], s, rules);
}
`;
