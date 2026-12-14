function bench(name, fn) {
  const t0 = performance.now();
  const r = fn();
  console.log(name + ": " + Math.round(performance.now() - t0) + " ms  (" + r + ")");
}
class P { constructor(x, y) { this.x = x; this.y = y; } get2() { return this.x; } }
const N = 3000000;
bench("leitura o.x (3M x2)", function () {
  const o = { x: 1, y: 2, z: 3 }; let s = 0;
  for (let i = 0; i < N; i++) { s += o.x; s += o.z; }
  return s;
});
bench("escrita o.x (3M x2)", function () {
  const o = { x: 1, y: 2, z: 3 };
  for (let i = 0; i < N; i++) { o.x = i; o.z = i; }
  return o.x;
});
bench("o.x += (3M)", function () {
  const o = { x: 1, y: 2, z: 3 };
  for (let i = 0; i < N; i++) { o.x += 2; }
  return o.x;
});
bench("chamada de metodo (3M)", function () {
  const o = new P(1, 2); let s = 0;
  for (let i = 0; i < N; i++) { s += o.get2(); }
  return s;
});
bench("chamada de funcao (3M)", function () {
  function f(a) { return a + 1; }
  let s = 0;
  for (let i = 0; i < N; i++) { s = f(s); }
  return s;
});
bench("new P (1M)", function () {
  let o = null;
  for (let i = 0; i < 1000000; i++) { o = new P(i, i); }
  return o.x;
});
bench("literal {x,y} (1M)", function () {
  let o = null;
  for (let i = 0; i < 1000000; i++) { o = { x: i, y: i }; }
  return o.x;
});
bench("array.length + a[i] (3M)", function () {
  const a = [1, 2, 3, 4, 5, 6, 7, 8]; let s = 0;
  for (let i = 0; i < N; i++) { s += a[i & 7] + a.length; }
  return s;
});
bench("Math.floor/sqrt (3M)", function () {
  let s = 0;
  for (let i = 0; i < N; i++) { s += Math.floor(Math.sqrt(i)); }
  return s;
});
bench("closure (3M)", function () {
  let c = 0; const inc = () => { c++; };
  for (let i = 0; i < N; i++) inc();
  return c;
});
