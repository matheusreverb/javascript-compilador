// Caches inline de o.nome (get/set/metodo): o resultado nativo tem que ser igual ao do Node em todos os casos de borda.
function getX(o) { return o.x; }
function setX(o, v) { o.x = v; return o.x; }
function call(o) { return o.f(); }

// ponto polimorfico: formas diferentes passando pelo mesmo ponto de acesso
const shapes = [{ x: 1 }, { y: 0, x: 2 }, { a: 0, b: 0, x: 3 }, { x: 4, y: 0 }, [], "texto", 5, { x: undefined }, { get x() { return 99; } }];
const out = [];
for (let r = 0; r < 3; r++) for (const s of shapes) out.push(getX(s));
console.log(out.join(","));

// escrita: propriedade existente, nova, setter, so-leitura herdada via prototipo
const w = [{ x: 1 }, { y: 1 }, { set x(v) { this._v = v * 2; }, get x() { return this._v; } }];
const res = [];
for (let r = 0; r < 3; r++) for (const o of w) res.push(setX(o, r + 10));
console.log(res.join(","), JSON.stringify(w[1]));

// setter na classe (prototipo) e propriedade nova com o mesmo nome
class A { constructor() { this.n = 0; } set v(x) { this.n = x + 1; } get v() { return this.n * 10; } }
const a1 = new A(), a2 = new A();
for (let i = 0; i < 4; i++) { a1.v = i; a2.v = i * 2; }
console.log(a1.v, a2.v, a1.n, a2.n, Object.keys(a1).join());

// delete: o indice guardado deixa de valer
const d = { p: 1, x: 2, q: 3 };
console.log(getX(d), getX(d));
delete d.p;
console.log(getX(d), getX(d));
delete d.x;
console.log(getX(d), getX(d));
d.x = 7;
console.log(getX(d), JSON.stringify(d));

// valor undefined proprio mascara o do prototipo? (nao: o proprio vale)
const protoObj = { x: "do proto" };
const filho = Object.create(protoObj);
console.log(getX(filho), getX(filho));
filho.x = undefined;
console.log(getX(filho), getX(filho));

// metodos: da classe, herdados, sobrescritos por propriedade propria, trocados depois
class Animal { falar() { return "..."; } nome() { return "animal"; } }
class Cao extends Animal { falar() { return "au"; } }
class Filhote extends Cao { }
const bichos = [new Animal(), new Cao(), new Filhote(), new Animal(), new Cao(), new Filhote()];
const f = [];
for (let r = 0; r < 3; r++) for (const b of bichos) f.push(b.falar() + ":" + b.nome());
console.log(f.join(" "));
const cao = new Cao();
const g = [];
for (let r = 0; r < 4; r++) {
  if (r === 1) cao.falar = function () { return "own"; };
  if (r === 2) delete cao.falar;
  if (r === 3) Cao.prototype.falar = function () { return "novo"; };
  g.push(cao.falar());
}
console.log(g.join(","));
const lit = { f() { return "lit"; } };
const ho = [lit, lit, { f() { return "outro"; } }, Object.create(lit)];
console.log(ho.map(call).join(","), ho.map(call).join(","));

// chave com mesmo tamanho que o metodo mas diferente / chave propria montada em tempo de execucao
const k = "fal" + "ar";
const montado = new Cao();
montado[k] = () => "montado";
const h = [];
for (let r = 0; r < 2; r++) h.push(montado.falar(), new Cao().falar());
console.log(h.join(","));

// length de arrays, textos, objetos e funcoes
const ls = [[1, 2, 3], "abcd", { length: 7 }, function (a, b) { }, [], "", new Uint8Array(5)];
const lo = [];
for (let r = 0; r < 2; r++) for (const v of ls) lo.push(v.length);
console.log(lo.join(","));

// erros: null/undefined
function tenta(fn) { try { return fn(); } catch (e) { return e.constructor.name; } }
console.log(tenta(() => getX(null)), tenta(() => getX(undefined)), tenta(() => setX(null, 1)), tenta(() => call({})), tenta(() => call(null)));

// objetos de literal: chaves repetidas, chaves numericas, espalhamento, computadas
const lit1 = { a: 1, b: 2, a: 3 };
const lit2 = { 2: "b", 1: "a", z: 0, 10: "c" };
const base = { m: 1, n: 2 };
const lit3 = { ...base, n: 3, o: 4 };
const nome = "dyn";
const lit4 = { [nome]: 1, [nome + "2"]: 2, fixo: 3 };
console.log(JSON.stringify(lit1), JSON.stringify(lit2), JSON.stringify(lit3), JSON.stringify(lit4), Object.keys(lit2).join());

// += e ++ em propriedades
const cnt = { n: 0, s: "a" };
for (let i = 0; i < 5; i++) { cnt.n += 2; cnt.n++; ++cnt.n; cnt.s += i; }
console.log(cnt.n, cnt.s, cnt.n--, cnt.n);

// proxy e getters no prototipo
const px = new Proxy({ x: 5 }, { get(t, p) { return p in t ? t[p] * 2 : "sem " + String(p); }, set(t, p, v) { t[p] = v + 1; return true; } });
console.log(getX(px), getX(px), setX(px, 10), getX(px));
const comGetter = Object.create({ get x() { return "g" + (this.base || 0); } });
const antes = getX(comGetter);
comGetter.base = 4;
console.log(antes, getX(comGetter));
