const sleep = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
const asyncIt = {
  [Symbol.asyncIterator]() {
    let i = 0;
    return { next: () => sleep(5).then(() => (i < 3 ? { done: false, value: i++ * 10 } : { done: true, value: undefined })) };
  },
};
class Fila {
  constructor(n) { this.n = n; }
  [Symbol.asyncIterator]() {
    let i = 0; const n = this.n;
    return { next() { return Promise.resolve(i < n ? { value: "f" + i++, done: false } : { done: true }); } };
  }
}
async function main() {
  for await (const x of asyncIt) console.log("assinc", x);
  for await (const x of [1, sleep(5, 2), Promise.resolve(3)]) console.log("sinc", x);
  for await (const c of "ab") console.log("char", c);
  for await (const f of new Fila(2)) console.log(f);
  for await (const x of new Set([7, 8])) { if (x === 8) break; console.log("set", x); }
  try { for await (const x of 5) console.log(x); } catch (e) { console.log(e.name + ": " + e.message); }
  const r = [];
  for await (const [a, b] of [[1, 2], [3, 4]]) r.push(a + b);
  console.log(r);
}
main().then(() => console.log("fim"));
