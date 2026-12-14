const n = 1234567.891;
console.log(new Intl.NumberFormat("en-US").format(n));
console.log(new Intl.NumberFormat("pt-BR").format(n));
console.log(new Intl.NumberFormat("de-DE").format(n));
console.log(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n));
console.log(new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(1234.5));
console.log(new Intl.NumberFormat("en-US", { style: "percent" }).format(0.256));
console.log(new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(3.14159));
console.log(new Intl.NumberFormat("en-US", { minimumFractionDigits: 2 }).format(5));
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
console.log([10, 2500.5, 0.99].map(brl.format));

const col = new Intl.Collator("pt-BR");
console.log(["z", "a", "é", "b"].sort(col.compare));
console.log(col.compare("a", "b"), col.compare("b", "a"), col.compare("a", "a"));

const pr = new Intl.PluralRules("en-US");
console.log(pr.select(0), pr.select(1), pr.select(2));
const ord = new Intl.PluralRules("en-US", { type: "ordinal" });
console.log([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map((x) => x + ":" + ord.select(x)).join(" "));

const lf = new Intl.ListFormat("en", { style: "long", type: "conjunction" });
console.log(lf.format(["a", "b", "c"]), "|", lf.format(["a", "b"]), "|", lf.format(["a"]));
console.log(new Intl.ListFormat("pt", { type: "disjunction" }).format(["x", "y", "z"]));

const d = new Date(2024, 2, 15, 14, 30, 5);
console.log(new Intl.DateTimeFormat("en-US").format(d));
console.log(new Intl.DateTimeFormat("pt-BR").format(d));
console.log(new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric" }).format(d));