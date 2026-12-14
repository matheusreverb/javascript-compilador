import { ByteWriter } from "./bytes";

/** Registradores de 64 bits (o número é o código usado na codificação x86-64). */
export const Reg = {
  rax: 0, rcx: 1, rdx: 2, rbx: 3, rsp: 4, rbp: 5, rsi: 6, rdi: 7,
  r8: 8, r9: 9, r10: 10, r11: 11, r12: 12, r13: 13, r14: 14, r15: 15,
} as const;
export type Register = (typeof Reg)[keyof typeof Reg];

/** Códigos de condição (usados em jcc/setcc). */
export const Cond = {
  e: 0x4, ne: 0x5, l: 0xc, ge: 0xd, le: 0xe, g: 0xf,
  /** sem sinal: acima / acima-ou-igual (usados após ucomisd) */
  a: 0x7, ae: 0x3, b: 0x2, be: 0x6,
  /** paridade: ucomisd marca "não ordenado" (NaN) com PF=1 */
  p: 0xa, np: 0xb,
} as const;
export type Condition = (typeof Cond)[keyof typeof Cond];

/** Posição no código para onde se pode saltar; pode ser usada antes de ser definida. */
export class Label {
  /** Offset dentro do código, ou -1 enquanto não definido. */
  pos = -1;
  /** Offsets dos campos rel32 que apontam para este rótulo. */
  fixups: number[] = [];
}

/**
 * Assembler x86-64 mínimo. Só implementa o necessário por enquanto;
 * novas instruções entram conforme o gerador de código precisar.
 *
 * `baseRva` é o endereço virtual (relativo à imagem) onde o código será
 * carregado; é necessário para calcular deslocamentos RIP-relativos.
 */
export class X64Assembler {
  private out = new ByteWriter();

  constructor(readonly baseRva: number) {}

  /** RVA da próxima instrução a ser emitida. */
  get here(): number {
    return this.baseRva + this.out.length;
  }

  /** Código final, com todos os rótulos resolvidos. */
  get bytes(): Uint8Array {
    return this.out.toUint8Array();
  }

  // ---------- rótulos ----------
  label(): Label {
    return new Label();
  }

  bind(label: Label): this {
    if (label.pos >= 0) throw new Error("Rótulo já definido");
    label.pos = this.out.length;
    for (const at of label.fixups) this.out.patch32(at, label.pos - (at + 4));
    label.fixups = [];
    return this;
  }

  private rel32(label: Label): void {
    if (label.pos >= 0) {
      this.out.u32(label.pos - (this.out.length + 4));
    } else {
      label.fixups.push(this.out.length);
      this.out.u32(0);
    }
  }

  // ---------- helpers de codificação ----------
  private rex(w: boolean, reg: number, rm: number): void {
    const rex = 0x40 | (w ? 8 : 0) | (reg >= 8 ? 4 : 0) | (rm >= 8 ? 1 : 0);
    if (rex !== 0x40) this.out.u8(rex);
  }

  private modrm(mod: number, reg: number, rm: number): void {
    this.out.u8((mod << 6) | ((reg & 7) << 3) | (rm & 7));
  }

  /** disp32 relativo ao fim da instrução (o disp32 é sempre o último campo). */
  private ripDisp(targetRva: number): void {
    const endOfInstruction = this.here + 4;
    this.out.u32(targetRva - endOfInstruction);
  }

  // ---------- pilha ----------
  push(reg: Register): this {
    this.rex(false, 0, reg);
    this.out.u8(0x50 + (reg & 7));
    return this;
  }

  pop(reg: Register): this {
    this.rex(false, 0, reg);
    this.out.u8(0x58 + (reg & 7));
    return this;
  }

  /** sub rsp, imm8 */
  subRsp(imm8: number): this {
    this.out.u8(0x48).u8(0x83).u8(0xec).u8(imm8);
    return this;
  }

  /** add rsp, imm8 */
  addRsp(imm8: number): this {
    this.out.u8(0x48).u8(0x83).u8(0xc4).u8(imm8);
    return this;
  }

  /** sub rsp, imm32 com valor a definir depois via `patchImm32`. Retorna o offset do imm32. */
  subRspPlaceholder(): number {
    this.out.u8(0x48).u8(0x81).u8(0xec);
    const at = this.out.length;
    this.out.u32(0);
    return at;
  }

  patchImm32(at: number, value: number): void {
    this.out.patch32(at, value);
  }

  leave(): this {
    this.out.u8(0xc9);
    return this;
  }

