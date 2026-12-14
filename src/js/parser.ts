import type { Expr, Program, Stmt } from "./ast";
import { SyntaxError_, tokenize, type Token } from "./lexer";

const BINARY_PRECEDENCE: Record<string, number> = {
  "??": 1,
  "||": 2,
  "&&": 3,
  "|": 4,
  "^": 5,
  "&": 6,
  "==": 7, "!=": 7, "===": 7, "!==": 7,
  "<": 8, ">": 8, "<=": 8, ">=": 8, instanceof: 8, in: 8,
  "<<": 9, ">>": 9, ">>>": 9,
  "+": 10, "-": 10,
  "*": 11, "/": 11, "%": 11,
  "**": 12,
};

const ASSIGN_OPS = new Set([
  "=", "+=", "-=", "*=", "/=", "%=", "**=", "&=", "|=", "^=", "<<=", ">>=", ">>>=",
]);

export function parse(source: string): Program {
  return new Parser(tokenize(source)).parseProgram();
}

/** Padrao de desestruturacao (interno do parser; vira declaracoes/atribuicoes simples). */
interface PatItem {
  pat: Pat;
  def: Expr | null;
}
type Pat =
  | { k: "leaf"; target: Expr }
  | { k: "arr"; items: (PatItem | null)[]; rest: Pat | null }
  | { k: "obj"; items: { key: string; computed: Expr | null; item: PatItem }[]; rest: Pat | null };
interface Sink {
  temp(value: Expr): Expr;
  bind(target: Expr, value: Expr): void;
}
interface ParamList {
  params: string[];
  rest: string | null;
  prologue: Stmt[];
  /** `fn.length`: parametros antes do primeiro com valor padrao ou resto */
  length: number;
}

const ident = (name: string): Expr => ({ type: "Identifier", name });
const num = (n: number): Expr => ({ type: "NumberLiteral", value: n, raw: String(n) });

/** o corpo (inclusive funcoes aninhadas) menciona o identificador `name`? */
function refersTo(node: unknown, name: string): boolean {
  if (Array.isArray(node)) return node.some((n) => refersTo(n, name));
  if (node === null || typeof node !== "object") return false;
  const o = node as { type?: string; name?: string };
  if (o.type === "Identifier") return o.name === name;
  for (const k of Object.keys(o)) if (refersTo((o as Record<string, unknown>)[k], name)) return true;
  return false;
}

/**
 * `function f() { ...f... }` (expressao): o nome vale dentro da propria funcao.
 * Vira `(() => { const f = function f() {...}; return f; })()` quando o corpo usa o nome.
 */
function namedFnExpr(fn: Extract<Expr, { type: "Function" }>): Expr {
  if (fn.name === null || !refersTo(fn.body, fn.name)) return fn;
  const wrapper: Expr = {
    type: "Function", name: null, params: [], rest: null, arrow: true,
    body: [
      { type: "VarDecl", kind: "const", declarations: [{ name: fn.name, init: fn }] },
      { type: "Return", argument: ident(fn.name) },
    ],
  };
  return { type: "Call", callee: wrapper, args: [] };
}

/** o corpo usa `arguments` (sem contar funcoes comuns aninhadas, que tem o seu proprio)? */
function usesArguments(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(usesArguments);
  if (node === null || typeof node !== "object") return false;
  const o = node as { type?: string; name?: string; arrow?: boolean };
  if (o.type === "Identifier") return o.name === "arguments";
  if (o.type === "FunctionDecl" || (o.type === "Function" && o.arrow === false)) return false;
  for (const k of Object.keys(o)) if (usesArguments((o as Record<string, unknown>)[k])) return true;
  return false;
}

class Parser {
  private pos = 0;
  private tmpCount = 0;
  /** temporarios criados por atribuicoes com desestruturacao na funcao/programa atual */
  private hoist: string[] | null = null;
  /** padrao de `for (const [a, b] of ...)` aguardando o `of`/`in` */
  private forPattern: Pat | null = null;
  /** dentro do inicio de um `for (...)`: `in` nao e operador (e o `for (k in o)`) */
  private noIn = false;
  /** nome de uma variavel recebendo `class {}` anonima (para `const C = class {}`) */
  private classNameHint: string | null = null;

  /** dentro de funcao async (ou no topo do programa): `await` e operador */
  private inAsync = true;
  /** dentro de `function*`: `yield` e operador */
  private inGen = false;

  constructor(private tokens: Token[]) {}

  // ---------- utilidades ----------
  private get cur(): Token {
    return this.tokens[this.pos]!;
  }

  private peek(offset = 1): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private next(): Token {
    const t = this.cur;
    if (t.type !== "eof") this.pos++;
    return t;
  }

  private is(type: Token["type"], value?: string, t: Token = this.cur): boolean {
    return t.type === type && (value === undefined || t.value === value);
  }

  private isPunct(value: string): boolean {
    return this.is("punct", value);
  }

  private isKeyword(value: string): boolean {
    return this.is("keyword", value);
  }

  private eatPunct(value: string): boolean {
    if (this.isPunct(value)) {
      this.next();
      return true;
    }
    return false;
  }

  private expectPunct(value: string): Token {
    if (!this.isPunct(value)) this.fail(`Esperado '${value}'`);
    return this.next();
  }

  private expectKeyword(value: string): Token {
    if (!this.isKeyword(value)) this.fail(`Esperado '${value}'`);
    return this.next();
  }

  private expectIdent(): string {
    if (this.cur.type !== "ident") this.fail("Esperado identificador");
    return this.next().value;
  }

  private fail(message: string): never {
    const t = this.cur;
    const found = t.type === "eof" ? "fim do arquivo" : `'${t.value}'`;
    throw new SyntaxError_(`${message}, encontrado ${found}`, t.line, t.col);
  }

  private endStatement(): void {
    // ASI simplificado: ';' é opcional antes de '}' ou EOF ou quando já mudou de linha.
    if (this.eatPunct(";")) return;
    if (this.isPunct("}") || this.cur.type === "eof") return;
    const prev = this.tokens[this.pos - 1];
    if (prev && this.cur.line > prev.line) return;
    this.fail("Esperado ';'");
  }

  // ---------- statements ----------
  parseProgram(): Program {
    const body: Stmt[] = [];
    this.hoist = [];
    while (this.cur.type !== "eof") body.push(...this.parseTopLevel());
    return { type: "Program", body: [...this.takeHoisted(), ...body] };
  }

  // ---------- módulos (só no topo do arquivo) ----------
  private isContextual(word: string, t: Token = this.cur): boolean {
    return t.type === "ident" && t.value === word;
  }

  /** nome de importação/exportação: identificador, palavra-chave ou string (`export { x as "y" }`) */
  private moduleName(): string {
    const t = this.cur;
    if (t.type !== "ident" && t.type !== "keyword" && t.type !== "str") this.fail("Esperado nome");
    this.next();
    return t.value;
  }

  private moduleSource(): string {
    if (!this.isContextual("from")) this.fail("Esperado 'from'");
    this.next();
    if (this.cur.type !== "str") this.fail("Esperado o caminho do módulo entre aspas");
    const source = this.next().value;
    // atributos de importação: `with { type: "json" }` (ou o antigo `assert { ... }`); ignorados, o tipo vem da extensão
    if ((this.isContextual("with") || this.isContextual("assert")) && this.is("punct", "{", this.peek())) {
      this.next();
      while (!this.isPunct("}")) {
        const t: Token = this.cur;
        if (t.type === "eof") this.fail("Esperado '}'");
        this.next();
      }
      this.next();
    }
    return source;
  }

