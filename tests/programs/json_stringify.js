console.log(JSON.stringify({a: 1, b: "x\ny\"z", c: [1, 2, {d: null}], e: undefined, f: () => 1, g: true, h: NaN, i: -0, j: 1.5e21}));
console.log(JSON.stringify([undefined, function(){}, Symbol("s"), 3]), JSON.stringify("é\u0001"), JSON.stringify(undefined), JSON.stringify(null), JSON.stringify(5));
console.log(JSON.stringify({a: [1, {b: 2}], c: {}, d: []}, null, 2));
console.log(JSON.stringify({a: 1, b: [1, 2]}, null, "--"));
console.log(JSON.stringify({a: 1, b: 2, c: 3}, ["a", "c"]), JSON.stringify({a: 1, b: "s"}, (k, v) => typeof v === "number" ? v * 2 : v));
class P { constructor() { this.x = 1; this.y = [1]; } get z() { return 5; } toJSON() { return { x: this.x, tipo: "P" }; } }
console.log(JSON.stringify(new P()), JSON.stringify({ p: new P(), m: new Map([[1, 2]]), s: new Set([1]) }));
console.log(String.fromCharCode(72, 105), String.fromCharCode(233), "\x41\u0042\u{1F600}".length);
