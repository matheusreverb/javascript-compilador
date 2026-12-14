/**
 * `globalThis` e `structuredClone`, escritos em JS (incluidos no programa so quando ele os menciona).
 *
 * `globalThis` e um objeto comum. Como no Node (modulo CommonJS), `var`/`function` do topo NAO viram propriedades
 * dele, mas `globalThis.x = 1` faz `x` valer 1 em qualquer lugar, e `globalThis.console`, `globalThis.Math`...
 * apontam para os embutidos (o compilador reescreve esses acessos; ver `rewriteGlobalThis` em prelude.ts).
 * O gerador de codigo manda os identificadores nao declarados para `__gget` (leitura) e para o objeto (escrita).
 */
/** `Math` e `console` usados como valor (`.map(Math.sqrt)`, `const c = console`): objetos de verdade que chamam os embutidos */
export function builtinValueSource(used: Set<string>): string {
  let s = "";
  if (used.has("Math")) {
    const one = ["floor", "ceil", "round", "trunc", "abs", "sqrt", "sin", "cos", "tan", "atan", "exp", "log", "sign", "cbrt", "log2", "log10",
      "asin", "acos", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "expm1", "log1p", "fround", "clz32"];
    const two = ["atan2", "pow", "imul"];
    const rest = ["min", "max", "hypot"];
    const consts = ["PI", "E", "LN2", "LN10", "SQRT2", "LOG2E", "LOG10E", "SQRT1_2"];
    s += "const __bi_Math = {\n";
    for (const c of consts) s += "  " + c + ": Math." + c + ",\n";
    for (const f of one) s += "  " + f + ": (x) => Math." + f + "(x),\n";
    for (const f of two) s += "  " + f + ": (a, b) => Math." + f + "(a, b),\n";
    for (const f of rest) s += "  " + f + ": (...a) => Math." + f + "(...a),\n";
    s += "  random: () => Math.random(),\n};\n";
  }
  if (used.has("console")) {
    s += "const __bi_console = {\n";
    for (const f of ["log", "info", "debug", "error", "warn", "trace"]) s += "  " + f + ": (...a) => console." + f + "(...a),\n";
    s += "};\n";
  }
  return s;
}

export const GLOBAL_SOURCE = String.raw`
const globalThis = {};

function __gget(name) {
  const v = globalThis[name];
  if (v === undefined && !(name in globalThis)) throw new ReferenceError(name + " is not defined");
  return v;
}

function __gset(name, value) {
  if (!(name in globalThis)) throw new ReferenceError(name + " is not defined");
  globalThis[name] = value;
  return value;
}
`;

