import type { Expr, Program, Stmt } from "../js/ast";

/**
 * Analise de escopo para closures.
 *
 * Descobre, para cada funcao, quais variaveis de funcoes externas ela usa ("variaveis livres") e quais
 * declaracoes sao capturadas por alguma funcao interna. Variaveis capturadas vivem numa "caixa" na heap,
 * compartilhada entre a funcao que declara e as closures. As variaveis do escopo mais externo do programa
 * sao globais (ficam em posicoes fixas da memoria) e nunca precisam ser capturadas.
 */
export interface Analysis {
  /** Nomes (em ordem) das variaveis de funcoes externas usadas por `fn` (ou por funcoes dentro dela). */
  free(fn: object): string[];
  /** A declaracao (declarator, ou FunctionDecl aninhada) e usada por alguma closure? */
  isCaptured(decl: object): boolean;
  /** O parametro (ou "this") de `fn` e usado por alguma closure? */
  isParamCaptured(fn: object, name: string): boolean;
}

interface FnCtx {
  parent: FnCtx | null;
  arrow: boolean;
  free: Set<string>;
}

interface Decl {
  fn: FnCtx;
  global: boolean;
  key: object;
  param: string | null;
  captured: boolean;
}

class Scope {
  vars = new Map<string, Decl>();
  constructor(readonly fn: FnCtx, readonly parent: Scope | null) {}
}

