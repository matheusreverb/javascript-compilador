/**
 * `Date` em JS (compilado junto com o programa so quando ele usa algo alem de `Date.now()`).
 * O valor e guardado em ms desde 1970 (UTC) em `#t`. O fuso horario vem do Windows (`__tzoff(ms)` = minutos a leste de UTC naquele
 * instante, com horario de verao); `__locale()` e o idioma do usuario. Formatacao local: en-US e pt-BR.
 */
export const DATE_SOURCE = String.raw`
const __MSD = 86400000;
const __MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const __DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const __MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const __MONTHS_PT_S = ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."];
const __DAYS_PT = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const __DAYS_PT_S = ["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."];

function __p2(n) { return n < 10 ? "0" + n : "" + n; }
function __p3(n) { return n < 10 ? "00" + n : n < 100 ? "0" + n : "" + n; }
function __p4(n) { return n < 10 ? "000" + n : n < 100 ? "00" + n : n < 1000 ? "0" + n : "" + n; }

function __daysFromCivil(y, m, d) {
  if (m <= 2) y -= 1;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m > 2 ? m - 3 : m + 9) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

// [ano, mes (1-12), dia]
function __civilFromDays(z) {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [m <= 2 ? yoe + era * 400 + 1 : yoe + era * 400, m, d];
}

// valor (ms) a partir de componentes UTC (mes 0-11; qualquer componente pode estourar)
function __mk(y, mo, d, h, mi, s, ms) {
  if (!(y - y === 0 && mo - mo === 0 && d - d === 0 && h - h === 0 && mi - mi === 0 && s - s === 0 && ms - ms === 0)) return NaN;
  y = Math.trunc(y);
  mo = Math.trunc(mo);
  const ym = y + Math.floor(mo / 12);
  const mn = mo - Math.floor(mo / 12) * 12;
  const days = __daysFromCivil(ym, mn + 1, 1) + Math.trunc(d) - 1;
  return days * __MSD + Math.trunc(h) * 3600000 + Math.trunc(mi) * 60000 + Math.trunc(s) * 1000 + Math.trunc(ms);
}

function __clip(t) {
  if (t - t !== 0 || Math.abs(t) > 8.64e15) return NaN;
  return Math.trunc(t) + 0;
}

// hora local (componentes locais) -> UTC
function __fromLocal(t) {
  if (t - t !== 0) return NaN;
  const off = __tzoff(t - __tzoff(t) * 60000);
  return t - off * 60000;
}

// [ano, mes0, dia, hora, min, seg, ms, diaDaSemana]
function __dparts(t, local) {
  if (local) t += __tzoff(t) * 60000;
  const days = Math.floor(t / __MSD);
  let r = t - days * __MSD;
  const c = __civilFromDays(days);
  const h = Math.floor(r / 3600000);
  r -= h * 3600000;
  const mi = Math.floor(r / 60000);
  r -= mi * 60000;
  const s = Math.floor(r / 1000);
  const wd = (days + 4) % 7;
  return [c[0], c[1] - 1, c[2], h, mi, s, r - s * 1000, wd < 0 ? wd + 7 : wd];
}

function __dnum(s, i, n) {
  if (i + n > s.length) return -1;
  let v = 0;
  for (let k = 0; k < n; k++) {
    const c = s.charCodeAt(i + k);
    if (c < 48 || c > 57) return -1;
    v = v * 10 + (c - 48);
  }
  return v;
}

function __parseISO(s) {
  const n = s.length;
  let i = 0;
  let sign = 1;
  let y;
  if (s.charAt(0) === "+" || s.charAt(0) === "-") {
    sign = s.charAt(0) === "-" ? -1 : 1;
    y = __dnum(s, 1, 6);
    i = 7;
  } else {
    y = __dnum(s, 0, 4);
    i = 4;
  }
  if (y < 0) return undefined;
  y *= sign;
  let mo = 1;
  let d = 1;
  let h = 0;
  let mi = 0;
  let sec = 0;
  let ms = 0;
  if (i < n && s.charAt(i) === "-") {
    mo = __dnum(s, i + 1, 2);
    if (mo < 1 || mo > 12) return undefined;
    i += 3;
    if (i < n && s.charAt(i) === "-") {
      d = __dnum(s, i + 1, 2);
      if (d < 1 || d > 31) return undefined;
      i += 3;
    }
  }
  if (i === n) return __mk(y, mo - 1, d, 0, 0, 0, 0);
  const sep = s.charAt(i);
  if (sep !== "T" && sep !== "t" && sep !== " ") return undefined;
  h = __dnum(s, i + 1, 2);
  if (h < 0 || s.charAt(i + 3) !== ":") return undefined;
  mi = __dnum(s, i + 4, 2);
  if (mi < 0) return undefined;
  i += 6;
  if (i < n && s.charAt(i) === ":") {
    sec = __dnum(s, i + 1, 2);
    if (sec < 0) return undefined;
    i += 3;
    if (i < n && (s.charAt(i) === "." || s.charAt(i) === ",")) {
      let k = i + 1;
      let frac = 0;
      let digits = 0;
      while (k < n && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) {
        if (digits < 3) {
          frac = frac * 10 + (s.charCodeAt(k) - 48);
          digits++;
        }
        k++;
      }
      if (k === i + 1) return undefined;
      while (digits < 3) {
        frac *= 10;
        digits++;
      }
      ms = frac;
      i = k;
    }
  }
  if (h > 24 || mi > 59 || sec > 59) return undefined;
  let off;
  if (i === n) {
    off = undefined;
  } else if (s.charAt(i) === "Z" || s.charAt(i) === "z") {
    off = 0;
    i++;
  } else if (s.charAt(i) === "+" || s.charAt(i) === "-") {
    const oh = __dnum(s, i + 1, 2);
    let om = 0;
    let k = i + 3;
    if (s.charAt(k) === ":") k++;
    om = __dnum(s, k, 2);
    if (oh < 0 || om < 0) return undefined;
    off = (oh * 60 + om) * (s.charAt(i) === "-" ? -1 : 1);
    i = k + 2;
  } else return undefined;
  if (i !== n) return undefined;
  const t = __mk(y, mo - 1, d, h, mi, sec, ms);
  if (off === undefined) return __fromLocal(t);
  return t - off * 60000;
}

function __monthIdx(w) {
  const l = w.toLowerCase();
  if (l.length < 3) return -1;
  for (let i = 0; i < 12; i++) {
    const m = __MONTHS[i].toLowerCase();
    if (m.slice(0, l.length) === l && (l.length === 3 || l.length === m.length)) return i;
  }
  return -1;
}

// formatos "classicos" do V8: "Dec 13, 2026 10:00:00", "13 Dec 2026", "2026/12/13", "12/13/2026", RFC 2822, saida de toString
function __parseLegacy(s) {
  const n = s.length;
  let i = 0;
  let y = -1;
  let mo = -1;
  let d = -1;
  let h = 0;
  let mi = 0;
  let sec = 0;
  let ms = 0;
  let pm = 0;
  let off;
  const nums = [];
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c === 40) {
      while (i < n && s.charCodeAt(i) !== 41) i++;
      i++;
    } else if (c >= 48 && c <= 57) {
      let j = i;
      let v = 0;
      while (j < n && s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) {
        v = v * 10 + (s.charCodeAt(j) - 48);
        j++;
      }
      const sepc = j < n ? s.charAt(j) : "";
      if (sepc === ":") {
        h = v;
        let k = j + 1;
        let v2 = 0;
        while (k < n && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) {
          v2 = v2 * 10 + (s.charCodeAt(k) - 48);
          k++;
        }
        mi = v2;
        if (k < n && s.charAt(k) === ":") {
          k++;
          let v3 = 0;
          while (k < n && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) {
            v3 = v3 * 10 + (s.charCodeAt(k) - 48);
            k++;
          }
          sec = v3;
          if (k < n && s.charAt(k) === ".") {
            k++;
            let f = 0;
            let dg = 0;
            while (k < n && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) {
              if (dg < 3) {
                f = f * 10 + (s.charCodeAt(k) - 48);
                dg++;
              }
              k++;
            }
            while (dg < 3) {
              f *= 10;
              dg++;
            }
            ms = f;
          }
        }
        i = k;
      } else if (sepc === "/" || (sepc === "-" && nums.length === 0 && mo < 0)) {
        // a/b/c
        const parts = [v];
        let k = j;
        while (k < n && (s.charAt(k) === "/" || s.charAt(k) === "-") && parts.length < 3) {
          k++;
          let v2 = 0;
          let any = false;
          while (k < n && s.charCodeAt(k) >= 48 && s.charCodeAt(k) <= 57) {
            v2 = v2 * 10 + (s.charCodeAt(k) - 48);
            k++;
            any = true;
          }
          if (!any) return NaN;
          parts.push(v2);
        }
        if (parts.length !== 3) return NaN;
        if (parts[0] > 31) {
          y = parts[0];
          mo = parts[1] - 1;
          d = parts[2];
        } else {
          mo = parts[0] - 1;
          d = parts[1];
          y = parts[2];
        }
        i = k;
      } else {
        nums.push(v);
        i = j;
      }
    } else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      let j = i;
      while (j < n && ((s.charCodeAt(j) >= 65 && s.charCodeAt(j) <= 90) || (s.charCodeAt(j) >= 97 && s.charCodeAt(j) <= 122))) j++;
      const w = s.slice(i, j);
      const lw = w.toLowerCase();
      if (lw === "am") {
        pm = 1;
      } else if (lw === "pm") {
        pm = 2;
      } else if (lw === "z" || lw === "gmt" || lw === "utc" || lw === "ut") {
        off = 0;
      } else {
        const m = __monthIdx(w);
        if (m >= 0) mo = m;
        else {
          let isday = false;
          for (let k = 0; k < 7; k++) if (lw.length >= 3 && __DAYS[k].toLowerCase().slice(0, lw.length) === lw) isday = true;
          if (!isday) return NaN;
        }
      }
      i = j;
    } else if ((c === 43 || c === 45) && (h > 0 || mi > 0 || off === 0 || sec > 0) && i + 1 < n && s.charCodeAt(i + 1) >= 48 && s.charCodeAt(i + 1) <= 57) {
      let j = i + 1;
      let v = 0;
      let digits = 0;
      while (j < n && ((s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) || s.charAt(j) === ":")) {
        if (s.charAt(j) !== ":") {
          v = v * 10 + (s.charCodeAt(j) - 48);
          digits++;
        }
        j++;
      }
      const oh = digits <= 2 ? v : Math.floor(v / 100);
      const om = digits <= 2 ? 0 : v % 100;
      off = (oh * 60 + om) * (c === 45 ? -1 : 1);
      i = j;
    } else {
      i++;
    }
  }
  if (mo >= 0 && d < 0) {
    // "Dec 13, 2026" / "13 Dec 2026"
    if (nums.length < 1) return NaN;
    if (nums.length === 1) {
      if (nums[0] > 31) {
        y = nums[0];
        d = 1;
      } else {
        d = nums[0];
        y = 2001;
      }
    } else if (nums[0] > 31) {
      y = nums[0];
      d = nums[1];
    } else {
      d = nums[0];
      y = nums[1];
    }
  }
  if (mo < 0 || d < 0 || y < 0) return NaN;
  if (y < 50) y += 2000;
  else if (y < 100) y += 1900;
  if (pm === 2 && h < 12) h += 12;
  if (pm === 1 && h === 12) h = 0;
  const t = __mk(y, mo, d, h, mi, sec, ms);
  if (off === undefined) return __fromLocal(t);
  return t - off * 60000;
}

function __dparse(s) {
  s = String(s).trim();
  const r = __parseISO(s);
  if (r !== undefined) return __clip(r);
  return __clip(__parseLegacy(s));
}

function __tzstr(t) {
  const off = __tzoff(t);
  const a = Math.abs(off);
  return "GMT" + (off < 0 ? "-" : "+") + __p2(Math.floor(a / 60)) + __p2(a % 60);
}

// ---- formatacao local (en-US e pt-BR)
function __dloc(t, locales, opts, mode) {
  if (t - t !== 0) return "Invalid Date";
  let loc = __locale();
  if (typeof locales === "string") loc = locales;
  else if (Array.isArray(locales) && locales.length > 0) loc = String(locales[0]);
  const pt = loc.slice(0, 2) === "pt";
  const o = opts === undefined || opts === null ? {} : opts;
  const p = __dparts(t, o.timeZone !== "UTC");
  let weekday = o.weekday;
  let year = o.year;
  let month = o.month;
  let day = o.day;
  let hour = o.hour;
  let minute = o.minute;
  let second = o.second;
  const ds = o.dateStyle;
  const ts = o.timeStyle;
  if (ds !== undefined || ts !== undefined) {
    if (ds === "full") { weekday = "long"; year = "numeric"; month = "long"; day = "numeric"; }
    else if (ds === "long") { year = "numeric"; month = "long"; day = "numeric"; }
    else if (ds === "medium") { year = "numeric"; month = "short"; day = "numeric"; }
    else if (ds === "short") { year = pt ? "numeric" : "2-digit"; month = "numeric"; day = "numeric"; }
    if (ts !== undefined) { hour = "numeric"; minute = "2-digit"; if (ts !== "short") second = "2-digit"; }
  } else {
    const has = weekday !== undefined || year !== undefined || month !== undefined || day !== undefined || hour !== undefined || minute !== undefined || second !== undefined;
    if (!has) {
      if (mode !== 2) { year = "numeric"; month = "numeric"; day = "numeric"; }
      if (mode !== 1) { hour = "numeric"; minute = "2-digit"; second = "2-digit"; }
    }
  }
  let date = "";
  const mtext = month === "long" || month === "short" || month === "narrow";
  const yv = year === undefined ? "" : year === "2-digit" ? __p2(p[0] % 100) : "" + p[0];
  const dv = day === undefined ? "" : day === "2-digit" ? __p2(p[2]) : "" + p[2];
  const wv = weekday === undefined ? "" : pt ? (weekday === "long" ? __DAYS_PT[p[7]] : __DAYS_PT_S[p[7]]) : weekday === "long" ? __DAYS[p[7]] : __DAYS[p[7]].slice(0, 3);
  if (mtext) {
    const mv = pt ? (month === "long" ? __MONTHS_PT[p[1]] : __MONTHS_PT_S[p[1]]) : month === "long" ? __MONTHS[p[1]] : __MONTHS[p[1]].slice(0, 3);
    if (pt) {
      date = dv !== "" ? dv + " de " + mv : mv;
      if (yv !== "") date += " de " + yv;
    } else {
      date = mv;
      if (dv !== "") date += " " + dv;
      if (yv !== "") date += (dv !== "" ? ", " : " ") + yv;
    }
    if (wv !== "") date = wv + ", " + date;
  } else if (month !== undefined) {
    // pt-BR escreve dia e mes numericos com dois digitos (15/03/2024)
    const mv = month === "2-digit" || pt ? __p2(p[1] + 1) : "" + (p[1] + 1);
    const dvn = pt && day === "numeric" ? __p2(p[2]) : dv;
    const parts = pt ? [dvn, mv, yv] : [mv, dv, yv];
    const keep = [];
    for (const x of parts) if (x !== "") keep.push(x);
    date = keep.join("/");
    if (wv !== "") date = wv + ", " + date;
  } else {
    const keep = [];
    if (wv !== "") keep.push(wv);
    if (dv !== "") keep.push(dv);
    if (yv !== "") keep.push(yv);
    date = keep.join(", ");
  }
  let time = "";
  if (hour !== undefined || minute !== undefined || second !== undefined) {
    let h12 = !pt;
    if (o.hour12 !== undefined) h12 = o.hour12;
    else if (o.hourCycle === "h23" || o.hourCycle === "h24") h12 = false;
    const parts = [];
    let suffix = "";
    if (hour !== undefined) {
      let h = p[3];
      if (h12) {
        suffix = h >= 12 ? " PM" : " AM";
        h = h % 12;
        if (h === 0) h = 12;
      }
      parts.push(hour === "2-digit" || (!h12 && pt) || (!h12 && minute !== undefined) ? __p2(h) : "" + h);
    }
    if (minute !== undefined) parts.push(hour !== undefined || minute === "2-digit" ? __p2(p[4]) : "" + p[4]);
    if (second !== undefined) parts.push(minute !== undefined || second === "2-digit" ? __p2(p[5]) : "" + p[5]);
    time = parts.join(":") + suffix;
  }
  if (date === "" || time === "") return date + time;
  return date + (month === "long" ? (pt ? " às " : " at ") : ", ") + time;
}

class Date {
  #t;
  constructor(...a) {
    if (a.length === 0) {
      this.#t = __datenow();
    } else if (a.length === 1) {
      let v = a[0];
      if (v instanceof Date) v = v.#t;
      else if (typeof v === "object" && v !== null) v = v.valueOf();
      if (typeof v === "string") this.#t = __dparse(v);
      else this.#t = __clip(Number(v));
    } else {
      const g = (i, dflt) => (i < a.length ? Number(a[i]) : dflt);
      let y = g(0, NaN);
      if (y - y === 0 && Math.trunc(y) >= 0 && Math.trunc(y) <= 99) y = 1900 + Math.trunc(y);
      this.#t = __clip(__fromLocal(__mk(y, g(1, 0), g(2, 1), g(3, 0), g(4, 0), g(5, 0), g(6, 0))));
    }
  }
  static now() { return __datenow(); }
  static parse(s) { return __dparse(s); }
  static UTC(...a) {
    const g = (i, dflt) => (i < a.length ? Number(a[i]) : dflt);
    let y = g(0, NaN);
    if (y - y === 0 && Math.trunc(y) >= 0 && Math.trunc(y) <= 99) y = 1900 + Math.trunc(y);
    return __clip(__mk(y, g(1, 0), g(2, 1), g(3, 0), g(4, 0), g(5, 0), g(6, 0)));
  }
  getTime() { return this.#t; }
  valueOf() { return this.#t; }
  __get(local, i) {
    if (this.#t - this.#t !== 0) return NaN;
    return __dparts(this.#t, local)[i];
  }
  getFullYear() { return this.__get(true, 0); }
  getMonth() { return this.__get(true, 1); }
  getDate() { return this.__get(true, 2); }
  getHours() { return this.__get(true, 3); }
  getMinutes() { return this.__get(true, 4); }
  getSeconds() { return this.__get(true, 5); }
  getMilliseconds() { return this.__get(true, 6); }
  getDay() { return this.__get(true, 7); }
  getUTCFullYear() { return this.__get(false, 0); }
  getUTCMonth() { return this.__get(false, 1); }
  getUTCDate() { return this.__get(false, 2); }
  getUTCHours() { return this.__get(false, 3); }
  getUTCMinutes() { return this.__get(false, 4); }
  getUTCSeconds() { return this.__get(false, 5); }
  getUTCMilliseconds() { return this.__get(false, 6); }
  getUTCDay() { return this.__get(false, 7); }
  getTimezoneOffset() { return this.#t - this.#t !== 0 ? NaN : -__tzoff(this.#t) + 0; }
  __set(local, idx, max, a) {
    const t = this.#t;
    const p = t - t !== 0 ? (idx === 0 ? [1970, 0, 1, 0, 0, 0, 0, 0] : undefined) : __dparts(t, local);
    if (p === undefined) return NaN;
    for (let k = 0; k < a.length && k < max; k++) p[idx + k] = Number(a[k]);
    if (a.length === 0) p[idx] = NaN;
    let v = __mk(p[0], p[1], p[2], p[3], p[4], p[5], p[6]);
    if (local) v = __fromLocal(v);
    this.#t = __clip(v);
    return this.#t;
  }
  setTime(v) {
    this.#t = __clip(Number(v));
    return this.#t;
  }
  setFullYear(...a) { return this.__set(true, 0, 3, a); }
  setMonth(...a) { return this.__set(true, 1, 2, a); }
  setDate(...a) { return this.__set(true, 2, 1, a); }
  setHours(...a) { return this.__set(true, 3, 4, a); }
  setMinutes(...a) { return this.__set(true, 4, 3, a); }
  setSeconds(...a) { return this.__set(true, 5, 2, a); }
  setMilliseconds(...a) { return this.__set(true, 6, 1, a); }
  setUTCFullYear(...a) { return this.__set(false, 0, 3, a); }
  setUTCMonth(...a) { return this.__set(false, 1, 2, a); }
  setUTCDate(...a) { return this.__set(false, 2, 1, a); }
  setUTCHours(...a) { return this.__set(false, 3, 4, a); }
  setUTCMinutes(...a) { return this.__set(false, 4, 3, a); }
  setUTCSeconds(...a) { return this.__set(false, 5, 2, a); }
  setUTCMilliseconds(...a) { return this.__set(false, 6, 1, a); }
  toISOString() {
    const t = this.#t;
    if (t - t !== 0) throw new RangeError("Invalid time value");
    const p = __dparts(t, false);
    const y = p[0];
    const ys = y >= 0 && y <= 9999 ? __p4(y) : (y < 0 ? "-" : "+") + ("" + (Math.abs(y) + 1000000)).slice(1);
    return ys + "-" + __p2(p[1] + 1) + "-" + __p2(p[2]) + "T" + __p2(p[3]) + ":" + __p2(p[4]) + ":" + __p2(p[5]) + "." + __p3(p[6]) + "Z";
  }
  toJSON() { return this.#t - this.#t !== 0 ? null : this.toISOString(); }
  toDateString() {
    const t = this.#t;
    if (t - t !== 0) return "Invalid Date";
    const p = __dparts(t, true);
    return __DAYS[p[7]].slice(0, 3) + " " + __MONTHS[p[1]].slice(0, 3) + " " + __p2(p[2]) + " " + (p[0] < 0 ? "-" + __p4(-p[0]) : __p4(p[0]));
  }
  toTimeString() {
    const t = this.#t;
    if (t - t !== 0) return "Invalid Date";
    const p = __dparts(t, true);
    return __p2(p[3]) + ":" + __p2(p[4]) + ":" + __p2(p[5]) + " " + __tzstr(t) + " (" + __tzname(t) + ")";
  }
  toString() {
    const t = this.#t;
    if (t - t !== 0) return "Invalid Date";
    return this.toDateString() + " " + this.toTimeString();
  }
  toUTCString() {
    const t = this.#t;
    if (t - t !== 0) return "Invalid Date";
    const p = __dparts(t, false);
    return __DAYS[p[7]].slice(0, 3) + ", " + __p2(p[2]) + " " + __MONTHS[p[1]].slice(0, 3) + " " + __p4(p[0]) + " " + __p2(p[3]) + ":" + __p2(p[4]) + ":" + __p2(p[5]) + " GMT";
  }
  toGMTString() { return this.toUTCString(); }
  toLocaleString(l, o) { return __dloc(this.#t, l, o, 0); }
  toLocaleDateString(l, o) { return __dloc(this.#t, l, o, 1); }
  toLocaleTimeString(l, o) { return __dloc(this.#t, l, o, 2); }
}

function __dateins(d) {
  return d.getTime() - d.getTime() !== 0 ? "Invalid Date" : d.toISOString();
}
__regins(__dateins, 1);
`;
