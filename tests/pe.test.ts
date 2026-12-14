import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildExitExe, buildHelloExe } from "../src/native/demo";
import { Reg, X64Assembler } from "../src/native/x64";

describe("assembler x86-64", () => {
  it("codifica instruções conhecidas", () => {
    const a = new X64Assembler(0x1000);
    a.subRsp(40).zero(Reg.rcx).movImm32(Reg.r9, 0x40).ret();
    expect([...a.bytes]).toEqual([
      0x48, 0x83, 0xec, 0x28, // sub rsp, 40
      0x31, 0xc9, // xor ecx, ecx
      0x41, 0xb9, 0x40, 0x00, 0x00, 0x00, // mov r9d, 0x40
      0xc3, // ret
    ]);
  });

  it("calcula deslocamento RIP-relativo", () => {
    const a = new X64Assembler(0x2000);
    a.leaRip(Reg.rdx, 0x1000); // lea rdx, [rip+disp]; fim da instrução = 0x2007
    expect([...a.bytes]).toEqual([0x48, 0x8d, 0x15, ...le32(0x1000 - 0x2007)]);
    const b = new X64Assembler(0x2000);
    b.leaRip(Reg.r8, 0x1000);
    expect([...b.bytes].slice(0, 3)).toEqual([0x4c, 0x8d, 0x05]);
  });
});

describe("gerador de PE", () => {
  it("produz cabeçalhos válidos", () => {
    const exe = buildHelloExe();
    const dv = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
    expect(dv.getUint16(0, true)).toBe(0x5a4d); // MZ
    const pe = dv.getUint32(0x3c, true);
    expect(dv.getUint32(pe, true)).toBe(0x4550); // PE\0\0
    expect(dv.getUint16(pe + 4, true)).toBe(0x8664); // x86-64
    expect(exe.length % 0x200).toBe(0);
  });

  it.runIf(process.platform === "win32")("o .exe gerado executa e devolve o código de saída", () => {
    const dir = mkdtempSync(join(tmpdir(), "jsc-"));
    try {
      const path = join(dir, "exit42.exe");
      writeFileSync(path, buildExitExe(42));
      const result = spawnSync(path, [], { timeout: 10000 });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(42);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function le32(v: number): number[] {
  const n = v >>> 0;
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
}
