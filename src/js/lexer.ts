export type TokenType = "num" | "str" | "template" | "regex" | "ident" | "keyword" | "punct" | "eof";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  col: number;
  /** Para `type === "template"`: textos fixos e fontes das expressões `${...}`. */
  template?: { quasis: string[]; exprs: string[] };
  /** Para `type === "regex"`: as flags (g, i, m...); `value` e o corpo do padrao. */
  flags?: string;
  /** Para `)`: fecha o parentese de um if/for/while (depois dele uma barra comeca uma regex). */
  cond?: boolean;
}

export class SyntaxError_ extends Error {
  constructor(message: string, public line: number, public col: number) {
    super(`${message} (${line}:${col})`);
    this.name = "SyntaxError";
  }
}

const KEYWORDS = new Set([
  "var", "let", "const", "function", "return", "if", "else", "while", "for",
  "break", "continue", "true", "false", "null", "undefined", "new", "typeof", "class", "try", "catch", "finally", "throw",
]);

// Ordenados do maior para o menor para casar o operador mais longo primeiro.
const PUNCTUATORS = [
  ">>>=", "===", "!==", "**=", "...", ">>>", "<<=", ">>=",
  "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "=>", "**",
  "<<", ">>", "&=", "|=", "^=",
  "+", "-", "*", "/", "%", "=", "<", ">", "!", "(", ")", "{", "}", "[", "]", ",", ";", ".", ":", "?",
  "&", "|", "^", "~",
];

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0", b: "\b", f: "\f", v: "\v" };

/**
 * Lê um template literal a partir do índice logo após a crase de abertura.
 * Devolve os textos fixos, as fontes das expressões e o índice logo após a crase de fechamento.
 */
function scanTemplate(src: string, start: number, line: number, col: number): { quasis: string[]; exprs: string[]; end: number } {
  const quasis: string[] = [];
  const exprs: string[] = [];
  let cur = "";
  let i = start;
  for (;;) {
    if (i >= src.length) throw new SyntaxError_("Template literal não terminado", line, col);
    const c = src[i]!;
    if (c === "`") {
      quasis.push(cur);
      return { quasis, exprs, end: i + 1 };
    }
    if (c === "\\") {
      const r = readEscape(src, i + 1);
      cur += r.text;
      i += 1 + r.len;
      continue;
    }
    if (c === "$" && src[i + 1] === "{") {
      quasis.push(cur);
      cur = "";
      i += 2;
      const exprStart = i;
      let depth = 1;
      while (i < src.length && depth > 0) {
        const d = src[i]!;
        if (d === "{") depth++;
        else if (d === "}") depth--;
        else if (d === '"' || d === "'") {
          const q = d;
          i++;
          while (i < src.length && src[i] !== q) i += src[i] === "\\" ? 2 : 1;
        } else if (d === "`") {
          i = scanTemplate(src, i + 1, line, col).end - 1;
        }
        i++;
      }
      if (depth !== 0) throw new SyntaxError_("Expressão ${...} não terminada", line, col);
      exprs.push(src.slice(exprStart, i - 1));
      continue;
    }
    cur += c;
    i++;
  }
}

/** depois de que token uma barra comeca uma regex (e nao uma divisao)? */
function regexAllowed(prev: Token | undefined): boolean {
  if (!prev) return true;
  if (prev.type === "num" || prev.type === "str" || prev.type === "template" || prev.type === "regex" || prev.type === "ident") return false;
  if (prev.type === "keyword") return !["true", "false", "null", "undefined"].includes(prev.value);
  if (prev.value === ")") return prev.cond === true;
  return !(prev.value === "]" || prev.value === "}" || prev.value === "++" || prev.value === "--");
}

const isDigit = (c: string) => c >= "0" && c <= "9";
const isIdentStart = (c: string) => /[A-Za-z_$]/.test(c);
const isIdentPart = (c: string) => /[A-Za-z0-9_$]/.test(c);

