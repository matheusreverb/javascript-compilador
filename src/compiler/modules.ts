import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import type { Expr, Program, Stmt } from "../js/ast";
import { SyntaxError_ } from "../js/lexer";
import { parse } from "../js/parser";
import { CompileError } from "./errors";

/**
 * Módulos (`import`/`export`): ligados na compilação, em um programa só.
 *
 * Cada arquivo é parseado e seus nomes de topo continuam globais (rápidos) no programa final. Só quando dois
 * módulos declaram o mesmo nome (ou o nome já existe no resto da página) o binding ganha um sufixo (`x$3`), e as
 * referências a ele são reescritas respeitando o escopo. `import { a }` aponta direto para o binding de `a` no
 * módulo de origem, então as ligações são vivas, como no JS de verdade. `import * as ns` vira um objeto com getters.
 * Os módulos rodam uma vez, na ordem das dependências (as dependências primeiro).
 */

export interface ModuleHost {
  /** conteúdo do arquivo, ou `null` se não existir */
  read(path: string): string | null;
}

export const fsHost: ModuleHost = {
  read(path) {
    try {
      return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    } catch {
      return null;
    }
  },
};

export interface ModuleEntry {
  path: string;
  /** texto do módulo (ex.: `<script type="module">` inline); se faltar, é lido do disco */
  source?: string;
}

type ModuleItem = Extract<Stmt, { type: "Import" | "Export" | "ExportAll" }>;

export const isModuleItem = (s: Stmt): s is ModuleItem => s.type === "Import" || s.type === "Export" || s.type === "ExportAll";

export const hasModuleItems = (p: Program): boolean => p.body.some(isModuleItem);

/** Nomes declarados no topo do programa (`let/const/var`, classes e funções). */
export function declaredNames(program: Program): string[] {
  const names: string[] = [];
  for (const s of program.body) {
    if (s.type === "VarDecl") for (const d of s.declarations) names.push(d.name);
    else if (s.type === "FunctionDecl") names.push(s.name);
  }
  return names;
}

type ExportRef = { mod: Mod; local: string } | { mod: Mod; ns: true };

interface Mod {
  id: number;
  path: string;
  source: string;
  program: Program;
  deps: Map<string, Mod>;
  declared: Set<string>;
  /** nome declarado -> nome final no programa ligado */
  final: Map<string, string>;
  imports: Map<string, { dep: Mod; name: string }>;
  explicit: Map<string, () => ExportRef | null>;
  stars: Mod[];
}

export interface ModuleGraph {
  /** na ordem de execução (dependências antes de quem importa) */
  order: Mod[];
  entries: Mod[];
  /** texto de todos os módulos carregados */
  sources: string[];
}

/** Carrega os módulos (e tudo que eles importam) sem ligar nada. */
export function loadModuleGraph(entries: ModuleEntry[], host: ModuleHost): ModuleGraph {
  const byPath = new Map<string, Mod>();
  const order: Mod[] = [];

  const resolveSpec = (spec: string, from: string): { path: string; text: string } => {
    if (!/^\.{1,2}[\\/]/.test(spec) && !/^[\\/]/.test(spec)) {
      throw new CompileError(`${from}: módulo "${spec}" não encontrado (só caminhos relativos como "./x.js" são suportados)`);
    }
    const base = /^[\\/]/.test(spec) ? normalize(spec) : join(dirname(from), spec);
    for (const cand of [base, base + ".js", join(base, "index.js")]) {
      const text = host.read(cand);
      if (text !== null) return { path: normalize(cand), text };
    }
    throw new CompileError(`${from}: módulo "${spec}" não encontrado`);
  };

  const load = (rawPath: string, text: string, importer: string | null): Mod => {
    const path = normalize(rawPath);
    const known = byPath.get(path);
    if (known) return known;
    // `import dados from "./x.json"`: o arquivo vira um módulo com `export default <o JSON>`
    const isJson = /\.json$/i.test(path);
    let program: Program;
    try {
      program = parse(isJson ? `export default (${text.replace(/^\uFEFF/, "")}\n);` : text);
    } catch (e) {
      if (importer !== null && e instanceof SyntaxError_) throw new CompileError(`${path}: ${e.message}`);
      throw e;
    }
    const mod: Mod = {
      id: -1, path, source: isJson ? "" : text, program, deps: new Map(), declared: new Set(declaredNames(program)),
      final: new Map(), imports: new Map(), explicit: new Map(), stars: [],
    };
    byPath.set(path, mod);
    for (const s of program.body) {
      if (!isModuleItem(s)) continue;
      const spec = s.source;
      if (spec === null || mod.deps.has(spec)) continue;
      const r = resolveSpec(spec, path);
      mod.deps.set(spec, load(r.path, r.text, path));
    }
    mod.id = order.length;
    order.push(mod);
    return mod;
  };

  const entryMods = entries.map((e) => {
    const text = e.source ?? host.read(normalize(e.path));
    if (text === null) throw new CompileError(`Arquivo não encontrado: ${e.path}`);
    return load(e.path, text, null);
  });
  return { order, entries: entryMods, sources: order.map((m) => m.source) };
}

