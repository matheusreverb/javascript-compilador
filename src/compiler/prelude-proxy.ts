/**
 * `Proxy` e `Reflect`, escritos em JS. O runtime desvia as operacoes sobre um proxy (get, set, in, delete, chaves,
 * hasOwn, getPrototypeOf) para `__pxOp`, que consulta o handler (ver `__rt_pxop` em rt.ts).
 * Limitacoes: o alvo precisa ser um objeto ou array (nao funcao: sem traps apply/construct), e `Array.isArray(proxy)` e falso.
 */
export const PROXY_SOURCE = String.raw`
const __pxSent = {};

function __pxFail(trap, k) {
  throw new TypeError("'" + trap + "' on proxy: trap returned falsish for property '" + String(k) + "'");
}

function __pxKeys(p) {
  const h = p["#phandler"];
  const t = p["#ptarget"];
  if (h.ownKeys !== undefined) return h.ownKeys(t);
  return Object.keys(t);
}

function __pxOp(op, p, k, v) {
  const h = p["#phandler"];
  const t = p["#ptarget"];
  if (op === 0) {
    if (h.get !== undefined) return h.get(t, k, p);
    return t[k];
  }
  if (op === 1) {
    if (h.set !== undefined) {
      if (!h.set(t, k, v, p)) __pxFail("set", k);
    } else {
      t[k] = v;
    }
    return v;
  }
  if (op === 2) {
    if (h.has !== undefined) return !!h.has(t, k);
    return k in t;
  }
  if (op === 3) {
    if (h.deleteProperty !== undefined) {
      if (!h.deleteProperty(t, k)) __pxFail("deleteProperty", k);
      return true;
    }
    return delete t[k];
  }
  if (op === 4) return __pxKeys(p);
  if (op === 5) {
    if (h.getOwnPropertyDescriptor !== undefined) return h.getOwnPropertyDescriptor(t, k) !== undefined;
    return __hasown(t, k);
  }
  if (op === 6) {
    if (h.getPrototypeOf !== undefined) return h.getPrototypeOf(t);
    return __getproto(t);
  }
  const keys = __pxKeys(p);
  if (op === 7) {
    const r = [];
    for (let i = 0; i < keys.length; i++) r.push(p[keys[i]]);
    return r;
  }
  const o = {};
  for (let i = 0; i < keys.length; i++) o[keys[i]] = p[keys[i]];
  return o;
}

function Proxy(target, handler) {
  if (target === null || typeof target !== "object" || handler === null || typeof handler !== "object") {
    throw new TypeError("Cannot create proxy with a non-object as target or handler");
  }
  const o = {};
  __setproto(o, __pxSent);
  o["#ptarget"] = target;
  o["#phandler"] = handler;
  return o;
}

__regpx(__pxOp, __pxSent);
`;

export const REFLECT_SOURCE = String.raw`
const Reflect = {
  get: function (t, k, r) { return t[k]; },
  set: function (t, k, v, r) { t[k] = v; return true; },
  has: function (t, k) { return k in t; },
  deleteProperty: function (t, k) { return delete t[k]; },
  ownKeys: function (t) { return Object.getOwnPropertyNames(t); },
  getPrototypeOf: function (t) { return Object.getPrototypeOf(t); },
  setPrototypeOf: function (t, p) { Object.setPrototypeOf(t, p); return true; },
  defineProperty: function (t, k, d) { Object.defineProperty(t, k, d); return true; },
  getOwnPropertyDescriptor: function (t, k) { return Object.getOwnPropertyDescriptor(t, k); },
  apply: function (f, th, args) { return f.apply(th, args); },
  construct: function (C, args) { return new C(...args); },
  isExtensible: function (t) { return Object.isExtensible(t); },
  preventExtensions: function (t) { Object.preventExtensions(t); return true; },
};
`;
