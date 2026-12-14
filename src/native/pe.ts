import { ByteWriter, alignUp } from "./bytes";
import { X64Assembler } from "./x64";

const IMAGE_BASE = 0x140000000n;
const SECTION_ALIGNMENT = 0x1000;
const FILE_ALIGNMENT = 0x200;
const HEADERS_SIZE = 0x200;
const RDATA_RVA = 0x1000;

export interface PEImport {
  dll: string;
  functions: string[];
}

/** Endereços (RVAs) disponíveis para o código gerado. */
export interface Symbols {
  /** RVA da entrada da IAT da função importada (use com `callRip`). */
  iat(fn: string): number;
  /** RVA de um bloco de dados registrado em `data`. */
  data(name: string): number;
  /** RVA do início da área de dados graváveis (zerada) reservada via `bssSize`. */
  bss(): number;
}

export interface PEProgram {
  imports: PEImport[];
  /** Blocos de dados somente-leitura (strings, constantes). */
  data?: Record<string, Uint8Array>;
  /** Bytes de memória gravável inicializada com zeros (variáveis globais). */
  bssSize?: number;
  /** Emite o código; o ponto de entrada é o início do que for emitido. */
  code(asm: X64Assembler, sym: Symbols): void;
  subsystem?: "gui" | "console";
}

