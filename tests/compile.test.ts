import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { format } from "node:util";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CompileError, compile, type CompileOptions } from "../src/compiler/compile";
import { programsIter } from "./programs-iter";

const isWin = process.platform === "win32";
let dir: string;
let counter = 0;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "jsc-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Compila para .exe, executa e devolve as linhas impressas. */
function runNative(source: string, options: CompileOptions = {}): string[] {
  const path = join(dir, `t${counter++}.exe`);
  writeFileSync(path, compile(source, options));
  const r = spawnSync(path, [], { timeout: 10000, encoding: "utf8" });
  expect(r.error).toBeUndefined();
  expect(r.status).toBe(0);
  return r.stdout.split(/\r?\n/).filter((l) => l !== "");
}

/** Executa o mesmo código no Node para servir de referência. */
function runNode(source: string): string[] {
  if (/setTimeout|setInterval|setImmediate|Promise|async|await|nextTick|queueMicrotask/.test(source)) {
    // programas assincronos precisam do laco de eventos de verdade: roda num processo Node
    const file = join(dir, `n${counter++}.js`);
    writeFileSync(file, source);
    const r = spawnSync(process.execPath, [file], { timeout: 20000, encoding: "utf8" });
    return r.stdout.split(/\r?\n/).filter((l) => l !== "");
  }
  const out: string[] = [];
  const log = (...a: unknown[]): number => out.push(...format(...a).split("\n").filter((l) => l !== ""));
  // error/warn vao para stderr (fora da comparacao); info/debug = log
  new Function("console", "\"use strict\";\n" + source)({ log, info: log, debug: log, error: () => {}, warn: () => {}, trace: () => {} });
  return out;
}

