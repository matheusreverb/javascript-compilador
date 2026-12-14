import type { Sound } from "./wav";

/**
 * Como o som viaja até o .exe: `[canais, quadros, "amostras"]`, em que cada caractere (16 bits) é uma amostra
 * (L, R, L, R... no estéreo), na mesma ideia dos pixels das imagens (ver image/embed.ts).
 */
export function soundLiteral(s: Sound): string {
  const parts: string[] = ['"'];
  const hex = "0123456789abcdef";
  for (let i = 0; i < s.samples.length; i++) {
    const u = s.samples[i]! & 0xffff;
    if (u >= 0x20 && u <= 0x7e && u !== 0x22 && u !== 0x5c) parts.push(String.fromCharCode(u));
    else parts.push("\\u" + hex[(u >> 12) & 15] + hex[(u >> 8) & 15] + hex[(u >> 4) & 15] + hex[u & 15]);
  }
  parts.push('"');
  return `[${s.channels},${s.frames},${parts.join("")}]`;
}
