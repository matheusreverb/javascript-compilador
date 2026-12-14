// ---- globalThis
console.log(typeof globalThis);
console.log(globalThis === globalThis);

globalThis.contador = 5;
console.log(contador);
globalThis.contador = contador + 1;
console.log(globalThis.contador);

globalThis.saudacao = function (nome) {
  return "oi, " + nome;
};
console.log(saudacao("mundo"));
console.log(globalThis.saudacao("de novo"));


try {
  naoDeclarada = 1;
} catch (e) {
  console.log(e.name, e.message);
}
globalThis.existe = 1;
existe = 2;
existe += 3;
console.log(globalThis.existe);
console.log(typeof naoExiste);
try {
  console.log(naoExiste);
} catch (e) {
  console.log(e instanceof ReferenceError, e.message);
}

console.log("contador" in globalThis, "xyz" in globalThis);

console.log(globalThis.Math.max(3, 9, 4), globalThis.Math.PI > 3);
console.log(globalThis.JSON.stringify({ a: [1, 2] }));
console.log(globalThis.parseInt("42px"), globalThis.Number("7") + 1);

// var/function do topo nao viram propriedades (como no modulo CommonJS do Node)
var topoVar = 1;
function topoFn() {}
console.log(globalThis.topoVar, typeof globalThis.topoFn);

globalThis.dentro = 0;
function usaGlobal() {
  globalThis.dentro = (globalThis.dentro || 0) + 1;
  return dentro;
}
usaGlobal();
console.log(usaGlobal());

// ---- structuredClone
const original = {
  n: 1,
  s: "txt",
  b: true,
  nul: null,
  und: undefined,
  lista: [1, [2, 3], { x: 4 }],
  aninhado: { a: { b: { c: 1 } } },
};
const copia = structuredClone(original);
console.log(copia);
console.log(copia === original, copia.lista === original.lista, copia.aninhado.a.b === original.aninhado.a.b);
copia.lista[1].push(99);
copia.aninhado.a.b.c = 2;
console.log(original.lista[1], original.aninhado.a.b.c);

// referencias circulares e compartilhadas
const ciclo = { nome: "raiz", filhos: [] };
ciclo.filhos.push({ pai: ciclo, nome: "filho" });
ciclo.self = ciclo;
const c2 = structuredClone(ciclo);
console.log(c2 !== ciclo, c2.self === c2, c2.filhos[0].pai === c2, c2.filhos[0].nome);
const comp = { v: 1 };
const par = structuredClone({ a: comp, b: comp });
console.log(par.a === par.b, par.a !== comp);

// Date, Map, Set, RegExp, Error
const d = new Date(2024, 0, 15, 10, 30);
const d2 = structuredClone(d);
console.log(d2 !== d, d2.getTime() === d.getTime(), d2 instanceof Date);
const m = new Map([
  ["a", { v: 1 }],
  ["b", [1, 2]],
]);
const m2 = structuredClone(m);
console.log(m2 !== m, m2.size, m2.get("a"), m2.get("a") !== m.get("a"), m2 instanceof Map);
const s = new Set([1, 2, 3]);
const s2 = structuredClone(s);
console.log(s2 !== s, s2.size, s2.has(2), s2 instanceof Set);
const r = structuredClone(/ab+c/gi);
console.log(r.source, r.flags, r.test("xABBC"));
const er = structuredClone(new TypeError("falhou"));
console.log(er instanceof TypeError, er.message, er.name);

// instancias de classe viram objetos simples
class Ponto {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  soma() {
    return this.x + this.y;
  }
}
const pc = structuredClone(new Ponto(1, 2));
console.log(pc, pc instanceof Ponto, typeof pc.soma);

// primitivos e erro com funcoes
console.log(structuredClone(5), structuredClone("a"), structuredClone(null), structuredClone(undefined));
try {
  structuredClone({ f() {} });
} catch (e) {
  console.log(e.name);
}
try {
  structuredClone(Symbol("x"));
} catch (e) {
  console.log(e.name);
}
console.log(globalThis.structuredClone([1, { a: 2 }]));