  private parseTopLevel(): Stmt[] {
    if (this.isContextual("import")) {
      const nx = this.peek();
      if (nx.type === "str" || nx.type === "ident" || (nx.type === "punct" && (nx.value === "{" || nx.value === "*"))) {
        return [this.parseImport()];
      }
    } else if (this.isContextual("export")) {
      return this.parseExport();
    }
    return [this.parseStatement()];
  }

  private parseImport(): Stmt {
    this.next(); // import
    if (this.cur.type === "str") {
      const source = this.next().value;
      this.endStatement();
      return { type: "Import", source, defaultName: null, namespace: null, named: [] };
    }
    let defaultName: string | null = null;
    let namespace: string | null = null;
    const named: { imported: string; local: string }[] = [];
    if (this.cur.type === "ident" && !(this.isContextual("from") && this.peek().type === "str")) {
      defaultName = this.next().value;
      if (!this.eatPunct(",")) {
        const source = this.moduleSource();
        this.endStatement();
        return { type: "Import", source, defaultName, namespace, named };
      }
    }
    if (this.eatPunct("*")) {
      if (!this.isContextual("as")) this.fail("Esperado 'as'");
      this.next();
      namespace = this.expectIdent();
    } else {
      this.expectPunct("{");
      while (!this.isPunct("}")) {
        const imported = this.moduleName();
        let local = imported;
        if (this.isContextual("as")) {
          this.next();
          local = this.expectIdent();
        }
        named.push({ imported, local });
        if (!this.eatPunct(",")) break;
      }
      this.expectPunct("}");
    }
    const source = this.moduleSource();
    this.endStatement();
    return { type: "Import", source, defaultName, namespace, named };
  }

  /** `export ...`: a declaração (se houver) vem primeiro, depois um nó `Export` com os nomes exportados */
  private parseExport(): Stmt[] {
    this.next(); // export
    const exportAs = (local: string, exported: string): Stmt => ({ type: "Export", specifiers: [{ local, exported }], source: null });

    if (this.isContextual("default")) {
      this.next();
      const t = this.cur;
      let n = 0;
      if (this.isContextual("async") && this.is("keyword", "function", this.peek())) n = 1;
      const isFn = this.is("keyword", "function", this.peek(n));
      if (isFn) {
        n++;
        if (this.is("punct", "*", this.peek(n))) n++;
        if (this.peek(n).type === "ident") {
          const decl = this.parseStatement(); // function nomeada: declaração normal
          if (decl.type !== "FunctionDecl") this.fail("export default inválido");
          return [decl, exportAs(decl.name, "default")];
        }
      } else if (t.type === "keyword" && t.value === "class") {
        if (this.peek().type === "ident" && !this.isContextual("extends", this.peek())) {
          const decl = this.parseStatement(); // classe nomeada
          if (decl.type !== "VarDecl") this.fail("export default inválido");
          return [decl, exportAs(decl.declarations[0]!.name, "default")];
        }
        this.classNameHint = "default";
      }
      const expr = this.parseAssignment();
      this.endStatement();
      if (expr.type === "Function" && expr.name === null) expr.name = "default";
      return [{ type: "VarDecl", kind: "const", declarations: [{ name: "__default", init: expr }] }, exportAs("__default", "default")];
    }

    if (this.isPunct("{")) {
      this.next();
      const specifiers: { local: string; exported: string }[] = [];
      while (!this.isPunct("}")) {
        const local = this.moduleName();
        let exported = local;
        if (this.isContextual("as")) {
          this.next();
          exported = this.moduleName();
        }
        specifiers.push({ local, exported });
        if (!this.eatPunct(",")) break;
      }
      this.expectPunct("}");
      let source: string | null = null;
      if (this.isContextual("from")) source = this.moduleSource();
      this.endStatement();
      return [{ type: "Export", specifiers, source }];
    }

    if (this.isPunct("*")) {
      this.next();
      let as: string | null = null;
      if (this.isContextual("as")) {
        this.next();
        as = this.moduleName();
      }
      const source = this.moduleSource();
      this.endStatement();
      return [{ type: "ExportAll", source, as }];
    }

    const decl = this.parseStatement();
    if (decl.type === "FunctionDecl") return [decl, exportAs(decl.name, decl.name)];
    if (decl.type === "VarDecl") {
      // `export const { a, b } = o` cria temporários `__dN` no mesmo VarDecl: não são exportados
      const names = decl.declarations.map((d) => d.name).filter((nm) => !/^__d\d+$/.test(nm));
      return [decl, { type: "Export", specifiers: names.map((nm) => ({ local: nm, exported: nm })), source: null }];
    }
    return this.fail("'export' precisa de uma declaração");
  }

  private parseStatement(): Stmt {
    const t = this.cur;
    if (t.type === "punct") {
      if (t.value === "{") return this.parseBlock();
      if (t.value === ";") {
        this.next();
        return { type: "Empty" };
      }
    }
    if (t.type === "ident" && t.value === "async" && this.is("keyword", "function", this.peek()) && this.peek().line === t.line) {
      this.next();
      return this.parseFunctionDecl(true);
    }
    if (t.type === "keyword") {
      switch (t.value) {
        case "var":
        case "let":
        case "const": {
          const decl = this.parseVarDecl();
          this.endStatement();
          return decl;
        }
        case "function":
          return this.parseFunctionDecl(false);
        case "class": {
          const { name, expr } = this.parseClass();
          if (name === null) this.fail("Classe sem nome");
          return { type: "VarDecl", kind: "let", declarations: [{ name, init: expr }] };
        }
        case "return": {
          this.next();
          let argument: Expr | null = null;
          const sameLine = this.cur.line === t.line;
          if (sameLine && !this.isPunct(";") && !this.isPunct("}") && this.cur.type !== "eof") {
            argument = this.parseExpression();
          }
          this.endStatement();
          return { type: "Return", argument };
        }
        case "if": {
          this.next();
          this.expectPunct("(");
          const test = this.parseExpression();
          this.expectPunct(")");
          const consequent = this.parseStatement();
          let alternate: Stmt | null = null;
          if (this.isKeyword("else")) {
            this.next();
            alternate = this.parseStatement();
          }
          return { type: "If", test, consequent, alternate };
        }
        case "while": {
          this.next();
          this.expectPunct("(");
          const test = this.parseExpression();
          this.expectPunct(")");
          return { type: "While", test, body: this.parseStatement() };
        }
        case "for":
          return this.parseFor();
        case "throw": {
          this.next();
          if (this.cur.line !== t.line) this.fail("Quebra de linha depois de 'throw'");
          const argument = this.parseExpression();
          this.endStatement();
          return { type: "Throw", argument };
        }
        case "try": {
          this.next();
          const block = this.parseBlock().body;
          let param: string | null = null;
          let handler: Stmt[] | null = null;
          let finalizer: Stmt[] | null = null;
          if (this.isKeyword("catch")) {
            this.next();
            if (this.eatPunct("(")) {
              param = this.expectIdent();
              this.expectPunct(")");
            }
            handler = this.parseBlock().body;
          }
          if (this.isKeyword("finally")) {
            this.next();
            finalizer = this.parseBlock().body;
          }
          if (!handler && !finalizer) this.fail("'try' precisa de 'catch' ou 'finally'");
          return { type: "Try", block, param, handler, finalizer };
        }
        case "break":
        case "continue": {
          this.next();
          let label: string | undefined;
          if (this.cur.type === "ident" && this.cur.line === t.line) label = this.next().value;
          this.endStatement();
          const kind = t.value === "break" ? "Break" : "Continue";
          return label === undefined ? { type: kind } : { type: kind, label };
        }
      }
    }
    if (t.type === "ident") {
      const nx = this.peek();
      if (t.value === "switch" && this.is("punct", "(", nx)) return this.parseSwitch();
      if (t.value === "do" && nx.type === "punct" && nx.value === "{") {
        this.next();
        const body = this.parseStatement();
        if (!(this.cur.type === "keyword" && this.cur.value === "while")) this.fail("Esperado 'while' depois do corpo do 'do'");
        this.next();
        this.expectPunct("(");
        const test = this.parseExpression();
        this.expectPunct(")");
        this.eatPunct(";");
        return { type: "DoWhile", body, test };
      }
      if (this.is("punct", ":", nx)) {
        this.next();
        this.next();
        return { type: "Labeled", label: t.value, body: this.parseStatement() };
      }
    }
    const expression = this.parseExpression();
    this.endStatement();
    return { type: "ExprStmt", expression };
  }

