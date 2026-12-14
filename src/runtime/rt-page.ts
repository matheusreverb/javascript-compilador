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

function __rt_pgpaint(hw) {
  let b = pgbase();
  let ps = b + 168;
  let hdc = imp("BeginPaint", hw, ps);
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
      if (f2i(ld64(p)) == 0) {
        __rt_pgcol = __rt_pgcolor(f2i(ld64(p + 40)));
        __rt_pgrect(f2i(ld64(p + 8)), f2i(ld64(p + 16)), f2i(ld64(p + 24)), f2i(ld64(p + 32)));
      } else {
        let s = __rt_tostr(ld64(p + 40)) & 0xFFFFFFFFFFFF;
        imp("SelectObject", mdc, f2i(ld64(p + 32)));
        imp("SetTextColor", mdc, __rt_pgcolor(f2i(ld64(p + 24))));
        imp("TextOutW", mdc, f2i(ld64(p + 8)), f2i(ld64(p + 16)), s + 8, ld64(s));
      }
      i = i + 6;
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
  if (msg == 256 || msg == 257 || msg == 7 || msg == 8) {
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
