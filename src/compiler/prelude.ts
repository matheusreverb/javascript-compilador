import type { Program } from "../js/ast";
import { parse } from "../js/parser";
import { DATE_SOURCE } from "./prelude-date";
import { LIB_SOURCE } from "./prelude-lib";
import { REGEX_SOURCE } from "./prelude-regex";
import { GLOBAL_SOURCE, builtinValueSource, cloneSource, intlSource } from "./prelude-global";
import { PROXY_SOURCE, REFLECT_SOURCE } from "./prelude-proxy";
import { JSON_SOURCE } from "./prelude-json";
import { TYPED_SOURCE } from "./prelude-typed";
import { COLL_CORE_SOURCE, ITER_SOURCE, MAP_SOURCE, SET_SOURCE, WEAK_SOURCE } from "./prelude-iter";

/**
 * Classes de erro padrao, escritas em JS e compiladas junto com o programa (so quando ele usa
 * try/throw ou menciona alguma delas). `__regerr` avisa o runtime, que cria erros como
 * TypeError ao falhar uma operacao (ex.: ler propriedade de undefined).
 */
const ERROR_TYPES = ["TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError"];

const PRELUDE_SOURCE = `
class Error {
  constructor(message, options) {
    if (message !== undefined) this.message = String(message);
    if (options && options.cause !== undefined) this.cause = options.cause;
  }
  get stack() { return this.name + (this.message ? ": " + this.message : "") + "\\n    at <anonymous>"; }
  toString() { return this.message ? this.name + ": " + this.message : this.name; }
}
Error.prototype.name = "Error";
Error.prototype.message = "";
__regerr("Error", Error);
${ERROR_TYPES.map((n) => `class ${n} extends Error {}
${n}.prototype.name = "${n}";
__regerr("${n}", ${n});`).join("\n")}
`;

/**
 * Promises, async/await, timers e laco de eventos, em JS. `async function f() { corpo }` e desacucarada pelo
 * parser em `function f() { return __async(() => { corpo }); }` e `await x` em `__await(x)`; cada chamada
 * assincrona roda numa corrotina (pilha propria, ver __rt_cospawn) que `__await` suspende ate a promessa resolver.
 * Campos `#x` sao propriedades escondidas do console.log.
 */
