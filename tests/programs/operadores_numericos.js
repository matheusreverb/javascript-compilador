// caminhos rapidos de numeros (inline) e os de fallback (textos, undefined...) precisam dar o mesmo resultado
function fmt(x) {
  if (Object.is(x, -0)) return "-0";
  if (typeof x !== "number" || x !== x || x === Infinity || x === -Infinity) return String(x);
  if (Math.abs(x) >= 1e15) return "big" + (x > 0 ? "+" : "-") + Math.floor(Math.log2(Math.abs(x)));
  return String(Math.round(x * 100) / 100);
}
const nums = [0, -0, 1, -1, 2, 7, -7, 0.5, -0.5, 1.5, 255, 256, 65536, 2147483647, 2147483648, -2147483649, 4294967295, 4294967296, 1e10, -1e10, 1e300, NaN, Infinity, -Infinity];
const out = [];
for (const a of nums) {
  for (const b of nums) {
    out.push(
      [a + b, a - b, a * b, a / b, a % b, a & b, a | b, a ^ b, a << b, a >> b, a >>> b, a < b, a <= b, a > b, a >= b, a == b, a != b, a === b, a !== b]
        .map(fmt)
        .join(","),
    );
  }
}
let h = 0;
for (const line of out) {
  for (let i = 0; i < line.length; i++) h = (h * 31 + line.charCodeAt(i)) % 1000000007;
}
console.log(out.length, h);
console.log(out[0], out[30], out[100], out[300], out[500]);

// misturas: texto, undefined, null, booleano
const mix = ["5", "x", undefined, null, true, false, "", "1", 3];
const res = [];
for (const a of mix) {
  for (const b of mix) {
    res.push(String(a + b) + "|" + String(a - b) + "|" + String(a * b) + "|" + String(a % b) + "|" + (a < b) + "|" + (a >= b) + "|" + (a == b) + "|" + (a === b) + "|" + (a & b) + "|" + (a >> b));
  }
}
console.log(res.join("\n"));

// ++/-- e condicoes
let i = 0;
let s = "7";
let u;
let n = null;
console.log(i++, i, ++i, i--, --i, s++, s, u++, u, n++, n);
let c = 0;
for (let k = 0; k < 10; k++) {
  if (k % 3 === 0 && k !== 6) c += k;
  if (k > 4 && k <= 8) c += 100;
  if (!(k >= 9)) c += 1;
}
console.log(c);
let x = 5;
while (x > 0.5) x = x / 2;
console.log(x);
const f = 0.1 + 0.2;
console.log(f < 0.3, f > 0.3, f <= 0.30000000000000004, f === 0.30000000000000004);
if (NaN < 1 || NaN > 1 || NaN <= 1 || NaN >= 1) console.log("erro NaN"); else console.log("NaN ok");
console.log(5 % 3, -5 % 3, 5 % -3, 5.5 % 2, 0 % 5, 5 % 0, 2 ** 10, 7 % 7, 1e15 % 7);