  ret(): this {
    this.out.u8(0xc3);
    return this;
  }

  // ---------- movimentação ----------
  /** mov r32, imm32 (zera os 32 bits altos do registrador) */
  movImm32(reg: Register, imm32: number): this {
    this.rex(false, 0, reg);
    this.out.u8(0xb8 + (reg & 7)).u32(imm32);
    return this;
  }

  /** mov r64, imm (usa a forma mais curta que couber). */
  movImm(reg: Register, value: bigint | number): this {
    const v = BigInt(value);
    if (v >= -0x80000000n && v <= 0x7fffffffn) {
      this.rex(true, 0, reg);
      this.out.u8(0xc7);
      this.modrm(3, 0, reg);
      this.out.u32(Number(BigInt.asIntN(32, v)));
    } else {
      this.rex(true, 0, reg);
      this.out.u8(0xb8 + (reg & 7)).u64(v);
    }
    return this;
  }

  /** mov dst, src (64 bits) */
  mov(dst: Register, src: Register): this {
    this.rex(true, src, dst);
    this.out.u8(0x89);
    this.modrm(3, src, dst);
    return this;
  }

  /** mov reg, [rbp + disp32] */
  loadRbp(reg: Register, disp: number): this {
    this.rex(true, reg, 0);
    this.out.u8(0x8b);
    this.modrm(2, reg, 5);
    this.out.u32(disp);
    return this;
  }

  /** mov [rbp + disp32], reg */
  storeRbp(disp: number, reg: Register): this {
    this.rex(true, reg, 0);
    this.out.u8(0x89);
    this.modrm(2, reg, 5);
    this.out.u32(disp);
    return this;
  }

  /** mov reg, [rip + disp32] */
  loadRip(reg: Register, targetRva: number): this {
    this.rex(true, reg, 0);
    this.out.u8(0x8b);
    this.modrm(0, reg, 5);
    this.ripDisp(targetRva);
    return this;
  }

  /** mov [rip + disp32], reg */
  storeRip(targetRva: number, reg: Register): this {
    this.rex(true, reg, 0);
    this.out.u8(0x89);
    this.modrm(0, reg, 5);
    this.ripDisp(targetRva);
    return this;
  }

  /** mov dst32, src32 (zera os 32 bits altos de dst) */
  mov32(dst: Register, src: Register): this {
    this.rex(false, src, dst);
    this.out.u8(0x89);
    this.modrm(3, src, dst);
    return this;
  }

  /** movsxd dst, src32 (estende o sinal de 32 para 64 bits) */
  movsxd(dst: Register, src: Register): this {
    this.rex(true, dst, src);
    this.out.u8(0x63);
    this.modrm(3, dst, src);
    return this;
  }

  /** [base + disp32] com SIB quando a base é rsp/r12. */
  private mem(opcode: number, reg: Register, base: Register, disp: number): void {
    this.rex(true, reg, base);
    this.out.u8(opcode);
    this.modrm(2, reg, base);
    if ((base & 7) === 4) this.out.u8(0x24);
    this.out.u32(disp);
  }

  /** mov dst, [base + disp] */
  loadMem(dst: Register, base: Register, disp: number): this {
    this.mem(0x8b, dst, base, disp);
    return this;
  }

  /** mov [base + disp], src */
  storeMem(base: Register, disp: number, src: Register): this {
    this.mem(0x89, src, base, disp);
    return this;
  }

  /** lea dst, [rip + rel32] apontando para um rótulo do próprio código */
  leaLabel(dst: Register, label: Label): this {
    this.rex(true, dst, 0);
    this.out.u8(0x8d);
    this.modrm(0, dst, 5);
    this.rel32(label);
    return this;
  }

  /** cmp reg, imm32 */
  cmpImm(reg: Register, imm32: number): this {
    this.rex(true, 0, reg);
    this.out.u8(0x81);
    this.modrm(3, 7, reg);
    this.out.u32(imm32);
    return this;
  }

  /** xor r32, r32 (zera o registrador) */
  zero(reg: Register): this {
    this.rex(false, reg, reg);
    this.out.u8(0x31);
    this.modrm(3, reg, reg);
    return this;
  }

  /** Carrega 8/16/32 bits da memória com extensão por zero em dst. */
  loadMemZx(dst: Register, base: Register, disp: number, bits: 8 | 16 | 32): this {
    if (bits === 32) {
      this.rex(false, dst, base);
      this.out.u8(0x8b);
    } else {
      this.rex(false, dst, base);
      this.out.u8(0x0f).u8(bits === 8 ? 0xb6 : 0xb7);
    }
    this.modrm(2, dst, base);
    if ((base & 7) === 4) this.out.u8(0x24);
    this.out.u32(disp);
    return this;
  }

