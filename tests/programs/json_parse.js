const v = JSON.parse('{"a": [1, 2.5, -3e2, true, false, null, "s\\n\\u00e9\\"q"], "b": {"c": {}}, "10": 1, "d": []}');
console.log(v, JSON.parse("123"), JSON.parse('"x"'), JSON.parse(" [ ] "), JSON.parse("-0"));
console.log(JSON.parse('{"a":1,"b":[1,2]}', (k, val) => typeof val === "number" ? val + 1 : val));
const round = { n: 1, s: "a", arr: [1, [2, 3]], o: { k: null }, u: "ü\t\"" };
console.log(JSON.stringify(JSON.parse(JSON.stringify(round))) === JSON.stringify(round));
const big = []; for (let i = 0; i < 300; i++) big.push({ id: i, nome: "n" + i, tags: ["a", "b"], ok: i % 2 === 0 });
const txt = JSON.stringify(big); const back = JSON.parse(txt); console.log(txt.length, back.length, back[299].nome, back[10].ok);
