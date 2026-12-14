/**
 * Runtime da janela para paginas dinamicas (DOM de verdade), em JS de sistema (mesmas regras de rt.ts).
 * O layout e a lista de desenho vem do mini navegador em JS (prelude-dom/css/layout); aqui so ha a janela:
 * criar, pintar a lista num bitmap, redimensionar, titulo e eventos do mouse.
 *
 * Memoria de estruturas do Windows: area de pagina do bss (pgbase()), mesmos deslocamentos de page-runtime.ts:
 * WNDCLASSEXW em 0, MSG em 80, RECT em 152, PAINTSTRUCT em 168, buffer do titulo em 248.
 *
 * Lista de desenho (array de numeros e textos, 6 posicoes por item):
 *   [0, x, y, w, h, 0xRRGGBB]            retangulo
 *   [1, x, y, 0xRRGGBB, fonte, texto]    texto
 *   [2, x, y, w, h, 0]                   abre um recorte (clip): o que vem depois so aparece dentro do retangulo
 *   [3, 0, 0, 0, 0, 0]                   fecha o ultimo recorte aberto
 *   [4, x, y, w, h, fundo]               caixa com cantos arredondados (fundo -1 = sem fundo), 18 numeros ao todo:
 *   [rxTL, ryTL, rxTR, ryTR, rxBR, ryBR] e [rxBL, ryBL, borda, cor, 0, 0] vem logo depois (raios ja reduzidos para caber)
 *   [5, x, y, w, h, dcDaImagem]          imagem (ver __rt_pgimg), 12 numeros ao todo: [larguraOriginal, alturaOriginal, 0, 0, 0, 0] depois
 */