const ASYNC_SOURCE = String.raw`
class AggregateError extends Error {
  constructor(errors, message) {
    super(message);
    this.errors = errors;
  }
}
AggregateError.prototype.name = "AggregateError";

let __mq = [];
let __mqi = 0;
let __ntq = [];
let __tq = [];
let __imm = [];
let __tseq = 0;
let __unh = [];

function queueMicrotask(fn) {
  if (typeof fn !== "function") throw new TypeError("The callback argument must be of type function");
  __mq.push(fn);
}

function __nextTick(fn, ...args) {
  __ntq.push(() => fn(...args));
}

function __drain() {
  for (;;) {
    while (__ntq.length > 0) {
      const q = __ntq;
      __ntq = [];
      for (const f of q) f();
    }
    while (__mqi < __mq.length) {
      const f = __mq[__mqi];
      __mq[__mqi] = undefined;
      __mqi++;
      f();
    }
    __mq = [];
    __mqi = 0;
    if (__ntq.length === 0) break;
  }
}

function __checkunhandled() {
  if (__unh.length === 0) return;
  const l = __unh;
  __unh = [];
  for (const p of l) {
    if (!p.#h) __uncaught(p.#v);
  }
}

class Promise {
  #s = 0;
  #v = undefined;
  #rs = [];
  #h = false;
  constructor(executor) {
    if (typeof executor !== "function") throw new TypeError("Promise resolver " + String(executor) + " is not a function");
    const fns = __resfns(this);
    try {
      executor(fns[0], fns[1]);
    } catch (e) {
      fns[1](e);
    }
  }
  then(onF, onR) {
    return new Promise((rs, rj) => {
      __then(this, onF, onR, rs, rj);
    });
  }
  catch(onR) {
    return this.then(undefined, onR);
  }
  finally(f) {
    if (typeof f !== "function") return this.then(f, f);
    return this.then(
      (v) => Promise.resolve(f()).then(() => v),
      (e) => Promise.resolve(f()).then(() => { throw e; })
    );
  }
  static resolve(v) {
    if (v instanceof Promise) return v;
    return new Promise((rs) => rs(v));
  }
  static reject(e) {
    return new Promise((rs, rj) => rj(e));
  }
  static all(it) {
    return new Promise((rs, rj) => {
      const items = [...it];
      const out = items.map(() => undefined);
      let left = items.length;
      if (left === 0) {
        rs(out);
        return;
      }
      items.forEach((x, i) => {
        Promise.resolve(x).then((v) => {
          out[i] = v;
          if (--left === 0) rs(out);
        }, rj);
      });
    });
  }
  static allSettled(it) {
    return new Promise((rs) => {
      const items = [...it];
      const out = items.map(() => undefined);
      let left = items.length;
      if (left === 0) {
        rs(out);
        return;
      }
      items.forEach((x, i) => {
        Promise.resolve(x).then(
          (v) => {
            out[i] = { status: "fulfilled", value: v };
            if (--left === 0) rs(out);
          },
          (e) => {
            out[i] = { status: "rejected", reason: e };
            if (--left === 0) rs(out);
          }
        );
      });
    });
  }
  static race(it) {
    return new Promise((rs, rj) => {
      for (const x of it) Promise.resolve(x).then(rs, rj);
    });
  }
  static any(it) {
    return new Promise((rs, rj) => {
      const items = [...it];
      const errs = items.map(() => undefined);
      let left = items.length;
      if (left === 0) {
        rj(new AggregateError([], "All promises were rejected"));
        return;
      }
      items.forEach((x, i) => {
        Promise.resolve(x).then(rs, (e) => {
          errs[i] = e;
          if (--left === 0) rj(new AggregateError(errs, "All promises were rejected"));
        });
      });
    });
  }
}

function __resfns(p) {
  let done = false;
  return [
    (v) => {
      if (done) return;
      done = true;
      __resolve(p, v);
    },
    (e) => {
      if (done) return;
      done = true;
      __reject(p, e);
    },
  ];
}

function __resolve(p, v) {
  if (v === p) return __reject(p, new TypeError("Chaining cycle detected for promise #<Promise>"));
  if (v !== null && (typeof v === "object" || typeof v === "function")) {
    let then;
    try {
      then = v.then;
    } catch (e) {
      return __reject(p, e);
    }
    if (typeof then === "function") {
      __mq.push(() => {
        const fns = __resfns(p);
        try {
          v.then(fns[0], fns[1]);
        } catch (e) {
          fns[1](e);
        }
      });
      return;
    }
  }
  __fulfill(p, v);
}

function __fulfill(p, v) {
  if (p.#s !== 0) return;
  p.#s = 1;
  p.#v = v;
  __flush(p);
}

function __reject(p, e) {
  if (p.#s !== 0) return;
  p.#s = 2;
  p.#v = e;
  if (!p.#h) __unh.push(p);
  __flush(p);
}

function __flush(p) {
  const rs = p.#rs;
  p.#rs = [];
  for (const r of rs) __job(p, r);
}

function __job(p, r) {
  __mq.push(() => {
    const h = p.#s === 1 ? r[0] : r[1];
    if (typeof h !== "function") {
      if (r[2] !== undefined) {
        if (p.#s === 1) r[2](p.#v);
        else r[3](p.#v);
      }
      return;
    }
    let res;
    try {
      res = h(p.#v);
    } catch (e) {
      if (r[3] !== undefined) r[3](e);
      return;
    }
    if (r[2] !== undefined) r[2](res);
  });
}

// registra reacoes (marca a promessa como tratada); rs/rj resolvem a promessa derivada (opcionais)
function __then(p, onF, onR, rs, rj) {
  p.#h = true;
  const r = [onF, onR, rs, rj];
  if (p.#s === 0) p.#rs.push(r);
  else __job(p, r);
}

function __async(fn) {
  return new Promise((resolve, reject) => {
    __cospawn(() => {
      let r;
      try {
        r = fn();
      } catch (e) {
        reject(e);
        return;
      }
      resolve(r);
    });
  });
}

function __await(v) {
  const p = v instanceof Promise ? v : Promise.resolve(v);
  const co = __cocur();
  let state = 0;
  let val;
  if (co === undefined) {
    // topo do programa: roda o laco de eventos ate a promessa resolver
    __then(p, (x) => { state = 1; val = x; }, (e) => { state = 2; val = e; });
    while (state === 0) {
      const w = __step();
      if (w < 0) break;
      if (w > 0) __sleep(w);
    }
    if (state === 0) __uncaught(new Error("unsettled top-level await"));
    if (state === 1) return val;
    throw val;
  }
  __then(p, (x) => { state = 1; val = x; __coresume(co); }, (e) => { state = 2; val = e; __coresume(co); });
  __coyield();
  if (state === 1) return val;
  throw val;
}

class Timeout {
  #t;
  constructor(t) {
    this.#t = t;
  }
  ref() { return this; }
  unref() { return this; }
  hasRef() { return true; }
}

function __insert(t) {
  let i = __tq.length;
  __tq.push(t);
  while (i > 0 && (__tq[i - 1].time > t.time || (__tq[i - 1].time === t.time && __tq[i - 1].seq > t.seq))) {
    __tq[i] = __tq[i - 1];
    i--;
  }
  __tq[i] = t;
}

function __timer(fn, ms, args, repeat) {
  if (typeof fn !== "function") throw new TypeError("The callback argument must be of type function");
  ms = Number(ms);
  if (!(ms >= 1)) ms = 1;
  if (ms > 2147483647) ms = 1;
  const t = { time: __now() + ms, seq: __tseq++, fn: fn, args: args, repeat: repeat ? ms : 0, dead: false };
  __insert(t);
  return new Timeout(t);
}

function setTimeout(fn, ms, ...args) { return __timer(fn, ms, args, false); }
function setInterval(fn, ms, ...args) { return __timer(fn, ms, args, true); }
function setImmediate(fn, ...args) {
  if (typeof fn !== "function") throw new TypeError("The callback argument must be of type function");
  const t = { fn: fn, args: args, dead: false };
  __imm.push(t);
  return new Timeout(t);
}
function clearTimeout(h) { if (h instanceof Timeout) h.#t.dead = true; }
function clearInterval(h) { clearTimeout(h); }
function clearImmediate(h) { clearTimeout(h); }

// roda o que ja venceu; devolve os ms ate o proximo evento (0 = ha trabalho imediato, -1 = nada pendente)
function __step() {
  __drain();
  __checkunhandled();
  const now = __now();
  while (__tq.length > 0) {
    const t = __tq[0];
    if (t.dead) {
      __tq.shift();
      continue;
    }
    if (t.time > now) break;
    __tq.shift();
    if (t.repeat > 0) {
      t.time = __now() + t.repeat;
      t.seq = __tseq++;
      __insert(t);
    }
    t.fn(...t.args);
    __drain();
    __checkunhandled();
  }
  if (__imm.length > 0) {
    const l = __imm;
    __imm = [];
    for (const t of l) {
      if (!t.dead) {
        t.fn(...t.args);
        __drain();
        __checkunhandled();
      }
    }
  }
  while (__tq.length > 0 && __tq[0].dead) __tq.shift();
  if (__imm.length > 0) return 0;
  if (__tq.length === 0) return -1;
  const w = __tq[0].time - __now();
  return w > 0 ? w : 0;
}

function __runloop() {
  for (;;) {
    const w = __step();
    if (w < 0) break;
    if (w > 0) __sleep(w);
  }
}
`;

