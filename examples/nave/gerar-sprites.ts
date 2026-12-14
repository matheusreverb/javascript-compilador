// Gera sprites.png (atlas de 4 sprites de 32x32 lado a lado): nave, meteoro, tiro, estrela.
//   npx tsx examples/nave/gerar-sprites.ts
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodePng } from "../../src/image/png";

const CELL = 32;
const CELLS = 4;
const W = CELL * CELLS;
const rgba = new Uint8Array(W * CELL * 4);

type Px = [number, number, number, number]; // r, g, b, cobertura (0..1)

// cobertura suave a partir da distancia com sinal (negativa = dentro)
const cover = (d: number): number => Math.max(0, Math.min(1, 0.5 - d));
const hash = (x: number, y: number): number => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

function put(cell: number, x: number, y: number, c: Px): void {
  if (c[3] <= 0) return;
  const o = (y * W + cell * CELL + x) * 4;
  rgba[o] = c[0];
  rgba[o + 1] = c[1];
  rgba[o + 2] = c[2];
  rgba[o + 3] = Math.round(c[3] * 255);
}

for (let y = 0; y < CELL; y++) {
  for (let x = 0; x < CELL; x++) {
    const px = x + 0.5;
    const py = y + 0.5;

    // 0: nave (corpo em losango alongado, asas, cabine e chama do motor)
    {
      const dx = Math.abs(px - 16);
      const body = Math.max(dx - (0.8 + (py - 3) * 0.3), 3 - py, py - 26); // bico fino em cima, mais largo embaixo
      const wings = Math.max(dx - 14 + (py - 18) * 0.5, Math.abs(py - 21) - 6);
      const d = Math.min(body, wings);
      let c: Px = [70 + dx * 3, 130 + dx * 4, 230, cover(d)];
      if (Math.hypot(px - 16, py - 12) < 3.2) c = [180, 240, 255, 1]; // cabine
      if (c[3] > 0 && py > 24 && dx < 2.5) c = [255, 255, 255, 0.0];
      put(0, x, y, c);
      // chama
      const fl = Math.max(Math.abs(px - 16) * 1.6 + (py - 26) * 0.9 - 2, 26 - py, py - 31);
      if (c[3] === 0 || py > 24) put(0, x, y, [255, 160 + (py - 26) * 12, 40, cover(fl)]);
    }

    // 1: meteoro (disco marrom com crateras)
    {
      const r = Math.hypot(px - 16, py - 16);
      const rough = 13.5 + (hash(x >> 1, y >> 1) - 0.5) * 1.6;
      let shade = 0.75 + (hash(x, y) - 0.5) * 0.25 - (px - 16) * 0.012 - (py - 16) * 0.012;
      for (const [cx, cy, cr] of [[11, 12, 3.6], [20, 19, 4.4], [13, 22, 2.6]] as const) {
        if (Math.hypot(px - cx, py - cy) < cr) shade -= 0.28;
      }
      put(1, x, y, [Math.round(150 * shade), Math.round(115 * shade), Math.round(85 * shade), cover(r - rough)]);
    }

    // 2: tiro (capsula amarela vertical)
    {
      const dx = Math.abs(px - 16);
      const d = Math.max(dx - 3, Math.abs(py - 16) - 9) + (dx > 1.5 ? 0.3 : 0);
      put(2, x, y, [255, 240 - Math.abs(py - 16) * 8, 110, cover(d)]);
    }

    // 3: estrela (ponto macio)
    {
      const r = Math.hypot(px - 16, py - 16);
      put(3, x, y, [255, 255, 255, Math.max(0, 1 - r / 6) ** 1.5]);
    }
  }
}

const out = join(dirname(fileURLToPath(import.meta.url)), "sprites.png");
writeFileSync(out, encodePng({ width: W, height: CELL, rgba }));
console.log(`gerado ${out} (${W}x${CELL})`);
