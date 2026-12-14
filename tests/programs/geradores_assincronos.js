const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function* contar(n) {
  for (let i = 1; i <= n; i++) {
    await sleep(2);
    yield i;
  }
  return "fim";
}
async function* dobro(src) {
  for await (const x of src) yield x * 2;
}
async function* delega() {
  const r = yield* contar(2);
  yield "ret=" + r;
  yield* [10, 20];
  yield Promise.resolve("prom");
}
const obj = {
  async *g() { yield 1; yield 2; },
  async *[Symbol.asyncIterator]() { yield "a"; yield "b"; },
};
class C {
  static async *s() { yield "s1"; }
  async *m() { yield this.v; }
  v = "mm";
}
async function main() {
  const out = [];
  for await (const x of contar(3)) out.push(x);
  console.log(out);
  const d = [];
  for await (const x of dobro(contar(3))) d.push(x);
  console.log(d);
  const e = [];
  for await (const x of delega()) e.push(x);
  console.log(e);
  for await (const x of obj.g()) console.log("g", x);
  for await (const x of obj) console.log("obj", x);
  for await (const x of C.s()) console.log(x);
  for await (const x of new C().m()) console.log(x);
  // protocolo manual
  const it = contar(2);
  console.log(await it.next(), await it.next(), await it.next(), await it.next());
  // pedidos em fila
  const it2 = contar(3);
  const ps = [it2.next(), it2.next(), it2.next(), it2.next(), it2.next()];
  console.log(await Promise.all(ps));
  // return / throw
  async function* limpa() {
    try {
      yield 1;
      yield 2;
    } finally {
      console.log("limpou");
    }
  }
  const it3 = limpa();
  console.log(await it3.next(), await it3.return("x"), await it3.next());
  async function* erra() {
    yield 1;
    throw new Error("boom");
  }
  try {
    for await (const x of erra()) console.log("e", x);
  } catch (err) {
    console.log("pegou", err.message);
  }
  const it4 = limpa();
  await it4.next();
  try { await it4.throw(new Error("injetado")); } catch (err) { console.log(err.message); }
  console.log(await it4.next());
  // gerador nunca iniciado
  const it5 = limpa();
  console.log(await it5.return(7), await it5.next());
  // await dentro e yield de valor assincrono
  async function* misto() {
    const a = await Promise.resolve(5);
    const b = yield a;
    console.log("recebeu", b);
    yield await sleep(1).then(() => a + 1);
  }
  const it6 = misto();
  console.log(await it6.next(), await it6.next("olá"), await it6.next());
  // consumo concorrente
  const [r1, r2] = await Promise.all([(async () => { const o = []; for await (const x of contar(2)) o.push("A" + x); return o; })(), (async () => { const o = []; for await (const x of contar(2)) o.push("B" + x); return o; })()]);
  console.log(r1, r2);
}
main().then(() => console.log("ok"));
console.log("sync primeiro", typeof contar(1)[Symbol.asyncIterator]);
