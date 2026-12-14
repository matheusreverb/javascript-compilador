import type { Expr, Stmt } from "../js/ast";
import { alignUp } from "../native/bytes";
import type { Symbols } from "../native/pe";
import { Cond, Label, Reg, type Condition, type Register, type X64Assembler } from "../native/x64";
import type { Compiler, FnInfo } from "./compile";
import { CompileError } from "./errors";

const ARG_REGS: Register[] = [Reg.rcx, Reg.rdx, Reg.r8, Reg.r9];
/** Registradores que o Windows x64 manda a funcao chamada preservar: guardam as variaveis locais mais usadas. */
const VAR_REGS: Register[] = [Reg.rbx, Reg.rsi, Reg.rdi, Reg.r12, Reg.r13, Reg.r14, Reg.r15];
/** Quantos blocos de pilha de handler (try) guardam: anterior, rsp, rbp, catch + os registradores de variaveis */
const TRY_SLOTS = 4 + VAR_REGS.length;
/** estatisticas da alocacao de registradores (depuracao e testes): funcoes compiladas e as que usaram registradores */
export const regStats = { functions: 0, withRegs: 0, vars: 0 };

// Codificação dos valores (NaN-boxing); ver src/runtime/rt.ts
export const TAG_BOOL = 0xfff9000000000000n;
export const TAG_UNDEFINED = 0xfffa000000000000n;
export const TAG_NULL = 0xfffb000000000000n;
export const TAG_STRING = 0xfffc000000000000n;

const f64bits = (n: number): bigint => {
  const v = new DataView(new ArrayBuffer(8));
  v.setFloat64(0, n);
  return v.getBigUint64(0);
};

/** Operadores que viram chamadas ao runtime e devolvem um valor. */
/** Operadores com caminho rapido inline para dois numeros (o resto vai ao runtime) */
const INLINE_ARITH = new Set(["+", "-", "*", "/"]);
const INLINE_BITWISE = new Set(["&", "|", "^", "<<", ">>", ">>>"]);
const REL_FAST = new Set(["<", "<=", ">", ">="]);
/** sys: operador de comparacao -> [condicao verdadeira, condicao falsa] depois de `cmp rax, rcx` */
const SYS_COMPARE = new Map<string, [Condition, Condition]>([
  ["==", [Cond.e, Cond.ne]], ["===", [Cond.e, Cond.ne]], ["!=", [Cond.ne, Cond.e]], ["!==", [Cond.ne, Cond.e]],
  ["<", [Cond.l, Cond.ge]], ["<=", [Cond.le, Cond.g]], [">", [Cond.g, Cond.le]], [">=", [Cond.ge, Cond.l]],
]);
/** Numeros (doubles) sao todos os padroes de bits abaixo deste limite (acima ficam as tags) */
const TAG_NUMBER_LIMIT = 0xfff9000000000000n;
const DYN_ARITH = new Map<string, string>([
  ["+", "add"], ["-", "sub"], ["*", "mul"], ["/", "div"], ["%", "mod"], ["**", "pow"],
  ["instanceof", "instanceof"], ["&", "band"], ["|", "bor"], ["^", "bxor"], ["<<", "bshl"], [">>", "bshr"], [">>>", "bushr"],
]);
/** Comparações: o runtime devolve 0/1 cru, o compilador converte para boolean. */
const DYN_COMPARE = new Map<string, { fn: string; invert: boolean }>([
  ["<", { fn: "lt", invert: false }],
  [">", { fn: "gt", invert: false }],
  ["<=", { fn: "le", invert: false }],
  [">=", { fn: "ge", invert: false }],
  ["==", { fn: "eq", invert: false }],
  ["!=", { fn: "eq", invert: true }],
  ["===", { fn: "seq", invert: false }],
  ["!==", { fn: "seq", invert: true }],
]);

/** Métodos de string: nome -> [função do runtime, máximo de argumentos]. */
const STRING_METHODS = new Map<string, [string, number]>([
  ["charAt", ["charAt", 1]],
  ["charCodeAt", ["charCodeAt", 1]],
  ["indexOf", ["indexOf", 2]],
  ["includes", ["includes", 2]],
  ["startsWith", ["startsWith", 1]],
  ["endsWith", ["endsWith", 1]],
  ["slice", ["slice", 2]],
  ["substring", ["substring", 2]],
  ["toUpperCase", ["upper", 0]],
  ["toLowerCase", ["lower", 0]],
  ["trim", ["trim", 0]],
  ["repeat", ["repeat", 1]],
  ["toString", ["tostr", 0]],
  // arrays (indexOf, includes, slice e toString acima tamb�m aceitam arrays)
  ["pop", ["pop", 0]],
  ["shift", ["shift", 0]],
  ["join", ["join", 1]],
  ["reverse", ["reverse", 0]],
  ["concat", ["concat2", 1]],
  ["map", ["map", 1]],
  ["filter", ["filter", 1]],
  ["forEach", ["forEach", 1]],
  ["reduce", ["reduce", 2]],
  ["find", ["findf", 1]],
  ["findIndex", ["findIndexf", 1]],
  ["some", ["some", 1]],
  ["every", ["every", 1]],
  ["sort", ["sort", 1]],
  ["push", ["apush", 1]],
]);

/** Fun��es est�ticas: `Object.keys`, `Array.isArray`... */
const STATIC_FUNCTIONS = new Map<string, [string, number]>([
  ["Object.keys", ["keys", 1]],
  ["Object.values", ["values", 1]],
  ["Object.entries", ["entries", 1]],
  ["Date.now", ["datenow", 0]],
  ["performance.now", ["now", 0]],
  ["Array.isArray", ["isArray", 1]],
  ["String.fromCharCode", ["fromcc", 1]],
  ["String.fromCodePoint", ["fromcc", 1]],
]);

/** Math.xxx: nome -> [função do runtime, quantidade de argumentos]. */
const MATH_FUNCTIONS = new Map<string, [string, number]>([
  ["floor", ["floor", 1]], ["ceil", ["ceil", 1]], ["round", ["round", 1]], ["trunc", ["trunc", 1]],
  ["abs", ["abs", 1]], ["sqrt", ["sqrt", 1]], ["sin", ["sin", 1]], ["cos", ["cos", 1]],
  ["tan", ["tan", 1]], ["atan", ["atan", 1]], ["exp", ["exp", 1]], ["log", ["log", 1]],
  ["atan2", ["atan2", 2]], ["pow", ["pow", 2]], ["random", ["random", 0]],
]);

const GLOBAL_FUNCTIONS = new Map<string, [string, number]>([
  ["parseInt", ["parseInt", 2]],
  ["parseFloat", ["parseFloat", 1]],
  ["isNaN", ["isNaN", 1]],
  ["Number", ["tonum", 1]],
  ["String", ["tostr", 1]],
  ["Boolean", ["bool", 1]],
  // usados pelo desacucarar de `class` (ver Parser.parseClass)
  ["__mkclass", ["mkclass", 2]],
  ["__defmethod", ["defmethod", 3]],
  ["__defstatic", ["defstatic", 3]],
  ["__defacc", ["defacc", 4]],
  ["__regerr", ["regerr", 2]],
  // desestruturacao (ver Parser.lower)
  ["__restarr", ["restarr", 2]],
  // corrotinas, relogio e laco de eventos (ver prelude.ts)
  ["__cospawn", ["cospawn", 1]],
  ["__coyield", ["coyield", 0]],
  ["__coresume", ["coresume", 1]],
  ["__cocur", ["cocur", 0]],
  ["__now", ["now", 0]],
  ["__sleep", ["sleep", 1]],
  ["__uncaught", ["uncaught", 1]],
  ["__objrest", ["objrest", 2]],
  // iteracao (for...of, [a, b] = iteravel; ver prelude.ts)
  ["__regiter", ["regiter", 4]],
  ["__regins", ["regins", 2]],
  ["__markargs", ["markargs", 1]],
  ["__tzoff", ["tzoff", 1]],
  ["__tzname", ["tzname", 1]],
  ["__locale", ["locale", 0]],
  ["__datenow", ["datenow", 0]],
  ["__iterof", ["iterof", 1]],
  ["__iterclose", ["iterclose", 1]],
  ["__regpx", ["regpx", 2]],
  ["__toarr", ["toarr", 1]],
  ["__toarrn", ["toarrn", 2]],
  // Map/Set (ver prelude-iter.ts)
  ["__hashkey", ["hashkey", 1]],
  ["__same0", ["same0", 2]],
  ["__jq", ["jquote", 1]],
  // biblioteca em JS (ver prelude-lib.ts)
  ["__regproto", ["regproto", 4]],
  ["__fmant", ["fmant", 1]],
  ["__fexp", ["fexp", 1]],
  ["__setproto", ["setproto", 2]],
  ["__getproto", ["getproto", 1]],
  ["__hasown", ["hasown", 2]],
  ["__in", ["in", 2]],
  ["__delete", ["delete", 2]],
  ["__callfn", ["callfn", 3]],
  // arrays tipados (ver prelude-typed.ts)
  ["__tnew", ["tnew", 2]],
  ["__tisty", ["tisty", 1]],
  // janela do mini navegador (paginas dinamicas; ver rt-page.ts)
  ["__pgset", ["pgset", 2]],
  ["__pgsize", ["pgsize", 2]],
  ["__pgtitle", ["pgtitle", 1]],
  ["__pgfont", ["pgfont", 2]],
  ["__pgimg", ["pgimg", 3]],
  ["__pgmeasure", ["pgmeasure", 2]],
  // WebGL sobre o OpenGL do Windows (ver rt-gl.ts e prelude-gl.ts)
  ["__glopen", ["glopen", 0]],
  ["__glfn", ["glfn", 1]],
  ["__glcall", ["glcall", 2]],
  ["__glscratch", ["glscratch", 0]],
  ["__glget", ["glget", 1]],
  ["__glput", ["glput", 2]],
  ["__glputf", ["glputf", 2]],
  ["__glgetf", ["glgetf", 1]],
  ["__glcs", ["glcs", 2]],
  ["__glbuf", ["glbuf", 2]],
  ["__glimgptr", ["glimgptr", 3]],
  ["__glnew", ["glnew", 2]],
  ["__glresize", ["glresize", 3]],
  ["__glbind", ["glbind", 1]],
  ["__glfbo", ["glfbo", 1]],
  ["__gldc", ["gldc", 1]],
  // audio: mixer sobre o waveOut (ver rt-audio.ts e prelude-audio.ts)
  ["__auplay", ["auplay", 4]],
  ["__austop", ["austop", 1]],
  ["__aupos", ["aupos", 1]],
  ["__auset", ["auset", 3]],
  ["__aupump", ["aupump", 0]],
  ["__pginval", ["pginval", 0]],
  ["__pgkey", ["pgkey", 2]],
  ["__regpg", ["regpg", 2]],
]);

/** Funcoes estaticas escritas em JS (prelude): `Array.from(...)` chama `__arrfrom(...)`. */
/** `String`, `Number`... usados como valor (`.map(Number)`): funcoes equivalentes do prelude */
const VALUE_ALIASES = new Map<string, string>([
  ["String", "__String"], ["Number", "__Number"], ["Boolean", "__Boolean"],
  ["parseInt", "__parseInt"], ["parseFloat", "__parseFloat"], ["isNaN", "__isNaNf"],
]);

const STATIC_JS = new Map<string, string>([
  ["Array.of", "__arrof"],
  ["Object.freeze", "__objSame"], ["Object.seal", "__objSame"], ["Object.preventExtensions", "__objSame"],
  ["Object.isFrozen", "__objFalse"], ["Object.isSealed", "__objFalse"], ["Object.isExtensible", "__objTrue"],
  ["Object.create", "__objCreate"], ["Object.getPrototypeOf", "__getproto"], ["Object.setPrototypeOf", "__setproto"],
  ["Object.getOwnPropertyNames", "__objNames"], ["Object.defineProperty", "__objDefine"], ["Object.defineProperties", "__objDefineAll"],
  ["Object.hasOwn", "__hasown"], ["Object.is", "__objIs"], ["Object.getOwnPropertyDescriptor", "__objDesc"],
  ["Number.isInteger", "__isInteger"], ["Number.isSafeInteger", "__isSafeInteger"], ["Number.isFinite", "__isFiniteN"],
  ["Number.isNaN", "__isNaNN"], ["Number.parseFloat", "parseFloat"], ["Number.parseInt", "parseInt"],
  ["Math.sign", "__mSign"], ["Math.cbrt", "__mCbrt"], ["Math.hypot", "__mHypot"], ["Math.log2", "__mLog2"], ["Math.log10", "__mLog10"],
  ["Math.asin", "__mAsin"], ["Math.acos", "__mAcos"], ["Math.sinh", "__mSinh"], ["Math.cosh", "__mCosh"], ["Math.tanh", "__mTanh"],
  ["Math.asinh", "__mAsinh"], ["Math.acosh", "__mAcosh"], ["Math.atanh", "__mAtanh"], ["Math.expm1", "__mExpm1"], ["Math.log1p", "__mLog1p"],
  ["Math.fround", "__mFround"], ["Math.clz32", "__mClz32"], ["Math.imul", "__mImul"],
  ["Array.from", "__arrfrom"],
  ["Object.fromEntries", "__fromEntries"],
]);

const MATH_CONSTANTS = new Map<string, number>([
  ["PI", Math.PI], ["E", Math.E], ["LN2", Math.LN2], ["LN10", Math.LN10], ["SQRT2", Math.SQRT2],
  ["LOG2E", Math.LOG2E], ["LOG10E", Math.LOG10E], ["SQRT1_2", Math.SQRT1_2],
]);