const ident = (name: string): Expr => ({ type: "Identifier", name });

/**
 * Liga o grafo em um programa só. `reserved`: nomes que já existem no resto do programa (ex.: scripts comuns da
 * página); módulos que declaram um deles ganham outro nome.
 */
export function linkGraph(graph: ModuleGraph, reserved: Iterable<string> = []): Program {
  const used = new Set<string>(reserved);
  const nsNeeded = new Set<Mod>();
  const nsName = (m: Mod): string => `__ns$${m.id}`;

  // 1. nomes finais: quem aparece primeiro (as entradas) fica com o nome original
  const naming = [...graph.entries, ...graph.order.filter((m) => !graph.entries.includes(m))];
  for (const mod of naming) {
    for (const name of mod.declared) {
      let final = name;
      if (used.has(final)) {
        let k = mod.id;
        do final = `${name}$${k++}`; while (used.has(final));
      }
      used.add(final);
      mod.final.set(name, final);
    }
  }

  // 2. tabelas de importação e exportação
  for (const mod of graph.order) {
    for (const s of mod.program.body) {
      if (s.type === "Import") {
        const dep = mod.deps.get(s.source)!;
        if (s.defaultName) mod.imports.set(s.defaultName, { dep, name: "default" });
        if (s.namespace) mod.imports.set(s.namespace, { dep, name: "*" });
        for (const n of s.named) mod.imports.set(n.local, { dep, name: n.imported });
      } else if (s.type === "Export") {
        const dep = s.source === null ? null : mod.deps.get(s.source)!;
        for (const sp of s.specifiers) {
          mod.explicit.set(sp.exported, dep === null ? () => bindingRef(mod, sp.local) : () => resolveExport(dep, sp.local));
        }
      } else if (s.type === "ExportAll") {
        const dep = mod.deps.get(s.source)!;
        if (s.as === null) mod.stars.push(dep);
        else mod.explicit.set(s.as, () => ({ mod: dep, ns: true }));
      }
    }
  }

  const resolving = new Set<string>();
  const resolveExport = (mod: Mod, name: string): ExportRef | null => {
    const key = `${mod.id}:${name}`;
    if (resolving.has(key)) return null;
    resolving.add(key);
    try {
      const own = mod.explicit.get(name);
      if (own) return own();
      if (name !== "default") {
        for (const st of mod.stars) {
          const r = resolveExport(st, name);
          if (r) return r;
        }
      }
      return null;
    } finally {
      resolving.delete(key);
    }
  };

  const resolveImport = (mod: Mod, local: string): ExportRef => {
    const imp = mod.imports.get(local)!;
    if (imp.name === "*") return { mod: imp.dep, ns: true };
    const r = resolveExport(imp.dep, imp.name);
    if (!r) throw new CompileError(`${mod.path}: o módulo "${imp.dep.path}" não exporta "${imp.name}"`);
    return r;
  };

  function bindingRef(mod: Mod, local: string): ExportRef {
    if (mod.declared.has(local)) return { mod, local };
    if (mod.imports.has(local)) return resolveImport(mod, local);
    throw new CompileError(`${mod.path}: exporta "${local}", que não está declarado`);
  }

  const refName = (r: ExportRef): string => {
    if ("ns" in r) {
      nsNeeded.add(r.mod);
      return nsName(r.mod);
    }
    return r.mod.final.get(r.local)!;
  };

  const exportNames = (mod: Mod, seen = new Set<Mod>()): string[] => {
    if (seen.has(mod)) return [];
    seen.add(mod);
    const names = new Set<string>(mod.explicit.keys());
    for (const st of mod.stars) for (const n of exportNames(st, seen)) if (n !== "default") names.add(n);
    return [...names];
  };

  // 3. reescreve cada módulo e junta os corpos na ordem de execução
  const body: Stmt[] = [];
  for (const mod of graph.order) {
    const map = new Map<string, string>();
    for (const [local, final] of mod.final) if (local !== final) map.set(local, final);
    for (const local of mod.imports.keys()) {
      const name = refName(resolveImport(mod, local));
      if (name !== local) map.set(local, name);
    }
    rewriteModule(mod.program, map);
    for (const s of mod.program.body) if (!isModuleItem(s)) body.push(s);
  }

  // 4. objetos de namespace (`import * as ns`): getters que leem os bindings vivos
  const nsDecls: Stmt[] = [];
  const built = new Set<Mod>();
  for (;;) {
    const next = [...nsNeeded].find((m) => !built.has(m));
    if (!next) break;
    built.add(next);
    const properties: Extract<Expr, { type: "ObjectLiteral" }>["properties"] = [];
    for (const name of exportNames(next)) {
      const r = resolveExport(next, name);
      if (!r) continue;
      const getter: Expr = {
        type: "Function", name, params: [], rest: null, arrow: false,
        body: [{ type: "Return", argument: ident(refName(r)) }],
      };
      properties.push({ key: name, kind: "get", value: getter });
    }
    nsDecls.push({ type: "VarDecl", kind: "const", declarations: [{ name: nsName(next), init: { type: "ObjectLiteral", properties } }] });
  }

  return { type: "Program", body: [...nsDecls, ...body] };
}

