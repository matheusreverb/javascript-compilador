// ---- Proxy: get / set / has / deleteProperty / ownKeys
const log = [];
const alvo = { a: 1, b: 2 };
const p = new Proxy(alvo, {
  get(t, k, r) {
    log.push("get " + String(k));
    return k in t ? t[k] : "padrao";
  },
  set(t, k, v, r) {
    log.push("set " + String(k) + "=" + v);
    t[k] = v * 2;
    return true;
  },
  has(t, k) {
    log.push("has " + String(k));
    return k !== "b" && k in t;
  },
  deleteProperty(t, k) {
    log.push("delete " + String(k));
    delete t[k];
    return true;
  },
});
console.log(p.a, p.zzz);
p.c = 10;
console.log(alvo.c, p.c);
console.log("a" in p, "b" in p, "q" in p);
delete p.a;
console.log(alvo);
console.log(log);

// sem traps: repassa ao alvo
const simples = new Proxy({ x: 1 }, {});
simples.y = 2;
console.log(simples.x, simples.y, Object.keys(simples), JSON.stringify(simples));
console.log(simples);

// validacao (padrao classico)
const validado = new Proxy(
  {},
  {
    set(t, k, v) {
      if (k === "idade" && typeof v !== "number") throw new TypeError("idade deve ser numero");
      t[k] = v;
      return true;
    },
  },
);
validado.idade = 30;
try {
  validado.idade = "x";
} catch (e) {
  console.log(e.name, e.message);
}
console.log(validado.idade);

// trap set que devolve false (modo estrito) lanca TypeError
const ro = new Proxy({ k: 1 }, { set() { return false; } });
try {
  ro.k = 2;
} catch (e) {
  console.log(e.name, e.message);
}

// ownKeys, spread, Object.entries/values, for...in
const ok = new Proxy({ a: 1, b: 2, c: 3 }, { ownKeys(t) { return ["a", "c"]; } });
console.log(Object.keys(ok), Object.values(ok), Object.entries(ok));
console.log({ ...ok });
const vis = [];
for (const k in ok) vis.push(k);
console.log(vis);

// valores padrao, contagem de acessos e proxy de array
const contagem = {};
const contador = new Proxy(contagem, {
  get(t, k) {
    return k in t ? t[k] : 0;
  },
});
contador.a++;
contador.a++;
contador.b += 5;
console.log(contagem, contador.zzz);

const arr = new Proxy([1, 2, 3], {
  get(t, k) {
    if (typeof k === "string" && /^-\d+$/.test(k)) return t[t.length + Number(k)];
    return t[k];
  },
});
console.log(arr[0], arr[-1], arr.length);

// instanceof e protótipo vêm do alvo
class Animal {
  falar() {
    return "som";
  }
}
const pa = new Proxy(new Animal(), {});
console.log(pa instanceof Animal, pa.falar());

// ---- Reflect
const o = { x: 1 };
console.log(Reflect.get(o, "x"), Reflect.has(o, "x"), Reflect.has(o, "y"));
console.log(Reflect.set(o, "y", 5), o.y);
console.log(Reflect.ownKeys(o));
console.log(Reflect.deleteProperty(o, "x"), o);
console.log(typeof Reflect.getPrototypeOf(o));
console.log(Reflect.apply(Math.max, null, [1, 5, 3]));
console.log(Reflect.apply(function (a, b) { return this.m + a + b; }, { m: 10 }, [1, 2]));
class Pt {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}
const pt = Reflect.construct(Pt, [3, 4]);
console.log(pt, pt instanceof Pt);
Reflect.defineProperty(o, "fixo", { value: 7, enumerable: false });
console.log(o.fixo);

// Proxy + Reflect (padrao comum de logging)
const rastro = [];
const lp = new Proxy({ n: 1 }, {
  get(t, k, r) {
    rastro.push("get:" + String(k));
    return Reflect.get(t, k, r);
  },
  set(t, k, v, r) {
    rastro.push("set:" + String(k));
    return Reflect.set(t, k, v, r);
  },
});
lp.n = lp.n + 1;
console.log(lp.n, rastro);
