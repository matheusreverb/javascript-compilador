import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseCss, type Rule } from "../css/parser";
import { soundLiteral } from "../audio/embed";
import { decodeWav } from "../audio/wav";
import { imageLiteral } from "../image/embed";
import { decodePng } from "../image/png";
import { computeStyles } from "../css/style";
import { ensureBody, parseHtml, walk, textContent, type ElementNode } from "../html/parser";
import type { Program } from "../js/ast";
import { parse } from "../js/parser";
import { layoutPage, type PageModel } from "../layout/layout";
import { declaredNames, linkGraph, loadModuleGraph, type ModuleEntry } from "./modules";
import { CSS_SOURCE } from "./prelude-css";
import { AUDIO_SOURCE } from "./prelude-audio";
import { DOM_SOURCE } from "./prelude-dom";
import { GL_SOURCE } from "./prelude-gl";
import { INPUT_SOURCE } from "./prelude-input";
import { LAYOUT_SOURCE } from "./prelude-layout";

export interface LoadedPage {
  model: PageModel;
  /** Todo o JavaScript da página (scripts externos e inline, na ordem do documento). */
  js: string;
  /** Programa já ligado quando a página tem `<script type="module">` (`js` fica só com a parte que não é módulo). */
  program?: Program;
  /** Atributos `onclick="nome()"` do HTML: ligam elemento -> função. */
  inlineHandlers: { elem: number; fn: string }[];
  /** A página usa o DOM de verdade: `js` já inclui o mini navegador (HTML, CSS e layout rodam dentro do .exe). */
  dynamic?: boolean;
  /** o JS usa `new Audio(...)`: o mixer de áudio entra no .exe */
  audio?: boolean;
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

/**
 * O CSS usa algo que só o mini navegador (modo dinâmico) desenha? Hoje: `overflow: hidden|clip` (recorte) e `border-radius`.
 * Vale para o texto de `<style>`, de arquivos `.css` e de atributos `style=""`.
 */
export function needsDynamicCss(css: string): boolean {
  return /overflow(?:-[xy])?\s*:[^;}]*\b(?:hidden|clip)\b/i.test(css) || /\bborder(?:-(?:top|bottom)-(?:left|right))?-radius\s*:/i.test(css);
}

/** Caminho do index.html a partir de uma pasta ou de um arquivo .html. */
export function resolveEntry(path: string): string {
  const abs = resolve(path);
  if (existsSync(abs) && statSync(abs).isDirectory()) return join(abs, "index.html");
  return abs;
}

export function loadPage(entry: string): LoadedPage {
  const text = (p: string): string => readFileSync(p, "utf8").replace(/^\uFEFF/, "");
  return buildPage(text(entry), dirname(entry), text, (p) => readFileSync(p));
}