/** for await: so entra com Symbol (iter) e Promise (async) presentes */
const AITER_SOURCE = String.raw`
// for await (x of v): iterador assincrono (Symbol.asyncIterator) ou, na falta dele, o sincrono com os valores aguardados
class __SyncAsyncIter {
  #it;
  constructor(it) {
    this.#it = it;
  }
  next() {
    const r = this.#it.next();
    return Promise.resolve(r.value).then((v) => ({ done: r.done, value: v }));
  }
}

function __aiter(v) {
  if (v !== undefined && v !== null) {
    const f = v[Symbol.asyncIterator];
    if (typeof f === "function") return v[Symbol.asyncIterator]();
  }
  if (v === undefined || v === null || typeof v[Symbol.iterator] !== "function") {
    throw new TypeError(String(v) + " is not async iterable");
  }
  return new __SyncAsyncIter(v[Symbol.iterator]());
}

// async function*: uma corrotina que alterna entre await (retomada pelas promessas) e yield (resolve o pedido da fila).
// Pedidos (next/return/throw) ficam numa fila; cada um vira uma promessa resolvida no proximo yield ou no fim.
class __AGen {
  #fn;
  #h;
  #st = 0;
  #q = [];
  #inp;
  #mode = 0;
  constructor(fn) { this.#fn = fn; }
  next(v) { return this.__req(0, v); }
  return(v) { return this.__req(2, v); }
  throw(e) { return this.__req(1, e); }
  [Symbol.asyncIterator]() { return this; }
  __req(mode, v) {
    return new Promise((resolve, reject) => {
      this.#q.push({ mode: mode, v: v, resolve: resolve, reject: reject });
      if (this.#st !== 2) this.__drain();
    });
  }
  // atende os pedidos enquanto o gerador nao estiver rodando (st: 0 novo, 1 parado num yield, 2 rodando/aguardando, 3 terminado)
  __drain() {
    while (this.#q.length > 0 && this.#st !== 2) {
      const r = this.#q[0];
      if (this.#st === 3 || (this.#st === 0 && r.mode !== 0)) {
        this.#st = 3;
        this.#fn = undefined;
        this.#q.shift();
        if (r.mode === 1) r.reject(r.v);
        else if (r.mode === 2) Promise.resolve(r.v).then((x) => r.resolve({ value: x, done: true }), r.reject);
        else r.resolve({ value: undefined, done: true });
        continue;
      }
      this.#inp = r.v;
      this.#mode = r.mode;
      if (this.#st === 0) {
        this.#st = 2;
        __cospawn(() => this.__run());
      } else {
        this.#st = 2;
        __coresume(this.#h);
      }
    }
  }
  __run() {
    this.#h = __cocur();
    const fn = this.#fn;
    this.#fn = undefined;
    let ret;
    let err;
    let bad = false;
    try {
      ret = __await(fn(this));
    } catch (e) {
      if (e instanceof __GenReturn) ret = e.value;
      else {
        err = e;
        bad = true;
      }
    }
    this.#st = 3;
    this.#h = undefined;
    const r = this.#q.shift();
    if (bad) r.reject(err);
    else r.resolve({ value: ret, done: true });
    this.__drain();
  }
  // dentro da corrotina: entrega v ao pedido da frente e espera o proximo
  __yielded(v) {
    const r = this.#q.shift();
    this.#st = 1;
    r.resolve({ value: v, done: false });
    if (this.#q.length === 0) {
      __coyield();
    } else {
      const n = this.#q[0];
      this.#inp = n.v;
      this.#mode = n.mode;
      this.#st = 2;
    }
    const mode = this.#mode;
    const x = this.#inp;
    this.#mode = 0;
    this.#inp = undefined;
    if (mode === 1) throw x;
    if (mode === 2) throw new __GenReturn(x);
    return x;
  }
}

function __agen(fn) { return new __AGen(fn); }

function __ayield(g, v) { return g.__yielded(__await(v)); }

function __ayieldstar(g, v) {
  const it = __aiter(v);
  let r = __await(it.next());
  while (!r.done) r = __await(it.next(__ayield(g, r.value)));
  return r.value;
}
`;

