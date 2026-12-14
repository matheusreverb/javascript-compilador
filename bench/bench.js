// Micro benchmarks: cada um imprime "nome: ms". Mesmo codigo roda no Node e no .exe.
function bench(name, fn) {
  const t0 = performance.now();
  const r = fn();
  const dt = performance.now() - t0;
  console.log(name + ": " + Math.round(dt) + " ms  (" + r + ")");
}

function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

bench("fib(30)", function () { return fib(30); });

bench("soma 50M", function () {
  let s = 0;
  for (let i = 0; i < 50000000; i++) { s += i; }
  return s;
});

bench("laco aninhado 6000x6000 (xor)", function () {
  let s = 0;
  for (let i = 0; i < 6000; i++) {
    for (let j = 0; j < 6000; j++) { s = (s + (i ^ j)) % 1000003; }
  }
  return s;
});

bench("crivo 4M", function () {
  const n = 4000000;
  const marca = new Array(n + 1).fill(true);
  let cont = 0;
  for (let i = 2; i <= n; i++) {
    if (marca[i]) {
      cont++;
      for (let j = i * 2; j <= n; j += i) marca[j] = false;
    }
  }
  return cont;
});

bench("matriz 120x120 (x10)", function () {
  const N = 120;
  const a = [], b = [], c = [];
  for (let i = 0; i < N; i++) {
    a.push([]); b.push([]); c.push([]);
    for (let j = 0; j < N; j++) { a[i].push(i + j); b[i].push(i - j); c[i].push(0); }
  }
  for (let r = 0; r < 10; r++) {
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        let s = 0;
        for (let k = 0; k < N; k++) s += a[i][k] * b[k][j];
        c[i][j] = s;
      }
    }
  }
  return c[7][9];
});

class Vec {
  constructor(x, y) { this.x = x; this.y = y; }
  add(o) { return new Vec(this.x + o.x, this.y + o.y); }
  len2() { return this.x * this.x + this.y * this.y; }
}
bench("objetos/metodos 2M", function () {
  let v = new Vec(0, 0);
  const d = new Vec(1, 2);
  let t = 0;
  for (let i = 0; i < 2000000; i++) { v = v.add(d); t += v.len2() % 7; }
  return t;
});

bench("particulas 1000 x 2000 passos", function () {
  const ps = [];
  for (let i = 0; i < 1000; i++) ps.push({ x: i, y: 0, vx: 1.5, vy: 0.25 });
  for (let step = 0; step < 2000; step++) {
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.x += p.vx; p.y += p.vy;
      if (p.x > 800) p.vx = -p.vx;
      if (p.y > 600) p.vy = -p.vy;
    }
  }
  return Math.round(ps[10].x);
});

bench("strings 300k", function () {
  let n = 0;
  for (let i = 0; i < 300000; i++) { const s = "item" + i; n += s.length + s.charCodeAt(2); }
  return n;
});