const NUMBER_CONSTANTS = new Map<string, number>([
  ["MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER], ["MIN_SAFE_INTEGER", Number.MIN_SAFE_INTEGER],
  ["EPSILON", Number.EPSILON], ["MAX_VALUE", Number.MAX_VALUE], ["MIN_VALUE", Number.MIN_VALUE],
  ["POSITIVE_INFINITY", Infinity], ["NEGATIVE_INFINITY", -Infinity], ["NaN", NaN],
]);

/**
 * Gera o código de uma função (ou do `main`). O resultado das expressões fica em rax.
 *
 * Dois modos de geração:
 *  - dyn: JS normal; todo valor é um valor dinâmico NaN-boxed e os operadores chamam o runtime.
 *  - sys: JS "de sistema" (o runtime em src/runtime/rt.ts); valores são inteiros crus de 64 bits
 *    e existem intrinsics (ld/st, imp, fadd...).
 */
export class FnGen {
  private scopes: Map<string, number>[] = [new Map()];
  private slots = 0;
  private depth = 0; // quantidade de `push` pendentes (para alinhar a pilha em chamadas)
  /** alvos de break/continue; `cont === null` em switch e blocos com rotulo; `block` = bloco rotulado (ignorado por break sem rotulo) */
  private loops: { brk: Label; cont: Label | null; tries: number; labels: string[]; block?: boolean }[] = [];
  private pendingLabels: string[] = [];

  private takeLabels(): string[] {
    const l = this.pendingLabels;
    this.pendingLabels = [];
    return l;
  }

  private findLoop(isBreak: boolean, label: string | undefined): { brk: Label; cont: Label | null; tries: number } {
    for (let i = this.loops.length - 1; i >= 0; i--) {
      const l = this.loops[i]!;
      if (label !== undefined) {
        if (!l.labels.includes(label)) continue;
        if (!isBreak && !l.cont) throw new CompileError(`O rotulo '${label}' nao esta num la\u00e7o`);
        return l;
      }
      if (isBreak ? !l.block : l.cont !== null) return l;
    }
    if (label !== undefined) throw new CompileError(`Rotulo indefinido: ${label}`);
    throw new CompileError(isBreak ? "'break' fora de um la\u00e7o" : "'continue' fora de um la\u00e7o");
  }
  /** blocos try ativos (registro de handler no frame; `fin` = finally a executar ao sair por return/break/continue) */
  private tryStack: { rec: number; fin: Stmt[] | null }[] = [];
  private retLabel = new Label();
  /** slots que guardam o ponteiro de uma "caixa" (variavel capturada por closure) */
  private boxedSlots = new Set<number>();
  /** variaveis livres desta funcao: nome -> indice no ambiente (r10 na entrada) */
  private envIndex = new Map<string, number>();
  private envSlot = -1;
  /** declaracoes capturadas cuja caixa ja foi criada na entrada do escopo */
  private predeclared = new Set<object>();
  /** alocacao de registradores: slot da variavel -> registrador que a guarda (o slot na pilha fica sem uso) */
  private regOf = new Map<number, Register>();
  /** nomes de variaveis que merecem registrador nesta funcao (ver chooseRegs) */
  private regNames = new Set<string>();
  /** registradores livres agora, e os que cada escopo aberto tomou (devolvidos ao fechar o escopo) */
  private freeRegs: Register[] = [];
  private scopeRegs: Register[][] = [[]];
  /** registradores preservados por esta funcao e o slot da pilha que guarda o valor do chamador */
  private savedRegs: { reg: Register; slot: number }[] = [];
  /** true enquanto gera código do runtime (JS de sistema) */
  private sys: boolean;

  constructor(
    private c: Compiler,
    private asm: X64Assembler,
    private sym: Symbols,
    private isMain: boolean,
    sys = false,
  ) {
    this.sys = sys;
  }

  // ---------- funções ----------
  compileMain(runtimeBody: Stmt[], body: Stmt[]): void {
    const patch = this.prologue();
    this.sys = true;
    this.stmts(runtimeBody);
    this.emitCall(() => this.asm.call(this.c.rtLabel("init")));
    this.sys = false;

    const page = this.c.page;
    if (page) {
      // onclick="fn()" do HTML: registra os handlers antes do JS da página rodar
      for (const h of page.inlineHandlers) {
        const fn = this.c.lookupFunction(h.fn);
        if (!fn) throw new CompileError(`onclick="${h.fn}()": função não declarada no JS da página`);
        this.topFunctionValue(fn);
        this.storeHandlerValue(h.elem);
      }
    }
    this.stmts(body);
    const loop = this.c.lookupFunction("__runloop");
    if (loop && !page) this.emitCall(() => this.asm.call(loop.label)); // laco de eventos (timers e promessas)
    if (page) {
      this.emitCall(() => this.asm.call(this.c.rt.run)); // abre a janela e roda o loop; termina o processo
    } else {
      this.asm.zero(Reg.rcx);
      this.callImport("ExitProcess");
    }
    this.asm.patchImm32(patch, this.frameSize());
  }

  compileFunction(fn: FnInfo): void {
    this.sys = fn.sys;
    this.asm.bind(fn.label);
    const patch = this.prologue();
    const a = this.asm;
    this.setupRegs(fn);
    // 1) guarda tudo o que chega em registradores (argumentos, ambiente r10 e this r11) em slots do frame
    const names: string[] = [...fn.params];
    if (fn.rest) names.push(fn.rest);
    let arrSlot = -1;
    if (fn.arrayEntry) {
      // os argumentos chegam num array (rcx); cada parametro e extraido depois de guardar r10/r11
      arrSlot = this.slots++;
      a.storeRbp(this.slotDisp(arrSlot), ARG_REGS[0]!);
    }
    const slotsOf = names.map((p, i) => {
      const slot = this.declareLocal(p, !fn.arrayEntry && i < fn.params.length);
      if (!fn.arrayEntry) this.storeSlot(slot, ARG_REGS[i]!);
      return slot;
    });
    if (!fn.sys) {
      this.envSlot = this.slots++;
      a.storeRbp(this.slotDisp(this.envSlot), Reg.r10);
      fn.free.forEach((name, i) => this.envIndex.set(name, i));
      if (!fn.arrow) {
        const thisSlot = this.declareLocal("this");
        a.storeRbp(this.slotDisp(thisSlot), Reg.r11);
        names.push("this");
        slotsOf.push(thisSlot);
      }
      if (fn.arrayEntry) {
        fn.params.forEach((_, i) => {
          a.loadRbp(Reg.rcx, this.slotDisp(arrSlot)).movImm(Reg.rdx, i);
          this.callRt("argat");
          a.storeRbp(this.slotDisp(slotsOf[i]!), Reg.rax);
        });
        if (fn.rest) {
          a.loadRbp(Reg.rcx, this.slotDisp(arrSlot)).movImm(Reg.rdx, fn.params.length);
          this.callRt("restfrom");
          a.storeRbp(this.slotDisp(slotsOf[fn.params.length]!), Reg.rax);
        }
      }
      // 2) parametros (e this) usados por closures passam a viver em caixas na heap
      names.forEach((p, i) => {
        if (fn.node && this.c.analysis.isParamCaptured(fn.node, p)) this.boxSlot(slotsOf[i]!);
      });
    }
    this.stmts(fn.body);
    this.implicitReturn();
    this.asm.bind(this.retLabel);
    for (const s of this.savedRegs) this.asm.loadRbp(s.reg, this.slotDisp(s.slot));
    this.asm.leave().ret();
    this.asm.patchImm32(patch, this.frameSize());
  }

  // ---------- registradores para variaveis ----------
  /** Escolhe as variaveis da funcao que ficam em registradores e guarda os registradores do chamador no frame. */
  private setupRegs(fn: FnInfo): void {
    this.regNames = this.chooseRegs(fn);
    regStats.functions++;
    if (this.regNames.size > 0) {
      regStats.withRegs++;
      regStats.vars += this.regNames.size;
    }
    this.freeRegs = VAR_REGS.slice(0, this.regNames.size);
    this.savedRegs = this.freeRegs.map((reg) => ({ reg, slot: this.slots++ }));
    for (const s of this.savedRegs) this.asm.storeRbp(this.slotDisp(s.slot), s.reg);
  }

  /**
   * Variaveis (parametros e locais) que ficam em registradores: as de uso mais pesado (cada uso vale 8x por nivel de laco),
   * ate 7. Ficam de fora as capturadas por closures, funcoes com try/catch (o handler nao restauraria os registradores),
   * que usam `arguments`, e parametros de funcoes com entrada por array.
   */
  private chooseRegs(fn: FnInfo): Set<string> {
    const none = new Set<string>();
    if (this.isMain) return none;
    const analysis = this.c.analysis;
    const weights = new Map<string, number>();
    const eligible = new Set<string>();
    const banned = new Set<string>();
    let bad = false;
    const bump = (name: string, depth: number): void => {
      weights.set(name, (weights.get(name) ?? 0) + 8 ** Math.min(depth, 3));
    };
    const walk = (n: unknown, depth: number): void => {
      if (n === null || typeof n !== "object" || bad) return;
      if (Array.isArray(n)) return void n.forEach((x) => walk(x, depth));
      const node = n as Record<string, unknown> & { type?: string };
      switch (node.type) {
        case "Function":
        case "FunctionDecl":
          return; // outras funcoes sao compiladas a parte; o que elas usam daqui e capturado e nunca vai a registrador
        case "Try":
          bad = true;
          return;
        case "Identifier":
          if (node.name === "arguments") bad = true;
          bump(node.name as string, depth);
          return;
        case "VarDecl":
          for (const d of node.declarations as { name: string; init: unknown }[]) {
            eligible.add(d.name);
            if (analysis.isCaptured(d)) banned.add(d.name);
            bump(d.name, depth);
            walk(d.init, depth);
          }
          return;
        case "While":
        case "DoWhile":
          walk(node.test, depth + 1);
          walk(node.body, depth + 1);
          return;
        case "For":
          walk(node.init, depth);
          walk(node.test, depth + 1);
          walk(node.update, depth + 1);
          walk(node.body, depth + 1);
          return;
        default:
          for (const v of Object.values(node)) if (typeof v === "object") walk(v, depth);
      }
    };
    if (!fn.arrayEntry) {
      for (const p of fn.params) {
        eligible.add(p);
        if (fn.node && analysis.isParamCaptured(fn.node, p)) banned.add(p);
      }
    }
    walk(fn.body, 0);
    if (bad) return none;
    const ranked = [...eligible]
      .filter((name) => !banned.has(name) && name !== "this" && (weights.get(name) ?? 0) >= 6)
      .sort((x, y) => (weights.get(y) ?? 0) - (weights.get(x) ?? 0) || (x < y ? -1 : 1));
    return new Set(ranked.slice(0, VAR_REGS.length));
  }

  /** Valor devolvido quando a função termina sem `return`: undefined (dyn) ou 0 (sys). */
  private implicitReturn(): void {
    if (this.sys) this.asm.zero(Reg.rax);
    else this.asm.movImm(Reg.rax, TAG_UNDEFINED);
  }

  private prologue(): number {
    this.asm.push(Reg.rbp).mov(Reg.rbp, Reg.rsp);
    return this.asm.subRspPlaceholder();
  }

  private frameSize(): number {
    return alignUp(this.slots * 8, 16);
  }

  // ---------- variáveis ----------
  private slotDisp(slot: number): number {
    return -8 * (slot + 1);
  }

  /** `mayReg`: a variavel pode ficar num registrador (se o nome foi escolhido e ainda ha registrador livre) */
  private declareLocal(name: string, mayReg = false): number {
    const slot = this.slots++;
    this.scopes[this.scopes.length - 1]!.set(name, slot);
    if (mayReg && this.regNames.has(name) && this.freeRegs.length > 0) {
      const reg = this.freeRegs.shift()!;
      this.regOf.set(slot, reg);
      this.scopeRegs[this.scopeRegs.length - 1]!.push(reg);
    }
    return slot;
  }

  private findLocal(name: string): number | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const slot = this.scopes[i]!.get(name);
      if (slot !== undefined) return slot;
    }
    return undefined;
  }

  /** identificador que nao e variavel, funcao nem embutido: com `globalThis` no programa, vira propriedade dele */
  private isGlobalProp(name: string): boolean {
    return (
      !this.sys &&
      name !== "this" && name !== "NaN" && name !== "Infinity" && name !== "globalThis" &&
      this.c.globalOffset("globalThis") !== undefined &&
      !this.isDeclared(name) &&
      !this.c.lookupFunction(name) &&
      !VALUE_ALIASES.has(name) &&
      !GLOBAL_FUNCTIONS.has(name)
    );
  }

  private globalMember(name: string): Extract<Expr, { type: "Member" }> {
    return { type: "Member", object: { type: "Identifier", name: "globalThis" }, property: { type: "Identifier", name }, computed: false };
  }

  private isDeclared(name: string): boolean {
    return this.findLocal(name) !== undefined || this.envIndex.has(name) || this.c.globalOffset(name) !== undefined;
  }

  /** rax = valor de uma variavel local (lendo a caixa, se capturada) */
  private loadSlot(slot: number, into: Register): void {
    const reg = this.regOf.get(slot);
    if (reg !== undefined) {
      if (reg !== into) this.asm.mov(into, reg);
      return;
    }
    this.asm.loadRbp(into, this.slotDisp(slot));
    if (this.boxedSlots.has(slot)) this.asm.loadMem(into, into, 0);
  }

  private storeSlot(slot: number, from: Register): void {
    const reg = this.regOf.get(slot);
    if (reg !== undefined) {
      if (reg !== from) this.asm.mov(reg, from);
      return;
    }
    if (this.boxedSlots.has(slot)) {
      this.asm.loadRbp(Reg.r10, this.slotDisp(slot));
      this.asm.storeMem(Reg.r10, 0, from);
    } else {
      this.asm.storeRbp(this.slotDisp(slot), from);
    }
  }

  /** ponteiro da caixa de uma variavel capturada (local ou do ambiente) */
  private cellPointer(name: string, into: Register): void {
    const local = this.findLocal(name);
    if (local !== undefined) {
      if (!this.boxedSlots.has(local)) throw new Error(`interno: '${name}' capturada mas sem caixa`);
      return void this.asm.loadRbp(into, this.slotDisp(local));
    }
    const env = this.envIndex.get(name);
    if (env === undefined) throw new Error(`interno: variavel livre '${name}' sem ligacao`);
    this.asm.loadRbp(into, this.slotDisp(this.envSlot));
    this.asm.loadMem(into, into, env * 8);
  }

  /** rax = ponteiro para uma celula nova de 8 bytes (valor inicial: undefined) */
  private newCell(): void {
    this.asm.movImm(Reg.rcx, 8);
    this.callRt("alloc");
    this.asm.movImm(Reg.rcx, TAG_UNDEFINED).storeMem(Reg.rax, 0, Reg.rcx);
  }

  /** O slot passa a guardar um ponteiro para uma caixa com o valor atual do slot. */
  private boxSlot(slot: number): void {
    this.newCell();
    this.asm.loadRbp(Reg.rcx, this.slotDisp(slot)).storeMem(Reg.rax, 0, Reg.rcx);
    this.asm.storeRbp(this.slotDisp(slot), Reg.rax);
    this.boxedSlots.add(slot);
  }

  /** Declara uma variavel local ja com caixa (criada na entrada do escopo). */
  private declareBoxed(name: string): void {
    const slot = this.declareLocal(name);
    this.newCell();
    this.asm.storeRbp(this.slotDisp(slot), Reg.rax);
    this.boxedSlots.add(slot);
  }

  /** Cria as caixas das variaveis capturadas declaradas diretamente em `list`. */
  private hoistDecls(list: Stmt[]): void {
    for (const s of list) {
      if (s.type !== "VarDecl") continue;
      for (const d of s.declarations) {
        if (this.c.analysis.isCaptured(d)) {
          this.declareBoxed(d.name);
          this.predeclared.add(d);
        }
      }
    }
  }

  /** Na entrada de um escopo: caixas das variaveis capturadas e funcoes aninhadas (com hoisting). */
  private hoistScope(list: Stmt[]): void {
    this.hoistDecls(list);
    const nested = list.filter((s): s is Extract<Stmt, { type: "FunctionDecl" }> => s.type === "FunctionDecl");
    for (const f of nested) {
      if (this.c.analysis.isCaptured(f)) this.declareBoxed(f.name);
      else this.declareLocal(f.name);
    }
    for (const f of nested) {
      this.closureValue(this.c.functionFor(f), f.name === "__anon" ? "" : f.name);
      this.store(f.name);
    }
  }

  /** A cada iteracao de um `for`, variaveis capturadas ganham uma caixa nova (copia do valor atual). */
  private rebox(name: string): void {
    const slot = this.findLocal(name)!;
    this.loadSlot(slot, Reg.rax);
    this.push(Reg.rax);
    this.newCell();
    this.pop(Reg.rcx);
    this.asm.storeMem(Reg.rax, 0, Reg.rcx);
    this.asm.storeRbp(this.slotDisp(slot), Reg.rax);
  }

  /** Declara a variavel de um VarDecl (valor em `from`). */
  private declareVar(d: { name: string }, from: Register): void {
    if (this.isMain && this.scopes.length === 1) {
      this.asm.storeRip(this.sym.bss() + this.c.globalOffset(d.name)!, from);
    } else if (this.predeclared.has(d)) {
      this.store(d.name, from);
    } else {
      this.storeSlot(this.declareLocal(d.name, true), from);
    }
  }

  private load(name: string, into: Register = Reg.rax): void {
    const local = this.findLocal(name);
    if (local !== undefined) return this.loadSlot(local, into);
    const env = this.envIndex.get(name);
    if (env !== undefined) {
      this.asm.loadRbp(into, this.slotDisp(this.envSlot));
      this.asm.loadMem(into, into, env * 8);
      return void this.asm.loadMem(into, into, 0);
    }
    const g = this.c.globalOffset(name);
    if (g !== undefined) return void this.asm.loadRip(into, this.sym.bss() + g);
    throw new CompileError(`Variável não declarada: ${name}`);
  }

  private store(name: string, from: Register = Reg.rax): void {
    const local = this.findLocal(name);
    if (local !== undefined) return this.storeSlot(local, from);
    const env = this.envIndex.get(name);
    if (env !== undefined) {
      this.asm.loadRbp(Reg.r10, this.slotDisp(this.envSlot));
      this.asm.loadMem(Reg.r10, Reg.r10, env * 8);
      return void this.asm.storeMem(Reg.r10, 0, from);
    }
    const g = this.c.globalOffset(name);
    if (g !== undefined) return void this.asm.storeRip(this.sym.bss() + g, from);
    throw new CompileError(`Variável não declarada: ${name}`);
  }

  /** Declara uma variável: global se estiver no escopo mais externo do main. */
  private declare(name: string, from: Register): void {
    if (this.isMain && this.scopes.length === 1) {
      this.asm.storeRip(this.sym.bss() + this.c.globalOffset(name)!, from);
    } else {
      this.asm.storeRbp(this.slotDisp(this.declareLocal(name)), from);
    }
  }

  // ---------- pilha / chamadas ----------
  private push(r: Register): void {
    this.asm.push(r);
    this.depth++;
  }

  private pop(r: Register): void {
    this.asm.pop(r);
    this.depth--;
  }

  /** Emite uma chamada respeitando shadow space (32 bytes) e alinhamento de 16. */
  private emitCall(call: () => void): void {
    const total = 32 + (this.depth % 2 === 1 ? 8 : 0);
    this.asm.subRsp(total);
    call();
    this.asm.addRsp(total);
  }

  private callImport(name: string): void {
    this.c.useImport(name);
    this.emitCall(() => this.asm.callRip(this.sym.iat(name)));
  }

  /** Chama uma função do runtime com os argumentos já em rcx, rdx, r8, r9. */
  private callRt(name: string): void {
    this.emitCall(() => this.asm.call(this.c.rtLabel(name)));
  }

  // ---------- statements ----------
  private stmts(list: Stmt[]): void {
    if (!(this.isMain && this.scopes.length === 1)) this.hoistScope(list);
    for (const s of list) this.stmt(s);
  }

  private withScope(fn: () => void): void {
    this.scopes.push(new Map());
    this.scopeRegs.push([]);
    fn();
    this.scopes.pop();
    // os registradores das variaveis do escopo voltam para a lista (na ordem inversa, como uma pilha)
    for (const reg of this.scopeRegs.pop()!.reverse()) this.freeRegs.unshift(reg);
  }

  /** Avalia `test` e salta para `target` se for falso. */
  private branchIfFalse(test: Expr, target: Label): void {
    const a = this.asm;
    if (test.type === "Unary" && test.op === "!") return this.branchIfTrue(test.argument, target);
    if (test.type === "Logical" && test.op === "&&") {
      this.branchIfFalse(test.left, target);
      return this.branchIfFalse(test.right, target);
    }
    if (test.type === "Logical" && test.op === "||") {
      const ok = a.label();
      this.branchIfTrue(test.left, ok);
      this.branchIfFalse(test.right, target);
      a.bind(ok);
      return;
    }
    if (test.type === "Binary") {
      if (this.sys && SYS_COMPARE.has(test.op)) {
        this.operands(test.left, test.right);
        a.cmp(Reg.rax, Reg.rcx).jcc(SYS_COMPARE.get(test.op)![1], target);
        return;
      }
      if (!this.sys && REL_FAST.has(test.op)) return this.branchRelIfFalse(test.op, test.left, test.right, target);
    }
    this.expr(test);
    if (!this.sys) this.truthy();
    a.test(Reg.rax, Reg.rax).jcc(Cond.e, target);
  }

  /** Avalia `test` e salta para `target` se for verdadeiro. */
  private branchIfTrue(test: Expr, target: Label): void {
    const a = this.asm;
    if (test.type === "Unary" && test.op === "!") return this.branchIfFalse(test.argument, target);
    if (test.type === "Logical" && test.op === "||") {
      this.branchIfTrue(test.left, target);
      return this.branchIfTrue(test.right, target);
    }
    if (test.type === "Logical" && test.op === "&&") {
      const no = a.label();
      this.branchIfFalse(test.left, no);
      this.branchIfTrue(test.right, target);
      a.bind(no);
      return;
    }
    if (this.sys && test.type === "Binary" && SYS_COMPARE.has(test.op)) {
      this.operands(test.left, test.right);
      a.cmp(Reg.rax, Reg.rcx).jcc(SYS_COMPARE.get(test.op)![0], target);
      return;
    }
    if (!this.sys && test.type === "Binary" && REL_FAST.has(test.op)) {
      const no = a.label();
      this.branchRelIfFalse(test.op, test.left, test.right, no);
      a.jmp(target).bind(no);
      return;
    }
    this.expr(test);
    if (!this.sys) this.truthy();
    a.test(Reg.rax, Reg.rax).jcc(Cond.ne, target);
  }

  /** rax (valor) -> rax (0/1 cru, conforme a regra de truthiness do JS) */
  private truthy(): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    // boolean (tag 0xFFF9): o bit 0 e o valor
    a.mov(Reg.rcx, Reg.rax).shr(Reg.rcx, 48).cmpImm(Reg.rcx, 0xfff9).jcc(Cond.ne, slow);
    a.movImm(Reg.rcx, 1).and(Reg.rax, Reg.rcx).jmp(done);
    a.bind(slow);
    a.mov(Reg.rcx, Reg.rax);
    this.callRt("truthy");
    a.bind(done);
  }

  /** `if (a < b)` & cia: com dois numeros compara direto (ucomisd) e salta, sem criar o boolean nem chamar o runtime */
  private branchRelIfFalse(op: string, left: Expr, right: Expr, target: Label): void {
    const a = this.asm;
    this.operands(left, right);
    const slow = a.label();
    const done = a.label();
    this.numGuard(slow, this.isNumLit(left), this.isNumLit(right));
    a.movqToXmm(0, Reg.rcx).movqToXmm(1, Reg.rdx);
    // NaN => CF=1 (ucomisd): "above"/"above-or-equal" dao falso, entao o salto de "falso" e tomado
    if (op === "<") a.ucomisd(1, 0).jcc(Cond.be, target);
    else if (op === "<=") a.ucomisd(1, 0).jcc(Cond.b, target);
    else if (op === ">") a.ucomisd(0, 1).jcc(Cond.be, target);
    else a.ucomisd(0, 1).jcc(Cond.b, target);
    a.jmp(done);
    a.bind(slow);
    this.callRt(DYN_COMPARE.get(op)!.fn);
    a.test(Reg.rax, Reg.rax).jcc(Cond.e, target);
    a.bind(done);
  }

  private stmt(s: Stmt): void {
    const a = this.asm;
    switch (s.type) {
      case "Empty":
        return;
      case "ExprStmt":
        return this.expr(s.expression);
      case "VarDecl":
        for (const d of s.declarations) {
          if (d.init?.type === "Function") this.functionExpr(d.init, d.init.name ?? d.name);
          else if (d.init) this.expr(d.init);
          else this.implicitReturn();
          this.declareVar(d, Reg.rax);
        }
        return;
      case "Block":
        return this.withScope(() => this.stmts(s.body));
      case "If": {
        const elseL = a.label();
        const endL = a.label();
        this.branchIfFalse(s.test, elseL);
        this.withScope(() => this.stmt(s.consequent));
        if (s.alternate) {
          a.jmp(endL).bind(elseL);
          this.withScope(() => this.stmt(s.alternate!));
          a.bind(endL);
        } else {
          a.bind(elseL);
        }
        return;
      }
      case "Labeled": {
        const b = s.body;
        const isLoop = b.type === "While" || b.type === "DoWhile" || b.type === "For" || b.type === "Switch" || b.type === "Labeled";
        const last = b.type === "Block" ? b.body[b.body.length - 1] : undefined;
        const forLike = last?.type === "Try" ? last.block[0] : last;
        const isForOf = forLike?.type === "For" && b.type === "Block" && b.body[0]?.type === "VarDecl" && b.body[0].declarations[0]!.name.startsWith("__fe");
        if (isLoop || isForOf) {
          this.pendingLabels.push(s.label);
          return this.stmt(b);
        }
        const end = a.label();
        this.loops.push({ brk: end, cont: null, tries: this.tryStack.length, labels: [...this.takeLabels(), s.label], block: true });
        this.stmt(b);
        this.loops.pop();
        a.bind(end);
        return;
      }
      case "DoWhile": {
        const labels = this.takeLabels();
        const top = a.label();
        const cont = a.label();
        const end = a.label();
        a.bind(top);
        this.loops.push({ brk: end, cont, tries: this.tryStack.length, labels });
        this.withScope(() => this.stmt(s.body));
        this.loops.pop();
        a.bind(cont);
        this.expr(s.test);
        if (!this.sys) this.truthy();
        a.test(Reg.rax, Reg.rax).jcc(Cond.ne, top);
        a.bind(end);
        return;
      }
      case "Switch": {
        const labels = this.takeLabels();
        const end = a.label();
        this.expr(s.disc);
        const tmp = `__sw${this.slots}`;
        this.withScope(() => {
          this.hoistScope(s.cases.flatMap((c) => c.body));
          const slot = this.declareLocal(tmp);
          a.storeRbp(this.slotDisp(slot), Reg.rax);
          const bodies = s.cases.map(() => a.label());
          s.cases.forEach((c, i) => {
            if (!c.test) return;
            const next = a.label();
            this.branchIfFalse({ type: "Binary", op: "===", left: { type: "Identifier", name: tmp }, right: c.test }, next);
            a.jmp(bodies[i]!).bind(next);
          });
          const def = s.cases.findIndex((c) => !c.test);
          a.jmp(def >= 0 ? bodies[def]! : end);
          this.loops.push({ brk: end, cont: null, tries: this.tryStack.length, labels });
          s.cases.forEach((c, i) => {
            a.bind(bodies[i]!);
            for (const st of c.body) this.stmt(st);
          });
          this.loops.pop();
        });
        a.bind(end);
        return;
      }
      case "While": {
        const labels = this.takeLabels();
        const top = a.label();
        const test = a.label();
        const end = a.label();
        // teste no fim do laco (um salto a menos por volta)
        a.jmp(test);
        a.bind(top);
        this.loops.push({ brk: end, cont: test, tries: this.tryStack.length, labels });
        this.withScope(() => this.stmt(s.body));
        this.loops.pop();
        a.bind(test);
        this.branchIfTrue(s.test, top);
        a.bind(end);
        return;
      }
      case "For": {
        const labels = this.takeLabels();
        return this.withScope(() => {
          if (s.init?.type === "VarDecl") this.hoistDecls([s.init]);
          if (s.init) this.stmt(s.init);
          const top = a.label();
          const cont = a.label();
          const test = a.label();
          const end = a.label();
          // teste no fim do laco (um salto a menos por volta)
          if (s.test) a.jmp(test);
          a.bind(top);
          this.loops.push({ brk: end, cont, tries: this.tryStack.length, labels });
          this.withScope(() => this.stmt(s.body));
          this.loops.pop();
          a.bind(cont);
          if (s.init?.type === "VarDecl") {
            for (const d of s.init.declarations) if (this.predeclared.has(d)) this.rebox(d.name);
          }
          if (s.update) this.expr(s.update);
          a.bind(test);
          if (s.test) this.branchIfTrue(s.test, top);
          else a.jmp(top);
          a.bind(end);
        });
      }
      case "Break": {
        const loop = this.findLoop(true, s.label);
        this.unwind(loop.tries);
        a.jmp(loop.brk);
        return;
      }
      case "Continue": {
        const loop = this.findLoop(false, s.label);
        this.unwind(loop.tries);
        a.jmp(loop.cont!);
        return;
      }
      case "Return":
        if (this.isMain) throw new CompileError("'return' fora de uma função");
        if (s.argument) this.expr(s.argument);
        else this.implicitReturn();
        this.unwind(0);
        a.jmp(this.retLabel);
        return;
      case "Throw":
        this.expr(s.argument);
        a.mov(Reg.rcx, Reg.rax);
        this.callRt("throw");
        return;
      case "Try":
        return this.tryStmt(s);
      case "FunctionDecl":
        return; // funcoes aninhadas sao criadas na entrada do escopo (hoisting)
    }
  }

  // ---------- expressões ----------
  // ---------- excecoes (try/catch/finally/throw) ----------
  private rtGlobal(name: string): number {
    return this.sym.bss() + this.c.globalOffset(name)!;
  }

  /** campo k (0 = anterior, 1 = rsp, 2 = rbp, 3 = endereco do catch) do registro de handler que comeca no slot `rec` */
  private recDisp(rec: number, k: number): number {
    return this.slotDisp(rec + 3 - k);
  }

  private pushHandler(rec: number, catchL: Label): void {
    const a = this.asm;
    a.leaLabel(Reg.rax, catchL).storeRbp(this.recDisp(rec, 3), Reg.rax);
    a.loadRip(Reg.rax, this.rtGlobal("__rt_eh")).storeRbp(this.recDisp(rec, 0), Reg.rax);
    a.mov(Reg.rax, Reg.rsp).storeRbp(this.recDisp(rec, 1), Reg.rax);
    a.storeRbp(this.recDisp(rec, 2), Reg.rbp);
    a.leaMem(Reg.rax, Reg.rbp, this.recDisp(rec, 0)).storeRip(this.rtGlobal("__rt_eh"), Reg.rax);
    // os registradores de variaveis do chamador: frames abandonados pelo throw nao os restauram, o catch faz isso
    VAR_REGS.forEach((reg, i) => a.storeRbp(this.slotDisp(rec + 4 + i), reg));
  }

  /** no catch: devolve os registradores de variaveis como estavam ao entrar no try */
  private restoreHandlerRegs(rec: number): void {
    VAR_REGS.forEach((reg, i) => this.asm.loadRbp(reg, this.slotDisp(rec + 4 + i)));
  }

  /** tira o handler do topo (so usa rcx, para preservar o valor de retorno em rax) */
  private popHandler(rec: number): void {
    this.asm.loadRbp(Reg.rcx, this.recDisp(rec, 0)).storeRip(this.rtGlobal("__rt_eh"), Reg.rcx);
  }

  private emitFinally(fin: Stmt[]): void {
    this.withScope(() => this.stmts(fin));
  }

  /** Antes de sair (return/break/continue) de blocos try: desempilha os handlers e roda os finally. */
  private unwind(toDepth: number): void {
    const a = this.asm;
    const full = [...this.tryStack];
    for (let i = full.length - 1; i >= toDepth; i--) {
      this.tryStack.length = i; // o finally roda fora do seu proprio try
      const e = full[i]!;
      this.popHandler(e.rec);
      if (e.fin) {
        const tmp = this.slots++;
        a.storeRbp(this.slotDisp(tmp), Reg.rax);
        this.emitFinally(e.fin);
        a.loadRbp(Reg.rax, this.slotDisp(tmp));
      }
    }
    this.tryStack.length = 0;
    this.tryStack.push(...full);
  }

  private tryStmt(s: Extract<Stmt, { type: "Try" }>): void {
    const body = () => this.withScope(() => this.stmts(s.block));
    const guarded = () => (s.handler ? this.tryCatch(s, body) : body());
    if (s.finalizer) this.tryFinally(guarded, s.finalizer);
    else guarded();
  }

  private tryCatch(s: Extract<Stmt, { type: "Try" }>, body: () => void): void {
    const a = this.asm;
    const rec = this.slots;
    this.slots += TRY_SLOTS;
    const catchL = a.label();
    const endL = a.label();
    this.pushHandler(rec, catchL);
    this.tryStack.push({ rec, fin: null });
    body();
    this.tryStack.pop();
    this.popHandler(rec);
    a.jmp(endL);
    a.bind(catchL); // o throw ja tirou o handler e restaurou rsp/rbp
    this.restoreHandlerRegs(rec);
    this.withScope(() => {
      if (s.param) {
        if (this.c.analysis.isCaptured(s)) {
          this.declareBoxed(s.param);
          a.loadRip(Reg.rax, this.rtGlobal("__rt_exc"));
          this.store(s.param);
        } else {
          a.loadRip(Reg.rax, this.rtGlobal("__rt_exc"));
          a.storeRbp(this.slotDisp(this.declareLocal(s.param)), Reg.rax);
        }
      }
      this.stmts(s.handler!);
    });
    a.bind(endL);
  }

  private tryFinally(body: () => void, fin: Stmt[]): void {
    const a = this.asm;
    const rec = this.slots;
    this.slots += TRY_SLOTS;
    const catchL = a.label();
    const endL = a.label();
    this.pushHandler(rec, catchL);
    this.tryStack.push({ rec, fin });
    body();
    this.tryStack.pop();
    this.popHandler(rec);
    this.emitFinally(fin);
    a.jmp(endL);
    a.bind(catchL); // excecao: roda o finally e relanca
    this.restoreHandlerRegs(rec);
    const tmp = this.slots++;
    a.loadRip(Reg.rax, this.rtGlobal("__rt_exc")).storeRbp(this.slotDisp(tmp), Reg.rax);
    this.emitFinally(fin);
    a.loadRbp(Reg.rcx, this.slotDisp(tmp));
    this.callRt("throw");
    a.bind(endL);
  }

  /** texto do que esta sendo chamado, para mensagens como "obj.metodo is not a function" */
  private describe(e: Expr): string {
    if (e.type === "Identifier") return e.name;
    if (e.type === "Member" && !e.computed && e.property.type === "Identifier") return `${this.describe(e.object)}.${e.property.name}`;
    if (e.type === "Call") return `${this.describe(e.callee)}(...)`;
    return "(intermediate value)";
  }

  private unsupported(what: string): never {
    throw new CompileError(`${what} ainda não é suportado pelo compilador nativo`);
  }

  /** rax = valor constante de 64 bits */
  private constant(bits: bigint): void {
    this.asm.movImm(Reg.rax, bits);
  }

  /** rax = valor string apontando para um bloco de dados com [len][UTF-16][NUL] */
  private stringValue(text: string): void {
    this.asm.leaRip(Reg.rax, this.sym.data(this.c.valueStringName(text)));
    this.asm.movImm(Reg.rcx, TAG_STRING).or(Reg.rax, Reg.rcx);
  }

  /** rax (0/1 cru) -> rax (boolean) */
  private boxBool(): void {
    this.asm.movImm(Reg.rcx, TAG_BOOL).or(Reg.rax, Reg.rcx);
  }

  private expr(e: Expr): void {
    const a = this.asm;
    switch (e.type) {
      case "NumberLiteral":
        if (this.sys) {
          if (!/^(0[xX][0-9a-fA-F]+|[0-9]+)$/.test(e.raw)) this.unsupported("Literal decimal no JS de sistema");
          a.movImm(Reg.rax, BigInt(e.raw));
        } else {
          this.constant(f64bits(e.value));
        }
        return;
      case "BooleanLiteral":
        if (this.sys) a.movImm(Reg.rax, e.value ? 1 : 0);
        else this.constant(TAG_BOOL | (e.value ? 1n : 0n));
        return;
      case "NullLiteral":
        if (this.sys) a.zero(Reg.rax);
        else this.constant(TAG_NULL);
        return;
      case "UndefinedLiteral":
        if (this.sys) a.zero(Reg.rax);
        else this.constant(TAG_UNDEFINED);
        return;
      case "StringLiteral":
        return this.stringValue(e.value);
      case "Identifier":
        if (!this.sys && !this.isDeclared(e.name)) {
          if (e.name === "this") return this.constant(TAG_UNDEFINED);
          const top = this.c.lookupFunction(e.name) ?? this.c.lookupFunction(VALUE_ALIASES.get(e.name) ?? "");
          if (top && !top.sys) return this.topFunctionValue(top);
          if (e.name === "NaN") return this.constant(f64bits(NaN));
          if (e.name === "Infinity") return this.constant(f64bits(Infinity));
          if (this.isGlobalProp(e.name)) return this.call({ type: "Identifier", name: "__gget" }, [{ type: "StringLiteral", value: e.name }]);
        }
        return this.load(e.name);
      case "Unary":
        return this.unary(e.op, e.argument);
      case "Binary":
        return this.binary(e.op, e.left, e.right);
      case "Logical":
        return this.logical(e.op, e.left, e.right);
      case "Conditional": {
        const elseL = a.label();
        const end = a.label();
        this.branchIfFalse(e.test, elseL);
        this.expr(e.consequent);
        a.jmp(end).bind(elseL);
        this.expr(e.alternate);
        a.bind(end);
        return;
      }
      case "Assign": {
        if (e.target.type === "Member") return this.assignMember(e.target, e.op, e.value);
        if (e.target.type !== "Identifier") this.unsupported("Atribuição a membros");
        if (this.isGlobalProp(e.target.name)) {
          // nome nao declarado: como no modulo ES do Node, so atribui se ja existir em globalThis (senao ReferenceError)
          const gname = e.target.name;
          const val: Expr = e.op === "=" ? e.value : { type: "Binary", op: e.op.slice(0, -1), left: { type: "Identifier", name: gname }, right: e.value } as Expr;
          return this.call({ type: "Identifier", name: "__gset" }, [{ type: "StringLiteral", value: gname }, val]);
        }
        const name = e.target.name;
        if (e.op !== "=" && this.isSimple(e.value)) {
          // x += simples: sem passar o valor por rax
          if (this.sys) {
            this.loadSimple(e.value, Reg.rcx);
            this.load(name);
            this.sysArith(e.op.slice(0, -1));
          } else {
            this.loadSimple(e.value, Reg.rdx);
            this.load(name, Reg.rcx);
            this.dynArith(e.op.slice(0, -1), false, this.isNumLit(e.value));
          }
          this.store(name);
          return;
        }
        this.expr(e.value);
        if (e.op !== "=") {
          if (this.sys) {
            a.mov(Reg.rcx, Reg.rax);
            this.load(name);
            this.sysArith(e.op.slice(0, -1));
          } else {
            a.mov(Reg.rdx, Reg.rax);
            this.load(name, Reg.rcx);
            this.dynArith(e.op.slice(0, -1));
          }
        }
        this.store(name);
        return;
      }
      case "Update":
        return this.update(e);
      case "Call":
        return this.call(e.callee, e.args);
      case "Member":
        return this.member(e);
      case "ArrayLiteral": {
        if (this.sys) this.unsupported("Arrays no JS de sistema");
        const tmp = this.slots++;
        a.movImm(Reg.rcx, 1).movImm(Reg.rdx, e.elements.length);
        this.callRt("newobj");
        a.storeRbp(this.slotDisp(tmp), Reg.rax);
        for (const el of e.elements) {
          this.expr(el.type === "Spread" ? el.argument : el);
          a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(tmp));
          this.callRt(el.type === "Spread" ? "apushall" : "apush");
        }
        a.loadRbp(Reg.rax, this.slotDisp(tmp));
        return;
      }
      case "ObjectLiteral": {
        if (this.sys) this.unsupported("Objetos no JS de sistema");
        const tmp = this.slots++;
        a.movImm(Reg.rcx, 2).movImm(Reg.rdx, e.properties.length);
        this.callRt("newobj");
        a.storeRbp(this.slotDisp(tmp), Reg.rax);
        // chaves constantes, distintas e que nao parecem indices: o objeto novo so recebe acrescimos (sem procurar duplicatas)
        let fresh = true;
        const seenKeys = new Set<string>();
        for (const prop of e.properties) {
          if (prop.kind === "spread") {
            fresh = false;
            this.expr(prop.value);
            a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(tmp));
            this.callRt("assign");
            continue;
          }
          let keySlot = -1;
          if (prop.computed) {
            this.expr(prop.computed); // [expr]: valor ou simbolo
            keySlot = this.slots++;
            a.storeRbp(this.slotDisp(keySlot), Reg.rax);
          }
          if (prop.value.type === "Function") this.functionExpr(prop.value, prop.value.name ?? prop.key);
          else this.expr(prop.value);
          a.mov(Reg.r8, Reg.rax);
          if (prop.computed) {
            fresh = false;
            a.loadRbp(Reg.rdx, this.slotDisp(keySlot));
          } else {
            this.stringValue(prop.key);
            a.mov(Reg.rdx, Reg.rax);
            if (seenKeys.has(prop.key) || /^[0-9]+$/.test(prop.key) || prop.kind) fresh = false;
            seenKeys.add(prop.key);
          }
          a.loadRbp(Reg.rcx, this.slotDisp(tmp));
          if (prop.kind) {
            a.movImm(Reg.r9, f64bits(prop.kind === "set" ? 1 : 0));
            this.callRt("defacc");
          } else {
            this.callRt(prop.computed ? "osetk" : fresh ? "oapp" : "oset");
          }
        }
        a.loadRbp(Reg.rax, this.slotDisp(tmp));
        return;
      }
      case "Function":
        return this.functionExpr(e, e.name);
      case "New":
        return this.newExpr(e.callee, e.args);
      case "Sequence":
        for (const x of e.exprs) this.expr(x);
        return;
      case "Spread":
        return this.unsupported("Espalhamento (...) fora de chamada, array ou objeto");
    }
  }

  private unary(op: string, arg: Expr): void {
    const a = this.asm;
    // typeof de nome nao declarado: "undefined" em vez de ReferenceError
    if (op === "typeof" && arg.type === "Identifier" && this.isGlobalProp(arg.name)) arg = this.globalMember(arg.name);
    this.expr(arg);
    if (this.sys) {
      if (op === "-") a.neg(Reg.rax);
      else if (op === "!") a.test(Reg.rax, Reg.rax).setRax(Cond.e);
      else if (op === "~") a.not(Reg.rax);
      else if (op !== "+") this.unsupported(`Operador unário '${op}'`);
      return;
    }
    switch (op) {
      case "-": a.mov(Reg.rcx, Reg.rax); return this.callRt("neg");
      case "+": a.mov(Reg.rcx, Reg.rax); return this.callRt("tonum");
      case "~": a.mov(Reg.rcx, Reg.rax); return this.callRt("bnot");
      case "typeof": a.mov(Reg.rcx, Reg.rax); return this.callRt("typeof");
      case "!":
        this.truthy();
        a.test(Reg.rax, Reg.rax).setRax(Cond.e);
        return this.boxBool();
      default:
        this.unsupported(`Operador unário '${op}'`);
    }
  }

  private logical(op: "&&" | "||" | "??", left: Expr, right: Expr): void {
    const a = this.asm;
    const end = a.label();
    this.expr(left);
    if (this.sys) {
      if (op === "??") this.unsupported("Operador '??' no JS de sistema");
      a.test(Reg.rax, Reg.rax).jcc(op === "&&" ? Cond.e : Cond.ne, end);
    } else if (op === "??") {
      const useRight = a.label();
      a.mov(Reg.rcx, Reg.rax).shr(Reg.rcx, 48);
      a.cmpImm(Reg.rcx, 0xfffa).jcc(Cond.e, useRight);
      a.cmpImm(Reg.rcx, 0xfffb).jcc(Cond.ne, end);
      a.bind(useRight);
    } else {
      // testa a truthiness sem perder o valor (o resultado de && / || é o próprio operando)
      this.push(Reg.rax);
      this.truthy();
      a.test(Reg.rax, Reg.rax);
      this.pop(Reg.rax); // pop não altera as flags
      a.jcc(op === "&&" ? Cond.e : Cond.ne, end);
    }
    this.expr(right);
    a.bind(end);
  }

  private update(e: Extract<Expr, { type: "Update" }>): void {
    const a = this.asm;
    if (e.argument.type === "Member" && !this.sys) return this.updateMember(e);
    if (e.argument.type !== "Identifier") this.unsupported("++/-- em membros");
    const name = e.argument.name;
    if (this.sys) {
      this.load(name);
      a.mov(Reg.rcx, Reg.rax).addImm(Reg.rcx, e.op === "++" ? 1 : -1);
      this.store(name, Reg.rcx);
      if (e.prefix) a.mov(Reg.rax, Reg.rcx);
      return;
    }
    // old = tonum(x); novo = old +/- 1
    this.load(name, Reg.rcx);
    const slow = a.label();
    const tail = a.label();
    a.movImm(Reg.rax, TAG_NUMBER_LIMIT);
    a.cmp(Reg.rcx, Reg.rax).jcc(Cond.ae, slow);
    // numero: sem chamadas ao runtime (rcx guarda o valor antigo)
    a.movqToXmm(0, Reg.rcx).movImm(Reg.rax, f64bits(1)).movqToXmm(1, Reg.rax);
    if (e.op === "++") a.addsd(0, 1);
    else a.subsd(0, 1);
    a.movqFromXmm(Reg.rax, 0);
    this.store(name);
    if (!e.prefix) a.mov(Reg.rax, Reg.rcx);
    a.jmp(tail);
    a.bind(slow);
    this.callRt("tonum");
    this.push(Reg.rax);
    a.mov(Reg.rcx, Reg.rax).movImm(Reg.rdx, f64bits(e.op === "++" ? 1 : -1));
    this.callRt("add");
    this.store(name);
    if (e.prefix) {
      this.pop(Reg.rcx); // descarta o valor antigo; o resultado é o novo
    } else {
      this.pop(Reg.rax);
    }
    a.bind(tail);
  }

  private member(e: Extract<Expr, { type: "Member" }>): void {
    if (this.sys) this.unsupported("Acesso a membros no JS de sistema");
    const a = this.asm;
    if (e.computed) {
      // s[i] -> caractere (por enquanto só para strings)
      this.expr(e.object);
      this.push(Reg.rax);
      this.expr(e.property);
      a.mov(Reg.rdx, Reg.rax);
      this.pop(Reg.rcx);
      return this.inlineIndexGet();
    }
    if (e.property.type !== "Identifier") this.unsupported("Acesso a membros");
    const prop = e.property.name;
    if (e.object.type === "Identifier" && !this.isDeclared(e.object.name)) {
      const table = e.object.name === "Math" ? MATH_CONSTANTS : e.object.name === "Number" ? NUMBER_CONSTANTS : null;
      if (table?.has(prop)) return this.constant(f64bits(table.get(prop)!));
    }
    if (prop === "length") {
      this.expr(e.object);
      a.mov(Reg.rcx, Reg.rax);
      return this.inlineLen();
    }
    // o.nome (com cache inline)
    this.expr(e.object);
    a.mov(Reg.rcx, Reg.rax);
    this.icGet(prop);
  }

  /** rcx = valor -> rax = `.length` (arrays e textos inline; o resto vai ao runtime) */
  private inlineLen(): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    const str = a.label();
    const count = a.label();
    a.mov(Reg.rax, Reg.rcx).shr(Reg.rax, 48);
    a.cmpImm(Reg.rax, 0xfffc).jcc(Cond.e, str);
    a.cmpImm(Reg.rax, 0xfffd).jcc(Cond.ne, slow);
    a.mov(Reg.r9, Reg.rcx).shl(Reg.r9, 16).shr(Reg.r9, 16);
    a.loadMem(Reg.r10, Reg.r9, 0).cmpImm(Reg.r10, 1).jcc(Cond.ne, slow);
    a.loadMem(Reg.rax, Reg.r9, 8).jmp(count);
    a.bind(str);
    a.mov(Reg.r9, Reg.rcx).shl(Reg.r9, 16).shr(Reg.r9, 16);
    a.loadMem(Reg.rax, Reg.r9, 0);
    a.bind(count);
    a.cvtsi2sd(0, Reg.rax).movqFromXmm(Reg.rax, 0).jmp(done);
    a.bind(slow);
    this.callRt("len");
    a.bind(done);
  }

  /** o valor string de `text` (ponteiro com tag) em `into`, sem tocar em outros registradores alem de r11 */
  private icKey(text: string, into: Register): void {
    this.asm.leaRip(into, this.sym.data(this.c.valueStringName(text)));
    this.asm.movImm(Reg.r11, TAG_STRING).or(into, Reg.r11);
  }

  /**
   * Guarda dos caches inline de `o.nome`: rcx = valor. Salta para `slow` a menos que seja um objeto comum cuja propriedade
   * de indice `[ic]` tenha exatamente a chave `key`; nesse caso rax = endereco do par [chave][valor].
   * Destroi rax, r9, r10 e r11 (preserva rcx, rdx e r8).
   */
  private icGuard(slow: Label, key: string, ic: number): void {
    const a = this.asm;
    a.mov(Reg.rax, Reg.rcx).shr(Reg.rax, 48).cmpImm(Reg.rax, 0xfffd).jcc(Cond.ne, slow);
    a.mov(Reg.r9, Reg.rcx).shl(Reg.r9, 16).shr(Reg.r9, 16);
    a.loadMem(Reg.r10, Reg.r9, 0).cmpImm(Reg.r10, 2).jcc(Cond.ne, slow);
    a.loadRip(Reg.r10, this.sym.bss() + ic).loadMem(Reg.rax, Reg.r9, 8).cmp(Reg.r10, Reg.rax).jcc(Cond.ae, slow);
    a.shl(Reg.r10, 4).loadMem(Reg.rax, Reg.r9, 24).add(Reg.rax, Reg.r10);
    a.loadMem(Reg.r10, Reg.rax, 0).shl(Reg.r10, 16).shr(Reg.r10, 16);
    a.leaRip(Reg.r9, this.sym.data(this.c.valueStringName(key))).cmp(Reg.r10, Reg.r9).jcc(Cond.ne, slow);
  }

  /** rcx = objeto -> rax = o.key; propriedade propria comum (nem getter nem undefined) le direto da memoria */
  private icGet(key: string): void {
    const a = this.asm;
    const ic = this.c.newIc();
    const slow = a.label();
    const done = a.label();
    this.icGuard(slow, key, ic);
    a.loadMem(Reg.rax, Reg.rax, 8);
    a.mov(Reg.r10, Reg.rax).shr(Reg.r10, 48).cmpImm(Reg.r10, 0xffff).jcc(Cond.e, slow);
    a.cmpImm(Reg.r10, 0xfffa).jcc(Cond.ne, done);
    a.bind(slow);
    this.icKey(key, Reg.rdx);
    a.leaRip(Reg.r8, this.sym.bss() + ic);
    this.callRt("getic");
    a.bind(done);
  }

  /**
   * rcx = objeto -> rax = o.key para a chamada de metodo `o.key(...)`. Dois caches por ponto de chamada: [A] propriedade propria
   * (como `icGet`) e [B] metodo do prototipo direto do objeto (o caso das classes): vale se o objeto nao tem nenhuma chave propria
   * com o mesmo ponteiro ou tamanho que `key` (conservador) e o prototipo tem `key` no indice guardado.
   */
  private icMethod(key: string): void {
    const a = this.asm;
    const icA = this.c.newIc();
    const icB = this.c.newIc();
    const slow = a.label();
    const done = a.label();
    const viaProto = a.label();
    const ownLoop = a.label();
    const protoStep = a.label();
    // objeto comum?
    a.mov(Reg.rax, Reg.rcx).shr(Reg.rax, 48).cmpImm(Reg.rax, 0xfffd).jcc(Cond.ne, slow);
    a.mov(Reg.r9, Reg.rcx).shl(Reg.r9, 16).shr(Reg.r9, 16);
    a.loadMem(Reg.r10, Reg.r9, 0).cmpImm(Reg.r10, 2).jcc(Cond.ne, slow);
    // [A] propriedade propria
    a.loadRip(Reg.r10, this.sym.bss() + icA).loadMem(Reg.rax, Reg.r9, 8).cmp(Reg.r10, Reg.rax).jcc(Cond.ae, viaProto);
    a.shl(Reg.r10, 4).loadMem(Reg.rax, Reg.r9, 24).add(Reg.rax, Reg.r10);
    a.loadMem(Reg.r10, Reg.rax, 0).shl(Reg.r10, 16).shr(Reg.r10, 16);
    a.leaRip(Reg.r8, this.sym.data(this.c.valueStringName(key))).cmp(Reg.r10, Reg.r8).jcc(Cond.ne, viaProto);
    a.loadMem(Reg.rax, Reg.rax, 8);
    a.mov(Reg.r10, Reg.rax).shr(Reg.r10, 48).cmpImm(Reg.r10, 0xffff).jcc(Cond.e, slow);
    a.cmpImm(Reg.r10, 0xfffa).jcc(Cond.ne, done);
    a.jmp(slow);
    // [B] o objeto nao pode ter a chave como propria
    a.bind(viaProto);
    a.leaRip(Reg.r8, this.sym.data(this.c.valueStringName(key))).loadMem(Reg.rdx, Reg.r8, 0);
    a.loadMem(Reg.r10, Reg.r9, 8).loadMem(Reg.r11, Reg.r9, 24);
    a.bind(ownLoop);
    a.test(Reg.r10, Reg.r10).jcc(Cond.e, protoStep);
    a.loadMem(Reg.rax, Reg.r11, 0).shl(Reg.rax, 16).shr(Reg.rax, 16);
    a.cmp(Reg.rax, Reg.r8).jcc(Cond.e, slow);
    a.loadMem(Reg.rax, Reg.rax, 0).cmp(Reg.rax, Reg.rdx).jcc(Cond.e, slow);
    a.addImm(Reg.r11, 16).addImm(Reg.r10, -1).jmp(ownLoop);
    a.bind(protoStep);
    a.loadMem(Reg.r9, Reg.r9, 32).shl(Reg.r9, 16).shr(Reg.r9, 16).test(Reg.r9, Reg.r9).jcc(Cond.e, slow);
    a.loadMem(Reg.r10, Reg.r9, 0).cmpImm(Reg.r10, 2).jcc(Cond.ne, slow);
    a.loadRip(Reg.r10, this.sym.bss() + icB).loadMem(Reg.rax, Reg.r9, 8).cmp(Reg.r10, Reg.rax).jcc(Cond.ae, slow);
    a.shl(Reg.r10, 4).loadMem(Reg.rax, Reg.r9, 24).add(Reg.rax, Reg.r10);
    a.loadMem(Reg.r10, Reg.rax, 0).shl(Reg.r10, 16).shr(Reg.r10, 16).cmp(Reg.r10, Reg.r8).jcc(Cond.ne, slow);
    a.loadMem(Reg.rax, Reg.rax, 8);
    a.mov(Reg.r10, Reg.rax).shr(Reg.r10, 48).cmpImm(Reg.r10, 0xffff).jcc(Cond.e, slow);
    a.cmpImm(Reg.r10, 0xfffa).jcc(Cond.ne, done);
    a.bind(slow);
    this.icKey(key, Reg.rdx);
    a.leaRip(Reg.r8, this.sym.bss() + icA).leaRip(Reg.r9, this.sym.bss() + icB);
    this.callRt("getmic");
    a.bind(done);
  }

  /** rcx = objeto, r8 = valor -> rax = valor; escreve direto numa propriedade propria que ja existe (e nao e setter) */
  private icSet(key: string): void {
    const a = this.asm;
    const ic = this.c.newIc();
    const slow = a.label();
    const done = a.label();
    this.icGuard(slow, key, ic);
    a.loadMem(Reg.r10, Reg.rax, 8).shr(Reg.r10, 48).cmpImm(Reg.r10, 0xffff).jcc(Cond.e, slow);
    a.storeMem(Reg.rax, 8, Reg.r8).mov(Reg.rax, Reg.r8).jmp(done);
    a.bind(slow);
    this.icKey(key, Reg.rdx);
    a.leaRip(Reg.r9, this.sym.bss() + ic);
    this.callRt("setic");
    a.bind(done);
  }

  // ---------- DOM (página nativa) ----------
  private requirePage(what: string): NonNullable<Compiler["page"]> {
    const page = this.c.page;
    if (!page) throw new CompileError(`${what} só funciona em compilação de página (HTML); use: npm run jsc -- pasta/`);
    return page;
  }

  /** Se `e` for `document.getElementById("literal")`, devolve o índice do elemento. */
  private elementOf(e: Expr): number | null {
    if (this.c.page?.dynamic) return null; // DOM de verdade (mini navegador em JS)
    if (
      e.type === "Call" && e.callee.type === "Member" && !e.callee.computed &&
      e.callee.object.type === "Identifier" && e.callee.object.name === "document" &&
      e.callee.property.type === "Identifier" && e.callee.property.name === "getElementById"
    ) {
      const page = this.requirePage("document.getElementById");
      const [id] = e.args;
      if (e.args.length !== 1 || id!.type !== "StringLiteral") {
        this.unsupported("getElementById com argumento que não é um texto literal");
      }
      const idx = page.model.ids.indexOf((id as { value: string }).value);
      if (idx < 0) throw new CompileError(`Elemento #${(id as { value: string }).value} não existe no HTML`);
      return idx;
    }
    return null;
  }

  // ---------- closures e chamadas dinamicas ----------
  /** rax = valor-funcao (closure) de `fn`, capturando as variaveis livres numa tabela de caixas */
  private closureValue(fn: FnInfo, name: string): void {
    const a = this.asm;
    const n = fn.free.length;
    if (n > 0) {
      a.movImm(Reg.rcx, n * 8);
      this.callRt("alloc");
      fn.free.forEach((v, i) => {
        this.cellPointer(v, Reg.rcx);
        a.storeMem(Reg.rax, i * 8, Reg.rcx);
      });
      a.mov(Reg.rdx, Reg.rax);
    } else {
      a.zero(Reg.rdx);
    }
    this.stringValue(name);
    a.mov(Reg.r8, Reg.rax);
    a.leaLabel(Reg.rcx, fn.label);
    a.movImm(Reg.r9, (fn.arrayEntry ? 1 : 0) | (fn.length << 8)); // bit 0: argumentos num array; resto: fn.length
    this.callRt("mkfn");
  }

  /** Valor-funcao unico (guardado numa global) de uma funcao declarada no topo do programa. */
  private topFunctionValue(fn: FnInfo): void {
    const a = this.asm;
    const addr = this.sym.bss() + this.c.globalOffset(`__fv_${fn.name}`)!;
    const done = a.label();
    a.loadRip(Reg.rax, addr).test(Reg.rax, Reg.rax).jcc(Cond.ne, done);
    this.closureValue(fn, fn.display ?? fn.name);
    a.storeRip(addr, Reg.rax);
    a.bind(done);
  }

  private functionExpr(e: Extract<Expr, { type: "Function" }>, name: string | null | undefined): void {
    this.closureValue(this.c.functionFor(e), name ?? "");
  }

  /** O valor em rax e um handler de clique: guarda na tabela de handlers do elemento. */
  private storeHandlerValue(elem: number): void {
    this.asm.storeRip(this.bssAddr(this.c.pageLayout!.handlers + elem * 8), Reg.rax);
  }

  private bssAddr(offset: number): number {
    return this.sym.bss() + this.c.sysBase + offset;
  }

  /**
   * Chama um valor-funcao. Avalia: funcao, this, argumentos (nessa ordem); os 4 primeiros
   * argumentos vao em rcx..r9 (faltantes = undefined), r11 = this, r10 = ambiente.
   */
  private invoke(fnValue: () => void, thisValue: (() => void) | null, args: Expr[], desc = "(intermediate value)"): void {
    const a = this.asm;
    const f = this.slots++;
    const t = this.slots++;
    fnValue();
    a.mov(Reg.rdx, Reg.rax);
    this.stringValue(desc);
    a.mov(Reg.rcx, Reg.rdx).mov(Reg.rdx, Reg.rax);
    this.callRt("fnptrn");
    a.storeRbp(this.slotDisp(f), Reg.rax);
    if (thisValue) thisValue();
    else a.movImm(Reg.rax, TAG_UNDEFINED);
    a.storeRbp(this.slotDisp(t), Reg.rax);
    if (this.needsArray(args)) {
      const arr = this.buildArgs(args);
      a.loadRbp(Reg.rcx, this.slotDisp(f)).loadRbp(Reg.rdx, this.slotDisp(t)).loadRbp(Reg.r8, this.slotDisp(arr));
      this.callRt("callarr");
      return;
    }
    const slots = args.map((arg) => {
      this.expr(arg);
      const s = this.slots++;
      a.storeRbp(this.slotDisp(s), Reg.rax);
      return s;
    });
    this.callRecord(f, t, slots);
  }

  /** chamada com espalhamento (...x) ou mais de 4 argumentos: vai por um array de argumentos */
  private needsArray(args: Expr[]): boolean {
    return args.length > 4 || args.some((x) => x.type === "Spread");
  }

  /** Monta o array de argumentos (aplicando os espalhamentos) e devolve o slot que o guarda. */
  private buildArgs(args: Expr[]): number {
    const a = this.asm;
    const arr = this.slots++;
    a.movImm(Reg.rcx, 1).movImm(Reg.rdx, args.length);
    this.callRt("newobj");
    a.storeRbp(this.slotDisp(arr), Reg.rax);
    for (const arg of args) {
      this.expr(arg.type === "Spread" ? arg.argument : arg);
      a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(arr));
      this.callRt(arg.type === "Spread" ? "apushall" : "apush");
    }
    return arr;
  }

  /**
   * Chama o registro de funcao (ponteiro cru em `f`) com this/argumentos ja guardados em slots.
   * Funcoes com entrada por array (resto ou mais de 4 parametros) recebem os argumentos num array.
   */
  private callRecord(f: number, thisSlot: number | null, argSlots: number[]): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    const enter = (): void => {
      if (thisSlot === null) a.movImm(Reg.r11, TAG_UNDEFINED);
      else a.loadRbp(Reg.r11, this.slotDisp(thisSlot));
      a.loadRbp(Reg.rax, this.slotDisp(f)).loadMem(Reg.r10, Reg.rax, 8).loadMem(Reg.rax, Reg.rax, 0);
      this.emitCall(() => a.callReg(Reg.rax));
    };
    a.loadRbp(Reg.rax, this.slotDisp(f)).loadMem(Reg.rcx, Reg.rax, 56).test(Reg.rcx, Reg.rcx).jcc(Cond.ne, slow);
    argSlots.slice(0, 4).forEach((s, i) => a.loadRbp(ARG_REGS[i]!, this.slotDisp(s)));
    for (let i = argSlots.length; i < 4; i++) a.movImm(ARG_REGS[i]!, TAG_UNDEFINED);
    enter();
    a.jmp(done);
    a.bind(slow);
    const arr = this.slots++;
    a.movImm(Reg.rcx, 1).movImm(Reg.rdx, argSlots.length);
    this.callRt("newobj");
    a.storeRbp(this.slotDisp(arr), Reg.rax);
    for (const s of argSlots) {
      a.loadRbp(Reg.rcx, this.slotDisp(arr)).loadRbp(Reg.rdx, this.slotDisp(s));
      this.callRt("apush");
    }
    a.loadRbp(Reg.rcx, this.slotDisp(arr));
    enter();
    a.bind(done);
  }
  private callValue(callee: Expr, args: Expr[]): void {
    this.invoke(() => this.expr(callee), null, args, this.describe(callee));
  }

  /** obj.metodo(args): funcao propria do objeto, metodo embutido (string/array) ou erro */
  private methodCall(obj: Expr, method: string, args: Expr[]): void {
    const a = this.asm;
    if (method === "concat" && args.length > 1 && !args.some((x) => x.type === "Spread")) {
      // a.concat(x, y) = a.concat(x).concat(y)
      let acc: Expr = obj;
      for (const x of args) acc = { type: "Call", callee: { type: "Member", object: acc, property: { type: "Identifier", name: "concat" }, computed: false }, args: [x] };
      return this.expr(acc);
    }
    // n.toString(radix) e metodos de biblioteca (prelude-lib) vao pelo caminho generico
    const sm = method === "toString" && args.length > 0 ? undefined : STRING_METHODS.get(method);
    const o = this.slots++;
    this.expr(obj);
    a.storeRbp(this.slotDisp(o), Reg.rax);

    if (!sm) {
      // funcao guardada numa propriedade: this = obj
      return this.invoke(
        () => {
          a.loadRbp(Reg.rcx, this.slotDisp(o));
          this.icMethod(method);
        },
        () => a.loadRbp(Reg.rax, this.slotDisp(o)),
        args,
        `${this.describe(obj)}.${method}`,
      );
    }

    if (this.needsArray(args)) {
      // espalhamento ou muitos argumentos: funcao propria via array de argumentos; embutido so push
      const arr = this.buildArgs(args);
      const builtinArr = a.label();
      const doneArr = a.label();
      this.stringValue(method);
      a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o));
      this.callRt("userfn");
      a.test(Reg.rax, Reg.rax).jcc(Cond.e, builtinArr);
      a.mov(Reg.rcx, Reg.rax);
      this.callRt("fnptr");
      a.mov(Reg.rcx, Reg.rax).loadRbp(Reg.rdx, this.slotDisp(o)).loadRbp(Reg.r8, this.slotDisp(arr));
      this.callRt("callarr");
      a.jmp(doneArr);
      a.bind(builtinArr);
      if (method !== "push") this.unsupported(`${method} com espalhamento (...) ou mais de 4 argumentos`);
      a.loadRbp(Reg.rcx, this.slotDisp(o)).loadRbp(Reg.rdx, this.slotDisp(arr));
      this.callRt("apushall");
      a.bind(doneArr);
      return;
    }
    if (method !== "push" && args.length > sm[1]) this.unsupported(`${method} com mais de ${sm[1]} argumento(s)`);
    const tmps = args.map(arg => {
      const t = this.slots++;
      this.expr(arg);
      a.storeRbp(this.slotDisp(t), Reg.rax);
      return t;
    });
    // um objeto comum pode ter uma funcao propria com o mesmo nome do metodo embutido (ex.: pilha.pop())
    const builtin = a.label();
    const done = a.label();
    this.stringValue(method);
    a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o));
    this.callRt("userfn");
    a.test(Reg.rax, Reg.rax).jcc(Cond.e, builtin);
    a.mov(Reg.rcx, Reg.rax);
    this.callRt("fnptr");
    const fslot = this.slots++;
    a.storeRbp(this.slotDisp(fslot), Reg.rax);
    this.callRecord(fslot, o, tmps);
    a.jmp(done);
    a.bind(builtin);
    if (method === "push") {
      // lista.push(a, b, ...): empurra um a um; sem argumentos devolve o tamanho
      a.loadRbp(Reg.rcx, this.slotDisp(o));
      if (tmps.length === 0) this.callRt("len");
      for (const t of tmps) {
        a.loadRbp(Reg.rcx, this.slotDisp(o)).loadRbp(Reg.rdx, this.slotDisp(t));
        this.callRt("apush");
      }
      a.bind(done);
      return;
    }
    a.loadRbp(Reg.rcx, this.slotDisp(o));
    tmps.forEach((t, i) => a.loadRbp(ARG_REGS[i + 1]!, this.slotDisp(t)));
    for (let i = tmps.length; i < sm[1]; i++) a.movImm(ARG_REGS[i + 1]!, TAG_UNDEFINED);
    this.callRt(sm[0]);
    a.bind(done);
  }

  /** new F(args): objeto novo (ligado ao prototype de F) como `this`; se F devolver um objeto, ele vence */
  private newExpr(callee: Expr, args: Expr[]): void {
    const a = this.asm;
    if (callee.type === "Identifier" && callee.name === "Array" && !this.isDeclared("Array") && !this.c.lookupFunction("Array")) {
      return this.call({ type: "Identifier", name: "__newarr" }, args);
    }
    const f = this.slots++;
    const o = this.slots++;
    this.expr(callee);
    a.storeRbp(this.slotDisp(f), Reg.rax);
    a.mov(Reg.rcx, Reg.rax);
    this.callRt("newinst");
    a.storeRbp(this.slotDisp(o), Reg.rax);
    this.invoke(() => a.loadRbp(Reg.rax, this.slotDisp(f)), () => a.loadRbp(Reg.rax, this.slotDisp(o)), args);
    a.mov(Reg.rcx, Reg.rax).loadRbp(Reg.rdx, this.slotDisp(o));
    this.callRt("ctorresult");
  }

  /** super(args) e super.metodo(args): usam o pai guardado na variavel `__sup` da classe e o `this` atual */
  private superCall(method: string | null, args: Expr[]): void {
    const a = this.asm;
    this.invoke(
      () => {
        this.load("__sup");
        if (method === null) return;
        for (const key of ["prototype", method]) {
          this.push(Reg.rax);
          this.stringValue(key);
          a.mov(Reg.rdx, Reg.rax);
          this.pop(Reg.rcx);
          this.callRt("get");
        }
      },
      () => this.load("this"),
      args,
    );
  }
  private assignMember(target: Extract<Expr, { type: "Member" }>, op: string, value: Expr): void {
    const a = this.asm;
    if (this.sys) this.unsupported("Atribuição a membros no JS de sistema");
    if (target.computed || target.property.type !== "Identifier") return this.assignGeneric(target, op, value);
    const prop = target.property.name;

    // document.title = ...
    if (!this.c.page?.dynamic && target.object.type === "Identifier" && target.object.name === "document" && prop === "title") {
      if (op !== "=") this.unsupported(`Operador '${op}' em document.title`);
      this.requirePage("document.title");
      this.expr(value);
      a.mov(Reg.rcx, Reg.rax);
      this.callRt("textptr");
      a.mov(Reg.rcx, Reg.rax);
      this.emitCall(() => a.call(this.c.rt.setTitle));
      this.constant(TAG_UNDEFINED);
      return;
    }

    const elem = this.elementOf(target.object);
    if (elem === null) return this.assignGeneric(target, op, value);
    if (op !== "=") this.unsupported(`Operador '${op}' em propriedades do DOM`);

    if (prop === "textContent" || prop === "innerText") {
      this.expr(value);
      a.mov(Reg.rcx, Reg.rax);
      this.callRt("textptr");
      a.mov(Reg.rdx, Reg.rax);
      a.movImm(Reg.rcx, elem!);
      this.emitCall(() => a.call(this.c.rt.setText));
      this.constant(TAG_UNDEFINED);
      return;
    }
    if (prop === "onclick") {
      this.expr(value);
      this.storeHandlerValue(elem!);
      this.constant(TAG_UNDEFINED);
      return;
    }
    this.unsupported(`Propriedade '${prop}' de elementos`);
  }

  // ---------- operadores binários ----------
  /** rax = chave de uma expressao de membro (o[k] ou o.nome), como valor */
  private memberKey(m: Extract<Expr, { type: "Member" }>): void {
    if (m.computed) this.expr(m.property);
    else if (m.property.type === "Identifier") this.stringValue(m.property.name);
    else this.unsupported("Acesso a membros");
  }

  /** o[k] = v, o.nome = v e compostos (+=, ...). Objeto e chave sao avaliados uma unica vez. */
  private assignGeneric(target: Extract<Expr, { type: "Member" }>, op: string, value: Expr): void {
    const a = this.asm;
    const o = this.slots++;
    if (!target.computed && target.property.type === "Identifier" && target.property.name !== "length") {
      // o.nome = v, o.nome += v: caches inline
      const prop = target.property.name;
      this.expr(target.object);
      a.storeRbp(this.slotDisp(o), Reg.rax);
      if (op === "=") {
        this.expr(value);
      } else {
        a.loadRbp(Reg.rcx, this.slotDisp(o));
        this.icGet(prop);
        this.push(Reg.rax);
        this.expr(value);
        a.mov(Reg.rdx, Reg.rax);
        this.pop(Reg.rcx);
        this.dynArith(op.slice(0, -1));
      }
      a.mov(Reg.r8, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o));
      return this.icSet(prop);
    }
    const k = this.slots++;
    this.expr(target.object);
    a.storeRbp(this.slotDisp(o), Reg.rax);
    this.memberKey(target);
    a.storeRbp(this.slotDisp(k), Reg.rax);
    if (op === "=") {
      this.expr(value);
    } else {
      a.loadRbp(Reg.rcx, this.slotDisp(o)).loadRbp(Reg.rdx, this.slotDisp(k));
      this.inlineIndexGet();
      this.push(Reg.rax);
      this.expr(value);
      a.mov(Reg.rdx, Reg.rax);
      this.pop(Reg.rcx);
      this.dynArith(op.slice(0, -1));
    }
    a.mov(Reg.r8, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o)).loadRbp(Reg.rdx, this.slotDisp(k));
    this.inlineIndexSet();
  }

  /**
   * Guarda comum dos acessos `obj[i]` inline: salta para `slow` se `rcx` nao for um array, se `rdx` nao for um inteiro
   * dentro de [0, length) (ou, com `plain`, se o array for tipado). Termina com rax = indice cru, r9 = cabecalho do array.
   * Destroi r10, xmm0 e xmm1.
   */
  private arrayIndexGuard(slow: Label, plain: boolean): void {
    const a = this.asm;
    a.mov(Reg.rax, Reg.rcx).shr(Reg.rax, 48).cmpImm(Reg.rax, 0xfffd).jcc(Cond.ne, slow);
    a.movImm(Reg.rax, TAG_NUMBER_LIMIT).cmp(Reg.rdx, Reg.rax).jcc(Cond.ae, slow);
    a.mov(Reg.r9, Reg.rcx).shl(Reg.r9, 16).shr(Reg.r9, 16);
    a.loadMem(Reg.r10, Reg.r9, 0).cmpImm(Reg.r10, 1).jcc(Cond.ne, slow);
    if (plain) a.loadMem(Reg.r10, Reg.r9, 40).cmpImm(Reg.r10, 0).jcc(Cond.ne, slow);
    a.movqToXmm(0, Reg.rdx).cvttsd2si(Reg.rax, 0).cvtsi2sd(1, Reg.rax).ucomisd(0, 1);
    a.jcc(Cond.p, slow).jcc(Cond.ne, slow);
    a.loadMem(Reg.r10, Reg.r9, 8).cmp(Reg.rax, Reg.r10).jcc(Cond.ae, slow);
  }

  /** rcx = objeto, rdx = chave -> rax = obj[chave]; array (comum ou tipado) com indice valido le direto da memoria */
  private inlineIndexGet(): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    this.arrayIndexGuard(slow, false);
    a.loadMem(Reg.r10, Reg.r9, 24).shl(Reg.rax, 3).add(Reg.rax, Reg.r10).loadMem(Reg.rax, Reg.rax, 0).jmp(done);
    a.bind(slow);
    this.callRt("get");
    a.bind(done);
  }

  /** rcx = objeto, rdx = chave, r8 = valor -> rax = valor; escreve direto em arrays comuns (nao tipados) com indice valido */
  private inlineIndexSet(): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    const typed = a.label();
    const raw = a.label();
    const f32 = a.label();
    const store = a.label();
    this.arrayIndexGuard(slow, false);
    // rax = endereco do elemento, r10 = codigo do tipo (0 = array comum)
    a.loadMem(Reg.r10, Reg.r9, 40).loadMem(Reg.r9, Reg.r9, 24).shl(Reg.rax, 3).add(Reg.rax, Reg.r9);
    a.test(Reg.r10, Reg.r10).jcc(Cond.ne, typed);
    a.bind(raw);
    a.storeMem(Reg.rax, 0, Reg.r8).mov(Reg.rax, Reg.r8).jmp(done);
    // array tipado com um numero: Float64 grava direto, Float32 arredonda, inteiros truncam e ajustam a largura
    a.bind(typed);
    a.movImm(Reg.r9, TAG_NUMBER_LIMIT).cmp(Reg.r8, Reg.r9).jcc(Cond.ae, slow);
    a.cmpImm(Reg.r10, 9).jcc(Cond.e, raw);
    a.cmpImm(Reg.r10, 8).jcc(Cond.e, f32);
    a.cmpImm(Reg.r10, 3).jcc(Cond.e, slow);
    a.movqToXmm(1, Reg.r8).cvttsd2si(Reg.r11, 1);
    a.movsxd(Reg.r9, Reg.r11).cmp(Reg.r9, Reg.r11).jcc(Cond.ne, slow); // fora do intervalo de 32 bits: o runtime cuida
    const wrap = (tt: number, shift: number, signed: boolean): void => {
      const next = a.label();
      a.cmpImm(Reg.r10, tt).jcc(Cond.ne, next);
      a.shl(Reg.r11, shift);
      if (signed) a.sar(Reg.r11, shift);
      else a.shr(Reg.r11, shift);
      a.jmp(store);
      a.bind(next);
    };
    wrap(1, 56, true);
    wrap(2, 56, false);
    wrap(4, 48, true);
    wrap(5, 48, false);
    wrap(7, 32, false);
    a.bind(store); // Int32 (6) ja esta certo; os outros chegam aqui ajustados
    a.cvtsi2sd(1, Reg.r11).movqFromXmm(Reg.r11, 1).storeMem(Reg.rax, 0, Reg.r11).mov(Reg.rax, Reg.r8).jmp(done);
    a.bind(f32);
    a.movqToXmm(1, Reg.r8).cvtsd2ss(1, 1).cvtss2sd(1, 1).movqFromXmm(Reg.r11, 1).storeMem(Reg.rax, 0, Reg.r11);
    a.mov(Reg.rax, Reg.r8).jmp(done);
    a.bind(slow);
    this.callRt("set");
    a.bind(done);
  }

  /** o[k]++, --o.nome etc. */
  private updateMember(e: Extract<Expr, { type: "Update" }>): void {
    const a = this.asm;
    const m = e.argument as Extract<Expr, { type: "Member" }>;
    const o = this.slots++;
    const k = this.slots++;
    const old = this.slots++;
    if (!m.computed && m.property.type === "Identifier" && m.property.name !== "length") {
      const prop = m.property.name;
      this.expr(m.object);
      a.storeRbp(this.slotDisp(o), Reg.rax);
      a.mov(Reg.rcx, Reg.rax);
      this.icGet(prop);
      a.mov(Reg.rcx, Reg.rax);
      this.callRt("tonum");
      a.storeRbp(this.slotDisp(old), Reg.rax);
      a.mov(Reg.rcx, Reg.rax).movImm(Reg.rdx, f64bits(e.op === "++" ? 1 : -1));
      this.inlineArith("+", "add");
      a.mov(Reg.r8, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o));
      this.icSet(prop);
      if (!e.prefix) a.loadRbp(Reg.rax, this.slotDisp(old));
      return;
    }
    this.expr(m.object);
    a.storeRbp(this.slotDisp(o), Reg.rax);
    this.memberKey(m);
    a.storeRbp(this.slotDisp(k), Reg.rax);
    a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o));
    this.inlineIndexGet();
    a.mov(Reg.rcx, Reg.rax);
    this.callRt("tonum");
    a.storeRbp(this.slotDisp(old), Reg.rax);
    a.mov(Reg.rcx, Reg.rax).movImm(Reg.rdx, f64bits(e.op === "++" ? 1 : -1));
    this.inlineArith("+", "add");
    a.mov(Reg.r8, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o)).loadRbp(Reg.rdx, this.slotDisp(k));
    this.inlineIndexSet();
    if (!e.prefix) a.loadRbp(Reg.rax, this.slotDisp(old));
  }

  private binary(op: string, left: Expr, right: Expr): void {
    this.operands(left, right);
    if (this.sys) this.sysArith(op);
    else this.dynArith(op, this.isNumLit(left), this.isNumLit(right));
  }

  // ---------- operandos simples ----------
  /** literal numerico do JS dinamico: sabidamente um numero (dispensa a checagem de tag) */
  private isNumLit(e: Expr): boolean {
    return !this.sys && e.type === "NumberLiteral";
  }

  /** expressao que se carrega em qualquer registrador sem efeito colateral e sem tocar em outro registrador */
  private isSimple(e: Expr): boolean {
    switch (e.type) {
      case "NumberLiteral":
        return !this.sys || /^(0[xX][0-9a-fA-F]+|[0-9]+)$/.test(e.raw);
      case "BooleanLiteral":
      case "NullLiteral":
      case "UndefinedLiteral":
        return true;
      case "Identifier":
        return this.isDeclared(e.name);
      default:
        return false;
    }
  }

  private loadSimple(e: Expr, into: Register): void {
    const a = this.asm;
    switch (e.type) {
      case "NumberLiteral":
        a.movImm(into, this.sys ? BigInt(e.raw) : f64bits(e.value));
        return;
      case "BooleanLiteral":
        a.movImm(into, this.sys ? (e.value ? 1 : 0) : TAG_BOOL | (e.value ? 1n : 0n));
        return;
      case "NullLiteral":
        if (this.sys) a.zero(into);
        else a.movImm(into, TAG_NULL);
        return;
      case "UndefinedLiteral":
        if (this.sys) a.zero(into);
        else a.movImm(into, TAG_UNDEFINED);
        return;
      case "Identifier":
        this.load(e.name, into);
        return;
      default:
        throw new Error("interno: operando nao simples");
    }
  }

  /** o nome e uma variavel local comum (sem caixa) que nenhuma chamada consegue alterar */
  private isPlainLocal(name: string): boolean {
    const slot = this.findLocal(name);
    return slot !== undefined && !this.boxedSlots.has(slot);
  }

  /** `e` contem alguma atribuicao ou ++/-- ao identificador `name` (fora de funcoes aninhadas, que nao enxergam locais sem caixa)? */
  private assignsTo(e: unknown, name: string): boolean {
    if (e === null || typeof e !== "object") return false;
    if (Array.isArray(e)) return e.some((x) => this.assignsTo(x, name));
    const n = e as { type?: string; target?: { type?: string; name?: string }; argument?: { type?: string; name?: string } };
    if (n.type === "Function") return false;
    if (n.type === "Assign" && n.target?.type === "Identifier" && n.target.name === name) return true;
    if (n.type === "Update" && n.argument?.type === "Identifier" && n.argument.name === name) return true;
    return Object.values(n).some((v) => typeof v === "object" && this.assignsTo(v, name));
  }

  /**
   * Avalia os dois operandos de um operador binario deixando a esquerda em (sys: rax, dyn: rcx) e a direita em (sys: rcx,
   * dyn: rdx), sem a pilha quando um dos lados e simples. A ordem de avaliacao do JS e mantida.
   */
  private operands(left: Expr, right: Expr): void {
    const a = this.asm;
    const lr = this.sys ? Reg.rax : Reg.rcx;
    const rr = this.sys ? Reg.rcx : Reg.rdx;
    if (this.isSimple(right)) {
      if (this.isSimple(left)) {
        this.loadSimple(left, lr);
      } else {
        this.expr(left);
        if (lr !== Reg.rax) a.mov(lr, Reg.rax);
      }
      this.loadSimple(right, rr);
      return;
    }
    const stableLeft = left.type === "NumberLiteral" || (left.type === "Identifier" && this.isSimple(left) && this.isPlainLocal(left.name) && !this.assignsTo(right, left.name));
    if (stableLeft && this.isSimple(left)) {
      this.expr(right);
      a.mov(rr, Reg.rax);
      this.loadSimple(left, lr);
      return;
    }
    this.expr(left);
    this.push(Reg.rax);
    this.expr(right);
    a.mov(rr, Reg.rax);
    this.pop(lr);
  }

  /** dyn: rcx = esquerda, rdx = direita -> rax = resultado (`kl`/`kr`: o lado e sabidamente um numero) */
  private dynArith(op: string, kl = false, kr = false): void {
    const fn = DYN_ARITH.get(op);
    if (fn) {
      if (INLINE_ARITH.has(op)) return this.inlineArith(op, fn, kl, kr);
      if (op === "%") return this.inlineMod(fn, kl, kr);
      if (INLINE_BITWISE.has(op)) return this.inlineBitwise(op, fn, kl, kr);
      return this.callRt(fn);
    }
    const cmp = DYN_COMPARE.get(op);
    if (!cmp) this.unsupported(`Operador '${op}'`);
    this.inlineCompare(op, cmp.fn, kl, kr);
    if (cmp.invert) this.asm.test(Reg.rax, Reg.rax).setRax(Cond.e);
    this.boxBool();
  }

  /** salta para `slow` se um dos operandos (rcx, rdx) nao for numero; deixa o limite das tags em rax */
  private numGuard(slow: Label, kl: boolean, kr: boolean): void {
    if (kl && kr) return;
    const a = this.asm;
    a.movImm(Reg.rax, TAG_NUMBER_LIMIT);
    if (!kl) a.cmp(Reg.rcx, Reg.rax).jcc(Cond.ae, slow);
    if (!kr) a.cmp(Reg.rdx, Reg.rax).jcc(Cond.ae, slow);
  }

  /** rcx = esq, rdx = dir: dois numeros fazem a conta inline (SSE2); qualquer outra coisa chama o runtime */
  private inlineArith(op: string, fn: string, kl = false, kr = false): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    this.numGuard(slow, kl, kr);
    a.movqToXmm(0, Reg.rcx).movqToXmm(1, Reg.rdx);
    if (op === "+") a.addsd(0, 1);
    else if (op === "-") a.subsd(0, 1);
    else if (op === "*") a.mulsd(0, 1);
    else a.divsd(0, 1);
    a.movqFromXmm(Reg.rax, 0);
    if (kl && kr) return;
    a.jmp(done);
    a.bind(slow);
    this.callRt(fn);
    a.bind(done);
  }

  /** `a % b` com a >= 0 e b > 0 inteiros (o caso comum: indices, contadores): idiv; o resto vai ao runtime */
  private inlineMod(fn: string, kl = false, kr = false): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    this.numGuard(slow, kl, kr);
    // bit de sinal ligado (negativos e -0): resultado com sinal, deixa para o runtime
    a.cmpImm(Reg.rcx, 0).jcc(Cond.l, slow);
    a.movqToXmm(0, Reg.rcx).movqToXmm(1, Reg.rdx);
    a.cvttsd2si(Reg.rax, 0).cvtsi2sd(2, Reg.rax).ucomisd(0, 2);
    a.jcc(Cond.p, slow).jcc(Cond.ne, slow);
    a.cvttsd2si(Reg.r8, 1).cvtsi2sd(2, Reg.r8).ucomisd(1, 2);
    a.jcc(Cond.p, slow).jcc(Cond.ne, slow);
    a.cmpImm(Reg.r8, 0).jcc(Cond.le, slow);
    a.cqo().idiv(Reg.r8);
    a.cvtsi2sd(0, Reg.rdx).movqFromXmm(Reg.rax, 0).jmp(done);
    a.bind(slow);
    this.callRt(fn);
    a.bind(done);
  }

  /** & | ^ << >> >>> entre dois numeros: converte para inteiro (truncando), opera e volta para double */
  private inlineBitwise(op: string, fn: string, kl = false, kr = false): void {
    const a = this.asm;
    const slow = a.label();
    const done = a.label();
    const sx = () => a.shl(Reg.rax, 32).sar(Reg.rax, 32);
    this.numGuard(slow, kl, kr);
    a.movqToXmm(0, Reg.rcx).movqToXmm(1, Reg.rdx);
    a.cvttsd2si(Reg.rax, 0).cvttsd2si(Reg.r8, 1);
    if (op === "&") a.and(Reg.rax, Reg.r8), sx();
    else if (op === "|") a.or(Reg.rax, Reg.r8), sx();
    else if (op === "^") a.xor(Reg.rax, Reg.r8), sx();
    else {
      a.mov(Reg.rcx, Reg.r8).movImm(Reg.r8, 31).and(Reg.rcx, Reg.r8);
      if (op === "<<") a.shlCl(Reg.rax), sx();
      else if (op === ">>") sx(), a.sarCl(Reg.rax);
      else a.shl(Reg.rax, 32).shr(Reg.rax, 32).shrCl(Reg.rax);
    }
    a.cvtsi2sd(0, Reg.rax).movqFromXmm(Reg.rax, 0).jmp(done);
    a.bind(slow);
    this.callRt(fn);
    a.bind(done);
  }

  /** rcx = esq, rdx = dir -> rax = 0/1 cru (antes da inversao/boxing feitos por quem chama) */
  private inlineCompare(op: string, fn: string, kl = false, kr = false): void {
    const a = this.asm;
    if (!REL_FAST.has(op) && op !== "===" && op !== "!==" && op !== "==" && op !== "!=") return this.callRt(fn);
    const slow = a.label();
    const done = a.label();
    this.numGuard(slow, kl, kr);
    a.movqToXmm(0, Reg.rcx).movqToXmm(1, Reg.rdx);
    if (op === "<") a.ucomisd(1, 0).setRax(Cond.a);
    else if (op === "<=") a.ucomisd(1, 0).setRax(Cond.ae);
    else if (op === ">") a.ucomisd(0, 1).setRax(Cond.a);
    else if (op === ">=") a.ucomisd(0, 1).setRax(Cond.ae);
    else {
      // ==, !=, ===, !== entre dois numeros: igualdade de double (NaN nunca e igual)
      const unordered = a.label();
      a.ucomisd(0, 1).jcc(Cond.p, unordered);
      a.setRax(Cond.e).jmp(done);
      a.bind(unordered).zero(Reg.rax);
    }
    a.jmp(done);
    a.bind(slow);
    this.callRt(fn);
    a.bind(done);
  }

  /** sys: rax = esquerda, rcx = direita -> rax = resultado (inteiros de 64 bits) */
  private sysArith(op: string): void {
    const a = this.asm;
    const cmp = (cc: Condition) => a.cmp(Reg.rax, Reg.rcx).setRax(cc);
    switch (op) {
      case "+": a.add(Reg.rax, Reg.rcx); return;
      case "-": a.sub(Reg.rax, Reg.rcx); return;
      case "*": a.imul(Reg.rax, Reg.rcx); return;
      case "/": a.cqo().idiv(Reg.rcx); return;
      case "%": a.cqo().idiv(Reg.rcx).mov(Reg.rax, Reg.rdx); return;
      case "&": a.and(Reg.rax, Reg.rcx); return;
      case "|": a.or(Reg.rax, Reg.rcx); return;
      case "^": a.xor(Reg.rax, Reg.rcx); return;
      case "<<": a.shlCl(Reg.rax); return;
      case ">>": a.sarCl(Reg.rax); return;
      case ">>>": a.shrCl(Reg.rax); return;
      case "==": case "===": cmp(Cond.e); return;
      case "!=": case "!==": cmp(Cond.ne); return;
      case "<": cmp(Cond.l); return;
      case "<=": cmp(Cond.le); return;
      case ">": cmp(Cond.g); return;
      case ">=": cmp(Cond.ge); return;
      default: this.unsupported(`Operador '${op}'`);
    }
  }

  // ---------- chamadas ----------
  /**
   * Avalia `args`, coloca os `arity` primeiros em rcx, rdx, r8, r9 (faltantes viram `undefined`,
   * excedentes são avaliados e descartados) e chama `target`.
   */
  private callWithArgs(args: Expr[], arity: number, undef: boolean, target: () => void): void {
    for (const arg of args) {
      this.expr(arg);
      this.push(Reg.rax);
    }
    for (let i = args.length - 1; i >= 0; i--) this.pop(i < arity ? ARG_REGS[i]! : Reg.rax);
    if (undef) {
      for (let i = args.length; i < arity; i++) this.asm.movImm(ARG_REGS[i]!, TAG_UNDEFINED);
    }
    this.emitCall(target);
  }

  private callRtWithArgs(name: string, args: Expr[], arity: number): void {
    this.callWithArgs(args, arity, true, () => this.asm.call(this.c.rtLabel(name)));
  }

  private call(callee: Expr, args: Expr[]): void {
    const a = this.asm;
    if (this.sys) return this.sysCall(callee, args);

    if (callee.type === "Identifier" && callee.name === "super") return this.superCall(null, args);
    if (callee.type === "Member" && !callee.computed && callee.property.type === "Identifier") {
      const method = callee.property.name;
      if (callee.object.type === "Identifier" && callee.object.name === "super") return this.superCall(method, args);
      const obj = callee.object;
      const objName = obj.type === "Identifier" && !this.isDeclared(obj.name) && obj.name !== "NaN" && obj.name !== "Infinity" && !this.c.lookupFunction(obj.name) ? obj.name : null;

      // console.info/debug = log (stdout); console.error/warn/trace escrevem em stderr
      if (objName === "console" && (method === "info" || method === "debug")) {
        return this.call({ ...callee, property: { type: "Identifier", name: "log" } }, args);
      }
      if (objName === "console" && (method === "error" || method === "warn" || method === "trace")) {
        const arr = this.buildArgs(args);
        a.loadRbp(Reg.rcx, this.slotDisp(arr));
        this.callRt("logerr");
        return;
      }
      // console.log(a, b, ...)
      if (objName === "console" && method === "log" && args.some((x) => x.type === "Spread")) {
        const arr = this.buildArgs(args);
        a.loadRbp(Reg.rcx, this.slotDisp(arr));
        this.callRt("logarr");
        return;
      }
      if (objName === "console" && method === "log") {
        if (args.length === 0) {
          this.stringValue("");
        } else {
          // todos os argumentos sao avaliados antes de formatar o primeiro (como no JS)
          const vals = args.length > 1 ? args.map((arg) => {
            const t = this.slots++;
            this.expr(arg);
            a.storeRbp(this.slotDisp(t), Reg.rax);
            return t;
          }) : [];
          args.forEach((arg, i) => {
            if (i > 0) this.push(Reg.rax);
            if (vals.length > 0) a.loadRbp(Reg.rax, this.slotDisp(vals[i]!));
            else this.expr(arg);
            a.mov(Reg.rcx, Reg.rax);
            this.callRt("fmt");
            if (i > 0) {
              a.mov(Reg.rdx, Reg.rax);
              this.pop(Reg.rcx);
              this.callRt("catsp");
            }
          });
        }
        a.mov(Reg.rcx, Reg.rax);
        this.callRt("print");
        this.constant(TAG_UNDEFINED);
        return;
      }

      if (objName === "process" && method === "nextTick") return this.call({ type: "Identifier", name: "__nextTick" }, args);

      // Object.keys(o), Array.isArray(x), ...
      if (objName === "String" && method === "fromCharCode" && args.length > 1 && !args.some((x) => x.type === "Spread")) {
        // String.fromCharCode(a, b, ...): uma chamada por codigo, concatenadas
        const one = (x: Expr): Expr => ({ type: "Call", callee: { type: "Member", object: callee.object, property: callee.property, computed: false }, args: [x] });
        let sum: Expr = one(args[0]!);
        for (const x of args.slice(1)) sum = { type: "Binary", op: "+", left: sum, right: one(x) };
        return this.expr(sum);
      }
      const jsStatic = objName ? STATIC_JS.get(`${objName}.${method}`) : undefined;
      if (jsStatic) return this.call({ type: "Identifier", name: jsStatic }, args);
      const staticFn = objName ? STATIC_FUNCTIONS.get(`${objName}.${method}`) : undefined;
      if (staticFn) return this.callRtWithArgs(staticFn[0], args, staticFn[1]);

      if (objName === "Object" && method === "assign" && args.length >= 1) {
        const t = this.slots++;
        this.expr(args[0]!);
        a.storeRbp(this.slotDisp(t), Reg.rax);
        for (const src of args.slice(1)) {
          this.expr(src);
          a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(t));
          this.callRt("assign");
        }
        a.loadRbp(Reg.rax, this.slotDisp(t));
        return;
      }

      // Math.xxx(...)
      if (objName === "Math") {
        if ((method === "min" || method === "max") && args.some((x) => x.type === "Spread")) {
          const arr = this.buildArgs(args);
          a.loadRbp(Reg.rcx, this.slotDisp(arr)).movImm(Reg.rdx, method === "max" ? 1 : 0);
          return this.callRt("mmarr");
        }
        if (method === "min" || method === "max") return this.minMax(method, args);
        const entry = MATH_FUNCTIONS.get(method);
        if (!entry) this.unsupported(`Math.${method}`);
        if (args.length === 1 && args[0]!.type !== "Spread" && ["floor", "ceil", "trunc", "sqrt", "abs"].includes(method)) {
          return this.inlineMath1(method, entry[0], args[0]!);
        }
        return this.callRtWithArgs(entry[0], args, entry[1]);
      }

      // document.getElementById("id").addEventListener("click", funcao)
      if (method === "addEventListener") {
        const elem = this.elementOf(obj);
        if (elem !== null) {
          const [type, handler] = args;
          if (args.length !== 2 || type!.type !== "StringLiteral" || type!.value !== "click") {
            this.unsupported('addEventListener com outro evento que nao seja "click"');
          }
          this.expr(handler!);
          this.storeHandlerValue(elem);
          this.constant(TAG_UNDEFINED);
          return;
        }
      }

      // métodos de string: obj.metodo(args)
      if (objName === null) return this.methodCall(obj, method, args);
      this.unsupported(`Chamada de metodo '${method}'`);
    }

    if (callee.type === "Member" && callee.computed) {
      // o[chave](args): this = o
      const o = this.slots++;
      return this.invoke(
        () => {
          this.expr(callee.object);
          a.storeRbp(this.slotDisp(o), Reg.rax);
          this.expr(callee.property);
          a.mov(Reg.rdx, Reg.rax).loadRbp(Reg.rcx, this.slotDisp(o));
          this.callRt("get");
        },
        () => a.loadRbp(Reg.rax, this.slotDisp(o)),
        args,
        this.describe(callee),
      );
    }
    if (callee.type !== "Identifier" || this.isDeclared(callee.name)) return this.callValue(callee, args);
    const fn = this.c.lookupFunction(callee.name);
    if (!fn && callee.name === "Array") return this.call({ type: "Identifier", name: "__newarr" }, args);
    if (fn && !fn.sys) {
      if (fn.arrayEntry || args.some((x) => x.type === "Spread")) {
        return this.invoke(() => this.topFunctionValue(fn), null, args, fn.display ?? fn.name);
      }
      return this.callWithArgs(args, fn.params.length, true, () => {
        a.movImm(Reg.r11, TAG_UNDEFINED); // this
        a.call(fn.label);
      });
    }
    const builtin = GLOBAL_FUNCTIONS.get(callee.name);
    if (builtin) return this.callRtWithArgs(builtin[0], args, builtin[1]);
    if (this.isGlobalProp(callee.name)) {
      return this.callValue({ type: "Call", callee: { type: "Identifier", name: "__gget" }, args: [{ type: "StringLiteral", value: callee.name }] }, args);
    }
    throw new CompileError(`Função não declarada: ${callee.name}`);
  }

  /** Math.floor/ceil/trunc/sqrt/abs de um numero direto no SSE; outro tipo de valor vai ao runtime (`fn`) */
  private inlineMath1(method: string, fn: string, arg: Expr): void {
    const a = this.asm;
    this.expr(arg);
    a.mov(Reg.rcx, Reg.rax);
    const known = this.isNumLit(arg);
    const slow = a.label();
    const done = a.label();
    if (!known) a.movImm(Reg.rax, TAG_NUMBER_LIMIT).cmp(Reg.rcx, Reg.rax).jcc(Cond.ae, slow);
    if (method === "abs") {
      a.mov(Reg.rax, Reg.rcx).shl(Reg.rax, 1).shr(Reg.rax, 1);
    } else {
      a.movqToXmm(0, Reg.rcx);
      if (method === "sqrt") a.sqrtsd(0, 0);
      else a.roundsd(0, 0, method === "floor" ? 9 : method === "ceil" ? 10 : 11);
      a.movqFromXmm(Reg.rax, 0);
    }
    if (known) return;
    a.jmp(done);
    a.bind(slow);
    this.callRt(fn);
    a.bind(done);
  }

  private minMax(kind: "min" | "max", args: Expr[]): void {
    const a = this.asm;
    if (args.length === 0) return this.constant(f64bits(kind === "min" ? Infinity : -Infinity));
    this.expr(args[0]!);
    for (let i = 1; i < args.length; i++) {
      this.push(Reg.rax);
      this.expr(args[i]!);
      a.mov(Reg.rdx, Reg.rax);
      this.pop(Reg.rcx);
      this.callRt(kind === "min" ? "min2" : "max2");
    }
    // um único argumento: ainda precisa virar número
    if (args.length === 1) {
      a.mov(Reg.rcx, Reg.rax);
      this.callRt("tonum");
    }
  }

  // ---------- JS de sistema ----------
  private sysCall(callee: Expr, args: Expr[]): void {
    const a = this.asm;
    if (callee.type !== "Identifier") this.unsupported("Chamada de função que não é um nome simples");
    const name = callee.name;

    const loads: Record<string, 8 | 16 | 32 | 64> = { ld8: 8, ld16: 16, ld32: 32, ld64: 64 };
    if (name in loads) {
      this.argc(name, args, 1);
      this.expr(args[0]!);
      const bits = loads[name]!;
      if (bits === 64) a.loadMem(Reg.rax, Reg.rax, 0);
      else a.loadMemZx(Reg.rax, Reg.rax, 0, bits);
      return;
    }
    const stores: Record<string, 8 | 16 | 32 | 64> = { st8: 8, st16: 16, st32: 32, st64: 64 };
    if (name in stores) {
      this.argc(name, args, 2);
      this.expr(args[0]!);
      this.push(Reg.rax);
      this.expr(args[1]!);
      this.pop(Reg.rcx);
      const bits = stores[name]!;
      if (bits === 64) a.storeMem(Reg.rcx, 0, Reg.rax);
      else a.storeMemN(Reg.rcx, 0, Reg.rax, bits);
      return;
    }
    if (name === "imp" || name === "impx" || name === "impd" || name === "impp") return this.importCall(name, args);
    if (name === "throwto") {
      // throwto(registro): restaura rsp/rbp do try e salta para o catch (ver __rt_throw)
      this.argc(name, args, 1);
      this.expr(args[0]!);
      a.loadMem(Reg.rcx, Reg.rax, 24).loadMem(Reg.rbp, Reg.rax, 16).loadMem(Reg.rsp, Reg.rax, 8).jmpReg(Reg.rcx);
      return;
    }
    if (name === "saveregs") {
      // saveregs(): poe os registradores de variaveis na pilha (o coletor varre a pilha) e fica la ate a funcao retornar
      this.argc(name, args, 0);
      for (const reg of VAR_REGS) this.push(reg);
      this.push(Reg.rax); // completa 8 palavras: o alinhamento da pilha nao muda
      return;
    }
    if (name === "getsp" || name === "getbp") {
      this.argc(name, args, 0);
      a.mov(Reg.rax, name === "getsp" ? Reg.rsp : Reg.rbp);
      return;
    }
    if (name === "bssbase") {
      this.argc(name, args, 0);
      a.leaRip(Reg.rax, this.sym.bss());
      return;
    }
    if (name === "pgbase") {
      // area de memoria do runtime de pagina (logo apos as globais do JS)
      this.argc(name, args, 0);
      a.leaRip(Reg.rax, this.sym.bss() + this.c.sysBase);
      return;
    }
    if (name === "bsssize" || name === "gcconst") {
      this.argc(name, args, 0);
      a.movImm(Reg.rax, name === "bsssize" ? this.c.bssBytes : this.c.options.gcThreshold ?? 0);
      return;
    }
    if (name === "swapctx") {
      // swapctx(de, para): guarda rsp/rbp/retorno em de[0] e continua a execucao da pilha guardada em para[0]
      this.argc(name, args, 2);
      this.expr(args[0]!);
      this.push(Reg.rax);
      this.expr(args[1]!);
      a.mov(Reg.rdx, Reg.rax);
      this.pop(Reg.rcx);
      const resume = a.label();
      // os registradores de variaveis pertencem a pilha que sai: ficam nela e voltam quando ela for retomada
      for (const reg of VAR_REGS) a.push(reg);
      a.leaLabel(Reg.rax, resume).push(Reg.rax).push(Reg.rbp);
      a.storeMem(Reg.rcx, 0, Reg.rsp).loadMem(Reg.rsp, Reg.rdx, 0);
      a.pop(Reg.rbp).ret();
      a.bind(resume);
      for (const reg of [...VAR_REGS].reverse()) a.pop(reg);
      a.zero(Reg.rax);
      return;
    }
    if (name === "codeaddr") {
      // codeaddr(funcao): endereco do codigo de uma funcao do runtime
      const target = args[0];
      if (args.length !== 1 || !target || target.type !== "Identifier") throw new CompileError("codeaddr espera o nome de uma funcao");
      const fn = this.c.lookupFunction(target.name);
      if (!fn) throw new CompileError(`Função não declarada: ${target.name}`);
      a.leaLabel(Reg.rax, fn.label);
      return;
    }
    if (name === "callraw") {
      // callraw(fp, this, a0..a3): chama o codigo sem checar a entrada por array (rcx = a0)
      if (args.length < 2 || args.length > 6) throw new CompileError("callraw espera de 2 a 6 argumentos");
      const slots = args.map((arg) => {
        this.expr(arg);
        const s = this.slots++;
        a.storeRbp(this.slotDisp(s), Reg.rax);
        return s;
      });
      slots.slice(2).forEach((s, i) => a.loadRbp(ARG_REGS[i]!, this.slotDisp(s)));
      for (let i = slots.length - 2; i < 4; i++) a.movImm(ARG_REGS[i]!, TAG_UNDEFINED);
      a.loadRbp(Reg.r11, this.slotDisp(slots[1]!)).loadRbp(Reg.rax, this.slotDisp(slots[0]!));
      a.loadMem(Reg.r10, Reg.rax, 8).loadMem(Reg.rax, Reg.rax, 0);
      this.emitCall(() => a.callReg(Reg.rax));
      return;
    }
    if (name === "callp" || name === "callt") {
      // callp(fp, a0..a3) / callt(fp, this, a0..a3): chama o codigo de um valor-funcao (r10 = ambiente, r11 = this)
      const withThis = name === "callt";
      const skip = withThis ? 2 : 1;
      if (args.length < skip || args.length > skip + 4) throw new CompileError(`${name} espera de ${skip} a ${skip + 4} argumentos`);
      const slots = args.map((arg) => {
        this.expr(arg);
        const s = this.slots++;
        a.storeRbp(this.slotDisp(s), Reg.rax);
        return s;
      });
      this.callRecord(slots[0]!, withThis ? slots[1]! : null, slots.slice(skip));
      return;
    }
    const farith: Record<string, (x: number, y: number) => X64Assembler> = {
      fadd: (x, y) => a.addsd(x, y),
      fsub: (x, y) => a.subsd(x, y),
      fmul: (x, y) => a.mulsd(x, y),
      fdiv: (x, y) => a.divsd(x, y),
    };
    const fcmp: Record<string, "lt" | "le" | "eq"> = { flt: "lt", fle: "le", feq: "eq" };
    if (name in farith || name in fcmp) {
      this.argc(name, args, 2);
      this.expr(args[0]!);
      this.push(Reg.rax);
      this.expr(args[1]!);
      a.mov(Reg.rcx, Reg.rax);
      this.pop(Reg.rax);
      a.movqToXmm(0, Reg.rax).movqToXmm(1, Reg.rcx); // xmm0 = a, xmm1 = b
      const arith = farith[name];
      if (arith) {
        arith(0, 1);
        a.movqFromXmm(Reg.rax, 0);
        return;
      }
      const kind = fcmp[name]!;
      if (kind === "eq") {
        const unordered = a.label();
        const end = a.label();
        a.ucomisd(0, 1).jcc(Cond.p, unordered);
        a.setRax(Cond.e).jmp(end);
        a.bind(unordered).zero(Reg.rax);
        a.bind(end);
      } else {
        a.ucomisd(1, 0); // flags de (b ? a); NaN => CF=1, então "above" dá falso
        a.setRax(kind === "lt" ? Cond.a : Cond.ae);
      }
      return;
    }
    if (name === "i2f") {
      this.argc(name, args, 1);
      this.expr(args[0]!);
      a.cvtsi2sd(0, Reg.rax).movqFromXmm(Reg.rax, 0);
      return;
    }
    if (name === "f2i") {
      this.argc(name, args, 1);
      this.expr(args[0]!);
      a.movqToXmm(0, Reg.rax).cvttsd2si(Reg.rax, 0);
      return;
    }

    const fn = this.c.lookupFunction(name);
    if (!fn) throw new CompileError(`Função não declarada: ${name}`);
    if (args.length !== fn.params.length) {
      throw new CompileError(`'${fn.name}' espera ${fn.params.length} argumento(s), recebeu ${args.length}`);
    }
    this.callWithArgs(args, fn.params.length, false, () => a.call(fn.label));
  }

  private argc(name: string, args: Expr[], n: number): void {
    if (args.length !== n) throw new CompileError(`${name} espera ${n} argumento(s)`);
  }

  /** imp("Funcao", ...): chama uma função de DLL com até 8 argumentos inteiros. */
  private importCall(kind: "imp" | "impx" | "impd" | "impp", args: Expr[]): void {
    const a = this.asm;
    const [nameArg, ...rest] = args;
    // impp(ponteiro, ...): o primeiro argumento e o ENDERECO da funcao (ex.: o que wglGetProcAddress devolve)
    const byPointer = kind === "impp";
    if (!nameArg || (!byPointer && nameArg.type !== "StringLiteral")) {
      throw new CompileError(`${kind}: o primeiro argumento deve ser o nome da fun��o (texto literal)`);
    }
    let pointerSlot = -1;
    if (byPointer) {
      this.expr(nameArg);
      pointerSlot = this.slots++;
      a.storeRbp(this.slotDisp(pointerSlot), Reg.rax);
    }
    if (rest.length > 14) throw new CompileError(`${kind}: no m�ximo 14 argumentos`);
    if (nameArg.type === "StringLiteral" && !byPointer) this.c.useImport(nameArg.value);

    // cada argumento vai para um slot temporário do frame (a área de saída só existe no `call`)
    const temps = rest.map((arg) => {
      this.expr(arg);
      const slot = this.slots++;
      a.storeRbp(this.slotDisp(slot), Reg.rax);
      return slot;
    });
    const extra = Math.max(0, rest.length - 4);
    const total = 32 + 8 * extra + ((extra + this.depth) % 2 === 1 ? 8 : 0);
    a.subRsp(total);
    temps.forEach((slot, i) => {
      if (i < 4) return;
      a.loadRbp(Reg.rax, this.slotDisp(slot));
      a.storeMem(Reg.rsp, 32 + 8 * (i - 4), Reg.rax);
    });
    temps.slice(0, 4).forEach((slot, i) => a.loadRbp(ARG_REGS[i]!, this.slotDisp(slot)));
    if (kind === "impx" || kind === "impd") temps.slice(0, 4).forEach((_, i) => a.movqToXmm(i, ARG_REGS[i]!));
    if (byPointer) {
      a.loadRbp(Reg.rax, this.slotDisp(pointerSlot));
      a.callReg(Reg.rax);
    } else if (nameArg.type === "StringLiteral") a.callRip(this.sym.iat(nameArg.value));
    a.addRsp(total);
    if (kind === "impd") a.movqFromXmm(Reg.rax, 0);
  }
}