const USES_ERRORS = new RegExp(`"type":"(Try|Throw)"|"name":"(Error|${ERROR_TYPES.join("|")})"`);
const USES_TYPED = /"name":"(Int8|Uint8|Uint8Clamped|Int16|Uint16|Int32|Uint32|Float32|Float64)Array"/;
const USES_ASYNC = /"name":"(__async|__agen|__await|Promise|setTimeout|setInterval|setImmediate|clearTimeout|clearInterval|clearImmediate|queueMicrotask|nextTick|__nextTick)"/;

/** nomes de metodos/funcoes estaticas implementados em prelude-lib.ts */
const LIB_MEMBERS = "split|padStart|padEnd|trimStart|trimEnd|trimLeft|trimRight|replace|replaceAll|lastIndexOf|at|codePointAt|substr|localeCompare|normalize|toLocaleUpperCase|toLocaleLowerCase|splice|unshift|fill|findLast|findLastIndex|reduceRight|flat|flatMap|toSorted|toReversed|with|toFixed|toExponential|toPrecision|toLocaleString|call|apply|bind|hasOwnProperty|isPrototypeOf|of|freeze|seal|preventExtensions|isFrozen|isSealed|isExtensible|create|getPrototypeOf|setPrototypeOf|getOwnPropertyNames|defineProperty|defineProperties|hasOwn|is|getOwnPropertyDescriptor|isInteger|isSafeInteger|isFinite|isNaN|parseFloat|parseInt|sign|cbrt|hypot|log2|log10|asin|acos|sinh|cosh|tanh|asinh|acosh|atanh|expm1|log1p|fround|clz32|imul";
const USES_LIB = new RegExp(
  `"property":\\{"type":"Identifier","name":"(${LIB_MEMBERS})"\\}` +
    `|"name":"toString"\\},"computed":false\\},"args":\\[\\{` +
    `|"name":"Array"\\}(?!,"property")` +
    `|"name":"isFinite"` +
    `|[\\[,]\\{"type":"Identifier","name":"(String|Number|Boolean|parseInt|parseFloat|isNaN)"\\}[\\],]`,
);

