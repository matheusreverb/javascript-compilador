import { deflateSync, inflateSync } from "node:zlib";

/**
 * PNG na compilação: lê o arquivo e entrega pixels RGBA (8 bits por canal, sem pré-multiplicar).
 * Aceita todos os tipos de cor (cinza, RGB, paleta, cinza+alfa, RGBA), profundidades 1/2/4/8/16, `tRNS` e
 * os cinco filtros. Não aceita PNG entrelaçado (Adam7) nem outros formatos de imagem.
 */

export interface Bitmap {
  width: number;
  height: number;
  /** r, g, b, a por pixel, linha a linha de cima para baixo */
  rgba: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isPng(data: Uint8Array): boolean {
  return data.length >= 8 && SIGNATURE.every((b, i) => data[i] === b);
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function decodePng(data: Uint8Array): Bitmap {
  if (!isPng(data)) throw new Error("não é um arquivo PNG");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let pos = 8;
  while (pos + 8 <= data.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(data[pos + 4]!, data[pos + 5]!, data[pos + 6]!, data[pos + 7]!);
    const body = data.subarray(pos + 8, pos + 8 + len);
    if (body.length < len) throw new Error("PNG truncado");
    pos += 12 + len;
    if (type === "IHDR") {
      const hd = new DataView(body.buffer, body.byteOffset, body.byteLength);
      width = hd.getUint32(0);
      height = hd.getUint32(4);
      depth = body[8]!;
      colorType = body[9]!;
      if (body[12] !== 0) throw new Error("PNG entrelaçado (Adam7) não é suportado");
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
  }
  const channels = CHANNELS[colorType];
  if (width <= 0 || height <= 0 || channels === undefined) throw new Error("PNG inválido (cabeçalho)");
  if (![1, 2, 4, 8, 16].includes(depth)) throw new Error(`PNG com profundidade ${depth} não suportada`);
  if (colorType === 3 && palette === null) throw new Error("PNG com paleta sem PLTE");

  const raw = inflateSync(Buffer.concat(idat));
  const bpp = Math.max(1, (channels * depth) >> 3); // bytes por pixel para os filtros
  const stride = (width * channels * depth + 7) >> 3;
  if (raw.length < (stride + 1) * height) throw new Error("PNG truncado (dados)");

  // desfaz os filtros linha a linha
  const lines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i]!;
      const a = i >= bpp ? lines[dst + i - bpp]! : 0;
      const b = y > 0 ? lines[dst - stride + i]! : 0;
      const c = i >= bpp && y > 0 ? lines[dst - stride + i - bpp]! : 0;
      let v: number;
      switch (ft) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`PNG com filtro ${ft} inválido`);
      }
      lines[dst + i] = v & 255;
    }
  }

  // amostra `n` (0 a channels*width-1) da linha y, como valor bruto da profundidade
  const sample = (y: number, n: number): number => {
    const row = y * stride;
    if (depth === 8) return lines[row + n]!;
    if (depth === 16) return (lines[row + 2 * n]! << 8) | lines[row + 2 * n + 1]!;
    const bit = n * depth;
    const byte = lines[row + (bit >> 3)]!;
    return (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  const max = (1 << depth) - 1; // 255 para 8 e 16 bits tratados abaixo
  const to8 = (v: number): number => (depth === 8 ? v : depth === 16 ? v >> 8 : Math.round((v * 255) / max));
  const trnsGray = trns !== null && colorType === 0 && trns.length >= 2 ? (trns[0]! << 8) | trns[1]! : -1;
  const trnsRgb =
    trns !== null && colorType === 2 && trns.length >= 6
      ? [(trns[0]! << 8) | trns[1]!, (trns[2]! << 8) | trns[3]!, (trns[4]! << 8) | trns[5]!]
      : null;

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let r: number, g: number, b: number, a = 255;
      if (colorType === 0) {
        const v = sample(y, x);
        r = g = b = to8(v);
        if (v === trnsGray) a = 0;
      } else if (colorType === 2) {
        const sr = sample(y, x * 3);
        const sg = sample(y, x * 3 + 1);
        const sb = sample(y, x * 3 + 2);
        r = to8(sr);
        g = to8(sg);
        b = to8(sb);
        if (trnsRgb !== null && sr === trnsRgb[0] && sg === trnsRgb[1] && sb === trnsRgb[2]) a = 0;
      } else if (colorType === 3) {
        const idx = sample(y, x);
        r = palette![idx * 3] ?? 0;
        g = palette![idx * 3 + 1] ?? 0;
        b = palette![idx * 3 + 2] ?? 0;
        if (trns !== null && idx < trns.length) a = trns[idx]!;
      } else if (colorType === 4) {
        r = g = b = to8(sample(y, x * 2));
        a = to8(sample(y, x * 2 + 1));
      } else {
        r = to8(sample(y, x * 4));
        g = to8(sample(y, x * 4 + 1));
        b = to8(sample(y, x * 4 + 2));
        a = to8(sample(y, x * 4 + 3));
      }
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = a;
    }
  }
  return { width, height, rgba };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Gera um PNG RGBA de 8 bits. `varyFilters` alterna os cinco filtros por linha (útil para testar o decodificador). */
export function encodePng(bmp: Bitmap, varyFilters = false): Uint8Array {
  const { width, height, rgba } = bmp;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const ft = varyFilters ? y % 5 : 0;
    raw[y * (stride + 1)] = ft;
    for (let i = 0; i < stride; i++) {
      const x = rgba[y * stride + i]!;
      const a = i >= 4 ? rgba[y * stride + i - 4]! : 0;
      const b = y > 0 ? rgba[(y - 1) * stride + i]! : 0;
      const c = i >= 4 && y > 0 ? rgba[(y - 1) * stride + i - 4]! : 0;
      let pred = 0;
      if (ft === 1) pred = a;
      else if (ft === 2) pred = b;
      else if (ft === 3) pred = (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      raw[y * (stride + 1) + 1 + i] = (x - pred) & 255;
    }
  }
  return buildPng(width, height, 8, 6, raw);
}

/**
 * Monta um PNG a partir das linhas já filtradas (`raw`: um byte de filtro seguido dos bytes da linha, para cada linha).
 * `extra` traz chunks como PLTE e tRNS (antes dos dados).
 */
export function buildPng(width: number, height: number, depth: number, colorType: number, raw: Uint8Array, extra: [string, Uint8Array][] = []): Uint8Array {
  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = colorType;
  const parts = [
    Uint8Array.from(SIGNATURE),
    chunk("IHDR", ihdr),
    ...extra.map(([t, b]) => chunk(t, b)),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  return Buffer.concat(parts);
}
