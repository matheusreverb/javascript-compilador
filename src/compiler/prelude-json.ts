/**
 * JSON.stringify / JSON.parse em JS (compilado junto com o programa so quando ele menciona `JSON`).
 * `__jq(texto)` (runtime) cita uma string no formato JSON. As mensagens de erro seguem as do V8 (Node 20+).
 */
export const JSON_SOURCE = String.raw`
function __jgap(space) {
  if (typeof space === "number") {
    const n = space > 10 ? 10 : Math.floor(space);
    let g = "";
    for (let i = 0; i < n; i++) g += " ";
    return g;
  }
  if (typeof space === "string") return space.length > 10 ? space.slice(0, 10) : space;
  return "";
}

function __jcname(o) {
  if (Array.isArray(o)) return "Array";
  const c = o.constructor;
  return c && c.name ? c.name : "Object";
}

function __jdesc(key) {
  return typeof key === "number" ? "index " + key : "property '" + key + "'";
}

function __jcirc(st, o, key) {
  const j = st.stack.indexOf(o);
  let m = "Converting circular structure to JSON\n    --> starting at object with constructor '" + __jcname(o) + "'";
  for (let i = j + 1; i < st.stack.length; i++) {
    m += "\n    |     " + __jdesc(st.keys[i]) + " -> object with constructor '" + __jcname(st.stack[i]) + "'";
  }
  m += "\n    --- " + __jdesc(key) + " closes the circle";
  throw new TypeError(m);
}

function __jval(holder, key, value, st, indent) {
  if (value !== null && (typeof value === "object" || typeof value === "function")) {
    const tj = value.toJSON;
    if (typeof tj === "function") value = value.toJSON(typeof key === "number" ? String(key) : key);
  }
  if (st.fn !== undefined) value = st.fn(typeof key === "number" ? String(key) : key, value);
  const t = typeof value;
  if (t === "string") return __jq(value);
  if (t === "number") return value - value === 0 ? String(value) : "null";
  if (t === "boolean") return value ? "true" : "false";
  if (value === null) return "null";
  if (t !== "object") return undefined;
  if (st.stack.includes(value)) __jcirc(st, value, key);
  st.stack.push(value);
  st.keys.push(key);
  const inner = indent + st.gap;
  const parts = [];
  let r;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const s = __jval(value, i, value[i], st, inner);
      parts.push(s === undefined ? "null" : s);
    }
    if (parts.length === 0) r = "[]";
    else if (st.gap === "") r = "[" + parts.join(",") + "]";
    else r = "[\n" + inner + parts.join(",\n" + inner) + "\n" + indent + "]";
  } else {
    const names = st.list !== undefined ? st.list : Object.keys(value);
    const sep = st.gap === "" ? ":" : ": ";
    for (const k of names) {
      const s = __jval(value, k, value[k], st, inner);
      if (s !== undefined) parts.push(__jq(k) + sep + s);
    }
    if (parts.length === 0) r = "{}";
    else if (st.gap === "") r = "{" + parts.join(",") + "}";
    else r = "{\n" + inner + parts.join(",\n" + inner) + "\n" + indent + "}";
  }
  st.stack.pop();
  st.keys.pop();
  return r;
}

function __jstringify(value, replacer, space) {
  const st = { fn: undefined, list: undefined, gap: __jgap(space), stack: [], keys: [] };
  if (typeof replacer === "function") st.fn = replacer;
  else if (Array.isArray(replacer)) {
    st.list = [];
    for (const k of replacer) {
      if (typeof k === "string" || typeof k === "number") {
        const s = String(k);
        if (!st.list.includes(s)) st.list.push(s);
      }
    }
  }
  return __jval({ "": value }, "", value, st, "");
}

// ---- parse
function __jpos(p, i) {
  let line = 1;
  let last = -1;
  for (let k = 0; k < i; k++) {
    if (p.s.charCodeAt(k) === 10) {
      line++;
      last = k;
    }
  }
  return "at position " + i + " (line " + line + " column " + (i - last) + ")";
}

function __jfail(p, i, msg) {
  const s = p.s;
  const n = s.length;
  if (msg !== undefined) throw new SyntaxError(msg + (msg.indexOf("after JSON") >= 0 ? " " : " in JSON ") + __jpos(p, i));
  if (i >= n) throw new SyntaxError("Unexpected end of JSON input");
  const c = s.charCodeAt(i);
  if (c === 34) throw new SyntaxError("Unexpected string in JSON " + __jpos(p, i));
  if (c === 45 || (c >= 48 && c <= 57)) throw new SyntaxError("Unexpected number in JSON " + __jpos(p, i));
  if (s === "undefined" || s === "[object Object]") throw new SyntaxError("\"" + s + "\" is not valid JSON");
  const tok = "Unexpected token '" + s.charAt(i) + "', ";
  if (n < 21) throw new SyntaxError(tok + "\"" + s + "\" is not valid JSON");
  let a = i - 10;
  let b = i + 10;
  if (a < 0) a = 0;
  if (b > n) b = n;
  throw new SyntaxError(tok + (a > 0 ? "..." : "") + "\"" + s.slice(a, b) + "\"" + (b < n ? "..." : "") + " is not valid JSON");
}

function __jws(p) {
  const s = p.s;
  let i = p.i;
  for (;;) {
    const c = s.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9) i++;
    else break;
  }
  p.i = i;
}

function __jlit(p, word, value) {
  const s = p.s;
  for (let k = 0; k < word.length; k++) {
    if (p.i + k >= s.length || s.charCodeAt(p.i + k) !== word.charCodeAt(k)) __jfail(p, p.i + k);
  }
  p.i += word.length;
  return value;
}

function __jhex(p, i) {
  const c = p.s.charCodeAt(i);
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return -1;
}

function __jpstr(p) {
  const s = p.s;
  const n = s.length;
  let i = p.i + 1;
  let start = i;
  let out = "";
  for (;;) {
    if (i >= n) __jfail(p, n, "Unterminated string");
    const c = s.charCodeAt(i);
    if (c === 34) break;
    if (c < 32) __jfail(p, i, "Bad control character in string literal");
    if (c === 92) {
      out += s.slice(start, i);
      i++;
      if (i >= n) __jfail(p, n, "Unterminated string");
      const e = s.charCodeAt(i);
      if (e === 110) out += "\n";
      else if (e === 116) out += "\t";
      else if (e === 114) out += "\r";
      else if (e === 98) out += "\b";
      else if (e === 102) out += "\f";
      else if (e === 34) out += "\"";
      else if (e === 92) out += "\\";
      else if (e === 47) out += "/";
      else if (e === 117) {
        let code = 0;
        for (let k = 1; k <= 4; k++) {
          const h = i + k < n ? __jhex(p, i + k) : -1;
          if (h < 0) __jfail(p, i + k, "Bad Unicode escape");
          code = code * 16 + h;
        }
        out += String.fromCharCode(code);
        i += 4;
      } else __jfail(p, i, "Bad escaped character");
      i++;
      start = i;
    } else i++;
  }
  out += s.slice(start, i);
  p.i = i + 1;
  return out;
}

function __jpnum(p) {
  const s = p.s;
  const n = s.length;
  let i = p.i;
  const begin = i;
  if (s.charCodeAt(i) === 45) {
    i++;
    const c = i < n ? s.charCodeAt(i) : 0;
    if (!(c >= 48 && c <= 57)) __jfail(p, i, "No number after minus sign");
  }
  if (s.charCodeAt(i) === 48) {
    i++;
    const c = i < n ? s.charCodeAt(i) : 0;
    if (c >= 48 && c <= 57) __jfail(p, i);
  } else {
    while (i < n && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) i++;
  }
  if (i < n && s.charCodeAt(i) === 46) {
    i++;
    const c = i < n ? s.charCodeAt(i) : 0;
    if (!(c >= 48 && c <= 57)) __jfail(p, i, "Unterminated fractional number");
    while (i < n && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) i++;
  }
  if (i < n && (s.charCodeAt(i) === 101 || s.charCodeAt(i) === 69)) {
    i++;
    if (i < n && (s.charCodeAt(i) === 43 || s.charCodeAt(i) === 45)) i++;
    const c = i < n ? s.charCodeAt(i) : 0;
    if (!(c >= 48 && c <= 57)) __jfail(p, i, "Exponent part is missing a number");
    while (i < n && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) i++;
  }
  p.i = i;
  return Number(s.slice(begin, i));
}

function __jpval(p) {
  __jws(p);
  const s = p.s;
  if (p.i >= s.length) __jfail(p, p.i);
  const c = s.charCodeAt(p.i);
  if (c === 123) {
    p.i++;
    const o = {};
    __jws(p);
    if (s.charCodeAt(p.i) === 125) {
      p.i++;
      return o;
    }
    let afterComma = false;
    for (;;) {
      __jws(p);
      if (s.charCodeAt(p.i) !== 34) __jfail(p, p.i, afterComma ? "Expected double-quoted property name" : "Expected property name or '}'");
      const k = __jpstr(p);
      __jws(p);
      if (s.charCodeAt(p.i) !== 58) __jfail(p, p.i, "Expected ':' after property name");
      p.i++;
      o[k] = __jpval(p);
      __jws(p);
      const d = s.charCodeAt(p.i);
      if (d === 44) {
        p.i++;
        afterComma = true;
        continue;
      }
      if (d === 125) {
        p.i++;
        return o;
      }
      __jfail(p, p.i, "Expected ',' or '}' after property value");
    }
  }
  if (c === 91) {
    p.i++;
    const a = [];
    __jws(p);
    if (s.charCodeAt(p.i) === 93) {
      p.i++;
      return a;
    }
    for (;;) {
      a.push(__jpval(p));
      __jws(p);
      const d = s.charCodeAt(p.i);
      if (d === 44) {
        p.i++;
        continue;
      }
      if (d === 93) {
        p.i++;
        return a;
      }
      __jfail(p, p.i, "Expected ',' or ']' after array element");
    }
  }
  if (c === 34) return __jpstr(p);
  if (c === 116) return __jlit(p, "true", true);
  if (c === 102) return __jlit(p, "false", false);
  if (c === 110) return __jlit(p, "null", null);
  if (c === 45 || (c >= 48 && c <= 57)) return __jpnum(p);
  __jfail(p, p.i);
}

function __jrev(holder, key, rv) {
  const val = holder[key];
  if (val !== null && typeof val === "object") {
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) val[i] = __jrev(val, i, rv);
    } else {
      for (const k of Object.keys(val)) {
        const nv = __jrev(val, k, rv);
        val[k] = nv;
      }
    }
  }
  return rv(typeof key === "number" ? String(key) : key, val);
}

function __jparse(text, reviver) {
  const p = { s: String(text), i: 0 };
  const v = __jpval(p);
  __jws(p);
  if (p.i < p.s.length) __jfail(p, p.i, "Unexpected non-whitespace character after JSON");
  if (typeof reviver === "function") return __jrev({ "": v }, "", reviver);
  return v;
}

const JSON = { stringify: __jstringify, parse: __jparse };
`;