/** Programas só com inteiros: a saída nativa precisa ser idêntica à do Node. */
const programs: Record<string, string> = {
  aritmetica: `console.log(1 + 2 * 3); console.log((1 + 2) * 3); console.log(10 - 4 - 3); console.log(-7 % 3); console.log(2 * -5);`,
  comparacoes: `console.log(1 < 2); console.log(2 <= 1); console.log(3 === 3); console.log(3 !== 3); console.log(5 >= 5); console.log(!0); console.log(!7);`,
  variaveis: `let a = 5; const b = a * 2; var c; a += 3; a *= 2; console.log(a); console.log(b); a++; ++a; console.log(a); console.log(a--); console.log(a);`,
  condicional: `const x = 7; if (x > 5) { console.log(1); } else { console.log(2); } console.log(x > 100 ? 10 : 20); if (x < 0) console.log(99);`,
  logicos: `console.log(0 || 5); console.log(3 && 4); console.log(0 && 4); console.log(2 || 9);`,
  while_break_continue: `let i = 0; let s = 0; while (true) { i++; if (i > 10) break; if (i % 2 === 0) continue; s += i; } console.log(s);`,
  for_soma: `let s = 0; for (let i = 1; i <= 100; i++) { s += i; } console.log(s);`,
  funcoes: `function sq(n) { return n * n; } function add(a, b) { return a + b; } console.log(add(sq(3), sq(4)));`,
  fibonacci: `function fib(n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); } console.log(fib(20)); console.log(fib(1));`,
  fatorial: `function fat(n) { if (n <= 1) return 1; return n * fat(n - 1); } console.log(fat(10)); console.log(fat(15));`,
  globais_em_funcoes: `let total = 0; function acumula(n) { total += n; return total; } acumula(5); acumula(10); console.log(total);`,
  muitos_args: `function f(a, b, c, d) { return a * 1000 + b * 100 + c * 10 + d; } console.log(f(1, 2, 3, 4));`,
  escopo_de_bloco: `let x = 1; { let y = 2; console.log(x + y); } for (let i = 0; i < 3; i++) { let k = i * 2; console.log(k); }`,
  chamada_em_expressao_profunda: `function id(n) { return n; } console.log(1 + (2 + (3 + id(4)))); console.log(id(1) + id(2) * id(3));`,

  // ---- valores dinâmicos: decimais, strings, booleanos, null/undefined ----
  decimais: `console.log(0.1 + 0.2); console.log(1 / 3); console.log(2.5 * 4); console.log(-0.5); console.log(1e21); console.log(123456789.125); console.log(5e-7);`,
  especiais: `console.log(1 / 0); console.log(-1 / 0); console.log(0 / 0); console.log(NaN === NaN); console.log(Infinity > 1e308); console.log(0 === -0);`,
  modulo_potencia: `console.log(5.5 % 2); console.log(-7 % 3); console.log(2 ** 10); console.log(2 ** 0.5); console.log(2 ** -1);`,
  strings: `const s = "ola"; console.log(s + " " + "mundo"); console.log(s.length); console.log("" + 1 + 2); console.log(1 + 2 + "3"); console.log("a" < "b"); console.log("b" < "a"); console.log("abc" === "ab" + "c");`,
  coercoes: `console.log("5" * "2"); console.log("5" - 2); console.log("5" + 2); console.log(true + 1); console.log(null + 1); console.log(undefined + 1); console.log(+"3.5"); console.log(+""); console.log(+"abc"); console.log(-"4");`,
  igualdade: `console.log(1 == "1"); console.log(1 === "1"); console.log(null == undefined); console.log(null === undefined); console.log(null == 0); console.log(true == 1); console.log("" == 0); console.log("a" != "b"); console.log(undefined == 0);`,
  truthiness: `function t(v) { return v ? "T" : "F"; } console.log(t(0) + t(1) + t("") + t("a") + t(null) + t(undefined) + t(NaN) + t(-1) + t(0.5) + t(true) + t(false));`,
  typeof_valores: `console.log(typeof 1); console.log(typeof "a"); console.log(typeof true); console.log(typeof undefined); console.log(typeof null); console.log(typeof NaN);`,
  logicos_valores: `console.log("" || "padrao"); console.log("x" && "y"); console.log(0 || null); console.log(null ?? "n"); console.log(0 ?? "n"); console.log(undefined ?? 5); console.log(!"a"); console.log(!"");`,
  console_varios_args: `console.log("a", 1, true, null, undefined, 2.5); console.log("so um"); console.log("x", "", "y");`,
  bitwise: `console.log(5 & 3); console.log(5 | 3); console.log(5 ^ 3); console.log(~5); console.log(1 << 4); console.log(-16 >> 2); console.log(-1 >>> 0); console.log(-1 >>> 28); console.log(2147483648 | 0); console.log(1.9 | 0); console.log(1 << 33); let b = 6; b &= 3; b |= 8; b <<= 2; console.log(b);`,
  template_literal: `const n = 7; const nome = "Zé"; console.log(\`Olá \${nome}, você tem \${n * 2} anos e \${n / 2} metros\`); console.log(\`\${1}\${2}\`); console.log(\`só texto\`);`,
  metodos_string: `const s = "  Olá Mundo  "; console.log(s.trim()); console.log(s.trim().toUpperCase()); console.log(s.trim().toLowerCase()); console.log(s.trim().charAt(1)); console.log(s.trim().charCodeAt(0)); console.log(s.indexOf("Mundo")); console.log(s.indexOf("zzz")); console.log(s.includes("Olá")); console.log("abc".startsWith("ab")); console.log("abc".endsWith("bc")); console.log("abc".repeat(3)); console.log("0123456789".slice(2, 5)); console.log("0123456789".slice(-3)); console.log("0123456789".slice(3)); console.log("0123456789".substring(5, 2)); console.log("abc"[1]);`,
  conversoes: `console.log(parseInt("42")); console.log(parseInt("  -17px")); console.log(parseInt("ff", 16)); console.log(parseInt("0x1F")); console.log(parseInt("abc")); console.log(parseFloat("3.14abc")); console.log(parseFloat("x")); console.log(Number("12.5")); console.log(Number("")); console.log(String(12.5)); console.log(String(true)); console.log(Boolean("")); console.log(Boolean("0")); console.log(isNaN("abc")); console.log(isNaN("12"));`,
  math: `console.log(Math.floor(2.7)); console.log(Math.floor(-2.5)); console.log(Math.ceil(2.1)); console.log(Math.round(2.5)); console.log(Math.round(-2.5)); console.log(Math.trunc(-2.7)); console.log(Math.abs(-3.5)); console.log(Math.sqrt(144)); console.log(Math.pow(2, 8)); console.log(Math.max(1, 5, 3)); console.log(Math.min(4, 2, 8)); console.log(Math.max()); console.log(Math.PI); console.log(Math.floor(Math.sqrt(10) * 100) / 100); console.log(Math.sin(0)); console.log(Math.cos(0)); console.log(Math.atan2(1, 1)); console.log(Math.exp(1)); console.log(Math.log(Math.E));`,
  random_em_faixa: `let ok = true; for (let i = 0; i < 1000; i++) { const r = Math.random(); if (r < 0 || r >= 1) ok = false; } console.log(ok);`,
  funcoes_dinamicas: `function dobro(x) { return x * 2; } function ola(nome) { return "Olá, " + nome + "!"; } function sem() {} function dois(a, b) { return b; } console.log(dobro(2.5)); console.log(ola("mundo")); console.log(sem()); console.log(dois(1)); console.log(dois(1, 2, 3));`,
  strings_em_laco: `let s = ""; for (let i = 0; i < 5; i++) { s += i + ","; } console.log(s); let r = ""; const w = "abcdef"; for (let i = w.length - 1; i >= 0; i--) { r += w[i]; } console.log(r);`,
  incremento_dinamico: `let a = 1.5; a++; console.log(a); console.log(a--); console.log(--a); let s = "5"; s++; console.log(s); console.log(typeof s);`,
  fibonacci_decimal: `function fib(n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); } console.log(fib(25)); console.log(fib(25) / 7);`,
  unicode: `console.log("日本語 ✓ 😀"); console.log("😀".length); console.log("é".toUpperCase()); console.log("ÀÉ".toLowerCase());`,
  arrays_basico: `const a = [10, 20, 30]; console.log(a); console.log(a.length); console.log(a[0] + a[2]); console.log(a[5]); a[1] = 99; a[3] = 7; console.log(a); a[6] = 1; console.log(a.length); console.log([]); console.log([[1, 2], [3]]);`,
  arrays_metodos: `const a = [3, 1, 2]; console.log(a.push(9)); console.log(a.push(1, 2)); console.log(a.pop()); console.log(a.shift()); console.log(a); console.log(a.indexOf(2)); console.log(a.includes(9), a.includes(100)); console.log(a.slice(1)); console.log(a.slice(-2)); console.log(a.reverse()); console.log(a.join("+")); console.log(a.join()); console.log(a.concat([8, 9]).concat(10)); console.log([1, [2, [3]]].toString()); console.log(String([null, undefined, 1])); console.log([].pop());`,
  arrays_em_funcoes: `function soma(l) { let s = 0; for (let i = 0; i < l.length; i++) s += l[i]; return s; } function quadrados(n) { const r = []; for (let i = 1; i <= n; i++) r.push(i * i); return r; } console.log(soma(quadrados(5))); console.log(quadrados(4));`,
  objetos_basico: `const o = { a: 1, b: "dois", c: true, d: null, e: undefined }; console.log(o); console.log(o.a, o.b, o.zzz); o.f = 3.5; o["g h"] = [1]; console.log(o); o.a += 10; o.a++; --o.f; console.log(o.a, o.f); console.log({}); console.log({ "x-y": 1, 2: "n" });`,
  objetos_aninhados: `const o = { p: { q: { r: { s: 1 } } }, l: [[1, [2, [3, [4]]]]] }; console.log(o); console.log(o.p.q.r.s); o.p.q.r.s = 9; console.log(o.p.q.r.s);`,
  objetos_identidade: `const a = { x: 1 }; const b = a; b.x = 2; console.log(a.x); console.log(a === b, a === { x: 2 }, a == b); console.log(typeof a, typeof [], Array.isArray([]), Array.isArray(a)); console.log(!!a, !![] );`,
  formatacao_quebra_de_linha: `console.log({ nome: "Fulano de Tal", email: "fulano@exemplo.com", cidade: "Sao Paulo", idade: 33 }); console.log(["um texto bem comprido aqui", "outro texto bem comprido", "mais um texto comprido"]); console.log([{ id: 1, nome: "a" }, { id: 2, nome: "b" }]); console.log("a", [1], { b: 2 }, "c");`,
  strings_em_estruturas: `console.log(["a", 'it\\'s', "q\\"uote", "nova\\nlinha"]); console.log({ s: "x" }); console.log("raiz", "x");`,
  for_of_e_for_in: `const a = ["x", "y", "z"]; for (const v of a) console.log(v); for (const i in a) console.log(i, typeof i); for (const ch of "abc") console.log(ch); const o = { p: 1, q: 2 }; let s = ""; for (const k in o) s += k + "=" + o[k] + ";"; console.log(s); let t; for (t of [1, 2]) console.log(t * 2); console.log(Object.keys(o), Object.values(o), Object.keys([5, 6]));`,
  array_de_arrays: `const m = []; for (let i = 0; i < 3; i++) { m.push([]); for (let j = 0; j < 3; j++) m[i].push(i * j); } console.log(m); console.log(m[2][2]); m[1][1] += 5; console.log(m[1]);`,
  formatacao_arrays_longos: `const a = []; for (let i = 0; i < 30; i++) a.push(i * 7); console.log(a); console.log(["alfa", "beta", "gama", "delta", "epsilon", "zeta", "eta", "teta"]); const b = []; for (let i = 0; i < 120; i++) b.push(i); console.log(b); console.log({ a: { b: { c: { d: 1 } } } }); console.log({ a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], nome: "x" }); console.log([1.5, 22.25, 333, 4, 5, 6, 7]);`,
  chaves_inteiras_ordenadas: `const o = {}; o.z = 1; o[10] = "a"; o[2] = "b"; o.y = 2; o["01"] = 3; console.log(o); console.log(Object.keys(o));`,
  strings_longas: `let s = "x"; for (let i = 0; i < 12; i++) { s = s + s; } console.log(s.length); console.log(s.slice(0, 5));`,
  arrow_basico: `const dobro = (x) => x * 2; const soma = (a, b) => { return a + b; }; console.log(dobro(21), soma(1, 2)); console.log(dobro, soma); console.log((() => 7)());`,
  closure_contador: `function criar() { let n = 0; return () => { n++; return n; }; } const a = criar(); const b = criar(); console.log(a(), a(), a(), b(), a());`,
  closure_params: `function somador(x) { return (y) => x + y; } const mais5 = somador(5); console.log(mais5(1), mais5(10), somador(1)(2)); function compor(f, g) { return (v) => f(g(v)); } console.log(compor((v) => v + 1, (v) => v * 2)(5));`,
  closure_loop: `const fs = []; for (let i = 0; i < 3; i++) { fs.push(() => i); } console.log(fs[0](), fs[1](), fs[2]()); let k = 0; const gs = []; while (k < 3) { const c = k * 10; gs.push(() => c); k++; } console.log(gs[0](), gs[1](), gs[2]());`,
  closure_aninhada: `function f() { function g(x) { return x + h(); } function h() { return 100; } return g(1); } console.log(f()); function fat() { const rec = (n) => n <= 1 ? 1 : n * rec(n - 1); return rec(5); } console.log(fat());`,
  closure_compartilhada: `function par() { let v = 1; const inc = () => { v += 1; }; const get = () => v; return [inc, get]; } const p = par(); p[0](); p[0](); console.log(p[1]());`,
  callbacks_array: `const a = [5, 3, 8, 1]; console.log(a.map((x) => x * 2)); console.log(a.filter((x) => x > 2)); console.log(a.reduce((s, x) => s + x, 0), a.reduce((s, x) => s + x)); a.forEach((x, i) => console.log(i, x)); console.log(a.find((x) => x > 4), a.findIndex((x) => x > 4), a.find((x) => x > 99)); console.log(a.some((x) => x > 7), a.every((x) => x > 7));`,
  sort_callbacks: `const a = [5, 3, 8, 1, 10]; console.log(a.sort()); console.log(a.sort((x, y) => x - y)); console.log(a.sort((x, y) => y - x)); const p = [{ n: "b", v: 1 }, { n: "a", v: 1 }, { n: "c", v: 0 }]; console.log(p.sort((x, y) => x.v - y.v).map((o) => o.n));`,
  this_metodos: `const o = { n: 3, dobro() { return this.n * 2; }, soma(x) { return this.n + x; } }; console.log(o.dobro(), o.soma(4)); o.n = 10; console.log(o.dobro()); const c = { v: 0, inc() { this.v++; return this; } }; c.inc().inc().inc(); console.log(c.v);`,
  new_construtor: `function Ponto(x, y) { this.x = x; this.y = y; this.soma = function () { return this.x + this.y; }; } const p = new Ponto(1, 2); console.log(p.x, p.y, p.soma()); console.log(Object.keys(p)); function F() { return { z: 1 }; } console.log(new F());`,
  funcao_inspect: `function nomeada() {} const o = { f: nomeada, g() {}, h: 1 }; console.log(nomeada); console.log(o); console.log([nomeada, () => 1]); console.log(typeof nomeada, typeof (() => 1));`,
  metodo_proprio_embutido: `const pilha = { itens: [], push(x) { this.itens.push(x); return this.itens.length; }, pop() { return this.itens.pop(); } }; console.log(pilha.push(1), pilha.push(2), pilha.pop(), pilha.itens);`,
  arrow_this: `const o = { n: 5, f() { const g = () => this.n + 1; return g(); } }; console.log(o.f());`,
  class_basica: `class Ponto { constructor(x, y) { this.x = x; this.y = y; } soma() { return this.x + this.y; } escala(k) { return new Ponto(this.x * k, this.y * k); } } const p = new Ponto(1, 2); console.log(p.soma(), p.escala(3).soma()); console.log(p); console.log(p.x, p.y, Object.keys(p)); console.log(Ponto); console.log(typeof Ponto, typeof p);`,
  class_heranca: `class Animal { constructor(nome) { this.nome = nome; } falar() { return this.nome + " faz barulho"; } tipo() { return "animal"; } } class Cao extends Animal { constructor(nome, raca) { super(nome); this.raca = raca; } falar() { return super.falar() + " (au)"; } } const c = new Cao("Rex", "vira-lata"); console.log(c.falar(), c.tipo()); console.log(c); console.log(Cao, Animal); console.log(c instanceof Cao, c instanceof Animal, new Animal("x") instanceof Cao);`,
  class_padrao_derivada: `class A { constructor(a, b) { this.a = a; this.b = b; } } class B extends A { dobro() { return this.a * 2 + this.b; } } class C extends B {} const o = new C(3, 4); console.log(o.dobro(), o); console.log(o instanceof A);`,
  class_estaticos_campos: `class Conta { static total = 0; saldo = 100; titular = "ana"; constructor() { Conta.total++; } static criar() { return new Conta(); } depositar(v) { this.saldo += v; return this; } } Conta.criar(); const c = new Conta(); c.depositar(50).depositar(5); console.log(c.saldo, c.titular, Conta.total); console.log(c); class Filha extends Conta { static ola() { return "ola " + Conta.total; } } console.log(Filha.ola(), Filha.total, Filha.criar() instanceof Conta);`,
  class_closures_arrow: `class Contador { constructor() { this.n = 0; this.inc = () => { this.n++; return this.n; }; } vezes(k) { const r = []; for (let i = 0; i < k; i++) r.push(this.inc()); return r; } } const c = new Contador(); console.log(c.vezes(3), c.n); const f = c.inc; console.log(f(), c.n); class D extends Contador { dobra() { return [1, 2].map((x) => x * this.n); } } console.log(new D().dobra());`,
  class_expressao: `const K = class { m() { return 1; } }; console.log(new K().m()); const L = class Nome { v() { return 2; } }; console.log(new L().v()); console.log([new K() instanceof K]);`,
  class_lista_de_objetos: `class Item { constructor(n, p) { this.n = n; this.p = p; } } const itens = [new Item("a", 1), new Item("b", 2)]; console.log(itens); console.log(itens.map((i) => i.p * 2)); const o = { item: new Item("c", 3), l: [new Item("d", 4)] }; console.log(o); console.log({ a: { b: { c: new Item("z", 1) } } });`,
  prototype_antigo: `function Animal(n) { this.n = n; } Animal.prototype.falar = function () { return this.n + "!"; }; const a = new Animal("gato"); console.log(a.falar(), a); console.log(a instanceof Animal); Animal.estatico = 5; console.log(Animal.estatico, Animal.name);`,
  metodo_embutido_em_classe: `class Pilha { constructor() { this.itens = []; } push(x) { this.itens.push(x); return this; } pop() { return this.itens.pop(); } get_tamanho() { return this.itens.length; } } const p = new Pilha(); p.push(1).push(2).push(3); console.log(p.pop(), p.get_tamanho(), p);`,
  class_getters_setters: `class Temp { #c = 0; constructor(c) { this.#c = c; } get f() { return this.#c * 9 / 5 + 32; } set f(v) { this.#c = (v - 32) * 5 / 9; } get c() { return this.#c; } } const t = new Temp(100); console.log(t.f, t.c); t.f = 32; console.log(t.c, t.f); try { t.c = 5; } catch (e) {} console.log(t.c); console.log(t, Object.keys(t));`,
  class_privados: `class Conta { #saldo = 10; static #n = 0; constructor() { Conta.#n++; } #log(m) { return "log:" + m; } dep(v) { this.#saldo += v; return this.#log(this.#saldo); } static total() { return Conta.#n; } } const c = new Conta(); new Conta(); console.log(c.dep(5), Conta.total()); console.log(c, Object.keys(c), Object.values(c));`,
  class_static_accessor: `class Cfg { static #v = 3; static get v() { return Cfg.#v; } static set v(x) { Cfg.#v = x * 2; } } console.log(Cfg.v); Cfg.v = 5; console.log(Cfg.v); class Sub extends Cfg {} console.log(Sub.v);`,
  objeto_getter_setter: `const o = { _x: 1, get x() { return this._x + 1; }, set x(v) { this._x = v * 10; }, get so() { return "so"; } }; console.log(o.x, o.so); o.x = 4; console.log(o.x, o._x); console.log(o); console.log(Object.keys(o), Object.values(o));`,
  class_constructor_tostring: `class P { constructor(n) { this.n = n; } toString() { return "P(" + this.n + ")"; } } class Q extends P {} const q = new Q(7); console.log(q.constructor === Q, q.constructor.name, "" + q, "x=" + new P(1)); console.log(String(q), \`\${q}\`); console.log(q.constructor.name, new P(2).constructor === P);`,
  class_nome_inferido: `const A = class {}; const B = class { }; console.log(A, B, new A()); const o = { f: () => 1, g: function () {}, h() {} }; console.log(o); class W { cb = () => 1; } console.log(new W());`,
  class_static_bloco: `class R { static itens = []; static { R.itens.push(1, 2); R.pronto = true; } } console.log(R.itens, R.pronto);`,
  try_basico: `try { console.log("a"); throw new Error("boom"); console.log("nunca"); } catch (e) { console.log(e.message, e.name, e instanceof Error, String(e), e + ""); } console.log("depois"); try { throw "texto"; } catch (e) { console.log(e, typeof e); } try { throw { code: 42 }; } catch (e) { console.log(e.code, e); } try { throw 7; } catch { console.log("sem parametro"); } try { console.log("sem erro"); } catch (e) { console.log("nunca"); }`,
  try_finally: `function f(x) { try { if (x) throw new Error("e" + x); console.log("ok", x); return "ret" + x; } catch (e) { console.log("catch", e.message); return "c"; } finally { console.log("finally", x); } } console.log(f(0)); console.log(f(1)); function g() { try { return 1; } finally { console.log("fin g"); } } console.log(g()); function h() { try { return 1; } finally { return 2; } } console.log(h()); try { try { throw new Error("in"); } finally { console.log("fin interno"); } } catch (e) { console.log("fora pegou", e.message); }`,
  try_aninhado_rethrow: `function a() { try { b(); } catch (e) { console.log("a pegou", e.message); throw new Error("de a: " + e.message); } finally { console.log("fin a"); } } function b() { try { throw new Error("de b"); } finally { console.log("fin b"); } } try { a(); } catch (e) { console.log("topo", e.message); } try { try { throw new Error("1"); } catch (e) { throw new Error("2"); } } catch (e) { console.log(e.message); }`,
  try_loops: `let n = 0; for (let i = 0; i < 6; i++) { try { if (i % 2) continue; if (i === 4) break; n += 10; } finally { n += 1; } } console.log(n); let k = 0; while (true) { try { k++; if (k > 3) break; if (k === 2) throw new Error("dois"); } catch (e) { console.log("pegou", e.message, k); continue; } finally { console.log("fin", k); } } console.log(k); let c = 0; for (let i = 0; i < 1000; i++) { try { if (i % 3 === 0) throw i; c++; } catch (e) { c += 2; } } console.log(c); try { throw new Error("apos o laco"); } catch (e) { console.log(e.message); }`,
  try_callbacks_closures: `const fs = []; for (let i = 0; i < 3; i++) { try { throw i * 10; } catch (e) { fs.push(() => e + i); } } console.log(fs[0](), fs[1](), fs[2]()); try { [1, 2, 3].map((x) => { if (x === 2) throw new Error("no map " + x); return x; }); } catch (e) { console.log(e.message); } function profunda(n) { if (n === 0) throw new RangeError("fundo"); return profunda(n - 1) + 1; } try { profunda(50); } catch (e) { console.log(e.name, e.message, e instanceof RangeError, e instanceof Error, e instanceof TypeError); }`,
  erros_customizados: `class ValidationError extends Error { constructor(msg, campo) { super(msg); this.name = "ValidationError"; this.campo = campo; } } class DbError extends Error {} function v(x) { if (x < 0) throw new ValidationError("negativo", "x"); if (x > 9) throw new DbError("grande"); return x; } for (const x of [1, -1, 10]) { try { console.log(v(x)); } catch (e) { console.log(e.name, e.message, e.campo, e instanceof ValidationError, e instanceof DbError, e instanceof Error, String(e)); } } const e2 = new Error("com causa", { cause: "raiz" }); console.log(e2.cause, e2.message);`,
  erros_do_runtime: `let u; const o = null; const obj = { a: 1 }; const tests = [() => u.x, () => o.y, () => obj.a.b.c, () => u(), () => obj.naoExiste(), () => obj.a(), () => { u.z = 1; }, () => u.length]; for (const t of tests) { try { t(); console.log("sem erro"); } catch (e) { console.log(e.name + ": " + e.message, e instanceof TypeError); } }`,
  desestruturar_array: `const [a, b, c = 9, ...resto] = [1, 2, undefined, 4, 5]; console.log(a, b, c, resto); const [x, , z] = [10, 20, 30]; console.log(x, z); let p = 1, q = 2; [p, q] = [q, p]; console.log(p, q); const [[m, n], [o]] = [[1, 2], [3]]; console.log(m, n, o); const [s1, s2] = "hi"; console.log(s1, s2); const [u, v] = [1]; console.log(u, v);`,
  desestruturar_objeto: `const o = { a: 1, b: { c: 2, d: [3, 4] }, e: "x" }; const { a, b: { c, d: [d0, d1] }, f = 7, e: renomeado } = o; console.log(a, c, d0, d1, f, renomeado); const { a: a2, ...outros } = o; console.log(a2, outros); let g, h; ({ g, h = 5 } = { g: 1 }); console.log(g, h); const { length } = [1, 2, 3]; console.log(length); const k = "a"; const { [k]: dyn } = o; console.log(dyn); const cls = new (class T { constructor() { this.z = 3; this.w = 4; } })(); const { z, ...zr } = cls; console.log(z, zr);`,
  desestruturar_parametros: `function f({ x, y = 2 }, [p, q] = [7, 8], ...mais) { return [x, y, p, q, mais]; } console.log(f({ x: 1 })); console.log(f({ x: 1, y: 5 }, [3, 4], 9, 10)); const g = ({ n }, i = n * 2) => n + i; console.log(g({ n: 3 })); const h = ([a, b]) => a + b; console.log([[1, 2], [3, 4]].map(h)); const o = { m({ a }, b = a) { return a + b; } }; console.log(o.m({ a: 2 }));`,
  desestruturar_for_of: `const pares = [[1, "a"], [2, "b"]]; for (const [n, l] of pares) console.log(n, l); for (const { id, tag = "?" } of [{ id: 1 }, { id: 2, tag: "t" }]) console.log(id, tag); const obj = { x: 1, y: 2, z: 3 }; for (const [k, v] of Object.entries(obj)) console.log(k, v); let tot = 0; for (const [, v] of Object.entries(obj)) tot += v; console.log(tot); console.log(Object.entries([5, 6]));`,
  parametros_padrao_resto: `function f(a, b = a + 1, c = b * 2) { return [a, b, c]; } console.log(f(1), f(1, 5), f(1, undefined, 0)); function soma(...xs) { let t = 0; for (const x of xs) t += x; return t; } console.log(soma(), soma(1), soma(1, 2, 3, 4, 5, 6, 7)); function g(a, ...r) { return a + ":" + r.length; } console.log(g(1), g(1, 2, 3)); const h = (...a) => a; console.log(h(1, 2), h()); const o = { m(...a) { return a.length; } }; console.log(o.m(1, 2, 3)); console.log(((a, b) => a)(1));`,
  muitos_parametros: `function f(a, b, c, d, e, g) { return a + b + c + d + e + g; } console.log(f(1, 2, 3, 4, 5, 6), f(1, 2, 3, 4, 5)); const h = (a, b, c, d, e) => [a, e]; console.log(h(1, 2, 3, 4, 5)); class P { constructor(a, b, c, d, e) { this.s = a + b + c + d + e; } m(a, b, c, d, e) { return a * e; } } const p = new P(1, 2, 3, 4, 5); console.log(p.s, p.m(2, 0, 0, 0, 4)); [1, 2].forEach((x) => console.log(f(x, 1, 1, 1, 1, 1))); const cb = (a, b, c, d, e) => String(e); console.log(["x"].map(cb)); function loc() { function interna(a, b, c, d, e) { return e; } return interna(1, 2, 3, 4, 42); } console.log(loc());`,
  espalhar_arrays: `const a = [1, 2], b = [3, 4]; console.log([...a, ...b], [0, ...a, 9, ...b, 10], [...a]); const c = [...a]; c.push(99); console.log(a, c); console.log([..."abc"], [...[]]); const u = [...a, ...[...b, 5]]; console.log(u, u.length);`,
  espalhar_chamadas: `function f(a, b, c) { return [a, b, c]; } const args = [1, 2, 3]; console.log(f(...args), f(0, ...args), f(...[7])); console.log(Math.max(...args), Math.min(...args, -1), Math.max(...[])); const l = []; l.push(...args, 4); console.log(l); console.log(...args); console.log("x", ...args, "y"); console.log(...[]); function r(...xs) { return xs.length; } console.log(r(...args, ...args), r(...[1, 2, 3, 4, 5, 6])); const o = { m(a, b) { return a - b; } }; console.log(o.m(...[10, 3])); class K { constructor(a, b) { this.s = a + b; } } console.log(new K(...[1, 2]).s); class L extends K { constructor(...a) { super(...a); this.t = 1; } } console.log(new L(5, 6));`,
  espalhar_objetos: `const a = { x: 1, y: 2 }; const b = { ...a, z: 3 }; console.log(b); console.log({ ...a, x: 10 }, { x: 10, ...a }); const c = { ...a, ...{ w: 0 }, ...null, ...undefined, ...[5, 6] }; console.log(c); const o = { get g() { return 7; } }; console.log({ ...o }); console.log(Object.assign({ q: 1 }, a, { r: 2 })); class T { constructor() { this.p = 1; } } console.log({ ...new T() });`,
  espalhar_erros: `try { [...undefined]; } catch (e) { console.log(e.name); } try { const f = (...a) => a; f(...null); } catch (e) { console.log(e.name); } try { const { a } = null; } catch (e) { console.log(e.name); } try { [...5]; } catch (e) { console.log(e.name); }`,
  desestruturar_closures: `const fs = []; for (const [i, v] of [[0, "a"], [1, "b"]]) fs.push(() => i + v); console.log(fs[0](), fs[1]()); function mk({ n }, ...xs) { return () => n + xs.length; } console.log(mk({ n: 1 }, 1, 2, 3)()); const swap = ([a, b]) => [b, a]; console.log(swap([1, 2])); let a = 1, b = 2, c = 3; [a, b, c] = [c, a, b]; console.log(a, b, c); const arr = [1, 2]; [arr[0], arr[1]] = [arr[1], arr[0]]; console.log(arr); const ob = {}; ({ x: ob.x, y: ob.y = 5 } = { x: 1 }); console.log(ob);`,
  promise_ordem: `console.log("1"); setTimeout(() => console.log("timeout"), 0); Promise.resolve().then(() => console.log("micro1")).then(() => console.log("micro2")); queueMicrotask(() => console.log("qm")); process.nextTick(() => console.log("tick")); (async () => { console.log("async inicio"); await null; console.log("async depois"); })(); console.log("2");`,
  promise_basico: `const p = new Promise((res) => res(42)); p.then((v) => { console.log("v", v); return v + 1; }).then((v) => console.log("v2", v)); new Promise((_, rej) => rej(new Error("falhou"))).catch((e) => console.log("catch", e.message)).finally(() => console.log("fin")); Promise.reject(1).then(() => console.log("nunca"), (e) => console.log("rej", e)); Promise.resolve(Promise.resolve("aninhado")).then((v) => console.log(v)); new Promise((res) => res(Promise.resolve("thenable"))).then((v) => console.log(v)); new Promise(() => { throw new TypeError("no executor"); }).catch((e) => console.log(e.name, e.message)); Promise.resolve(1).then(2).then((v) => console.log("passa", v));`,
  promise_combinadores: `const d = (v, ms) => new Promise((res) => setTimeout(() => res(v), ms)); Promise.all([d("a", 20), 2, d("c", 5)]).then((v) => console.log("all", v)); Promise.all([]).then((v) => console.log("all vazio", v)); Promise.all([1, Promise.reject(new Error("x"))]).catch((e) => console.log("all rej", e.message)); Promise.allSettled([1, Promise.reject("no"), d(3, 1)]).then((r) => console.log(r)); Promise.race([d("lento", 30), d("rapido", 3)]).then((v) => console.log("race", v)); Promise.any([Promise.reject(1), d("ok", 4)]).then((v) => console.log("any", v)); Promise.any([Promise.reject(1)]).catch((e) => console.log(e.name, e.errors, e.message));`,
  async_await: `const dormir = (ms, v) => new Promise((res) => setTimeout(() => res(v), ms)); async function soma(a, b) { await dormir(5); return a + b; } async function principal() { console.log("inicio"); const x = await soma(1, 2); console.log("x", x); const [a, b] = await Promise.all([soma(1, 1), soma(2, 2)]); console.log(a, b); try { await Promise.reject(new Error("erro async")); } catch (e) { console.log("pegou", e.message); } finally { console.log("fin"); } for (let i = 0; i < 3; i++) { console.log("loop", i, await dormir(1, i * 2)); } return "fim"; } principal().then((r) => console.log(r)); console.log("sincrono");`,
  async_metodos: `class Api { constructor() { this.n = 10; } async buscar(x) { await null; return this.n + x; } static async criar() { return new Api(); } } const o = { async m() { return 1; }, f: async () => 2, g: async function () { return 3; } }; (async () => { const a = await Api.criar(); console.log(await a.buscar(5), await o.m(), await o.f(), await o.g()); const r = await Promise.all([1, 2, 3].map(async (x) => { await null; return x * 2; })); console.log(r); })(); async function lanca() { throw new RangeError("ruim"); } lanca().catch((e) => console.log(e.name, e.message)); console.log(typeof lanca, lanca().catch(() => 0) instanceof Promise);`,
  async_concorrencia: `const log = []; const dormir = (ms) => new Promise((res) => setTimeout(res, ms)); async function tarefa(nome, ms) { log.push(nome + " ini"); await dormir(ms); log.push(nome + " fim"); return nome; } (async () => { const rs = await Promise.all([tarefa("a", 15), tarefa("b", 5), tarefa("c", 10)]); console.log(rs); console.log(log); })();`,
  timers_basico: `const ids = []; setTimeout((a, b) => console.log("t3", a, b), 130, "x", "y"); setTimeout(() => console.log("t1"), 50); setTimeout(() => console.log("t2"), 90); let n = 0; const iv = setInterval(() => { n++; console.log("iv", n); if (n === 3) clearInterval(iv); }, 30); const c = setTimeout(() => console.log("nunca"), 5); clearTimeout(c); setTimeout(() => console.log("zero a"), 0); setTimeout(() => console.log("zero b")); console.log("fim sincrono");`,
  async_erros: `async function f() { await null; throw new Error("dentro"); } async function g() { try { await f(); } catch (e) { console.log("g pegou", e.message); throw new TypeError("de g"); } } g().catch((e) => console.log("topo", e.name, e.message)); (async () => { try { null.x; } catch (e) { console.log(e.name); } const v = await 5; console.log(v); const w = await { then(res) { res("thenable!"); } }; console.log(w); })();`,
  imediato_apos_timers: `setTimeout(() => console.log("timeout 20"), 20); setImmediate(() => console.log("imediato")); Promise.resolve().then(() => console.log("micro")); const h = setImmediate(() => console.log("cancelado")); clearImmediate(h); (async () => { console.log("await top"); await new Promise((r) => setTimeout(r, 5)); console.log("depois"); })();`,
  await_no_topo: `const dormir = (ms) => new Promise((res) => setTimeout(res, ms)); console.log("a"); await dormir(5); console.log("b"); const v = await Promise.all([1, dormir(2).then(() => 2)]); console.log(v); try { await Promise.reject(new Error("top")); } catch (e) { console.log(e.message); }`,  promise_inspect: `const a = Promise.resolve(5); const b = new Promise(() => {}); const c = Promise.resolve("s"); const d = Promise.resolve({ x: 1, y: [1, 2] }); const e = Promise.reject("r"); e.catch(() => {}); console.log(a, b, c, d); console.log([a, b], { p: a }); console.log(e); const f = (async () => 7)(); console.log(f); setTimeout(() => console.log(f, typeof f.then), 1);`,  async_recursao: `async function fat(n) { if (n <= 1) return 1; return n * (await fat(n - 1)); } fat(10).then((v) => console.log(v)); async function conta(n) { let t = 0; for (let i = 0; i < n; i++) t += await i; return t; } conta(2000).then((v) => console.log(v)); const muitas = []; for (let i = 0; i < 300; i++) muitas.push((async () => { await null; await null; return i; })()); Promise.all(muitas).then((v) => console.log(v.length, v[299]));`,};
