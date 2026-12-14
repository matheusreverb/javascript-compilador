function* g(n) {
  try {
    for (let i = 1; i <= n; i++) yield i;
  } finally {
    console.log("g fechado");
  }
}
for (const x of g(5)) {
  if (x === 2) break;
  console.log("x", x);
}
console.log("--- sem break");
for (const x of g(2)) console.log("y", x);
console.log("--- return");
function f() {
  for (const x of g(5)) {
    if (x === 3) return "ret" + x;
  }
}
console.log(f());
console.log("--- throw");
try {
  for (const x of g(5)) {
    if (x === 2) throw new Error("erro no corpo");
  }
} catch (e) {
  console.log(e.message);
}
console.log("--- continue externo");
outer: for (const a of [1, 2]) {
  for (const x of g(3)) {
    if (x === 2) continue outer;
    console.log("a", a, "x", x);
  }
}
console.log("--- continue normal");
for (const x of g(3)) {
  if (x === 1) continue;
  console.log("z", x);
}
console.log("--- iterador manual");
const it = {
  [Symbol.iterator]() {
    let i = 0;
    return {
      next() { return i < 5 ? { value: i++, done: false } : { value: undefined, done: true }; },
      return() { console.log("manual return"); return { done: true }; },
    };
  },
};
for (const v of it) { if (v === 1) break; }
for (const v of it) { }
console.log("--- rotulo");
lab: for (const x of g(3)) {
  for (const y of [1, 2]) {
    if (x === 2) break lab;
  }
}
console.log("--- Map/Set/arrays");
for (const [k, v] of new Map([[1, 2], [3, 4]])) { if (k === 1) break; }
for (const v of new Set([1, 2])) { break; }
for (const v of [1, 2, 3]) { if (v === 2) break; }
console.log("ok");
async function* ag() {
  try { yield 1; yield 2; yield 3; } finally { console.log("ag fechado"); }
}
(async () => {
  for await (const x of ag()) { if (x === 2) break; console.log("ax", x); }
  console.log("depois");
  for await (const x of [Promise.resolve(1), 2]) console.log("sync", x);
  try {
    for await (const x of ag()) throw new Error("falha");
  } catch (e) { console.log(e.message); }
})();
