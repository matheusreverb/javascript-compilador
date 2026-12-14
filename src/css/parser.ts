export interface Declaration {
  prop: string;
  value: string;
  important: boolean;
}

export interface CompoundSelector {
  tag?: string;
  id?: string;
  classes: string[];
}

export interface ComplexSelector {
  /** Da esquerda para a direita; `combinator` liga esta parte à anterior (' ' ou '>'). */
  parts: { compound: CompoundSelector; combinator: " " | ">" | null }[];
  specificity: number;
}

export interface Rule {
  selectors: ComplexSelector[];
  declarations: Declaration[];
  order: number;
}

export interface CssResult {
  rules: Rule[];
  warnings: string[];
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Divide por `sep` respeitando parênteses e aspas. */
function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of text) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "(") {
      depth++;
      cur += ch;
    } else if (ch === ")") {
      depth--;
      cur += ch;
    } else if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function parseDeclarations(block: string): Declaration[] {
  const out: Declaration[] = [];
  for (const raw of splitTopLevel(stripComments(block), ";")) {
    const idx = raw.indexOf(":");
    if (idx < 0) continue;
    const prop = raw.slice(0, idx).trim().toLowerCase();
    let value = raw.slice(idx + 1).trim();
    if (!prop || !value) continue;
    let important = false;
    const m = /\s*!\s*important\s*$/i.exec(value);
    if (m) {
      important = true;
      value = value.slice(0, m.index).trim();
    }
    out.push({ prop, value, important });
  }
  return out;
}

/** Retorna null (com aviso) para sintaxe de seletor ainda não suportada. */
export function parseSelector(text: string, warnings: string[]): ComplexSelector | null {
  const src = text.trim();
  if (!src) return null;
  if (/[:\[+~]/.test(src)) {
    warnings.push(`Seletor ignorado (pseudo-classe, atributo ou combinador não suportado): ${src}`);
    return null;
  }
  const tokens = src.replace(/\s*>\s*/g, " > ").split(/\s+/).filter(Boolean);
  const parts: ComplexSelector["parts"] = [];
  let pending: " " | ">" = " ";
  let first = true;
  let a = 0, b = 0, c = 0;
  for (const tok of tokens) {
    if (tok === ">") {
      pending = ">";
      continue;
    }
    const compound: CompoundSelector = { classes: [] };
    const re = /([#.]?)([A-Za-z_*][\w-]*|\*|-?[A-Za-z_][\w-]*)/y;
    let pos = 0;
    while (pos < tok.length) {
      re.lastIndex = pos;
      const m = re.exec(tok);
      if (!m) {
        warnings.push(`Seletor ignorado (sintaxe inválida): ${src}`);
        return null;
      }
      pos = re.lastIndex;
      const kind = m[1], name = m[2]!;
      if (kind === "#") {
        compound.id = name;
        a++;
      } else if (kind === ".") {
        compound.classes.push(name);
        b++;
      } else if (name !== "*") {
        compound.tag = name.toLowerCase();
        c++;
      }
    }
    parts.push({ compound, combinator: first ? null : pending });
    first = false;
    pending = " ";
  }
  if (parts.length === 0) return null;
  return { parts, specificity: a * 10000 + b * 100 + c };
}

/** Faz o parse de uma folha de estilo. `startOrder` mantém a ordem entre várias folhas. */
export function parseCss(source: string, startOrder = 0): CssResult {
  const css = stripComments(source);
  const rules: Rule[] = [];
  const warnings: string[] = [];
  let i = 0;
  let order = startOrder;

  const skipBlock = (from: number): number => {
    let depth = 0;
    for (let k = from; k < css.length; k++) {
      if (css[k] === "{") depth++;
      else if (css[k] === "}") {
        depth--;
        if (depth === 0) return k + 1;
      }
    }
    return css.length;
  };

  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i]!)) i++;
    if (i >= css.length) break;

    if (css[i] === "@") {
      const brace = css.indexOf("{", i);
      const semi = css.indexOf(";", i);
      const name = /^@[\w-]+/.exec(css.slice(i))?.[0] ?? "@";
      warnings.push(`Regra ${name} ignorada`);
      if (semi !== -1 && (brace === -1 || semi < brace)) i = semi + 1;
      else i = brace === -1 ? css.length : skipBlock(brace);
      continue;
    }

    const open = css.indexOf("{", i);
    if (open === -1) break;
    const close = css.indexOf("}", open);
    const selectorText = css.slice(i, open);
    const block = css.slice(open + 1, close === -1 ? css.length : close);
    i = close === -1 ? css.length : close + 1;

    const selectors = selectorText
      .split(",")
      .map((s) => parseSelector(s, warnings))
      .filter((s): s is ComplexSelector => s !== null);
    if (selectors.length === 0) continue;
    rules.push({ selectors, declarations: parseDeclarations(block), order: order++ });
  }
  return { rules, warnings };
}
