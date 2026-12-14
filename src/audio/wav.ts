/**
 * WAV -> som pronto para o mixer do .exe: PCM de 16 bits a 44100 Hz, mono ou estéreo.
 *
 * Aceita PCM de 8, 16, 24 e 32 bits, float de 32 e 64 bits e WAVE_FORMAT_EXTENSIBLE. Com mais de 2 canais,
 * só os dois primeiros entram. Taxas diferentes de 44100 Hz são reamostradas (interpolação linear) já na compilação,
 * então o mixer em tempo de execução só soma amostras.
 */

export const MIX_RATE = 44100;

export interface Sound {
  channels: 1 | 2;
  frames: number;
  /** amostras intercaladas (L, R, L, R...), 16 bits com sinal */
  samples: Int16Array;
}

export function isWav(data: Uint8Array): boolean {
  return data.length >= 12 && ascii(data, 0, 4) === "RIFF" && ascii(data, 8, 4) === "WAVE";
}

const ascii = (d: Uint8Array, at: number, n: number): string => String.fromCharCode(...d.subarray(at, at + n));

export function decodeWav(data: Uint8Array): Sound {
  if (!isWav(data)) throw new Error("não é um arquivo WAV (RIFF/WAVE)");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  let fmt: { tag: number; channels: number; rate: number; bits: number } | null = null;
  let pcm: Uint8Array | null = null;
  let at = 12;
  while (at + 8 <= data.length) {
    const id = ascii(data, at, 4);
    let size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (body + size > data.length) size = data.length - body; // data com tamanho 0 ou maior que o arquivo (gravação em fluxo)
    if (id === "fmt ") {
      if (size < 16) throw new Error("trecho 'fmt ' curto demais");
      let tag = view.getUint16(body, true);
      if (tag === 0xfffe && size >= 26) tag = view.getUint16(body + 24, true); // o subformato diz o formato de verdade
      fmt = { tag, channels: view.getUint16(body + 2, true), rate: view.getUint32(body + 4, true), bits: view.getUint16(body + 14, true) };
    } else if (id === "data") {
      pcm = data.subarray(body, body + size);
    }
    at = body + size + (size & 1);
  }
  if (!fmt) throw new Error("WAV sem trecho 'fmt '");
  if (!pcm) throw new Error("WAV sem trecho 'data'");
  if (fmt.channels < 1) throw new Error("WAV sem canais");
  if (fmt.rate < 1) throw new Error("WAV com taxa de amostragem inválida");

  const { tag, bits } = fmt;
  const isInt = tag === 1 && (bits === 8 || bits === 16 || bits === 24 || bits === 32);
  const isFloat = tag === 3 && (bits === 32 || bits === 64);
  if (!isInt && !isFloat) {
    throw new Error(tag === 1 || tag === 3 ? `WAV de ${bits} bits não suportado` : `WAV compactado (formato ${tag}) não suportado; use PCM`);
  }

  const bytes = bits / 8;
  const stride = bytes * fmt.channels;
  const frames = Math.floor(pcm.length / stride);
  const outCh: 1 | 2 = fmt.channels === 1 ? 1 : 2;
  const pv = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const read = (frame: number, ch: number): number => {
    const o = frame * stride + ch * bytes;
    if (tag === 3) return bits === 32 ? pv.getFloat32(o, true) : pv.getFloat64(o, true);
    if (bits === 8) return (pv.getUint8(o) - 128) / 128;
    if (bits === 16) return pv.getInt16(o, true) / 32768;
    if (bits === 24) return (((pv.getUint8(o) | (pv.getUint8(o + 1) << 8) | (pv.getUint8(o + 2) << 16)) << 8) >> 8) / 8388608;
    return pv.getInt32(o, true) / 2147483648;
  };

  const outFrames = fmt.rate === MIX_RATE ? frames : Math.round((frames * MIX_RATE) / fmt.rate);
  const samples = new Int16Array(outFrames * outCh);
  const last = frames - 1;
  for (let j = 0; j < outFrames; j++) {
    const t = fmt.rate === MIX_RATE ? j : (j * fmt.rate) / MIX_RATE;
    const i0 = Math.min(Math.floor(t), last);
    const i1 = Math.min(i0 + 1, last);
    const f = t - i0;
    for (let c = 0; c < outCh; c++) {
      const a = read(i0, c);
      const v = f === 0 || i0 === i1 ? a : a + (read(i1, c) - a) * f;
      samples[j * outCh + c] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    }
  }
  return { channels: outCh, frames: outFrames, samples };
}

/** Monta um WAV PCM de 16 bits (testes e geradores de exemplo). */
export function encodeWav(samples: Int16Array, channels: number, rate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataBytes, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  return out;
}
