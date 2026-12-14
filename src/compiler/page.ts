import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseCss, type Rule } from "../css/parser";
import { computeStyles } from "../css/style";
import { ensureBody, parseHtml, walk, textContent, type ElementNode } from "../html/parser";
import { layoutPage, type PageModel } from "../layout/layout";
import { CSS_SOURCE } from "./prelude-css";
import { DOM_SOURCE } from "./prelude-dom";
import { LAYOUT_SOURCE } from "./prelude-layout";

export interface LoadedPage {
  model: PageModel;
  /** Todo o JavaScript da página (scripts externos e inline, na ordem do documento). */
  js: string;
  /** Atributos `onclick="nome()"` do HTML: ligam elemento -> função. */
  inlineHandlers: { elem: number; fn: string }[];
  /** A página usa o DOM de verdade: `js` já inclui o mini navegador (HTML, CSS e layout rodam dentro do .exe). */
  dynamic?: boolean;
}

/**
 * A página precisa do DOM dinâmico? (criar/mover elementos, innerHTML, classList, style, seletores...)
 * `document.getElementById("x").textContent = ...`, `.onclick = ...` e `.addEventListener(...)` seguem no modo estático.
 */
export function needsDynamicDom(js: string): boolean {
  const staticForms = /document\s*\.\s*getElementById\s*\(\s*(["'])[^"']*\1\s*\)\s*\.\s*(textContent|innerText|onclick|addEventListener)\b/g;
  const rest = js.replace(staticForms, "");
  return /\b(querySelector|querySelectorAll|createElement|createTextNode|createDocumentFragment|appendChild|insertBefore|removeChild|replaceChild|innerHTML|outerHTML|insertAdjacentHTML|classList|className|getElementsByClassName|getElementsByTagName|getElementById|setAttribute|getAttribute|removeAttribute|dataset|closest|cloneNode|getComputedStyle|requestAnimationFrame|cancelAnimationFrame|keydown|keyup|mousemove|mousedown|mouseup|wheel|window|parentNode|parentElement|firstChild|lastChild|nextSibling|previousSibling|firstElementChild|lastElementChild|nextElementSibling|previousElementSibling|childNodes|children)\b|\.style\b|\.(remove|append|prepend|before|after|replaceWith|click|focus|blur)\s*\(/.test(rest);
}

/** Caminho do index.html a partir de uma pasta ou de um arquivo .html. */
export function resolveEntry(path: string): string {
  const abs = resolve(path);
  if (existsSync(abs) && statSync(abs).isDirectory()) return join(abs, "index.html");
  return abs;
}

export function loadPage(entry: string): LoadedPage {
  const text = (p: string): string => readFileSync(p, "utf8").replace(/^\uFEFF/, "");
  return buildPage(text(entry), dirname(entry), text);
}

/** Versão sem acesso a disco (para testes): `readFile` resolve arquivos relativos. */
export function buildPage(html: string, baseDir: string, readFile: (path: string) => string): LoadedPage {
  const warnings: string[] = [];
  const cssWarnings: string[] = []; // o mini navegador do modo dinâmico entende mais seletores que o parser estático
  const doc = parseHtml(html);
  ensureBody(doc);

  const rules: Rule[] = [];
  const addCss = (css: string) => {
    const r = parseCss(css, rules.length);
    rules.push(...r.rules);
    cssWarnings.push(...r.warnings);
  };
  const isRemote = (p: string) => /^[a-z]+:\/\//i.test(p) || p.startsWith("//");

  const scripts: string[] = [];
  const links: Record<string, string> = {};
  walk(doc, (el) => {
    if (el.tag === "style") addCss(textContent(el));
    else if (el.tag === "link" && /stylesheet/i.test(el.attrs["rel"] ?? "")) {
      const href = el.attrs["href"];
      if (href && isRemote(href)) warnings.push(`CSS remoto ignorado: ${href}`);
      else if (href) {
        const css = readFile(join(baseDir, href));
        links[href] = css;
        addCss(css);
      }
    } else if (el.tag === "script") {
      const src = el.attrs["src"];
      if (src && isRemote(src)) warnings.push(`Script remoto ignorado: ${src}`);
      else if (src) scripts.push(readFile(join(baseDir, src)));
      else scripts.push(textContent(el));
    }
  });

  const userJs = scripts.join("\n;\n");
  const loadWarnings = [...warnings];
  warnings.push(...cssWarnings);
  const styles = computeStyles(doc, rules, warnings);
  const model = layoutPage(doc, styles, warnings);

  if (needsDynamicDom(userJs)) {
    // DOM de verdade: o HTML, o CSS e o layout passam a rodar dentro do .exe (mini navegador em JS)
    const handlers: string[] = [];
    walk(doc, (el: ElementNode) => {
      for (const [name, code] of Object.entries(el.attrs)) {
        if (name.length > 2 && name.startsWith("on")) handlers.push(code);
      }
    });
    const js = [
      DOM_SOURCE,
      CSS_SOURCE,
      LAYOUT_SOURCE,
      `__domBoot(${JSON.stringify(html)}, ${JSON.stringify(links)});`,
      ...handlers.map((code, k) => `__domInline(${k}, function (event) {\n${code}\n});`),
      userJs,
      ";__domStart();",
    ].join("\n");
    return { model: { ...model, warnings: loadWarnings }, js, inlineHandlers: [], dynamic: true };
  }

  const inlineHandlers: LoadedPage["inlineHandlers"] = [];
  walk(doc, (el: ElementNode) => {
    const code = el.attrs["onclick"];
    if (code === undefined) return;
    const id = el.attrs["id"];
    const m = /^\s*([A-Za-z_$][\w$]*)\s*\(\s*\)\s*;?\s*$/.exec(code);
    if (!id) warnings.push(`onclick em <${el.tag}> ignorado: o elemento precisa de um id`);
    else if (!m) warnings.push(`onclick="${code}" ignorado: só "nomeDaFuncao()" é suportado`);
    else inlineHandlers.push({ elem: model.ids.indexOf(id), fn: m[1]! });
  });

  return { model, js: userJs, inlineHandlers };
}