const USES_ITER = /"name":"(Symbol|__gen|__yield|__yieldstar|__aiter|__agen|__ayield|__ayieldstar|Map|Set|WeakMap|WeakSet|from|fromEntries)"/;

/** nomes declarados no topo do programa (o usuario pode definir a propria `Symbol`, `Map`...: a dele vence) */
function topLevelNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const st of program.body) {
    if (st.type === "FunctionDecl") names.add(st.name);
    else if (st.type === "VarDecl") for (const d of st.declarations) names.add(d.name);
  }
  return names;
}

/** nomes embutidos que `globalThis.nome` devolve (o compilador os trata como identificadores) */
const GLOBAL_BUILTINS = new Set([
  "console", "Math", "JSON", "Object", "Array", "Number", "String", "Boolean", "Date", "Promise", "Map", "Set", "WeakMap", "WeakSet",
  "Symbol", "RegExp", "Error", ...ERROR_TYPES, "parseInt", "parseFloat", "isNaN", "isFinite", "setTimeout", "setInterval", "setImmediate",
  "clearTimeout", "clearInterval", "clearImmediate", "queueMicrotask", "structuredClone", "NaN", "Infinity",
]);

/** `globalThis.console`, `globalThis.Math`... viram os identificadores embutidos; o resto fica como propriedade do objeto */
function rewriteGlobalThis<T>(node: T, isTarget = false): T {
  if (Array.isArray(node)) return node.map((x) => rewriteGlobalThis(x)) as unknown as T;
  if (node === null || typeof node !== "object") return node;
  const n = node as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) {
    out[k] = rewriteGlobalThis(v, (n.type === "Assign" && k === "target") || (n.type === "Update" && k === "argument"));
  }
  const o = out as { type?: string; object?: { type?: string; name?: string }; property?: { type?: string; name?: string }; computed?: unknown };
  if (
    !isTarget && o.type === "Member" && !o.computed && o.object?.type === "Identifier" && o.object.name === "globalThis" &&
    o.property?.type === "Identifier" && GLOBAL_BUILTINS.has(o.property.name!)
  ) {
    return { type: "Identifier", name: o.property.name } as unknown as T;
  }
  return out as unknown as T;
}

const BUILTIN_VALUES = new Set(["Math", "console"]);
const MATH_CONSTS = new Set(["PI", "E", "LN2", "LN10", "SQRT2", "LOG2E", "LOG10E", "SQRT1_2"]);

/** `Math`/`console` usados como valor (e nao como `Math.f(...)`/`console.log(...)`) passam a apontar para `__bi_Math`/`__bi_console` */
function rewriteBuiltinValues<T>(node: T, used: Set<string>, isCallee = false): T {
  if (Array.isArray(node)) return node.map((x) => rewriteBuiltinValues(x, used)) as unknown as T;
  if (node === null || typeof node !== "object") return node;
  const n = node as unknown as Record<string, any>;
  if (n.type === "Identifier" && BUILTIN_VALUES.has(n.name)) {
    used.add(n.name);
    return { type: "Identifier", name: "__bi_" + n.name } as unknown as T;
  }
  if (n.type === "Member") {
    const obj = n.object;
    if (obj?.type === "Identifier" && BUILTIN_VALUES.has(obj.name)) {
      const direct = !n.computed && (isCallee || (obj.name === "Math" && MATH_CONSTS.has(n.property.name)));
      if (direct) return node;
      used.add(obj.name);
      return { ...n, object: { type: "Identifier", name: "__bi_" + obj.name }, property: n.computed ? rewriteBuiltinValues(n.property, used) : n.property } as unknown as T;
    }
    return { ...n, object: rewriteBuiltinValues(obj, used), property: n.computed ? rewriteBuiltinValues(n.property, used) : n.property } as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) out[k] = rewriteBuiltinValues(v, used, n.type === "Call" && k === "callee");
  return out as unknown as T;
}

