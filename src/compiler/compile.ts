import type { Expr, Program, Stmt } from "../js/ast";
import { analyze, type Analysis } from "./scope";
import { parse } from "../js/parser";
import { groupImports } from "../native/imports";
import { buildPE, type Symbols } from "../native/pe";
import { Label, Reg, X64Assembler } from "../native/x64";
import { RUNTIME_SOURCE } from "../runtime/rt";
import { CompileError } from "./errors";
import { withPrelude } from "./prelude";
import { FnGen } from "./fngen";
import { fsHost, hasModuleItems, linkModules } from "./modules";
import { loadPage, resolveEntry, type LoadedPage } from "./page";
import {
  PAGE_IMPORT_NAMES, dynamicBss, emitPageRuntime, pageBss, pageData, type PageBss, type PageLabels,
} from "./page-runtime";
import { RT_AUDIO_SOURCE } from "../runtime/rt-audio";
import { RT_GL_SOURCE } from "../runtime/rt-gl";
import { RT_PAGE_SOURCE } from "../runtime/rt-page";

export { CompileError };

/**
 * Compilador JS -> x86-64 (Windows).
 *
 * O código do usuário usa valores dinâmicos (NaN-boxing): números (double), booleanos,
 * null, undefined e strings. Os operadores chamam funções do runtime (src/runtime/rt.ts),
 * que é escrito em JS "de sistema" e compilado junto, pelo mesmo compilador.
 *
 * Suportado: variáveis, operadores aritméticos/lógicos/comparação/bit a bit, template literals,
 * if, while, for, break/continue, funções (até 4 parâmetros, com recursão), métodos de string,
 * Math, parseInt/parseFloat/Number/String/Boolean/isNaN e console.log com qualquer valor.
 * Ainda não: objetos, arrays, closures.
 */

export interface FnInfo {
  name: string;
  /** nome visível (`fn.name`) quando o binding foi renomeado na ligação de módulos */
  display?: string;
  params: string[];
  /** parametro de resto (...nome), se houver */
  rest: string | null;
  /** recebe os argumentos num array (rcx) em vez de registradores: resto ou mais de 4 parametros */
  arrayEntry: boolean;
  /** `fn.length` */
  length: number;
  body: Stmt[];
  label: Label;
  /** função do runtime (JS de sistema, valores crus) */
  sys: boolean;
  /** nó do AST (chave da análise de escopo) */
  node?: object;
  arrow?: boolean;
  /** variáveis de funções externas usadas (capturadas), na ordem do ambiente */
  free: string[];
}

/** Opcoes de compilacao (para testes e depuracao). */
export interface CompileOptions {
  /** coletor de lixo: bytes alocados entre coletas (padrao 8 MB; valores pequenos estressam o coletor) */
  gcThreshold?: number;
}

export function compile(source: string, options: CompileOptions = {}): Uint8Array {
  let program = parse(source);
  // `import`/`export` em um texto solto: só `export` (ou nada a importar) faz sentido; `import` falha com erro claro
  if (hasModuleItems(program)) program = linkModules([{ path: "main.js", source }], { read: () => null }).program;
  return new Compiler(program, undefined, options).build();
}

/** Compila um arquivo JS e tudo que ele importa (`import`/`export`) para um executável de console. */
export function compileFile(path: string, options: CompileOptions = {}): Uint8Array {
  return new Compiler(linkModules([{ path }], fsHost).program, undefined, options).build();
}

export interface PageBuild {
  exe: Uint8Array;
  warnings: string[];
}

/** Compila uma página (pasta com index.html, ou um .html) para um app nativo. */
export function compilePage(path: string): PageBuild {
  return compileLoadedPage(loadPage(resolveEntry(path)));
}

export function compileLoadedPage(page: LoadedPage, options: CompileOptions = {}): PageBuild {
  const exe = new Compiler(page.program ?? parse(page.js), page, options).build();
  return { exe, warnings: page.model.warnings };
}

export class Compiler {
  private functions = new Map<string, FnInfo>();
  private runtimeBody: Stmt[] = [];
  private mainBody: Stmt[] = [];
  private globals = new Map<string, number>();
  private valueStrings = new Map<string, string>(); // texto -> nome do bloco de dados
  private imports = new Set<string>();

  readonly pageLayout: PageBss | undefined;
  rt: PageLabels = newPageLabels();