  private atCaseStart(): boolean {
    if (this.cur.type === "eof") this.fail("Esperado '}'");
    return this.cur.type === "ident" && (this.cur.value === "case" || this.cur.value === "default");
  }

  private parseSwitch(): Stmt {
    this.next();
    this.expectPunct("(");
    const disc = this.parseExpression();
    this.expectPunct(")");
    this.expectPunct("{");
    const cases: { test: Expr | null; body: Stmt[] }[] = [];
    while (!this.isPunct("}")) {
      let test: Expr | null = null;
      if (this.cur.type === "ident" && this.cur.value === "case") {
        this.next();
        test = this.parseExpression();
      } else if (this.cur.type === "ident" && this.cur.value === "default") {
        this.next();
      } else {
        this.fail("Esperado 'case' ou 'default'");
      }
      this.expectPunct(":");
      const body: Stmt[] = [];
      while (!this.isPunct("}") && !this.atCaseStart()) {
        body.push(this.parseStatement());
      }
      cases.push({ test, body });
    }
    this.expectPunct("}");
    return { type: "Switch", disc, cases };
  }

  private parseBlock(): Stmt & { type: "Block" } {
    this.expectPunct("{");
    const body: Stmt[] = [];
    while (!this.isPunct("}")) {
      if (this.cur.type === "eof") this.fail("Esperado '}'");
      body.push(this.parseStatement());
    }
    this.expectPunct("}");
    return { type: "Block", body };
  }

  private parseVarDecl(): Stmt & { type: "VarDecl" } {
    const kind = this.next().value as "var" | "let" | "const";
    const declarations: { name: string; init: Expr | null }[] = [];
    do {
      if (this.isPunct("[") || this.isPunct("{")) {
        const pat = this.parseBindingPattern();
        if (this.eatPunct("=")) {
          this.lower(pat, this.parseAssignment(), this.declSink(declarations));
        } else {
          this.forPattern = pat; // for (const [a, b] of ...)
          declarations.push({ name: "__forpat", init: null });
        }
        continue;
      }
      const name = this.expectIdent();
      let init: Expr | null = null;
      if (this.eatPunct("=")) {
        if (this.isKeyword("class")) this.classNameHint = name;
        init = this.parseAssignment();
      }
      declarations.push({ name, init });
    } while (this.eatPunct(","));
    return { type: "VarDecl", kind, declarations };
  }

  private parseFunctionDecl(isAsync: boolean): Stmt {
    this.expectKeyword("function");
    const isGen = this.eatPunct("*");
    const name = this.expectIdent();
    const { params, rest, body, length } = this.parseFunctionTail(isAsync, isGen);
    return { type: "FunctionDecl", name, params, rest, body, length };
  }

  /**
   * class A extends B { ... } vira (por desacucarar no parser) uma funcao imediata:
   *   (function (__sup) { function A(...) {...}  __mkclass(A, __sup);  __defmethod(A, "m", function () {...}); ... return A; })(B)
   * `super(...)` e `super.m(...)` continuam como chamadas com o identificador `super`, que o compilador liga a `__sup`.
   */
  private parseClass(): { name: string | null; expr: Expr } {
    this.expectKeyword("class");
    const hint = this.classNameHint;
    this.classNameHint = null;
    const name = this.cur.type === "ident" && this.cur.value !== "extends" ? this.next().value : null;
    let parent: Expr = { type: "NullLiteral" };
    if (this.cur.type === "ident" && this.cur.value === "extends") {
      this.next();
      parent = this.parseCallMember();
    }
    this.expectPunct("{");

    const id = (n: string): Expr => ({ type: "Identifier", name: n });
    const str = (v: string): Expr => ({ type: "StringLiteral", value: v });
    const call = (fn: string, args: Expr[]): Stmt => ({ type: "ExprStmt", expression: { type: "Call", callee: id(fn), args } });
    const cls = name ?? hint ?? "__anon";
    let ctor: { params: string[]; rest: string | null; body: Stmt[] } | null = null;
    const fields: Stmt[] = [];
    const members: Stmt[] = [];

    while (!this.isPunct("}")) {
      if (this.cur.type === "eof") this.fail("Esperado '}'");
      if (this.eatPunct(";")) continue;
      let isStatic = false;
      if (this.cur.type === "ident" && this.cur.value === "static" && !this.is("punct", "(", this.peek()) && !this.is("punct", "=", this.peek())) {
        this.next();
        isStatic = true;
      }
      if (isStatic && this.isPunct("{")) {
        // static { ... }: roda uma vez, na criacao da classe (o nome da classe fica visivel; `this` nao)
        const body = this.parseBlock().body;
        members.push({ type: "ExprStmt", expression: { type: "Call", callee: { type: "Function", name: null, params: [], body, arrow: false }, args: [] } });
        continue;
      }
      let isAsync = false;
      if (this.cur.type === "ident" && this.cur.value === "async" && this.isMemberName(this.peek()) && this.peek().line === this.cur.line) {
        this.next();
        isAsync = true;
      }
      const isGen = this.eatPunct("*");
      let keyName = "";
      let keyExpr: Expr = str("");
      let computed = false;
      let keyIsIdent = false;
      const readKey = (): void => {
        if (this.eatPunct("[")) {
          keyExpr = this.parseAssignment();
          this.expectPunct("]");
          keyName = "";
          computed = true;
          keyIsIdent = false;
          return;
        }
        const k = this.cur;
        if (k.type !== "ident" && k.type !== "str" && k.type !== "num" && k.type !== "keyword") {
          this.fail("Esperado nome de membro da classe");
        }
        this.next();
        keyName = k.value;
        keyExpr = str(k.value);
        computed = false;
        keyIsIdent = k.type === "ident";
      };
      readKey();
      let accessor: "get" | "set" | null = null;
      if ((keyName === "get" || keyName === "set") && keyIsIdent && !isGen) {
        const n = this.cur;
        if (n.type === "ident" || n.type === "keyword" || n.type === "str" || n.type === "num" || (n.type === "punct" && n.value === "[")) {
          accessor = keyName as "get" | "set";
          readKey();
        }
      }
      if (accessor) {
        const { params, rest, body, length } = this.parseFunctionTail();
        const fn: Expr = { type: "Function", name: keyName, params, rest, body, length, arrow: false };
        const target: Expr = isStatic ? id(cls) : { type: "Member", object: id(cls), property: str("prototype"), computed: true };
        members.push(call("__defacc", [target, keyExpr, fn, { type: "NumberLiteral", value: accessor === "set" ? 1 : 0, raw: accessor === "set" ? "1" : "0" }]));
      } else if (this.isPunct("(")) {
        const { params, rest, body, length } = this.parseFunctionTail(isAsync, isGen);
        if (keyName === "constructor" && !computed && !isStatic) {
          ctor = { params, rest, body };
        } else {
          const fn: Expr = { type: "Function", name: keyName, params, rest, body, length, arrow: false };
          members.push(call(isStatic ? "__defstatic" : "__defmethod", [id(cls), keyExpr, fn]));
        }
      } else {
        // campo: x = valor;
        const init: Expr = this.eatPunct("=") ? this.parseAssignment() : { type: "UndefinedLiteral" };
        if (init.type === "Function" && init.name === null) init.name = keyName;
        this.endStatement();
        if (isStatic) {
          members.push(call("__defstatic", [id(cls), keyExpr, init]));
        } else {
          const target: Expr = { type: "Member", object: id("this"), property: keyExpr, computed: true };
          fields.push({ type: "ExprStmt", expression: { type: "Assign", op: "=", target, value: init } });
        }
      }
    }
    this.expectPunct("}");

    const derived = parent.type !== "NullLiteral";
    if (!ctor) {
      ctor = derived
        ? {
            params: [],
            rest: "__args",
            body: [{ type: "ExprStmt", expression: { type: "Call", callee: id("super"), args: [{ type: "Spread", argument: id("__args") }] } }],
          }
        : { params: [], rest: null, body: [] };
    }
    // campos de instancia: depois do super(...) (classe derivada) ou no inicio do construtor
    const isSuper = (st: Stmt) =>
      st.type === "ExprStmt" && st.expression.type === "Call" && st.expression.callee.type === "Identifier" && st.expression.callee.name === "super";
    const at = derived ? ctor.body.findIndex(isSuper) + 1 : 0;
    ctor.body = [...ctor.body.slice(0, at), ...fields, ...ctor.body.slice(at)];

    const body: Stmt[] = [
      { type: "FunctionDecl", name: cls, params: ctor.params, rest: ctor.rest, body: ctor.body },
      call("__mkclass", [id(cls), id("__sup")]),
      ...members,
      { type: "Return", argument: id(cls) },
    ];
    const factory: Expr = { type: "Function", name: null, params: ["__sup"], body, arrow: false };
    return { name, expr: { type: "Call", callee: factory, args: [parent] } };
  }

