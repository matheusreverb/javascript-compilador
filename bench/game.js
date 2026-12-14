function bench(name, fn) {
  const t0 = performance.now();
  const r = fn();
  console.log(name + ": " + Math.round(performance.now() - t0) + " ms  (" + r + ")");
}
const N = 2000000;
bench("Float32Array escrita+leitura 2M", function () {
  const a = new Float32Array(1024); let s = 0;
  for (let i = 0; i < N; i++) { a[i & 1023] = i * 0.5; s += a[(i + 3) & 1023]; }
  return s;
});
bench("Uint8Array 2M", function () {
  const a = new Uint8Array(1024); let s = 0;
  for (let i = 0; i < N; i++) { a[i & 1023] = i; s += a[(i + 3) & 1023]; }
  return s;
});
bench("array comum escrita+leitura 2M", function () {
  const a = new Array(1024).fill(0); let s = 0;
  for (let i = 0; i < N; i++) { a[i & 1023] = i; s += a[(i + 3) & 1023]; }
  return s;
});
bench("for-of array 2M", function () {
  const a = []; for (let i = 0; i < 1000; i++) a.push(i); let s = 0;
  for (let r = 0; r < 2000; r++) for (const v of a) s += v;
  return s;
});
bench("forEach 2M", function () {
  const a = []; for (let i = 0; i < 1000; i++) a.push(i); let s = 0;
  for (let r = 0; r < 2000; r++) a.forEach((v) => { s += v; });
  return s;
});
bench("map/filter 200k x10", function () {
  const a = []; for (let i = 0; i < 1000; i++) a.push(i); let s = 0;
  for (let r = 0; r < 200; r++) s += a.map((x) => x * 2).filter((x) => x % 3 === 0).length;
  return s;
});
bench("Math.floor/sqrt/abs/min/max 2M", function () {
  let s = 0;
  for (let i = 0; i < N; i++) { s += Math.floor(i / 3) + Math.sqrt(i) + Math.abs(i - 50) + Math.min(i, 7) + Math.max(i, 9); }
  return Math.round(s);
});
bench("Math.sin/cos 1M", function () {
  let s = 0;
  for (let i = 0; i < 1000000; i++) { s += Math.sin(i * 0.01) * Math.cos(i * 0.02); }
  return Math.round(s);
});
bench("Map set/get 200k", function () {
  const m = new Map(); let s = 0;
  for (let i = 0; i < 200000; i++) m.set(i, i);
  for (let i = 0; i < 200000; i++) s += m.get(i);
  return s;
});
bench("obj como mapa 200k", function () {
  const m = {}; let s = 0;
  for (let i = 0; i < 20000; i++) m["k" + i] = i;
  for (let i = 0; i < 20000; i++) s += m["k" + i];
  return s;
});
bench("push/pop 2M", function () {
  const a = []; let s = 0;
  for (let i = 0; i < N; i++) { a.push(i); if (i % 3 === 0) s += a.pop(); }
  return s + a.length;
});
bench("string concat 100k", function () {
  let s = ""; for (let i = 0; i < 100000; i++) s += "ab";
  return s.length;
});
bench("classe com herança 1M", function () {
  class A { constructor() { this.v = 1; } get() { return this.v; } }
  class B extends A { constructor() { super(); this.w = 2; } get() { return super.get() + this.w; } }
  const b = new B(); let s = 0;
  for (let i = 0; i < 1000000; i++) s += b.get();
  return s;
});
bench("spread/destructuring 300k", function () {
  let s = 0;
  for (let i = 0; i < 300000; i++) { const [a, b] = [i, i + 1]; const { x, y } = { x: a, y: b }; s += x + y; }
  return s;
});
