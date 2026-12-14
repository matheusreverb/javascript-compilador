/**
 * Simbolos, protocolo de iteracao e geradores, em JS compilado junto com o programa (so quando ele usa algum deles).
 *
 *  - `Symbol` e uma funcao com estaticos; cada simbolo e um objeto `__Sym` cujo campo escondido `#symkey` e um texto
 *    unico usado como chave de propriedade (o runtime converte simbolo -> chave em __rt_tokey).
 *  - `__regiter` entrega ao runtime o necessario para `for...of`, espalhamento e desestruturacao de iteraveis.
 *  - `function* f() { ... yield x ... }` e desacucarada pelo parser em `function f() { return __gen(() => { ... __yield(x) ... }); }`;
 *    cada gerador roda numa corrotina (pilha propria) criada no primeiro `next()`. Um gerador abandonado e coletado pelo GC
 *    junto com a pilha (ver __rt_gc).
 */
export const ITER_SOURCE = String.raw`
let __symn = 0;
let __symreg = {};

class __Sym {
  #symkey;
  #d;
  constructor(d) {
    this.#d = d;
    this.#symkey = "#@" + (__symn++) + ":" + (d === undefined ? "" : String(d));
  }
  get description() { return this.#d; }
  toString() { return "Symbol(" + (this.#d === undefined ? "" : this.#d) + ")"; }
}

let Symbol = function (d) { return new __Sym(d); };
Symbol.iterator = new __Sym("Symbol.iterator");
Symbol.asyncIterator = new __Sym("Symbol.asyncIterator");
Symbol.for = function (k) {
  k = String(k);
  let s = __symreg[k];
  if (s === undefined) {
    s = new __Sym(k);
    __symreg[k] = s;
  }
  return s;
};

class __ListIter {
  #a;
  #i = 0;
  #k;
  constructor(a, k) {
    this.#a = a;
    this.#k = k;
  }
  next() {
    const a = this.#a;
    if (a === undefined || this.#i >= a.length) {
      this.#a = undefined;
      return { value: undefined, done: true };
    }
    const i = this.#i++;
    const k = this.#k;
    return { value: k === 0 ? a[i] : k === 1 ? i : [i, a[i]], done: false };
  }
  [Symbol.iterator]() { return this; }
}

function __iter(v) {
  if (v === undefined || v === null) throw new TypeError(String(v) + " is not iterable");
  if (typeof v[Symbol.iterator] !== "function") {
    throw new TypeError(typeof v === "object" ? "object is not iterable (cannot read property Symbol(Symbol.iterator))" : String(v) + " is not iterable");
  }
  return v[Symbol.iterator]();
}

function __arr(v) {
  if (Array.isArray(v)) return v;
  const it = __iter(v);
  const out = [];
  for (;;) {
    const r = it.next();
    if (r.done) break;
    out.push(r.value);
  }
  return out;
}

const __arrproto = {
  entries() { return new __ListIter(this, 2); },
  keys() { return new __ListIter(this, 1); },
  values() { return new __ListIter(this, 0); },
  [Symbol.iterator]() { return new __ListIter(this, 0); },
};
__regiter(Symbol.iterator, __iter, __arr, __arrproto);

// ---- geradores
let __cg;

class __GenReturn {
  constructor(v) { this.value = v; }
}

class __Gen {
  #fn;
  #h;
  #st = 0;
  #inp;
  #mode = 0;
  #out;
  #ret;
  #err;
  #bad = false;
  constructor(fn) { this.#fn = fn; }
  next(v) { return this.__go(0, v); }
  return(v) {
    if (this.#st === 0 || this.#st === 3) {
      this.#st = 3;
      this.#fn = undefined;
      return { value: v, done: true };
    }
    return this.__go(2, v);
  }
  throw(e) {
    if (this.#st === 0) {
      this.#st = 3;
      this.#fn = undefined;
      throw e;
    }
    return this.__go(1, e);
  }
  [Symbol.iterator]() { return this; }
  __go(mode, v) {
    if (this.#st === 3) {
      if (mode === 1) throw v;
      return { value: mode === 2 ? v : undefined, done: true };
    }
    if (this.#st === 2) throw new TypeError("Generator is already running");
    const prev = __cg;
    __cg = this;
    this.#inp = v;
    this.#mode = mode;
    if (this.#st === 0) {
      this.#st = 2;
      __cospawn(() => this.__run());
    } else {
      this.#st = 2;
      __coresume(this.#h);
    }
    __cg = prev;
    if (this.#st === 3) {
      this.#h = undefined;
      if (this.#bad) {
        this.#bad = false;
        const e = this.#err;
        this.#err = undefined;
        throw e;
      }
      const r = this.#ret;
      this.#ret = undefined;
      return { value: r, done: true };
    }
    const o = this.#out;
    this.#out = undefined;
    return { value: o, done: false };
  }
  __run() {
    this.#h = __cocur();
    const fn = this.#fn;
    this.#fn = undefined;
    try {
      this.#ret = fn();
    } catch (e) {
      if (e instanceof __GenReturn) this.#ret = e.value;
      else {
        this.#err = e;
        this.#bad = true;
      }
    }
    this.#st = 3;
  }
}

function __gen(fn) { return new __Gen(fn); }

function __yield(v) {
  const g = __cg;
  g.#out = v;
  g.#st = 1;
  __coyield();
  const mode = g.#mode;
  const x = g.#inp;
  g.#mode = 0;
  g.#inp = undefined;
  if (mode === 1) throw x;
  if (mode === 2) throw new __GenReturn(x);
  return x;
}

function __yieldstar(v) {
  const it = __iter(v);
  let r = it.next();
  while (!r.done) r = it.next(__yield(r.value));
  return r.value;
}

// ---- Array.from, Object.fromEntries
function __arrfrom(x, f) {
  if (x === undefined || x === null) throw new TypeError(String(x) + " is not iterable (cannot read property Symbol(Symbol.iterator))");
  let out;
  if (typeof x === "string" || typeof x[Symbol.iterator] === "function") {
    out = Array.isArray(x) ? x.slice() : __arr(x);
  } else {
    out = [];
    const n = x.length;
    for (let i = 0; i < n; i++) out.push(x[i]);
  }
  if (typeof f === "function") {
    for (let i = 0; i < out.length; i++) out[i] = f(out[i], i);
  }
  return out;
}

function __fromEntries(it) {
  const o = {};
  for (const e of it) o[e[0]] = e[1];
  return o;
}
`;

