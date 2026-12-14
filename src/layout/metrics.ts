/**
 * Larguras de glifos da Arial/Helvetica (unidades de 1/1000 de em) para ASCII 32..126.
 * O runtime desenha com a fonte "Arial", então o layout calculado na compilação
 * bate com o que o GDI desenha.
 */
const ARIAL_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // espaço ! " # $ % & ' ( ) * + , - . /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0-9 : ; < = > ?
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ A-O
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P-Z [ \ ] ^ _
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` a-o
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // p-z { | } ~
];

const SPECIAL: Record<string, number> = {
  "•": 350, "—": 1000, "–": 556, "…": 1000, "©": 737, "®": 737, "€": 556, "×": 584, "·": 278, "«": 556,
  "»": 556, "\u00a0": 278,
};

export const LINE_HEIGHT_FACTOR = 1.15;
/** Altura da célula de texto do GDI (ascent + descent da Arial) em relação ao tamanho. */
export const CELL_HEIGHT_FACTOR = 1.117;

function glyphWidth(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return ARIAL_WIDTHS[code - 32]!;
  const special = SPECIAL[ch];
  if (special !== undefined) return special;
  // letras acentuadas: usa a largura da letra base (á -> a)
  const base = ch.normalize("NFD")[0]!;
  const bc = base.charCodeAt(0);
  if (bc >= 32 && bc <= 126) return ARIAL_WIDTHS[bc - 32]!;
  return 556;
}

/** Largura estimada em px de um texto na Arial. Negrito é ~7% mais largo. */
export function textWidth(text: string, fontSize: number, bold: boolean): number {
  let units = 0;
  for (const ch of text) units += glyphWidth(ch);
  return (units * fontSize * (bold ? 1.07 : 1)) / 1000;
}

export const spaceWidth = (fontSize: number, bold: boolean): number => textWidth(" ", fontSize, bold);