  /** Grava os 8/16/32 bits baixos de src na memória. */
  storeMemN(base: Register, disp: number, src: Register, bits: 8 | 16 | 32): this {
    if (bits === 16) this.out.u8(0x66);
    // para 8 bits, REX é necessário para sil/dil; forçamos REX sempre que src >= 4
    const needRex = src >= 4 || base >= 8 || src >= 8;
    if (bits === 8 && needRex) this.out.u8(0x40 | (src >= 8 ? 4 : 0) | (base >= 8 ? 1 : 0));
    else this.rex(false, src, base);
    this.out.u8(bits === 8 ? 0x88 : 0x89);
    this.modrm(2, src, base);
    if ((base & 7) === 4) this.out.u8(0x24);
    this.out.u32(disp);
    return this;
  }

  // ---------- deslocamentos por cl, not ----------
  private shiftCl(ext: number, reg: Register): this {
    this.rex(true, 0, reg);
    this.out.u8(0xd3);
    this.modrm(3, ext, reg);
    return this;
  }
  shlCl(reg: Register): this { return this.shiftCl(4, reg); }
  shrCl(reg: Register): this { return this.shiftCl(5, reg); }
  sarCl(reg: Register): this { return this.shiftCl(7, reg); }

  not(reg: Register): this {
    this.rex(true, 0, reg);
    this.out.u8(0xf7);
    this.modrm(3, 2, reg);
    return this;
  }

  // ---------- SSE2 (double) ----------
  /** movq xmm, r64 */
  movqToXmm(xmm: number, gpr: Register): this {
    this.out.u8(0x66);
    this.out.u8(0x48 | (xmm >= 8 ? 4 : 0) | (gpr >= 8 ? 1 : 0));
    this.out.u8(0x0f).u8(0x6e);
    this.modrm(3, xmm, gpr);
    return this;
  }

  /** movq r64, xmm */
  movqFromXmm(gpr: Register, xmm: number): this {
    this.out.u8(0x66);
    this.out.u8(0x48 | (xmm >= 8 ? 4 : 0) | (gpr >= 8 ? 1 : 0));
    this.out.u8(0x0f).u8(0x7e);
    this.modrm(3, xmm, gpr);
    return this;
  }

  private sse(prefix: number, op: number, dst: number, src: number): this {
    this.out.u8(prefix).u8(0x0f).u8(op);
    this.modrm(3, dst, src);
    return this;
  }
  addsd(dst: number, src: number): this { return this.sse(0xf2, 0x58, dst, src); }
  subsd(dst: number, src: number): this { return this.sse(0xf2, 0x5c, dst, src); }
  mulsd(dst: number, src: number): this { return this.sse(0xf2, 0x59, dst, src); }
  divsd(dst: number, src: number): this { return this.sse(0xf2, 0x5e, dst, src); }
  sqrtsd(dst: number, src: number): this { return this.sse(0xf2, 0x51, dst, src); }
  /** double -> float32 e float32 -> double (arredondamento para o mais proximo, como Math.fround) */
  cvtsd2ss(dst: number, src: number): this { return this.sse(0xf2, 0x5a, dst, src); }
  cvtss2sd(dst: number, src: number): this { return this.sse(0xf3, 0x5a, dst, src); }
  /** roundsd dst, src, modo (SSE4.1): 9 = floor, 10 = ceil, 11 = trunc (sem excecao de precisao) */
  roundsd(dst: number, src: number, mode: number): this {
    this.out.u8(0x66).u8(0x0f).u8(0x3a).u8(0x0b);
    this.modrm(3, dst, src);
    this.out.u8(mode);
    return this;
  }
  /** ucomisd a, b: flags como `cmp`, com PF=1 se algum for NaN */
  ucomisd(a: number, b: number): this { return this.sse(0x66, 0x2e, a, b); }

  /** cvtsi2sd xmm, r64 */
  cvtsi2sd(xmm: number, gpr: Register): this {
    this.out.u8(0xf2).u8(0x48 | (gpr >= 8 ? 1 : 0)).u8(0x0f).u8(0x2a);
    this.modrm(3, xmm, gpr);
    return this;
  }

  /** cvttsd2si r64, xmm (trunca) */
  cvttsd2si(gpr: Register, xmm: number): this {
    this.out.u8(0xf2).u8(0x48 | (gpr >= 8 ? 4 : 0)).u8(0x0f).u8(0x2c);
    this.modrm(3, gpr, xmm);
    return this;
  }