/**
 * Colecoes: tabela hash com ordem de insercao (arrays k/v + indice com sondagem linear). Entradas removidas viram
 * __TOMB; a compactacao cria um "store" novo e encadeia o antigo (`next`), para que iteradores em andamento
 * recalculem a posicao deles.
 */
export const COLL_CORE_SOURCE = String.raw`
const __TOMB = {};

class __Store {
  constructor() {
    this.k = [];
    this.v = [];
    this.next = null;
  }
}

function __zeros(n) {
  const a = [];
  for (let i = 0; i < n; i++) a.push(0);
  return a;
}

class __Tab {
  constructor() {
    this.st = new __Store();
    this.n = 0;
    this.mask = 7;
    this.used = 0;
    this.tab = __zeros(8);
  }
  find(key) {
    let i = __hashkey(key) & this.mask;
    const tab = this.tab;
    const k = this.st.k;
    for (;;) {
      const e = tab[i];
      if (e === 0) return -1;
      if (e > 0 && __same0(k[e - 1], key)) return e - 1;
      i = (i + 1) & this.mask;
    }
  }
  get(key) {
    const i = this.find(key);
    return i < 0 ? undefined : this.st.v[i];
  }
  set(key, val) {
    if (key === 0) key = 0;
    const i = this.find(key);
    if (i >= 0) {
      this.st.v[i] = val;
      return;
    }
    if ((this.used + 1) * 2 > this.mask + 1) this.rehash();
    const st = this.st;
    st.k.push(key);
    st.v.push(val);
    this.n++;
    this.place(__hashkey(key), st.k.length);
  }
  place(h, e) {
    const tab = this.tab;
    let i = h & this.mask;
    while (tab[i] > 0) i = (i + 1) & this.mask;
    if (tab[i] === 0) this.used++;
    tab[i] = e;
  }
  del(key) {
    let i = __hashkey(key) & this.mask;
    const tab = this.tab;
    const st = this.st;
    for (;;) {
      const e = tab[i];
      if (e === 0) return false;
      if (e > 0 && __same0(st.k[e - 1], key)) {
        tab[i] = -1;
        st.k[e - 1] = __TOMB;
        st.v[e - 1] = undefined;
        this.n--;
        return true;
      }
      i = (i + 1) & this.mask;
    }
  }
  clear() {
    const old = this.st;
    for (let i = 0; i < old.k.length; i++) old.k[i] = __TOMB;
    const st = new __Store();
    old.next = st;
    this.st = st;
    this.n = 0;
    this.mask = 7;
    this.used = 0;
    this.tab = __zeros(8);
  }
  rehash() {
    const old = this.st;
    let st = old;
    const len = old.k.length;
    if (len - this.n > 8 && len - this.n > this.n) {
      st = new __Store();
      for (let i = 0; i < len; i++) {
        if (old.k[i] !== __TOMB) {
          st.k.push(old.k[i]);
          st.v.push(old.v[i]);
        }
      }
      old.next = st;
      this.st = st;
    }
    let cap = 8;
    while (cap < this.n * 4) cap *= 2;
    this.mask = cap - 1;
    this.tab = __zeros(cap);
    this.used = 0;
    const k = st.k;
    for (let i = 0; i < k.length; i++) {
      if (k[i] !== __TOMB) this.place(__hashkey(k[i]), i + 1);
    }
  }
}

// kind: 0 chaves, 1 valores, 2 pares [chave, valor]; set: 3 = pares [valor, valor]
class __TabIter {
  #s;
  #p = 0;
  #kind;
  constructor(t, kind) {
    this.#s = t.st;
    this.#kind = kind;
  }
  next() {
    let s = this.#s;
    if (s === undefined) return { value: undefined, done: true };
    let p = this.#p;
    while (s.next !== null) {
      let c = 0;
      const ok = s.k;
      for (let i = 0; i < p; i++) if (ok[i] !== __TOMB) c++;
      p = c;
      s = s.next;
    }
    const k = s.k;
    while (p < k.length && k[p] === __TOMB) p++;
    if (p >= k.length) {
      this.#s = undefined;
      return { value: undefined, done: true };
    }
    const i = p++;
    this.#s = s;
    this.#p = p;
    const kind = this.#kind;
    return { value: kind === 0 ? k[i] : kind === 1 ? s.v[i] : kind === 2 ? [k[i], s.v[i]] : [k[i], k[i]], done: false };
  }
  [Symbol.iterator]() { return this; }
}

function __insEntries(x) {
  const out = [];
  const it = typeof x.add === "function" ? x.values() : x.entries();
  for (;;) {
    const r = it.next();
    if (r.done) break;
    out.push(r.value);
  }
  return out;
}
`;

