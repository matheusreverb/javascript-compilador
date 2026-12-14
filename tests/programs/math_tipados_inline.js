// Math.floor/ceil/trunc/sqrt/abs e escrita em arrays tipados (caminhos rapidos inline) contra o Node
const vals = [0, -0, 0.5, -0.5, 1.5, -1.5, 2.9999, -2.9999, 255.5, 256, -1, -129, 127.9, 65535.7, 65536, -32769,
  2147483647, 2147483648, -2147483648, -2147483649, 4294967295, 4294967296, 1e10, 1e20, -1e20, 1 / 3,
  Infinity, -Infinity, NaN, 3.4e38, 1e39, 1e-46, 16777217, 0.1];
const nomes = ["floor", "ceil", "trunc", "sqrt", "abs"];
for (let n = 0; n < nomes.length; n++) {
  const partes = [];
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    let r;
    if (n === 0) r = Math.floor(v);
    else if (n === 1) r = Math.ceil(v);
    else if (n === 2) r = Math.trunc(v);
    else if (n === 3) r = Math.sqrt(v);
    else r = Math.abs(v);
    partes.push(Object.is(r, -0) ? "-0" : String(r));
  }
  console.log(nomes[n] + ": " + partes.join(" "));
}
// argumentos que nao sao numeros
console.log(Math.floor("7.8"), Math.abs("-3"), Math.sqrt("16"), Math.ceil(null), Math.trunc(true), Math.floor(undefined));

function criar(c, n) {
  if (c === 0) return new Int8Array(n);
  if (c === 1) return new Uint8Array(n);
  if (c === 2) return new Uint8ClampedArray(n);
  if (c === 3) return new Int16Array(n);
  if (c === 4) return new Uint16Array(n);
  if (c === 5) return new Int32Array(n);
  if (c === 6) return new Uint32Array(n);
  if (c === 7) return new Float32Array(n);
  return new Float64Array(n);
}
const nomesT = ["Int8", "Uint8", "Clamped", "Int16", "Uint16", "Int32", "Uint32", "Float32", "Float64"];
for (let c = 0; c < nomesT.length; c++) {
  const arr = criar(c, vals.length + 2);
  for (let i = 0; i < vals.length; i++) arr[i] = vals[i];
  arr[vals.length] = "12.7";
  arr[vals.length + 1] = true;
  const partes = [];
  for (let i = 0; i < arr.length; i++) partes.push(Object.is(arr[i], -0) ? "-0" : String(arr[i]));
  console.log(nomesT[c] + ": " + partes.join(" "));
}
// o valor da atribuicao e o original, nao o convertido
const u8 = new Uint8Array(2);
const r = (u8[0] = 300.7);
console.log(r, u8[0]);
const f32 = new Float32Array(1);
const q = (f32[0] = 0.1);
console.log(q, f32[0], f32[0] === Math.fround(0.1));
// fora dos limites nao altera nada
u8[5] = 9;
console.log(u8.length, u8[5]);
let soma = 0;
const buf = new Float32Array(1000);
for (let i = 0; i < 1000; i++) buf[i] = i * 0.37;
for (let i = 0; i < 1000; i++) soma += buf[i];
console.log(soma);
