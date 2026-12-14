/**
 * Expressoes regulares escritas em JS (compiladas junto com o programa quando ele usa `/regex/` ou `new RegExp`).
 *
 * O padrao e lido por um parser recursivo (`__RxP`) que gera uma arvore; a arvore vira closures encadeadas
 * (cada nó recebe a posicao e a "continuacao"), o que da backtracking completo: alternancia, grupos (com nome),
 * quantificadores gulosos/preguicosos, retrovisores, lookahead/lookbehind, classes, ancoras, flags g i m s u y.
 * `\p{...}` usa tabelas aproximadas (letras, digitos, pontuacao, emoji e alguns alfabetos).
 *
 * Os metodos de texto que aceitam regex (`replace`, `replaceAll`, `split`, `match`, `matchAll`, `search`) chamam os
 * metodos `__rx*` do objeto RegExp.
 */
export const REGEX_SOURCE = String.raw`
// ---------- RegExp: tabelas e auxiliares
const __RXBS = String.fromCharCode(92);
const __RX_SPACE = [9, 13, 32, 32, 160, 160, 5760, 5760, 8192, 8202, 8232, 8233, 8239, 8239, 8287, 8287, 12288, 12288, 65279, 65279];
const __RX_LETTER = [65, 90, 97, 122, 170, 170, 181, 181, 186, 186, 192, 214, 216, 246, 248, 705, 880, 883, 886, 887, 890, 893, 895, 895, 902, 902, 904, 1013, 1015, 1153, 1162, 1327, 1329, 1366, 1369, 1369, 1377, 1415, 1488, 1514, 1568, 1610, 1646, 1647, 1649, 1747, 2308, 2361, 3585, 3630, 4256, 4293, 4304, 4346, 4352, 4607, 7680, 8124, 8305, 8305, 8319, 8319, 8336, 8348, 8450, 8450, 8455, 8455, 8458, 8467, 8469, 8469, 8473, 8477, 8484, 8484, 8486, 8486, 8488, 8488, 8490, 8493, 8495, 8505, 11264, 11492, 12353, 12438, 12449, 12538, 12549, 12591, 12593, 12686, 13312, 19903, 19968, 40959, 44032, 55203, 63744, 64255, 65313, 65338, 65345, 65370, 65382, 65500, 131072, 173791];
const __RX_NUMBER = [48, 57, 178, 179, 185, 185, 188, 190, 1632, 1641, 1776, 1785, 2406, 2415, 8304, 8304, 8308, 8313, 8320, 8329, 8528, 8584, 9312, 9371, 65296, 65305];
const __RX_DIGIT10 = [48, 57, 1632, 1641, 1776, 1785, 2406, 2415, 65296, 65305];
const __RX_PUNCT = [33, 35, 37, 42, 44, 47, 58, 59, 63, 64, 91, 93, 95, 95, 123, 123, 125, 125, 161, 161, 167, 167, 171, 171, 182, 183, 187, 187, 191, 191, 8208, 8231, 8240, 8262, 12289, 12291, 12296, 12305];
const __RX_SYMBOL = [36, 36, 43, 43, 60, 62, 94, 94, 96, 96, 124, 124, 126, 126, 162, 166, 168, 169, 172, 172, 174, 177, 180, 180, 184, 184, 215, 215, 247, 247, 8352, 8399, 8448, 8527, 8592, 9215, 9472, 10239, 10496, 11263, 127744, 129791];
const __RX_MARK = [768, 879, 1155, 1161, 1425, 1469, 1611, 1631, 2305, 2307, 3633, 3633, 3636, 3642, 8400, 8447, 65024, 65039, 65056, 65071];
const __RX_EMOJI = [169, 169, 174, 174, 8252, 8252, 8265, 8265, 8482, 8482, 8505, 8505, 8596, 8601, 8617, 8618, 8986, 8987, 9000, 9000, 9167, 9167, 9193, 9210, 9410, 9410, 9642, 9643, 9654, 9654, 9664, 9664, 9728, 10175, 10548, 10549, 11013, 11015, 11035, 11036, 11088, 11088, 11093, 11093, 126976, 127231, 127744, 128767, 128884, 129791];

function __rxInR(r, c) {
  for (let i = 0; i < r.length; i += 2) {
    if (c >= r[i] && c <= r[i + 1]) return true;
  }
  return false;
}

function __rxIsLT(c) {
  return c === 10 || c === 13 || c === 8232 || c === 8233;
}

function __rxIsWord(c) {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

function __rxDigitF(c) {
  return c >= 48 && c <= 57;
}

function __rxWordF(c) {
  return __rxIsWord(c);
}

function __rxSpaceF(c) {
  return __rxInR(__RX_SPACE, c);
}

// maiuscula / minuscula (ASCII, Latin-1, Latin Extended-A, grego e cirilico)
function __rxUp(c) {
  if (c < 128) return c >= 97 && c <= 122 ? c - 32 : c;
  if (c >= 224 && c <= 254) return c === 247 ? c : c - 32;
  if (c === 255) return 376;
  if (c === 181) return 924;
  if (c >= 256 && c <= 311) return c === 304 || c === 305 ? c : ((c & 1) === 1 ? c - 1 : c);
  if (c >= 313 && c <= 328) return (c & 1) === 0 ? c - 1 : c;
  if (c >= 330 && c <= 375) return (c & 1) === 1 ? c - 1 : c;
  if (c >= 377 && c <= 382) return (c & 1) === 0 ? c - 1 : c;
  if (c === 962) return 931;
  if (c >= 945 && c <= 969) return c - 32;
  if (c >= 1072 && c <= 1103) return c - 32;
  if (c >= 1104 && c <= 1119) return c - 80;
  return c;
}

function __rxLow(c) {
  if (c < 128) return c >= 65 && c <= 90 ? c + 32 : c;
  if (c >= 192 && c <= 222) return c === 215 ? c : c + 32;
  if (c === 376) return 255;
  if (c >= 256 && c <= 311) return c === 304 || c === 305 ? c : ((c & 1) === 0 ? c + 1 : c);
  if (c >= 313 && c <= 328) return (c & 1) === 1 ? c + 1 : c;
  if (c >= 330 && c <= 375) return (c & 1) === 0 ? c + 1 : c;
  if (c >= 377 && c <= 382) return (c & 1) === 1 ? c + 1 : c;
  if (c >= 913 && c <= 937 && c !== 930) return c + 32;
  if (c >= 1040 && c <= 1071) return c + 32;
  if (c >= 1024 && c <= 1039) return c + 80;
  return c;
}

function __rxLetterF(c) {
  return __rxInR(__RX_LETTER, c);
}

function __rxScript(r) {
  return (c) => __rxInR(r, c);
}

// \p{Nome} / \p{Script=Nome}: devolve o teste (c) => bool, ou null
function __rxProp(name) {
  const eq = name.indexOf("=");
  if (eq >= 0) name = name.slice(eq + 1);
  if (name === "L" || name === "Letter" || name === "Alphabetic" || name === "Alpha") return __rxLetterF;
  if (name === "Lu" || name === "Uppercase_Letter" || name === "Uppercase") return (c) => __rxInR(__RX_LETTER, c) && __rxLow(c) !== c;
  if (name === "Ll" || name === "Lowercase_Letter" || name === "Lowercase") return (c) => __rxInR(__RX_LETTER, c) && (__rxUp(c) !== c || c === 223);
  if (name === "Lo" || name === "Other_Letter") return (c) => __rxInR(__RX_LETTER, c) && __rxLow(c) === c && __rxUp(c) === c && c > 255;
  if (name === "N" || name === "Number") return __rxScript(__RX_NUMBER);
  if (name === "Nd" || name === "Decimal_Number" || name === "digit") return __rxScript(__RX_DIGIT10);
  if (name === "P" || name === "Punctuation" || name === "punct") return __rxScript(__RX_PUNCT);
  if (name === "S" || name === "Symbol") return __rxScript(__RX_SYMBOL);
  if (name === "M" || name === "Mark" || name === "Mn") return __rxScript(__RX_MARK);
  if (name === "Z" || name === "Zs" || name === "Separator" || name === "Space_Separator" || name === "White_Space" || name === "space") return __rxSpaceF;
  if (name === "Emoji" || name === "Emoji_Presentation" || name === "Extended_Pictographic") return __rxScript(__RX_EMOJI);
  if (name === "Cc" || name === "Control") return __rxScript([0, 31, 127, 159]);
  if (name === "ASCII") return __rxScript([0, 127]);
  if (name === "Any") return __rxScript([0, 1114111]);
  if (name === "Hex_Digit" || name === "ASCII_Hex_Digit") return __rxScript([48, 57, 65, 70, 97, 102]);
  if (name === "Latin" || name === "Latn") return __rxScript([65, 90, 97, 122, 170, 170, 186, 186, 192, 214, 216, 246, 248, 696, 7424, 7551, 7680, 7935, 8305, 8305, 8319, 8319, 8336, 8348, 11360, 11391, 42786, 43007, 65313, 65338, 65345, 65370]);
  if (name === "Greek" || name === "Grek") return __rxScript([880, 883, 885, 887, 890, 893, 895, 895, 900, 900, 902, 902, 904, 1023, 7936, 8191]);
  if (name === "Cyrillic" || name === "Cyrl") return __rxScript([1024, 1327, 7296, 7311, 11744, 11775, 42560, 42655]);
  if (name === "Han" || name === "Hani") return __rxScript([11904, 12031, 12293, 12293, 12295, 12295, 12321, 12329, 12344, 12347, 13312, 19903, 19968, 40959, 63744, 64255, 131072, 205743]);
  if (name === "Hiragana" || name === "Hira") return __rxScript([12353, 12438, 12445, 12447]);
  if (name === "Katakana" || name === "Kana") return __rxScript([12449, 12538, 12541, 12543, 12784, 12799, 13008, 13054, 13056, 13143, 65382, 65391, 65393, 65437]);
  if (name === "Arabic" || name === "Arab") return __rxScript([1536, 1791, 1872, 1919, 2208, 2303, 64336, 65023, 65136, 65279]);
  if (name === "Hebrew" || name === "Hebr") return __rxScript([1424, 1535, 64285, 64335]);
  if (name === "Thai") return __rxScript([3585, 3675]);
  if (name === "Hangul" || name === "Hang") return __rxScript([4352, 4607, 12592, 12687, 44032, 55215]);
  return null;
}

function __rxHexV(c) {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

// quantidade de grupos de captura do padrao
function __rxCount(src) {
  let n = 0;
  let inC = false;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 92) {
      i++;
      continue;
    }
    if (inC) {
      if (c === 93) inC = false;
      continue;
    }
    if (c === 91) {
      inC = true;
      continue;
    }
    if (c === 40) {
      if (src.charCodeAt(i + 1) !== 63) n++;
      else if (src.charCodeAt(i + 2) === 60 && src.charCodeAt(i + 3) !== 61 && src.charCodeAt(i + 3) !== 33) n++;
    }
  }
  return n;
}

// ---------- RegExp: parser do padrao
class __RxP {
  constructor(src, flags, total) {
    this.s = src;
    this.flags = flags;
    this.u = flags.indexOf("u") >= 0 || flags.indexOf("v") >= 0;
    this.i = 0;
    this.n = 0;
    this.total = total;
    this.names = [];
    this.named = src.indexOf("(?<") >= 0;
  }
  fail(msg) {
    throw new SyntaxError("Invalid regular expression: /" + this.s + "/" + this.flags + ": " + msg);
  }
  at(j) {
    return j < this.s.length ? this.s.charCodeAt(j) : -1;
  }
  disj() {
    const alts = [this.alt()];
    while (this.at(this.i) === 124) {
      this.i++;
      alts.push(this.alt());
    }
    if (alts.length === 1) return alts[0];
    return { t: "alt", alts: alts };
  }
  alt() {
    const items = [];
    while (this.i < this.s.length) {
      const c = this.s.charCodeAt(this.i);
      if (c === 124 || c === 41) break;
      items.push(this.term());
    }
    return { t: "seq", items: items };
  }
  // proximo caractere do padrao (ponto de codigo com a flag u)
  cp() {
    const c = this.s.charCodeAt(this.i);
    this.i++;
    if (this.u && c >= 55296 && c <= 56319) {
      const d = this.at(this.i);
      if (d >= 56320 && d <= 57343) {
        this.i++;
        return (c - 55296) * 1024 + (d - 56320) + 65536;
      }
    }
    return c;
  }
  // {n}, {n,}, {n,m}, *, +, ?: devolve [min, max] (max -1 = infinito) ou null
  quant() {
    const c = this.at(this.i);
    if (c === 42) {
      this.i++;
      return [0, -1];
    }
    if (c === 43) {
      this.i++;
      return [1, -1];
    }
    if (c === 63) {
      this.i++;
      return [0, 1];
    }
    if (c !== 123) return null;
    let j = this.i + 1;
    let a = 0;
    let digits = 0;
    while (this.at(j) >= 48 && this.at(j) <= 57) {
      a = a * 10 + (this.at(j) - 48);
      j++;
      digits++;
    }
    if (digits === 0) return null;
    let b = a;
    if (this.at(j) === 44) {
      j++;
      if (this.at(j) === 125) {
        b = -1;
      } else {
        b = 0;
        let dg = 0;
        while (this.at(j) >= 48 && this.at(j) <= 57) {
          b = b * 10 + (this.at(j) - 48);
          j++;
          dg++;
        }
        if (dg === 0) return null;
      }
    }
    if (this.at(j) !== 125) return null;
    if (b >= 0 && b < a) this.fail("numbers out of order in {} quantifier");
    this.i = j + 1;
    return [a, b];
  }
  term() {
    const c = this.s.charCodeAt(this.i);
    const lo = this.n;
    let atom;
    if (c === 94) {
      this.i++;
      return { t: "bol" };
    }
    if (c === 36) {
      this.i++;
      return { t: "eol" };
    }
    if (c === 40) {
      atom = this.group();
    } else if (c === 46) {
      this.i++;
      atom = { t: "any" };
    } else if (c === 91) {
      this.i++;
      atom = this.cls();
    } else if (c === 92) {
      atom = this.atomEsc();
      if (atom.t === "wordb") return atom;
    } else if (c === 42 || c === 43 || c === 63) {
      this.fail("Nothing to repeat");
    } else if (c === 123) {
      const save = this.i;
      if (this.quant() !== null) this.fail("Nothing to repeat");
      this.i = save;
      if (this.u) this.fail("Incomplete quantifier");
      this.i++;
      atom = { t: "c", c: 123 };
    } else if ((c === 125 || c === 93) && this.u) {
      this.fail("Lone quantifier brackets");
    } else {
      atom = { t: "c", c: this.cp() };
    }
    const q = this.quant();
    if (q === null) return atom;
    let greedy = true;
    if (this.at(this.i) === 63) {
      this.i++;
      greedy = false;
    }
    return { t: "rep", node: atom, min: q[0], max: q[1], greedy: greedy, lo: lo + 1, hi: this.n };
  }
  group() {
    const s = this.s;
    this.i++;
    let node;
    if (this.at(this.i) === 63) {
      const k = this.at(this.i + 1);
      if (k === 58) {
        this.i += 2;
        node = this.disj();
      } else if (k === 61 || k === 33) {
        this.i += 2;
        node = { t: "look", behind: false, neg: k === 33, node: this.disj() };
      } else if (k === 60) {
        const k2 = this.at(this.i + 2);
        if (k2 === 61 || k2 === 33) {
          this.i += 3;
          node = { t: "look", behind: true, neg: k2 === 33, node: this.disj() };
        } else {
          const e = s.indexOf(">", this.i + 2);
          if (e < 0) this.fail("Invalid capture group name");
          const name = s.slice(this.i + 2, e);
          if (name === "") this.fail("Invalid capture group name");
          this.i = e + 1;
          this.n++;
          const idx = this.n;
          this.names.push([name, idx]);
          node = { t: "group", idx: idx, node: this.disj() };
        }
      } else {
        this.fail("Invalid group");
      }
    } else {
      this.n++;
      const idx = this.n;
      node = { t: "group", idx: idx, node: this.disj() };
    }
    if (this.at(this.i) !== 41) this.fail("Unterminated group");
    this.i++;
    return node;
  }
  hex(n) {
    let v = 0;
    for (let k = 0; k < n; k++) {
      const d = this.at(this.i + k) < 0 ? -1 : __rxHexV(this.at(this.i + k));
      if (d < 0) return -1;
      v = v * 16 + d;
    }
    this.i += n;
    return v;
  }
  // depois da barra invertida fora de classe
  atomEsc() {
    const s = this.s;
    this.i++;
    if (this.i >= s.length) this.fail("\\ at end of pattern");
    const c = s.charCodeAt(this.i);
    if (c === 98) {
      this.i++;
      return { t: "wordb", neg: false };
    }
    if (c === 66) {
      this.i++;
      return { t: "wordb", neg: true };
    }
    if (c >= 49 && c <= 57) {
      let j = this.i;
      let v = 0;
      while (this.at(j) >= 48 && this.at(j) <= 57) {
        v = v * 10 + (this.at(j) - 48);
        j++;
      }
      if (v <= this.total) {
        this.i = j;
        return { t: "backref", idx: v };
      }
    }
    if (c === 107 && (this.named || this.u)) {
      if (this.at(this.i + 1) !== 60) this.fail("Invalid named reference");
      const e = s.indexOf(">", this.i + 2);
      if (e < 0) this.fail("Invalid named reference");
      const name = s.slice(this.i + 2, e);
      this.i = e + 1;
      return { t: "nref", name: name };
    }
    const r = this.esc();
    if (typeof r === "number") return { t: "c", c: r };
    return { t: "set", neg: false, ranges: [], subs: [r] };
  }
  // escape depois da barra (this.i no caractere seguinte): devolve um codigo ou { neg, f } (classe \d, \w, \p...)
  esc() {
    const s = this.s;
    const c = s.charCodeAt(this.i);
    this.i++;
    if (c === 100) return { neg: false, f: __rxDigitF };
    if (c === 68) return { neg: true, f: __rxDigitF };
    if (c === 119) return { neg: false, f: __rxWordF };
    if (c === 87) return { neg: true, f: __rxWordF };
    if (c === 115) return { neg: false, f: __rxSpaceF };
    if (c === 83) return { neg: true, f: __rxSpaceF };
    if (c === 110) return 10;
    if (c === 116) return 9;
    if (c === 114) return 13;
    if (c === 102) return 12;
    if (c === 118) return 11;
    if (c === 48) return 0;
    if (c === 98) return 8;
    if (c === 99) {
      const l = this.at(this.i);
      if ((l >= 65 && l <= 90) || (l >= 97 && l <= 122)) {
        this.i++;
        return l % 32;
      }
      this.i--;
      return 92;
    }
    if (c === 120) {
      const h = this.hex(2);
      return h >= 0 ? h : 120;
    }
    if (c === 117) {
      if (this.u && this.at(this.i) === 123) {
        const e = s.indexOf("}", this.i);
        if (e > 0) {
          let v = 0;
          let ok = true;
          for (let k = this.i + 1; k < e; k++) {
            const d = __rxHexV(s.charCodeAt(k));
            if (d < 0) ok = false;
            v = v * 16 + d;
          }
          if (ok && e > this.i + 1 && v <= 1114111) {
            this.i = e + 1;
            return v;
          }
        }
        this.fail("Invalid Unicode escape");
      }
      const h = this.hex(4);
      if (h < 0) return 117;
      if (this.u && h >= 55296 && h <= 56319 && this.at(this.i) === 92 && this.at(this.i + 1) === 117) {
        const save = this.i;
        this.i += 2;
        const l = this.hex(4);
        if (l >= 56320 && l <= 57343) return (h - 55296) * 1024 + (l - 56320) + 65536;
        this.i = save;
      }
      return h;
    }
    if ((c === 112 || c === 80) && this.u) {
      if (this.at(this.i) !== 123) this.fail("Invalid property name");
      const e = s.indexOf("}", this.i);
      if (e < 0) this.fail("Invalid property name");
      const f = __rxProp(s.slice(this.i + 1, e));
      if (f === null) this.fail("Invalid property name");
      this.i = e + 1;
      return { neg: c === 80, f: f };
    }
    if (this.u && c >= 55296 && c <= 56319) {
      const d = this.at(this.i);
      if (d >= 56320 && d <= 57343) {
        this.i++;
        return (c - 55296) * 1024 + (d - 56320) + 65536;
      }
    }
    return c;
  }
  classAtom() {
    if (this.at(this.i) === 92) {
      this.i++;
      if (this.i >= this.s.length) this.fail("\\ at end of pattern");
      return this.esc();
    }
    return this.cp();
  }
  cls() {
    let neg = false;
    if (this.at(this.i) === 94) {
      this.i++;
      neg = true;
    }
    const ranges = [];
    const subs = [];
    while (this.i < this.s.length && this.s.charCodeAt(this.i) !== 93) {
      const a = this.classAtom();
      if (typeof a !== "number") {
        subs.push(a);
        continue;
      }
      if (this.at(this.i) === 45 && this.at(this.i + 1) !== 93 && this.i + 1 < this.s.length) {
        this.i++;
        const b = this.classAtom();
        if (typeof b !== "number") {
          ranges.push(a, a, 45, 45);
          subs.push(b);
          continue;
        }
        if (b < a) this.fail("Range out of order in character class");
        ranges.push(a, b);
      } else {
        ranges.push(a, a);
      }
    }
    if (this.i >= this.s.length) this.fail("Unterminated character class");
    this.i++;
    return { t: "set", neg: neg, ranges: ranges, subs: subs };
  }
}

// ---------- RegExp: da arvore para closures
function __rxSetHit(n, x) {
  const r = n.ranges;
  for (let i = 0; i < r.length; i += 2) {
    if (x >= r[i] && x <= r[i + 1]) return true;
  }
  const sb = n.subs;
  for (let i = 0; i < sb.length; i++) {
    const sub = sb[i];
    if (sub.f(x) !== sub.neg) return true;
  }
  return false;
}

// teste de um caractere (para nos de um caractere so), ou null
function __rxPred(n, cx) {
  const t = n.t;
  if (t === "c") {
    const cc = n.c;
    if (cx.ic) {
      const uc = __rxUp(cc);
      return (x) => x === cc || __rxUp(x) === uc;
    }
    return (x) => x === cc;
  }
  if (t === "any") {
    if (cx.da) return (x) => true;
    return (x) => !__rxIsLT(x);
  }
  if (t === "set") {
    const neg = n.neg;
    if (cx.ic) return (x) => (__rxSetHit(n, x) || __rxSetHit(n, __rxUp(x)) || __rxSetHit(n, __rxLow(x))) !== neg;
    return (x) => __rxSetHit(n, x) !== neg;
  }
  if (t === "seq" && n.items.length === 1) return __rxPred(n.items[0], cx);
  if (t === "alt") {
    // (?:a|b|[c-d]) e um conjunto: vira um teste so (sem recursao ao repetir)
    const ps = [];
    for (let q = 0; q < n.alts.length; q++) {
      const p = __rxPred(n.alts[q], cx);
      if (p === null) return null;
      ps.push(p);
    }
    return (x) => {
      for (let q = 0; q < ps.length; q++) {
        if (ps[q](x)) return true;
      }
      return false;
    };
  }
  return null;
}

function __rxSeq2(a, b) {
  return (i, k) => a(i, (j) => b(j, k));
}

function __rxComp(n, cx) {
  const t = n.t;
  const st = cx.st;
  const caps = st.caps;
  const pr = __rxPred(n, cx);
  if (pr !== null) {
    if (cx.u) {
      return (i, k) => {
        if (i >= st.len) return false;
        let c = st.s.charCodeAt(i);
        let w = 1;
        if (c >= 55296 && c <= 56319 && i + 1 < st.len) {
          const d = st.s.charCodeAt(i + 1);
          if (d >= 56320 && d <= 57343) {
            c = (c - 55296) * 1024 + (d - 56320) + 65536;
            w = 2;
          }
        }
        return pr(c) ? k(i + w) : false;
      };
    }
    return (i, k) => (i < st.len && pr(st.s.charCodeAt(i)) ? k(i + 1) : false);
  }
  if (t === "seq") {
    const ms = [];
    for (let q = 0; q < n.items.length; q++) ms.push(__rxComp(n.items[q], cx));
    if (ms.length === 0) return (i, k) => k(i);
    let r = ms[ms.length - 1];
    for (let q = ms.length - 2; q >= 0; q--) r = __rxSeq2(ms[q], r);
    return r;
  }
  if (t === "alt") {
    const ms = [];
    for (let q = 0; q < n.alts.length; q++) ms.push(__rxComp(n.alts[q], cx));
    return (i, k) => {
      for (let q = 0; q < ms.length; q++) {
        if (ms[q](i, k)) return true;
      }
      return false;
    };
  }
  if (t === "group") {
    const m = __rxComp(n.node, cx);
    const a = n.idx * 2;
    const b = a + 1;
    return (i, k) =>
      m(i, (j) => {
        const oa = caps[a];
        const ob = caps[b];
        caps[a] = i;
        caps[b] = j;
        if (k(j)) return true;
        caps[a] = oa;
        caps[b] = ob;
        return false;
      });
  }
  if (t === "bol") {
    const ml = cx.ml;
    return (i, k) => (i === 0 || (ml && __rxIsLT(st.s.charCodeAt(i - 1))) ? k(i) : false);
  }
  if (t === "eol") {
    const ml = cx.ml;
    return (i, k) => (i === st.len || (ml && __rxIsLT(st.s.charCodeAt(i))) ? k(i) : false);
  }
  if (t === "wordb") {
    const neg = n.neg;
    return (i, k) => {
      const a = i > 0 && __rxIsWord(st.s.charCodeAt(i - 1));
      const b = i < st.len && __rxIsWord(st.s.charCodeAt(i));
      return (a !== b) !== neg ? k(i) : false;
    };
  }
  if (t === "backref" || t === "nref") {
    let idx = n.idx;
    if (t === "nref") {
      idx = -1;
      for (let q = 0; q < cx.names.length; q++) {
        if (cx.names[q][0] === n.name) idx = cx.names[q][1];
      }
      if (idx < 0) throw new SyntaxError("Invalid regular expression: Invalid named capture referenced");
    }
    const a = idx * 2;
    const ic = cx.ic;
    return (i, k) => {
      const s0 = caps[a];
      const e0 = caps[a + 1];
      if (s0 < 0 || e0 < 0) return k(i);
      const len = e0 - s0;
      if (i + len > st.len) return false;
      for (let q = 0; q < len; q++) {
        const x = st.s.charCodeAt(s0 + q);
        const y = st.s.charCodeAt(i + q);
        if (x !== y && !(ic && __rxUp(x) === __rxUp(y))) return false;
      }
      return k(i + len);
    };
  }
  if (t === "look") {
    const m = __rxComp(n.node, cx);
    const neg = n.neg;
    const behind = n.behind;
    return (i, k) => {
      const sv = caps.slice();
      let found = false;
      if (behind) {
        for (let p = i; p >= 0 && !found; p--) {
          if (m(p, (j) => j === i)) found = true;
        }
      } else {
        found = m(i, (j) => true);
      }
      if (found && !neg) {
        if (k(i)) return true;
      } else if (!found && neg) {
        if (k(i)) return true;
      }
      for (let q = 0; q < caps.length; q++) caps[q] = sv[q];
      return false;
    };
  }
  if (t === "rep") {
    const min = n.min;
    const max = n.max;
    const greedy = n.greedy;
    const ip = __rxPred(n.node, cx);
    if (ip !== null && !cx.u) {
      // um caractere repetido: laco simples, sem recursao
      if (greedy) {
        return (i, k) => {
          let j = i;
          let c = 0;
          while ((max < 0 || c < max) && j < st.len && ip(st.s.charCodeAt(j))) {
            j++;
            c++;
          }
          if (c < min) return false;
          for (;;) {
            if (k(j)) return true;
            if (c <= min) return false;
            j--;
            c--;
          }
        };
      }
      return (i, k) => {
        let j = i;
        let c = 0;
        while (c < min) {
          if (j < st.len && ip(st.s.charCodeAt(j))) {
            j++;
            c++;
          } else {
            return false;
          }
        }
        for (;;) {
          if (k(j)) return true;
          if (max >= 0 && c >= max) return false;
          if (j < st.len && ip(st.s.charCodeAt(j))) {
            j++;
            c++;
          } else {
            return false;
          }
        }
      };
    }
    const m = __rxComp(n.node, cx);
    const lo = n.lo;
    const hi = n.hi;
    const hasCaps = hi >= lo;
    return (i, k) => {
      let go = null;
      let more = null;
      go = (i2, c) => {
        if (max >= 0 && c >= max) return k(i2);
        if (c < min) return more(i2, c);
        if (greedy) {
          if (more(i2, c)) return true;
          return k(i2);
        }
        if (k(i2)) return true;
        return more(i2, c);
      };
      more = (i2, c) => {
        let saved = null;
        if (hasCaps) {
          saved = [];
          for (let q = lo * 2; q < hi * 2 + 2; q++) {
            saved.push(caps[q]);
            caps[q] = -1;
          }
        }
        const r = m(i2, (j) => {
          if (j === i2 && c >= min) return false;
          return go(j, c + 1);
        });
        if (!r && saved !== null) {
          for (let q = 0; q < saved.length; q++) caps[lo * 2 + q] = saved[q];
        }
        return r;
      };
      return go(i, 0);
    };
  }
  throw new SyntaxError("Invalid regular expression: nó desconhecido");
}

// caracteres que toda correspondencia contem (para descartar rapido textos que nao os tem)
function __rxReq(n, out) {
  const t = n.t;
  if (t === "c") {
    if (n.c < 65536 && out.indexOf(n.c) < 0 && out.length < 4) out.push(n.c);
  } else if (t === "seq") {
    for (let q = 0; q < n.items.length; q++) __rxReq(n.items[q], out);
  } else if (t === "group") {
    __rxReq(n.node, out);
  } else if (t === "rep" && n.min >= 1) {
    __rxReq(n.node, out);
  }
}

function __rxCompile(src, flags) {
  const total = __rxCount(src);
  const p = new __RxP(src, flags, total);
  const root = p.disj();
  if (p.i < src.length) p.fail("Unmatched ')'");
  const st = { s: "", len: 0, end: 0, caps: [], fin: null };
  for (let q = 0; q < 2 * (p.n + 1); q++) st.caps.push(-1);
  const cx = {
    ic: flags.indexOf("i") >= 0,
    ml: flags.indexOf("m") >= 0,
    da: flags.indexOf("s") >= 0,
    u: p.u,
    st: st,
    names: p.names,
  };
  const prog = __rxComp(root, cx);
  st.fin = (j) => {
    st.end = j;
    return true;
  };
  let first = -1;
  if (!cx.ic) {
    if (root.t === "c") first = root.c;
    else if (root.t === "seq" && root.items.length > 0 && root.items[0].t === "c") first = root.items[0].c;
    if (first > 65535) first = -1;
  }
  const req = [];
  if (!cx.ic) __rxReq(root, req);
  const reqs = [];
  for (let q = 0; q < req.length; q++) reqs.push(String.fromCharCode(req[q]));
  return { prog: prog, st: st, ng: p.n, names: p.names, first: first, reqs: reqs };
}

// texto de "source": barras fora de classes escapadas, quebras de linha como \n
function __rxEscape(src) {
  if (src === "") return "(?:)";
  let out = "";
  let inC = false;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 92 && i + 1 < src.length) {
      out += src.charAt(i) + src.charAt(i + 1);
      i++;
    } else if (c === 10) {
      out += __RXBS + "n";
    } else if (c === 13) {
      out += __RXBS + "r";
    } else if (c === 91) {
      inC = true;
      out += "[";
    } else if (c === 93) {
      inC = false;
      out += "]";
    } else if (c === 47 && !inC) {
      out += __RXBS + "/";
    } else {
      out += src.charAt(i);
    }
  }
  return out;
}

// expande $1, $&, $<nome>... de uma string de substituicao
function __rxExpand(rs, s, caps, ng, names) {
  if (rs.indexOf("$") < 0) return rs;
  let out = "";
  for (let k = 0; k < rs.length; k++) {
    const c = rs.charCodeAt(k);
    if (c !== 36 || k + 1 >= rs.length) {
      out += rs.charAt(k);
      continue;
    }
    const n = rs.charCodeAt(k + 1);
    if (n === 36) {
      out += "$";
      k++;
    } else if (n === 38) {
      out += s.slice(caps[0], caps[1]);
      k++;
    } else if (n === 96) {
      out += s.slice(0, caps[0]);
      k++;
    } else if (n === 39) {
      out += s.slice(caps[1]);
      k++;
    } else if (n >= 48 && n <= 57) {
      let g = n - 48;
      let len = 1;
      if (k + 2 < rs.length) {
        const n2 = rs.charCodeAt(k + 2);
        if (n2 >= 48 && n2 <= 57) {
          const g2 = g * 10 + (n2 - 48);
          if (g2 >= 1 && g2 <= ng) {
            g = g2;
            len = 2;
          }
        }
      }
      if (g >= 1 && g <= ng) {
        const a = caps[2 * g];
        const b = caps[2 * g + 1];
        if (a >= 0 && b >= 0) out += s.slice(a, b);
        k += len;
      } else {
        out += "$";
      }
    } else if (n === 60 && names.length > 0) {
      const e = rs.indexOf(">", k + 2);
      if (e < 0) {
        out += "$";
      } else {
        const name = rs.slice(k + 2, e);
        for (let q = 0; q < names.length; q++) {
          if (names[q][0] === name) {
            const a = caps[2 * names[q][1]];
            const b = caps[2 * names[q][1] + 1];
            if (a >= 0 && b >= 0) out += s.slice(a, b);
          }
        }
        k = e;
      }
    } else {
      out += "$";
    }
  }
  return out;
}

class RegExp {
  #src;
  #prog;
  #st;
  #ng;
  #names;
  #first;
  #firstCh;
  #reqs;
  constructor(pattern, flags) {
    let src;
    if (pattern instanceof RegExp) {
      src = pattern.__raw();
      if (flags === undefined) flags = pattern.flags;
    } else {
      src = pattern === undefined ? "" : String(pattern);
    }
    flags = flags === undefined ? "" : String(flags);
    const order = "dgimsuvy";
    let f = "";
    for (let k = 0; k < flags.length; k++) {
      const ch = flags.charAt(k);
      if (order.indexOf(ch) < 0 || flags.indexOf(ch) !== k) {
        throw new SyntaxError("Invalid flags supplied to RegExp constructor '" + flags + "'");
      }
    }
    for (let k = 0; k < order.length; k++) {
      if (flags.indexOf(order.charAt(k)) >= 0) f += order.charAt(k);
    }
    const c = __rxCompile(src, f);
    this.#src = src;
    this.#prog = c.prog;
    this.#st = c.st;
    this.#ng = c.ng;
    this.#names = c.names;
    this.#first = c.first;
    this.#firstCh = c.first >= 0 ? String.fromCharCode(c.first) : "";
    this.#reqs = c.reqs;
    this.source = __rxEscape(src);
    this.flags = f;
    this.global = f.indexOf("g") >= 0;
    this.ignoreCase = f.indexOf("i") >= 0;
    this.multiline = f.indexOf("m") >= 0;
    this.dotAll = f.indexOf("s") >= 0;
    this.unicode = f.indexOf("u") >= 0;
    this.sticky = f.indexOf("y") >= 0;
    this.hasIndices = f.indexOf("d") >= 0;
    this.lastIndex = 0;
  }
  // proxima posicao depois de uma correspondencia vazia (com a flag u, pula o par substituto inteiro)
  __adv(s, i) {
    if (this.unicode && i + 1 < s.length) {
      const c = s.charCodeAt(i);
      const d = s.charCodeAt(i + 1);
      if (c >= 55296 && c <= 56319 && d >= 56320 && d <= 57343) return i + 2;
    }
    return i + 1;
  }
  __raw() {
    return this.#src;
  }
  __caps() {
    return this.#st.caps;
  }
  // procura a partir de "from"; os grupos ficam em __caps(). sticky: so tenta em "from"
  __find(s, from, sticky) {
    const st = this.#st;
    const prog = this.#prog;
    const caps = st.caps;
    const fin = st.fin;
    const first = this.#first;
    const firstCh = this.#firstCh;
    const uf = this.unicode;
    const n = caps.length;
    st.s = s;
    st.len = s.length;
    const reqs = this.#reqs;
    for (let q = 0; q < reqs.length; q++) {
      if (s.indexOf(reqs[q], from) < 0) return false;
    }
    for (let p = from; p <= s.length; p++) {
      if (first >= 0 && !sticky) {
        const q = s.indexOf(firstCh, p);
        if (q < 0) return false;
        p = q;
      }
      for (let q = 0; q < n; q++) caps[q] = -1;
      if (prog(p, fin)) {
        caps[0] = p;
        caps[1] = st.end;
        return true;
      }
      if (sticky) return false;
      if (uf && p + 1 < s.length) {
        const c = s.charCodeAt(p);
        const d = s.charCodeAt(p + 1);
        if (c >= 55296 && c <= 56319 && d >= 56320 && d <= 57343) p++;
      }
    }
    return false;
  }
  // monta o array do resultado (com index, input e groups) a partir dos grupos atuais
  __result(s) {
    const caps = this.#st.caps;
    const names = this.#names;
    const out = [];
    for (let g = 0; g <= this.#ng; g++) {
      const a = caps[2 * g];
      const b = caps[2 * g + 1];
      out.push(a < 0 || b < 0 ? undefined : s.slice(a, b));
    }
    out.index = caps[0];
    out.input = s;
    let groups = undefined;
    if (names.length > 0) {
      groups = {};
      groups["#np"] = true; // escondido: o console.log mostra "[Object: null prototype]", como o Node
      for (let q = 0; q < names.length; q++) groups[names[q][0]] = out[names[q][1]];
    }
    out.groups = groups;
    return out;
  }
  exec(str) {
    const s = String(str);
    const useLast = this.global || this.sticky;
    let from = 0;
    if (useLast) {
      from = Math.trunc(Number(this.lastIndex));
      if (!(from > 0)) from = 0;
      if (from > s.length) {
        this.lastIndex = 0;
        return null;
      }
    }
    if (!this.__find(s, from, this.sticky)) {
      if (useLast) this.lastIndex = 0;
      return null;
    }
    if (useLast) this.lastIndex = this.#st.caps[1];
    return this.__result(s);
  }
  test(str) {
    const s = String(str);
    const useLast = this.global || this.sticky;
    let from = 0;
    if (useLast) {
      from = Math.trunc(Number(this.lastIndex));
      if (!(from > 0)) from = 0;
      if (from > s.length) {
        this.lastIndex = 0;
        return false;
      }
    }
    if (!this.__find(s, from, this.sticky)) {
      if (useLast) this.lastIndex = 0;
      return false;
    }
    if (useLast) this.lastIndex = this.#st.caps[1];
    return true;
  }
  toString() {
    return "/" + this.source + "/" + this.flags;
  }
  __rxMatch(s) {
    if (!this.global) return this.exec(s);
    const out = [];
    const caps = this.#st.caps;
    let pos = 0;
    this.lastIndex = 0;
    while (pos <= s.length && this.__find(s, pos, this.sticky)) {
      out.push(s.slice(caps[0], caps[1]));
      pos = caps[1] === caps[0] ? this.__adv(s, caps[1]) : caps[1];
    }
    return out.length === 0 ? null : out;
  }
  __rxMatchAll(s) {
    if (!this.global) throw new TypeError("String.prototype.matchAll called with a non-global RegExp argument");
    const out = [];
    const caps = this.#st.caps;
    let pos = Math.trunc(Number(this.lastIndex));
    if (!(pos > 0)) pos = 0;
    while (pos <= s.length && this.__find(s, pos, this.sticky)) {
      out.push(this.__result(s));
      pos = caps[1] === caps[0] ? this.__adv(s, caps[1]) : caps[1];
    }
    return out;
  }
  __rxSearch(s) {
    return this.__find(s, 0, false) ? this.#st.caps[0] : -1;
  }
  __rxReplace(s, rep, isAll) {
    if (isAll && !this.global) throw new TypeError("String.prototype.replaceAll called with a non-global RegExp argument");
    const fn = typeof rep === "function";
    const rs = fn ? "" : String(rep);
    const caps = this.#st.caps;
    const ng = this.#ng;
    const names = this.#names;
    let out = "";
    let last = 0;
    let pos = 0;
    if (this.global) this.lastIndex = 0;
    else if (this.sticky) pos = Math.trunc(Number(this.lastIndex)) || 0;
    while (pos <= s.length && this.__find(s, pos, this.sticky)) {
      const ms = caps[0];
      const me = caps[1];
      let r;
      if (fn) {
        const args = [s.slice(ms, me)];
        for (let g = 1; g <= ng; g++) {
          const a = caps[2 * g];
          const b = caps[2 * g + 1];
          args.push(a < 0 || b < 0 ? undefined : s.slice(a, b));
        }
        args.push(ms);
        args.push(s);
        if (names.length > 0) {
          const groups = {};
          for (let q = 0; q < names.length; q++) groups[names[q][0]] = args[names[q][1]];
          args.push(groups);
        }
        r = String(rep(...args));
      } else {
        r = __rxExpand(rs, s, caps, ng, names);
      }
      out += s.slice(last, ms) + r;
      last = me;
      if (!this.global) break;
      pos = me === ms ? this.__adv(s, me) : me;
    }
    return out + s.slice(last);
  }
  __rxSplit(s, limit) {
    const out = [];
    const lim = limit === undefined ? 4294967295 : limit;
    if (lim === 0) return out;
    const caps = this.#st.caps;
    const ng = this.#ng;
    if (s.length === 0) {
      if (this.__find(s, 0, true)) return out;
      out.push(s);
      return out;
    }
    let p = 0;
    let q = 0;
    while (q < s.length) {
      if (!this.__find(s, q, false)) break;
      const ms = caps[0];
      const me = caps[1];
      if (ms >= s.length) break;
      if (me === p) {
        q = this.__adv(s, ms);
        continue;
      }
      out.push(s.slice(p, ms));
      if (out.length >= lim) return out;
      for (let g = 1; g <= ng; g++) {
        const a = caps[2 * g];
        const b = caps[2 * g + 1];
        out.push(a < 0 || b < 0 ? undefined : s.slice(a, b));
        if (out.length >= lim) return out;
      }
      p = me;
      q = p;
    }
    out.push(s.slice(p));
    return out;
  }
}

function __rxins(re) {
  return re.toString();
}
__regins(__rxins, 2);

function __rxToRe(re) {
  if (re instanceof RegExp) return re;
  return new RegExp(re === undefined ? "" : String(re));
}

__mproto.match = function (re) {
  return __rxToRe(re).__rxMatch(String(this));
};
__mproto.matchAll = function (re) {
  return (re instanceof RegExp ? re : new RegExp(re === undefined ? "" : String(re), "g")).__rxMatchAll(String(this));
};
__mproto.search = function (re) {
  return __rxToRe(re).__rxSearch(String(this));
};
`;