  private tmpName(): string {
    return `__d${this.tmpCount++}`;
  }

  /** declaracoes `let a, b;` dos temporarios criados pelo contexto atual */
  private takeHoisted(): Stmt[] {
    const names = this.hoist ?? [];
    this.hoist = null;
    return names.length ? [{ type: "VarDecl", kind: "let", declarations: names.map((name) => ({ name, init: null })) }] : [];
  }

  /** `(params) { corpo }`: parametros com padrao/rest/desestruturacao viram um prologo no corpo */
  private parseFunctionTail(isAsync = false, isGen = false): { params: string[]; rest: string | null; body: Stmt[]; length: number } {
    const saved = this.hoist;
    const savedAsync = this.inAsync;
    const savedGen = this.inGen;
    this.hoist = [];
    this.inAsync = isAsync;
    this.inGen = isGen;
    const pl = this.parseParamList();
    let block = this.parseBlock().body;
    if (isAsync && isGen) block = this.agenWrap(block);
    else if (isAsync) block = this.asyncWrap(block);
    else if (isGen) block = this.genWrap(block);
    const hoisted = this.takeHoisted();
    this.hoist = saved;
    this.inAsync = savedAsync;
    this.inGen = savedGen;
    if (pl.rest !== "arguments" && !pl.params.includes("arguments") && usesArguments(block)) {
      // `arguments`: todos os parametros passam a vir de um resto chamado `arguments` (um array de verdade)
      const arg = ident("arguments");
      const decls: { name: string; init: Expr | null }[] = pl.params.map((p, i) => ({
        name: p,
        init: { type: "Member", object: arg, property: num(i), computed: true },
      }));
      if (pl.rest !== null) {
        decls.push({
          name: pl.rest,
          init: { type: "Call", callee: { type: "Member", object: arg, property: ident("slice"), computed: false }, args: [num(pl.params.length)] },
        });
      }
      const argDecl: Stmt[] = decls.length ? [{ type: "VarDecl", kind: "let", declarations: decls }] : [];
      const mark: Stmt = { type: "ExprStmt", expression: { type: "Call", callee: ident("__markargs"), args: [arg] } };
      return { params: [], rest: "arguments", body: [...hoisted, mark, ...argDecl, ...pl.prologue, ...block], length: pl.length };
    }
    return { params: pl.params, rest: pl.rest, body: [...hoisted, ...pl.prologue, ...block], length: pl.length };
  }

  private isMemberName(t: Token): boolean {
    return t.type === "ident" || t.type === "keyword" || t.type === "str" || t.type === "num" || (t.type === "punct" && (t.value === "[" || t.value === "*"));
  }

  /** corpo de `function*`: `return __gen(() => { corpo })` (o `yield` vira `__yield(x)`, que suspende uma corrotina) */
  private genWrap(body: Stmt[]): Stmt[] {
    const inner: Expr = { type: "Function", name: null, params: [], rest: null, body, arrow: true };
    return [{ type: "Return", argument: { type: "Call", callee: ident("__gen"), args: [inner] } }];
  }

  /** corpo de `async function*`: `return __agen((__ag) => { corpo })`; `yield x` vira `__ayield(__ag, x)` e `await` segue valendo */
  private agenWrap(body: Stmt[]): Stmt[] {
    const inner: Expr = { type: "Function", name: null, params: ["__ag"], rest: null, body, arrow: true };
    return [{ type: "Return", argument: { type: "Call", callee: ident("__agen"), args: [inner] } }];
  }

  /** corpo de funcao async: `return __async(() => { corpo })` (o `await` vira `__await(x)`, que suspende uma corrotina) */
  private asyncWrap(body: Stmt[]): Stmt[] {
    const inner: Expr = { type: "Function", name: null, params: [], rest: null, body, arrow: true };
    return [{ type: "Return", argument: { type: "Call", callee: ident("__async"), args: [inner] } }];
  }

  private parseParamList(): ParamList {
    this.expectPunct("(");
    const params: string[] = [];
    const prologue: Stmt[] = [];
    let rest: string | null = null;
    let length = 0;
    let counting = true;
    const letDecls = (decls: { name: string; init: Expr | null }[]): Stmt => ({ type: "VarDecl", kind: "let", declarations: decls });
    while (!this.isPunct(")")) {
      if (this.eatPunct("...")) {
        if (this.isPunct("[") || this.isPunct("{")) {
          const pat = this.parseBindingPattern();
          rest = this.tmpName();
          const decls: { name: string; init: Expr | null }[] = [];
          this.lower(pat, ident(rest), this.declSink(decls));
          prologue.push(letDecls(decls));
        } else {
          rest = this.expectIdent();
        }
        break;
      }
      let pat: Pat | null = null;
      let name: string;
      if (this.isPunct("[") || this.isPunct("{")) {
        pat = this.parseBindingPattern();
        name = this.tmpName();
      } else {
        name = this.expectIdent();
      }
      params.push(name);
      if (counting && !this.isPunct("=")) length++;
      else counting = false;
      if (this.eatPunct("=")) {
        const def = this.parseAssignment();
        // if (p === undefined) p = padrao;
        prologue.push({
          type: "If",
          test: { type: "Binary", op: "===", left: ident(name), right: { type: "UndefinedLiteral" } },
          consequent: { type: "ExprStmt", expression: { type: "Assign", op: "=", target: ident(name), value: def } },
          alternate: null,
        });
      }
      if (pat) {
        const decls: { name: string; init: Expr | null }[] = [];
        this.lower(pat, ident(name), this.declSink(decls));
        prologue.push(letDecls(decls));
      }
      if (!this.eatPunct(",")) break;
    }
    this.expectPunct(")");
    return { params, rest, prologue, length };
  }