  readonly analysis: Analysis;
  private anon = new Map<object, FnInfo>(); // funções anônimas e aninhadas (por nó do AST)
  private pending: FnInfo[] = [];
  private queued = new Set<object>();

  constructor(program: Program, readonly page?: LoadedPage, readonly options: CompileOptions = {}) {
    program = withPrelude(program);
    this.pageLayout = page ? (page.dynamic ? dynamicBss() : pageBss(page.model)) : undefined;
    this.analysis = analyze(program);
    this.addProgram(parse(RUNTIME_SOURCE), true);
    if (page?.dynamic) {
      this.addProgram(parse(RT_PAGE_SOURCE), true);
      this.addProgram(parse(RT_GL_SOURCE), true);
      if (page.audio) this.addProgram(parse(RT_AUDIO_SOURCE), true);
    }
    this.addProgram(program, false);
    if (page) for (const n of PAGE_IMPORT_NAMES) this.imports.add(n);
  }

  private addProgram(program: Program, sys: boolean): void {
    for (const s of program.body) {
      if (s.type === "FunctionDecl") {
        if (this.functions.has(s.name)) throw new CompileError(`Função duplicada: ${s.name}`);
        const isSys = sys && !s.name.startsWith("__rtd_");
        if (isSys && s.params.length > 4) throw new CompileError(`Função '${s.name}': no máximo 4 parâmetros no runtime`);
        const rest = s.rest ?? null;
        this.functions.set(s.name, {
          name: s.name, display: s.display, params: s.params, rest, length: s.length ?? s.params.length, arrayEntry: !isSys && (s.params.length > 4 || rest !== null),
          body: s.body, label: new Label(),
          sys: isSys, node: s, free: sys ? [] : this.analysis.free(s),
        });
        // guarda o valor-funcao (criado sob demanda) para que `f === f` e `f.prototype` sejam estaveis
        if (!sys) this.globals.set(`__fv_${s.name}`, this.globals.size);
      } else {
        (sys ? this.runtimeBody : this.mainBody).push(s);
        if (s.type === "VarDecl") {
          for (const d of s.declarations) {
            if (!this.globals.has(d.name)) this.globals.set(d.name, this.globals.size);
          }
        }
      }
    }
  }

  /** Celulas de cache inline (uma por acesso `o.nome`): indices pequenos, ficam no fim do bss. */
  private icCount = 0;
  /** total de celulas do ultimo passo de geracao completo (o passo de ensaio descobre o tamanho do bss) */
  private icTotal = 0;

  /** Tamanho total do bss (globais do JS + area do runtime de pagina + caches inline): raiz do coletor de lixo. */
  get bssBytes(): number {
    return this.icBase + this.icTotal * 8;
  }

  private get icBase(): number {
    return this.globals.size * 8 + (this.pageLayout?.size ?? 0);
  }

  /** Reserva uma celula de cache inline e devolve o offset dela dentro do bss. */
  newIc(): number {
    return this.icBase + this.icCount++ * 8;
  }

  /** Offset (dentro do bss) onde começa a área do runtime de página, logo após as globais do JS. */
  get sysBase(): number {
    return this.globals.size * 8;
  }

  build(): Uint8Array {
    // Passo de ensaio: valida o programa e descobre strings e funções importadas.
    this.generate(new X64Assembler(0), dummySymbols);

    const gui = this.page !== undefined;
    const data: Record<string, Uint8Array> = {
      ...(this.page && !this.page.dynamic ? pageData(this.page.model) : {}),
    };
    for (const [text, name] of this.valueStrings) data[name] = valueStringBlob(text);

    return buildPE({
      subsystem: gui ? "gui" : "console",
      imports: groupImports(this.imports),
      data,
      bssSize: this.bssBytes,
      code: (asm, sym) => this.generate(asm, sym),
    });
  }