/** Acrescenta ao inicio do programa as partes do prelude (erros, iteracao, Promise/timers...) de que ele precisa. */
export function withPrelude(program: Program): Program {
  let json = JSON.stringify(program);
  const glob = !topLevelNames(program).has("globalThis") && json.includes(String.raw`"name":"globalThis"`);
  if (glob) {
    program = rewriteGlobalThis(program);
    json = JSON.stringify(program);
  }
  const biUsed = new Set<string>();
  {
    const top = topLevelNames(program);
    if (!top.has("Math") && !top.has("console") && /"name":"(Math|console)"/.test(json)) {
      const rewritten = rewriteBuiltinValues(program, biUsed);
      if (biUsed.size > 0) {
        program = rewritten;
        json = JSON.stringify(program);
      }
    }
  }
  const biSource = builtinValueSource(biUsed);
  const clone = !topLevelNames(program).has("structuredClone") && json.includes(String.raw`"name":"structuredClone"`);
  const declared = topLevelNames(program);
  const async = USES_ASYNC.test(json);
  const iter = USES_ITER.test(json) && !declared.has("Symbol");
  const wants = (name: string): boolean => iter && !declared.has(name) && json.includes(`"name":"${name}"`);
  const map = wants("Map");
  const set = wants("Set");
  const weak = wants("WeakMap") || wants("WeakSet");
  const coll = map || set || weak;
  // `Date.now()` sozinho nao precisa da classe Date (o runtime ja o implementa)
  const date = !declared.has("Date") && /"name":"Date"(?!\},"property":\{"type":"Identifier","name":"now"\})/.test(json);
  const jsonLib = !declared.has("JSON") && json.includes('"name":"JSON"');
  const rx = !declared.has("RegExp") && (json.includes('"name":"RegExp"') || /"property":\{"type":"Identifier","name":"(match|matchAll|search)"\}/.test(json));
  const reflect = !declared.has("Reflect") && json.includes(String.raw`"name":"Reflect"`);
  const intl = !declared.has("Intl") && json.includes(String.raw`"name":"Intl"`);
  const proxy = !declared.has("Proxy") && json.includes(String.raw`"name":"Proxy"`);
  const typed = USES_TYPED.test(json) && !declared.has("__taCtor");
  const lib = (USES_LIB.test(json) || rx || reflect || intl || typed || biUsed.has("Math")) && !declared.has("__mproto");
  const errors = typed || async || iter || jsonLib || date || lib || glob || clone || proxy || intl || biSource !== "" || USES_ERRORS.test(json);
  if (!errors) return program;
  const body = [
    ...parse(PRELUDE_SOURCE).body,
    ...(iter ? parse(ITER_SOURCE).body : []),
    ...(coll ? parse(COLL_CORE_SOURCE).body : []),
    ...(map ? parse(MAP_SOURCE).body : []),
    ...(set ? parse(SET_SOURCE).body : []),
    ...(weak ? parse(WEAK_SOURCE).body : []),
    ...(map || set ? parse("__regins(__insEntries, 0);").body : []),
    ...(jsonLib ? parse(JSON_SOURCE).body : []),
    ...(date ? parse(DATE_SOURCE).body : []),
    ...(lib ? parse(LIB_SOURCE).body : []),
    ...(lib && rx ? parse(REGEX_SOURCE).body : []),
    ...(typed && lib ? parse(TYPED_SOURCE).body : []),
    ...(biSource ? parse(biSource).body : []),
    ...(intl ? parse(intlSource(date)).body : []),
    ...(reflect ? parse(REFLECT_SOURCE).body : []),
    ...(proxy ? parse(PROXY_SOURCE).body : []),
    ...(glob ? parse(GLOBAL_SOURCE).body : []),
    ...(clone ? parse(cloneSource({ date, map, set, rx })).body : []),
    ...(async ? parse(ASYNC_SOURCE).body : []),
    ...(iter && async && /"name":"(__aiter|__agen)"/.test(json) ? parse(AITER_SOURCE).body : []),
    ...program.body,
  ];
  return { type: "Program", body };
}