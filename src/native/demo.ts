import { mkdirSync, writeFileSync } from "node:fs";
import { buildPE } from "./pe";
import { Reg } from "./x64";

/** Codifica uma string como UTF-16LE terminada em zero (para APIs "W" do Windows). */
export const utf16z = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s + "\0", "utf16le"));

/** Executável que mostra uma MessageBox e termina. */
export function buildHelloExe(): Uint8Array {
  return buildPE({
    subsystem: "gui",
    imports: [
      { dll: "kernel32.dll", functions: ["ExitProcess"] },
      { dll: "user32.dll", functions: ["MessageBoxW"] },
    ],
    data: {
      text: utf16z("Olá, mundo nativo! Gerado 100% em TypeScript."),
      caption: utf16z("javascript-compilador"),
    },
    code(asm, sym) {
      asm.subRsp(40); // 32 bytes de shadow space + alinhamento de pilha em 16
      asm.zero(Reg.rcx); // hWnd = NULL
      asm.leaRip(Reg.rdx, sym.data("text")); // lpText
      asm.leaRip(Reg.r8, sym.data("caption")); // lpCaption
      asm.movImm32(Reg.r9, 0x40); // MB_ICONINFORMATION
      asm.callRip(sym.iat("MessageBoxW"));
      asm.zero(Reg.rcx);
      asm.callRip(sym.iat("ExitProcess"));
    },
  });
}

/** Executável que apenas termina com o código de saída informado. */
export function buildExitExe(exitCode: number): Uint8Array {
  return buildPE({
    subsystem: "console",
    imports: [{ dll: "kernel32.dll", functions: ["ExitProcess"] }],
    code(asm, sym) {
      asm.subRsp(40);
      asm.movImm32(Reg.rcx, exitCode);
      asm.callRip(sym.iat("ExitProcess"));
    },
  });
}

if (process.argv[1]?.endsWith("demo.ts")) {
  mkdirSync("out", { recursive: true });
  writeFileSync("out/hello.exe", buildHelloExe());
  console.log("Gerado: out/hello.exe");
}
