function bench(name, fn) {
  const t0 = performance.now();
  const r = fn();
  console.log(name + ": " + Math.round(performance.now() - t0) + " ms  (" + r + ")");
}
class E { }
class P { constructor(x, y) { this.x = x; this.y = y; } }
const N = 1000000;
bench("{} 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = {}; } return 1; });
bench("{x:i} 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = {x: i}; } return 1; });
bench("{x,y,z,w} 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = {x: i, y: i, z: i, w: i}; } return 1; });
bench("[] 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = []; } return 1; });
bench("[1,2,3] 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = [i, i, i]; } return 1; });
bench("new E 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = new E(); } return 1; });
bench("new P 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = new P(i, i); } return 1; });
bench("'a'+i 1M", function () { let o = null; for (let i = 0; i < N; i++) { o = "a" + i; } return 1; });
bench("push 1M", function () { const a = []; for (let i = 0; i < N; i++) { a.push(i); } return a.length; });
