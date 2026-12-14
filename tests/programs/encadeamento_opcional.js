const o = { a: { b: 1 }, f() { return this.a.b + 10; }, arr: [1, 2], n: null };
console.log(o?.a?.b, o.x?.y, o.f?.(), o.g?.(), o?.["a"], null?.x, undefined?.[0]);
console.log(o.x?.y.z.w, o.a?.b.toFixed?.(2), o.arr?.[1], o.arr?.map((x) => x * 2), o.n?.length, o.n ?? "d", o.x?.[1]?.y);
let calls = 0; const g = () => { calls++; return null; }; console.log(g()?.x.y.z, calls);
const s = "abc"; console.log(s?.length, s?.toUpperCase(), `${o?.a?.b}-${o.x?.y}`, 1 ? .5 : 2, true ?.5 : 1);
function h(p) { return p?.name?.first ?? "anon"; } console.log(h({ name: { first: "Ann" } }), h({}), h(), h(null));
const cb = undefined; console.log(cb?.(1, 2), (() => 5)?.());
class K { m() { return this.v; } constructor() { this.v = 9; } } const k = new K(); console.log(k?.m(), k.m?.(), k.zz?.());
const arrf = [(x) => x + 1]; console.log(arrf[0]?.(1), arrf[1]?.(1));
