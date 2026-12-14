// objetos com muitas propriedades (indice de hash): busca, atualizacao, delete, chaves inteiras, ordem e coleta
const m = {};
for (let i = 0; i < 500; i++) m["chave" + i] = i * 2;
let soma = 0;
for (let i = 0; i < 500; i++) soma += m["chave" + i];
console.log(soma, Object.keys(m).length, m.chave0, m.chave499, m.chave500);

// atualizar nao duplica
for (let i = 0; i < 500; i += 3) m["chave" + i] = -i;
console.log(Object.keys(m).length, m.chave3, m.chave4);

// delete no meio e depois reinserir
for (let i = 0; i < 500; i += 2) delete m["chave" + i];
console.log(Object.keys(m).length, m.chave0, m.chave1, m.chave2, m.chave3);
m.chave0 = "volta";
m.novo = "fim";
const ks = Object.keys(m);
console.log(ks.length, ks[0], ks[ks.length - 2], ks[ks.length - 1], "chave250" in m, "chave251" in m);

// chaves inteiras vao na frente, em ordem
const n = {};
for (let i = 0; i < 40; i++) n["x" + i] = i;
n[30] = "a";
n[5] = "b";
n[100] = "c";
n[7] = "d";
console.log(Object.keys(n).slice(0, 6).join(","), n[5], n[30], n[100], n.x39, n["7"]);
delete n[5];
console.log(Object.keys(n).slice(0, 4).join(","), n[5], n[7], n.x0);

// chaves construidas em tempo de execucao (nao sao o mesmo ponteiro)
const q = {};
for (let i = 0; i < 100; i++) q[String(i * 7) + "-" + i] = i;
let ok = 0;
for (let i = 0; i < 100; i++) {
  const k = [String(i * 7), String(i)].join("-");
  if (q[k] === i) ok++;
}
console.log(ok, q["0-0"], q["693-99"], q["x"]);

// com coleta de lixo no meio: objetos temporarios
const grande = {};
for (let i = 0; i < 300; i++) {
  grande["k" + i] = { id: i, nome: "item" + i, lixo: [i, i + 1, i + 2] };
  const t = { a: "tmp" + i, b: [1, 2, 3] };
  if (t.a.length < 0) console.log("x");
}
let s2 = 0;
for (let i = 0; i < 300; i++) s2 += grande["k" + i].id + grande["k" + i].lixo[2];
console.log(s2, grande.k299.nome);

// for...in e JSON na ordem de insercao
const o = {};
for (let i = 0; i < 20; i++) o["p" + i] = i;
delete o.p3;
o.p3 = "novo";
let ordem = "";
for (const k in o) ordem += k + " ";
console.log(ordem);
console.log(JSON.stringify(o).length);

// contagem de palavras
const palavras = "a b c d e f g h i j k l m n o p q r s t u v w x y z aa bb cc dd ee a b c a".split(" ");
const cont = {};
for (let i = 0; i < palavras.length; i++) {
  const w = palavras[i];
  cont[w] = (cont[w] || 0) + 1;
}
console.log(cont.a, cont.b, cont.c, cont.z, cont.ee, Object.keys(cont).length);
