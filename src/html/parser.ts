export interface ElementNode {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: ElementNode | null;
}

export interface TextNode {
  type: "text";
  text: string;
  parent: ElementNode | null;
}

export type HtmlNode = ElementNode | TextNode;

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);

/** Conteúdo cru: não é interpretado como HTML até a tag de fechamento. */
const RAW_TEXT_TAGS = new Set(["script", "style", "title", "textarea"]);

/** Abrir uma destas fecha um <p> aberto. */
const CLOSES_P = new Set([
  "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "section", "article", "header",
  "footer", "nav", "main", "aside", "form", "blockquote", "hr", "table",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", hellip: "…",
  mdash: "—", ndash: "–", bull: "•", laquo: "«", raquo: "»", euro: "€", times: "×", middot: "·",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m;
  });
}

/** Faz o parse de HTML tolerante a erros e devolve um nó raiz `#document`. */
export function parseHtml(source: string): ElementNode {
  const root: ElementNode = { type: "element", tag: "#document", attrs: {}, children: [], parent: null };
  const stack: ElementNode[] = [root];
  const top = () => stack[stack.length - 1]!;
  let i = 0;

  const addText = (text: string) => {
    if (text === "") return;
    const parent = top();
    const last = parent.children[parent.children.length - 1];
    if (last && last.type === "text") last.text += text;
    else parent.children.push({ type: "text", text, parent });
  };

  while (i < source.length) {
    if (source[i] !== "<") {
      const end = source.indexOf("<", i);
      const stop = end === -1 ? source.length : end;
      addText(decodeEntities(source.slice(i, stop)));
      i = stop;
      continue;
    }

    if (source.startsWith("<!--", i)) {
      const end = source.indexOf("-->", i + 4);
      i = end === -1 ? source.length : end + 3;
      continue;
    }
    if (source[i + 1] === "!" || source[i + 1] === "?") {
      const end = source.indexOf(">", i);
      i = end === -1 ? source.length : end + 1;
      continue;
    }

    // tag de fechamento
    if (source[i + 1] === "/") {
      const m = /^<\/([A-Za-z][A-Za-z0-9-]*)\s*>/.exec(source.slice(i, i + 80));
      if (!m) {
        addText("<");
        i++;
        continue;
      }
      const tag = m[1]!.toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]!.tag === tag) {
          stack.length = k;
          break;
        }
      }
      i += m[0].length;
      continue;
    }

    // tag de abertura
    const open = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(source.slice(i, i + 80));
    if (!open) {
      addText("<");
      i++;
      continue;
    }
    const tag = open[1]!.toLowerCase();
    i += open[0].length;

    const attrs: Record<string, string> = {};
    let selfClosing = false;
    for (;;) {
      while (i < source.length && /\s/.test(source[i]!)) i++;
      if (i >= source.length) break;
      if (source[i] === ">") {
        i++;
        break;
      }
      if (source[i] === "/" && source[i + 1] === ">") {
        selfClosing = true;
        i += 2;
        break;
      }
      if (source[i] === "/") {
        i++;
        continue;
      }
      const nameMatch = /^[^\s=>/]+/.exec(source.slice(i));
      if (!nameMatch) {
        i++;
        continue;
      }
      const name = nameMatch[0].toLowerCase();
      i += nameMatch[0].length;
      while (i < source.length && /\s/.test(source[i]!)) i++;
      let value = "";
      if (source[i] === "=") {
        i++;
        while (i < source.length && /\s/.test(source[i]!)) i++;
        const q = source[i];
        if (q === '"' || q === "'") {
          const end = source.indexOf(q, i + 1);
          const stop = end === -1 ? source.length : end;
          value = source.slice(i + 1, stop);
          i = end === -1 ? source.length : end + 1;
        } else {
          const m = /^[^\s>]+/.exec(source.slice(i));
          value = m ? m[0] : "";
          i += value.length;
        }
      }
      if (!(name in attrs)) attrs[name] = decodeEntities(value);
    }

    // fechamentos implícitos
    if (CLOSES_P.has(tag) && top().tag === "p") stack.pop();
    if (tag === "li" && top().tag === "li") stack.pop();

    const parent = top();
    const el: ElementNode = { type: "element", tag, attrs, children: [], parent };
    parent.children.push(el);

    if (VOID_TAGS.has(tag) || selfClosing) continue;

    if (RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, "i");
      const rest = source.slice(i);
      const m = closeRe.exec(rest);
      const raw = m ? rest.slice(0, m.index) : rest;
      if (raw) el.children.push({ type: "text", text: tag === "title" || tag === "textarea" ? decodeEntities(raw) : raw, parent: el });
      i += m ? m.index + m[0].length : rest.length;
      continue;
    }
    stack.push(el);
  }
  return root;
}

const HEAD_ONLY_TAGS = new Set(["head", "title", "meta", "link", "style", "base"]);

/** Garante que exista um <body> (como os navegadores fazem para fragmentos de HTML). */
export function ensureBody(doc: ElementNode): ElementNode {
  const existing = findFirst(doc, "body");
  if (existing) return existing;
  const container = findFirst(doc, "html") ?? doc;
  const body: ElementNode = { type: "element", tag: "body", attrs: {}, children: [], parent: container };
  const keep: HtmlNode[] = [];
  for (const child of container.children) {
    if (child.type === "element" && HEAD_ONLY_TAGS.has(child.tag)) keep.push(child);
    else {
      child.parent = body;
      body.children.push(child);
    }
  }
  container.children = [...keep, body];
  return body;
}

// ---------- utilidades de árvore ----------
export function walk(node: ElementNode, visit: (el: ElementNode) => void): void {
  visit(node);
  for (const c of node.children) if (c.type === "element") walk(c, visit);
}

export function findFirst(node: ElementNode, tag: string): ElementNode | null {
  let found: ElementNode | null = null;
  walk(node, (el) => {
    if (!found && el.tag === tag) found = el;
  });
  return found;
}

export function textContent(node: HtmlNode): string {
  if (node.type === "text") return node.text;
  return node.children.map(textContent).join("");
}