Object.assign(programs, programsIter);
// tests/programs/*.js: um programa por arquivo
const programsDir = join(__dirname, "programs");
for (const f of readdirSync(programsDir).filter((n) => n.endsWith(".js"))) {
  programs[f.slice(0, -3)] = readFileSync(join(programsDir, f), "utf8");
}
describe.runIf(isWin)("compilador nativo (JS -> x86-64)", () => {
  for (const [name, src] of Object.entries(programs)) {
    it(`${name}: saída igual à do Node`, () => {
      expect(runNative(src)).toEqual(runNode(src));
    });
  }

  it("imprime string literal", () => {
    expect(runNative(`console.log("Olá nativo!");`)).toEqual(["Olá nativo!"]);
  });

  it("divisão é de ponto flutuante", () => {
    expect(runNative(`console.log(7 / 2); console.log(-7 / 2); console.log(100 / 10);`)).toEqual(["3.5", "-3.5", "10"]);
  });
});

describe.runIf(isWin)("excecoes nao capturadas", () => {
  const run = (src: string) => {
    const path = join(dir, `u${counter++}.exe`);
    writeFileSync(path, compile(src));
    return spawnSync(path, [], { timeout: 10000, encoding: "utf8" });
  };

  it("throw sem try encerra com codigo 1 e mensagem no stderr", () => {
    const r = run(`console.log("antes"); function f() { throw new TypeError("quebrou"); } f(); console.log("nunca");`);
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe("antes");
    expect(r.stderr).toMatch(/Uncaught TypeError: quebrou/);
  });

  it("valores lancados que nao sao Error tambem", () => {
    const r = run(`try { throw 1; } finally { console.log("fin"); }`);
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe("fin");
    expect(r.stderr).toMatch(/Uncaught 1/);
  });

  it("promessa rejeitada sem tratamento encerra com codigo 1", () => {
    const r = run(`console.log("a"); Promise.reject(new Error("sem catch")); setTimeout(() => console.log("nunca"), 50);`);
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe("a");
    expect(r.stderr).toMatch(/Uncaught Error: sem catch/);
    const r2 = run(`async function f() { throw new TypeError("async"); } f(); console.log("sync");`);
    expect(r2.status).toBe(1);
    expect(r2.stderr).toMatch(/Uncaught TypeError: async/);
  });

  it("erro lancado dentro de callback de timer e fatal", () => {
    const r = run(`setTimeout(() => { throw new Error("no timer"); }, 1);`);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Uncaught Error: no timer/);
  });
  it("erro do runtime sem try: TypeError no stderr", () => {
    const r = run(`let u; console.log(u.x);`);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Cannot read properties of undefined \(reading 'x'\)/);
  });
});
describe.runIf(isWin)("coletor de lixo", () => {
  // o mesmo conjunto de programas, coletando a cada ~2 KB alocados: qualquer raiz esquecida vira falha
  for (const [name, src] of Object.entries(programs)) {
    it(`${name}: saída igual com coleta frequente`, () => {
      expect(runNative(src, { gcThreshold: 2048 })).toEqual(runNode(src));
    });
  }

  it("recicla memoria: alocar bem mais que o limite do heap antigo (256 MB) funciona", () => {
    const src = `let s = 0; for (let i = 0; i < 2000000; i++) { const o = { a: i, b: [i, i + 1], c: "x" + i }; s += o.b[1] + o.c.length; } console.log(s);`;
    expect(runNative(src)).toEqual(runNode(src));
  });

  it("dados vivos sobrevivem a muitas coletas", () => {
    const src = `class No { constructor(v, prox) { this.v = v; this.prox = prox; } } let lista = null; for (let i = 0; i < 20000; i++) lista = new No(i, lista); const mapa = {}; for (let i = 0; i < 2000; i++) mapa["k" + i] = [i, "v" + i]; const fs = []; for (let i = 0; i < 1000; i++) fs.push(() => i * 2); for (let r = 0; r < 200; r++) { const lixo = []; for (let i = 0; i < 1000; i++) lixo.push({ i, s: "t" + i }); } let n = 0, soma = 0; for (let p = lista; p; p = p.prox) { n++; soma += p.v; } console.log(n, soma, mapa.k1999, Object.keys(mapa).length, fs[999](), fs[3]());`;
    expect(runNative(src, { gcThreshold: 65536 })).toEqual(runNode(src));
    expect(runNative(src)).toEqual(runNode(src));
  });

  it("heap grande com muitos objetos vivos (estoura a pilha de marcacao e se recupera)", () => {
    const src = `const a = []; for (let i = 0; i < 1500000; i++) a.push({ i }); let lixo = 0; for (let i = 0; i < 300000; i++) lixo += [i, i].length; let s = 0; for (let i = 0; i < a.length; i += 1000) s += a[i].i; console.log(a.length, s, lixo);`;
    expect(runNative(src)).toEqual(runNode(src));
  }, 60000);

  it("promessas, corrotinas e timers sobrevivem a coletas frequentes", () => {
    const src = `const dormir = (ms) => new Promise((r) => setTimeout(r, ms)); async function f(i) { const parte = [i, "s" + i]; await dormir(1 + (i % 3)); await null; return parte[0] + parte[1].length; } (async () => { const rs = await Promise.all([f(1), f(2), f(3), f(4), f(5), f(6)]); let t = 0; for (let i = 0; i < 200; i++) t += await f(i); console.log(rs, t); })();`;
    expect(runNative(src, { gcThreshold: 4096 })).toEqual(runNode(src));
  });

  it("pilhas de corrotinas abandonadas (promessa que nunca resolve) sao devolvidas", () => {
    // 100 mil pilhas de 256 KB seriam ~25 GB se nunca fossem liberadas
    const src = `let n = 0; let ok = 0; async function f(i) { await new Promise(() => {}); n++; } async function g(i) { await new Promise((r) => setTimeout(r, 1)); ok += i; return i; } for (let i = 0; i < 100000; i++) { f(i); if (i % 1000 == 0) g(i); } console.log("pendentes", n); setTimeout(() => console.log("g", ok), 50);`;
    expect(runNative(src)).toEqual(runNode(src));
    expect(runNative(src, { gcThreshold: 4096 })).toEqual(runNode(src));
  }, 60000);
});

describe("erros de compilação", () => {
  it("rejeita o que ainda não é suportado, com mensagem clara", () => {
    expect(() => compile("foo();")).toThrow(/Função não declarada/);
    expect(() => compile("console.log(x);")).toThrow(/Variável não declarada/);
    expect(() => compile("break;")).toThrow(/fora de um laço/);
    expect(() => compile("return 1;")).toThrow(/fora de uma função/);
    expect(() => compile("function f(a) { return a; } f(1, 2);")).not.toThrow(); // argumentos extras são ignorados, como em JS
  });
});
