const xs = [0, 1, -1, 0.5, 1.5, 2.5, 1.005, 1.45, 8.345, 123.456, 0.000001, 1e-7, 123456789.123456789, 1e21, 5e-324, 1.7976931348623157e308, -0.0001, 0.1 + 0.2, 99.995, 10.235, 1234.5678, NaN, Infinity, -Infinity];
for (const x of xs) console.log(x, x.toFixed(0), x.toFixed(2), x.toFixed(5), x.toPrecision(3), x.toPrecision(10), x.toExponential(), x.toExponential(2));
console.log((255).toString(16), (255).toString(2), (-255).toString(36), (0.5).toString(2), (0.1).toString(2), (3.14159).toString(8), (1e21).toString(16), (123.456).toString(36), (2 ** 53).toString(2), (0.000001).toString(16), (35).toString(36), (1 / 3).toString(3), (-0.75).toString(2), NaN.toString(2));
console.log((1234.5).toLocaleString("en-US"), (1234.5).toLocaleString("pt-BR"), (1234567.891).toLocaleString("en-US"), (1234567.891).toLocaleString("pt-BR"), (0.5).toLocaleString("en-US"), (-1234.5678).toLocaleString("en-US"), (999).toLocaleString("en-US"), (1000).toLocaleString("en-US"), (1000).toLocaleString("de-DE"));
console.log((1234.5).toLocaleString("en-US", { minimumFractionDigits: 2 }), (1234.5).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }), (1234.5).toLocaleString("en-US", { style: "currency", currency: "USD" }), (0.256).toLocaleString("en-US", { style: "percent" }), (1234.5678).toLocaleString("en-US", { maximumFractionDigits: 1 }), (5).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), (1e9).toLocaleString("pt-BR"), (12).toLocaleString("en-US", { style: "currency", currency: "EUR" }), (1234.5).toLocaleString("pt-BR", { style: "currency", currency: "USD" }));
console.log(Math.sign(-3), Math.sign(0), Math.sign(2.5), Math.cbrt(27), Math.cbrt(-8), Math.cbrt(2), Math.hypot(3, 4), Math.hypot(), Math.hypot(1, 1), Math.log2(8), Math.log10(1000), Math.log10(2), Math.log10(1e-5));
console.log(Math.asin(1), Math.asin(0.5), Math.acos(1), Math.sinh(1), Math.cosh(1), Math.tanh(0.5), Math.asinh(1), Math.acosh(2), Math.expm1(1), Math.log1p(1), Math.clz32(1), Math.clz32(0), Math.clz32(-1), Math.imul(3, 4), Math.imul(0xffffffff, 5), Math.fround(5.5), Math.fround(5.05), Math.fround(1e40), Math.fround(0.1));
const o = { a: 1, b: 2 };
console.log(o.hasOwnProperty("a"), o.hasOwnProperty("z"), "a" in o, "z" in o, "toString" in o, 1 in [5, 6], 2 in [5, 6], "length" in [], delete o.a, o, "a" in o, delete o["b"], o);
class P { constructor() { this.x = 1; } m() {} }
const p = new P(); console.log("x" in p, "m" in p, p.hasOwnProperty("x"), p.hasOwnProperty("m"), Object.hasOwn(p, "x"), Object.hasOwn(p, "m"));
for (const k in { q: 1, w: 2 }) console.log(k);
for (var i = 0, n = 2; i < n; i++) console.log(i);
const proto = { hi() { return "hi " + this.n; } };
const ch = Object.create(proto); ch.n = "x"; console.log(ch.hi(), Object.getPrototypeOf(ch) === proto, proto.isPrototypeOf(ch), ch);
const nul = Object.create(null); nul.k = 1; console.log(nul.k, Object.keys(nul));
const dp = {}; Object.defineProperty(dp, "v", { get() { return 42; } }); Object.defineProperty(dp, "w", { value: 7 }); console.log(dp.v, dp.w);
console.log(Object.freeze({ a: 1 }), Object.is(NaN, NaN), Object.is(0, -0), Object.is(1, 1), Object.getOwnPropertyNames({ z: 1, y: 2 }));
function f(a, b) { return this.k + a + b; }
console.log(f.call({ k: 1 }, 2, 3), f.apply({ k: 10 }, [20, 30]), f.bind({ k: 100 }, 200)(300), f.bind({ k: 5 })(1, 2));
const bound = f.bind({ k: 1000 }); console.log(bound(1, 1), [1, 2].map(f.bind({ k: 0 }, 0)));
const counter = { n: 0, inc() { return ++this.n; } }; const inc = counter.inc.bind(counter); inc(); inc(); console.log(counter.n);
console.log(typeof f.call, Number.parseFloat("2.5x"), Number.parseInt("42px"));
console.log((25).toString(36), 0.1 + 0.2, (1e21).toLocaleString("en-US"), (123).toString(), (true).toString(), String(12.5.toFixed(1)));