  // ---------- desestruturacao ----------
  private parseBindingPattern(): Pat {
    if (this.eatPunct("[")) {
      const items: (PatItem | null)[] = [];
      let rest: Pat | null = null;
      while (!this.isPunct("]")) {
        if (this.eatPunct(",")) {
          items.push(null); // [a, , b]
          continue;
        }
        if (this.eatPunct("...")) {
          rest = this.parseBindingPattern();
          break;
        }
        items.push(this.parseBindingItem());
        if (!this.eatPunct(",")) break;
      }
      this.expectPunct("]");
      return { k: "arr", items, rest };
    }
    if (this.eatPunct("{")) {
      const items: { key: string; computed: Expr | null; item: PatItem }[] = [];
      let rest: Pat | null = null;
      while (!this.isPunct("}")) {
        if (this.eatPunct("...")) {
          rest = this.parseBindingPattern();
          break;
        }
        let key = "";
        let computed: Expr | null = null;
        const k = this.cur;
        if (this.eatPunct("[")) {
          computed = this.parseAssignment();
          this.expectPunct("]");
        } else if (k.type === "ident" || k.type === "keyword" || k.type === "str" || k.type === "num") {
          this.next();
          key = k.value;
        } else {
          this.fail("Esperada chave no padrao de desestruturacao");
        }
        let item: PatItem;
        if (this.eatPunct(":")) {
          item = this.parseBindingItem();
        } else {
          if (k.type !== "ident") this.fail("Esperado dois-pontos no padrao");
          item = { pat: { k: "leaf", target: ident(k.value) }, def: this.eatPunct("=") ? this.parseAssignment() : null };
        }
        items.push({ key, computed, item });
        if (!this.eatPunct(",")) break;
      }
      this.expectPunct("}");
      return { k: "obj", items, rest };
    }
    return { k: "leaf", target: ident(this.expectIdent()) };
  }

  private parseBindingItem(): PatItem {
    const pat = this.parseBindingPattern();
    return { pat, def: this.eatPunct("=") ? this.parseAssignment() : null };
  }

  /** Reinterpreta `[a, b] = ...` / `({x, y} = ...)` (ja lidos como literais) como padrao. */
  private exprToPat(e: Expr): Pat {
    const item = (x: Expr): PatItem =>
      x.type === "Assign" && x.op === "=" ? { pat: this.exprToPat(x.target), def: x.value } : { pat: this.exprToPat(x), def: null };
    switch (e.type) {
      case "Identifier":
      case "Member":
        return { k: "leaf", target: e };
      case "ArrayLiteral": {
        const items: (PatItem | null)[] = [];
        let rest: Pat | null = null;
        e.elements.forEach((el, i) => {
          if (el.type === "Spread") {
            if (i !== e.elements.length - 1) this.fail("O resto (...) deve ser o ultimo elemento");
            rest = this.exprToPat(el.argument);
          } else {
            items.push(item(el));
          }
        });
        return { k: "arr", items, rest };
      }
      case "ObjectLiteral": {
        const items: { key: string; computed: Expr | null; item: PatItem }[] = [];
        let rest: Pat | null = null;
        for (const p of e.properties) {
          if (p.kind === "spread") rest = this.exprToPat(p.value);
          else if (p.kind) this.fail("Alvo de atribuicao invalido");
          else items.push({ key: p.key, computed: p.computed ?? null, item: item(p.value) });
        }
        return { k: "obj", items, rest };
      }
      default:
        return this.fail("Alvo de atribuicao invalido");
    }
  }

  /** variaveis `let/const a = ..., b = ...`: o padrao vira declaradores em sequencia */
  private declSink(decls: { name: string; init: Expr | null }[]): Sink {
    return {
      temp: (value) => {
        if (value.type === "Identifier") return value;
        const name = this.tmpName();
        decls.push({ name, init: value });
        return ident(name);
      },
      bind: (target, value) => {
        if (target.type !== "Identifier") this.fail("Declaracao so aceita nomes de variavel");
        decls.push({ name: target.name, init: value });
      },
    };
  }

  /** atribuicao `[a, b] = ...`: o padrao vira uma sequencia de atribuicoes */
  private assignSink(exprs: Expr[]): Sink {
    return {
      temp: (value) => {
        if (value.type === "Identifier") return value;
        if (!this.hoist) this.fail("Atribuicao com desestruturacao nao suportada neste contexto");
        const name = this.tmpName();
        this.hoist!.push(name);
        exprs.push({ type: "Assign", op: "=", target: ident(name), value });
        return ident(name);
      },
      bind: (target, value) => {
        exprs.push({ type: "Assign", op: "=", target, value });
      },
    };
  }

  private lower(pat: Pat, src: Expr, sink: Sink): void {
    const lowerItem = (item: PatItem, value: Expr): void => {
      if (item.def) {
        const t = sink.temp(value);
        const v: Expr = {
          type: "Conditional",
          test: { type: "Binary", op: "===", left: t, right: { type: "UndefinedLiteral" } },
          consequent: item.def,
          alternate: t,
        };
        this.lower(item.pat, v, sink);
      } else {
        this.lower(item.pat, value, sink);
      }
    };
    switch (pat.k) {
      case "leaf":
        return sink.bind(pat.target, src);
      case "arr": {
        const t = sink.temp(src.type === "ArrayLiteral" ? src : { type: "Call", callee: ident("__toarrn"), args: [src, num(pat.rest ? -1 : pat.items.length)] });
        pat.items.forEach((it, i) => {
          if (it) lowerItem(it, { type: "Member", object: t, property: num(i), computed: true });
        });
        if (pat.rest) {
          this.lower(pat.rest, { type: "Call", callee: ident("__restarr"), args: [t, num(pat.items.length)] }, sink);
        }
        return;
      }
      case "obj": {
        const t = sink.temp(src);
        for (const { key, computed, item } of pat.items) {
          const member: Expr = computed
            ? { type: "Member", object: t, property: computed, computed: true }
            : /^[A-Za-z_$][\w$]*$/.test(key)
              ? { type: "Member", object: t, property: ident(key), computed: false }
              : { type: "Member", object: t, property: { type: "StringLiteral", value: key }, computed: true };
          lowerItem(item, member);
        }
        if (pat.rest) {
          const used: Expr = {
            type: "ArrayLiteral",
            elements: pat.items.map(({ key, computed }) => computed ?? ({ type: "StringLiteral", value: key } as Expr)),
          };
          this.lower(pat.rest, { type: "Call", callee: ident("__objrest"), args: [t, used] }, sink);
        }
        return;
      }
    }
  }
  private parseFor(): Stmt {
    this.expectKeyword("for");
    let isAwait = false;
    if (this.cur.type === "ident" && this.cur.value === "await") {
      this.next();
      isAwait = true;
    }
    this.expectPunct("(");
    let init: Stmt | null = null;
    if (this.isPunct(";")) {
      this.next();
    } else {
      const savedNoIn = this.noIn;
      this.noIn = true;
      if (this.isKeyword("var") || this.isKeyword("let") || this.isKeyword("const")) {
        init = this.parseVarDecl();
      } else {
        init = { type: "ExprStmt", expression: this.parseExpression() };
      }
      this.noIn = savedNoIn;
      // for (const x of lista) / for (const k in objeto)
      if (this.cur.type === "ident" && (this.cur.value === "of" || this.cur.value === "in")) {
        return this.finishForEach(init!, isAwait);
      }
      if (isAwait) this.fail("Esperado 'of' depois de 'for await'");
      this.expectPunct(";");
    }
    const test = this.isPunct(";") ? null : this.parseExpression();
    this.expectPunct(";");
    const update = this.isPunct(")") ? null : this.parseExpression();
    this.expectPunct(")");
    return { type: "For", init, test, update, body: this.parseStatement() };
  }

  private forEachCount = 0;

