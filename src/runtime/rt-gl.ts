/**
 * Ponte para o OpenGL do Windows (WebGL no mini navegador), em JS de sistema (mesmas regras de rt.ts).
 *
 * Como funciona:
 *  - __rt_glopen cria uma janela escondida so para ter um HDC com formato de pixel OpenGL, cria o contexto e liga.
 *  - Cada <canvas> com contexto "webgl" e um FBO (textura RGBA + profundidade/stencil) mais um bitmap DIB de 32 bits.
 *    O JS desenha no FBO; antes de pintar a janela, __rt_glpresent copia o FBO para o DIB (glReadPixels, BGRA) e a
 *    pagina desenha o DIB como qualquer imagem (AlphaBlend, alfa pre-multiplicado como o WebGL padrao).
 *  - O JS do WebGL (prelude-gl.ts) chama qualquer funcao do OpenGL por ponteiro: __glfn(nome) resolve (opengl32 ou
 *    wglGetProcAddress) e __glcall(ponteiro, [args]) chama com ate 12 argumentos inteiros/ponteiros. Nada aqui usa
 *    argumentos float: valores float vao por memoria (__glputf) e funcoes de ponteiro (glUniform1fv, glClearBufferfv).
 *  - Memoria: __rt_glmem (128 KB): 0..128 interno, 128..224 argumentos da chamada, 256..1024 rascunho do JS,
 *    1024 PIXELFORMATDESCRIPTOR, 1100 char**, 1280 BITMAPINFOHEADER, 4096..65536 textos ASCII (argumentos no inicio,
 *    ate 56 KB; nomes de funcoes em +58000), 70000.. tabela de canvas
 *    (96 bytes cada, ate 16): fbo, textura, renderbuffer, largura, altura, dc, pixels, sujo, bitmap.
 */