  /** lea dst, [base + disp32] */
  leaMem(dst: Register, base: Register, disp: number): this {
    this.mem(0x8d, dst, base, disp);
    return this;
  }

  private shift(ext: number, reg: Register, count: number): this {
    this.rex(true, 0, reg);
    this.out.u8(0xc1);
    this.modrm(3, ext, reg);
    this.out.u8(count);
    return this;
  }

  shl(reg: Register, count: number): this { return this.shift(4, reg, count); }
  shr(reg: Register, count: number): this { return this.shift(5, reg, count); }
  /** deslocamento aritmético (preserva o sinal) */
  sar(reg: Register, count: number): this { return this.shift(7, reg, count); }

  /** call reg (chamada indireta) */
  /** jmp reg */
  jmpReg(reg: Register): this {
    this.rex(false, 0, reg);
    this.out.u8(0xff);
    this.modrm(3, 4, reg);
    return this;
  }

  callReg(reg: Register): this {
    this.rex(false, 0, reg);
    this.out.u8(0xff);
    this.modrm(3, 2, reg);
    return this;
  }

  /** lea r64, [rip + disp32] apontando para `targetRva` */
  leaRip(reg: Register, targetRva: number): this {
    this.rex(true, reg, 0);
    this.out.u8(0x8d);
    this.modrm(0, reg, 5);
    this.ripDisp(targetRva);
    return this;
  }

  // ---------- aritmética ----------
  private alu(opcode: number, dst: Register, src: Register): this {
    this.rex(true, src, dst);
    this.out.u8(opcode);
    this.modrm(3, src, dst);
    return this;
  }

  add(dst: Register, src: Register): this { return this.alu(0x01, dst, src); }
  sub(dst: Register, src: Register): this { return this.alu(0x29, dst, src); }
  and(dst: Register, src: Register): this { return this.alu(0x21, dst, src); }
  or(dst: Register, src: Register): this { return this.alu(0x09, dst, src); }
  xor(dst: Register, src: Register): this { return this.alu(0x31, dst, src); }
  /** cmp a, b (define flags de a - b) */
  cmp(a: Register, b: Register): this { return this.alu(0x39, a, b); }
  /** test a, b */
  test(a: Register, b: Register): this { return this.alu(0x85, a, b); }

  /** add reg, imm32 */
  addImm(reg: Register, imm32: number): this {
    this.rex(true, 0, reg);
    this.out.u8(0x81);
    this.modrm(3, 0, reg);
    this.out.u32(imm32);
    return this;
  }

  /** imul dst, src */
  imul(dst: Register, src: Register): this {
    this.rex(true, dst, src);
    this.out.u8(0x0f).u8(0xaf);
    this.modrm(3, dst, src);
    return this;
  }

  /** neg reg */
  neg(reg: Register): this {
    this.rex(true, 0, reg);
    this.out.u8(0xf7);
    this.modrm(3, 3, reg);
    return this;
  }

  /** cqo (estende o sinal de rax em rdx:rax) */
  cqo(): this {
    this.out.u8(0x48).u8(0x99);
    return this;
  }

  /** idiv reg (rdx:rax / reg → rax = quociente, rdx = resto) */
  idiv(reg: Register): this {
    this.rex(true, 0, reg);
    this.out.u8(0xf7);
    this.modrm(3, 7, reg);
    return this;
  }

  /** setcc al; movzx rax, al — deixa 0 ou 1 em rax conforme a condição. */
  setRax(cc: Condition): this {
    this.out.u8(0x0f).u8(0x90 + cc).u8(0xc0);
    this.out.u8(0x48).u8(0x0f).u8(0xb6).u8(0xc0);
    return this;
  }

  // ---------- fluxo de controle ----------
  jmp(label: Label): this {
    this.out.u8(0xe9);
    this.rel32(label);
    return this;
  }

  jcc(cc: Condition, label: Label): this {
    this.out.u8(0x0f).u8(0x80 + cc);
    this.rel32(label);
    return this;
  }

  /** call rel32 para um rótulo dentro do próprio código */
  call(label: Label): this {
    this.out.u8(0xe8);
    this.rel32(label);
    return this;
  }

  /** call qword ptr [rip + disp32] (chamada via tabela de importação) */
  callRip(targetRva: number): this {
    this.out.u8(0xff).u8(0x15);
    this.ripDisp(targetRva);
    return this;
  }
}
