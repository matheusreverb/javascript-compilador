// arrays tipados: conversao na escrita, tamanhos, metodos e console.log
const f = new Float32Array(4);
f[0] = 1.5;
f[1] = 0.1;
f[2] = 16777217;
f[3] = 1e40;
console.log(f);
console.log(f[1], f[1] === 0.1, f.length, f.byteLength, Float32Array.BYTES_PER_ELEMENT);
f[10] = 5;
console.log(f.length, f[10]);

const u8 = new Uint8Array([1, 255, 256, 257, -1, 3.9, NaN, "7"]);
console.log(u8);
u8[0] += 255;
u8[1]++;
console.log(u8[0], u8[1]);

const c = new Uint8ClampedArray([300, -5, 1.5, 2.5, 0.5, 254.6]);
console.log(c);

const i8 = Int8Array.of(127, 128, -129, 200);
console.log(i8);
const i16 = new Int16Array([32767, 32768, -32769, 70000]);
console.log(i16);
const u16 = new Uint16Array([65535, 65536, -1]);
console.log(u16);
const i32 = new Int32Array([2147483647, 2147483648, -2147483649, 4294967297, 1.9, -1.9]);
console.log(i32);
const u32 = new Uint32Array([4294967295, 4294967296, -1]);
console.log(u32);
const f64 = new Float64Array([0.1, 1 / 3, -0]);
console.log(f64, f64.byteLength, f64.BYTES_PER_ELEMENT);

console.log(Array.isArray(f), Array.isArray([]), Array.isArray(i32));

const a = Float32Array.from([3, 1, 2], (x) => x * 2);
console.log(a, a.sort(), a.reverse());
const n = new Int32Array([10, 9, 100, 1]);
console.log(n.sort());
console.log(n.map((x) => x * 1.5));
console.log(n.filter((x) => x > 5));
console.log(n.slice(1, 3));
console.log(n.subarray(1, 3));
console.log(n.indexOf(100), n.includes(9), n.join("-"));

const z = new Uint8Array(5).fill(7);
z.set([1, 2], 1);
console.log(z, z.reduce((s, x) => s + x, 0));
let soma = 0;
for (const x of z) soma += x;
for (let i = 0; i < z.length; i++) soma += z[i];
z.forEach((x) => { soma += x; });
console.log(soma);

const grande = new Float32Array(1000);
for (let i = 0; i < grande.length; i++) grande[i] = Math.sin(i) * 100;
let t = 0;
for (let i = 0; i < grande.length; i++) t += grande[i];
console.log(t);
console.log(new Float32Array(0), new Uint8Array(30).length);
console.log(new Float32Array([1.1, 2.2, 3.3]).map((x) => x * 3));
console.log(String(new Uint8Array([1, 2, 3])), new Int8Array(3) + "");
console.log(Object.keys(new Uint8Array(3)), JSON.stringify(new Uint8Array([1, 2])));
