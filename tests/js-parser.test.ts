import { describe, expect, it } from "vitest";
import { tokenize } from "../src/js/lexer";
import { parse } from "../src/js/parser";

describe("lexer", () => {
  it("tokeniza números, strings, identificadores e operadores", () => {
    const toks = tokenize(`let x = 1.5 + "a\\n"; // comentário`);
    expect(toks.map((t) => [t.type, t.value])).toEqual([
      ["keyword", "let"],
      ["ident", "x"],
      ["punct", "="],
      ["num", "1.5"],
      ["punct", "+"],
      ["str", "a\n"],
      ["punct", ";"],
      ["eof", ""],
    ]);
  });

  it("casa o operador mais longo", () => {
    expect(tokenize("a === b").map((t) => t.value)).toEqual(["a", "===", "b", ""]);
  });

  it("reporta erro com linha e coluna", () => {
    expect(() => tokenize("let a = #;")).toThrow(/1:9/);
  });
});

describe("parser", () => {
  it("respeita precedência de operadores", () => {
    const { body } = parse("1 + 2 * 3;");
    expect(body[0]).toEqual({
      type: "ExprStmt",
      expression: {
        type: "Binary",
        op: "+",
        left: { type: "NumberLiteral", value: 1, raw: "1" },
        right: {
          type: "Binary",
          op: "*",
          left: { type: "NumberLiteral", value: 2, raw: "2" },
          right: { type: "NumberLiteral", value: 3, raw: "3" },
        },
      },
    });
  });

  it("faz ** associativo à direita", () => {
    const { body } = parse("2 ** 3 ** 2;");
    const e = (body[0] as any).expression;
    expect(e.op).toBe("**");
    expect(e.right.op).toBe("**");
  });

  it("parseia função, if, for e while", () => {
    const prog = parse(`
      function fib(n) {
        if (n < 2) return n;
        return fib(n - 1) + fib(n - 2);
      }
      for (let i = 0; i < 10; i++) { fib(i); }
      while (true) break;
    `);
    expect(prog.body.map((s) => s.type)).toEqual(["FunctionDecl", "For", "While"]);
  });

  it("parseia arrow functions", () => {
    const { body } = parse("const f = (a, b) => a + b; const g = x => { return x; };");
    const f = (body[0] as any).declarations[0].init;
    expect(f).toMatchObject({ type: "Function", arrow: true, params: ["a", "b"] });
    const g = (body[1] as any).declarations[0].init;
    expect(g).toMatchObject({ type: "Function", arrow: true, params: ["x"] });
  });

  it("parseia membros, chamadas, arrays e objetos", () => {
    const { body } = parse(`document.getElementById("a").onclick = () => { items[0] = { n: 1, s }; };`);
    expect(body[0]).toMatchObject({
      type: "ExprStmt",
      expression: { type: "Assign", target: { type: "Member" } },
    });
  });

  it("aceita ASI (sem ponto e vírgula) em novas linhas", () => {
    const { body } = parse("let a = 1\nlet b = 2\n");
    expect(body).toHaveLength(2);
  });

  it("parseia condicional, lógicos e update", () => {
    const { body } = parse("x++ ; a ? b : c; a ?? b || c;");
    expect(body).toHaveLength(3);
  });

  it("lança erro útil em sintaxe inválida", () => {
    expect(() => parse("let = 5;")).toThrow(/Esperado identificador/);
    expect(() => parse("foo(1, 2")).toThrow(/Esperado '\)'/);
  });
});
