import { DOM_SOURCE } from "../src/compiler/prelude-dom";
import { CSS_SOURCE } from "../src/compiler/prelude-css";
import { INPUT_SOURCE } from "../src/compiler/prelude-input";
import { LAYOUT_SOURCE } from "../src/compiler/prelude-layout";

/** Carrega o mini navegador (JS que roda dentro do .exe) no Node, com a janela nativa simulada. */
export function loadEngine(html: string, links: Record<string, string> = {}, script = "") {
  const calls = { sets: [] as { dl: unknown[]; bg: number }[], sizes: [] as number[][], titles: [] as string[] };
  let keyMods = 0;
  let flush: (() => void) | null = null;
  let onEvent: ((m: number, w: number, l: number) => void) | null = null;
  const stubs = {
    __pgset: (dl: unknown[], bg: number) => calls.sets.push({ dl, bg }),
    __pgsize: (w: number, h: number) => calls.sizes.push([w, h]),
    __pgtitle: (t: string) => calls.titles.push(t),
    __pgfont: (size: number, bold: number) => size * 10 + bold,
    __pginval: () => {},
    // largura de cada caractere no GDI: 7 px (so interessa a proporcao entre prefixos)
    __pgmeasure: (_font: number, text: string) => text.length * 7,
    __pgkey: (vk: number) => {
      const ch = vk >= 65 && vk <= 90 ? vk + 32 : vk >= 48 && vk <= 57 ? vk : vk === 32 ? 32 : 0;
      return ch | (keyMods << 16);
    },
    __regpg: (f: () => void, e: (m: number, w: number, l: number) => void) => {
      flush = f;
      onEvent = e;
    },
  };
  const src = DOM_SOURCE + CSS_SOURCE + LAYOUT_SOURCE + INPUT_SOURCE;
  const fn = new Function(
    ...Object.keys(stubs),
    "__H",
    "__L",
    `"use strict";\n${src}\n__domBoot(__H, __L);\n${script}\nreturn { buildModel: __buildModel, document, window, domStart: __domStart, relayout: __relayout };`,
  );
  const api = fn(...Object.values(stubs), html, links) as {
    buildModel: () => { items: any[]; hits: any[]; clientW: number; clientH: number; background: number };
    document: any;
    window: any;
    domStart: () => void;
    relayout: () => void;
  };
  return {
    ...api,
    calls,
    flush: () => flush && flush(),
    raw: (m: number, w: number, l: number) => onEvent && onEvent(m, w, l),
    setMods: (m: number) => { keyMods = m; },
    event: (m: number, x: number, y: number) => onEvent && onEvent(m, 0, (y << 16) | x),
  };
}
