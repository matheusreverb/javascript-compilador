function* naturais() {
  try {
    let i = 1;
    while (true) yield i++;
  } finally {
    console.log("naturais fechado");
  }
}

const [a, b, c] = naturais();
console.log(a, b, c);

const [x, , z] = naturais();
console.log(x, z);

const [] = naturais();
console.log("vazio");

// gerador curto: acaba antes do padrao, sem return()
function* curto() {
  try {
    yield "u";
  } finally {
    console.log("curto fechado");
  }
}
const [p, q, r] = curto();
console.log(p, q, r);

// valores padrao
const [d1 = 10, d2 = 20] = curto();
console.log(d1, d2);

// resto consome tudo
function* tres() {
  yield 1;
  yield 2;
  yield 3;
}
const [h, ...resto] = tres();
console.log(h, resto);

// iterador manual com return()
const it = {
  [Symbol.iterator]() {
    let i = 0;
    return {
      next() {
        return i < 5 ? { value: i++, done: false } : { value: undefined, done: true };
      },
      return() {
        console.log("manual return");
        return { done: true };
      },
    };
  },
};
const [m, n] = it;
console.log(m, n);

// Map / Set / arrays / strings
const [[k1, v1]] = new Map([
  ["a", 1],
  ["b", 2],
]);
console.log(k1, v1);
const [s1, s2] = new Set([7, 8, 9]);
console.log(s1, s2);
const [l1, l2] = "xyz";
console.log(l1, l2);
const [g1, g2] = [1, 2, 3];
console.log(g1, g2);

// atribuicao, parametros e for...of
let u, w;
[u, w] = naturais();
console.log(u, w);
function soma([i, j]) {
  return i + j;
}
console.log(soma(naturais()));
for (const [e1, e2] of [naturais()]) console.log(e1, e2);

// troca de variaveis continua funcionando
let t1 = 1,
  t2 = 2;
[t1, t2] = [t2, t1];
console.log(t1, t2);

try {
  const [bad] = null;
} catch (e) {
  console.log(e instanceof TypeError);
}