/** Gera um executável PE32+ (x86-64, Windows) com duas seções: .rdata e .text. */
export function buildPE(program: PEProgram): Uint8Array {
  const data = program.data ?? {};

  // ---------- Layout da .rdata (offsets relativos ao início da seção) ----------
  let off = (program.imports.length + 1) * 20; // descritores + terminador nulo
  const layouts = program.imports.map((imp) => {
    const ilt = off;
    off += (imp.functions.length + 1) * 8;
    const iat = off;
    off += (imp.functions.length + 1) * 8;
    const names = imp.functions.map((fn) => {
      const o = off;
      off += alignUp(2 + fn.length + 1, 2);
      return o;
    });
    const dllName = off;
    off += imp.dll.length + 1;
    off = alignUp(off, 8); // o próximo bloco (ILT/IAT) precisa estar alinhado em 8
    return { ilt, iat, names, dllName };
  });
  const importsEnd = off;
  off = alignUp(off, 16);
  const dataOffsets = new Map<string, number>();
  for (const [name, bytes] of Object.entries(data)) {
    dataOffsets.set(name, off);
    off += alignUp(bytes.length, 16);
  }
  const rdataSize = off;
  const bssSize = program.bssSize ?? 0;
  const bssRva = RDATA_RVA + alignUp(rdataSize, SECTION_ALIGNMENT); // .data (se houver) ou início do .text

  const iatRvas = new Map<string, number>();
  program.imports.forEach((imp, i) => {
    imp.functions.forEach((fn, j) => iatRvas.set(fn, RDATA_RVA + layouts[i]!.iat + j * 8));
  });

  const symbols: Symbols = {
    iat(fn) {
      const rva = iatRvas.get(fn);
      if (rva === undefined) throw new Error(`Função não importada: ${fn}`);
      return rva;
    },
    data(name) {
      const o = dataOffsets.get(name);
      if (o === undefined) throw new Error(`Dados desconhecidos: ${name}`);
      return RDATA_RVA + o;
    },
    bss() {
      if (!bssSize) throw new Error("bssSize não foi declarado");
      return bssRva;
    },
  };

  // ---------- Código ----------
  const textRva = (bssSize ? bssRva + alignUp(bssSize, SECTION_ALIGNMENT) : bssRva);
  const asm = new X64Assembler(textRva);
  program.code(asm, symbols);
  const code = asm.bytes;

  // ---------- Conteúdo da .rdata ----------
  const rdata = new ByteWriter();
  program.imports.forEach((imp, i) => {
    const l = layouts[i]!;
    rdata
      .u32(RDATA_RVA + l.ilt) // OriginalFirstThunk
      .u32(0) // TimeDateStamp
      .u32(0) // ForwarderChain
      .u32(RDATA_RVA + l.dllName) // Name
      .u32(RDATA_RVA + l.iat); // FirstThunk
  });
  rdata.zeros(20);
  program.imports.forEach((imp, i) => {
    const l = layouts[i]!;
    for (const n of l.names) rdata.u64(RDATA_RVA + n); // ILT
    rdata.u64(0);
    for (const n of l.names) rdata.u64(RDATA_RVA + n); // IAT (o loader sobrescreve)
    rdata.u64(0);
    for (const fn of imp.functions) {
      rdata.u16(0).cstr(fn).align(2);
    }
    rdata.cstr(imp.dll).align(8);
  });
  if (rdata.length !== importsEnd) throw new Error("Layout da .rdata inconsistente");
  rdata.align(16);
  for (const [name, bytes] of Object.entries(data)) {
    rdata.bytes(bytes).align(16);
    void name;
  }

  // ---------- Tamanhos ----------
  const rdataRaw = alignUp(rdata.length, FILE_ALIGNMENT);
  const textRaw = alignUp(code.length, FILE_ALIGNMENT);
  const rdataFileOff = HEADERS_SIZE;
  const textFileOff = rdataFileOff + rdataRaw;
  const sizeOfImage = textRva + alignUp(code.length, SECTION_ALIGNMENT);
  const importDirSize = (program.imports.length + 1) * 20;
  const iatStart = layouts.length ? layouts[0]!.iat : 0;
  const iatEnd = layouts.length
    ? layouts[layouts.length - 1]!.iat + (program.imports[program.imports.length - 1]!.functions.length + 1) * 8
    : 0;

  // ---------- Cabeçalhos ----------
  const h = new ByteWriter();
  // DOS header
  h.u16(0x5a4d).zeros(0x3a).u32(0x40); // "MZ", ..., e_lfanew = 0x40
  // PE signature + COFF header
  h.cstr("PE").u8(0); // "PE\0\0"
  h.u16(0x8664) // Machine: x86-64
    .u16(bssSize ? 3 : 2) // NumberOfSections
    .u32(0) // TimeDateStamp
    .u32(0) // PointerToSymbolTable
    .u32(0) // NumberOfSymbols
    .u16(240) // SizeOfOptionalHeader
    .u16(0x0022); // EXECUTABLE_IMAGE | LARGE_ADDRESS_AWARE
  // Optional header (PE32+)
  h.u16(0x20b)
    .u8(1).u8(0) // versão do linker
    .u32(textRaw) // SizeOfCode
    .u32(rdataRaw) // SizeOfInitializedData
    .u32(alignUp(bssSize, SECTION_ALIGNMENT)) // SizeOfUninitializedData
    .u32(textRva) // AddressOfEntryPoint
    .u32(textRva) // BaseOfCode
    .u64(IMAGE_BASE)
    .u32(SECTION_ALIGNMENT)
    .u32(FILE_ALIGNMENT)
    .u16(6).u16(0) // versão do SO
    .u16(0).u16(0) // versão da imagem
    .u16(6).u16(0) // versão do subsistema
    .u32(0) // Win32VersionValue
    .u32(sizeOfImage)
    .u32(HEADERS_SIZE)
    .u32(0) // CheckSum
    .u16(program.subsystem === "console" ? 3 : 2)
    .u16(0x8100) // TERMINAL_SERVER_AWARE | NX_COMPAT
    .u64(0x8000000).u64(0x1000) // stack reserve/commit (128 MB reservados: recursao funda, ex. regex com grupos repetidos) (128 MB reservados: recursao funda, ex. regex com grupos repetidos)
    .u64(0x100000).u64(0x1000) // heap reserve/commit
    .u32(0) // LoaderFlags
    .u32(16); // NumberOfRvaAndSizes
  for (let i = 0; i < 16; i++) {
    if (i === 1) h.u32(RDATA_RVA).u32(importDirSize);
    else if (i === 12 && layouts.length) h.u32(RDATA_RVA + iatStart).u32(iatEnd - iatStart);
    else h.u32(0).u32(0);
  }
  // Section headers
  const section = (name: string, vsize: number, rva: number, raw: number, fileOff: number, flags: number) => {
    for (let i = 0; i < 8; i++) h.u8(i < name.length ? name.charCodeAt(i) : 0);
    h.u32(vsize).u32(rva).u32(raw).u32(fileOff).u32(0).u32(0).u16(0).u16(0).u32(flags);
  };
  section(".rdata", rdata.length, RDATA_RVA, rdataRaw, rdataFileOff, 0x40000040);
  if (bssSize) section(".data", bssSize, bssRva, 0, 0, 0xc0000080); // UNINITIALIZED_DATA | READ | WRITE
  section(".text", code.length, textRva, textRaw, textFileOff, 0x60000020);
  if (h.length > HEADERS_SIZE) throw new Error("Cabeçalhos maiores que SizeOfHeaders");
  while (h.length < HEADERS_SIZE) h.u8(0);

  // ---------- Arquivo final ----------
  const file = new ByteWriter();
  file.bytes(h.toUint8Array());
  file.bytes(rdata.toUint8Array()).zeros(rdataRaw - rdata.length);
  file.bytes(code).zeros(textRaw - code.length);
  return file.toUint8Array();
}