export const RT_GL_SOURCE = String.raw`
let __rt_glst = 0;
let __rt_glhgl = 0;
let __rt_glwgl = 0;
let __rt_glmem = 0;
let __rt_glbp = 0;
let __rt_glbn = 0;
let __rt_glcur = 0;
let __rt_glcvs = 0;
let __rt_glcc = 0;
let __rt_glf_gfb = 0;
let __rt_glf_bfb = 0;
let __rt_glf_ftx = 0;
let __rt_glf_grb = 0;
let __rt_glf_brb = 0;
let __rt_glf_rbs = 0;
let __rt_glf_frb = 0;
let __rt_glf_dfb = 0;
let __rt_glf_drb = 0;
let __rt_glf_gtx = 0;
let __rt_glf_btx = 0;
let __rt_glf_tx2 = 0;
let __rt_glf_tpi = 0;
let __rt_glf_dtx = 0;
let __rt_glf_rdp = 0;
let __rt_glf_gi = 0;

// texto UTF-16 (sp = bloco da string: [tamanho][caracteres]) -> bytes ASCII terminados em zero na area de textos
function __rt_glcstr(sp, off) {
  let n = ld64(sp);
  if (n > 56000) n = 56000;
  let dst = __rt_glmem + 4096 + off;
  let i = 0;
  while (i < n) {
    let c = ld16(sp + 8 + i * 2);
    if (c > 127) c = 63;
    st8(dst + i, c);
    i = i + 1;
  }
  st8(dst + n, 0);
  return dst;
}

// endereco de uma funcao do OpenGL (0 = nao existe)
function __rt_glsym(sp) {
  // o nome vai para o fim da area de textos: os argumentos da chamada (shader, nome de uniform) ja estao no inicio
  let nm = __rt_glcstr(sp, 58000);
  let p = imp("GetProcAddress", __rt_glhgl, nm);
  if (p == 0 && __rt_glwgl != 0) p = impp(__rt_glwgl, nm);
  // alguns drivers devolvem 1, 2, 3 ou -1 quando a funcao nao existe
  if (p < 4096) return 0;
  return p;
}

// bits de um float32 (o mais proximo de d, que e um double)
function __rt_glf32(d) {
  let r = __rt_f32(d);
  let s = (r >>> 63) << 31;
  let e = (r >>> 52) & 2047;
  if (e == 2047) {
    if ((r & 0xFFFFFFFFFFFFF) != 0) return s | 0x7FC00000;
    return s | 0x7F800000;
  }
  if ((r << 1) == 0) return s;
  if (e < 897) return s | f2i(fmul(r & 0x7FFFFFFFFFFFFFFF, 0x4940000000000000));
  return s | ((e - 896) << 23) | ((r >>> 29) & 0x7FFFFF);
}

// 0 = ainda nao tentou; devolve 1 (ok) ou 2 (OpenGL indisponivel)
function __rt_glopen() {
  if (__rt_glst != 0) return i2f(__rt_glst);
  __rt_glst = 2;
  __rt_glmem = imp("VirtualAlloc", 0, 131072, 12288, 4);
  if (__rt_glmem == 0) return i2f(2);
  __rt_glcvs = __rt_glmem + 70000;
  __rt_glhgl = imp("LoadLibraryW", ("opengl32.dll" & 0xFFFFFFFFFFFF) + 8);
  if (__rt_glhgl == 0) return i2f(2);
  __rt_glwgl = imp("GetProcAddress", __rt_glhgl, __rt_glcstr("wglGetProcAddress" & 0xFFFFFFFFFFFF, 0));
  let mkctx = imp("GetProcAddress", __rt_glhgl, __rt_glcstr("wglCreateContext" & 0xFFFFFFFFFFFF, 0));
  let mkcur = imp("GetProcAddress", __rt_glhgl, __rt_glcstr("wglMakeCurrent" & 0xFFFFFFFFFFFF, 0));
  if (__rt_glwgl == 0 || mkctx == 0 || mkcur == 0) return i2f(2);
  let hi = imp("GetModuleHandleW", 0);
  let hw = imp("CreateWindowExW", 0, ("STATIC" & 0xFFFFFFFFFFFF) + 8, ("gl" & 0xFFFFFFFFFFFF) + 8, 2147483648, 0, 0, 16, 16, 0, 0, hi, 0);
  if (hw == 0) return i2f(2);
  let dc = imp("GetDC", hw);
  let pfd = __rt_glmem + 1024;
  st64(pfd, 0);
  st64(pfd + 8, 0);
  st64(pfd + 16, 0);
  st64(pfd + 24, 0);
  st64(pfd + 32, 0);
  st32(pfd, 40 | (1 << 16));
  st32(pfd + 4, 37);
  st32(pfd + 8, 32 << 8);
  st32(pfd + 16, 8);
  st32(pfd + 20, 24 << 24);
  st32(pfd + 24, 8);
  let pf = imp("ChoosePixelFormat", dc, pfd) & 0xFFFFFFFF;
  if (pf == 0) return i2f(2);
  if ((imp("SetPixelFormat", dc, pf, pfd) & 0xFFFFFFFF) == 0) return i2f(2);
  let rc = impp(mkctx, dc);
  if (rc == 0) return i2f(2);
  if ((impp(mkcur, dc, rc) & 0xFFFFFFFF) == 0) return i2f(2);
  __rt_glf_gfb = __rt_glsym("glGenFramebuffers" & 0xFFFFFFFFFFFF);
  __rt_glf_bfb = __rt_glsym("glBindFramebuffer" & 0xFFFFFFFFFFFF);
  __rt_glf_ftx = __rt_glsym("glFramebufferTexture2D" & 0xFFFFFFFFFFFF);
  __rt_glf_grb = __rt_glsym("glGenRenderbuffers" & 0xFFFFFFFFFFFF);
  __rt_glf_brb = __rt_glsym("glBindRenderbuffer" & 0xFFFFFFFFFFFF);
  __rt_glf_rbs = __rt_glsym("glRenderbufferStorage" & 0xFFFFFFFFFFFF);
  __rt_glf_frb = __rt_glsym("glFramebufferRenderbuffer" & 0xFFFFFFFFFFFF);
  __rt_glf_dfb = __rt_glsym("glDeleteFramebuffers" & 0xFFFFFFFFFFFF);
  __rt_glf_drb = __rt_glsym("glDeleteRenderbuffers" & 0xFFFFFFFFFFFF);
  __rt_glf_gtx = __rt_glsym("glGenTextures" & 0xFFFFFFFFFFFF);
  __rt_glf_btx = __rt_glsym("glBindTexture" & 0xFFFFFFFFFFFF);
  __rt_glf_tx2 = __rt_glsym("glTexImage2D" & 0xFFFFFFFFFFFF);
  __rt_glf_tpi = __rt_glsym("glTexParameteri" & 0xFFFFFFFFFFFF);
  __rt_glf_dtx = __rt_glsym("glDeleteTextures" & 0xFFFFFFFFFFFF);
  __rt_glf_rdp = __rt_glsym("glReadPixels" & 0xFFFFFFFFFFFF);
  __rt_glf_gi = __rt_glsym("glGetIntegerv" & 0xFFFFFFFFFFFF);
  if (__rt_glf_gfb == 0 || __rt_glf_bfb == 0 || __rt_glf_ftx == 0 || __rt_glf_grb == 0 || __rt_glf_rbs == 0 || __rt_glf_frb == 0) return i2f(2);
  if (__rt_glf_gtx == 0 || __rt_glf_tx2 == 0 || __rt_glf_rdp == 0 || __rt_glf_gi == 0) return i2f(2);
  __rt_glst = 1;
  return i2f(1);
}

function __rt_glfn(name) {
  return i2f(__rt_glsym(__rt_tostr(name) & 0xFFFFFFFFFFFF));
}

// marca o canvas atual como alterado e pede um repaint (a janela le o FBO no WM_PAINT)
function __rt_glmark() {
  if (__rt_glcc == 0) return 0;
  let rec = __rt_glcvs + __rt_glcur * 96;
  if (ld64(rec + 56) == 0) {
    st64(rec + 56, 1);
    if (__rt_pghwnd != 0) imp("InvalidateRect", __rt_pghwnd, 0, 0);
  }
  return 0;
}

// chama a funcao do OpenGL fp com os numeros do array (ate 12); devolve o resultado como inteiro de 32 bits com sinal
function __rt_glcall(fp, arr) {
  let f = f2i(fp);
  let a = arr & 0xFFFFFFFFFFFF;
  let n = ld64(a + 8);
  let d = ld64(a + 24);
  let m = __rt_glmem + 128;
  let i = 0;
  while (i < 12) {
    let v = 0;
    if (i < n) v = f2i(ld64(d + i * 8));
    st64(m + i * 8, v);
    i = i + 1;
  }
  let r = impp(f, ld64(m), ld64(m + 8), ld64(m + 16), ld64(m + 24), ld64(m + 32), ld64(m + 40), ld64(m + 48), ld64(m + 56), ld64(m + 64), ld64(m + 72), ld64(m + 80), ld64(m + 88));
  __rt_glmark();
  return i2f((r << 32) >> 32);
}

function __rt_glscratch() {
  return i2f(__rt_glmem + 256);
}

function __rt_glget(addr) {
  let v = ld32(f2i(addr));
  return i2f((v << 32) >> 32);
}

function __rt_glput(addr, v) {
  st32(f2i(addr), f2i(v));
  return 0xFFFA000000000000;
}

function __rt_glputf(addr, v) {
  st32(f2i(addr), __rt_glf32(v));
  return 0xFFFA000000000000;
}

// float32 guardado em addr, como numero
function __rt_glgetf(addr) {
  let b = ld32(f2i(addr));
  let s = (b >>> 31) << 63;
  let e = (b >>> 23) & 255;
  let m = b & 0x7FFFFF;
  if (e == 255) return s | 0x7FF0000000000000 | (m << 29);
  if (e == 0) {
    if (m == 0) return s;
    return fmul(i2f(m), 0x36A0000000000000) | s;
  }
  return s | ((e + 896) << 52) | (m << 29);
}

// texto JS -> bytes ASCII; mode 0: char*, mode 1: char** (para glShaderSource)
function __rt_glcs(str, mode) {
  let p = __rt_glcstr(__rt_tostr(str) & 0xFFFFFFFFFFFF, 0);
  if (f2i(mode) == 1) {
    st64(__rt_glmem + 1100, p);
    return i2f(__rt_glmem + 1100);
  }
  return i2f(p);
}

// garante que a area de dados de buffers tem pelo menos need bytes
function __rt_glens(need) {
  if (need > __rt_glbn) {
    let cap = need * 2;
    if (cap < 65536) cap = 65536;
    __rt_glbp = imp("VirtualAlloc", 0, cap, 12288, 4);
    __rt_glbn = cap;
  }
  return 0;
}

// copia o array (tipado ou comum) para memoria compacta no tipo tt (comum = float32) e devolve o endereco
function __rt_glbuf(arr, tt) {
  let a = arr & 0xFFFFFFFFFFFF;
  let n = ld64(a + 8);
  let d = ld64(a + 24);
  let t = f2i(tt);
  if (t == 0) t = 8;
  let sz = 4;
  if (t <= 3) sz = 1;
  if (t == 4 || t == 5) sz = 2;
  if (t == 9) sz = 8;
  __rt_glens(n * sz + 16);
  let p = __rt_glbp;
  let i = 0;
  while (i < n) {
    let v = ld64(d + i * 8);
    if (t == 8) st32(p + i * 4, __rt_glf32(v));
    else if (t == 9) st64(p + i * 8, v);
    else if (sz == 1) st8(p + i, f2i(v));
    else if (sz == 2) st16(p + i * 2, f2i(v));
    else st32(p + i * 4, f2i(v));
    i = i + 1;
  }
  return i2f(p);
}

// pixels RGBA de uma imagem embutida; h negativo = inverte as linhas (UNPACK_FLIP_Y_WEBGL)
function __rt_glimgptr(data, w, h) {
  let src = __rt_textptr(data);
  let hh = f2i(h);
  if (hh >= 0) return i2f(src);
  hh = 0 - hh;
  let stride = f2i(w) * 4;
  __rt_glens(stride * hh + 16);
  let p = __rt_glbp;
  let y = 0;
  while (y < hh) {
    imp("memcpy", p + y * stride, src + (hh - 1 - y) * stride, stride);
    y = y + 1;
  }
  return i2f(p);
}

// cria FBO + textura + profundidade/stencil + DIB para o registro rec (w x h)
function __rt_glmk(rec, w, h) {
  let m = __rt_glmem;
  impp(__rt_glf_gi, 32873, m + 64);
  let oldtex = ld32(m + 64);
  impp(__rt_glf_gtx, 1, m);
  let tex = ld32(m);
  impp(__rt_glf_btx, 3553, tex);
  impp(__rt_glf_tpi, 3553, 10241, 9728);
  impp(__rt_glf_tpi, 3553, 10240, 9728);
  impp(__rt_glf_tx2, 3553, 0, 32856, w, h, 0, 6408, 5121, 0);
  impp(__rt_glf_btx, 3553, oldtex);
  impp(__rt_glf_gfb, 1, m);
  let fb = ld32(m);
  impp(__rt_glf_bfb, 36160, fb);
  impp(__rt_glf_ftx, 36160, 36064, 3553, tex, 0);
  impp(__rt_glf_grb, 1, m);
  let rb = ld32(m);
  impp(__rt_glf_brb, 36161, rb);
  impp(__rt_glf_rbs, 36161, 35056, w, h);
  impp(__rt_glf_frb, 36160, 33306, 36161, rb);
  let bi = __rt_glmem + 1280;
  st64(bi, 0);
  st64(bi + 8, 0);
  st64(bi + 16, 0);
  st64(bi + 24, 0);
  st64(bi + 32, 0);
  st32(bi, 40);
  st32(bi + 4, w);
  st32(bi + 8, h);
  st32(bi + 12, 1 | (32 << 16));
  st64(bi + 48, 0);
  let dc = imp("CreateCompatibleDC", 0);
  let bmp = imp("CreateDIBSection", dc, bi, 0, bi + 48, 0, 0);
  imp("SelectObject", dc, bmp);
  st64(rec, fb);
  st64(rec + 8, tex);
  st64(rec + 16, rb);
  st64(rec + 24, w);
  st64(rec + 32, h);
  st64(rec + 40, dc);
  st64(rec + 48, ld64(bi + 48));
  st64(rec + 56, 0);
  st64(rec + 64, bmp);
  return 0;
}

function __rt_glfree(rec) {
  let m = __rt_glmem;
  st32(m, ld64(rec));
  if (__rt_glf_dfb != 0) impp(__rt_glf_dfb, 1, m);
  st32(m, ld64(rec + 16));
  if (__rt_glf_drb != 0) impp(__rt_glf_drb, 1, m);
  st32(m, ld64(rec + 8));
  if (__rt_glf_dtx != 0) impp(__rt_glf_dtx, 1, m);
  imp("DeleteDC", ld64(rec + 40));
  imp("DeleteObject", ld64(rec + 64));
  return 0;
}

// novo canvas WebGL w x h; devolve o indice (ou -1)
function __rt_glnew(w, h) {
  let id = __rt_glcc;
  if (id >= 16 || __rt_glst != 1) return i2f(0 - 1);
  __rt_glmk(__rt_glcvs + id * 96, f2i(w), f2i(h));
  __rt_glcc = id + 1;
  return i2f(id);
}

// o canvas muda de tamanho: o conteudo e descartado (como no navegador)
function __rt_glresize(id, w, h) {
  let i = f2i(id);
  let rec = __rt_glcvs + i * 96;
  __rt_glfree(rec);
  __rt_glmk(rec, f2i(w), f2i(h));
  if (i == __rt_glcur) impp(__rt_glf_bfb, 36160, ld64(rec));
  return 0xFFFA000000000000;
}

// o FBO de id passa a ser o "framebuffer padrao" do contexto
function __rt_glbind(id) {
  let i = f2i(id);
  __rt_glcur = i;
  impp(__rt_glf_bfb, 36160, ld64(__rt_glcvs + i * 96));
  return 0xFFFA000000000000;
}

function __rt_glfbo(id) {
  return i2f(ld64(__rt_glcvs + f2i(id) * 96));
}

// DC (bitmap DIB) do canvas, para a pagina desenhar
function __rt_gldc(id) {
  return i2f(ld64(__rt_glcvs + f2i(id) * 96 + 40));
}

// copia os canvas alterados do FBO para o DIB; chamada pelo paint antes de desenhar a pagina
function __rt_glpresent() {
  let m = __rt_glmem;
  impp(__rt_glf_gi, 36006, m + 72);
  let keep = ld32(m + 72);
  let i = 0;
  while (i < __rt_glcc) {
    let rec = __rt_glcvs + i * 96;
    if (ld64(rec + 56) != 0) {
      impp(__rt_glf_bfb, 36160, ld64(rec));
      impp(__rt_glf_rdp, 0, 0, ld64(rec + 24), ld64(rec + 32), 32993, 5121, ld64(rec + 48));
      st64(rec + 56, 0);
    }
    i = i + 1;
  }
  impp(__rt_glf_bfb, 36160, keep);
  return 0;
}
`;
