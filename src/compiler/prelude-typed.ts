/**
 * Arrays tipados (Int8Array ... Float64Array), escritos em JS e compilados com o programa do usuario.
 *
 * Um array tipado e um array comum do runtime marcado com o codigo do tipo; toda escrita `ta[i] = v`
 * converte o valor para o tipo (wrap de inteiros, clamp, arredondamento para float32), e `ta.length`,
 * `slice`, `map`, `filter`, `sort` (numerico) e o console.log entendem a marca (ver rt.ts: `__rt_tacoerce`).
 *
 * Limitacoes: sem ArrayBuffer/DataView (nao ha visoes sobre a mesma memoria), `subarray` copia,
 * o construtor aceita numero, array, array tipado ou objeto com `length`, e `instanceof` nao reconhece os tipos.
 */
export const TYPED_SOURCE = String.raw`
function __taCtor(tt, a) {
  if (a === undefined || a === null) return __tnew(tt, 0);
  if (typeof a !== "object") {
    const n = Math.floor(Number(a));
    if (n !== n) return __tnew(tt, 0);
    if (!(n >= 0) || n > 1073741824) throw new RangeError("Invalid typed array length: " + a);
    return __tnew(tt, n);
  }
  const len = a.length;
  if (typeof len !== "number") throw new TypeError("Arrays tipados aceitam apenas numero, array ou objeto com length");
  const r = __tnew(tt, len);
  for (let i = 0; i < len; i++) r[i] = a[i];
  return r;
}

function __taMake(tt, size) {
  const f = function (a) {
    return __taCtor(tt, a);
  };
  f.BYTES_PER_ELEMENT = size;
  f.from = function (src, fn) {
    const len = src.length;
    const r = __tnew(tt, len);
    for (let i = 0; i < len; i++) r[i] = fn === undefined ? src[i] : fn(src[i], i);
    return r;
  };
  f.of = function (...xs) {
    return __taCtor(tt, xs);
  };
  return f;
}

const Int8Array = __taMake(1, 1);
const Uint8Array = __taMake(2, 1);
const Uint8ClampedArray = __taMake(3, 1);
const Int16Array = __taMake(4, 2);
const Uint16Array = __taMake(5, 2);
const Int32Array = __taMake(6, 4);
const Uint32Array = __taMake(7, 4);
const Float32Array = __taMake(8, 4);
const Float64Array = __taMake(9, 8);

__mproto.set = function (src, off) {
  off = off === undefined ? 0 : Math.trunc(Number(off));
  const n = src.length;
  if (!(off >= 0) || off + n > this.length) throw new RangeError("offset is out of bounds");
  const tmp = src.slice();
  for (let i = 0; i < n; i++) this[off + i] = tmp[i];
};
__mproto.subarray = function (b, e) {
  return this.slice(b, e);
};
`;
