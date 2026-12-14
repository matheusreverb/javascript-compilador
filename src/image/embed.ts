import type { Bitmap } from "./png";

/**
 * Como a imagem viaja até o .exe: os pixels viram uma string JS em que cada caractere (16 bits) guarda 2 bytes.
 * O runtime lê os bytes direto do bloco da string (r, g, b, a por pixel). Dois caracteres extras no fim
 * deixam o runtime ler 8 bytes por vez no último pixel sem sair do bloco.
 */
export function pixelLiteral(bmp: Bitmap): string {
  const bytes = bmp.rgba;
  const parts: string[] = ['"'];
  const hex = "0123456789abcdef";
  const unit = (u: number) => {
    if (u >= 0x20 && u <= 0x7e && u !== 0x22 && u !== 0x5c) parts.push(String.fromCharCode(u));
    else parts.push("\\u" + hex[(u >> 12) & 15] + hex[(u >> 8) & 15] + hex[(u >> 4) & 15] + hex[u & 15]);
  };
  for (let i = 0; i + 1 < bytes.length; i += 2) unit(bytes[i]! | (bytes[i + 1]! << 8));
  unit(0);
  unit(0);
  parts.push('"');
  return parts.join("");
}

/** `[largura, altura, "pixels"]` em JS */
export function imageLiteral(bmp: Bitmap): string {
  return `[${bmp.width},${bmp.height},${pixelLiteral(bmp)}]`;
}
