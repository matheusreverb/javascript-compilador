/**
 * Biblioteca padrao escrita em JS (compilada junto com o programa quando ele usa algo dela): metodos extras de
 * texto e arrays (split, padStart, splice...), de numeros (toFixed, toString(radix), toLocaleString...), de funcoes
 * (call/apply/bind), de objetos (hasOwnProperty), `Object.*`, `Math.*` e `Number.*` que o compilador nao tem embutidos.
 * Os metodos ficam em objetos registrados no runtime (`__regproto`): o runtime os consulta quando a propriedade
 * pedida de um texto/array/numero/funcao/objeto nao existe.
 */
export const LIB_SOURCE = String.raw`
function __fold(s) {
  const from = "\u00e0\u00e1\u00e2\u00e3\u00e4\u00e5\u00e7\u00e8\u00e9\u00ea\u00eb\u00ec\u00ed\u00ee\u00ef\u00f1\u00f2\u00f3\u00f4\u00f5\u00f6\u00f9\u00fa\u00fb\u00fc\u00fd\u00ff";
  const to = "aaaaaaceeeeiiiinooooouuuuyy";
  let r = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    const k = from.indexOf(c);
    r += k >= 0 ? to.charAt(k) : c;
  }
  return r;
}

// ---------- numeros: auxiliares
function __pow2(n) {
  let r = 1;
  if (n >= 0) {
    while (n > 0) {
      r *= 2;
      n--;
    }
  } else {
    while (n < 0) {
      r /= 2;
      n++;
    }
  }
  return r;
}

// soma 1 a um numero decimal escrito como texto
function __incr(s) {
  let i = s.length - 1;
  while (i >= 0) {
    if (s.charCodeAt(i) === 57) {
      i--;
    } else {
      return s.slice(0, i) + String.fromCharCode(s.charCodeAt(i) + 1) + "0".repeat(s.length - 1 - i);
    }
  }
  return "1" + "0".repeat(s.length);
}

function __mulchunks(d, f) {
  let carry = 0;
  for (let i = 0; i < d.length; i++) {
    const v = d[i] * f + carry;
    carry = Math.floor(v / 10000000);
    d[i] = v - carry * 10000000;
  }
  while (carry > 0) {
    const c = Math.floor(carry / 10000000);
    d.push(carry - c * 10000000);
    carry = c;
  }
}

// valor exato (x >= 0, finito) de um double em decimal: [digitos, casas decimais] com x = digitos / 10^casas
function __exact(x) {
  let m = __fmant(x);
  const e = __fexp(x);
  if (m === 0) return ["0", 0];
  const d = [];
  while (m > 0) {
    const q = Math.floor(m / 10000000);
    d.push(m - q * 10000000);
    m = q;
  }
  let frac = 0;
  if (e >= 0) {
    let k = e;
    while (k > 0) {
      const s = k > 20 ? 20 : k;
      __mulchunks(d, __pow2(s));
      k -= s;
    }
  } else {
    frac = -e;
    let k = frac;
    while (k > 0) {
      const s = k > 9 ? 9 : k;
      let f = 1;
      for (let i = 0; i < s; i++) f *= 5;
      __mulchunks(d, f);
      k -= s;
    }
  }
  let out = String(d[d.length - 1]);
  for (let i = d.length - 2; i >= 0; i--) {
    const t = String(d[i]);
    out += "0".repeat(7 - t.length) + t;
  }
  return [out, frac];
}

// n digitos significativos de x > 0, arredondando para cima no meio: [digitos, expoente decimal do primeiro]
function __sig(x, n) {
  const ex = __exact(x);
  let s = ex[0];
  let e10 = s.length - 1 - ex[1];
  if (s.length > n) {
    let k = s.slice(0, n);
    if (s.charCodeAt(n) >= 53) {
      k = __incr(k);
      if (k.length > n) {
        k = k.slice(0, n);
        e10++;
      }
    }
    s = k;
  } else {
    s = s + "0".repeat(n - s.length);
  }
  return [s, e10];
}

// digitos mais curtos que identificam x > 0: [digitos, expoente decimal do primeiro]
function __short(x) {
  let s = String(x);
  let e = 0;
  const ei = s.indexOf("e");
  if (ei >= 0) {
    e = parseInt(s.slice(ei + 1));
    s = s.slice(0, ei);
  }
  const dot = s.indexOf(".");
  const ip = dot >= 0 ? s.slice(0, dot) : s;
  const fp = dot >= 0 ? s.slice(dot + 1) : "";
  let all = ip + fp;
  let e10 = ip.length - 1 + e;
  let k = 0;
  while (k < all.length - 1 && all.charCodeAt(k) === 48) {
    k++;
    e10--;
  }
  all = all.slice(k);
  let m = all.length;
  while (m > 1 && all.charCodeAt(m - 1) === 48) m--;
  return [all.slice(0, m), e10];
}

function __expo(digits, e10) {
  return digits.charAt(0) + (digits.length > 1 ? "." + digits.slice(1) : "") + "e" + (e10 >= 0 ? "+" : "-") + Math.abs(e10);
}

// agrupa os milhares de um texto de digitos
function __group(s, sep) {
  let out = "";
  let c = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    out = s.charAt(i) + out;
    c++;
    if (c % 3 === 0 && i > 0) out = sep + out;
  }
  return out;
}

const __DIG = "0123456789abcdefghijklmnopqrstuvwxyz";

function __currencySymbol(code, pt) {
  if (code === "BRL") return "R$";
  if (code === "USD") return pt ? "US$" : "$";
  if (code === "EUR") return "€";
  if (code === "GBP") return "£";
  if (code === "JPY") return pt ? "JP¥" : "¥";
  return code;
}

// Number.prototype.toLocaleString / Intl.NumberFormat simplificado (en, pt, de, es, it, fr)
function __fmtNum(x, loc, opts) {
  if (loc === undefined) loc = __locale();
  loc = String(loc);
  if (x !== x) return "NaN";
  const lang = loc.slice(0, 2).toLowerCase();
  let dsep = ".";
  let gsep = ",";
  if (lang === "pt" || lang === "de" || lang === "es" || lang === "it" || lang === "nl" || lang === "id" || lang === "tr") {
    dsep = ",";
    gsep = ".";
  } else if (lang === "fr") {
    dsep = ",";
    gsep = String.fromCharCode(8239);
  } else if (lang === "ru" || lang === "pl" || lang === "cs" || lang === "sv" || lang === "nb") {
    dsep = ",";
    gsep = String.fromCharCode(160);
  }
  const style = opts !== undefined && opts.style !== undefined ? opts.style : "decimal";
  let minF = 0;
  let maxF = 3;
  if (style === "currency") {
    minF = 2;
    maxF = 2;
    if (opts.currency === "JPY") {
      minF = 0;
      maxF = 0;
    }
  } else if (style === "percent") {
    maxF = 0;
    x = x * 100;
  }
  if (opts !== undefined) {
    if (opts.minimumFractionDigits !== undefined) {
      minF = opts.minimumFractionDigits;
      if (maxF < minF) maxF = minF;
    }
    if (opts.maximumFractionDigits !== undefined) {
      maxF = opts.maximumFractionDigits;
      if (minF > maxF) minF = maxF;
    }
  }
  const neg = x < 0;
  if (neg) x = -x;
  let body;
  if (x === Infinity) {
    body = "∞";
  } else {
    let t = x >= 1e21 ? __exact(x)[0] : x.toFixed(maxF);
    let dot = t.indexOf(".");
    let ip = dot >= 0 ? t.slice(0, dot) : t;
    let fp = dot >= 0 ? t.slice(dot + 1) : "";
    while (fp.length > minF && fp.charCodeAt(fp.length - 1) === 48) fp = fp.slice(0, fp.length - 1);
    const useGroup = opts === undefined || opts.useGrouping !== false;
    const minGroup = lang === "es" || lang === "pl" ? 5 : 4;
    body = (useGroup && ip.length >= minGroup ? __group(ip, gsep) : ip) + (fp.length > 0 ? dsep + fp : "");
  }
  const sign = neg ? "-" : "";
  if (style === "currency") {
    const sym = __currencySymbol(opts.currency, lang === "pt");
    if (lang === "en" || lang === "ja" || lang === "zh") return sign + sym + body;
    return sign + sym + String.fromCharCode(160) + body;
  }
  if (style === "percent") return sign + body + (lang === "en" ? "%" : String.fromCharCode(160) + "%");
  return sign + body;
}

const __numproto = {
  toFixed(d) {
    let x = this;
    d = d === undefined ? 0 : Math.trunc(Number(d));
    if (!(d >= 0 && d <= 100)) throw new RangeError("toFixed() digits argument must be between 0 and 100");
    if (x !== x) return "NaN";
    if (x >= 1e21 || x <= -1e21) return String(x);
    const neg = x < 0;
    if (neg) x = -x;
    const ex = __exact(x);
    let s = ex[0];
    const f = ex[1];
    let k;
    if (f <= d) {
      k = s + "0".repeat(d - f);
    } else {
      const cut = f - d;
      if (s.length <= cut) s = "0".repeat(cut - s.length + 1) + s;
      k = s.slice(0, s.length - cut);
      if (s.charCodeAt(s.length - cut) >= 53) k = __incr(k);
    }
    if (k.length <= d) k = "0".repeat(d - k.length + 1) + k;
    const r = d === 0 ? k : k.slice(0, k.length - d) + "." + k.slice(k.length - d);
    return neg ? "-" + r : r;
  },
  toExponential(fd) {
    let x = this;
    if (x !== x) return "NaN";
    if (x === Infinity) return "Infinity";
    if (x === -Infinity) return "-Infinity";
    if (fd !== undefined && !(fd >= 0 && fd <= 100)) throw new RangeError("toExponential() argument must be between 0 and 100");
    const neg = x < 0;
    if (neg) x = -x;
    let digits;
    let e10 = 0;
    if (x === 0) {
      digits = "0".repeat((fd === undefined ? 0 : fd) + 1);
    } else if (fd === undefined) {
      const sd = __short(x);
      digits = sd[0];
      e10 = sd[1];
    } else {
      const sd = __sig(x, fd + 1);
      digits = sd[0];
      e10 = sd[1];
    }
    const r = __expo(digits, e10);
    return neg ? "-" + r : r;
  },
  toPrecision(p) {
    let x = this;
    if (p === undefined) return String(x);
    if (x !== x) return "NaN";
    if (x === Infinity) return "Infinity";
    if (x === -Infinity) return "-Infinity";
    if (!(p >= 1 && p <= 100)) throw new RangeError("toPrecision() argument must be between 1 and 100");
    const neg = x < 0;
    if (neg) x = -x;
    let digits;
    let e10 = 0;
    if (x === 0) {
      digits = "0".repeat(p);
    } else {
      const sd = __sig(x, p);
      digits = sd[0];
      e10 = sd[1];
    }
    let r;
    if (e10 < -6 || e10 >= p) r = __expo(digits, e10);
    else if (e10 >= 0) r = digits.slice(0, e10 + 1) + (p > e10 + 1 ? "." + digits.slice(e10 + 1) : "");
    else r = "0." + "0".repeat(-e10 - 1) + digits;
    return neg ? "-" + r : r;
  },
  toString(radix) {
    let x = this;
    if (radix === undefined || radix === 10) return String(x);
    if (!(radix >= 2 && radix <= 36)) throw new RangeError("toString() radix must be between 2 and 36");
    if (x !== x) return "NaN";
    if (x === Infinity) return "Infinity";
    if (x === -Infinity) return "-Infinity";
    if (x === 0) return "0";
    const neg = x < 0;
    if (neg) x = -x;
    let ip = Math.floor(x);
    let fr = x - ip;
    let delta = 0.5 * __pow2(__fexp(x));
    const tiny = __pow2(-1074);
    if (delta < tiny) delta = tiny;
    let frs = "";
    if (fr >= delta) {
      for (;;) {
        fr *= radix;
        delta *= radix;
        const dg = Math.floor(fr);
        frs += __DIG.charAt(dg);
        fr -= dg;
        if (fr > 0.5 || (fr === 0.5 && dg % 2 === 1)) {
          if (fr + delta > 1) {
            for (;;) {
              if (frs.length === 0) {
                ip += 1;
                break;
              }
              const c = __DIG.indexOf(frs.charAt(frs.length - 1));
              frs = frs.slice(0, frs.length - 1);
              if (c + 1 < radix) {
                frs += __DIG.charAt(c + 1);
                break;
              }
            }
            break;
          }
        }
        if (!(fr >= delta)) break;
      }
    }
    let is = "";
    while (__fexp(ip) > 0) {
      ip = ip / radix;
      is = "0" + is;
    }
    do {
      const rem = ip % radix;
      is = __DIG.charAt(rem) + is;
      ip = (ip - rem) / radix;
    } while (ip > 0);
    const r = frs.length > 0 ? is + "." + frs : is;
    return neg ? "-" + r : r;
  },
  toLocaleString(loc, opts) {
    return __fmtNum(this, loc, opts);
  },
  valueOf() {
    return this;
  },
};

// ---------- textos e arrays
function __ws(c) {
  return c <= 32 || c === 160 || c === 65279 || c === 8232 || c === 8233;
}

function __expandRepl(rep, m, i, s) {
  if (rep.indexOf("$") < 0) return rep;
  let out = "";
  for (let k = 0; k < rep.length; k++) {
    const c = rep.charCodeAt(k);
    if (c === 36 && k + 1 < rep.length) {
      const n = rep.charCodeAt(k + 1);
      if (n === 36) {
        out += "$";
        k++;
        continue;
      }
      if (n === 38) {
        out += m;
        k++;
        continue;
      }
      if (n === 96) {
        out += s.slice(0, i);
        k++;
        continue;
      }
      if (n === 39) {
        out += s.slice(i + m.length);
        k++;
        continue;
      }
    }
    out += rep.charAt(k);
  }
  return out;
}

function __flatInto(src, depth, out) {
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (depth > 0 && Array.isArray(v)) __flatInto(v, depth - 1, out);
    else out.push(v);
  }
  return out;
}

function __clampIdx(v, n, dflt) {
  if (v === undefined) return dflt;
  v = Math.trunc(Number(v));
  if (v !== v) return 0;
  if (v < 0) {
    v += n;
    return v < 0 ? 0 : v;
  }
  return v > n ? n : v;
}

const __mproto = {
  // ---- textos
  split(sep, limit) {
    if (typeof sep === "object" && sep !== null && typeof sep.__rxSplit === "function") return sep.__rxSplit(String(this), limit);
    const s = this;
    const out = [];
    const max = limit === undefined ? 4294967295 : limit;
    if (max === 0) return out;
    if (sep === undefined) {
      out.push(s);
      return out;
    }
    sep = String(sep);
    if (sep === "") {
      for (let i = 0; i < s.length && out.length < max; i++) out.push(s.charAt(i));
      return out;
    }
    let from = 0;
    for (;;) {
      const i = s.indexOf(sep, from);
      if (i < 0) break;
      out.push(s.slice(from, i));
      if (out.length >= max) return out;
      from = i + sep.length;
    }
    out.push(s.slice(from));
    return out;
  },
  padStart(n, fill) {
    const s = String(this);
    fill = fill === undefined ? " " : String(fill);
    const need = n - s.length;
    if (!(need > 0) || fill === "") return s;
    let pad = "";
    while (pad.length < need) pad += fill;
    return pad.slice(0, need) + s;
  },
  padEnd(n, fill) {
    const s = String(this);
    fill = fill === undefined ? " " : String(fill);
    const need = n - s.length;
    if (!(need > 0) || fill === "") return s;
    let pad = "";
    while (pad.length < need) pad += fill;
    return s + pad.slice(0, need);
  },
  trimStart() {
    const s = String(this);
    let i = 0;
    while (i < s.length && __ws(s.charCodeAt(i))) i++;
    return s.slice(i);
  },
  trimEnd() {
    const s = String(this);
    let j = s.length;
    while (j > 0 && __ws(s.charCodeAt(j - 1))) j--;
    return s.slice(0, j);
  },
  trimLeft() {
    return this.trimStart();
  },
  trimRight() {
    return this.trimEnd();
  },
  replace(search, rep) {
    if (typeof search === "object" && search !== null && typeof search.__rxReplace === "function") return search.__rxReplace(String(this), rep, false);
    const s = String(this);
    search = String(search);
    const i = s.indexOf(search);
    if (i < 0) return s;
    const r = typeof rep === "function" ? String(rep(search, i, s)) : __expandRepl(String(rep), search, i, s);
    return s.slice(0, i) + r + s.slice(i + search.length);
  },
  replaceAll(search, rep) {
    if (typeof search === "object" && search !== null && typeof search.__rxReplace === "function") return search.__rxReplace(String(this), rep, true);
    const s = String(this);
    search = String(search);
    const isFn = typeof rep === "function";
    const rs = isFn ? "" : String(rep);
    let out = "";
    if (search === "") {
      for (let k = 0; k <= s.length; k++) {
        out += isFn ? String(rep(search, k, s)) : __expandRepl(rs, search, k, s);
        if (k < s.length) out += s.charAt(k);
      }
      return out;
    }
    let from = 0;
    for (;;) {
      const i = s.indexOf(search, from);
      if (i < 0) break;
      out += s.slice(from, i) + (isFn ? String(rep(search, i, s)) : __expandRepl(rs, search, i, s));
      from = i + search.length;
    }
    return out + s.slice(from);
  },
  lastIndexOf(x, from) {
    if (typeof this === "string") {
      const s = this;
      x = String(x);
      let i = s.length - x.length;
      if (from !== undefined && from < i) i = from < 0 ? 0 : Math.trunc(from);
      for (; i >= 0; i--) {
        if (s.slice(i, i + x.length) === x) return i;
      }
      return -1;
    }
    let i = this.length - 1;
    if (from !== undefined) i = from < 0 ? this.length + from : (from < i ? from : i);
    for (; i >= 0; i--) {
      if (this[i] === x) return i;
    }
    return -1;
  },
  at(i) {
    i = Math.trunc(Number(i));
    if (i !== i) i = 0;
    if (i < 0) i += this.length;
    if (i < 0 || i >= this.length) return undefined;
    return this[i];
  },
  codePointAt(i) {
    if (i === undefined) i = 0;
    if (!(i >= 0 && i < this.length)) return undefined;
    const c = this.charCodeAt(i);
    if (c >= 55296 && c <= 56319 && i + 1 < this.length) {
      const d = this.charCodeAt(i + 1);
      if (d >= 56320 && d <= 57343) return (c - 55296) * 1024 + (d - 56320) + 65536;
    }
    return c;
  },
  substr(start, len) {
    const s = String(this);
    start = Math.trunc(Number(start));
    if (start !== start) start = 0;
    if (start < 0) start = Math.max(s.length + start, 0);
    if (len === undefined) return s.slice(start);
    len = Math.trunc(Number(len));
    if (!(len > 0)) return "";
    return s.slice(start, start + len);
  },
  localeCompare(o) {
    const a = String(this);
    const b = String(o);
    const la = a.toLowerCase();
    const lb = b.toLowerCase();
    // letras acentuadas ordenam junto da letra base (como no ICU); o acento so desempata
    const fa = __fold(la);
    const fb = __fold(lb);
    if (fa < fb) return -1;
    if (fa > fb) return 1;
    if (la < lb) return -1;
    if (la > lb) return 1;
    if (a === b) return 0;
    for (let i = 0; i < a.length; i++) {
      if (a.charAt(i) !== b.charAt(i)) return a.charAt(i) === la.charAt(i) ? -1 : 1;
    }
    return 0;
  },
  normalize() {
    return String(this);
  },
  toLocaleUpperCase() {
    return this.toUpperCase();
  },
  toLocaleLowerCase() {
    return this.toLowerCase();
  },
  // ---- arrays
  splice(...a) {
    const n = this.length;
    const start = __clampIdx(a[0], n, 0);
    let del;
    if (a.length === 0) del = 0;
    else if (a.length === 1) del = n - start;
    else {
      del = Math.trunc(Number(a[1]));
      if (del !== del || del < 0) del = 0;
      if (del > n - start) del = n - start;
    }
    const removed = this.slice(start, start + del);
    const tail = this.slice(start + del);
    while (this.length > start) this.pop();
    for (let i = 2; i < a.length; i++) this.push(a[i]);
    for (let i = 0; i < tail.length; i++) this.push(tail[i]);
    return removed;
  },
  unshift(...items) {
    const old = this.slice();
    while (this.length > 0) this.pop();
    for (let i = 0; i < items.length; i++) this.push(items[i]);
    for (let i = 0; i < old.length; i++) this.push(old[i]);
    return this.length;
  },
  fill(v, start, end) {
    const n = this.length;
    const s = __clampIdx(start, n, 0);
    const e = __clampIdx(end, n, n);
    for (let i = s; i < e; i++) this[i] = v;
    return this;
  },
  findLast(fn) {
    for (let i = this.length - 1; i >= 0; i--) {
      if (fn(this[i], i, this)) return this[i];
    }
    return undefined;
  },
  findLastIndex(fn) {
    for (let i = this.length - 1; i >= 0; i--) {
      if (fn(this[i], i, this)) return i;
    }
    return -1;
  },
  reduceRight(fn, ...init) {
    let i = this.length - 1;
    let acc;
    if (init.length > 0) {
      acc = init[0];
    } else {
      if (i < 0) throw new TypeError("Reduce of empty array with no initial value");
      acc = this[i];
      i--;
    }
    for (; i >= 0; i--) acc = fn(acc, this[i], i, this);
    return acc;
  },
  flat(depth) {
    return __flatInto(this, depth === undefined ? 1 : depth, []);
  },
  flatMap(fn) {
    return __flatInto(this.map(fn), 1, []);
  },
  toSorted(cmp) {
    const c = this.slice();
    return cmp === undefined ? c.sort() : c.sort(cmp);
  },
  toReversed() {
    return this.slice().reverse();
  },
  with(i, v) {
    const c = this.slice();
    if (i < 0) i += c.length;
    if (!(i >= 0 && i < c.length)) throw new RangeError("Invalid index : " + i);
    c[i] = v;
    return c;
  },
};

// ---------- funcoes
const __fnproto = {
  call(t, ...a) {
    return __callfn(this, t, a);
  },
  apply(t, a) {
    return __callfn(this, t, a === undefined || a === null ? [] : a);
  },
  bind(t, ...pre) {
    const f = this;
    return function (...rest) {
      return __callfn(f, t, pre.concat(rest));
    };
  },
};

// ---------- objetos
const __objproto = {
  hasOwnProperty(k) {
    return __hasown(this, k);
  },
  isPrototypeOf(o) {
    let p = __getproto(o);
    while (p !== null) {
      if (p === this) return true;
      p = __getproto(p);
    }
    return false;
  },
};

__regproto(__mproto, __numproto, __fnproto, __objproto);

function __objSame(o) { return o; }
function __objFalse(o) { return false; }
function __objTrue(o) { return true; }
function __objCreate(p, props) {
  const o = {};
  __setproto(o, p);
  if (props !== undefined) __objDefineAll(o, props);
  return o;
}
function __objNames(o) {
  const k = Object.keys(o);
  if (Array.isArray(o)) k.push("length");
  return k;
}
function __objDefine(o, k, d) {
  if (d.get !== undefined) __defacc(o, k, d.get, 0);
  if (d.set !== undefined) __defacc(o, k, d.set, 1);
  if (d.get === undefined && d.set === undefined) o[k] = d.value;
  return o;
}
function __objDefineAll(o, props) {
  for (const k of Object.keys(props)) __objDefine(o, k, props[k]);
  return o;
}
function __objIs(a, b) {
  if (a !== a) return b !== b;
  if (a === 0 && b === 0) return 1 / a === 1 / b;
  return a === b;
}
function __objDesc(o, k) {
  if (!__hasown(o, k)) return undefined;
  return { value: o[k], writable: true, enumerable: true, configurable: true };
}
function __arrof(...a) {
  return a;
}
function __newarr(...a) {
  const r = [];
  if (a.length === 1 && typeof a[0] === "number") {
    const n = a[0];
    if (!(n >= 0 && n === Math.floor(n) && n < 4294967296)) throw new RangeError("Invalid array length");
    for (let i = 0; i < n; i++) r.push(undefined);
    return r;
  }
  for (let i = 0; i < a.length; i++) r.push(a[i]);
  return r;
}

// ---------- Number / globais
function isFinite(v) {
  v = Number(v);
  return v - v === 0;
}
function __isFiniteN(v) { return typeof v === "number" && v - v === 0; }
function __isNaNN(v) { return typeof v === "number" && v !== v; }
function __isInteger(v) { return typeof v === "number" && v - v === 0 && Math.floor(v) === v; }
function __isSafeInteger(v) { return __isInteger(v) && Math.abs(v) <= 9007199254740991; }
function __String(v) { return String(v); }
function __Number(v) { return Number(v); }
function __Boolean(v) { return Boolean(v); }
function __parseInt(s, r) { return parseInt(s, r); }
function __parseFloat(s) { return parseFloat(s); }
function __isNaNf(v) { return isNaN(v); }

// ---------- Math
function __mSign(x) {
  x = Number(x);
  if (x !== x || x === 0) return x;
  return x > 0 ? 1 : -1;
}
function __mCbrt(x) {
  x = Number(x);
  if (x !== x || x === 0 || x === Infinity || x === -Infinity) return x;
  const neg = x < 0;
  const a = neg ? -x : x;
  let r = Math.pow(a, 1 / 3);
  const rr = Math.round(r);
  if (rr * rr * rr === a) r = rr;
  else r = r - (r * r * r - a) / (3 * r * r);
  return neg ? -r : r;
}
function __mHypot(...a) {
  let s = 0;
  let big = 0;
  for (let i = 0; i < a.length; i++) {
    const v = Math.abs(Number(a[i]));
    if (v === Infinity) return Infinity;
    if (v !== v) big = NaN;
    else if (v > big) big = v;
  }
  if (big !== big) return NaN;
  if (big === 0) return 0;
  for (let i = 0; i < a.length; i++) {
    const v = Number(a[i]) / big;
    s += v * v;
  }
  return Math.sqrt(s) * big;
}
function __mLog2(x) {
  x = Number(x);
  const r = Math.log(x) * Math.LOG2E;
  const rr = Math.round(r);
  if (rr - r < 1e-9 && r - rr < 1e-9 && Math.pow(2, rr) === x) return rr;
  return r;
}
function __mLog10(x) {
  x = Number(x);
  const r = Math.log(x) * Math.LOG10E;
  const rr = Math.round(r);
  if (rr - r < 1e-9 && r - rr < 1e-9 && Math.pow(10, rr) === x) return rr;
  return r;
}
function __mAsin(x) { return Math.atan2(x, Math.sqrt(1 - x * x)); }
function __mAcos(x) { return x === 1 ? 0 : 2 * Math.atan(Math.sqrt((1 - x) / (1 + x))); }
function __mSinh(x) { return x === 0 ? x : (Math.exp(x) - Math.exp(-x)) / 2; }
function __mCosh(x) { return (Math.exp(x) + Math.exp(-x)) / 2; }
function __mTanh(x) {
  if (x === 0) return x;
  if (x > 20) return 1;
  if (x < -20) return -1;
  const e = Math.expm1(2 * x);
  return e / (e + 2);
}
function __mAsinh(x) {
  if (x === 0) return x;
  const a = x < 0 ? -x : x;
  const r = Math.log1p(a + a * a / (1 + Math.sqrt(1 + a * a)));
  return x < 0 ? -r : r;
}
function __mAcosh(x) { return Math.log(x + Math.sqrt(x * x - 1)); }
function __mAtanh(x) { return x === 0 ? x : Math.log1p(2 * x / (1 - x)) / 2; }
function __mExpm1(x) {
  if (x === 0) return x;
  if (x > -0.00001 && x < 0.00001) return x + x * x / 2 + x * x * x / 6;
  return Math.exp(x) - 1;
}
function __mLog1p(x) {
  if (x === 0) return x;
  if (x > -0.00001 && x < 0.00001) return x - x * x / 2 + x * x * x / 3;
  const u = 1 + x;
  if (u === 1) return x;
  return Math.log(u) * x / (u - 1);
}
function __mClz32(x) {
  x = x >>> 0;
  if (x === 0) return 32;
  let n = 0;
  while (x < 2147483648) {
    x = x * 2;
    n++;
  }
  return n;
}
function __mImul(a, b) {
  const ah = (a >>> 16) & 65535;
  const al = a & 65535;
  const bh = (b >>> 16) & 65535;
  const bl = b & 65535;
  return (al * bl + (((ah * bl + al * bh) << 16) >>> 0)) | 0;
}
function __mFround(x) {
  x = Number(x);
  if (x !== x || x === 0 || x === Infinity || x === -Infinity) return x;
  const neg = x < 0;
  const a = neg ? -x : x;
  if (a >= 3.4028235677973366e38) return neg ? -Infinity : Infinity;
  let e = __fexp(a) + 52;
  if (e < -126) e = -126;
  const ulp = __pow2(e - 23);
  const q = a / ulp;
  let f = Math.floor(q);
  const d = q - f;
  if (d > 0.5 || (d === 0.5 && f % 2 === 1)) f += 1;
  const r = f * ulp;
  return neg ? -r : r;
}
`;