export const RT_PAGE_SOURCE = String.raw`
let __rt_pghwnd = 0;
let __rt_pgw = 480;
let __rt_pgh = 60;
let __rt_pgdl = 0xFFFA000000000000;
let __rt_pgbg = 16777215;
let __rt_pgflushfn = 0;
let __rt_pgevfn = 0;
let __rt_pgtflag = 0;
let __rt_pgdc = 0;
let __rt_pgcol = 0;

function __rt_pgcolor(c) {
  return ((c & 255) << 16) | (c & 65280) | ((c >> 16) & 255);
}

// retangulo preenchido em __rt_pgdc com a cor __rt_pgcol (COLORREF)
function __rt_pgrect(x, y, w, h) {
  if (w <= 0 || h <= 0) return 0;
  let r = pgbase() + 152;
  st32(r, x);
  st32(r + 4, y);
  st32(r + 8, x + w);
  st32(r + 12, y + h);
  let br = imp("CreateSolidBrush", __rt_pgcol);
  imp("FillRect", __rt_pgdc, r, br);
  imp("DeleteObject", br);
  return 0;
}

// cria a classe e a janela; wp = endereco do wndproc (assembly)
function __rt_pgcreate(wp) {
  let b = pgbase();
  let hi = imp("GetModuleHandleW", 0);
  st64(b, 80);
  st64(b + 8, wp);
  st64(b + 24, hi);
  st64(b + 40, imp("LoadCursorW", 0, 32512));
  st64(b + 64, ("JsNativeWnd" & 0xFFFFFFFFFFFF) + 8);
  imp("RegisterClassExW", b);
  st64(b + 152, 0);
  st32(b + 160, __rt_pgw);
  st32(b + 164, __rt_pgh);
  imp("AdjustWindowRect", b + 152, 13238272, 0);
  let l = (ld64(b + 152) << 32) >> 32;
  let t = ld64(b + 152) >> 32;
  let r = (ld64(b + 160) << 32) >> 32;
  let bo = ld64(b + 160) >> 32;
  let title = b + 248;
  if (__rt_pgtflag == 0) title = ("Aplicativo" & 0xFFFFFFFFFFFF) + 8;
  let hw = imp("CreateWindowExW", 0, ("JsNativeWnd" & 0xFFFFFFFFFFFF) + 8, title, 13238272 + 268435456, 2147483648, 2147483648, r - l, bo - t, 0, 0, hi, 0);
  __rt_pghwnd = hw;
  return 0;
}

// ---- caixas com cantos arredondados (border-radius) ----
// Sem suavizacao: cada linha da caixa vira faixas de FillRect; o recuo de cada canto sai da equacao da elipse em inteiros.
// Formato (9 numeros de 8 bytes): rxTL, ryTL, rxTR, ryTR, rxBR, ryBR, rxBL, ryBL, altura. Externo em pgbase()+1280, interno (recuado
// pela borda) 80 bytes depois.
let __rt_pgbrush = 0;
let __rt_gx = 0;
let __rt_gy = 0;
let __rt_gw = 0;
let __rt_gh = 0;
let __rt_gbw = 0;
let __rt_gbgbr = 0;
let __rt_gbcbr = 0;
let __rt_gsc = 0;

// preenche [x1, x2) x [y1, y2) com o pincel __rt_pgbrush
function __rt_pgfillbr(x1, y1, x2, y2) {
  if (x2 <= x1 || y2 <= y1) return 0;
  let r = pgbase() + 152;
  st32(r, x1);
  st32(r + 4, y1);
  st32(r + 8, x2);
  st32(r + 12, y2);
  imp("FillRect", __rt_pgdc, r, __rt_pgbrush);
  return 0;
}

// raiz quadrada inteira (piso)
function __rt_isqrt(n) {
  if (n <= 0) return 0;
  let x = n;
  let y = (x + 1) >> 1;
  while (y < x) {
    x = y;
    y = (x + n / x) >> 1;
  }
  return x;
}

// quantos pixels o contorno de um canto (elipse rx x ry) recua na linha k (0 = a linha junto a borda do canto)
function __rt_cinset(rx, ry, k) {
  if (rx <= 0 || ry <= 0 || k >= ry || k < 0) return 0;
  let d = 2 * ry - 2 * k - 1;
  let s16 = __rt_isqrt((4 * ry * ry - d * d) * 256);
  let num = 32 * ry * rx - rx * s16 - 16 * ry;
  if (num <= 0) return 0;
  let den = 32 * ry;
  return (num + den - 1) / den;
}

// recuo do formato s na linha y (0 = topo); side 0 = esquerda, 1 = direita
function __rt_rbins(s, y, side) {
  let rx1 = ld64(s);
  let ry1 = ld64(s + 8);
  let rx2 = ld64(s + 48);
  let ry2 = ld64(s + 56);
  if (side == 1) {
    rx1 = ld64(s + 16);
    ry1 = ld64(s + 24);
    rx2 = ld64(s + 32);
    ry2 = ld64(s + 40);
  }
  let h = ld64(s + 64);
  let a = 0;
  if (y < ry1) a = __rt_cinset(rx1, ry1, y);
  if (y >= h - ry2) {
    let b = __rt_cinset(rx2, ry2, h - 1 - y);
    if (b > a) a = b;
  }
  return a;
}

// pinta a linha y (0 = topo da caixa) da caixa atual: borda nas pontas, fundo no meio
function __rt_rbrow(y) {
  let sc = __rt_gsc;
  let bw = __rt_gbw;
  let w = __rt_gw;
  let ay = __rt_gy + y;
  let lo = __rt_rbins(sc, y, 0);
  let ro = w - __rt_rbins(sc, y, 1);
  if (bw > 0 && (y < bw || y >= __rt_gh - bw)) {
    __rt_pgbrush = __rt_gbcbr;
    __rt_pgfillbr(__rt_gx + lo, ay, __rt_gx + ro, ay + 1);
    return 0;
  }
  let li = lo;
  let ri = ro;
  if (bw > 0) {
    li = bw + __rt_rbins(sc + 80, y - bw, 0);
    ri = w - bw - __rt_rbins(sc + 80, y - bw, 1);
    if (li < lo) li = lo;
    if (ri > ro) ri = ro;
    if (li > ri) li = ri;
    __rt_pgbrush = __rt_gbcbr;
    __rt_pgfillbr(__rt_gx + lo, ay, __rt_gx + li, ay + 1);
    __rt_pgfillbr(__rt_gx + ri, ay, __rt_gx + ro, ay + 1);
  }
  if (__rt_gbgbr != 0) {
    __rt_pgbrush = __rt_gbgbr;
    __rt_pgfillbr(__rt_gx + li, ay, __rt_gx + ri, ay + 1);
  }
  return 0;
}

// item 4 da lista (18 numeros): ver o formato no inicio do arquivo
function __rt_pgrbox(p) {
  let sc = pgbase() + 1280;
  let x = f2i(ld64(p + 8));
  let y = f2i(ld64(p + 16));
  let w = f2i(ld64(p + 24));
  let h = f2i(ld64(p + 32));
  let bg = f2i(ld64(p + 40));
  let bw = f2i(ld64(p + 112));
  let bc = f2i(ld64(p + 120));
  if (w <= 0 || h <= 0) return 0;
  let k = 0;
  while (k < 6) {
    st64(sc + k * 8, f2i(ld64(p + 48 + k * 8)));
    k = k + 1;
  }
  st64(sc + 48, f2i(ld64(p + 96)));
  st64(sc + 56, f2i(ld64(p + 104)));
  st64(sc + 64, h);
  // formato interno: cada raio diminui pela espessura da borda
  k = 0;
  while (k < 8) {
    let v = ld64(sc + k * 8) - bw;
    if (v < 0) v = 0;
    st64(sc + 80 + k * 8, v);
    k = k + 1;
  }
  st64(sc + 144, h - 2 * bw);
  __rt_gx = x;
  __rt_gy = y;
  __rt_gw = w;
  __rt_gh = h;
  __rt_gbw = bw;
  __rt_gsc = sc;
  __rt_gbgbr = 0;
  __rt_gbcbr = 0;
  if (bg >= 0) __rt_gbgbr = imp("CreateSolidBrush", __rt_pgcolor(bg));
  if (bw > 0) __rt_gbcbr = imp("CreateSolidBrush", __rt_pgcolor(bc));
  // zonas dos cantos (linha a linha) em cima e embaixo; o meio e igual em todas as linhas e sai em faixas
  let zt = ld64(sc + 8);
  if (ld64(sc + 24) > zt) zt = ld64(sc + 24);
  if (bw > zt) zt = bw;
  let zb = ld64(sc + 40);
  if (ld64(sc + 56) > zb) zb = ld64(sc + 56);
  if (bw > zb) zb = bw;
  if (zt > h) zt = h;
  if (zb > h - zt) zb = h - zt;
  k = 0;
  while (k < zt) {
    __rt_rbrow(k);
    k = k + 1;
  }
  k = h - zb;
  while (k < h) {
    __rt_rbrow(k);
    k = k + 1;
  }
  if (h - zb > zt) {
    let y1 = y + zt;
    let y2 = y + h - zb;
    if (bw > 0) {
      __rt_pgbrush = __rt_gbcbr;
      __rt_pgfillbr(x, y1, x + bw, y2);
      __rt_pgfillbr(x + w - bw, y1, x + w, y2);
    }
    if (__rt_gbgbr != 0) {
      __rt_pgbrush = __rt_gbgbr;
      __rt_pgfillbr(x + bw, y1, x + w - bw, y2);
    }
  }
  if (__rt_gbgbr != 0) imp("DeleteObject", __rt_gbgbr);
  if (__rt_gbcbr != 0) imp("DeleteObject", __rt_gbcbr);
  return 0;
}

// ---- imagens ----
// Cada imagem vira um bitmap de 32 bits (DIB) num DC proprio, com os canais ja multiplicados pelo alfa (o que o AlphaBlend pede).
// data = string cujos bytes sao r, g, b, a de cada pixel (ver src/image/embed.ts); devolve o DC (o bitmap vive ate o programa acabar).
// Estruturas em pgbase()+1536: BITMAPINFOHEADER (40 bytes) e, em +48, o ponteiro dos pixels que o Windows devolve.
function __rt_pgimg(data, w, h) {
  let src = __rt_textptr(data);
  let iw = f2i(w);
  let ih = f2i(h);
  let b = pgbase() + 1536;
  st64(b, 0);
  st64(b + 8, 0);
  st64(b + 16, 0);
  st64(b + 24, 0);
  st64(b + 32, 0);
  st32(b, 40);
  st32(b + 4, iw);
  st32(b + 8, 0 - ih);
  st32(b + 12, 1 | (32 << 16));
  st64(b + 48, 0);
  let dc = imp("CreateCompatibleDC", 0);
  let bmp = imp("CreateDIBSection", dc, b, 0, b + 48, 0, 0);
  imp("SelectObject", dc, bmp);
  let bits = ld64(b + 48);
  let n = iw * ih;
  let i = 0;
  while (i < n) {
    let px = ld64(src + i * 4) & 4294967295;
    let a = (px >> 24) & 255;
    let r = ((px & 255) * a + 127) / 255;
    let g = (((px >> 8) & 255) * a + 127) / 255;
    let bl = (((px >> 16) & 255) * a + 127) / 255;
    st32(bits + i * 4, bl | (g << 8) | (r << 16) | (a << 24));
    i = i + 1;
  }
  return i2f(dc);
}

function __rt_pgpaint(hw) {
  let b = pgbase();
  let ps = b + 168;
  let hdc = imp("BeginPaint", hw, ps);
  if (__rt_glcc > 0) __rt_glpresent();
  let mdc = imp("CreateCompatibleDC", hdc);
  let bmp = imp("CreateCompatibleBitmap", hdc, __rt_pgw, __rt_pgh);
  let old = imp("SelectObject", mdc, bmp);
  imp("SetBkMode", mdc, 1);
  __rt_pgdc = mdc;
  __rt_pgcol = __rt_pgcolor(__rt_pgbg);
  __rt_pgrect(0, 0, __rt_pgw, __rt_pgh);
  let dl = __rt_pgdl;
  if ((dl >>> 48) == 0xFFFD) {
    let arr = dl & 0xFFFFFFFFFFFF;
    let n = ld64(arr + 8);
    let d = ld64(arr + 24);
    let i = 0;
    while (i + 6 <= n) {
      let p = d + i * 8;
      let kind = f2i(ld64(p));
      let step = 6;
      if (kind == 0) {
        __rt_pgcol = __rt_pgcolor(f2i(ld64(p + 40)));
        __rt_pgrect(f2i(ld64(p + 8)), f2i(ld64(p + 16)), f2i(ld64(p + 24)), f2i(ld64(p + 32)));
      } else if (kind == 2) {
        // abre um recorte: so aparece o que cair dentro (interseccao com os recortes ja abertos)
        imp("SaveDC", mdc);
        let cx = f2i(ld64(p + 8));
        let cy = f2i(ld64(p + 16));
        imp("IntersectClipRect", mdc, cx, cy, cx + f2i(ld64(p + 24)), cy + f2i(ld64(p + 32)));
      } else if (kind == 3) {
        imp("RestoreDC", mdc, 0 - 1);
      } else if (kind == 4) {
        __rt_pgrbox(p);
        step = 18;
      } else if (kind == 5) {
        // imagem: AlphaBlend do DC da imagem para a area (escala e transparencia ficam com o Windows; o recorte vale)
        let idc = f2i(ld64(p + 40));
        let dw = f2i(ld64(p + 24));
        let dh = f2i(ld64(p + 32));
        if (idc != 0 && dw > 0 && dh > 0) {
          imp("AlphaBlend", mdc, f2i(ld64(p + 8)), f2i(ld64(p + 16)), dw, dh, idc, 0, 0, f2i(ld64(p + 48)), f2i(ld64(p + 56)), 33488896);
        }
        step = 12;
      } else {
        let s = __rt_tostr(ld64(p + 40)) & 0xFFFFFFFFFFFF;
        imp("SelectObject", mdc, f2i(ld64(p + 32)));
        imp("SetTextColor", mdc, __rt_pgcolor(f2i(ld64(p + 24))));
        imp("TextOutW", mdc, f2i(ld64(p + 8)), f2i(ld64(p + 16)), s + 8, ld64(s));
      }
      i = i + step;
    }
  }
  imp("BitBlt", hdc, 0, 0, __rt_pgw, __rt_pgh, mdc, 0, 0, 13369376);
  imp("SelectObject", mdc, old);
  imp("DeleteObject", bmp);
  imp("DeleteDC", mdc);
  imp("EndPaint", hw, ps);
  return 0;
}

// wndproc: chamado pelo assembly com rcx = hwnd, rdx = mensagem (32 bits), r8 = wparam, r9 = lparam
function __rt_pgproc(hw, msg, wp, lp) {
  if (msg == 15) {
    __rt_pgpaint(hw);
    return 0;
  }
  if (msg == 20) return 1;
  if (msg >= 512 && msg <= 522) {
    // mouse: 512 move, 513/514 esquerdo, 516/517 direito, 519/520 meio, 522 roda
    if (msg == 513 || msg == 516 || msg == 519) imp("SetCapture", hw);
    if (msg == 514 || msg == 517 || msg == 520) imp("ReleaseCapture");
    if (__rt_pgevfn != 0) callt(__rt_fnptr(__rt_pgevfn), 0xFFFA000000000000, i2f(msg), i2f(wp), i2f(lp));
    return 0;
  }
  if (msg == 256 || msg == 257 || msg == 258 || msg == 7 || msg == 8) {
    // 258 = WM_CHAR: o caractere digitado (TranslateMessage ja resolveu teclas mortas e acentos)
    if (__rt_pgevfn != 0) callt(__rt_fnptr(__rt_pgevfn), 0xFFFA000000000000, i2f(msg), i2f(wp), i2f(lp));
    return 0;
  }
  if (msg == 260 || msg == 261) {
    // Alt+tecla: entrega ao JS e deixa o Windows tratar (Alt+F4, menu do sistema)
    if (__rt_pgevfn != 0) callt(__rt_fnptr(__rt_pgevfn), 0xFFFA000000000000, i2f(msg), i2f(wp), i2f(lp));
    return imp("DefWindowProcW", hw, msg, wp, lp);
  }
  if (msg == 2) {
    imp("PostQuitMessage", 0);
    return 0;
  }
  return imp("DefWindowProcW", hw, msg, wp, lp);
}

// chamado pelo pump: refaz o layout se o DOM mudou
function __rt_pgflushnow() {
  if (__rt_pgflushfn != 0) callt(__rt_fnptr(__rt_pgflushfn), 0xFFFA000000000000);
  return 0;
}

// ---- funcoes visiveis ao JS do mini navegador ----
function __rt_pgset(dl, bg) {
  __rt_pgdl = dl;
  __rt_pgbg = f2i(bg);
  return 0xFFFA000000000000;
}

function __rt_pginval() {
  if (__rt_pghwnd != 0) imp("InvalidateRect", __rt_pghwnd, 0, 0);
  return 0xFFFA000000000000;
}

function __rt_pgsize(w, h) {
  __rt_pgw = f2i(w);
  __rt_pgh = f2i(h);
  if (__rt_pghwnd != 0) {
    let r = pgbase() + 152;
    st64(r, 0);
    st32(r + 8, __rt_pgw);
    st32(r + 12, __rt_pgh);
    imp("AdjustWindowRect", r, 13238272, 0);
    let l = (ld64(r) << 32) >> 32;
    let t = ld64(r) >> 32;
    let rr = (ld64(r + 8) << 32) >> 32;
    let bo = ld64(r + 8) >> 32;
    imp("SetWindowPos", __rt_pghwnd, 0, 0, 0, rr - l, bo - t, 22);
  }
  return 0xFFFA000000000000;
}

function __rt_pgtitle(s) {
  let b = pgbase();
  imp("lstrcpynW", b + 248, __rt_textptr(s), 255);
  __rt_pgtflag = 1;
  if (__rt_pghwnd != 0) imp("SetWindowTextW", __rt_pghwnd, b + 248);
  return 0xFFFA000000000000;
}

// tecla: devolve o caractere que ela produz (layout do teclado, shift, caps) e os modificadores
// (1 shift, 2 ctrl, 4 alt, 8 caps lock) empacotados: caractere | (modificadores << 16)
function __rt_pgkey(vk, lp) {
  let b = pgbase();
  let v = f2i(vk);
  let l = f2i(lp);
  imp("GetKeyboardState", b + 768);
  let n = imp("ToUnicode", v, (l >> 16) & 255, b + 768, b + 1024, 4, 4) & 4294967295;
  let ch = 0;
  if (n == 1) ch = ld16(b + 1024);
  let mods = 0;
  if ((imp("GetKeyState", 16) & 65535) >= 32768) mods = mods | 1;
  if ((imp("GetKeyState", 17) & 65535) >= 32768) mods = mods | 2;
  if ((imp("GetKeyState", 18) & 65535) >= 32768) mods = mods | 4;
  if ((imp("GetKeyState", 20) & 1) != 0) mods = mods | 8;
  return i2f(ch | (mods << 16));
}

// largura em pixels que o GDI da ao texto na fonte dada (a mesma que o desenho usa): posiciona cursor e selecao dos campos
// DC de medida proprio; SIZE (8 bytes) em pgbase()+1600
let __rt_pgmdc = 0;
function __rt_pgmeasure(font, text) {
  if (__rt_pgmdc == 0) __rt_pgmdc = imp("CreateCompatibleDC", 0);
  imp("SelectObject", __rt_pgmdc, f2i(font));
  let s = __rt_tostr(text) & 0xFFFFFFFFFFFF;
  let n = ld64(s);
  if (n == 0) return i2f(0);
  let sz = pgbase() + 1600;
  st64(sz, 0);
  imp("GetTextExtentPoint32W", __rt_pgmdc, s + 8, n, sz);
  return i2f(ld32(sz));
}

function __rt_pgfont(size, bold) {
  let w = 400;
  if (f2i(bold) != 0) w = 700;
  let h = imp("CreateFontW", 0 - f2i(size), 0, 0, 0, w, 0, 0, 0, 1, 0, 0, 4, 0, ("Arial" & 0xFFFFFFFFFFFF) + 8);
  return i2f(h);
}

function __rt_regpg(flush, ev) {
  __rt_pgflushfn = flush;
  __rt_pgevfn = ev;
  return 0xFFFA000000000000;
}
`;