/** Versão sem acesso a disco (para testes): `readFile` resolve arquivos relativos (`readBinary`, as imagens). */
export function buildPage(
  html: string,
  baseDir: string,
  readFile: (path: string) => string,
  readBinary: (path: string) => Uint8Array = () => {
    throw new Error("sem acesso a arquivos binários");
  },
): LoadedPage {
  const warnings: string[] = [];
  const cssWarnings: string[] = []; // o mini navegador do modo dinâmico entende mais seletores que o parser estático
  const doc = parseHtml(html);
  ensureBody(doc);

  const rules: Rule[] = [];
  const cssTexts: string[] = [];
  const addCss = (css: string) => {
    cssTexts.push(css);
    const r = parseCss(css, rules.length);
    rules.push(...r.rules);
    cssWarnings.push(...r.warnings);
  };
  const isRemote = (p: string) => /^[a-z]+:\/\//i.test(p) || p.startsWith("//");

  const scripts: string[] = [];
  const moduleEntries: ModuleEntry[] = [];
  const links: Record<string, string> = {};
  walk(doc, (el) => {
    if (el.attrs["style"] !== undefined) cssTexts.push(el.attrs["style"]);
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
      else if ((el.attrs["type"] ?? "").toLowerCase() === "module") {
        // <script type="module">: o arquivo (ou o texto inline) e tudo que ele importa viram um bloco só, depois dos scripts comuns
        moduleEntries.push(
          src ? { path: join(baseDir, src) } : { path: join(baseDir, `__inline_${moduleEntries.length}.js`), source: textContent(el) },
        );
      } else if (src) scripts.push(readFile(join(baseDir, src)));
      else scripts.push(textContent(el));
    }
  });

  const userJs = scripts.join("\n;\n");
  const graph = moduleEntries.length
    ? loadModuleGraph(moduleEntries, { read: (p) => { try { return readFile(p); } catch { return null; } } })
    : null;
  /** liga os módulos: o que o script comum declarou fica com o nome original */
  const withModules = (head: string, tail: string): { program: Program; js: string } => {
    const headProgram = parse(head);
    const linked = linkGraph(graph!, declaredNames(headProgram));
    return { program: { type: "Program", body: [...headProgram.body, ...linked.body, ...parse(tail).body] }, js: `${head}\n${tail}` };
  };
  // imagens: cada PNG usado vira uma entrada { "caminho como escrito": [largura, altura, pixels] } dentro do .exe
  const images: Record<string, string> = {};
  const addImage = (src: string, quiet: boolean) => {
    if (images[src] !== undefined || src === "") return;
    try {
      let bytes: Uint8Array;
      const data = /^data:image\/png;base64,(.*)$/is.exec(src);
      if (data) bytes = Buffer.from(data[1]!, "base64");
      else if (isRemote(src) || /^data:/i.test(src)) throw new Error("só arquivos locais e data:image/png são suportados");
      else bytes = readBinary(join(baseDir, src.replace(/[?#].*$/, "")));
      images[src] = imageLiteral(decodePng(bytes));
    } catch (e) {
      if (!quiet) warnings.push(`Imagem ignorada (${src.length > 60 ? src.slice(0, 57) + "..." : src}): ${(e as Error).message}`);
    }
  };
  let hasImg = false;
  walk(doc, (el) => {
    if (el.tag === "canvas" || el.tag === "input") hasImg = true; // canvas e campos de texto so existem no modo dinamico
    if (el.tag !== "img") return;
    hasImg = true;
    const src = el.attrs["src"];
    if (src) addImage(src, false);
  });
  // imagens que o JS cria depois (`img.src = "bola.png"`): todo literal terminado em .png que existir no disco entra junto
  const jsText = [userJs, ...(graph?.sources ?? [])].join("\n");
  for (const m of jsText.matchAll(/(["'`])([^"'`\\\n]+\.png)\1/gi)) addImage(m[2]!, true);
  const imagesJs = `{${Object.entries(images).map(([k, v]) => `${JSON.stringify(k)}:${v}`).join(",")}}`;

  // sons: `new Audio("tiro.wav")`. Cada WAV usado vira { "caminho como escrito": [canais, quadros, amostras] } (PCM 16 bits, 44100 Hz)
  const audio = /\bnew\s+Audio\b|\bAudio\s*\(/.test(jsText);
  const sounds: Record<string, string> = {};
  const addSound = (src: string) => {
    if (sounds[src] !== undefined || src === "") return;
    let bytes: Uint8Array;
    const data = /^data:audio\/(?:x-)?wav;base64,(.*)$/is.exec(src);
    if (data) bytes = Buffer.from(data[1]!, "base64");
    else {
      try {
        bytes = readBinary(join(baseDir, src.replace(/[?#].*$/, "")));
      } catch {
        return; // literal que nao e um arquivo existente
      }
    }
    try {
      sounds[src] = soundLiteral(decodeWav(bytes));
    } catch (e) {
      warnings.push(`Som ignorado (${src.length > 60 ? src.slice(0, 57) + "..." : src}): ${(e as Error).message}`);
    }
  };
  if (audio) {
    for (const m of jsText.matchAll(/(["'`])([^"'`\\\n]+\.wav)\1/gi)) addSound(m[2]!);
    for (const m of jsText.matchAll(/(["'`])(data:audio\/(?:x-)?wav;base64,[A-Za-z0-9+/=]+)\1/gi)) addSound(m[2]!);
  }
  const soundsJs = `{${Object.entries(sounds).map(([k, v]) => `${JSON.stringify(k)}:${v}`).join(",")}}`;

  const loadWarnings = [...warnings];
  warnings.push(...cssWarnings);
  const styles = computeStyles(doc, rules, warnings);
  const model = layoutPage(doc, styles, warnings);

  if (hasImg || audio || needsDynamicDom([userJs, ...(graph?.sources ?? [])].join("\n;\n")) || needsDynamicCss(cssTexts.join("\n"))) {
    // DOM de verdade: o HTML, o CSS e o layout passam a rodar dentro do .exe (mini navegador em JS)
    const handlers: string[] = [];
    walk(doc, (el: ElementNode) => {
      for (const [name, code] of Object.entries(el.attrs)) {
        if (name.length > 2 && name.startsWith("on")) handlers.push(code);
      }
    });
    const head = [
      DOM_SOURCE,
      CSS_SOURCE,
      LAYOUT_SOURCE,
      INPUT_SOURCE,
      // WebGL so entra quando o JS pede um contexto (o prelude e grande e o OpenGL so e carregado sob demanda)
      ...(/\bgetContext\b/.test(jsText) ? [GL_SOURCE] : []),
      `__domBoot(${JSON.stringify(html)}, ${JSON.stringify(links)}, ${imagesJs});`,
      ...(audio ? [AUDIO_SOURCE, `__audioBoot(${soundsJs});`] : []),
      ...handlers.map((code, k) => `__domInline(${k}, function (event) {\n${code}\n});`),
      userJs,
    ].join("\n");
    const tail = ";__domStart();";
    if (graph) {
      const { program, js } = withModules(head, tail);
      return { model: { ...model, warnings: loadWarnings }, js, program, inlineHandlers: [], dynamic: true, audio };
    }
    return { model: { ...model, warnings: loadWarnings }, js: `${head}\n${tail}`, inlineHandlers: [], dynamic: true, audio };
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

  if (graph) {
    const { program, js } = withModules(userJs, "");
    return { model, js, program, inlineHandlers };
  }
  return { model, js: userJs, inlineHandlers };
}