  private generate(asm: X64Assembler, sym: Symbols): void {
    // Cada geração recomeça com rótulos novos (o passo de ensaio não pode vazar estado).
    for (const fn of this.functions.values()) fn.label = new Label();
    for (const fn of this.anon.values()) fn.label = new Label();
    this.pending = [];
    this.queued = new Set();
    this.rt = newPageLabels();
    this.icCount = 0;

    new FnGen(this, asm, sym, true).compileMain(this.runtimeBody, this.mainBody);
    for (const fn of this.functions.values()) new FnGen(this, asm, sym, false).compileFunction(fn);
    // funções anônimas/aninhadas são descobertas durante a geração; compila até a fila esvaziar
    while (this.pending.length > 0) new FnGen(this, asm, sym, false).compileFunction(this.pending.shift()!);
    this.icTotal = Math.max(this.icTotal, this.icCount);
    if (this.page) {
      const dynamic = this.page.dynamic;
      emitPageRuntime(
        asm, sym, this.rt, this.page.model, this.sysBase,
        dynamic ? { create: this.rtLabel("pgcreate"), proc: this.rtLabel("pgproc") } : undefined,
      );
      // pump(): roda promessas/timers vencidos (__step) e devolve em rax os ms ate o proximo evento (-1 = nenhum)
      asm.bind(this.rt.pump);
      const step = this.functions.get("__step");
      if (dynamic) {
        // depois dos timers/promessas, refaz o layout se o DOM mudou (__rt_pgflushnow chama o JS registrado)
        asm.push(Reg.rbp).mov(Reg.rbp, Reg.rsp).subRsp(48);
        if (step) {
          asm.call(step.label);
          asm.storeMem(Reg.rbp, -8, Reg.rax);
          asm.call(this.rtLabel("pgflushnow"));
          asm.loadMem(Reg.rcx, Reg.rbp, -8).call(this.rtLabel("delayms"));
        } else {
          asm.call(this.rtLabel("pgflushnow"));
          asm.movImm(Reg.rax, -1);
        }
        asm.leave().ret();
      } else if (step) {
        asm.push(Reg.rbp).mov(Reg.rbp, Reg.rsp).subRsp(32);
        asm.call(step.label);
        asm.mov(Reg.rcx, Reg.rax).call(this.rtLabel("delayms"));
        asm.leave().ret();
      } else {
        asm.movImm(Reg.rax, -1).ret();
      }
    }
  }

  // usados por FnGen
  lookupFunction(name: string): FnInfo | undefined {
    return this.functions.get(name);
  }

  /** FnInfo de uma função anônima, arrow ou declarada dentro de outra função (compilada depois). */
  functionFor(node: Extract<Expr, { type: "Function" }> | Extract<Stmt, { type: "FunctionDecl" }>): FnInfo {
    let fn = this.anon.get(node);
    if (!fn) {
      fn = {
        name: node.name ?? "", params: node.params, rest: node.rest ?? null, length: node.length ?? node.params.length,
        arrayEntry: node.params.length > 4 || (node.rest ?? null) !== null,
        body: node.body, label: new Label(), sys: false,
        node, arrow: node.type === "Function" && node.arrow, free: this.analysis.free(node),
      };
      this.anon.set(node, fn);
    }
    if (!this.queued.has(node)) {
      this.queued.add(node);
      this.pending.push(fn);
    }
    return fn;
  }

  /** Rótulo de uma função do runtime (`__rt_<nome>`). */
  rtLabel(name: string): Label {
    const fn = this.functions.get(`__rt_${name}`);
    if (!fn) throw new Error(`Função do runtime inexistente: ${name}`);
    return fn.label;
  }

  globalOffset(name: string): number | undefined {
    const idx = this.globals.get(name);
    return idx === undefined ? undefined : idx * 8;
  }

  /** Nome do bloco de dados do valor string `[tamanho u64][UTF-16][NUL]`. */
  valueStringName(text: string): string {
    let name = this.valueStrings.get(text);
    if (!name) {
      name = `vs_${this.valueStrings.size}`;
      this.valueStrings.set(text, name);
    }
    return name;
  }

  useImport(name: string): void {
    this.imports.add(name);
  }
}

const newPageLabels = (): PageLabels => ({
  run: new Label(),
  wndproc: new Label(),
  setText: new Label(),
  setTitle: new Label(),
  paint: new Label(),
  pump: new Label(),
  arm: new Label(),
});

const dummySymbols: Symbols = {
  iat: () => 0,
  data: () => 0,
  bss: () => 0,
};

function valueStringBlob(text: string): Uint8Array {
  const chars = Buffer.from(text + "\0", "utf16le");
  const out = new Uint8Array(8 + chars.length);
  new DataView(out.buffer).setBigUint64(0, BigInt(text.length), true);
  out.set(chars, 8);
  return out;
}
