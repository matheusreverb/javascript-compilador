// console e Math usados como valores
const c = console;
c.log("via c", 1, { a: 2 });
c.info("info vai para stdout");
c.debug("debug tambem");
c.error("erro vai para stderr");
c.warn("aviso vai para stderr");
[1, 4, 9].forEach(console.log);
console.log([1, 4, 9].map(Math.sqrt));
const { max, min, floor } = Math;
console.log(max(1, 5, 3), min(4, 2, 8), floor(2.9));
console.log(typeof Math, typeof console, typeof Math.max, Math.PI, Math["floor"](2.7));
const fns = [Math.floor, Math.ceil, Math.abs, Math.round, Math.trunc];
console.log(fns.map((f) => f(-2.5)));
console.log([5, 2, 9].map((x) => Math.pow(x, 2)), Math.max(...[1, 7, 3]));
const ops = { raiz: Math.sqrt, log: console.log, seno: Math.sin };
ops.log(ops.raiz(16), ops.seno(0));
console.log([3, 1, 2].map(Math.abs).length, Math.hypot(3, 4), Math.sign(-3), Math.atan2(1, 1) > 0.78);
function aplica(f, v) {
  return f(v);
}
console.log(aplica(Math.cbrt, 27), aplica(Math.log2, 8));
console.error("so stderr");
console.log("fim");