  /**
   * Reescreve `for (x of expr) corpo` (e `for (k in expr)`) como um `for` comum:
   *   { const $a = expr; for (let $i = 0; $i < $a.length; $i++) { const x = $a[$i]; corpo } }
   * Para `in`, itera sobre `Object.keys(expr)`.
   */
  private finishForEach(init: Stmt, isAwait = false): Stmt {
    const isIn = this.next().value === "in";
    if (isIn && isAwait) this.fail("'for await' so aceita 'of'");
    let name: string;
    let kind: "var" | "let" | "const" | null = null;
    const pattern = this.forPattern;
    this.forPattern = null;
    if (init.type === "VarDecl" && init.declarations.length === 1 && !init.declarations[0]!.init) {
      name = init.declarations[0]!.name;
      kind = init.kind;
    } else if (init.type === "ExprStmt" && init.expression.type === "Identifier") {
      name = init.expression.name;
    } else {
      return this.fail("Esperada uma variável em for...of / for...in");
    }
    let source = this.parseExpression();
    this.expectPunct(")");
    const body = this.parseStatement();

    const id = this.forEachCount++;
    const arr = `__fe${id}_a`;
    const idx = `__fe${id}_i`;
    const ident = (n: string): Expr => ({ type: "Identifier", name: n });
    if (isIn) {
      source = { type: "Call", callee: { type: "Member", object: ident("Object"), property: ident("keys"), computed: false }, args: [source] };
    }
    const element: Expr = isIn ? { type: "Member", object: ident(arr), property: ident(idx), computed: true } : ident(`__fe${id}_x`);
    const patternDecls: { name: string; init: Expr | null }[] = [];
    if (pattern && kind) {
      const e = `__fe${id}_e`;
      patternDecls.push({ name: e, init: element });
      this.lower(pattern, ident(e), this.declSink(patternDecls));
    }
    const bind: Stmt = pattern
      ? { type: "VarDecl", kind: kind!, declarations: patternDecls }
      : kind
      ? { type: "VarDecl", kind, declarations: [{ name, init: element }] }
      : { type: "ExprStmt", expression: { type: "Assign", op: "=", target: ident(name), value: element } };
    if (!isIn) return this.forOfLoop(id, source, bind, body, isAwait);
    return {
      type: "Block",
      body: [
        { type: "VarDecl", kind: "const", declarations: [{ name: arr, init: source }] },
        {
          type: "For",
          init: { type: "VarDecl", kind: "let", declarations: [{ name: idx, init: { type: "NumberLiteral", value: 0, raw: "0" } }] },
          test: {
            type: "Binary", op: "<", left: ident(idx),
            right: { type: "Member", object: ident(arr), property: ident("length"), computed: false },
          },
          update: { type: "Update", op: "++", prefix: false, argument: ident(idx) },
          body: { type: "Block", body: [bind, body] },
        },
      ],
    };
  }

  /**
   * for (x of fonte) corpo, com o protocolo de iteracao:
   *   { const A = fonte; const IT = __iterof(A); let I = 0;
   *     for (;;) { let X; if (IT === null) { if (I >= A.length) break; X = A[I]; I++; } else { const R = IT.next(); if (R.done) break; X = R.value; }
   *                bind(x = X); corpo } }
   * Arrays e textos (IT === null) sao percorridos por indice; o resto pelo iterador (Symbol.iterator).
   * `for await`: IT = __aiter(A) e cada `next()` e aguardado (R = await IT.next()).
   */
  private forOfLoop(id: number, source: Expr, bind: Stmt, body: Stmt, isAwait: boolean): Stmt {
    const A = `__fe${id}_a`;
    const IT = `__fe${id}_it`;
    const I = `__fe${id}_i`;
    const X = `__fe${id}_x`;
    const R = `__fe${id}_r`;
    const C = `__fe${id}_c`; // "o iterador precisa ser fechado": verdadeiro enquanto o corpo de uma volta executa
    const member = (o: Expr, p: string): Expr => ({ type: "Member", object: o, property: ident(p), computed: false });
    const decl = (kind: "let" | "const", name: string, init: Expr | null): Stmt => ({ type: "VarDecl", kind, declarations: [{ name, init }] });
    const stmt = (e: Expr): Stmt => ({ type: "ExprStmt", expression: e });
    const brk: Stmt = { type: "Break" };
    const next: Expr = { type: "Call", callee: member(ident(IT), "next"), args: [] };
    const step: Stmt[] = [
      decl("const", R, isAwait ? { type: "Call", callee: ident("__await"), args: [next] } : next),
      { type: "If", test: member(ident(R), "done"), consequent: brk, alternate: null },
      stmt({ type: "Assign", op: "=", target: ident(C), value: { type: "BooleanLiteral", value: true } }),
      stmt({ type: "Assign", op: "=", target: ident(X), value: member(ident(R), "value") }),
    ];
    const pick: Stmt = isAwait
      ? { type: "Block", body: step }
      : {
          type: "If",
          test: { type: "Binary", op: "===", left: ident(IT), right: { type: "NullLiteral" } },
          consequent: {
            type: "Block",
            body: [
              { type: "If", test: { type: "Binary", op: ">=", left: ident(I), right: member(ident(A), "length") }, consequent: brk, alternate: null },
              stmt({ type: "Assign", op: "=", target: ident(X), value: { type: "Member", object: ident(A), property: ident(I), computed: true } }),
              stmt({ type: "Update", op: "++", prefix: false, argument: ident(I) }),
            ],
          },
          alternate: { type: "Block", body: step },
        };
    return {
      type: "Block",
      body: [
        decl("const", A, source),
        decl("const", IT, { type: "Call", callee: ident(isAwait ? "__aiter" : "__iterof"), args: [ident(A)] }),
        decl("let", I, num(0)),
        decl("let", C, { type: "BooleanLiteral", value: false }),
        {
          // saida antes do fim (break, return, throw, continue de laco externo): chama iterador.return(), como no JS
          type: "Try",
          param: null,
          handler: null,
          block: [
            {
              type: "For",
              init: null,
              test: null,
              update: { type: "Assign", op: "=", target: ident(C), value: { type: "BooleanLiteral", value: false } },
              body: { type: "Block", body: [decl("let", X, null), pick, bind, body] },
            },
          ],
          finalizer: [
            {
              type: "If",
              test: ident(C),
              consequent: stmt(
                isAwait
                  ? { type: "Call", callee: ident("__await"), args: [{ type: "Call", callee: ident("__iterclose"), args: [ident(IT)] }] }
                  : { type: "Call", callee: ident("__iterclose"), args: [ident(IT)] },
              ),
              alternate: null,
            },
          ],
        },
      ],
    };
  }

  // ---------- expressões ----------
  parseExpression(): Expr {
    return this.parseAssignment();
  }

  private parseAssignment(): Expr {
    if (this.inGen && this.cur.type === "ident" && this.cur.value === "yield") {
      const line = this.cur.line;
      this.next();
      const star = this.eatPunct("*");
      const c = this.cur;
      const noArg = c.type === "eof" || c.line !== line || (c.type === "punct" && [")", "]", "}", ",", ";", ":"].includes(c.value));
      const arg: Expr = star || !noArg ? this.parseAssignment() : { type: "UndefinedLiteral" };
      if (this.inAsync) return { type: "Call", callee: ident(star ? "__ayieldstar" : "__ayield"), args: [ident("__ag"), arg] };
      return { type: "Call", callee: ident(star ? "__yieldstar" : "__yield"), args: [arg] };
    }
    const arrow = this.tryParseArrow();
    if (arrow) return arrow;

    const left = this.parseConditional();
    if (this.isPunct("=") && (left.type === "ArrayLiteral" || left.type === "ObjectLiteral")) {
      this.next();
      const value = this.parseAssignment();
      const exprs: Expr[] = [];
      const sink = this.assignSink(exprs);
      const src = sink.temp(value);
      this.lower(this.exprToPat(left), src, sink);
      exprs.push(src); // o valor da expressao e o lado direito
      return { type: "Sequence", exprs };
    }
    if (this.cur.type === "punct" && ASSIGN_OPS.has(this.cur.value)) {
      if (left.type !== "Identifier" && left.type !== "Member") this.fail("Alvo de atribuição inválido");
      const op = this.next().value;
      const value = this.parseAssignment();
      return { type: "Assign", op, target: left, value };
    }
    return left;
  }