/** Atalho: carrega e liga. */
export function linkModules(entries: ModuleEntry[], host: ModuleHost, reserved: Iterable<string> = []): { program: Program; sources: string[] } {
  const graph = loadModuleGraph(entries, host);
  return { program: linkGraph(graph, reserved), sources: graph.sources };
}

/**
 * Renomeia (no lugar) os nomes de topo do módulo e as referências a eles, respeitando o escopo: um parâmetro ou
 * variável local com o mesmo nome esconde o nome de topo, como no resto do compilador (ver `scope.ts`).
 */
function rewriteModule(program: Program, map: Map<string, string>): void {
  if (map.size === 0) return;
  type Shadow = ReadonlySet<string>;

  const extend = (sh: Shadow, names: Iterable<string>): Shadow => {
    let out: Set<string> | null = null;
    for (const n of names) {
      if (map.has(n) && !sh.has(n)) {
        out ??= new Set(sh);
        out.add(n);
      }
    }
    return out ?? sh;
  };

  /** declarações diretas de uma lista de statements (mesma regra do `hoist` de scope.ts) */
  const declsOf = (list: Stmt[]): string[] => {
    const names: string[] = [];
    for (const s of list) {
      if (s.type === "VarDecl") for (const d of s.declarations) names.push(d.name);
      else if (s.type === "FunctionDecl") names.push(s.name);
    }
    return names;
  };

  const fn = (params: string[], rest: string | null | undefined, body: Stmt[], sh: Shadow): void => {
    const inner = extend(sh, [...params, ...(rest ? [rest] : []), ...declsOf(body)]);
    for (const s of body) stmt(s, inner);
  };

  const expr = (e: Expr | null | undefined, sh: Shadow): void => {
    if (!e) return;
    switch (e.type) {
      case "Identifier": {
        const to = map.get(e.name);
        if (to !== undefined && !sh.has(e.name)) e.name = to;
        return;
      }
      case "ArrayLiteral":
        return e.elements.forEach((x) => expr(x, sh));
      case "ObjectLiteral":
        return e.properties.forEach((p) => {
          expr(p.computed, sh);
          expr(p.value, sh);
        });
      case "Spread":
      case "Unary":
      case "Update":
        return expr(e.argument, sh);
      case "Sequence":
        return e.exprs.forEach((x) => expr(x, sh));
      case "Binary":
      case "Logical":
        expr(e.left, sh);
        return expr(e.right, sh);
      case "Assign":
        expr(e.target, sh);
        return expr(e.value, sh);
      case "Conditional":
        expr(e.test, sh);
        expr(e.consequent, sh);
        return expr(e.alternate, sh);
      case "Call":
      case "New":
        expr(e.callee, sh);
        return e.args.forEach((x) => expr(x, sh));
      case "Member":
        expr(e.object, sh);
        if (e.computed) expr(e.property, sh); // `a.b`: `b` é o nome da propriedade, não uma variável
        return;
      case "Function":
        return fn(e.params, e.rest, e.body, sh);
      default:
        return;
    }
  };

  const stmt = (s: Stmt | null | undefined, sh: Shadow): void => {
    if (!s) return;
    switch (s.type) {
      case "VarDecl":
        return s.declarations.forEach((d) => expr(d.init, sh));
      case "FunctionDecl":
        return fn(s.params, s.rest, s.body, sh);
      case "Return":
      case "Throw":
        return expr(s.argument, sh);
      case "ExprStmt":
        return expr(s.expression, sh);
      case "If":
        expr(s.test, sh);
        stmt(s.consequent, sh);
        return stmt(s.alternate, sh);
      case "While":
        expr(s.test, sh);
        return stmt(s.body, sh);
      case "DoWhile":
        stmt(s.body, sh);
        return expr(s.test, sh);
      case "Labeled":
        return stmt(s.body, sh);
      case "For": {
        const inner = s.init?.type === "VarDecl" ? extend(sh, declsOf([s.init])) : sh;
        stmt(s.init, inner);
        expr(s.test, inner);
        expr(s.update, inner);
        return stmt(s.body, inner);
      }
      case "Block": {
        const inner = extend(sh, declsOf(s.body));
        return s.body.forEach((x) => stmt(x, inner));
      }
      case "Switch": {
        expr(s.disc, sh);
        const inner = extend(sh, declsOf(s.cases.flatMap((c) => c.body)));
        for (const c of s.cases) {
          expr(c.test, inner);
          c.body.forEach((x) => stmt(x, inner));
        }
        return;
      }
      case "Try": {
        const block = (list: Stmt[], param?: string | null): void => {
          const inner = extend(sh, [...(param ? [param] : []), ...declsOf(list)]);
          list.forEach((x) => stmt(x, inner));
        };
        block(s.block);
        if (s.handler) block(s.handler, s.param);
        if (s.finalizer) block(s.finalizer);
        return;
      }
      default:
        return;
    }
  };

  const top: Shadow = new Set();
  for (const s of program.body) {
    if (isModuleItem(s)) continue;
    // as declarações de topo trocam de nome; o resto é percorrido normalmente
    if (s.type === "VarDecl") {
      for (const d of s.declarations) {
        const to = map.get(d.name);
        if (to !== undefined) d.name = to;
      }
    } else if (s.type === "FunctionDecl") {
      const to = map.get(s.name);
      if (to !== undefined) {
        s.display ??= s.name;
        s.name = to;
      }
    }
    stmt(s, top);
  }
}