export const MAP_SOURCE = String.raw`
class Map {
  #t = new __Tab();
  constructor(iterable) {
    if (iterable !== undefined && iterable !== null) {
      for (const e of iterable) this.#t.set(e[0], e[1]);
    }
  }
  get size() { return this.#t.n; }
  get(k) { return this.#t.get(k); }
  set(k, v) {
    this.#t.set(k, v);
    return this;
  }
  has(k) { return this.#t.find(k) >= 0; }
  delete(k) { return this.#t.del(k); }
  clear() { this.#t.clear(); }
  forEach(f) {
    const it = new __TabIter(this.#t, 2);
    for (;;) {
      const r = it.next();
      if (r.done) break;
      f(r.value[1], r.value[0], this);
    }
  }
  keys() { return new __TabIter(this.#t, 0); }
  values() { return new __TabIter(this.#t, 1); }
  entries() { return new __TabIter(this.#t, 2); }
  [Symbol.iterator]() { return new __TabIter(this.#t, 2); }
}
`;

export const SET_SOURCE = String.raw`
class Set {
  #t = new __Tab();
  constructor(iterable) {
    if (iterable !== undefined && iterable !== null) {
      for (const e of iterable) this.#t.set(e, e);
    }
  }
  get size() { return this.#t.n; }
  add(v) {
    this.#t.set(v, v);
    return this;
  }
  has(v) { return this.#t.find(v) >= 0; }
  delete(v) { return this.#t.del(v); }
  clear() { this.#t.clear(); }
  forEach(f) {
    const it = new __TabIter(this.#t, 0);
    for (;;) {
      const r = it.next();
      if (r.done) break;
      f(r.value, r.value, this);
    }
  }
  values() { return new __TabIter(this.#t, 0); }
  keys() { return new __TabIter(this.#t, 0); }
  entries() { return new __TabIter(this.#t, 3); }
  [Symbol.iterator]() { return new __TabIter(this.#t, 0); }
}
`;

export const WEAK_SOURCE = String.raw`
function __weakkey(k, what) {
  if ((typeof k !== "object" && typeof k !== "function") || k === null) throw new TypeError("Invalid value used " + what);
}

class WeakMap {
  #t = new __Tab();
  constructor(iterable) {
    if (iterable !== undefined && iterable !== null) {
      for (const e of iterable) this.set(e[0], e[1]);
    }
  }
  get(k) { return this.#t.get(k); }
  set(k, v) {
    __weakkey(k, "as weak map key");
    this.#t.set(k, v);
    return this;
  }
  has(k) { return this.#t.find(k) >= 0; }
  delete(k) { return this.#t.del(k); }
}

class WeakSet {
  #t = new __Tab();
  constructor(iterable) {
    if (iterable !== undefined && iterable !== null) {
      for (const e of iterable) this.add(e);
    }
  }
  add(v) {
    __weakkey(v, "in weak set");
    this.#t.set(v, v);
    return this;
  }
  has(v) { return this.#t.find(v) >= 0; }
  delete(v) { return this.#t.del(v); }
}
`;