  /** `(` em `start` abre uma lista de parametros de arrow (o `)` correspondente e seguido de `=>`)? */
  private parensThenArrow(start: number): boolean {
    let depth = 0;
    let i = start;
    for (; i < this.tokens.length; i++) {
      const t = this.tokens[i]!;
      if (t.type === "punct" && t.value === "(") depth++;
      else if (t.type === "punct" && t.value === ")") {
        depth--;
        if (depth === 0) break;
      } else if (t.type === "eof") return false;
    }
    const after = this.tokens[i + 1];
    return !!after && after.type === "punct" && after.value === "=>";
  }

  private tryParseArrow(): Expr | null {
    let isAsync = false;
    if (this.cur.type === "ident" && this.cur.value === "async" && this.peek().line === this.cur.line) {
      const n = this.peek();
      if ((n.type === "ident" && this.is("punct", "=>", this.peek(2))) || (this.is("punct", "(", n) && this.parensThenArrow(this.pos + 1))) {
        this.next();
        isAsync = true;
      }
    }
    // x => ...
    if (this.cur.type === "ident" && this.is("punct", "=>", this.peek())) {
      const name = this.next().value;
      this.next(); // =>
      return this.parseArrowBody({ params: [name], rest: null, prologue: [], length: 1 }, isAsync);
    }
    // (a, b) => ...
    if (this.isPunct("(") && this.parensThenArrow(this.pos)) {
      const pl = this.parseParamList();
      this.expectPunct("=>");
      return this.parseArrowBody(pl, isAsync);
    }
    return null;
  }

  private parseArrowBody(pl: ParamList, isAsync = false): Expr {
    const saved = this.hoist;
    const savedAsync = this.inAsync;
    const savedGen = this.inGen;
    this.hoist = [];
    this.inAsync = isAsync;
    this.inGen = false;
    let body: Stmt[];
    if (this.isPunct("{")) {
      body = this.parseBlock().body;
    } else {
      body = [{ type: "Return", argument: this.parseAssignment() }];
    }
    if (isAsync) body = this.asyncWrap(body);
    const hoisted = this.takeHoisted();
    this.hoist = saved;
    this.inAsync = savedAsync;
    this.inGen = savedGen;
    return { type: "Function", name: null, params: pl.params, rest: pl.rest, length: pl.length, body: [...hoisted, ...pl.prologue, ...body], arrow: true };
  }
  private parseConditional(): Expr {
    const test = this.parseBinary(0);
    if (this.eatPunct("?")) {
      const consequent = this.parseAssignment();
      this.expectPunct(":");
      const alternate = this.parseAssignment();
      return { type: "Conditional", test, consequent, alternate };
    }
    return test;
  }

  private parseBinary(minPrec: number): Expr {
    let left = this.parseUnary();
    for (;;) {
      const t = this.cur;
      if (t.type !== "punct" && !(t.type === "ident" && (t.value === "instanceof" || (t.value === "in" && !this.noIn)))) break;
      const prec = BINARY_PRECEDENCE[t.value];
      if (prec === undefined || prec <= minPrec) break;
      this.next();
      // '**' é associativo à direita
      const right = this.parseBinary(t.value === "**" ? prec - 1 : prec);
      if (t.value === "&&" || t.value === "||" || t.value === "??") {
        left = { type: "Logical", op: t.value, left, right };
      } else if (t.value === "in") {
        left = { type: "Call", callee: ident("__in"), args: [left, right] };
      } else {
        left = { type: "Binary", op: t.value, left, right };
      }
    }
    return left;
  }