export function analyze(program: Program): Analysis {
  const free = new Map<object, Set<string>>();
  const captured = new Set<object>();
  const capturedParams = new Map<object, Set<string>>();
  const all: Decl[] = [];

  const declare = (scope: Scope, name: string, key: object, param: string | null, global: boolean): void => {
    const d: Decl = { fn: scope.fn, global, key, param, captured: false };
    scope.vars.set(name, d);
    all.push(d);
  };

  const resolve = (scope: Scope, name: string): void => {
    for (let s: Scope | null = scope; s; s = s.parent) {
      const d = s.vars.get(name);
      if (!d) continue;
      if (d.fn !== scope.fn && !d.global) {
        d.captured = true;
        for (let c: FnCtx | null = scope.fn; c && c !== d.fn; c = c.parent) c.free.add(name);
      }
      return;
    }
  };

  /** Declara (com hoisting) as variaveis e funcoes aninhadas diretas de uma lista de statements. */
  const hoist = (scope: Scope, list: Stmt[], global: boolean): void => {
    for (const s of list) {
      if (s.type === "VarDecl") for (const d of s.declarations) declare(scope, d.name, d, null, global);
      else if (s.type === "FunctionDecl" && !global) declare(scope, s.name, s, null, false);
    }
  };

  const walkFunction = (
    scope: Scope, node: object, params: string[], body: Stmt[], arrow: boolean, rest: string | null = null,
  ): void => {
    const ctx: FnCtx = { parent: scope.fn, arrow, free: new Set() };
    free.set(node, ctx.free);
    const inner = new Scope(ctx, scope);
    for (const p of params) declare(inner, p, node, p, false);
    if (rest) declare(inner, rest, node, rest, false);
    if (!arrow) declare(inner, "this", node, "this", false);
    hoist(inner, body, false);
    for (const s of body) walkStmt(inner, s);
  };

  const walkExpr = (scope: Scope, e: Expr | null): void => {
    if (!e) return;
    switch (e.type) {
      case "Identifier":
        if (e.name === "super") {
          // super(...) / super.m(...): usa o pai da classe (`__sup`) e o `this` atual
          resolve(scope, "__sup");
          return resolve(scope, "this");
        }
        return resolve(scope, e.name);
      case "Function":
        return walkFunction(scope, e, e.params, e.body, e.arrow, e.rest ?? null);
      case "ArrayLiteral":
        return e.elements.forEach((x) => walkExpr(scope, x));
      case "ObjectLiteral":
        return e.properties.forEach((p) => {
          if (p.computed) walkExpr(scope, p.computed);
          walkExpr(scope, p.value);
        });
      case "Unary":
      case "Update":
        return walkExpr(scope, e.argument);
      case "Binary":
      case "Logical":
        walkExpr(scope, e.left);
        return walkExpr(scope, e.right);
      case "Assign":
        walkExpr(scope, e.target);
        return walkExpr(scope, e.value);
      case "Conditional":
        walkExpr(scope, e.test);
        walkExpr(scope, e.consequent);
        return walkExpr(scope, e.alternate);
      case "Call":
      case "New":
        walkExpr(scope, e.callee);
        return e.args.forEach((x) => walkExpr(scope, x));
      case "Spread":
        return walkExpr(scope, e.argument);
      case "Sequence":
        return e.exprs.forEach((x) => walkExpr(scope, x));
      case "Member":
        walkExpr(scope, e.object);
        return e.computed ? walkExpr(scope, e.property) : undefined;
      default:
        return;
    }
  };

  const walkStmt = (scope: Scope, s: Stmt | null): void => {
    if (!s) return;
    switch (s.type) {
      case "VarDecl":
        return s.declarations.forEach((d) => walkExpr(scope, d.init));
      case "FunctionDecl":
        return walkFunction(scope, s, s.params, s.body, false, s.rest ?? null);
      case "Return":
        return walkExpr(scope, s.argument);
      case "ExprStmt":
        return walkExpr(scope, s.expression);
      case "If":
        walkExpr(scope, s.test);
        walkStmt(scope, s.consequent);
        return walkStmt(scope, s.alternate);
      case "While":
        walkExpr(scope, s.test);
        return walkStmt(scope, s.body);
      case "DoWhile":
        walkStmt(scope, s.body);
        return walkExpr(scope, s.test);
      case "Labeled":
        return walkStmt(scope, s.body);
      case "Switch": {
        walkExpr(scope, s.disc);
        const inner = new Scope(scope.fn, scope);
        hoist(inner, s.cases.flatMap((c) => c.body), false);
        for (const c of s.cases) {
          walkExpr(inner, c.test);
          c.body.forEach((x) => walkStmt(inner, x));
        }
        return;
      }
      case "Block": {
        const inner = new Scope(scope.fn, scope);
        hoist(inner, s.body, false);
        return s.body.forEach((x) => walkStmt(inner, x));
      }
      case "For": {
        const inner = new Scope(scope.fn, scope);
        if (s.init?.type === "VarDecl") hoist(inner, [s.init], false);
        walkStmt(inner, s.init);
        walkExpr(inner, s.test);
        walkExpr(inner, s.update);
        return walkStmt(inner, s.body);
      }
      case "Throw":
        return walkExpr(scope, s.argument);
      case "Try": {
        const walkBlock = (list: Stmt[], param?: string): void => {
          const inner = new Scope(scope.fn, scope);
          if (param !== undefined) declare(inner, param, s, null, false); // o parametro do catch (chave = o no Try)
          hoist(inner, list, false);
          list.forEach((x) => walkStmt(inner, x));
        };
        walkBlock(s.block);
        if (s.handler) walkBlock(s.handler, s.param ?? undefined);
        if (s.finalizer) walkBlock(s.finalizer);
        return;
      }
      default:
        return;
    }
  };

  // O escopo mais externo do programa: variaveis globais; funcoes declaradas ali sao chamadas direto.
  const mainCtx: FnCtx = { parent: null, arrow: false, free: new Set() };
  const top = new Scope(mainCtx, null);
  hoist(top, program.body, true);
  for (const s of program.body) walkStmt(top, s);

  for (const d of all) {
    if (!d.captured) continue;
    if (d.param !== null) {
      if (!capturedParams.has(d.key)) capturedParams.set(d.key, new Set());
      capturedParams.get(d.key)!.add(d.param);
    } else {
      captured.add(d.key);
    }
  }

  return {
    free: (fn) => [...(free.get(fn) ?? [])],
    isCaptured: (decl) => captured.has(decl),
    isParamCaptured: (fn, name) => capturedParams.get(fn)?.has(name) ?? false,
  };
}
