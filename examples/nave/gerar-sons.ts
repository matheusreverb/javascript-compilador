// Gera os WAVs do jogo por síntese (PCM 16 bits, mono, 22050 Hz): tiro, explosão, dano e uma música de 4 s em loop.
//   npx tsx examples/nave/gerar-sons.ts
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeWav } from "../../src/audio/wav";

const RATE = 22050;
const dir = dirname(fileURLToPath(import.meta.url));

let seed = 12345;
const noise = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed / 0x80000000) - 1;
};

function make(seconds: number, f: (t: number, i: number) => number): Int16Array {
  const n = Math.round(seconds * RATE);
  return Int16Array.from({ length: n }, (_, i) => Math.round(Math.max(-1, Math.min(1, f(i / RATE, i))) * 32000));
}

const save = (name: string, s: Int16Array) => {
  writeFileSync(join(dir, name), encodeWav(s, 1, RATE));
  console.log(`${name}: ${(s.length / RATE).toFixed(2)} s, ${s.length * 2 + 44} bytes`);
};

// tiro: onda quadrada que cai de 1100 Hz para 300 Hz
{
  let ph = 0;
  save("tiro.wav", make(0.14, (t) => {
    ph += (1100 - 800 * (t / 0.14)) / RATE;
    return (ph % 1 < 0.5 ? 1 : -1) * 0.35 * Math.exp(-t * 18);
  }));
}

// explosão: ruído com passa-baixa que vai se fechando, mais um baque grave
{
  let lp = 0;
  save("explosao.wav", make(0.55, (t) => {
    const k = 0.55 - 0.45 * Math.min(1, t / 0.5);
    lp += (noise() - lp) * k;
    return (lp * 1.4 + Math.sin(2 * Math.PI * (70 - 40 * t) * t) * 0.7) * Math.exp(-t * 6);
  }));
}

// dano: dente de serra grave descendo, com um pouco de ruído
{
  let ph = 0;
  save("dano.wav", make(0.4, (t) => {
    ph += (230 - 150 * (t / 0.4)) / RATE;
    return (((ph % 1) * 2 - 1) * 0.6 + noise() * 0.25) * Math.exp(-t * 5);
  }));
}

// música: arpejo de Lá menor, 16 notas de 0,25 s (4 s); cada nota morre antes da próxima, então o loop emenda sem estalo
{
  const NOTES = [57, 60, 64, 60, 57, 60, 64, 67, 55, 59, 62, 59, 53, 57, 60, 57]; // números MIDI
  const STEP = 0.25;
  save("musica.wav", make(STEP * NOTES.length, (t) => {
    const k = Math.min(NOTES.length - 1, Math.floor(t / STEP));
    const local = t - k * STEP;
    const hz = 440 * Math.pow(2, (NOTES[k]! - 69) / 12);
    const ph = (hz * local) % 1;
    const tri = Math.abs(ph * 4 - 2) - 1; // triangular
    const env = Math.min(1, local / 0.005) * Math.exp(-local * 9);
    const bass = Math.sin(2 * Math.PI * (hz / 2) * local) * 0.5;
    return (tri * 0.6 + bass) * env * 0.8;
  }));
}
