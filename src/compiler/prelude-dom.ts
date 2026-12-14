/**
 * Mini navegador em JS, compilado junto com paginas que usam o DOM de verdade (querySelector, createElement,
 * innerHTML, classList...). Roda dentro do .exe: parser de HTML, CSS (cascata), layout, lista de desenho e eventos.
 * O runtime nativo (rt-page.ts) so oferece a janela: `__pgset` (lista de desenho), `__pgsize`, `__pgtitle`,
 * `__pgfont`, `__pginval` e `__regpg` (callbacks de repintura e de eventos).
 *
 * Esta parte: arvore DOM, parser de HTML, eventos. CSS em prelude-css.ts, layout em prelude-layout.ts.
 */
export const DOM_SOURCE = String.raw`
let __dirty = true;
let __started = false;
let __hoverEl = null;
let __activeEl = null;
let __focusEl = null;
function __mark() { __dirty = true; }

const __VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
const __RAWTEXT = { script: 1, style: 1, title: 1, textarea: 1 };
const __CLOSES_P = { p: 1, div: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, ul: 1, ol: 1, li: 1, section: 1, article: 1, header: 1, footer: 1, nav: 1, main: 1, aside: 1, form: 1, blockquote: 1, hr: 1, table: 1 };
const __NAMED_ENT = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0", copy: "\u00a9", reg: "\u00ae", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", bull: "\u2022", laquo: "\u00ab", raquo: "\u00bb", euro: "\u20ac", times: "\u00d7", middot: "\u00b7" };

function __isSpace(c) { return c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f"; }
function __isAlpha(c) { return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z"); }
function __isNameCh(c) { return __isAlpha(c) || (c >= "0" && c <= "9") || c === "-" || c === "_"; }

function __fromCP(code) {
  if (code <= 65535) return String.fromCharCode(code);
  const c = code - 65536;
  return String.fromCharCode(55296 + (c >> 10)) + String.fromCharCode(56320 + (c & 1023));
}

function __decode(text) {
  if (text.indexOf("&") < 0) return text;
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, body) => {
    if (body.charAt(0) === "#") {
      const code = body.charAt(1) === "x" || body.charAt(1) === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 1114111 ? __fromCP(code) : m;
    }
    const r = __NAMED_ENT[body.toLowerCase()];
    return typeof r === "string" ? r : m;
  });
}

function __escText(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function __escAttr(s) { return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;"); }

// ---------- nos ----------
class __Node {
  constructor(type) {
    this.nodeType = type;
    this.parentNode = null;
    this.childNodes = [];
    this._ls = null;
    this._on = null;
  }
  // onclick = f etc.: registra um ouvinte na primeira atribuicao (como o navegador), depois so troca a funcao
  _setOn(type, fn) {
    if (this._on === null) this._on = {};
    let slot = this._on[type];
    if (slot === undefined) {
      slot = { fn: null };
      this._on[type] = slot;
      const self = this;
      this.addEventListener(type, (e) => { if (typeof slot.fn === "function") slot.fn.call(self, e); });
    }
    slot.fn = fn;
  }
  _getOn(type) {
    if (this._on === null || this._on[type] === undefined) return null;
    return this._on[type].fn;
  }
  get onclick() { return this._getOn("click"); }
  set onclick(f) { this._setOn("click", f); }
  get ondblclick() { return this._getOn("dblclick"); }
  set ondblclick(f) { this._setOn("dblclick", f); }
  get onmousedown() { return this._getOn("mousedown"); }
  set onmousedown(f) { this._setOn("mousedown", f); }
  get onmouseup() { return this._getOn("mouseup"); }
  set onmouseup(f) { this._setOn("mouseup", f); }
  get onmousemove() { return this._getOn("mousemove"); }
  set onmousemove(f) { this._setOn("mousemove", f); }
  get onmouseover() { return this._getOn("mouseover"); }
  set onmouseover(f) { this._setOn("mouseover", f); }
  get onmouseout() { return this._getOn("mouseout"); }
  set onmouseout(f) { this._setOn("mouseout", f); }
  get onkeydown() { return this._getOn("keydown"); }
  set onkeydown(f) { this._setOn("keydown", f); }
  get onkeyup() { return this._getOn("keyup"); }
  set onkeyup(f) { this._setOn("keyup", f); }
  get oninput() { return this._getOn("input"); }
  set oninput(f) { this._setOn("input", f); }
  get onchange() { return this._getOn("change"); }
  set onchange(f) { this._setOn("change", f); }
  get onsubmit() { return this._getOn("submit"); }
  set onsubmit(f) { this._setOn("submit", f); }
  get onfocus() { return this._getOn("focus"); }
  set onfocus(f) { this._setOn("focus", f); }
  get onblur() { return this._getOn("blur"); }
  set onblur(f) { this._setOn("blur", f); }
  get onload() { return this._getOn("load"); }
  set onload(f) { this._setOn("load", f); }
  get firstChild() { return this.childNodes.length > 0 ? this.childNodes[0] : null; }
  get lastChild() { return this.childNodes.length > 0 ? this.childNodes[this.childNodes.length - 1] : null; }
  get nextSibling() {
    const p = this.parentNode;
    if (p === null) return null;
    const i = p.childNodes.indexOf(this);
    return i >= 0 && i + 1 < p.childNodes.length ? p.childNodes[i + 1] : null;
  }
  get previousSibling() {
    const p = this.parentNode;
    if (p === null) return null;
    const i = p.childNodes.indexOf(this);
    return i > 0 ? p.childNodes[i - 1] : null;
  }
  get parentElement() { const p = this.parentNode; return p !== null && p.nodeType === 1 ? p : null; }
  get ownerDocument() { return document; }
  get isConnected() {
    let n = this;
    while (n.parentNode !== null) n = n.parentNode;
    return n === document;
  }
  hasChildNodes() { return this.childNodes.length > 0; }
  contains(other) {
    let n = other;
    while (n !== null && n !== undefined) {
      if (n === this) return true;
      n = n.parentNode;
    }
    return false;
  }
  insertBefore(c, ref) {
    if (c.nodeType === 11) {
      const kids = c.childNodes.slice();
      for (let i = 0; i < kids.length; i++) this.insertBefore(kids[i], ref);
      return c;
    }
    if (c.parentNode !== null) c.parentNode.removeChild(c);
    if (ref === null || ref === undefined) {
      this.childNodes.push(c);
    } else {
      const i = this.childNodes.indexOf(ref);
      if (i < 0) throw new Error("NotFoundError: o no de referencia nao e filho deste no");
      this.childNodes.splice(i, 0, c);
    }
    c.parentNode = this;
    __mark();
    return c;
  }
  appendChild(c) { return this.insertBefore(c, null); }
  removeChild(c) {
    const i = this.childNodes.indexOf(c);
    if (i < 0) throw new Error("NotFoundError: o no nao e filho deste no");
    this.childNodes.splice(i, 1);
    c.parentNode = null;
    __mark();
    return c;
  }
  replaceChild(n, old) {
    this.insertBefore(n, old);
    this.removeChild(old);
    return old;
  }
  remove() { if (this.parentNode !== null) this.parentNode.removeChild(this); }
  _nodesOf(list) {
    const out = [];
    for (let i = 0; i < list.length; i++) out.push(typeof list[i] === "object" && list[i] !== null ? list[i] : new __Text(String(list[i])));
    return out;
  }
  append(...list) { const n = this._nodesOf(list); for (let i = 0; i < n.length; i++) this.appendChild(n[i]); }
  prepend(...list) {
    const n = this._nodesOf(list);
    const first = this.firstChild;
    for (let i = 0; i < n.length; i++) this.insertBefore(n[i], first);
  }
  before(...list) {
    const p = this.parentNode;
    if (p === null) return;
    const n = this._nodesOf(list);
    for (let i = 0; i < n.length; i++) p.insertBefore(n[i], this);
  }
  after(...list) {
    const p = this.parentNode;
    if (p === null) return;
    const next = this.nextSibling;
    const n = this._nodesOf(list);
    for (let i = 0; i < n.length; i++) p.insertBefore(n[i], next);
  }
  replaceWith(...list) {
    const p = this.parentNode;
    if (p === null) return;
    const next = this.nextSibling;
    p.removeChild(this);
    const n = this._nodesOf(list);
    for (let i = 0; i < n.length; i++) p.insertBefore(n[i], next);
  }
  // ---- eventos ----
  addEventListener(type, fn, opts) {
    if (this._ls === null) this._ls = {};
    if (this._ls[type] === undefined) this._ls[type] = [];
    const list = this._ls[type];
    for (let i = 0; i < list.length; i++) if (list[i].fn === fn) return;
    list.push({ fn: fn, once: opts !== undefined && opts !== null && typeof opts === "object" && opts.once === true });
  }
  removeEventListener(type, fn) {
    if (this._ls === null || this._ls[type] === undefined) return;
    const list = this._ls[type];
    for (let i = 0; i < list.length; i++) {
      if (list[i].fn === fn) {
        list.splice(i, 1);
        return;
      }
    }
  }
  dispatchEvent(evt) { return __dispatch(this, evt); }
  // ---- consultas ----
  querySelectorAll(sel) {
    const list = __selList(sel);
    const out = [];
    __collect(this, list, out, false);
    return out;
  }
  querySelector(sel) {
    const list = __selList(sel);
    const out = [];
    __collect(this, list, out, true);
    return out.length > 0 ? out[0] : null;
  }
  getElementsByTagName(tag) {
    const t = String(tag).toLowerCase();
    const out = [];
    __walkEl(this, (el) => { if (t === "*" || el.tag === t) out.push(el); });
    return out;
  }
  getElementsByClassName(names) {
    const want = String(names).split(" ").filter((x) => x !== "");
    const out = [];
    __walkEl(this, (el) => {
      const have = (el.attrs["class"] === undefined ? "" : el.attrs["class"]).split(" ");
      for (let i = 0; i < want.length; i++) if (have.indexOf(want[i]) < 0) return;
      out.push(el);
    });
    return out;
  }
  getElementById(id) {
    let found = null;
    __walkEl(this, (el) => { if (found === null && el.attrs.id === id) found = el; });
    return found;
  }
}

class __Text extends __Node {
  constructor(data) { super(3); this.data = data; }
  get nodeName() { return "#text"; }
  get nodeValue() { return this.data; }
  set nodeValue(v) { this.data = String(v); __mark(); }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); __mark(); }
  get length() { return this.data.length; }
  cloneNode() { return new __Text(this.data); }
}

class __Comment extends __Node {
  constructor(data) { super(8); this.data = data; }
  get nodeName() { return "#comment"; }
  get nodeValue() { return this.data; }
  get textContent() { return this.data; }
  cloneNode() { return new __Comment(this.data); }
}

class __Element extends __Node {
  constructor(tag) {
    super(1);
    this.tag = tag;
    this.attrs = {};
    this._cl = null;
    this._sp = null;
    this._ds = null;
    this._box = null;
    this._sty = null;
    this._gl = null;
    this._in = null;
  }
  get tagName() { return this.tag.toUpperCase(); }
  get nodeName() { return this.tag.toUpperCase(); }
  get localName() { return this.tag; }
  get id() { return this.attrs.id === undefined ? "" : this.attrs.id; }
  set id(v) { this.setAttribute("id", v); }
  get className() { return this.attrs["class"] === undefined ? "" : this.attrs["class"]; }
  set className(v) { this.setAttribute("class", v); }
  get hidden() { return this.attrs.hidden !== undefined; }
  set hidden(v) { if (v) this.setAttribute("hidden", ""); else this.removeAttribute("hidden"); }
  get title() { return this.attrs.title === undefined ? "" : this.attrs.title; }
  set title(v) { this.setAttribute("title", v); }
  // <img>: src reflete o atributo; o tamanho natural vem do PNG embutido (0 se a imagem nao foi encontrada)
  get src() { return this.attrs.src === undefined ? "" : this.attrs.src; }
  set src(v) { this.setAttribute("src", v); }
  get alt() { return this.attrs.alt === undefined ? "" : this.attrs.alt; }
  set alt(v) { this.setAttribute("alt", v); }
  get naturalWidth() { const i = __imgInfo(this); return i === null ? 0 : i.w; }
  get naturalHeight() { const i = __imgInfo(this); return i === null ? 0 : i.h; }
  get complete() { return true; }
  get width() { return this._imgSize(0); }
  set width(v) { this.setAttribute("width", v); if (this._gl !== null) this._gl._resized(); }
  get height() { return this._imgSize(1); }
  set height(v) { this.setAttribute("height", v); if (this._gl !== null) this._gl._resized(); }
  getContext(type, attrs) {
    if (this.tag !== "canvas") return null;
    if (this._gl !== null) return type === "webgl" || type === "experimental-webgl" ? this._gl : null;
    if (__glHook === null || (type !== "webgl" && type !== "experimental-webgl")) return null;
    this._gl = __glHook(this, attrs);
    return this._gl;
  }
  _imgSize(k) {
    const a = parseFloat(this.attrs[k === 0 ? "width" : "height"]);
    if (!isNaN(a)) return a;
    if (this.tag === "canvas") return k === 0 ? 300 : 150;
    const i = __imgInfo(this);
    return i === null ? 0 : k === 0 ? i.w : i.h;
  }
  // <input>: o estado (texto, cursor, selecao) fica em prelude-input.ts
  get value() { return this.tag === "input" ? __inValue(this) : this.attrs.value === undefined ? "" : this.attrs.value; }
  set value(v) {
    const s = v === null || v === undefined ? "" : String(v);
    if (this.tag === "input") __inSetValue(this, s);
    else this.setAttribute("value", s);
  }
  get defaultValue() { return this.attrs.value === undefined ? "" : this.attrs.value; }
  set defaultValue(v) { this.setAttribute("value", v); }
  get placeholder() { return this.attrs.placeholder === undefined ? "" : this.attrs.placeholder; }
  set placeholder(v) { this.setAttribute("placeholder", v); }
  get type() { return this.tag === "input" ? __inType(this) : this.attrs.type === undefined ? "" : this.attrs.type; }
  set type(v) { this.setAttribute("type", v); }
  get name() { return this.attrs.name === undefined ? "" : this.attrs.name; }
  set name(v) { this.setAttribute("name", v); }
  get disabled() { return this.attrs.disabled !== undefined; }
  set disabled(v) { this.toggleAttribute("disabled", !!v); }
  get readOnly() { return this.attrs.readonly !== undefined; }
  set readOnly(v) { this.toggleAttribute("readonly", !!v); }
  get maxLength() { const n = parseInt(this.attrs.maxlength, 10); return n >= 0 ? n : -1; }
  set maxLength(v) { this.setAttribute("maxlength", v); }
  get selectionStart() { return __inIsText(this) ? Math.min(__inCaret(this), __inAnchor(this)) : 0; }
  set selectionStart(v) { if (__inIsText(this)) __inSelect(this, v, Math.max(v, this.selectionEnd)); }
  get selectionEnd() { return __inIsText(this) ? Math.max(__inCaret(this), __inAnchor(this)) : 0; }
  set selectionEnd(v) { if (__inIsText(this)) __inSelect(this, Math.min(this.selectionStart, v), v); }
  setSelectionRange(a, b) { if (__inIsText(this)) __inSelect(this, a, b); }
  select() { if (__inIsText(this)) __inSelect(this, 0, __inValue(this).length); }
  getAttribute(name) { const v = this.attrs[String(name).toLowerCase()]; return v === undefined ? null : v; }
  setAttribute(name, value) { this.attrs[String(name).toLowerCase()] = String(value); __mark(); }
  removeAttribute(name) { delete this.attrs[String(name).toLowerCase()]; __mark(); }
  hasAttribute(name) { return this.attrs[String(name).toLowerCase()] !== undefined; }
  toggleAttribute(name, force) {
    const has = this.hasAttribute(name);
    const want = force === undefined ? !has : !!force;
    if (want && !has) this.setAttribute(name, "");
    else if (!want && has) this.removeAttribute(name);
    return want;
  }
  get classList() {
    if (this._cl === null) this._cl = new __ClassList(this);
    return this._cl;
  }
  get style() {
    if (this._sp === null) this._sp = __styleProxy(this);
    return this._sp;
  }
  get dataset() {
    if (this._ds === null) this._ds = __dataProxy(this);
    return this._ds;
  }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { const c = this.children; return c.length > 0 ? c[0] : null; }
  get lastElementChild() { const c = this.children; return c.length > 0 ? c[c.length - 1] : null; }
  get nextElementSibling() {
    let n = this.nextSibling;
    while (n !== null && n.nodeType !== 1) n = n.nextSibling;
    return n;
  }
  get previousElementSibling() {
    let n = this.previousSibling;
    while (n !== null && n.nodeType !== 1) n = n.previousSibling;
    return n;
  }
  get textContent() {
    let s = "";
    for (let i = 0; i < this.childNodes.length; i++) {
      const c = this.childNodes[i];
      s += c.nodeType === 3 ? c.data : c.nodeType === 1 ? c.textContent : "";
    }
    return s;
  }
  set textContent(v) {
    this._dropKids();
    const s = v === null || v === undefined ? "" : String(v);
    if (s !== "") {
      const t = new __Text(s);
      t.parentNode = this;
      this.childNodes.push(t);
    }
    __mark();
  }
  // descarta os filhos (textContent/innerHTML): eles deixam de pertencer a esta arvore
  _dropKids() {
    const old = this.childNodes;
    for (let i = 0; i < old.length; i++) old[i].parentNode = null;
    this.childNodes = [];
  }
  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }
  get innerHTML() { return __serializeKids(this); }
  set innerHTML(html) {
    this._dropKids();
    const frag = new __Element("#frag");
    __parseHtmlInto(frag, String(html));
    const kids = frag.childNodes;
    for (let i = 0; i < kids.length; i++) {
      kids[i].parentNode = this;
      this.childNodes.push(kids[i]);
    }
    __mark();
  }
  get outerHTML() { return __serialize(this); }
  insertAdjacentHTML(where, html) {
    const frag = new __Element("#frag");
    __parseHtmlInto(frag, String(html));
    const kids = frag.childNodes.slice();
    const w = String(where).toLowerCase();
    for (let i = 0; i < kids.length; i++) {
      kids[i].parentNode = null;
      if (w === "beforeend") this.appendChild(kids[i]);
      else if (w === "afterbegin") this.insertBefore(kids[i], this.childNodes.length > i ? this.childNodes[i] : null);
      else if (w === "beforebegin") this.parentNode.insertBefore(kids[i], this);
      else this.parentNode.insertBefore(kids[i], this.nextSibling === null ? null : this.nextSibling);
    }
  }
  matches(sel) { return __matchesAny(this, __selList(sel)); }
  closest(sel) {
    const list = __selList(sel);
    let n = this;
    while (n !== null && n.nodeType === 1) {
      if (__matchesAny(n, list)) return n;
      n = n.parentNode;
    }
    return null;
  }
  cloneNode(deep) {
    const c = new __Element(this.tag);
    for (const k in this.attrs) c.attrs[k] = this.attrs[k];
    if (deep) {
      for (let i = 0; i < this.childNodes.length; i++) {
        const k = this.childNodes[i].cloneNode(true);
        k.parentNode = c;
        c.childNodes.push(k);
      }
    }
    return c;
  }
  click() { __dispatch(this, new __Event("click")); }
  focus() { __setFocus(this); }
  blur() { if (__focusEl === this) __setFocus(null); }
  getBoundingClientRect() {
    __relayoutNow();
    const b = this._box === null ? { x: 0, y: 0, w: 0, h: 0 } : this._box;
    return { x: b.x, y: b.y, left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h };
  }
  get offsetWidth() { return this.getBoundingClientRect().width; }
  get offsetHeight() { return this.getBoundingClientRect().height; }
  get offsetLeft() { return this.getBoundingClientRect().left; }
  get offsetTop() { return this.getBoundingClientRect().top; }
  get clientWidth() { return this.getBoundingClientRect().width; }
  get clientHeight() { return this.getBoundingClientRect().height; }
}

class __ClassList {
  constructor(el) { this.el = el; }
  _names() { const s = this.el.className; return s === "" ? [] : s.split(" ").filter((x) => x !== ""); }
  _save(list) { this.el.setAttribute("class", list.join(" ")); }
  get length() { return this._names().length; }
  get value() { return this.el.className; }
  item(i) { const n = this._names(); return i < n.length ? n[i] : null; }
  contains(c) { return this._names().indexOf(String(c)) >= 0; }
  add(...cs) {
    const n = this._names();
    for (let i = 0; i < cs.length; i++) if (n.indexOf(String(cs[i])) < 0) n.push(String(cs[i]));
    this._save(n);
  }
  remove(...cs) {
    const n = this._names().filter((x) => cs.indexOf(x) < 0);
    this._save(n);
  }
  toggle(c, force) {
    const has = this.contains(c);
    const want = force === undefined ? !has : !!force;
    if (want && !has) this.add(c);
    else if (!want && has) this.remove(c);
    return want;
  }
  replace(a, b) {
    const n = this._names();
    const i = n.indexOf(String(a));
    if (i < 0) return false;
    n[i] = String(b);
    this._save(n);
    return true;
  }
  forEach(fn) { const n = this._names(); for (let i = 0; i < n.length; i++) fn(n[i], i); }
  toString() { return this.el.className; }
}

// ---------- estilo inline (element.style) ----------
function __kebab(k) {
  let out = "";
  for (let i = 0; i < k.length; i++) {
    const c = k.charAt(i);
    out += c >= "A" && c <= "Z" ? "-" + c.toLowerCase() : c;
  }
  return out;
}
function __camel(k) {
  let out = "";
  for (let i = 0; i < k.length; i++) {
    if (k.charAt(i) === "-" && i + 1 < k.length) { out += k.charAt(i + 1).toUpperCase(); i++; }
    else out += k.charAt(i);
  }
  return out;
}
function __inlineDecls(el) {
  const s = el.attrs.style;
  const out = [];
  if (s === undefined) return out;
  const parts = __splitTop(s, ";");
  for (let i = 0; i < parts.length; i++) {
    const idx = parts[i].indexOf(":");
    if (idx < 0) continue;
    const p = parts[i].slice(0, idx).trim().toLowerCase();
    const v = parts[i].slice(idx + 1).trim();
    if (p !== "" && v !== "") out.push([p, v]);
  }
  return out;
}
function __getInline(el, prop) {
  const d = __inlineDecls(el);
  for (let i = d.length - 1; i >= 0; i--) if (d[i][0] === prop) return d[i][1];
  return "";
}
function __setInline(el, prop, value) {
  const d = __inlineDecls(el);
  let at = -1;
  for (let i = 0; i < d.length; i++) if (d[i][0] === prop) at = i;
  if (value === "") {
    if (at >= 0) d.splice(at, 1);
  } else if (at >= 0) {
    d[at][1] = value;
  } else {
    d.push([prop, value]);
  }
  el.attrs.style = d.map((x) => x[0] + ": " + x[1] + ";").join(" ");
  __mark();
}
function __styleProxy(el) {
  return new Proxy({}, {
    get(t, k) {
      if (k === "setProperty") return (n, v) => { __setInline(el, String(n), String(v)); };
      if (k === "getPropertyValue") return (n) => __getInline(el, String(n));
      if (k === "removeProperty") return (n) => { const old = __getInline(el, String(n)); __setInline(el, String(n), ""); return old; };
      if (k === "cssText") return el.attrs.style === undefined ? "" : el.attrs.style;
      if (typeof k !== "string") return undefined;
      return __getInline(el, __kebab(k));
    },
    set(t, k, v) {
      if (k === "cssText") { el.attrs.style = String(v); __mark(); return true; }
      __setInline(el, __kebab(String(k)), v === null || v === undefined ? "" : String(v));
      return true;
    },
  });
}
function __dataProxy(el) {
  return new Proxy({}, {
    get(t, k) {
      if (typeof k !== "string") return undefined;
      const v = el.attrs["data-" + __kebab(k)];
      return v;
    },
    set(t, k, v) {
      el.setAttribute("data-" + __kebab(String(k)), String(v));
      return true;
    },
    has(t, k) { return el.attrs["data-" + __kebab(String(k))] !== undefined; },
    deleteProperty(t, k) { el.removeAttribute("data-" + __kebab(String(k))); return true; },
  });
}

class __Document extends __Node {
  constructor() { super(9); }
  get nodeName() { return "#document"; }
  get documentElement() {
    for (let i = 0; i < this.childNodes.length; i++) if (this.childNodes[i].nodeType === 1) return this.childNodes[i];
    return null;
  }
  get body() { return this.getElementsByTagName("body")[0] || null; }
  get head() { return this.getElementsByTagName("head")[0] || null; }
  get activeElement() { return __focusEl !== null ? __focusEl : this.body; }
  createElement(tag) { return new __Element(String(tag).toLowerCase()); }
  createTextNode(t) { return new __Text(String(t)); }
  createDocumentFragment() { return new __Node(11); }
  createComment(t) { return new __Comment(String(t)); }
  get title() {
    const t = this.getElementsByTagName("title")[0];
    return t === undefined ? "" : t.textContent.trim().replace(/\s+/g, " ");
  }
  set title(v) {
    let t = this.getElementsByTagName("title")[0];
    if (t === undefined) {
      t = new __Element("title");
      const h = this.head;
      if (h !== null) h.appendChild(t);
    }
    t.textContent = String(v);
    __pgtitle(String(v));
  }
}

const document = new __Document();

// ---------- parser de HTML ----------
function __parseHtmlInto(root, source) {
  const stack = [root];
  const n = source.length;
  let i = 0;
  function addText(text) {
    if (text === "") return;
    const parent = stack[stack.length - 1];
    const last = parent.childNodes.length > 0 ? parent.childNodes[parent.childNodes.length - 1] : null;
    if (last !== null && last.nodeType === 3) {
      last.data += text;
    } else {
      const t = new __Text(text);
      t.parentNode = parent;
      parent.childNodes.push(t);
    }
  }
  while (i < n) {
    if (source.charAt(i) !== "<") {
      let end = source.indexOf("<", i);
      if (end === -1) end = n;
      addText(__decode(source.slice(i, end)));
      i = end;
      continue;
    }
    if (source.slice(i, i + 4) === "<!--") {
      const end = source.indexOf("-->", i + 4);
      const cm = new __Comment(source.slice(i + 4, end === -1 ? n : end));
      cm.parentNode = stack[stack.length - 1];
      cm.parentNode.childNodes.push(cm);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const c1 = source.charAt(i + 1);
    if (c1 === "!" || c1 === "?") {
      const end = source.indexOf(">", i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (c1 === "/") {
      let j = i + 2;
      if (!__isAlpha(source.charAt(j))) { addText("<"); i++; continue; }
      const s = j;
      while (j < n && __isNameCh(source.charAt(j))) j++;
      const tag = source.slice(s, j).toLowerCase();
      while (j < n && __isSpace(source.charAt(j))) j++;
      if (source.charAt(j) !== ">") { addText("<"); i++; continue; }
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === tag) {
          while (stack.length > k) stack.pop();
          break;
        }
      }
      i = j + 1;
      continue;
    }
    if (!__isAlpha(c1)) { addText("<"); i++; continue; }
    let j = i + 1;
    const ns = j;
    while (j < n && __isNameCh(source.charAt(j))) j++;
    const tag = source.slice(ns, j).toLowerCase();
    const attrs = {};
    let selfClosing = false;
    for (;;) {
      while (j < n && __isSpace(source.charAt(j))) j++;
      if (j >= n) break;
      const ch = source.charAt(j);
      if (ch === ">") { j++; break; }
      if (ch === "/" && source.charAt(j + 1) === ">") { selfClosing = true; j += 2; break; }
      if (ch === "/") { j++; continue; }
      const as = j;
      while (j < n) {
        const cc = source.charAt(j);
        if (__isSpace(cc) || cc === "=" || cc === ">" || cc === "/") break;
        j++;
      }
      if (j === as) { j++; continue; }
      const name = source.slice(as, j).toLowerCase();
      while (j < n && __isSpace(source.charAt(j))) j++;
      let value = "";
      if (source.charAt(j) === "=") {
        j++;
        while (j < n && __isSpace(source.charAt(j))) j++;
        const q = source.charAt(j);
        if (q === "\"" || q === "'") {
          let end = source.indexOf(q, j + 1);
          if (end === -1) end = n;
          value = source.slice(j + 1, end);
          j = end === -1 ? n : end + 1;
        } else {
          const vs = j;
          while (j < n && !__isSpace(source.charAt(j)) && source.charAt(j) !== ">") j++;
          value = source.slice(vs, j);
        }
      }
      if (attrs[name] === undefined) attrs[name] = __decode(value);
    }
    i = j;
    const top = stack[stack.length - 1];
    if (__CLOSES_P[tag] === 1 && top.tag === "p") stack.pop();
    if (tag === "li" && stack[stack.length - 1].tag === "li") stack.pop();
    const parent = stack[stack.length - 1];
    const el = new __Element(tag);
    el.attrs = attrs;
    if (__inlineList !== null) for (const k in attrs) if (k.length > 2 && k.startsWith("on")) __inlineList.push({ el: el, type: k.slice(2) });
    el.parentNode = parent;
    parent.childNodes.push(el);
    if (__VOID[tag] === 1 || selfClosing) continue;
    if (__RAWTEXT[tag] === 1) {
      let end = i;
      let found = -1;
      while (end < n) {
        const lt = source.indexOf("</", end);
        if (lt === -1) break;
        if (source.slice(lt + 2, lt + 2 + tag.length).toLowerCase() === tag) { found = lt; break; }
        end = lt + 2;
      }
      const stop = found === -1 ? n : found;
      const raw = source.slice(i, stop);
      if (raw !== "") {
        const t = new __Text(tag === "title" || tag === "textarea" ? __decode(raw) : raw);
        t.parentNode = el;
        el.childNodes.push(t);
      }
      if (found === -1) i = n;
      else {
        const gt = source.indexOf(">", found);
        i = gt === -1 ? n : gt + 1;
      }
      continue;
    }
    stack.push(el);
  }
}

function __serializeKids(node) {
  let s = "";
  const raw = node.nodeType === 1 && (node.tag === "script" || node.tag === "style");
  for (let i = 0; i < node.childNodes.length; i++) {
    const c = node.childNodes[i];
    s += c.nodeType === 3 ? (raw ? c.data : __escText(c.data)) : c.nodeType === 8 ? "<!--" + c.data + "-->" : __serialize(c);
  }
  return s;
}
function __serialize(el) {
  if (el.nodeType === 3) return __escText(el.data);
  let s = "<" + el.tag;
  for (const k in el.attrs) s += " " + k + "=\"" + __escAttr(el.attrs[k]) + "\"";
  s += ">";
  if (__VOID[el.tag] === 1) return s;
  return s + __serializeKids(el) + "</" + el.tag + ">";
}

function __walkEl(node, fn) {
  const kids = node.childNodes;
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (c.nodeType === 1) {
      fn(c);
      __walkEl(c, fn);
    }
  }
}

function __collect(root, list, out, firstOnly) {
  const kids = root.childNodes;
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (c.nodeType !== 1) continue;
    if (__matchesAny(c, list)) {
      out.push(c);
      if (firstOnly) return true;
    }
    if (__collect(c, list, out, firstOnly) && firstOnly) return true;
  }
  return false;
}

// ---------- eventos ----------
class __Event {
  constructor(type, init) {
    this.type = type;
    this.target = null;
    this.currentTarget = null;
    this.bubbles = true;
    this.cancelable = true;
    this.defaultPrevented = false;
    this._stop = false;
    this._stopNow = false;
    if (init !== undefined && init !== null) for (const k in init) this[k] = init[k];
  }
  stopPropagation() { this._stop = true; }
  stopImmediatePropagation() { this._stop = true; this._stopNow = true; }
  preventDefault() { this.defaultPrevented = true; }
}

function __dispatch(target, evt) {
  evt.target = target;
  let node = target;
  while (node !== null && !evt._stop) {
    evt.currentTarget = node;
    try {
      const ls = node._ls === null ? undefined : node._ls[evt.type];
      if (ls !== undefined) {
        const copy = ls.slice();
        for (let i = 0; i < copy.length && !evt._stopNow; i++) {
          if (copy[i].once) node.removeEventListener(evt.type, copy[i].fn);
          copy[i].fn.call(node, evt);
        }
      }
    } catch (e) {
      console.error(e);
    }
    if (!evt.bubbles) break;
    const here = node;
    node = node.parentNode;
    if (node === null && here === document) node = window; // document -> window
  }
  return !evt.defaultPrevented;
}

// atributos on<evento>="codigo" do HTML: o compilador gera a funcao; idx = posicao do elemento na ordem do documento
const Event = __Event;
const CustomEvent = __Event;
let __inlineList = null;
function __domInline(k, fn) {
  const e = __inlineList[k];
  if (e !== undefined) e.el._setOn(e.type, fn);
}

// imagens embutidas na compilacao: { "caminho": [largura, altura, pixels] }; o bitmap nativo so e criado no primeiro uso
let __images = {};
const __imgCache = {};
let __glHook = null; // preenchido pelo prelude do WebGL (so existe se o JS usa getContext)
function __imgInfo(el) {
  if (el.tag === "canvas") {
    // <canvas>: o tamanho vem dos atributos (padrao 300x150) e o bitmap, do contexto WebGL (se houver)
    const g = el._gl;
    return { w: el._imgSize(0), h: el._imgSize(1), hdc: g === null ? 0 : __gldc(g._cv), data: null };
  }
  const src = el.attrs.src;
  if (src === undefined) return null;
  const hit = __imgCache[src];
  if (hit !== undefined) return hit;
  const raw = __images[src];
  const info = raw === undefined ? null : { w: raw[0], h: raw[1], hdc: __pgimg(raw[2], raw[0], raw[1]), data: raw[2] };
  __imgCache[src] = info;
  return info;
}

function __domBoot(html, links, images) {
  __images = images;
  __inlineList = [];
  __parseHtmlInto(document, html);
  const found = __inlineList;
  __inlineList = null;
  __ensureBody();
  __inlineList = found;
  __links = links;
}

function __ensureBody() {
  let html = document.documentElement;
  if (html === null || html.tag !== "html") {
    const h = new __Element("html");
    const kids = document.childNodes;
    document.childNodes = [];
    h.parentNode = document;
    document.childNodes.push(h);
    for (let i = 0; i < kids.length; i++) {
      kids[i].parentNode = h;
      h.childNodes.push(kids[i]);
    }
    html = h;
  }
  if (document.getElementsByTagName("body").length === 0) {
    const body = new __Element("body");
    const keep = [];
    const kids = html.childNodes;
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      if (c.nodeType === 1 && (c.tag === "head" || c.tag === "title" || c.tag === "meta" || c.tag === "link" || c.tag === "style" || c.tag === "base")) keep.push(c);
      else {
        c.parentNode = body;
        body.childNodes.push(c);
      }
    }
    body.parentNode = html;
    keep.push(body);
    html.childNodes = keep;
  }
}
let __links = {};
`;
