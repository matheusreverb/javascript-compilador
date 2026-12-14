import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { CompileError, compile, compilePage } from "./compiler/compile";
import { SyntaxError_ } from "./js/lexer";

const args = process.argv.slice(2);
const oIdx = args.indexOf("-o");
const input = args.find((a, i) => !a.startsWith("-") && (oIdx < 0 || i !== oIdx + 1));

if (!input) {
  console.error("Uso: npm run jsc -- <pasta-ou-index.html | arquivo.js> [-o saida.exe]");
  process.exit(2);
}

const isPage = (p: string) =>
  (existsSync(p) && statSync(p).isDirectory()) || extname(p).toLowerCase() === ".html";

const defaultName = (p: string) =>
  isPage(p) && statSync(p).isDirectory()
    ? basename(resolve(p))
    : basename(p, extname(p)) === "index" && isPage(p)
      ? basename(dirname(resolve(p)))
      : basename(p, extname(p));

const output = oIdx >= 0 ? args[oIdx + 1]! : join("out", defaultName(input) + ".exe");

try {
  let exe: Uint8Array;
  if (isPage(input)) {
    const result = compilePage(input);
    exe = result.exe;
    for (const w of result.warnings) console.warn(`aviso: ${w}`);
  } else {
    exe = compile(readFileSync(input, "utf8"));
  }
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, exe);
  console.log(`Gerado: ${output} (${exe.length} bytes)`);
} catch (e) {
  if (e instanceof CompileError || e instanceof SyntaxError_) {
    console.error(`${input}: ${e.name}: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