  private parseUnary(): Expr {
    const t = this.cur;
    if (t.type === "punct" && (t.value === "!" || t.value === "-" || t.value === "+" || t.value === "~")) {
      this.next();
      return { type: "Unary", op: t.value, argument: this.parseUnary() };
    }
    if (t.type === "ident" && t.value === "await" && this.inAsync && this.peek().line === t.line) {
      this.next();
      return { type: "Call", callee: ident("__await"), args: [this.parseUnary()] };
    }
    if (t.type === "keyword" && t.value === "typeof") {
      this.next();
      return { type: "Unary", op: "typeof", argument: this.parseUnary() };
    }
    if ((t.type === "keyword" || t.type === "ident") && t.value === "delete") {
      this.next();
      const arg = this.parseUnary();
      if (arg.type === "Member") {
        const key: Expr = arg.computed ? arg.property : { type: "StringLiteral", value: (arg.property as { name: string }).name };
        return { type: "Call", callee: ident("__delete"), args: [arg.object, key] };
      }
      return { type: "Sequence", exprs: [arg, { type: "BooleanLiteral", value: true }] };
    }
    if (t.type === "punct" && (t.value === "++" || t.value === "--")) {
      this.next();
      return { type: "Update", op: t.value, prefix: true, argument: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    const expr = this.parseCallMember();
    if (this.cur.type === "punct" && (this.cur.value === "++" || this.cur.value === "--")) {
      const op = this.next().value as "++" | "--";
      return { type: "Update", op, prefix: false, argument: expr };
    }
    return expr;
  }

  private parseCallMember(): Expr {
    let expr: Expr;
    if (this.isKeyword("new")) {
      this.next();
      let callee = this.parsePrimary();
      while (this.isPunct(".")) {
        this.next();
        callee = { type: "Member", object: callee, property: { type: "Identifier", name: this.expectIdent() }, computed: false };
      }
      const args = this.isPunct("(") ? this.parseArgs() : [];
      expr = { type: "New", callee, args };
    } else {
      expr = this.parsePrimary();
    }
    // a?.b: `(t = a) == null ? undefined : t.b` (a cadeia inteira que vem depois entra no ramo falso)
    const guards: { t: string; init: Expr }[] = [];
    const guard = (init: Expr): Expr => {
      if (!this.hoist) this.fail("Encadeamento opcional (?.) nao suportado neste contexto");
      const t = this.tmpName();
      this.hoist!.push(t);
      guards.push({ t, init });
      return { type: "Identifier", name: t };
    };
    for (;;) {
      if (this.eatPunct("?.")) {
        if (this.isPunct("(")) {
          // f?.(args): se f e um membro (o.f), o objeto vira o this da chamada
          if (expr.type === "Member") {
            const o = guard({ type: "Sequence", exprs: [] });
            guards.pop();
            const ot = (o as { name: string }).name;
            const tf = this.tmpName();
            this.hoist!.push(tf);
            const prop = (expr as { property: Expr; computed: boolean });
            const callee: Expr = { type: "Member", object: { type: "Identifier", name: ot }, property: prop.property, computed: prop.computed };
            guards.push({ t: tf, init: { type: "Sequence", exprs: [{ type: "Assign", op: "=", target: { type: "Identifier", name: ot }, value: (expr as { object: Expr }).object }, callee] } });
            expr = { type: "Call", callee: { type: "Member", object: { type: "Identifier", name: ot }, property: prop.property, computed: prop.computed }, args: this.parseArgs() };
          } else {
            expr = { type: "Call", callee: guard(expr), args: this.parseArgs() };
          }
        } else if (this.eatPunct("[")) {
          const object = guard(expr);
          const property = this.parseExpression();
          this.expectPunct("]");
          expr = { type: "Member", object, property, computed: true };
        } else {
          const name = this.cur.type === "ident" || this.cur.type === "keyword" ? this.next().value : this.fail("Esperado nome de propriedade");
          expr = { type: "Member", object: guard(expr), property: { type: "Identifier", name }, computed: false };
        }
      } else if (this.eatPunct(".")) {
        const name = this.cur.type === "ident" || this.cur.type === "keyword" ? this.next().value : this.fail("Esperado nome de propriedade");
        expr = { type: "Member", object: expr, property: { type: "Identifier", name }, computed: false };
      } else if (this.eatPunct("[")) {
        const property = this.parseExpression();
        this.expectPunct("]");
        expr = { type: "Member", object: expr, property, computed: true };
      } else if (this.isPunct("(")) {
        expr = { type: "Call", callee: expr, args: this.parseArgs() };
      } else {
        break;
      }
    }
    for (let i = guards.length - 1; i >= 0; i--) {
      const { t, init } = guards[i]!;
      const id: Expr = { type: "Identifier", name: t };
      const isNull: Expr = {
        type: "Logical", op: "||",
        left: { type: "Binary", op: "===", left: { type: "Assign", op: "=", target: id, value: init }, right: { type: "UndefinedLiteral" } },
        right: { type: "Binary", op: "===", left: id, right: { type: "NullLiteral" } },
      };
      expr = { type: "Conditional", test: isNull, consequent: { type: "UndefinedLiteral" }, alternate: expr };
    }
    return expr;
  }

  private parseArgs(): Expr[] {
    this.expectPunct("(");
    const args: Expr[] = [];
    if (!this.isPunct(")")) {
      do {
        if (this.isPunct(")")) break; // virgula final
        args.push(this.eatPunct("...") ? { type: "Spread", argument: this.parseAssignment() } : this.parseAssignment());
      } while (this.eatPunct(","));
    }
    this.expectPunct(")");
    return args;
  }

  private parsePrimary(): Expr {
    const t = this.cur;
    switch (t.type) {
      case "num":
        this.next();
        return { type: "NumberLiteral", value: Number(t.value), raw: t.value };
      case "str":
        this.next();
        return { type: "StringLiteral", value: t.value };
      case "regex":
        this.next();
        // /corpo/flags vira new RegExp("corpo", "flags")
        return {
          type: "New",
          callee: { type: "Identifier", name: "RegExp" },
          args: [{ type: "StringLiteral", value: t.value }, { type: "StringLiteral", value: t.flags ?? "" }],
        };
      case "template": {
        this.next();
        const { quasis, exprs } = t.template!;
        // `a${x}b` vira "a" + (x) + "b"; o primeiro texto (mesmo vazio) força concatenação de strings
        let result: Expr = { type: "StringLiteral", value: quasis[0]! };
        exprs.forEach((src, i) => {
          const sub = new Parser(tokenize(src));
          sub.inAsync = this.inAsync;
          sub.inGen = this.inGen;
          sub.hoist = this.hoist;
          sub.tmpCount = this.tmpCount;
          const expr = sub.parseExpression();
          this.tmpCount = sub.tmpCount;
          if (sub.cur.type !== "eof") sub.fail("Esperado fim da expressão do template");
          result = { type: "Binary", op: "+", left: result, right: expr };
          const text = quasis[i + 1]!;
          if (text !== "") result = { type: "Binary", op: "+", left: result, right: { type: "StringLiteral", value: text } };
        });
        return result;
      }
      case "ident":
        if (t.value === "async" && this.is("keyword", "function", this.peek()) && this.peek().line === t.line) {
          this.next();
          this.next();
          const isGen = this.eatPunct("*");
          const name = this.cur.type === "ident" ? this.next().value : null;
          const { params, rest, body, length } = this.parseFunctionTail(true, isGen);
          return namedFnExpr({ type: "Function", name, params, rest, body, length, arrow: false });
        }
        this.next();
        return { type: "Identifier", name: t.value };
      case "keyword":
        switch (t.value) {
          case "true":
          case "false":
            this.next();
            return { type: "BooleanLiteral", value: t.value === "true" };
          case "null":
            this.next();
            return { type: "NullLiteral" };
          case "undefined":
            this.next();
            return { type: "UndefinedLiteral" };
          case "class":
            return this.parseClass().expr;
          case "function": {
            this.next();
            const isGen = this.eatPunct("*");
            const name = this.cur.type === "ident" ? this.next().value : null;
            const { params, rest, body, length } = this.parseFunctionTail(false, isGen);
            return namedFnExpr({ type: "Function", name, params, rest, body, length, arrow: false });
          }
        }
        break;
      case "punct":
        if (t.value === "(") {
          this.next();
          const e = this.parseExpression();
          this.expectPunct(")");
          return e;
        }
        if (t.value === "[") {
          this.next();
          const elements: Expr[] = [];
          while (!this.isPunct("]")) {
            elements.push(this.eatPunct("...") ? { type: "Spread", argument: this.parseAssignment() } : this.parseAssignment());
            if (!this.eatPunct(",")) break;
          }
          this.expectPunct("]");
          return { type: "ArrayLiteral", elements };
        }
        if (t.value === "{") {
          this.next();
          const properties: { key: string; value: Expr; kind?: "get" | "set" | "spread"; computed?: Expr }[] = [];
          while (!this.isPunct("}")) {
            if (this.eatPunct("...")) {
              properties.push({ key: "", value: this.parseAssignment(), kind: "spread" });
              if (!this.eatPunct(",")) break;
              continue;
            }
            let isAsync = false;
            if (this.cur.type === "ident" && this.cur.value === "async" && this.isMemberName(this.peek()) && this.peek().line === this.cur.line) {
              this.next();
              isAsync = true;
            }
            const isGen = this.eatPunct("*");
            let k = this.cur;
            let computed: Expr | undefined;
            const readKey = (): void => {
              if (this.eatPunct("[")) {
                computed = this.parseAssignment();
                this.expectPunct("]");
                k = { type: "ident", value: "", line: k.line, col: k.col } as Token;
                return;
              }
              k = this.cur;
              if (k.type !== "ident" && k.type !== "str" && k.type !== "num" && k.type !== "keyword") {
                this.fail("Esperada chave de objeto");
              }
              this.next();
            };
            readKey();
            const nt = this.cur;
            if ((k.value === "get" || k.value === "set") && k.type === "ident" && !computed && !isGen && (nt.type === "ident" || nt.type === "keyword" || nt.type === "str" || nt.type === "num" || (nt.type === "punct" && nt.value === "["))) {
              const kind = k.value as "get" | "set";
              readKey();
              const { params, rest, body, length } = this.parseFunctionTail();
              properties.push({ key: k.value, kind, computed, value: { type: "Function", name: k.value, params, rest, body, length, arrow: false } });
            } else if (this.eatPunct(":")) {
              properties.push({ key: k.value, computed, value: this.parseAssignment() });
            } else if (this.isPunct("(")) {
              // metodo: { nome(a, b) { ... } }
              const { params, rest, body, length } = this.parseFunctionTail(isAsync, isGen);
              properties.push({ key: k.value, computed, value: { type: "Function", name: k.value, params, rest, body, length, arrow: false } });
            } else if (k.type === "ident" && !computed) {
              // shorthand; { x = 1 } so faz sentido como padrao de desestruturacao (vira x: x = 1)
              const value: Expr = this.eatPunct("=")
                ? { type: "Assign", op: "=", target: ident(k.value), value: this.parseAssignment() }
                : ident(k.value);
              properties.push({ key: k.value, value });
            } else {
              this.fail("Esperado ':'");
            }
            if (!this.eatPunct(",")) break;
          }
          this.expectPunct("}");
          return { type: "ObjectLiteral", properties };
        }
        break;
    }
    return this.fail("Expressão inesperada");
  }
}
