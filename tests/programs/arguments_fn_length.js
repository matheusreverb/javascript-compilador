function soma() {
  let t = 0;
  for (let i = 0; i < arguments.length; i++) t += arguments[i];
  return t;
}
console.log(soma(), soma(1), soma(1, 2, 3, 4, 5, 6));
function comNomes(a, b) {
  return [a, b, arguments.length, arguments[2]];
}
console.log(comNomes(1), comNomes(1, 2, 3), comNomes());
function comResto(a, ...r) {
  return [a, r, arguments.length];
}
console.log(comResto(1, 2, 3), comResto());
function padrao(a, b = 10) {
  return [a, b, arguments.length];
}
console.log(padrao(1), padrao(1, 2), padrao(1, undefined));
function viaArrow() {
  const f = () => arguments[0] + arguments.length;
  return f();
}
console.log(viaArrow(5, 6, 7));
function aninhada() {
  function interna() { return arguments.length; }
  return [arguments.length, interna(1, 2, 3, 4)];
}
console.log(aninhada(1, 2));
function repassa() { return soma.apply(null, arguments); }
console.log(repassa(1, 2, 3));
function copia() { return Array.from(arguments).map((x) => x * 2); }
console.log(copia(1, 2, 3), (function () { return [...arguments].join("-"); })(7, 8, 9));
const obj = { m() { return arguments.length; }, get g() { return arguments.length; } };
console.log(obj.m(1, 2), obj.g);
class K { constructor() { this.n = arguments.length; } met(a) { return arguments.length + a; } }
console.log(new K(1, 2, 3).n, new K().met(10, 20));
async function asy() { return arguments.length; }
asy(1, 2).then((v) => console.log("async", v));
function* gen() { yield arguments.length; }
console.log([...gen(1, 2, 3)]);
// fn.length
console.log(soma.length, comNomes.length, comResto.length, padrao.length, ((a, b, c) => 0).length, (function () {}).length);
console.log(((a, ...r) => 0).length, ((a = 1, b) => 0).length, (({ x }, [y]) => 0).length, K.length);
console.log(function (a, b) {}.length, (x => x).length);
function curry(fn) {
  return function c(...args) { return args.length >= fn.length ? fn(...args) : (...more) => c(...args, ...more); };
}
console.log(curry((a, b, c) => a + b + c)(1)(2)(3), curry((a, b) => a * b)(3, 4));
function pr() { console.log(arguments); } pr(1, 'a', [2]); pr();
function pr2() { console.log(arguments); } pr2(1,2,3,4,5,6,7,8,9,10);
