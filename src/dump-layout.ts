import { loadPage, resolveEntry } from "./compiler/page";

/** Ferramenta de depuração: mostra o layout calculado de uma página. */
const p = loadPage(resolveEntry(process.argv[2] ?? "examples/contador"));
const m = p.model;
console.log(`janela ${m.clientW}x${m.clientH}  fundo #${m.background.toString(16)}  título "${m.title}"`);
console.log("fontes:", m.fonts.map((f) => `${f.size}px${f.bold ? " bold" : ""}`).join(", "));
console.log("ids:", m.ids.join(", "), " hits:", JSON.stringify(m.hits));
for (const it of m.items) {
  if (it.kind === "rect") console.log(`rect  ${it.x},${it.y} ${it.w}x${it.h} #${it.color.toString(16).padStart(6, "0")}`);
  else console.log(`texto ${it.x},${it.y} "${it.text}" fonte${it.font} elem=${it.elem}${it.cont ? " (cont)" : ""}`);
}
for (const w of m.warnings) console.log("aviso:", w);
