// Variaveis em registradores, condicoes fundidas e lacos invertidos: o resultado nativo tem que ser igual ao do Node.
const out = [];
const log = (...a) => out.push(a.join(" "));

// 1. coletor: ponteiros que so existem em registradores enquanto as alocacoes disparam coletas
function lista(n) {
  let head = null;
  for (let i = 0; i < n; i++) {
    head = { v: i, next: head };
    const lixo = [i, i + 1, "s" + i, { q: i }];
    if (lixo.length > 100) head = null;
  }
  let s = 0;
  for (let p = head; p; p = p.next) s += p.v;
  return s;
}
log("lista", lista(3000), lista(10));

function arvore(d) {
  if (d === 0) return { l: null, r: null, v: 1 };
  const l = arvore(d - 1);
  const lixo = new Array(20).fill(d);
  const r = arvore(d - 1);
  return { l: l, r: r, v: l.v + r.v + lixo.length - 20 };
}
log("arvore", arvore(10).v);

function textos(n) {
  let acc = "";
  let cont = 0;
  for (let i = 0; i < n; i++) {
    const t = "x" + i + "-" + (i * 3);
    cont += t.length;
    if (i % 50 === 0) acc += t[0];
  }
  return acc.length + ":" + cont;
}
log("textos", textos(4000));

// 2. excecoes atravessando frames que usam registradores
function thrower(x) { if (x % 3 === 0) throw new Error("t" + x); return x; }
function f(a, b) {
  let s = 0;
  for (let i = 0; i < 100; i++) { s += i * a; if (i === b) s += thrower(i); }
  return s;
}
function g() {
  let acc = 0;
  for (let k = 0; k < 8; k++) {
    try { acc += f(k, 30 + k); } catch (e) { acc += e.message.length * 1000; }
  }
  return acc;
}
function topo() {
  let total = 0;
  for (let j = 0; j < 4; j++) { total += g() + j; let w = total % 7; total += w; }
  return total;
}
log("excecoes", topo());

function comFinally(n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    try { if (i % 4 === 0) throw i; r += i; } catch (x) { r -= x; } finally { r += 100; }
  }
  return r;
}
log("finally", comFinally(20));

// 3. geradores e funcoes assincronas: as variaveis atravessam a troca de pilha
function* contador(n, passo) {
  let total = 0;
  for (let i = 0; i < n; i++) { total += i * passo; yield total; }
  return total;
}
const g1 = contador(5, 2), g2 = contador(4, 3);
const inter = [];
for (let k = 0; k < 6; k++) { inter.push(g1.next().value, g2.next().value); }
log("geradores", inter.join(","));

async function esperar(x) { return x * 2; }
async function assinc(n) {
  let soma = 0;
  for (let i = 0; i < n; i++) { const v = await esperar(i); soma += v; }
  return soma;
}
assinc(6).then((v) => log("async", v));
Promise.all([assinc(3), assinc(4)]).then((v) => log("async2", v.join("+")));

// 4. closures junto de variaveis comuns
function misto(n) {
  let contador = 0;
  let quente = 0;
  const inc = () => { contador++; };
  for (let i = 0; i < n; i++) { inc(); quente += i * 2; }
  return contador + ":" + quente;
}
log("closure", misto(1000));

// 5. mais variaveis quentes do que registradores
function muitas(n) {
  let a = 1, b = 2, c = 3, d = 4, e = 5, f2 = 6, g2 = 7, h = 8, i2 = 9, j = 10;
  for (let k = 0; k < n; k++) {
    a = (a + b) % 1000; b = (b + c) % 1000; c = (c + d) % 1000; d = (d + e) % 1000; e = (e + f2) % 1000;
    f2 = (f2 + g2) % 1000; g2 = (g2 + h) % 1000; h = (h + i2) % 1000; i2 = (i2 + j) % 1000; j = (j + a) % 1000;
  }
  return [a, b, c, d, e, f2, g2, h, i2, j].join(",");
}
log("muitas", muitas(500));

// 6. recursao e parametros alterados
function ack(m, n) { return m === 0 ? n + 1 : n === 0 ? ack(m - 1, 1) : ack(m - 1, ack(m, n - 1)); }
log("ack", ack(2, 3));
function colatz(n) { let passos = 0; while (n !== 1) { n = n % 2 === 0 ? n / 2 : 3 * n + 1; passos++; } return passos; }
log("collatz", colatz(27), colatz(97));
function soma(n, acc) { for (; n > 0; n--) acc += n; return acc; }
log("soma", soma(100, 5));

// 7. condicoes: &&, ||, !, ?:, comparacoes mistas, lacos while/do-while/for com break/continue rotulados
function condicoes(n) {
  let r = [];
  for (let i = 0; i < n; i++) {
    if (i % 2 === 0 && i % 3 === 0) r.push("a");
    else if (i % 5 === 0 || i === 7) r.push("b");
    else if (!(i < 3) && !(i > 8)) r.push("c");
    else if (i == "4" || i === null) r.push("d");
    else r.push(i > 9 ? "e" : "f");
  }
  return r.join("");
}
log("condicoes", condicoes(14));
function lacos() {
  let s = 0;
  externo: for (let i = 0; i < 10; i++) {
    let j = 0;
    while (true) {
      j++;
      if (j > i) continue externo;
      if (i * j > 30) break externo;
      s += i * j;
    }
  }
  let k = 0;
  do { s += k; k += 3; } while (k < 20 && s < 1000);
  for (;;) { if (++k > 25) break; s++; }
  return s + ":" + k;
}
log("lacos", lacos());

// 8. strings, comparacoes nao numericas e conversoes dentro de lacos
function mistura(v) {
  let acc = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x === undefined || x === null) acc += 1000;
    else if (x < 10) acc += x;
    else if (x >= "m") acc += 7;
    else acc -= 1;
  }
  return acc;
}
log("mistura", mistura([1, 5, undefined, null, 12, "a", "z", true, NaN, 3.5]));

Promise.resolve().then(() => setTimeout(() => console.log(out.join("\n")), 0));