/** Intl simplificado, em cima de toLocaleString/localeCompare da biblioteca (en, pt, de, es, it, fr) */
export function intlSource(date: boolean): string {
  return String.raw`
function __intlLang(l) {
  const s = Array.isArray(l) ? l[0] : l;
  return s === undefined ? "en" : String(s).slice(0, 2);
}

class __NumberFormat {
  constructor(l, o) {
    this.format = (n) => Number(n).toLocaleString(l, o);
  }
}

class __Collator {
  constructor(l, o) {
    this.compare = (a, b) => String(a).localeCompare(String(b), l, o);
  }
}

class __PluralRules {
  constructor(l, o) {
    this.lang = __intlLang(l);
    this.ord = o !== undefined && o.type === "ordinal";
  }
  select(n) {
    n = Number(n);
    if (this.ord) {
      if (this.lang !== "en") return "other";
      const m10 = n % 10, m100 = n % 100;
      if (m10 === 1 && m100 !== 11) return "one";
      if (m10 === 2 && m100 !== 12) return "two";
      if (m10 === 3 && m100 !== 13) return "few";
      return "other";
    }
    if (this.lang === "pt" || this.lang === "fr") return n >= 0 && n < 2 ? "one" : "other";
    return n === 1 ? "one" : "other";
  }
}

class __ListFormat {
  constructor(l, o) {
    const lang = __intlLang(l);
    const disj = o !== undefined && o.type === "disjunction";
    const unit = o !== undefined && o.type === "unit";
    let word = disj ? "or" : "and";
    if (lang === "pt") word = disj ? "ou" : "e";
    else if (lang === "es") word = disj ? "o" : "y";
    else if (lang === "fr") word = disj ? "ou" : "et";
    else if (lang === "de") word = disj ? "oder" : "und";
    else if (lang === "it") word = disj ? "o" : "e";
    const oxford = lang === "en" && !unit;
    this.format = (list) => {
      const a = [];
      for (let i = 0; i < list.length; i++) a.push(String(list[i]));
      if (a.length === 0) return "";
      if (a.length === 1) return a[0];
      if (unit) return a.join(", ");
      if (a.length === 2) return a[0] + " " + word + " " + a[1];
      return a.slice(0, a.length - 1).join(", ") + (oxford ? ", " : " ") + word + " " + a[a.length - 1];
    };
  }
}
${date ? String.raw`
class __DateTimeFormat {
  constructor(l, o) {
    const time = o !== undefined && (o.hour !== undefined || o.minute !== undefined || o.second !== undefined || o.timeStyle !== undefined);
    this.format = (d) => {
      if (d === undefined) d = new Date();
      return time ? d.toLocaleString(l, o) : d.toLocaleDateString(l, o);
    };
  }
}
` : ""}
const Intl = {
  NumberFormat: __NumberFormat,
  Collator: __Collator,
  PluralRules: __PluralRules,
  ListFormat: __ListFormat,${date ? "\n  DateTimeFormat: __DateTimeFormat," : ""}
};
`;
}

/** structuredClone: as partes de Date/Map/Set/RegExp so entram se o programa usa essas classes */
export function cloneSource(opts: { date: boolean; map: boolean; set: boolean; rx: boolean }): string {
  return String.raw`
function __cloneFail(what) {
  const e = new Error(what + " could not be cloned.");
  e.name = "DataCloneError";
  e.code = 25;
  throw e;
}

function __clone(v, seen, copies) {
  const t = typeof v;
  if (t === "function" || t === "symbol") __cloneFail(t === "function" ? "function" : "Symbol()");
  if (t !== "object" || v === null) return v;
  for (let i = 0; i < seen.length; i++) if (seen[i] === v) return copies[i];
  let c;
  if (Array.isArray(v)) {
    c = [];
    seen.push(v);
    copies.push(c);
    for (let i = 0; i < v.length; i++) c.push(__clone(v[i], seen, copies));
    return c;
  }
${opts.date ? String.raw`  if (v instanceof Date) {
    c = new Date(v.getTime());
    seen.push(v);
    copies.push(c);
    return c;
  }
` : ""}${opts.rx ? String.raw`  if (v instanceof RegExp) {
    c = new RegExp(v.source, v.flags);
    seen.push(v);
    copies.push(c);
    return c;
  }
` : ""}${opts.map ? String.raw`  if (v instanceof Map) {
    c = new Map();
    seen.push(v);
    copies.push(c);
    for (const [k, x] of v) c.set(__clone(k, seen, copies), __clone(x, seen, copies));
    return c;
  }
` : ""}${opts.set ? String.raw`  if (v instanceof Set) {
    c = new Set();
    seen.push(v);
    copies.push(c);
    for (const x of v) c.add(__clone(x, seen, copies));
    return c;
  }
` : ""}  if (v instanceof Error) {
    const n = v.name;
    if (n === "TypeError") c = new TypeError(v.message);
    else if (n === "RangeError") c = new RangeError(v.message);
    else if (n === "SyntaxError") c = new SyntaxError(v.message);
    else if (n === "ReferenceError") c = new ReferenceError(v.message);
    else c = new Error(v.message);
    seen.push(v);
    copies.push(c);
    return c;
  }
  c = {};
  seen.push(v);
  copies.push(c);
  const keys = Object.keys(v);
  for (let i = 0; i < keys.length; i++) c[keys[i]] = __clone(v[keys[i]], seen, copies);
  return c;
}

function structuredClone(value) {
  return __clone(value, [], []);
}
`;
}
