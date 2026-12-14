const d = /(?<y>\d{4})-(?<m>\d{2})/.exec("on 2024-06-09");
console.log(d);
console.log(d.groups, Object.keys(d.groups), JSON.stringify(d.groups));
console.log(new RegExp("\\d+\\.\\d*", "g").exec("v 12.5 ok"));
const total = 10, parts = 4, n = total / parts / 2;
console.log(n, [1, 2, 3].map((x) => x / 2), (n + 1) / 2, 8 / 2 / 2);
let k = 4; k++; console.log(k / 2);
if (k > 1) /5/.test("5") && console.log("regex apos if");
async function main() {
  const r = await Promise.resolve("a-b-c");
  console.log(r.split(/-/), r.replace(/-/g, "+"));
  await new Promise((res) => setTimeout(res, 5));
  console.log("async".match(/s(y)n/)[1]);
}
main();
class Tokenizer {
  constructor(src) { this.re = /\s*(?:(\d+)|(\w+)|(.))/y; this.src = src; }
  all() {
    const out = [];
    this.re.lastIndex = 0;
    let m;
    while (this.re.lastIndex < this.src.length && (m = this.re.exec(this.src))) {
      out.push(m[1] !== undefined ? "N" + m[1] : m[2] !== undefined ? "I" + m[2] : "P" + m[3]);
    }
    return out;
  }
}
console.log(new Tokenizer("x = 42 + foo*(7)").all());
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
console.log(slug("  Hello, World! 2024  "));
const tpl = "Olá {{nome}}, você tem {{n}} msgs";
console.log(tpl.replace(/\{\{(\w+)\}\}/g, (_, key) => ({ nome: "Ana", n: 3 })[key]));
console.log("a,b;c".split(/[,;]/).length, "k1=v1&k2=v2".split("&").map((p) => p.split("=")));
console.log("The Quick Brown".match(/[A-Z]/g).join(""), "abc".match(/(?:)/g));
console.log(/\d+(?=%)/.exec("50% off")[0], "a.b*c".replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