/** escape depois da barra invertida (src[i] e o caractere logo apos a barra): \xHH, \uHHHH, \u{H...}, continuacao de linha */
function readEscape(src: string, i: number): { text: string; len: number } {
  const e = src[i] ?? "";
  const hex = (from: number, n: number): number | null => {
    const h = src.slice(from, from + n);
    return h.length === n && /^[0-9a-fA-F]+$/.test(h) ? parseInt(h, 16) : null;
  };
  if (e === "x") {
    const v = hex(i + 1, 2);
    if (v !== null) return { text: String.fromCharCode(v), len: 3 };
  } else if (e === "u") {
    if (src[i + 1] === "{") {
      const end = src.indexOf("}", i + 2);
      const h = end > 0 ? src.slice(i + 2, end) : "";
      if (/^[0-9a-fA-F]+$/.test(h) && parseInt(h, 16) <= 0x10ffff) return { text: String.fromCodePoint(parseInt(h, 16)), len: end - i + 1 };
    } else {
      const v = hex(i + 1, 4);
      if (v !== null) return { text: String.fromCharCode(v), len: 5 };
    }
  } else if (e === "\n") {
    return { text: "", len: 1 };
  } else if (e === "\r") {
    return { text: "", len: src[i + 1] === "\n" ? 2 : 1 };
  }
  return { text: ESCAPES[e] ?? e, len: 1 };
}

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const parens: boolean[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (src[i] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < src.length) {
    const c = src[i]!;

    if (/\s/.test(c)) {
      advance();
      continue;
    }

    // Comentários
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") advance();
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const startLine = line, startCol = col;
      advance(2);
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) advance();
      if (i >= src.length) throw new SyntaxError_("Comentário não terminado", startLine, startCol);
      advance(2);
      continue;
    }

    const startLine = line, startCol = col;

    if (isDigit(c) || (c === "." && isDigit(src[i + 1] ?? ""))) {
      let j = i;
      if (c === "0" && /[xX]/.test(src[i + 1] ?? "")) {
        j += 2;
        while (/[0-9a-fA-F]/.test(src[j] ?? "")) j++;
      } else {
        while (isDigit(src[j] ?? "")) j++;
        if (src[j] === "." ) {
          j++;
          while (isDigit(src[j] ?? "")) j++;
        }
        if (/[eE]/.test(src[j] ?? "")) {
          j++;
          if (/[+-]/.test(src[j] ?? "")) j++;
          while (isDigit(src[j] ?? "")) j++;
        }
      }
      tokens.push({ type: "num", value: src.slice(i, j), line: startLine, col: startCol });
      advance(j - i);
      continue;
    }

    if (c === '"' || c === "'") {
      const quote = c;
      advance();
      let value = "";
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\n") throw new SyntaxError_("String não terminada", startLine, startCol);
        if (src[i] === "\\") {
          advance();
          const r = readEscape(src, i);
          value += r.text;
          advance(r.len);
        } else {
          value += src[i];
          advance();
        }
      }
      if (i >= src.length) throw new SyntaxError_("String não terminada", startLine, startCol);
      advance(); // aspas de fechamento
      tokens.push({ type: "str", value, line: startLine, col: startCol });
      continue;
    }

    if (c === "`") {
      const t = scanTemplate(src, i + 1, startLine, startCol);
      tokens.push({ type: "template", value: "", line: startLine, col: startCol, template: { quasis: t.quasis, exprs: t.exprs } });
      advance(t.end - i);
      continue;
    }

    if (isIdentStart(c) || (c === "#" && isIdentStart(src[i + 1] ?? ""))) {
      // `#nome` (membro privado de classe) vira um identificador comum cujo nome comeca com "#"
      let j = i + (c === "#" ? 1 : 0);
      while (isIdentPart(src[j] ?? "")) j++;
      const word = src.slice(i, j);
      tokens.push({
        type: KEYWORDS.has(word) ? "keyword" : "ident",
        value: word,
        line: startLine,
        col: startCol,
      });
      advance(j - i);
      continue;
    }

    if (c === "/" && regexAllowed(tokens[tokens.length - 1])) {
      // literal de expressao regular: /corpo/flags (a barra dentro de [...] ou depois de \ nao fecha)
      let j = i + 1;
      let inClass = false;
      for (;;) {
        const d = src[j];
        if (d === undefined || d === "\n") throw new SyntaxError_("Expressão regular não terminada", startLine, startCol);
        if (d === "\\") j += 2;
        else if (inClass) {
          if (d === "]") inClass = false;
          j++;
        } else if (d === "[") {
          inClass = true;
          j++;
        } else if (d === "/") break;
        else j++;
      }
      const body = src.slice(i + 1, j);
      let k = j + 1;
      while (isIdentPart(src[k] ?? "")) k++;
      tokens.push({ type: "regex", value: body, flags: src.slice(j + 1, k), line: startLine, col: startCol });
      advance(k - i);
      continue;
    }

    const punct = PUNCTUATORS.find((p) => src.startsWith(p, i) && !(p === "?." && /[0-9]/.test(src[i + 2] ?? "")));
    if (punct) {
      const tok: Token = { type: "punct", value: punct, line: startLine, col: startCol };
      if (punct === "(") {
        const pv = tokens[tokens.length - 1];
        parens.push(pv !== undefined && pv.type === "keyword" && (pv.value === "if" || pv.value === "for" || pv.value === "while"));
      } else if (punct === ")") {
        tok.cond = parens.pop() === true;
      }
      tokens.push(tok);
      advance(punct.length);
      continue;
    }

    throw new SyntaxError_(`Caractere inesperado '${c}'`, line, col);
  }

  tokens.push({ type: "eof", value: "", line, col });
  return tokens;
}
