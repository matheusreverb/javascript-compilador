function nome(n) {
  switch (n) {
    case 1: return "um";
    case 2:
    case 3: return "dois ou tres";
    case "x": return "letra";
    default: return "outro";
  }
}
console.log(nome(1), nome(2), nome(3), nome("x"), nome(9), nome("1"));
let log = [];
for (let i = 0; i < 6; i++) {
  switch (i % 3) {
    case 0: log.push("a" + i);
    case 1: log.push("b" + i); break;
    default: log.push("c" + i); continue;
  }
  log.push("fim" + i);
}
console.log(log.join(","));
function sw2(v) {
  let r = "";
  switch (v) {
    default: r += "d";
    case 5: r += "5"; break;
    case 6: r += "6";
  }
  return r;
}
console.log(sw2(5), sw2(6), sw2(7));
switch (3) { case 1: console.log("nao"); }
{
  let k = 2;
  switch (k) { case 2: { let z = k * 10; console.log(z); break; } case 3: console.log("no"); }
}
const f = (x) => { switch (typeof x) { case "number": return x * 2; case "string": return x + x; default: return null; } };
console.log(f(4), f("ab"), f(true));
let n = 0;
do { n++; } while (n < 5);
console.log(n);
let m = 10;
do { m++; } while (false);
console.log(m);
let s = 0, i = 0;
do { i++; if (i % 2 === 0) continue; if (i > 9) break; s += i; } while (i < 20);
console.log(s, i);
outer: for (let a = 0; a < 4; a++) {
  for (let b = 0; b < 4; b++) {
    if (b === 2) continue outer;
    if (a === 3) break outer;
    console.log("ab", a, b);
  }
}
let w = 0;
loop1: while (true) { w++; do { w += 10; if (w > 40) break loop1; continue loop1; } while (true); }
console.log(w);
blk: { console.log("antes"); if (w > 0) break blk; console.log("nunca"); }
console.log("depois");
for (const x of [1, 2, 3]) { if (x === 2) continue; console.log("x", x); }
fo: for (const x of [1, 2, 3]) { for (const y of "ab") { if (y === "b") continue fo; if (x === 3) break fo; console.log(x, y); } }
try {
  for (const q of [1, 2]) { try { switch (q) { case 1: continue; case 2: throw new Error("boom"); } } finally { console.log("fin", q); } }
} catch (e) { console.log(e.message); }
const fns = [];
for (let j = 0; j < 3; j++) { switch (j) { case 1: fns.push(() => j * 100); break; default: fns.push(() => -j); } }
console.log(fns.map((g) => g()));
const obj = { default: 1, case: 2, do: 3 };
console.log(obj.default + obj.case + obj.do);
