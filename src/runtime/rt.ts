/**
 * Runtime de valores dinâmicos, escrito em "JS de sistema" e compilado pelo nosso próprio compilador.
 *
 * Neste modo (sys) todo valor é um inteiro cru de 64 bits e existem intrinsics:
 *   ld8/16/32/64(p), st8/16/32/64(p, v)   acesso à memória
 *   imp("Funcao", ...)                     chama função de DLL (até 8 argumentos inteiros)
 *   impx("Funcao", ...)                    idem, espelhando os argumentos em xmm0..3 (varargs com double)
 *   impd("Funcao", ...)                    idem, e devolve xmm0 (retorno double)
 *   fadd/fsub/fmul/fdiv(a, b)              aritmética de double sobre os bits
 *   flt/fle/feq(a, b)                      comparação de double (0/1; NaN => 0)
 *   i2f(n) / f2i(d)                        inteiro <-> double
 * Literais de texto produzem o *valor* string (tag + ponteiro).
 *
 * Codificação dos valores (NaN-boxing):
 *   double:        qualquer padrão de bits < 0xFFF9000000000000 (sem sinal)
 *   boolean:       0xFFF9000000000000 | 0/1
 *   undefined:     0xFFFA000000000000
 *   null:          0xFFFB000000000000
 *   string:        0xFFFC000000000000 | ponteiro (aponta para [comprimento u64][UTF-16][NUL])
 *   array/objeto:  0xFFFD000000000000 | ponteiro do cabeçalho (ver "arrays e objetos" abaixo)
 * (0xFFFE.. função: reservado para as closures)
 *
 * A memória é gerenciada por um coletor de lixo conservador (mark & sweep), ver "memoria e coletor de lixo".
 */
export const RUNTIME_SOURCE = String.raw`
let __rt_hb = 0;
let __rt_ht = 0;
let __rt_hc = 0;
let __rt_hwm = 0;
let __rt_bm = 0;
let __rt_fl = 0;
let __rt_ms = 0;
let __rt_msp = 0;
let __rt_mso = 0;
let __rt_since = 0;
let __rt_gcat = 0;
let __rt_gcmin = 0;
let __rt_gcing = 0;
let __rt_live = 0;
let __rt_scr = 0;
let __rt_rs = 0;
let __rt_cd = 0;
let __rt_eh = 0;
let __rt_exc = 0;
let __rt_errs = 0;
let __rt_errbase = 0;

function __rt_oom() {
  imp("ExitProcess", 3);
  return 0;
}

// ---------------------------------------------------------------- memoria e coletor de lixo
// Heap: regiao reservada (8 GB) e confirmada aos poucos. Cada bloco = [cabecalho de 8 bytes][conteudo]:
//   cabecalho = (tamanho do conteudo << 2) | 2 se "atomico" (sem ponteiros) | 1 se marcado.
// Um bitmap (1 bit por 8 bytes) marca onde comecam os conteudos de blocos em uso.
// Coletor: marca e varre (mark & sweep) conservador, sem mover objetos. Raizes: pilha(s) (principal e das
// corrotinas) e o bss (variaveis globais). Toda palavra que parece um valor com ponteiro (ou um ponteiro cru,
// inclusive para o meio de um bloco) mantem o bloco vivo. Listas livres por tamanho (ate 1024 bytes) e uma
// lista para blocos grandes; a varredura junta blocos livres vizinhos.
function __rt_commit() {
  let chunk = 8388608;
  if (__rt_hc + chunk > __rt_hb + 8589934592) __rt_oom();
  if (imp("VirtualAlloc", __rt_hc, chunk, 4096, 4) == 0) __rt_oom();
  if (imp("VirtualAlloc", __rt_bm + ((__rt_hc - __rt_hb) >> 6), chunk >> 6, 4096, 4) == 0) __rt_oom();
  __rt_hc = __rt_hc + chunk;
  return 0;
}

function __rt_bitset(p) {
  let i = (p - __rt_hb) >> 3;
  let a = __rt_bm + (i >> 6) * 8;
  st64(a, ld64(a) | (1 << (i & 63)));
  return 0;
}

function __rt_bitclr(p) {
  let i = (p - __rt_hb) >> 3;
  let a = __rt_bm + (i >> 6) * 8;
  st64(a, ld64(a) & ~(1 << (i & 63)));
  return 0;
}

// poe o bloco livre (conteudo p, tamanho sz) na lista certa
function __rt_freeblock(p, sz) {
  let k = __rt_fl + 1032;
  if (sz <= 1024) k = __rt_fl + (sz >> 3) * 8;
  st64(p - 8, sz << 2);
  st64(p, ld64(k));
  st64(k, p);
  return 0;
}

// retira da lista de blocos grandes o primeiro com tamanho >= sz (dividindo se sobrar espaco); 0 se nao ha
function __rt_takelarge(sz) {
  let k = __rt_fl + 1032;
  let prev = 0;
  let b = ld64(k);
  while (b != 0) {
    let bs = ld64(b - 8) >> 2;
    if (bs >= sz) {
      let nx = ld64(b);
      if (prev == 0) st64(k, nx);
      else st64(prev, nx);
      if (bs - sz >= 24) {
        let q = b + sz + 8;
        __rt_freeblock(q, bs - sz - 8);
        st64(b - 8, sz << 2);
      }
      return b;
    }
    prev = b;
    b = ld64(b);
  }
  return 0;
}

function __rt_allocx(n, flags) {
  let sz = (n + 7) & -8;
  if (sz < 16) sz = 16;
  __rt_since = __rt_since + sz + 8;
  if (__rt_since > __rt_gcat) __rt_gc();
  let p = 0;
  if (sz <= 1024) {
    let k = __rt_fl + (sz >> 3) * 8;
    p = ld64(k);
    if (p != 0) st64(k, ld64(p));
  }
  if (p == 0) p = __rt_takelarge(sz);
  if (p != 0) {
    let bs = ld64(p - 8) >> 2;
    imp("memset", p, 0, bs);
    st64(p - 8, (bs << 2) | flags);
    __rt_bitset(p);
    return p;
  }
  let top = __rt_ht;
  while (top + sz + 8 > __rt_hc) __rt_commit();
  p = top + 8;
  st64(top, (sz << 2) | flags);
  __rt_ht = p + sz;
  if (top < __rt_hwm) imp("memset", p, 0, sz);
  else __rt_hwm = __rt_ht;
  __rt_bitset(p);
  return p;
}

function __rt_alloc(n) {
  return __rt_allocx(n, 0);
}

// bloco sem ponteiros (textos, buffers): o coletor nao o varre
function __rt_alloca(n) {
  return __rt_allocx(n, 2);
}

function __rt_init() {
  __rt_hb = imp("VirtualAlloc", 0, 8589934592, 8192, 4);
  __rt_bm = imp("VirtualAlloc", 0, 134217728, 8192, 4);
  if (__rt_hb == 0 || __rt_bm == 0) __rt_oom();
  __rt_ms = imp("VirtualAlloc", 0, 8388608, 12288, 4);
  __rt_fl = imp("VirtualAlloc", 0, 4096, 12288, 4);
  if (__rt_ms == 0 || __rt_fl == 0) __rt_oom();
  __rt_ht = __rt_hb;
  __rt_hc = __rt_hb;
  __rt_hwm = __rt_hb;
  __rt_gcmin = gcconst();
  if (__rt_gcmin == 0) __rt_gcmin = 16777216;
  __rt_gcat = 4611686018427387904;
  __rt_scr = __rt_alloca(32768);
  __rt_coinit();
  st64(__rt_mainctx + 64, ld64(getbp()) + 16);
  __rt_since = 0;
  __rt_gcat = __rt_gcmin;
  __rt_rs = (imp("GetTickCount64") + 1) * 2654435761;
  return 0;
}

// ---- coletor
function __rt_findstart(i) {
  let wi = i >> 6;
  let b = i & 63;
  let w = ld64(__rt_bm + wi * 8) & ((1 << b) - 1);
  while (w == 0) {
    if (wi == 0) return 0;
    wi--;
    w = ld64(__rt_bm + wi * 8);
  }
  let r = 0;
  let s = 32;
  while (s > 0) {
    if ((w >>> (r + s)) != 0) r = r + s;
    s = s >> 1;
  }
  return __rt_hb + (wi * 64 + r) * 8;
}

function __rt_markword(w) {
  let t = w >>> 48;
  if (t != 0 && t < 0xFFFC) return 0;
  // valores soltos (nao alinhados) tambem viram o granulo de 8 bytes que os contem
  let p = w & 0xFFFFFFFFFFF8;
  if (p <= __rt_hb || p >= __rt_ht) return 0;
  let i = (p - __rt_hb) >> 3;
  let start = p;
  if ((ld64(__rt_bm + (i >> 6) * 8) & (1 << (i & 63))) == 0) {
    start = __rt_findstart(i);
    if (start == 0) return 0;
    if (p >= start + (ld64(start - 8) >> 2)) return 0;
  }
  let h = ld64(start - 8);
  if ((h & 1) != 0) return 0;
  st64(start - 8, h | 1);
  if ((h & 2) == 0) {
    if (__rt_msp >= 1048576) {
      __rt_mso = 1;
    } else {
      st64(__rt_ms + __rt_msp * 8, start);
      __rt_msp++;
    }
  }
  return 0;
}

function __rt_markrange(lo, hi) {
  let q = lo & -8;
  while (q < hi) {
    __rt_markword(ld64(q));
    q = q + 8;
  }
  return 0;
}

function __rt_markdrain() {
  while (1) {
    while (__rt_msp > 0) {
      __rt_msp--;
      let p = ld64(__rt_ms + __rt_msp * 8);
      __rt_markrange(p, p + (ld64(p - 8) >> 2));
    }
    if (__rt_mso == 0) return 0;
    // a pilha de marcacao encheu: varre o heap e reexamina os blocos ja marcados
    __rt_mso = 0;
    let addr = __rt_hb;
    while (addr < __rt_ht) {
      let h = ld64(addr);
      let sz = h >> 2;
      let p = addr + 8;
      if ((h & 3) == 1) {
        let i = (p - __rt_hb) >> 3;
        if ((ld64(__rt_bm + (i >> 6) * 8) & (1 << (i & 63))) != 0) {
          __rt_markrange(p, p + sz);
          while (__rt_msp > 0) {
            __rt_msp--;
            let q = ld64(__rt_ms + __rt_msp * 8);
            __rt_markrange(q, q + (ld64(q - 8) >> 2));
          }
        }
      }
      addr = p + sz;
    }
  }
  return 0;
}

function __rt_gc() {
  if (__rt_gcing != 0) return 0;
  __rt_gcing = 1;
  saveregs();
  // ---- marcacao
  let cur = __rt_cur;
  let top = ld64(__rt_mainctx + 64);
  if (cur != __rt_mainctx) top = cur + 262144;
  __rt_markrange(getsp(), top);
  if (cur != __rt_mainctx) __rt_markrange(ld64(__rt_mainctx), ld64(__rt_mainctx + 64));
  let co = __rt_cos;
  let ncos = 0;
  while (co != 0) {
    let st = ld64(co + 24);
    ncos++;
    // corrotinas em execucao (ou que retomaram outra) e as sem identificador sao raizes;
    // as suspensas so contam se alguem alcancar o identificador delas (abaixo)
    if (st == 1 || (st == 0 && ld64(co + 40) == 0)) {
      if (st == 0) st64(co + 24, 3);
      __rt_markrange(co, co + 64);
      if (ld64(co + 40) != 0) __rt_markword(ld64(co + 40));
      if (co != cur) __rt_markrange(ld64(co), co + 262144);
    }
    co = ld64(co + 48);
  }
  __rt_markrange(bssbase(), bssbase() + bsssize());
  __rt_markdrain();
  let again = 1;
  while (again != 0) {
    again = 0;
    co = __rt_cos;
    while (co != 0) {
      if (ld64(co + 24) == 0) {
        let hd = ld64(co + 40);
        if ((ld64(hd - 8) & 1) != 0) {
          st64(co + 24, 3);
          __rt_markrange(co, co + 64);
          __rt_markrange(ld64(co), co + 262144);
          __rt_markdrain();
          again = 1;
        }
      }
      co = ld64(co + 48);
    }
  }
  // as que sobraram estao inalcancaveis: devolve a pilha ao sistema
  let prev = 0;
  co = __rt_cos;
  while (co != 0) {
    let nx = ld64(co + 48);
    let st = ld64(co + 24);
    if (st == 0) {
      if (prev == 0) __rt_cos = nx;
      else st64(prev + 48, nx);
      imp("VirtualFree", co, 0, 32768);
      ncos--;
    } else {
      if (st == 3) st64(co + 24, 0);
      prev = co;
    }
    co = nx;
  }
  // ---- varredura: libera os nao marcados e junta blocos livres vizinhos
  imp("memset", __rt_fl, 0, 1040);
  let live = 0;
  let addr = __rt_hb;
  let run = 0;
  let runsz = 0;
  while (addr < __rt_ht) {
    let h = ld64(addr);
    let sz = h >> 2;
    let p = addr + 8;
    let i = (p - __rt_hb) >> 3;
    let used = ld64(__rt_bm + (i >> 6) * 8) & (1 << (i & 63));
    if (used != 0 && (h & 1) != 0) {
      st64(addr, h - 1);
      live = live + sz + 8;
      if (run != 0) {
        __rt_freeblock(run + 8, runsz);
        run = 0;
      }
    } else {
      if (used != 0) __rt_bitclr(p);
      if (run == 0) {
        run = addr;
        runsz = sz;
      } else {
        runsz = runsz + sz + 8;
      }
    }
    addr = p + sz;
  }
  if (run != 0) {
    __rt_ht = run; // o espaco livre do fim volta para a area de alocacao sequencial
  }
  __rt_live = live;
  __rt_since = 0;
  __rt_gcat = live;
  if (__rt_gcat < __rt_gcmin) __rt_gcat = __rt_gcmin;
  __rt_gcat = __rt_gcat + ncos * (__rt_gcmin >> 8);
  __rt_gcing = 0;
  return 0;
}
// ---------------------------------------------------------------- strings
function __rt_newstr(len) {
  let p = __rt_alloca(len * 2 + 16);
  st64(p, len);
  st16(p + 8 + len * 2, 0);
  return p;
}

function __rt_concat(a, b) {
  let la = ld64(a);
  let lb = ld64(b);
  if (lb == 0) return a | 0xFFFC000000000000;
  if (la == 0) return b | 0xFFFC000000000000;
  let p = __rt_newstr(la + lb);
  imp("memcpy", p + 8, a + 8, la * 2);
  imp("memcpy", p + 8 + la * 2, b + 8, lb * 2);
  return p | 0xFFFC000000000000;
}

function __rt_cat(x, y) {
  return __rt_concat(x & 0xFFFFFFFFFFFF, y & 0xFFFFFFFFFFFF);
}

// junta duas strings com um espaço no meio (console.log com vários argumentos)
function __rt_catsp(x, y) {
  return __rt_cat(__rt_cat(x, " "), y);
}

function __rt_streq(p, q) {
  if (p == q) return 1;
  let lp = ld64(p);
  if (lp != ld64(q)) return 0;
  if (lp == 0) return 1;
  if (lp <= 32) {
    // textos curtos (nomes de propriedade): compara palavra a palavra, sem chamar memcmp
    let e = lp * 2 + 8;
    let i = 8;
    while (i + 8 <= e) {
      if (ld64(p + i) != ld64(q + i)) return 0;
      i = i + 8;
    }
    while (i < e) {
      if (ld16(p + i) != ld16(q + i)) return 0;
      i = i + 2;
    }
    return 1;
  }
  let r = imp("memcmp", p + 8, q + 8, lp * 2);
  if ((r & 0xFFFFFFFF) == 0) return 1;
  return 0;
}

function __rt_strcmp(p, q) {
  let lp = ld64(p);
  let lq = ld64(q);
  let n = lp;
  if (lq < lp) n = lq;
  let i = 0;
  while (i < n) {
    let x = ld16(p + 8 + i * 2);
    let y = ld16(q + 8 + i * 2);
    if (x != y) {
      if (x < y) return -1;
      return 1;
    }
    i++;
  }
  if (lp == lq) return 0;
  if (lp < lq) return -1;
  return 1;
}

function __rt_slicestr(p, from, to) {
  let n = to - from;
  if (n <= 0) return "";
  let r = __rt_newstr(n);
  imp("memcpy", r + 8, p + 8 + from * 2, n * 2);
  return r | 0xFFFC000000000000;
}

// ---------------------------------------------------------------- números <-> texto
function __rt_itoa(i) {
  let buf = __rt_scr + 1024;
  let end = 30;
  let k = end;
  let neg = 0;
  if (i < 0) {
    neg = 1;
    i = 0 - i;
  }
  if (i == 0) {
    k--;
    st16(buf + k * 2, 48);
  }
  while (i != 0) {
    k--;
    st16(buf + k * 2, 48 + i % 10);
    i = i / 10;
  }
  if (neg) {
    k--;
    st16(buf + k * 2, 45);
  }
  let n = end - k;
  let p = __rt_newstr(n);
  imp("memcpy", p + 8, buf + k * 2, n * 2);
  return p | 0xFFFC000000000000;
}

function __rt_numtostr(v) {
  if (!feq(v, v)) return "NaN";
  if (v == 0x7FF0000000000000) return "Infinity";
  if (v == 0xFFF0000000000000) return "-Infinity";
  if ((v << 1) == 0) return "0";
  let i = f2i(v);
  if (feq(i2f(i), v)) {
    if (i != 0x8000000000000000) return __rt_itoa(i);
  }
  // nao inteiro (ou grande demais): digitos mais curtos que reproduzem o double (15..17, ou 1.. nos subnormais),
  // formatados pelas regras do JS (notacao decimal ate 1e21 e a partir de 1e-6)
  let neg = 0;
  let a = v;
  if ((v >>> 63) != 0) {
    neg = 1;
    a = v & 0x7FFFFFFFFFFFFFFF;
  }
  let buf = __rt_scr + 64;
  let fmt = __rt_scr + 3072;
  let p = 15;
  if (a < 0x0010000000000000) p = 1;
  let n = 0;
  while (p <= 17) {
    let q = p - 1;
    st16(fmt, 37);
    st16(fmt + 2, 46);
    if (q >= 10) {
      st16(fmt + 4, 49);
      st16(fmt + 6, 48 + q - 10);
      st16(fmt + 8, 101);
      st16(fmt + 10, 0);
    } else {
      st16(fmt + 4, 48 + q);
      st16(fmt + 6, 101);
      st16(fmt + 8, 0);
    }
    n = impx("_snwprintf", buf, 64, fmt, a) & 0xFFFFFFFF;
    let d = impd("wcstod", buf, __rt_scr);
    if (feq(d, a)) break;
    p++;
  }
  let dg = __rt_scr + 256;
  let nd = 0;
  let k = 0;
  while (k < n) {
    let c = ld16(buf + k * 2);
    if (c == 101) break;
    if (c != 46) {
      st16(dg + nd * 2, c);
      nd++;
    }
    k++;
  }
  k++;
  let es = 1;
  if (ld16(buf + k * 2) == 45) {
    es = 0 - 1;
    k++;
  } else if (ld16(buf + k * 2) == 43) {
    k++;
  }
  let ex = 0;
  while (k < n) {
    ex = ex * 10 + (ld16(buf + k * 2) - 48);
    k++;
  }
  ex = ex * es;
  while (nd > 1 && ld16(dg + (nd - 1) * 2) == 48) nd--;
  let pt = ex + 1;
  let out = __rt_scr + 1280;
  let o = 0;
  if (neg != 0) {
    st16(out, 45);
    o = 1;
  }
  let j = 0;
  if (nd <= pt && pt <= 21) {
    while (j < nd) {
      st16(out + o * 2, ld16(dg + j * 2));
      o++;
      j++;
    }
    while (j < pt) {
      st16(out + o * 2, 48);
      o++;
      j++;
    }
  } else if (pt > 0 && pt <= 21) {
    while (j < nd) {
      if (j == pt) {
        st16(out + o * 2, 46);
        o++;
      }
      st16(out + o * 2, ld16(dg + j * 2));
      o++;
      j++;
    }
  } else if (pt > 0 - 6 && pt <= 0) {
    st16(out + o * 2, 48);
    st16(out + o * 2 + 2, 46);
    o = o + 2;
    while (j < 0 - pt) {
      st16(out + o * 2, 48);
      o++;
      j++;
    }
    j = 0;
    while (j < nd) {
      st16(out + o * 2, ld16(dg + j * 2));
      o++;
      j++;
    }
  } else {
    st16(out + o * 2, ld16(dg));
    o++;
    if (nd > 1) {
      st16(out + o * 2, 46);
      o++;
      j = 1;
      while (j < nd) {
        st16(out + o * 2, ld16(dg + j * 2));
        o++;
        j++;
      }
    }
    st16(out + o * 2, 101);
    o++;
    let e1 = pt - 1;
    if (e1 < 0) {
      st16(out + o * 2, 45);
      e1 = 0 - e1;
    } else {
      st16(out + o * 2, 43);
    }
    o++;
    if (e1 >= 100) {
      st16(out + o * 2, 48 + e1 / 100);
      o++;
    }
    if (e1 >= 10) {
      st16(out + o * 2, 48 + (e1 / 10) % 10);
      o++;
    }
    st16(out + o * 2, 48 + e1 % 10);
    o++;
  }
  let r = __rt_newstr(o);
  imp("memcpy", r + 8, out, o * 2);
  return r | 0xFFFC000000000000;
}
function __rt_tostr(v) {
  let t = v >>> 48;
  if (t < 0xFFF9) return __rt_numtostr(v);
  if (t == 0xFFFC) return v;
  if (t == 0xFFF9) {
    if (v & 1) return "true";
    return "false";
  }
  if (t == 0xFFFA) return "undefined";
  if (t == 0xFFFB) return "null";
  if (t == 0xFFFD) {
    if (ld64(v & 0xFFFFFFFFFFFF) == 1) return __rt_join(v, 0xFFFA000000000000);
    // toString() definido pelo usuario (na propria classe/objeto ou herdado)
    let f = __rt_userfn(v, "toString");
    if (f != 0) {
      let r = callt(f & 0xFFFFFFFFFFFF, v);
      if ((r >>> 48) != 0xFFFD) return __rt_tostr(r);
    }
    return "[object Object]";
  }
  return "function";
}

function __rt_str2num(p) {
  let n = ld64(p);
  let s = p + 8;
  let a = 0;
  while (a < n && ld16(s + a * 2) <= 32) a++;
  let b = n;
  while (b > a && ld16(s + (b - 1) * 2) <= 32) b--;
  if (a == b) return 0;
  let len = b - a;
  if (len > 300) return 0x7FF8000000000000;
  let buf = __rt_scr + 2048;
  imp("memcpy", buf, s + a * 2, len * 2);
  st16(buf + len * 2, 0);
  let d = impd("wcstod", buf, __rt_scr);
  if (ld64(__rt_scr) != buf + len * 2) return 0x7FF8000000000000;
  return d;
}

// objeto -> valor primitivo: valueOf() do usuario (se devolver um primitivo), senao o texto (toString); Date prefere o texto
// hint: 0 padrao, 1 numero, 2 texto
function __rt_toprim(v, hint) {
  if ((v >>> 48) != 0xFFFD) return v;
  let p = v & 0xFFFFFFFFFFFF;
  if (ld64(p) != 2) return __rt_tostr(v);
  if (hint != 2) {
    let c = ld64(p + 40);
    if (hint == 1 || c == 0 || __rt_streq(__rt_fnname(c) & 0xFFFFFFFFFFFF, "Date" & 0xFFFFFFFFFFFF) == 0) {
      let f = __rt_userfn(v, "valueOf");
      if (f != 0) {
        let r = callt(f & 0xFFFFFFFFFFFF, v);
        if ((r >>> 48) != 0xFFFD) return r;
      }
    }
  }
  return __rt_tostr(v);
}

function __rt_tonum(v) {
  let t = v >>> 48;
  if (t < 0xFFF9) return v;
  if (t == 0xFFFD) return __rt_tonum(__rt_toprim(v, 1));
  if (t == 0xFFF9) return i2f(v & 1);
  if (t == 0xFFFB) return 0;
  if (t == 0xFFFC) return __rt_str2num(v & 0xFFFFFFFFFFFF);
  return 0x7FF8000000000000;
}

function __rt_truthy(v) {
  let t = v >>> 48;
  if (t < 0xFFF9) {
    if ((v << 1) == 0) return 0;
    if (!feq(v, v)) return 0;
    return 1;
  }
  if (t == 0xFFF9) return v & 1;
  if (t == 0xFFFC) {
    if (ld64(v & 0xFFFFFFFFFFFF) == 0) return 0;
    return 1;
  }
  if (t >= 0xFFFD) return 1;
  return 0;
}

function __rt_toint(v) {
  let d = __rt_tonum(v);
  if (!feq(d, d)) return 0;
  return f2i(d);
}

// ---------------------------------------------------------------- operadores
function __rt_add(a, b) {
  let ta = a >>> 48;
  let tb = b >>> 48;
  if (ta < 0xFFF9 && tb < 0xFFF9) return fadd(a, b);
  if (ta == 0xFFFD || tb == 0xFFFD) {
    a = __rt_toprim(a, 0);
    b = __rt_toprim(b, 0);
    ta = a >>> 48;
    tb = b >>> 48;
  }
  if (ta == 0xFFFC || tb == 0xFFFC) return __rt_cat(__rt_tostr(a), __rt_tostr(b));
  return fadd(__rt_tonum(a), __rt_tonum(b));
}
function __rt_sub(a, b) { return fsub(__rt_tonum(a), __rt_tonum(b)); }
function __rt_mul(a, b) { return fmul(__rt_tonum(a), __rt_tonum(b)); }
function __rt_div(a, b) { return fdiv(__rt_tonum(a), __rt_tonum(b)); }
function __rt_mod(a, b) { return impd("fmod", __rt_tonum(a), __rt_tonum(b)); }
function __rt_pow(a, b) { return impd("pow", __rt_tonum(a), __rt_tonum(b)); }
function __rt_neg(a) { return __rt_tonum(a) ^ 0x8000000000000000; }

// comparações: devolvem 0/1 cru (o compilador converte para boolean)
function __rt_lt(a, b) {
  if ((a >>> 48) == 0xFFFC && (b >>> 48) == 0xFFFC) return __rt_strcmp(a & 0xFFFFFFFFFFFF, b & 0xFFFFFFFFFFFF) < 0;
  return flt(__rt_tonum(a), __rt_tonum(b));
}
function __rt_le(a, b) {
  if ((a >>> 48) == 0xFFFC && (b >>> 48) == 0xFFFC) return __rt_strcmp(a & 0xFFFFFFFFFFFF, b & 0xFFFFFFFFFFFF) <= 0;
  return fle(__rt_tonum(a), __rt_tonum(b));
}
function __rt_gt(a, b) { return __rt_lt(b, a); }
function __rt_ge(a, b) { return __rt_le(b, a); }

function __rt_seq(a, b) {
  let ta = a >>> 48;
  let tb = b >>> 48;
  if (ta < 0xFFF9 && tb < 0xFFF9) return feq(a, b);
  if (ta != tb) return 0;
  if (ta == 0xFFFC) return __rt_streq(a & 0xFFFFFFFFFFFF, b & 0xFFFFFFFFFFFF);
  if (a == b) return 1;
  return 0;
}

function __rt_eq(a, b) {
  let ta = a >>> 48;
  let tb = b >>> 48;
  if (ta < 0xFFF9 && tb < 0xFFF9) return feq(a, b);
  if (ta == tb) return __rt_seq(a, b);
  let na = 0;
  if (ta == 0xFFFA || ta == 0xFFFB) na = 1;
  let nb = 0;
  if (tb == 0xFFFA || tb == 0xFFFB) nb = 1;
  if (na == 1 && nb == 1) return 1;
  if (na == 1 || nb == 1) return 0;
  return feq(__rt_tonum(a), __rt_tonum(b));
}

function __rt_typeof(v) {
  let t = v >>> 48;
  if (t < 0xFFF9) return "number";
  if (t == 0xFFF9) return "boolean";
  if (t == 0xFFFA) return "undefined";
  if (t == 0xFFFC) return "string";
  if (t == 0xFFFE) return "function";
  if (t == 0xFFFD && __rt_issym(v) != 0) return "symbol";
  return "object";
}

// operadores bit a bit (JS: conversão para int32)
function __rt_toint32(v) {
  let d = __rt_tonum(v);
  if (!feq(d, d)) return 0;
  let i = f2i(d);
  return (i << 32) >> 32;
}
function __rt_band(a, b) { return i2f(__rt_toint32(a) & __rt_toint32(b)); }
function __rt_bor(a, b) { return i2f(__rt_toint32(a) | __rt_toint32(b)); }
function __rt_bxor(a, b) { return i2f(__rt_toint32(a) ^ __rt_toint32(b)); }
function __rt_bshl(a, b) { return i2f(((__rt_toint32(a) << (__rt_toint32(b) & 31)) << 32) >> 32); }
function __rt_bshr(a, b) { return i2f(__rt_toint32(a) >> (__rt_toint32(b) & 31)); }
function __rt_bushr(a, b) { return i2f((__rt_toint32(a) & 0xFFFFFFFF) >>> (__rt_toint32(b) & 31)); }
function __rt_bnot(a) { return i2f(~__rt_toint32(a)); }

// ---------------------------------------------------------------- saída
function __rt_print(v) {
  return __rt_write(v, 0xFFFFFFF5);
}

// escreve o texto de v mais uma quebra de linha em stdout (0xFFFFFFF5) ou stderr (0xFFFFFFF4)
function __rt_write(v, handle) {
  let s = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let n = ld64(s);
  let cap = n * 3 + 4;
  let buf = __rt_scr + 4096;
  if (cap > 24000) buf = __rt_alloca(cap);
  let w = imp("WideCharToMultiByte", 65001, 0, s + 8, n, buf, cap, 0, 0) & 0xFFFFFFFF;
  st8(buf + w, 10);
  let h = imp("GetStdHandle", handle);
  imp("WriteFile", h, buf, w + 1, __rt_scr + 8, 0);
  return 0;
}

// usado pelo runtime de página: ponteiro para os caracteres UTF-16 terminados em NUL
function __rt_textptr(v) {
  return (__rt_tostr(v) & 0xFFFFFFFFFFFF) + 8;
}

// ---------------------------------------------------------------- métodos de string
function __rt_len(v) {
  let t = v >>> 48;
  if (t == 0xFFFA || t == 0xFFFB) __rt_readerr(v, "length");
  if (t == 0xFFFC) return i2f(ld64(v & 0xFFFFFFFFFFFF));
  if (t == 0xFFFD) {
    if (ld64(v & 0xFFFFFFFFFFFF) == 1) return i2f(ld64((v & 0xFFFFFFFFFFFF) + 8));
    if (__rt_pxof(v) != 0) return __rt_get(v, "length");
    let lv = __rt_oget(v, "length");
    if ((lv >>> 48) == 0xFFFF) return __rt_getacc(lv, v);
    return lv;
  }
  if (t == 0xFFFE) return i2f(ld64((v & 0xFFFFFFFFFFFF) + 64));
  return 0xFFFA000000000000;
}

function __rt_charAt(v, iv) {
  let p = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let i = __rt_toint(iv);
  if (i < 0 || i >= ld64(p)) return "";
  return __rt_slicestr(p, i, i + 1);
}

function __rt_charCodeAt(v, iv) {
  let p = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let i = __rt_toint(iv);
  if (i < 0 || i >= ld64(p)) return 0x7FF8000000000000;
  return i2f(ld16(p + 8 + i * 2));
}

function __rt_find(h, nd, from) {
  let hl = ld64(h);
  let nl = ld64(nd);
  let i = from;
  if (i < 0) i = 0;
  while (i + nl <= hl) {
    if (nl == 0) return i;
    if ((imp("memcmp", h + 8 + i * 2, nd + 8, nl * 2) & 0xFFFFFFFF) == 0) return i;
    i++;
  }
  return -1;
}

function __rt_indexOf(hv, nv, fv) {
  let from = 0;
  if ((fv >>> 48) != 0xFFFA) from = __rt_toint(fv);
  if ((hv >>> 48) == 0xFFFD) return i2f(__rt_afind(hv, nv, from));
  return i2f(__rt_find(__rt_tostr(hv) & 0xFFFFFFFFFFFF, __rt_tostr(nv) & 0xFFFFFFFFFFFF, from));
}

function __rt_includes(hv, nv, fv) {
  let from = 0;
  if ((hv >>> 48) == 0xFFFD) {
    if ((fv >>> 48) != 0xFFFA) from = __rt_toint(fv);
    return 0xFFF9000000000000 | (__rt_afind(hv, nv, from) >= 0);
  }
  if ((fv >>> 48) != 0xFFFA) from = __rt_toint(fv);
  let r = __rt_find(__rt_tostr(hv) & 0xFFFFFFFFFFFF, __rt_tostr(nv) & 0xFFFFFFFFFFFF, from);
  return 0xFFF9000000000000 | (r >= 0);
}

function __rt_startsWith(hv, nv) {
  let h = __rt_tostr(hv) & 0xFFFFFFFFFFFF;
  let nd = __rt_tostr(nv) & 0xFFFFFFFFFFFF;
  let nl = ld64(nd);
  if (nl > ld64(h)) return 0xFFF9000000000000;
  if (nl == 0) return 0xFFF9000000000001;
  let r = imp("memcmp", h + 8, nd + 8, nl * 2) & 0xFFFFFFFF;
  return 0xFFF9000000000000 | (r == 0);
}

function __rt_endsWith(hv, nv) {
  let h = __rt_tostr(hv) & 0xFFFFFFFFFFFF;
  let nd = __rt_tostr(nv) & 0xFFFFFFFFFFFF;
  let hl = ld64(h);
  let nl = ld64(nd);
  if (nl > hl) return 0xFFF9000000000000;
  if (nl == 0) return 0xFFF9000000000001;
  let r = imp("memcmp", h + 8 + (hl - nl) * 2, nd + 8, nl * 2) & 0xFFFFFFFF;
  return 0xFFF9000000000000 | (r == 0);
}

// índice relativo ao fim (slice) ou limitado a [0, n] (substring)
function __rt_idx(v, n, def, negrel) {
  if ((v >>> 48) == 0xFFFA) return def;
  let i = __rt_toint(v);
  if (i < 0) {
    if (negrel) {
      i = n + i;
      if (i < 0) i = 0;
    } else {
      i = 0;
    }
  }
  if (i > n) i = n;
  return i;
}

function __rt_slice(sv, a, b) {
  if ((sv >>> 48) == 0xFFFD) {
    let sr = __rt_aslice(sv, a, b);
    st64((sr & 0xFFFFFFFFFFFF) + 40, ld64((sv & 0xFFFFFFFFFFFF) + 40));
    return sr;
  }
  let p = __rt_tostr(sv) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  return __rt_slicestr(p, __rt_idx(a, n, 0, 1), __rt_idx(b, n, n, 1));
}

function __rt_substring(sv, a, b) {
  let p = __rt_tostr(sv) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let x = __rt_idx(a, n, 0, 0);
  let y = __rt_idx(b, n, n, 0);
  if (x > y) return __rt_slicestr(p, y, x);
  return __rt_slicestr(p, x, y);
}

function __rt_upper(v) {
  let p = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let r = __rt_newstr(n);
  imp("memcpy", r + 8, p + 8, n * 2);
  imp("CharUpperBuffW", r + 8, n);
  return r | 0xFFFC000000000000;
}

function __rt_lower(v) {
  let p = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let r = __rt_newstr(n);
  imp("memcpy", r + 8, p + 8, n * 2);
  imp("CharLowerBuffW", r + 8, n);
  return r | 0xFFFC000000000000;
}

function __rt_trim(v) {
  let p = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let a = 0;
  while (a < n && ld16(p + 8 + a * 2) <= 32) a++;
  let b = n;
  while (b > a && ld16(p + 8 + (b - 1) * 2) <= 32) b--;
  return __rt_slicestr(p, a, b);
}

function __rt_repeat(v, cv) {
  let p = __rt_tostr(v) & 0xFFFFFFFFFFFF;
  let c = __rt_toint(cv);
  let n = ld64(p);
  if (c <= 0 || n == 0) return "";
  let r = __rt_newstr(n * c);
  let i = 0;
  while (i < c) {
    imp("memcpy", r + 8 + i * n * 2, p + 8, n * 2);
    i++;
  }
  return r | 0xFFFC000000000000;
}

// ---------------------------------------------------------------- funções globais
function __rt_parseInt(sv, rv) {
  let p = __rt_tostr(sv) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let s = p + 8;
  let i = 0;
  while (i < n && ld16(s + i * 2) <= 32) i++;
  let neg = 0;
  if (i < n && ld16(s + i * 2) == 45) {
    neg = 1;
    i++;
  } else {
    if (i < n && ld16(s + i * 2) == 43) i++;
  }
  let radix = 10;
  if ((rv >>> 48) != 0xFFFA) radix = __rt_toint(rv);
  if (radix == 0) radix = 10;
  if (((rv >>> 48) == 0xFFFA || radix == 16) && i + 1 < n && ld16(s + i * 2) == 48) {
    let x = ld16(s + (i + 1) * 2);
    if (x == 120 || x == 88) {
      radix = 16;
      i = i + 2;
    }
  }
  if (radix < 2 || radix > 36) return 0x7FF8000000000000;
  let acc = 0;
  let digits = 0;
  while (i < n) {
    let c = ld16(s + i * 2);
    let d = 99;
    if (c >= 48 && c <= 57) d = c - 48;
    if (c >= 97 && c <= 122) d = c - 87;
    if (c >= 65 && c <= 90) d = c - 55;
    if (d >= radix) break;
    acc = fadd(fmul(acc, i2f(radix)), i2f(d));
    digits++;
    i++;
  }
  if (digits == 0) return 0x7FF8000000000000;
  if (neg) return acc ^ 0x8000000000000000;
  return acc;
}

function __rt_parseFloat(sv) {
  let p = __rt_tostr(sv) & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let s = p + 8;
  let a = 0;
  while (a < n && ld16(s + a * 2) <= 32) a++;
  let len = n - a;
  if (len <= 0 || len > 300) return 0x7FF8000000000000;
  let buf = __rt_scr + 2048;
  imp("memcpy", buf, s + a * 2, len * 2);
  st16(buf + len * 2, 0);
  let d = impd("wcstod", buf, __rt_scr);
  if (ld64(__rt_scr) == buf) return 0x7FF8000000000000;
  return d;
}

function __rt_isNaN(v) {
  let d = __rt_tonum(v);
  return 0xFFF9000000000000 | (!feq(d, d));
}

function __rt_bool(v) {
  return 0xFFF9000000000000 | __rt_truthy(v);
}

// ---------------------------------------------------------------- Math
function __rt_floor(v) { return impd("floor", __rt_tonum(v)); }
function __rt_ceil(v) { return impd("ceil", __rt_tonum(v)); }
function __rt_round(v) { return impd("floor", fadd(__rt_tonum(v), 0x3FE0000000000000)); }
function __rt_trunc(v) {
  let d = __rt_tonum(v);
  if (flt(d, 0)) return impd("ceil", d);
  return impd("floor", d);
}
function __rt_abs(v) { return (__rt_tonum(v) << 1) >>> 1; }
function __rt_sqrt(v) { return impd("sqrt", __rt_tonum(v)); }
function __rt_sin(v) { return impd("sin", __rt_tonum(v)); }
function __rt_cos(v) { return impd("cos", __rt_tonum(v)); }
function __rt_tan(v) { return impd("tan", __rt_tonum(v)); }
function __rt_atan(v) { return impd("atan", __rt_tonum(v)); }
function __rt_atan2(a, b) { return impd("atan2", __rt_tonum(a), __rt_tonum(b)); }
function __rt_exp(v) { return impd("exp", __rt_tonum(v)); }
function __rt_log(v) { return impd("log", __rt_tonum(v)); }

function __rt_max2(a, b) {
  let x = __rt_tonum(a);
  let y = __rt_tonum(b);
  if (!feq(x, x)) return x;
  if (!feq(y, y)) return y;
  if (flt(x, y)) return y;
  return x;
}

function __rt_min2(a, b) {
  let x = __rt_tonum(a);
  let y = __rt_tonum(b);
  if (!feq(x, x)) return x;
  if (!feq(y, y)) return y;
  if (flt(y, x)) return y;
  return x;
}

function __rt_random() {
  let x = __rt_rs;
  x = x ^ (x << 13);
  x = x ^ (x >>> 7);
  x = x ^ (x << 17);
  __rt_rs = x;
  return fmul(i2f(x >>> 11), 0x3CA0000000000000);
}

// ---------------------------------------------------------------- arrays e objetos
// Cabeçalho de 48 bytes: [tipo: 1 = array, 2 = objeto][quantidade][capacidade][ponteiro dos dados][prototipo][construtor]
// (prototipo = objeto ou 0; construtor = valor-funcao usado em "new" ou 0; memoria nova ja vem zerada)
// Array: 8 bytes por elemento. Objeto: 16 bytes por propriedade: [chave (valor string)][valor].
function __rt_newobj(kind, cap) {
  if (cap < 4) cap = 4;
  let slot = 8;
  let hs = 56;
  if (kind == 2) slot = 16;
  // arrays tem uma palavra a mais (+48): objeto com as propriedades nomeadas (index, input, groups de um match de regex)
  // cabecalho e os primeiros cap elementos num bloco so (crescer aloca um bloco novo para os dados)
  let p = __rt_alloc(hs + cap * slot);
  st64(p, kind);
  st64(p + 16, cap);
  st64(p + 24, p + hs);
  return p | 0xFFFD000000000000;
}

function __rt_grow(p, slot) {
  let cap = ld64(p + 16) * 2;
  let nd = __rt_alloc(cap * slot);
  imp("memcpy", nd, ld64(p + 24), ld64(p + 8) * slot);
  st64(p + 24, nd);
  st64(p + 16, cap);
  return 0;
}

function __rt_apush(a, v) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  if (n == ld64(p + 16)) __rt_grow(p, 8);
  st64(ld64(p + 24) + n * 8, v);
  st64(p + 8, n + 1);
  return i2f(n + 1);
}

function __rt_pop(a) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  if (n == 0) return 0xFFFA000000000000;
  st64(p + 8, n - 1);
  return ld64(ld64(p + 24) + (n - 1) * 8);
}

function __rt_shift(a) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  if (n == 0) return 0xFFFA000000000000;
  let d = ld64(p + 24);
  let first = ld64(d);
  let i = 1;
  while (i < n) {
    st64(d + (i - 1) * 8, ld64(d + i * 8));
    i++;
  }
  st64(p + 8, n - 1);
  return first;
}

function __rt_reverse(a) {
  let p = a & 0xFFFFFFFFFFFF;
  let d = ld64(p + 24);
  let i = 0;
  let j = ld64(p + 8) - 1;
  while (i < j) {
    let t = ld64(d + i * 8);
    st64(d + i * 8, ld64(d + j * 8));
    st64(d + j * 8, t);
    i++;
    j--;
  }
  return a;
}

function __rt_afind(a, v, from) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  let i = from;
  if (i < 0) i = 0;
  while (i < n) {
    if (__rt_seq(ld64(d + i * 8), v)) return i;
    i++;
  }
  return -1;
}

function __rt_aslice(a, x, y) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let from = __rt_idx(x, n, 0, 1);
  let to = __rt_idx(y, n, n, 1);
  let r = __rt_newobj(1, to - from);
  while (from < to) {
    __rt_apush(r, ld64(ld64(p + 24) + from * 8));
    from++;
  }
  return r;
}

function __rt_concat2(a, b) {
  if ((a >>> 48) != 0xFFFD) return __rt_cat(__rt_tostr(a), __rt_tostr(b));
  let r = __rt_aslice(a, 0xFFFA000000000000, 0xFFFA000000000000);
  if ((b >>> 48) == 0xFFFD) {
    if (ld64(b & 0xFFFFFFFFFFFF) == 1) {
      let q = b & 0xFFFFFFFFFFFF;
      let i = 0;
      while (i < ld64(q + 8)) {
        __rt_apush(r, ld64(ld64(q + 24) + i * 8));
        i++;
      }
      return r;
    }
  }
  __rt_apush(r, b);
  return r;
}

function __rt_join(a, sepv) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  let sep = ",";
  if ((sepv >>> 48) != 0xFFFA) sep = __rt_tostr(sepv);
  let r = "";
  let i = 0;
  while (i < n) {
    if (i > 0) r = __rt_cat(r, sep);
    let e = ld64(d + i * 8);
    let t = e >>> 48;
    if (t != 0xFFFA && t != 0xFFFB) r = __rt_cat(r, __rt_tostr(e));
    i++;
  }
  return r;
}

function __rt_isArray(v) {
  if ((v >>> 48) != 0xFFFD) return 0xFFF9000000000000;
  let ip = v & 0xFFFFFFFFFFFF;
  if (ld64(ip) == 1 && ld64(ip + 40) == 0) return 0xFFF9000000000001;
  return 0xFFF9000000000000;
}

// ---------------------------------------------------------------- arrays tipados
// um array tipado e um array comum (kind 1) com o codigo do tipo em +40: 1 Int8, 2 Uint8, 3 Uint8Clamped, 4 Int16,
// 5 Uint16, 6 Int32, 7 Uint32, 8 Float32, 9 Float64. Os elementos continuam sendo doubles de 8 bytes, mas toda
// escrita passa por __rt_tacoerce (conversao/arredondamento do tipo).
function __rt_tasize(tt) {
  if (tt <= 3) return 1;
  if (tt <= 5) return 2;
  if (tt <= 8) return 4;
  return 8;
}

function __rt_taname(tt) {
  if (tt == 1) return "Int8Array";
  if (tt == 2) return "Uint8Array";
  if (tt == 3) return "Uint8ClampedArray";
  if (tt == 4) return "Int16Array";
  if (tt == 5) return "Uint16Array";
  if (tt == 6) return "Int32Array";
  if (tt == 7) return "Uint32Array";
  if (tt == 8) return "Float32Array";
  return "Float64Array";
}

// arredonda um double para o float32 mais proximo (empate para par) e devolve de novo como double
function __rt_f32(d) {
  if (!feq(d, d)) return d;
  let e = (d >>> 52) & 2047;
  if (e == 2047) return d;
  if ((d << 1) == 0) return d;
  if (e < 897) {
    let ad = d & 0x7FFFFFFFFFFFFFFF;
    let q = f2i(fadd(fmul(ad, 0x4940000000000000), 0x3FE0000000000000));
    return fmul(i2f(q), 0x36A0000000000000) | (d & 0x8000000000000000);
  }
  let r = d + 268435455 + ((d >>> 29) & 1);
  r = r & 0xFFFFFFFFE0000000;
  if (((r >>> 52) & 2047) > 1150) return (d & 0x8000000000000000) | 0x7FF0000000000000;
  return r;
}

function __rt_tacoerce(tt, v) {
  let d = v;
  if ((v >>> 48) >= 0xFFF9) d = __rt_tonum(v);
  if (tt == 9) return d;
  if (tt == 8) return __rt_f32(d);
  if (!feq(d, d)) return 0;
  if (tt == 3) {
    if (fle(d, 0)) return 0;
    if (flt(0x406FE00000000000, d)) return 0x406FE00000000000;
    let cq = f2i(d);
    let cf = fsub(d, i2f(cq));
    if (flt(0x3FE0000000000000, cf)) cq++;
    else if (feq(cf, 0x3FE0000000000000) && (cq & 1) == 1) cq++;
    return i2f(cq);
  }
  let i = f2i(d);
  let e2 = (d >>> 52) & 2047;
  if (e2 >= 1086) {
    // |d| >= 2^63: f2i satura; o resultado correto e o modulo 2^64 da parte inteira
    i = 0;
    if (e2 < 1139) i = ((d & 0xFFFFFFFFFFFFF) | 0x10000000000000) << (e2 - 1075);
    if ((d >>> 63) == 1) i = 0 - i;
  }
  if (tt == 1) return i2f((i << 56) >> 56);
  if (tt == 2) return i2f(i & 255);
  if (tt == 4) return i2f((i << 48) >> 48);
  if (tt == 5) return i2f(i & 65535);
  if (tt == 6) return i2f((i << 32) >> 32);
  return i2f(i & 0xFFFFFFFF);
}

// novo array tipado de n elementos (zerados)
function __rt_tnew(ttv, nv) {
  let n = f2i(nv);
  let r = __rt_newobj(1, n);
  let p = r & 0xFFFFFFFFFFFF;
  let d = ld64(p + 24);
  let i = 0;
  while (i < n) {
    st64(d + i * 8, 0);
    i++;
  }
  st64(p + 8, n);
  st64(p + 40, f2i(ttv));
  return r;
}

// codigo do tipo (0 = nao e array tipado)
function __rt_tisty(v) {
  if ((v >>> 48) != 0xFFFD) return 0;
  let p = v & 0xFFFFFFFFFFFF;
  if (ld64(p) != 1) return 0;
  return i2f(ld64(p + 40));
}

// Objetos com muitas propriedades ganham um indice de hash (+48): [quantas entradas ja indexadas][tamanho, potencia de 2]
// seguido de slots de 16 bytes [indice da entrada + 1 (0 = vazio)][hash]. Entradas acrescentadas no fim entram no indice
// na proxima busca; quem desloca entradas (delete, chave inteira no meio) zera o ponteiro e o indice e refeito.
function __rt_hash(s) {
  let n = ld64(s);
  let h = 2166136261;
  let i = 0;
  while (i < n) {
    h = (h ^ ld16(s + 8 + i * 2)) * 16777619;
    i++;
  }
  return h ^ (h >>> 29);
}

function __rt_hindex(p, n) {
  let idx = ld64(p + 48);
  let cnt = 0;
  let size = 0;
  if (idx != 0) {
    cnt = ld64(idx);
    size = ld64(idx + 8);
  }
  if (idx == 0 || n * 2 > size) {
    let ns = 32;
    while (ns < n * 4) ns = ns * 2;
    idx = __rt_alloc(16 + ns * 16);
    st64(idx + 8, ns);
    st64(p + 48, idx);
    cnt = 0;
    size = ns;
  }
  if (cnt < n) {
    let d = ld64(p + 24);
    let mask = size - 1;
    while (cnt < n) {
      let h = __rt_hash(ld64(d + cnt * 16) & 0xFFFFFFFFFFFF);
      let s = h & mask;
      while (ld64(idx + 16 + s * 16) != 0) s = (s + 1) & mask;
      st64(idx + 16 + s * 16, cnt + 1);
      st64(idx + 24 + s * 16, h);
      cnt++;
    }
    st64(idx, cnt);
  }
  return idx;
}

function __rt_hfind(p, key, n) {
  let idx = __rt_hindex(p, n);
  let mask = ld64(idx + 8) - 1;
  let d = ld64(p + 24);
  let h = __rt_hash(key);
  let s = h & mask;
  let r = -2;
  while (r == -2) {
    let e = ld64(idx + 16 + s * 16);
    if (e == 0) r = -1;
    else if (ld64(idx + 24 + s * 16) == h) {
      let k = ld64(d + (e - 1) * 16) & 0xFFFFFFFFFFFF;
      if (k == key) r = e - 1;
      else if (__rt_streq(k, key)) r = e - 1;
    }
    s = (s + 1) & mask;
  }
  return r;
}

function __rt_ofind(p, key) {
  let n = ld64(p + 8);
  if (n >= 16 && ld64(p) == 2) return __rt_hfind(p, key, n);
  let d = ld64(p + 24);
  let kl = ld64(key);
  let i = 0;
  while (i < n) {
    let k = ld64(d + i * 16) & 0xFFFFFFFFFFFF;
    if (k == key) return i;
    if (ld64(k) == kl) {
      if (__rt_streq(k, key)) return i;
    }
    i++;
  }
  return -1;
}

function __rt_oget(o, kv) {
  let p = o & 0xFFFFFFFFFFFF;
  let key = kv & 0xFFFFFFFFFFFF;
  while (p != 0) {
    let i = __rt_ofind(p, key);
    if (i >= 0) return ld64(ld64(p + 24) + i * 16 + 8);
    p = ld64(p + 32) & 0xFFFFFFFFFFFF;
  }
  return 0xFFFA000000000000;
}

function __rt_oset(o, kv, v) {
  let p = o & 0xFFFFFFFFFFFF;
  let i = __rt_ofind(p, kv & 0xFFFFFFFFFFFF);
  if (i >= 0) {
    st64(ld64(p + 24) + i * 16 + 8, v);
    return v;
  }
  let n = ld64(p + 8);
  if (n == ld64(p + 16)) __rt_grow(p, 16);
  let d = ld64(p + 24);
  let pos = n;
  let ik = __rt_intkey(kv & 0xFFFFFFFFFFFF);
  if (ik >= 0) {
    // chaves que sao indices inteiros vem primeiro, em ordem crescente (como no JS)
    pos = 0;
    while (pos < n) {
      let ek = __rt_intkey(ld64(d + pos * 16) & 0xFFFFFFFFFFFF);
      if (ek < 0 || ek > ik) break;
      pos++;
    }
    let j = n;
    if (pos < n) st64(p + 48, 0);
    while (j > pos) {
      st64(d + j * 16, ld64(d + (j - 1) * 16));
      st64(d + j * 16 + 8, ld64(d + (j - 1) * 16 + 8));
      j--;
    }
  }
  st64(d + pos * 16, kv);
  st64(d + pos * 16 + 8, v);
  st64(p + 8, n + 1);
  return v;
}

// {[chave]: v}: a chave pode ser numero, texto ou simbolo
// (uma funcao anonima recebe o nome da chave, como no JS)
function __rt_osetk(o, k, v) {
  let key = __rt_tokey(k);
  __rt_namefn(v, key);
  return __rt_oset(o, key, v);
}

function __rt_namefn(f, key) {
  if ((f >>> 48) != 0xFFFE) return 0;
  let fp = f & 0xFFFFFFFFFFFF;
  let nm = ld64(fp + 16);
  if (nm != 0 && ld64(nm & 0xFFFFFFFFFFFF) != 0) return 0;
  if (__rt_ispriv(key) != 0) return 0;
  st64(fp + 16, key);
  return 0;
}

// valor inteiro de uma chave que parece indice de array ("0", "12"), ou -1
function __rt_intkey(p) {
  let n = ld64(p);
  if (n == 0 || n > 10) return -1;
  if (n > 1 && ld16(p + 8) == 48) return -1;
  let v = 0;
  let i = 0;
  while (i < n) {
    let c = ld16(p + 8 + i * 2);
    if (c < 48 || c > 57) return -1;
    v = v * 10 + (c - 48);
    i++;
  }
  if (v >= 4294967295) return -1;
  return v;
}

// Symbol e um objeto da classe __Sym (prelude) com o campo escondido #symkey: um texto unico usado como chave de propriedade
function __rt_issym(v) {
  let p = v & 0xFFFFFFFFFFFF;
  if (ld64(p) != 2) return 0;
  if (__rt_ofind(p, "#symkey" & 0xFFFFFFFFFFFF) >= 0) return 1;
  return 0;
}

// chave de propriedade de um valor: texto; simbolos usam o #symkey
function __rt_tokey(k) {
  if ((k >>> 48) == 0xFFFD && __rt_issym(k) != 0) return __rt_oget(k, "#symkey");
  return __rt_tostr(k);
}

// ---------------------------------------------------------------- Proxy (ver prelude-proxy.ts)
// um proxy e um objeto comum cujo prototipo e um objeto sentinela (__rt_pxproto); o alvo e o handler ficam nas chaves
// escondidas #ptarget e #phandler. As operacoes sobre ele vao para a funcao JS __rt_pxfn(op, proxy, chave, valor):
// 0 get, 1 set, 2 in, 3 delete, 4 chaves, 5 hasOwn, 6 getPrototypeOf, 7 valores, 8 copia simples
let __rt_pxfn = 0;
let __rt_pxproto = 0;

function __rt_regpx(fn, sent) {
  __rt_pxfn = fn;
  __rt_pxproto = sent;
  return 0xFFFA000000000000;
}

function __rt_pxop(op, o, k, v) {
  if ((k >>> 48) < 0xFFF9) k = __rt_tostr(k);
  return callt(__rt_fnptr(__rt_pxfn), 0xFFFA000000000000, op, o, k, v);
}

// v (valor) e um proxy?
function __rt_pxof(v) {
  if (__rt_pxproto == 0) return 0;
  if ((v >>> 48) != 0xFFFD) return 0;
  let p = v & 0xFFFFFFFFFFFF;
  if (ld64(p) != 2) return 0;
  if (ld64(p + 32) == __rt_pxproto) return 1;
  return 0;
}

// o[k]
function __rt_get(o, k) {
  let t = o >>> 48;
  if (t == 0xFFFA || t == 0xFFFB) __rt_readerr(o, k);
  if (t == 0xFFFC) {
    let sp = o & 0xFFFFFFFFFFFF;
    if ((k >>> 48) < 0xFFF9) {
      let i = f2i(k);
      if (feq(i2f(i), k) && i >= 0 && i < ld64(sp)) return __rt_slicestr(sp, i, i + 1);
    } else {
      return __rt_protoget(__rt_tokey(k));
    }
    return 0xFFFA000000000000;
  }
  if (t == 0xFFFD) {
    let p = o & 0xFFFFFFFFFFFF;
    if (ld64(p) == 1) {
      if ((k >>> 48) < 0xFFF9) {
        let i = f2i(k);
        if (feq(i2f(i), k) && i >= 0 && i < ld64(p + 8)) return ld64(ld64(p + 24) + i * 8);
        return 0xFFFA000000000000;
      }
      let ks = __rt_tokey(k);
      let aik = __rt_intkey(ks & 0xFFFFFFFFFFFF);
      if (aik >= 0) {
        if (aik < ld64(p + 8)) return ld64(ld64(p + 24) + aik * 8);
        return 0xFFFA000000000000;
      }
      if (__rt_streq(ks & 0xFFFFFFFFFFFF, "length" & 0xFFFFFFFFFFFF)) return i2f(ld64(p + 8));
      if (ld64(p + 40) != 0) {
        if (__rt_streq(ks & 0xFFFFFFFFFFFF, "byteLength" & 0xFFFFFFFFFFFF)) return i2f(ld64(p + 8) * __rt_tasize(ld64(p + 40)));
        if (__rt_streq(ks & 0xFFFFFFFFFFFF, "BYTES_PER_ELEMENT" & 0xFFFFFFFFFFFF)) return i2f(__rt_tasize(ld64(p + 40)));
      }
      let ex = ld64(p + 48);
      if (ex != 0) {
        let ev = __rt_oget(ex, ks);
        if (ev != 0xFFFA000000000000) return ev;
      }
      return __rt_protoget(ks);
    }
    if (__rt_pxproto != 0) {
      if (ld64(p + 32) == __rt_pxproto) {
        if (__rt_ispriv(__rt_tokey(k)) == 0) return __rt_pxop(i2f(0), o, k, 0xFFFA000000000000);
      }
    }
    let key = __rt_tokey(k);
    let v = __rt_oget(o, key);
    let vt = v >>> 48;
    if (vt == 0xFFFF) return __rt_getacc(v, o);
    if (vt == 0xFFFA) {
      // obj.constructor -> a funcao usada em "new"
      if (__rt_streq(key & 0xFFFFFFFFFFFF, "constructor" & 0xFFFFFFFFFFFF)) {
        let c = ld64(p + 40);
        if (c != 0) return c;
      }
      if (__rt_objproto != 0) return __rt_oget(__rt_objproto, key);
    }
    return v;
  }
  if (t == 0xFFFE) return __rt_fnget(o, k);
  if (t < 0xFFFA && __rt_numproto != 0) return __rt_oget(__rt_numproto, __rt_tokey(k));
  return 0xFFFA000000000000;
}

// o[k] = v
function __rt_set(o, k, v) {
  let ot = o >>> 48;
  if (ot == 0xFFFA || ot == 0xFFFB) {
    let m = __rt_cat(__rt_cat("Cannot set properties of ", __rt_tostr(o)), " (setting '");
    __rt_throwerr("TypeError", __rt_cat(__rt_cat(m, __rt_tostr(k)), "')"));
  }
  if ((o >>> 48) == 0xFFFE) return __rt_fnset(o, k, v);
  if ((o >>> 48) != 0xFFFD) return v;
  let p = o & 0xFFFFFFFFFFFF;
  if (ld64(p) == 1) {
    if ((k >>> 48) < 0xFFF9) {
      let i = f2i(k);
      if (feq(i2f(i), k) && i >= 0) {
        let n = ld64(p + 8);
        if (i < n) {
          let tt = ld64(p + 40);
          if (tt != 0) v = __rt_tacoerce(tt, v);
          st64(ld64(p + 24) + i * 8, v);
          return v;
        }
        if (ld64(p + 40) != 0) return v;
        while (n < i) {
          __rt_apush(o, 0xFFFA000000000000);
          n++;
        }
        __rt_apush(o, v);
      }
    } else if ((k >>> 48) == 0xFFFC && __rt_intkey(k & 0xFFFFFFFFFFFF) >= 0) {
      return __rt_set(o, i2f(__rt_intkey(k & 0xFFFFFFFFFFFF)), v);
    } else if ((k >>> 48) == 0xFFFC) {
      if (__rt_streq(k & 0xFFFFFFFFFFFF, "length" & 0xFFFFFFFFFFFF) != 0) {
        let nn = f2i(v);
        let cnt = ld64(p + 8);
        if (nn >= 0 && nn < cnt) st64(p + 8, nn);
        while (nn > ld64(p + 8) && nn < 4294967296) __rt_apush(o, 0xFFFA000000000000);
      } else {
        let ex = ld64(p + 48);
        if (ex == 0) {
          ex = __rt_newobj(2, 4);
          st64(p + 48, ex);
        }
        __rt_oset(ex, k, v);
      }
    }
    return v;
  }
  if (__rt_pxproto != 0) {
    if (ld64(p + 32) == __rt_pxproto) {
      if (__rt_ispriv(__rt_tokey(k)) == 0) {
        __rt_pxop(i2f(1), o, k, v);
        return v;
      }
    }
  }
  let key = __rt_tokey(k);
  let own = __rt_ofind(p, key & 0xFFFFFFFFFFFF);
  if (own >= 0) {
    let cur = ld64(ld64(p + 24) + own * 16 + 8);
    if ((cur >>> 48) == 0xFFFF) return __rt_setacc(cur, o, v);
  } else {
    let pr = ld64(p + 32);
    if (pr != 0) {
      let cur = __rt_oget(pr, key);
      if ((cur >>> 48) == 0xFFFF) return __rt_setacc(cur, o, v);
    }
  }
  return __rt_oset(o, key, v);
}

// o.nome com cache inline (ver FnGen.icGet): ic e o endereco da celula do ponto de acesso; ao achar a propriedade propria
// comum (nem getter nem undefined) guarda o indice nela para o caminho rapido inline
function __rt_getic(o, k, ic) {
  if ((o >>> 48) == 0xFFFD) {
    let p = o & 0xFFFFFFFFFFFF;
    if (ld64(p) == 2) {
      let i = __rt_ofind(p, k & 0xFFFFFFFFFFFF);
      if (i >= 0) {
        let v = ld64(ld64(p + 24) + i * 16 + 8);
        let t = v >>> 48;
        if (t != 0xFFFF && t != 0xFFFA) {
          st64(ic, i);
          return v;
        }
      }
    }
  }
  return __rt_get(o, k);
}

// acrescenta uma propriedade a um objeto de literal ({a: 1, b: 2}): chave nova, distinta e que nao e indice
function __rt_oapp(o, kv, v) {
  let p = o & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  if (n == ld64(p + 16)) __rt_grow(p, 16);
  let d = ld64(p + 24) + n * 16;
  st64(d, kv);
  st64(d + 8, v);
  st64(p + 8, n + 1);
  return v;
}

// o.nome(...) com cache inline (ver FnGen.icMethod): propriedade propria (ica = indice) ou metodo do prototipo direto
// (ica = valor enorme, icb = indice no prototipo)
function __rt_getmic(o, k, ica, icb) {
  if ((o >>> 48) == 0xFFFD) {
    let p = o & 0xFFFFFFFFFFFF;
    if (ld64(p) == 2) {
      let key = k & 0xFFFFFFFFFFFF;
      let i = __rt_ofind(p, key);
      if (i >= 0) {
        let v = ld64(ld64(p + 24) + i * 16 + 8);
        let t = v >>> 48;
        if (t != 0xFFFF && t != 0xFFFA) {
          st64(ica, i);
          return v;
        }
      } else {
        let pr = ld64(p + 32) & 0xFFFFFFFFFFFF;
        if (pr != 0) {
          if (ld64(pr) == 2) {
            let j = __rt_ofind(pr, key);
            if (j >= 0) {
              let v = ld64(ld64(pr + 24) + j * 16 + 8);
              let t = v >>> 48;
              if (t != 0xFFFF && t != 0xFFFA) {
                st64(ica, 1099511627776);
                st64(icb, j);
                return v;
              }
            }
          }
        }
      }
    }
  }
  return __rt_get(o, k);
}

// o.nome = v com cache inline: atualiza uma propriedade propria que ja existe (e nao e setter)
function __rt_setic(o, k, v, ic) {
  if ((o >>> 48) == 0xFFFD) {
    let p = o & 0xFFFFFFFFFFFF;
    if (ld64(p) == 2) {
      let i = __rt_ofind(p, k & 0xFFFFFFFFFFFF);
      if (i >= 0) {
        let a = ld64(p + 24) + i * 16 + 8;
        if ((ld64(a) >>> 48) != 0xFFFF) {
          st64(a, v);
          st64(ic, i);
          return v;
        }
      } else if (ld64(p + 32) != __rt_pxproto || __rt_pxproto == 0) {
        // propriedade nova: vale se nenhum prototipo tem um setter com esse nome (o primeiro que tiver a chave decide)
        let pr = ld64(p + 32) & 0xFFFFFFFFFFFF;
        let ok = 1;
        while (pr != 0) {
          let j = __rt_ofind(pr, k & 0xFFFFFFFFFFFF);
          if (j >= 0) {
            if ((ld64(ld64(pr + 24) + j * 16 + 8) >>> 48) == 0xFFFF) ok = 0;
            pr = 0;
          } else {
            pr = ld64(pr + 32) & 0xFFFFFFFFFFFF;
          }
        }
        if (ok != 0) {
          let n = ld64(p + 8);
          if (n == ld64(p + 16)) __rt_grow(p, 16);
          let d = ld64(p + 24);
          st64(d + n * 16, k);
          st64(d + n * 16 + 8, v);
          st64(p + 8, n + 1);
          return v;
        }
      }
    }
  }
  return __rt_set(o, k, v);
}

// getters/setters: valor 0xFFFF000000000000 | ptr de [getter][setter] (0 = ausente)
function __rt_getacc(a, thisv) {
  let g = ld64(a & 0xFFFFFFFFFFFF);
  if (g == 0) return 0xFFFA000000000000;
  return callt(__rt_fnptr(g), thisv);
}

function __rt_setacc(a, thisv, v) {
  let s = ld64((a & 0xFFFFFFFFFFFF) + 8);
  if (s != 0) callt(__rt_fnptr(s), thisv, v);
  return v;
}

// define um getter (kind 0) ou setter (kind 1) em um objeto, ou nos estaticos de uma classe
function __rt_defacc(t, k, fn, kind) {
  let o = t;
  if ((t >>> 48) == 0xFFFE) {
    let p = t & 0xFFFFFFFFFFFF;
    let st = ld64(p + 24);
    if (st == 0) {
      st = __rt_newobj(2, 4);
      st64(p + 24, st);
    }
    o = st;
  }
  let kv = __rt_tokey(k);
  let op = o & 0xFFFFFFFFFFFF;
  let i = __rt_ofind(op, kv & 0xFFFFFFFFFFFF);
  let acc = 0;
  if (i >= 0) {
    let cur = ld64(ld64(op + 24) + i * 16 + 8);
    if ((cur >>> 48) == 0xFFFF) acc = cur;
  }
  if (acc == 0) acc = __rt_alloc(16) | 0xFFFF000000000000;
  if (f2i(kind) == 1) st64((acc & 0xFFFFFFFFFFFF) + 8, fn);
  else st64(acc & 0xFFFFFFFFFFFF, fn);
  __rt_oset(o, kv, acc);
  return 0xFFFA000000000000;
}

// membro privado (#nome)?
function __rt_ispriv(key) {
  let p = key & 0xFFFFFFFFFFFF;
  if (ld64(p) == 0) return 0;
  if (ld16(p + 8) == 35) return 1;
  return 0;
}

function __rt_accstr(a) {
  let p = a & 0xFFFFFFFFFFFF;
  if (ld64(p) != 0) {
    if (ld64(p + 8) != 0) return "[Getter/Setter]";
    return "[Getter]";
  }
  return "[Setter]";
}

function __rt_keys(o) {
  if (__rt_pxof(o) != 0) return __rt_pxop(i2f(4), o, 0xFFFA000000000000, 0xFFFA000000000000);
  let r = __rt_newobj(1, 4);
  if ((o >>> 48) != 0xFFFD) return r;
  let p = o & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let i = 0;
  while (i < n) {
    if (ld64(p) == 1) {
      __rt_apush(r, __rt_itoa(i));
    } else {
      let key = ld64(ld64(p + 24) + i * 16);
      if (__rt_ispriv(key) == 0) __rt_apush(r, key);
    }
    i++;
  }
  return r;
}

function __rt_values(o) {
  if (__rt_pxof(o) != 0) return __rt_pxop(i2f(7), o, 0xFFFA000000000000, 0xFFFA000000000000);
  let r = __rt_newobj(1, 4);
  if ((o >>> 48) != 0xFFFD) return r;
  let p = o & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let i = 0;
  while (i < n) {
    if (ld64(p) == 1) {
      __rt_apush(r, ld64(ld64(p + 24) + i * 8));
    } else {
      let key = ld64(ld64(p + 24) + i * 16);
      if (__rt_ispriv(key) == 0) {
        let v = ld64(ld64(p + 24) + i * 16 + 8);
        if ((v >>> 48) == 0xFFFF) v = __rt_getacc(v, o);
        __rt_apush(r, v);
      }
    }
    i++;
  }
  return r;
}

// ---------------------------------------------------------------- iteracao (Symbol.iterator, geradores, Map/Set: ver prelude)
// o prelude registra: Symbol.iterator, __iter (iteravel -> iterador), __arr (iteravel -> array), o objeto
// com os metodos extras de arrays/textos (entries, keys, [Symbol.iterator]...) e a funcao que lista Map/Set para o console.log
let __rt_symiter = 0;
let __rt_iterfn = 0;
let __rt_arrfn = 0;
let __rt_arrproto = 0;
let __rt_mapins = 0;

// metodos escritos em JS (prelude-lib): textos/arrays, numeros, funcoes (call/apply/bind) e objetos (hasOwnProperty)
let __rt_libproto = 0;
let __rt_numproto = 0;
let __rt_libfn = 0;
let __rt_objproto = 0;

function __rt_regproto(lib, num, fn, obj) {
  __rt_libproto = lib;
  __rt_numproto = num;
  __rt_libfn = fn;
  __rt_objproto = obj;
  return 0xFFFA000000000000;
}

// metodo de texto/array que nao e embutido: primeiro os de iteracao (__arrproto), depois os da biblioteca
function __rt_protoget(ks) {
  let v = 0xFFFA000000000000;
  if (__rt_arrproto != 0) v = __rt_oget(__rt_arrproto, ks);
  if (v == 0xFFFA000000000000 && __rt_libproto != 0) v = __rt_oget(__rt_libproto, ks);
  return v;
}

// mantissa (inteiro de ate 53 bits) e expoente binario de um double: x = mantissa * 2^expoente
function __rt_fmant(x) {
  let e = (x >>> 52) & 0x7FF;
  let m = x & 0xFFFFFFFFFFFFF;
  if (e != 0) m = m | 0x10000000000000;
  return i2f(m);
}

function __rt_fexp(x) {
  let e = (x >>> 52) & 0x7FF;
  if (e == 0) e = 1;
  return i2f(e - 1075);
}

function __rt_setproto(o, pv) {
  if ((o >>> 48) != 0xFFFD) return o;
  let t = pv >>> 48;
  let p = o & 0xFFFFFFFFFFFF;
  if (t == 0xFFFD) st64(p + 32, pv);
  else st64(p + 32, 0);
  return o;
}

function __rt_getproto(o) {
  if ((o >>> 48) != 0xFFFD) return 0xFFFB000000000000;
  if (__rt_pxof(o) != 0) return __rt_pxop(i2f(6), o, 0xFFFA000000000000, 0xFFFA000000000000);
  let pr = ld64((o & 0xFFFFFFFFFFFF) + 32);
  if (pr == 0) return 0xFFFB000000000000;
  return pr;
}

// propriedade propria? (objetos, arrays e textos)
function __rt_hasown(o, k) {
  let t = o >>> 48;
  let key = __rt_tokey(k);
  if (t == 0xFFFC) {
    if (__rt_streq(key & 0xFFFFFFFFFFFF, "length" & 0xFFFFFFFFFFFF) != 0) return 0xFFF9000000000001;
    let ik = __rt_intkey(key & 0xFFFFFFFFFFFF);
    if (ik >= 0 && ik < ld64(o & 0xFFFFFFFFFFFF)) return 0xFFF9000000000001;
    return 0xFFF9000000000000;
  }
  if (t != 0xFFFD) return 0xFFF9000000000000;
  if (__rt_pxof(o) != 0) return __rt_pxop(i2f(5), o, k, 0xFFFA000000000000);
  let p = o & 0xFFFFFFFFFFFF;
  if (ld64(p) == 1) {
    if (__rt_streq(key & 0xFFFFFFFFFFFF, "length" & 0xFFFFFFFFFFFF) != 0) return 0xFFF9000000000001;
    let ik = __rt_intkey(key & 0xFFFFFFFFFFFF);
    if (ik >= 0 && ik < ld64(p + 8)) return 0xFFF9000000000001;
    return 0xFFF9000000000000;
  }
  if (__rt_ofind(p, key & 0xFFFFFFFFFFFF) >= 0) return 0xFFF9000000000001;
  return 0xFFF9000000000000;
}

// nomes que todo objeto herda de Object.prototype
function __rt_objinherit(kv) {
  let k = kv & 0xFFFFFFFFFFFF;
  if (__rt_streq(k, "toString" & 0xFFFFFFFFFFFF) != 0) return 1;
  if (__rt_streq(k, "valueOf" & 0xFFFFFFFFFFFF) != 0) return 1;
  if (__rt_streq(k, "hasOwnProperty" & 0xFFFFFFFFFFFF) != 0) return 1;
  if (__rt_streq(k, "constructor" & 0xFFFFFFFFFFFF) != 0) return 1;
  if (__rt_streq(k, "isPrototypeOf" & 0xFFFFFFFFFFFF) != 0) return 1;
  if (__rt_streq(k, "toLocaleString" & 0xFFFFFFFFFFFF) != 0) return 1;
  if (__rt_streq(k, "propertyIsEnumerable" & 0xFFFFFFFFFFFF) != 0) return 1;
  return 0;
}

// k in o
function __rt_in(k, o) {
  let t = o >>> 48;
  if (t != 0xFFFD && t != 0xFFFE) {
    let m = __rt_cat(__rt_cat("Cannot use 'in' operator to search for '", __rt_tostr(k)), "' in ");
    __rt_throwerr("TypeError", __rt_cat(m, __rt_tostr(o)));
  }
  if (t == 0xFFFE) {
    if ((__rt_fnget(o, k) >>> 48) != 0xFFFA) return 0xFFF9000000000001;
    return 0xFFF9000000000000;
  }
  let p = o & 0xFFFFFFFFFFFF;
  if (__rt_pxproto != 0) {
    if (ld64(p + 32) == __rt_pxproto) {
      if (__rt_ispriv(__rt_tokey(k)) == 0) return __rt_pxop(i2f(2), o, k, 0xFFFA000000000000);
    }
  }
  if (ld64(p) == 1) {
    if (__rt_hasown(o, k) != 0xFFF9000000000000) return 0xFFF9000000000001;
    if (__rt_objinherit(__rt_tokey(k)) != 0) return 0xFFF9000000000001;
    return 0xFFF9000000000000;
  }
  let key = __rt_tokey(k) & 0xFFFFFFFFFFFF;
  while (p != 0) {
    if (__rt_ofind(p, key) >= 0) return 0xFFF9000000000001;
    p = ld64(p + 32) & 0xFFFFFFFFFFFF;
  }
  if (__rt_objinherit(key) != 0) return 0xFFF9000000000001;
  return 0xFFF9000000000000;
}

// delete o[k]
function __rt_delete(o, k) {
  let t = o >>> 48;
  if (t == 0xFFFA || t == 0xFFFB) __rt_readerr(o, k);
  if (t != 0xFFFD) return 0xFFF9000000000001;
  let p = o & 0xFFFFFFFFFFFF;
  if (__rt_pxproto != 0) {
    if (ld64(p + 32) == __rt_pxproto) return __rt_pxop(i2f(3), o, k, 0xFFFA000000000000);
  }
  if (ld64(p) == 1) {
    let ik = __rt_intkey(__rt_tokey(k) & 0xFFFFFFFFFFFF);
    if (ik >= 0 && ik < ld64(p + 8)) st64(ld64(p + 24) + ik * 8, 0xFFFA000000000000);
    return 0xFFF9000000000001;
  }
  let i = __rt_ofind(p, __rt_tokey(k) & 0xFFFFFFFFFFFF);
  if (i < 0) return 0xFFF9000000000001;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  while (i + 1 < n) {
    st64(d + i * 16, ld64(d + (i + 1) * 16));
    st64(d + i * 16 + 8, ld64(d + (i + 1) * 16 + 8));
    i++;
  }
  st64(p + 48, 0);
  st64(p + 8, n - 1);
  return 0xFFF9000000000001;
}

// f.call / apply / bind: chama a funcao f com this e os argumentos de um array
function __rt_callfn(f, th, arr) {
  return __rt_callarr(__rt_fnptr(f), th, arr);
}
function __rt_regiter(sym, iterfn, arrfn, proto) {
  __rt_symiter = sym;
  __rt_iterfn = iterfn;
  __rt_arrfn = arrfn;
  __rt_arrproto = proto;
  return 0xFFFA000000000000;
}

// o array de arguments ganha a marca escondida #args (console.log mostra [Arguments] [ ... ])
function __rt_markargs(a) {
  __rt_set(a, "#args", 0xFFF9000000000001);
  return a;
}

// kind 0: lista as entradas de Map/Set; kind 1: texto de uma Date (console.log)
let __rt_dateins = 0;
let __rt_rxins = 0; // kind 2: texto de uma RegExp (/abc/g)
function __rt_regins(fn, kind) {
  if (kind == 0) __rt_mapins = fn;
  else if (f2i(kind) == 1) __rt_dateins = fn;
  else __rt_rxins = fn;
  return 0xFFFA000000000000;
}

// String.fromCharCode(c)
function __rt_fromcc(c) {
  let p = __rt_newstr(1);
  st16(p + 8, __rt_toint(c) & 0xFFFF);
  return p | 0xFFFC000000000000;
}

// texto entre aspas no formato JSON (JSON.stringify)
function __rt_jquote(v) {
  let p = v & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let len = 2;
  let i = 0;
  while (i < n) {
    let c = ld16(p + 8 + i * 2);
    if (c == 34 || c == 92 || c == 8 || c == 12 || c == 10 || c == 13 || c == 9) len = len + 2;
    else if (c < 32) len = len + 6;
    else len = len + 1;
    i++;
  }
  let r = __rt_newstr(len);
  let o = r + 8;
  st16(o, 34);
  o = o + 2;
  i = 0;
  while (i < n) {
    let c = ld16(p + 8 + i * 2);
    let e = 0;
    if (c == 34) e = 34;
    else if (c == 92) e = 92;
    else if (c == 8) e = 98;
    else if (c == 12) e = 102;
    else if (c == 10) e = 110;
    else if (c == 13) e = 114;
    else if (c == 9) e = 116;
    if (e != 0) {
      st16(o, 92);
      st16(o + 2, e);
      o = o + 4;
    } else if (c < 32) {
      st16(o, 92);
      st16(o + 2, 117);
      st16(o + 4, 48);
      st16(o + 6, 48);
      let hi = c >> 4;
      let lo = c & 15;
      if (hi < 10) st16(o + 8, 48 + hi);
      else st16(o + 8, 87 + hi);
      if (lo < 10) st16(o + 10, 48 + lo);
      else st16(o + 10, 87 + lo);
      o = o + 12;
    } else {
      st16(o, c);
      o = o + 2;
    }
    i++;
  }
  st16(o, 34);
  return r | 0xFFFC000000000000;
}

// SameValueZero (Map/Set): como ===, mas NaN e igual a NaN
function __rt_same0(a, b) {
  let r = 0;
  if ((a >>> 48) < 0xFFF9 && (b >>> 48) < 0xFFF9) {
    if (feq(a, b)) r = 1;
    else if (!feq(a, a) && !feq(b, b)) r = 1;
  } else {
    r = __rt_seq(a, b);
  }
  return 0xFFF9000000000000 | r;
}

// hash de uma chave de Map/Set (numero inteiro de 30 bits, como double): numeros e textos por valor, o resto por identidade
function __rt_hashkey(v) {
  let t = v >>> 48;
  let h = v;
  if (t < 0xFFF9) {
    if (!feq(v, v)) h = 0x7FF8000000000000;
    else if ((v << 1) == 0) h = 0;
  } else if (t == 0xFFFC) {
    let p = v & 0xFFFFFFFFFFFF;
    let n = ld64(p);
    h = 0xCBF29CE484222325;
    let i = 0;
    while (i < n) {
      h = (h ^ ld16(p + 8 + i * 2)) * 0x100000001B3;
      i++;
    }
  }
  h = h ^ (h >>> 33);
  h = h * 0xFF51AFD7ED558CCD;
  h = h ^ (h >>> 33);
  h = h * 0xC4CEB9FE1A85EC53;
  h = h ^ (h >>> 33);
  return i2f(h & 0x3FFFFFFF);
}

// for (x of v): null para arrays e textos (percorridos por indice); senao o iterador de v
function __rt_iterof(v) {
  let t = v >>> 48;
  if (t == 0xFFFC) return 0xFFFB000000000000;
  if (t == 0xFFFD && ld64(v & 0xFFFFFFFFFFFF) == 1) return 0xFFFB000000000000;
  if (__rt_iterfn == 0) return __rt_throwerr("TypeError", __rt_iterdesc(v));
  return callt(__rt_fnptr(__rt_iterfn), 0xFFFA000000000000, v);
}

// saida antecipada de um for...of: chama it.return() se o iterador tiver
function __rt_iterclose(it) {
  if ((it >>> 48) != 0xFFFD) return 0xFFFA000000000000;
  let f = __rt_get(it, "return");
  if ((f >>> 48) != 0xFFFE) return 0xFFFA000000000000;
  return callt(__rt_fnptr(f), it);
}

// [a, b] = v: arrays e textos como estao; outros iteraveis viram array
function __rt_toarr(v) {
  let t = v >>> 48;
  if (t == 0xFFFC) return v;
  if (t == 0xFFFD && ld64(v & 0xFFFFFFFFFFFF) == 1) return v;
  if (__rt_arrfn == 0 || t == 0xFFFA || t == 0xFFFB) return __rt_throwerr("TypeError", __rt_iterdesc(v));
  return callt(__rt_fnptr(__rt_arrfn), 0xFFFA000000000000, v);
}

// [a, b] = v: como toarr, mas um iteravel generico so e consumido ate n elementos
// (n < 0 = todos, quando ha resto); se sobrar iterador, chama it.return()
function __rt_toarrn(v, n) {
  let t = v >>> 48;
  if (t == 0xFFFC) return v;
  if (t == 0xFFFD && ld64(v & 0xFFFFFFFFFFFF) == 1) return v;
  let k = f2i(n);
  if (k < 0) return __rt_toarr(v);
  if (t == 0xFFFA || t == 0xFFFB) return __rt_throwerr("TypeError", __rt_iterdesc(v));
  let it = __rt_iterof(v);
  let r = __rt_newobj(1, 4);
  let nx = __rt_get(it, "next");
  let cnt = 0;
  while (cnt < k) {
    let res = callt(__rt_fnptr(nx), it);
    if (__rt_truthy(__rt_get(res, "done")) != 0) return r;
    __rt_apush(r, __rt_get(res, "value"));
    cnt++;
  }
  __rt_iterclose(it);
  return r;
}

// ---------------------------------------------------------------- espalhamento, resto e desestruturacao
// argumento i de um array de argumentos (undefined se faltar ou se nao for array)
function __rt_argat(a, i) {
  if ((a >>> 48) != 0xFFFD) return 0xFFFA000000000000;
  let p = a & 0xFFFFFFFFFFFF;
  if (ld64(p) != 1) return 0xFFFA000000000000;
  if (i >= ld64(p + 8)) return 0xFFFA000000000000;
  return ld64(ld64(p + 24) + i * 8);
}

// novo array com os elementos de a a partir do indice i
function __rt_restfrom(a, i) {
  let r = __rt_newobj(1, 4);
  if ((a >>> 48) != 0xFFFD) return r;
  let p = a & 0xFFFFFFFFFFFF;
  if (ld64(p) != 1) return r;
  let n = ld64(p + 8);
  while (i < n) {
    __rt_apush(r, ld64(ld64(p + 24) + i * 8));
    i++;
  }
  return r;
}

function __rt_restarr(a, iv) {
  return __rt_restfrom(a, __rt_toint(iv));
}

// fp(this, ...args): funcao com entrada por array recebe o array; as demais recebem ate 4 argumentos
function __rt_callarr(fp, th, arr) {
  if (ld64(fp + 56) != 0) return callraw(fp, th, arr);
  return callraw(fp, th, __rt_argat(arr, 0), __rt_argat(arr, 1), __rt_argat(arr, 2), __rt_argat(arr, 3));
}

function __rt_iterdesc(v) {
  let t = v >>> 48;
  if (t == 0xFFFA || t == 0xFFFB) return __rt_cat(__rt_tostr(v), " is not iterable (cannot read property Symbol(Symbol.iterator))");
  if (t < 0xFFF9) return __rt_cat(__rt_cat("number ", __rt_tostr(v)), " is not iterable (cannot read property Symbol(Symbol.iterator))");
  return "object is not iterable (cannot read property Symbol(Symbol.iterator))";
}

// [...v] / f(...v): empurra os elementos de v (array ou texto) em a
function __rt_apushall(a, v) {
  let t = v >>> 48;
  if (t == 0xFFFD) {
    let p = v & 0xFFFFFFFFFFFF;
    if (ld64(p) == 1) {
      let n = ld64(p + 8);
      let i = 0;
      while (i < n) {
        __rt_apush(a, ld64(ld64(p + 24) + i * 8));
        i++;
      }
      return i2f(ld64((a & 0xFFFFFFFFFFFF) + 8));
    }
  }
  if (t == 0xFFFC) {
    let sp = v & 0xFFFFFFFFFFFF;
    let n = ld64(sp);
    let i = 0;
    while (i < n) {
      __rt_apush(a, __rt_slicestr(sp, i, i + 1));
      i++;
    }
    return i2f(ld64((a & 0xFFFFFFFFFFFF) + 8));
  }
  if (t == 0xFFFD && __rt_arrfn != 0) return __rt_apushall(a, __rt_toarr(v));
  return __rt_throwerr("TypeError", __rt_iterdesc(v));
}

// a chave (valor) esta na lista de chaves ja usadas (array de valores)? used = 0: nenhuma
function __rt_inused(used, key) {
  if (used == 0) return 0;
  let p = used & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  let kp = key & 0xFFFFFFFFFFFF;
  let i = 0;
  while (i < n) {
    let u = __rt_tostr(ld64(d + i * 8));
    if (__rt_streq(u & 0xFFFFFFFFFFFF, kp) != 0) return 1;
    i++;
  }
  return 0;
}

// copia as propriedades proprias de s para o objeto t (menos as de "used")
function __rt_copyprops(t, s, used) {
  if (__rt_pxof(s) != 0) s = __rt_pxop(i2f(8), s, 0xFFFA000000000000, 0xFFFA000000000000);
  let ty = s >>> 48;
  if (ty == 0xFFFC) {
    let sp = s & 0xFFFFFFFFFFFF;
    let n = ld64(sp);
    let i = 0;
    while (i < n) {
      __rt_oset(t, __rt_itoa(i), __rt_slicestr(sp, i, i + 1));
      i++;
    }
    return t;
  }
  if (ty != 0xFFFD) return t;
  let p = s & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  let isarr = ld64(p);
  let i = 0;
  while (i < n) {
    if (isarr == 1) {
      let k = __rt_itoa(i);
      if (__rt_inused(used, k) == 0) __rt_oset(t, k, ld64(d + i * 8));
    } else {
      let key = ld64(d + i * 16);
      if (__rt_ispriv(key) == 0 && __rt_inused(used, key) == 0) {
        let v = ld64(d + i * 16 + 8);
        if ((v >>> 48) == 0xFFFF) v = __rt_getacc(v, s);
        __rt_oset(t, key, v);
      }
    }
    i++;
  }
  return t;
}

// Object.assign / { ...s }
function __rt_assign(t, s) {
  return __rt_copyprops(t, s, 0);
}

// const { a, ...resto } = o
function __rt_objrest(o, used) {
  let t = o >>> 48;
  if (t == 0xFFFA || t == 0xFFFB) __rt_readerr(o, "rest");
  return __rt_copyprops(__rt_newobj(2, 4), o, used);
}

function __rt_entries(o) {
  if (__rt_pxof(o) != 0) o = __rt_pxop(i2f(8), o, 0xFFFA000000000000, 0xFFFA000000000000);
  let r = __rt_newobj(1, 4);
  if ((o >>> 48) != 0xFFFD) return r;
  let p = o & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  let isarr = ld64(p);
  let i = 0;
  while (i < n) {
    let pair = __rt_newobj(1, 2);
    if (isarr == 1) {
      __rt_apush(pair, __rt_itoa(i));
      __rt_apush(pair, ld64(d + i * 8));
      __rt_apush(r, pair);
    } else {
      let key = ld64(d + i * 16);
      if (__rt_ispriv(key) == 0) {
        let v = ld64(d + i * 16 + 8);
        if ((v >>> 48) == 0xFFFF) v = __rt_getacc(v, o);
        __rt_apush(pair, key);
        __rt_apush(pair, v);
        __rt_apush(r, pair);
      }
    }
    i++;
  }
  return r;
}

// console.log(...args) e Math.min/max(...args) com um array de argumentos
function __rt_logjoin(a) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  if (n == 0) return "";
  let s = __rt_fmt(ld64(d));
  let i = 1;
  while (i < n) {
    s = __rt_catsp(s, __rt_fmt(ld64(d + i * 8)));
    i++;
  }
  return s;
}

function __rt_logarr(a) {
  __rt_print(__rt_logjoin(a));
  return 0xFFFA000000000000;
}

// console.error / console.warn: o mesmo formato, em stderr
function __rt_logerr(a) {
  __rt_write(__rt_logjoin(a), 0xFFFFFFF4);
  return 0xFFFA000000000000;
}

function __rt_mmarr(a, kind) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  if (n == 0) {
    if (kind == 1) return 0xFFF0000000000000;
    return 0x7FF0000000000000;
  }
  let d = ld64(p + 24);
  let r = __rt_tonum(ld64(d));
  let i = 1;
  while (i < n) {
    if (kind == 1) r = __rt_max2(r, ld64(d + i * 8));
    else r = __rt_min2(r, ld64(d + i * 8));
    i++;
  }
  return r;
}
// ---------------------------------------------------------------- funcoes (closures)
// Valor funcao: 0xFFFE000000000000 | ponteiro de [codigo][ambiente][nome (string ou 0)][estaticos][prototipo][pai][e classe][flags: 1 = recebe os argumentos num array]
// Convencao de chamada de uma closure: argumentos em rcx, rdx, r8, r9; ambiente em r10; this em r11.
function __rt_mkfn(code, env, name, flags) {
  let p = __rt_alloc(72);
  st64(p + 56, flags & 255);
  st64(p + 64, flags >> 8);
  st64(p, code);
  st64(p + 8, env);
  st64(p + 16, name);
  return p | 0xFFFE000000000000;
}

function __rt_fnptr(v) {
  if ((v >>> 48) != 0xFFFE) __rt_throwerr("TypeError", "valor nao e uma funcao");
  return v & 0xFFFFFFFFFFFF;
}

// chamada de desc(...): erro como o do Node ("x is not a function")
function __rt_fnptrn(v, desc) {
  if ((v >>> 48) != 0xFFFE) __rt_throwerr("TypeError", __rt_cat(desc, " is not a function"));
  return v & 0xFFFFFFFFFFFF;
}

// funcao guardada como propriedade de um objeto (inclusive herdada) ou membro estatico de uma classe (ou 0)
function __rt_userfn(o, name) {
  let t = o >>> 48;
  if (t == 0xFFFA || t == 0xFFFB) __rt_readerr(o, name);
  let v = 0xFFFA000000000000;
  if (t == 0xFFFD) {
    if (ld64(o & 0xFFFFFFFFFFFF) != 2) return 0;
    v = __rt_oget(o, name);
  } else {
    if (t != 0xFFFE) return 0;
    v = __rt_fnget(o, name);
  }
  if ((v >>> 48) == 0xFFFE) return v;
  return 0;
}

// objeto "prototype" de uma funcao/classe (criado sob demanda, encadeado ao do pai)
function __rt_fnproto(f) {
  let p = f & 0xFFFFFFFFFFFF;
  let pr = ld64(p + 32);
  if (pr == 0) {
    pr = __rt_newobj(2, 4);
    st64(p + 32, pr);
    let par = ld64(p + 40);
    if (par != 0) st64((pr & 0xFFFFFFFFFFFF) + 32, __rt_fnproto(par));
  }
  return pr;
}

// valor cru de um membro estatico (procura nas classes pai tambem) ou undefined
function __rt_fnlookup(f, kp) {
  let p = f & 0xFFFFFFFFFFFF;
  while (p != 0) {
    let st = ld64(p + 24);
    if (st != 0) {
      let sp = st & 0xFFFFFFFFFFFF;
      let i = __rt_ofind(sp, kp);
      if (i >= 0) return ld64(ld64(sp + 24) + i * 16 + 8);
    }
    p = ld64(p + 40) & 0xFFFFFFFFFFFF;
  }
  return 0xFFFA000000000000;
}

// F.nome: prototype, name ou membro estatico (herdado de classes pai)
function __rt_fnget(f, k) {
  let kp = __rt_tokey(k) & 0xFFFFFFFFFFFF;
  if (__rt_streq(kp, "prototype" & 0xFFFFFFFFFFFF)) return __rt_fnproto(f);
  if (__rt_streq(kp, "length" & 0xFFFFFFFFFFFF)) return i2f(ld64((f & 0xFFFFFFFFFFFF) + 64));
  if (__rt_streq(kp, "name" & 0xFFFFFFFFFFFF)) {
    let nm = ld64((f & 0xFFFFFFFFFFFF) + 16);
    if (nm == 0) return "";
    return nm;
  }
  let v = __rt_fnlookup(f, kp);
  if ((v >>> 48) == 0xFFFF) return __rt_getacc(v, f);
  if (v == 0xFFFA000000000000 && __rt_libfn != 0) return __rt_oget(__rt_libfn, __rt_tokey(k));
  return v;
}

function __rt_fnset(f, k, v) {
  let key = __rt_tokey(k);
  let cur = __rt_fnlookup(f, key & 0xFFFFFFFFFFFF);
  if ((cur >>> 48) == 0xFFFF) return __rt_setacc(cur, f, v);
  let p = f & 0xFFFFFFFFFFFF;
  let st = ld64(p + 24);
  if (st == 0) {
    st = __rt_newobj(2, 4);
    st64(p + 24, st);
  }
  __rt_oset(st, key, v);
  return v;
}
// new F(): objeto vazio ligado ao prototipo de F
function __rt_newinst(f) {
  __rt_fnptr(f);
  let o = __rt_newobj(2, 4);
  let p = o & 0xFFFFFFFFFFFF;
  st64(p + 32, __rt_fnproto(f));
  st64(p + 40, f);
  return o;
}

// class: marca a funcao como classe e liga ao pai (extends)
function __rt_mkclass(f, parent) {
  let p = f & 0xFFFFFFFFFFFF;
  st64(p + 48, 1);
  let t = parent >>> 48;
  if (t == 0xFFFE) st64(p + 40, parent);
  else if (t != 0xFFFB) __rt_throwerr("TypeError", "Class extends value is not a constructor or null");
  return f;
}

function __rt_defmethod(f, k, v) {
  let key = __rt_tokey(k);
  __rt_namefn(v, key);
  __rt_oset(__rt_fnproto(f), key, v);
  return v;
}

function __rt_defstatic(f, k, v) {
  return __rt_fnset(f, k, v);
}

function __rt_instanceof(o, f) {
  if ((f >>> 48) != 0xFFFE) __rt_throwerr("TypeError", "Right-hand side of 'instanceof' is not callable");
  if ((o >>> 48) != 0xFFFD) return 0xFFF9000000000000;
  if (__rt_pxof(o) != 0) o = __rt_oget(o, "#ptarget");
  if ((o >>> 48) != 0xFFFD) return 0xFFF9000000000000;
  let target = __rt_fnproto(f);
  let cur = ld64((o & 0xFFFFFFFFFFFF) + 32);
  while (cur != 0) {
    if (cur == target) return 0xFFF9000000000001;
    cur = ld64((cur & 0xFFFFFFFFFFFF) + 32);
  }
  return 0xFFF9000000000000;
}

// nome da funcao como string ("" se anonima)
function __rt_fnname(f) {
  let nm = ld64((f & 0xFFFFFFFFFFFF) + 16);
  if (nm == 0) return "";
  return nm;
}
// resultado de "new F()": o objeto retornado, se houver, senao o objeto criado
function __rt_ctorresult(res, obj) {
  if ((res >>> 48) == 0xFFFD) return res;
  return obj;
}

function __rt_fatal(msg) {
  __rt_write(msg, 0xFFFFFFF4);
  imp("ExitProcess", 1);
  return 0;
}

// ---------------------------------------------------------------- corrotinas, relogio
// Corrotina = pilha propria (256 KB, VirtualAlloc) com um cabecalho no inicio:
//   +0 rsp salvo  +8 quem a retomou  +16 cadeia de handlers (try) salva  +24 estado (0 suspensa, 1 rodando, 2 pronta)
//   +32 funcao (valor)  +48 proxima da lista de todas  +56 proxima da lista livre
// swapctx(de, para) troca de pilha. O contexto principal tem o mesmo formato (sem pilha propria).
let __rt_cur = 0;
let __rt_mainctx = 0;
let __rt_cos = 0;
let __rt_cofree = 0;

function __rt_coinit() {
  __rt_mainctx = imp("VirtualAlloc", 0, 4096, 12288, 4);
  st64(__rt_mainctx + 64, 0);
  __rt_cur = __rt_mainctx;
  return 0;
}

function __rt_cogetstack() {
  let co = __rt_cofree;
  if (co != 0) {
    __rt_cofree = ld64(co + 56);
    return co;
  }
  // cada pilha nova conta como alocacao, para o coletor devolver as abandonadas a tempo
  __rt_since = __rt_since + (__rt_gcmin >> 6);
  if (__rt_since > __rt_gcat) __rt_gc();
  co = imp("VirtualAlloc", 0, 262144, 12288, 4);
  if (co == 0) __rt_oom();
  st64(co + 48, __rt_cos);
  __rt_cos = co;
  return co;
}

function __rt_coentry() {
  let co = __rt_cur;
  callp(__rt_fnptr(ld64(co + 32)));
  st64(co + 32, 0);
  st64(co + 24, 2);
  let to = ld64(co + 8);
  __rt_eh = ld64(to + 16);
  __rt_cur = to;
  swapctx(co, to);
  return 0;
}

// entra na corrotina co ate ela suspender (coyield) ou terminar
function __rt_coswitch(co) {
  let from = __rt_cur;
  st64(co + 8, from);
  st64(from + 16, __rt_eh);
  __rt_eh = ld64(co + 16);
  __rt_cur = co;
  st64(co + 24, 1);
  swapctx(from, co);
  if (ld64(co + 24) == 2) {
    let hd = ld64(co + 40);
    if (hd != 0) {
      st64(hd, 0);
      st64(co + 40, 0);
    }
    st64(co + 56, __rt_cofree);
    __rt_cofree = co;
  }
  return 0;
}

// roda fn numa corrotina nova; volta quando ela suspender ou terminar
function __rt_cospawn(fn) {
  let co = __rt_cogetstack();
  let top = co + 262144;
  st64(co + 16, 0);
  st64(co + 32, fn);
  // ao "retornar" para coentry, rsp deve valer 8 (mod 16), como numa chamada normal
  st64(top - 16, codeaddr(__rt_coentry));
  st64(top - 24, 0);
  st64(co, top - 24);
  __rt_coswitch(co);
  return 0xFFFA000000000000;
}

// suspende a corrotina atual e volta a quem a retomou
function __rt_coyield() {
  let co = __rt_cur;
  let to = ld64(co + 8);
  st64(co + 16, __rt_eh);
  __rt_eh = ld64(to + 16);
  __rt_cur = to;
  st64(co + 24, 0);
  swapctx(co, to);
  return 0xFFFA000000000000;
}

function __rt_coresume(h) {
  let co = ld64(h & 0xFFFFFFFFFFFF);
  if (co != 0) __rt_coswitch(co);
  return 0xFFFA000000000000;
}

// identificador (numero) da corrotina atual; undefined no programa principal
function __rt_cocur() {
  if (__rt_cur == __rt_mainctx) return 0xFFFA000000000000;
  // o identificador e um objeto no heap apontando para a corrotina; o coletor o usa para saber se ela ainda e alcancavel
  let co = __rt_cur;
  let hd = ld64(co + 40);
  if (hd == 0) {
    hd = __rt_alloc(8);
    st64(hd, co);
    st64(co + 40, hd);
  }
  return hd | 0xFFFD000000000000;
}

// milissegundos (monotonico)
function __rt_now() {
  imp("QueryPerformanceFrequency", __rt_scr);
  imp("QueryPerformanceCounter", __rt_scr + 8);
  let f = ld64(__rt_scr);
  let c = ld64(__rt_scr + 8);
  return fdiv(i2f(c * 1000), i2f(f));
}

// minutos a leste de UTC (fuso local, com horario de verao) no instante ms
function __rt_tzoff(msv) {
  let scr = __rt_scr + 4096;
  if (feq(msv, msv)) {
    let ms = f2i(msv);
    if (ms >= -11644473600000 && ms < 800000000000000) {
      let ft = ms * 10000 + 116444736000000000;
      st64(scr, ft);
      if (imp("FileTimeToSystemTime", scr, scr + 16) != 0) {
        if (imp("SystemTimeToTzSpecificLocalTime", 0, scr + 16, scr + 32) != 0) {
          if (imp("SystemTimeToFileTime", scr + 32, scr + 48) != 0) {
            return i2f((ld64(scr + 48) - ft) / 600000000);
          }
        }
      }
    }
  }
  let id = imp("GetTimeZoneInformation", scr + 64);
  let b = (ld32(scr + 64) << 32) >> 32;
  let extra = 0;
  if (id == 1) extra = (ld32(scr + 148) << 32) >> 32;
  if (id == 2) extra = (ld32(scr + 232) << 32) >> 32;
  return i2f(0 - (b + extra));
}

// nome do fuso (do Windows) no instante ms
function __rt_tzname(msv) {
  let scr = __rt_scr + 4096;
  imp("GetTimeZoneInformation", scr + 64);
  let b = (ld32(scr + 64) << 32) >> 32;
  let sb = (ld32(scr + 148) << 32) >> 32;
  let at = scr + 68;
  if (f2i(__rt_tzoff(msv)) != 0 - (b + sb)) at = scr + 152;
  let n = 0;
  while (n < 32 && ld16(at + n * 2) != 0) n++;
  let r = __rt_newstr(n);
  imp("memcpy", r + 8, at, n * 2);
  return r | 0xFFFC000000000000;
}

// idioma do usuario ("pt-BR")
function __rt_locale() {
  let buf = __rt_scr + 8192;
  let n = imp("GetUserDefaultLocaleName", buf, 85);
  if (n <= 1) return "en-US";
  let r = __rt_newstr(n - 1);
  imp("memcpy", r + 8, buf, (n - 1) * 2);
  return r | 0xFFFC000000000000;
}

// Date.now(): milissegundos desde 1970
function __rt_datenow() {
  imp("GetSystemTimeAsFileTime", __rt_scr);
  return i2f((ld64(__rt_scr) - 116444736000000000) / 10000);
}

function __rt_sleep(v) {
  let ms = __rt_toint(v);
  if (ms > 0) imp("Sleep", ms);
  return 0xFFFA000000000000;
}

// milissegundos ate o proximo evento (valor do __step), como inteiro cru; -1 = nenhum
function __rt_delayms(v) {
  let d = __rt_tonum(v);
  if (flt(d, 0)) return -1;
  let ms = f2i(d);
  if (ms < 1) ms = 1;
  return ms;
}
// ---------------------------------------------------------------- excecoes
// Cada "try" guarda um registro no frame da funcao: [anterior][rsp][rbp][endereco do catch];
// __rt_eh aponta para o registro mais interno. throw restaura rsp/rbp e salta para o catch.
function __rt_throw(v) {
  __rt_exc = v;
  let h = __rt_eh;
  if (h == 0) __rt_uncaught(v);
  __rt_eh = ld64(h);
  throwto(h);
  return 0;
}

function __rt_uncaught(v) {
  __rt_write(__rt_cat("Uncaught ", __rt_inspect(v, 0)), 0xFFFFFFF4);
  imp("ExitProcess", 1);
  return 0;
}

// as classes Error/TypeError/... sao definidas em JS (prelude); aqui guardamos uma referencia a elas
function __rt_regerr(name, ctor) {
  if (__rt_errs == 0) __rt_errs = __rt_newobj(2, 8);
  __rt_oset(__rt_errs, name, ctor);
  if (__rt_streq(name & 0xFFFFFFFFFFFF, "Error" & 0xFFFFFFFFFFFF)) __rt_errbase = ctor;
  return 0xFFFA000000000000;
}

function __rt_mkerr(name, msg) {
  let ctor = 0xFFFA000000000000;
  if (__rt_errs != 0) ctor = __rt_oget(__rt_errs, name);
  if ((ctor >>> 48) == 0xFFFE) {
    let o = __rt_newinst(ctor);
    __rt_oset(o, "message", msg);
    return o;
  }
  let o = __rt_newobj(2, 4);
  __rt_oset(o, "name", name);
  __rt_oset(o, "message", msg);
  return o;
}

function __rt_throwerr(name, msg) {
  return __rt_throw(__rt_mkerr(name, msg));
}

// texto de um erro: "Nome: mensagem" (como o Node, que acrescenta as linhas da pilha)
function __rt_errstr(v) {
  let nm = __rt_tostr(__rt_get(v, "name"));
  let msg = __rt_tostr(__rt_get(v, "message"));
  let s = nm;
  if (ld64(msg & 0xFFFFFFFFFFFF) != 0) s = __rt_cat(__rt_cat(nm, ": "), msg);
  return __rt_cat(s, "\n    at <anonymous>");
}

function __rt_readerr(v, k) {
  let m = __rt_cat(__rt_cat("Cannot read properties of ", __rt_tostr(v)), " (reading '");
  return __rt_throwerr("TypeError", __rt_cat(__rt_cat(m, __rt_tostr(k)), "')"));
}
// ---------------------------------------------------------------- callbacks de arrays
function __rt_forEach(a, f) {
  let fp = __rt_fnptr(f);
  let p = a & 0xFFFFFFFFFFFF;
  let i = 0;
  while (i < ld64(p + 8)) {
    callp(fp, ld64(ld64(p + 24) + i * 8), i2f(i), a);
    i++;
  }
  return 0xFFFA000000000000;
}

function __rt_map(a, f) {
  let fp = __rt_fnptr(f);
  let p = a & 0xFFFFFFFFFFFF;
  let r = __rt_newobj(1, ld64(p + 8));
  let tt = ld64(p + 40);
  let i = 0;
  while (i < ld64(p + 8)) {
    let mv = callp(fp, ld64(ld64(p + 24) + i * 8), i2f(i), a);
    if (tt != 0) mv = __rt_tacoerce(tt, mv);
    __rt_apush(r, mv);
    i++;
  }
  st64((r & 0xFFFFFFFFFFFF) + 40, tt);
  return r;
}

function __rt_filter(a, f) {
  let fp = __rt_fnptr(f);
  let p = a & 0xFFFFFFFFFFFF;
  let r = __rt_newobj(1, 4);
  let i = 0;
  while (i < ld64(p + 8)) {
    let e = ld64(ld64(p + 24) + i * 8);
    if (__rt_truthy(callp(fp, e, i2f(i), a))) __rt_apush(r, e);
    i++;
  }
  st64((r & 0xFFFFFFFFFFFF) + 40, ld64(p + 40));
  return r;
}

function __rt_reduce(a, f, init) {
  let fp = __rt_fnptr(f);
  let p = a & 0xFFFFFFFFFFFF;
  let i = 0;
  let acc = init;
  if ((init >>> 48) == 0xFFFA) {
    if (ld64(p + 8) == 0) __rt_throwerr("TypeError", "Reduce of empty array with no initial value");
    acc = ld64(ld64(p + 24));
    i = 1;
  }
  while (i < ld64(p + 8)) {
    acc = callp(fp, acc, ld64(ld64(p + 24) + i * 8), i2f(i), a);
    i++;
  }
  return acc;
}

// indice do primeiro elemento para o qual a funcao devolve truthy, ou -1
function __rt_firstidx(a, f) {
  let fp = __rt_fnptr(f);
  let p = a & 0xFFFFFFFFFFFF;
  let i = 0;
  while (i < ld64(p + 8)) {
    if (__rt_truthy(callp(fp, ld64(ld64(p + 24) + i * 8), i2f(i), a))) return i;
    i++;
  }
  return -1;
}

function __rt_findf(a, f) {
  let i = __rt_firstidx(a, f);
  if (i < 0) return 0xFFFA000000000000;
  return ld64(ld64((a & 0xFFFFFFFFFFFF) + 24) + i * 8);
}

function __rt_findIndexf(a, f) {
  return i2f(__rt_firstidx(a, f));
}

function __rt_some(a, f) {
  return 0xFFF9000000000000 | (__rt_firstidx(a, f) >= 0);
}

function __rt_every(a, f) {
  let fp = __rt_fnptr(f);
  let p = a & 0xFFFFFFFFFFFF;
  let i = 0;
  while (i < ld64(p + 8)) {
    if (!__rt_truthy(callp(fp, ld64(ld64(p + 24) + i * 8), i2f(i), a))) return 0xFFF9000000000000;
    i++;
  }
  return 0xFFF9000000000001;
}

// x deve ficar antes de y (ou empatar)?
function __rt_sortle(cmp, x, y) {
  if (cmp == 1) return fle(x, y);
  if (cmp == 0) {
    if ((y >>> 48) == 0xFFFA) return 1;
    if ((x >>> 48) == 0xFFFA) return 0;
    return __rt_strcmp(__rt_tostr(x) & 0xFFFFFFFFFFFF, __rt_tostr(y) & 0xFFFFFFFFFFFF) <= 0;
  }
  let r = __rt_tonum(callp(cmp, x, y));
  if (flt(0, r)) return 0;
  return 1;
}

// ordenacao estavel (merge sort) no proprio array
function __rt_sort(a, f) {
  let p = a & 0xFFFFFFFFFFFF;
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  let cmp = 0;
  if ((f >>> 48) != 0xFFFA) cmp = __rt_fnptr(f);
  else if (ld64(p + 40) != 0) cmp = 1;
  let tmp = __rt_alloc(n * 8 + 8);
  let width = 1;
  while (width < n) {
    let i = 0;
    while (i < n) {
      let mid = i + width;
      if (mid > n) mid = n;
      let hi = i + width * 2;
      if (hi > n) hi = n;
      let l = i;
      let r = mid;
      let k = i;
      while (l < mid && r < hi) {
        if (__rt_sortle(cmp, ld64(d + l * 8), ld64(d + r * 8))) {
          st64(tmp + k * 8, ld64(d + l * 8));
          l++;
        } else {
          st64(tmp + k * 8, ld64(d + r * 8));
          r++;
        }
        k++;
      }
      while (l < mid) {
        st64(tmp + k * 8, ld64(d + l * 8));
        l++;
        k++;
      }
      while (r < hi) {
        st64(tmp + k * 8, ld64(d + r * 8));
        r++;
        k++;
      }
      i = i + width * 2;
    }
    imp("memcpy", d, tmp, n * 8);
    width = width * 2;
  }
  return a;
}

// ---------------------------------------------------------------- console.log (estilo do Node)
function __rt_isident(p) {
  let n = ld64(p);
  if (n == 0) return 0;
  let i = 0;
  while (i < n) {
    let c = ld16(p + 8 + i * 2);
    let ok = 0;
    if (c >= 97 && c <= 122) ok = 1;
    if (c >= 65 && c <= 90) ok = 1;
    if (c == 95 || c == 36) ok = 1;
    if (i > 0 && c >= 48 && c <= 57) ok = 1;
    if (ok == 0) return 0;
    i++;
  }
  return 1;
}

function __rt_quote(v) {
  let p = v & 0xFFFFFFFFFFFF;
  let n = ld64(p);
  let q = 39;
  if (__rt_find(p, "'" & 0xFFFFFFFFFFFF, 0) >= 0) {
    if (__rt_find(p, "\"" & 0xFFFFFFFFFFFF, 0) < 0) q = 34;
  }
  let r = __rt_newstr(n * 2 + 2);
  let o = r + 8;
  st16(o, q);
  o = o + 2;
  let i = 0;
  while (i < n) {
    let c = ld16(p + 8 + i * 2);
    if (c == q || c == 92) {
      st16(o, 92);
      o = o + 2;
    }
    if (c == 10) {
      st16(o, 92);
      o = o + 2;
      c = 110;
    }
    st16(o, c);
    o = o + 2;
    i++;
  }
  st16(o, q);
  o = o + 2;
  st16(o, 0);
  st64(r, (o - r - 8) / 2);
  return r | 0xFFFC000000000000;
}

function __rt_inspect(v, depth) {
  let t = v >>> 48;
  if (t == 0xFFFC) return __rt_quote(v);
  if (t == 0xFFFE) {
    let nm = __rt_fnname(v);
    let fp = v & 0xFFFFFFFFFFFF;
    if (ld64(fp + 48) != 0) {
      let r = "[class ";
      if (ld64(nm & 0xFFFFFFFFFFFF) == 0) r = __rt_cat(r, "(anonymous)");
      else r = __rt_cat(r, nm);
      let par = ld64(fp + 40);
      if (par != 0) r = __rt_cat(__rt_cat(r, " extends "), __rt_fnname(par));
      return __rt_cat(r, "]");
    }
    if (ld64(nm & 0xFFFFFFFFFFFF) == 0) return "[Function (anonymous)]";
    return __rt_cat(__rt_cat("[Function: ", nm), "]");
  }
  if (v == 0x8000000000000000) return "-0";
  if (t != 0xFFFD) return __rt_tostr(v);
  if (__rt_pxof(v) != 0) return __rt_inspect(__rt_oget(v, "#ptarget"), depth);
  let p = v & 0xFFFFFFFFFFFF;
  let kind = ld64(p);
  let n = ld64(p + 8);
  let d = ld64(p + 24);
  if (kind == 2 && __rt_errbase != 0) {
    if (__rt_instanceof(v, __rt_errbase) == 0xFFF9000000000001) return __rt_errstr(v);
  }
  if (kind == 2 && ld64(p + 40) != 0) {
    // Promise { valor } / Promise { <pending> } / Promise { <rejected> erro }
    if (__rt_streq(__rt_fnname(ld64(p + 40)) & 0xFFFFFFFFFFFF, "Promise" & 0xFFFFFFFFFFFF) != 0) {
      if (depth > 2) return "[Promise]";
      let st = __rt_toint(__rt_oget(v, "#s"));
      if (st == 0) return "Promise { <pending> }";
      let inner = __rt_inspect(__rt_oget(v, "#v"), depth + 1);
      if (st == 2) inner = __rt_cat("<rejected> ", inner);
      return __rt_cat(__rt_cat("Promise { ", inner), " }");
    }
  }
  let pre = "";
  if (kind == 2) {
    let f = ld64(p + 40);
    if (f != 0) {
      let cn = __rt_fnname(f);
      if (ld64(cn & 0xFFFFFFFFFFFF) != 0) pre = __rt_cat(cn, " ");
    }
  }
  if (depth > 2) {
    if (kind == 1) return "[Array]";
    if (ld64(pre & 0xFFFFFFFFFFFF) != 0) return __rt_cat(__rt_cat("[", __rt_fnname(ld64(p + 40))), "]");
    return "[Object]";
  }
  let mapkind = 0;
  if (kind == 2 && ld64(pre & 0xFFFFFFFFFFFF) != 0) {
    let cn2 = __rt_fnname(ld64(p + 40));
    if (__rt_streq(cn2 & 0xFFFFFFFFFFFF, "__Sym" & 0xFFFFFFFFFFFF) != 0) return __rt_tostr(v);
    if (__rt_streq(cn2 & 0xFFFFFFFFFFFF, "__Gen" & 0xFFFFFFFFFFFF) != 0) return "Object [Generator] {}";
    if (__rt_dateins != 0 && __rt_streq(cn2 & 0xFFFFFFFFFFFF, "Date" & 0xFFFFFFFFFFFF) != 0) return callt(__rt_fnptr(__rt_dateins), 0xFFFA000000000000, v);
    if (__rt_rxins != 0 && __rt_streq(cn2 & 0xFFFFFFFFFFFF, "RegExp" & 0xFFFFFFFFFFFF) != 0) return callt(__rt_fnptr(__rt_rxins), 0xFFFA000000000000, v);
    if (__rt_streq(cn2 & 0xFFFFFFFFFFFF, "__ListIter" & 0xFFFFFFFFFFFF) != 0) return "Object [Array Iterator] {}";
    if (__rt_mapins != 0) {
      if (__rt_streq(cn2 & 0xFFFFFFFFFFFF, "Map" & 0xFFFFFFFFFFFF) != 0) mapkind = 1;
      else if (__rt_streq(cn2 & 0xFFFFFFFFFFFF, "Set" & 0xFFFFFFFFFFFF) != 0) mapkind = 2;
    }
    if (mapkind != 0) {
      // Map(2) { 'a' => 1 } / Set(1) { 1 }: as entradas vem de __insEntries (array de pares / de valores)
      let items = callt(__rt_fnptr(__rt_mapins), 0xFFFA000000000000, v);
      n = ld64((items & 0xFFFFFFFFFFFF) + 8);
      d = ld64((items & 0xFFFFFFFFFFFF) + 24);
      pre = __rt_cat(__rt_cat(__rt_cat(cn2, "("), __rt_itoa(n)), ") ");
    }
  }
  if (kind == 2 && ld64(p + 40) == 0 && __rt_ofind(p, "#np" & 0xFFFFFFFFFFFF) >= 0) pre = "[Object: null prototype] ";
  let isargs = 0;
  if (kind == 1 && ld64(p + 48) != 0) {
    if (__rt_ofind(ld64(p + 48) & 0xFFFFFFFFFFFF, "#args" & 0xFFFFFFFFFFFF) >= 0) isargs = 1;
  }
  if (kind == 1 && ld64(p + 40) != 0) pre = __rt_cat(__rt_cat(__rt_cat(__rt_taname(ld64(p + 40)), "("), __rt_itoa(n)), ") ");
  if (n == 0) {
    if (kind == 1) {
      if (isargs != 0) return "[Arguments] {}";
      return __rt_cat(pre, "[]");
    }
    return __rt_cat(pre, "{}");
  }
  __rt_cd = depth;
  let shown = n;
  if (kind == 1 && n > 100) shown = 100;
  let out = __rt_newobj(1, shown);
  let hidden = 0;
  let total = 0;
  let multi = 0;
  let numeric = 1;
  let i = 0;
  while (i < shown) {
    let e = "";
    let skip = 0;
    if (kind == 1 || mapkind != 0) {
      let ev = ld64(d + i * 8);
      if ((ev >>> 48) >= 0xFFF9) numeric = 0;
      if (mapkind == 1) {
        let pd = ld64((ev & 0xFFFFFFFFFFFF) + 24);
        e = __rt_cat(__rt_cat(__rt_inspect(ld64(pd), depth + 1), " => "), __rt_inspect(ld64(pd + 8), depth + 1));
      } else {
        e = __rt_inspect(ev, depth + 1);
        if (isargs != 0) e = __rt_cat(__rt_cat(__rt_cat("'", __rt_itoa(i)), "': "), e);
      }
    } else {
      let key = ld64(d + i * 16);
      if (__rt_ispriv(key)) {
        hidden++;
        skip = 1;
      } else {
        if (!__rt_isident(key & 0xFFFFFFFFFFFF)) key = __rt_quote(key);
        let ev = ld64(d + i * 16 + 8);
        if ((ev >>> 48) == 0xFFFF) e = __rt_cat(__rt_cat(key, ": "), __rt_accstr(ev));
        else e = __rt_cat(__rt_cat(key, ": "), __rt_inspect(ev, depth + 1));
      }
    }
    if (skip == 0) {
      let ep = e & 0xFFFFFFFFFFFF;
      total = total + ld64(ep);
      if (__rt_find(ep, "\n" & 0xFFFFFFFFFFFF, 0) >= 0) multi = 1;
      __rt_apush(out, e);
    }
    i++;
  }
  if (hidden == shown) return __rt_cat(pre, "{}");
  let open = __rt_cat(pre, "{");
  let close = "}";
  let entries = shown - hidden;
  if (kind == 1) {
    open = __rt_cat(pre, "[");
    close = "]";
    if (n > shown) {
      let more = n - shown;
      let word = " more items";
      if (more == 1) word = " more item";
      __rt_apush(out, __rt_cat(__rt_cat("... ", __rt_itoa(more)), word));
      entries = entries + 1;
    }
    if (shown > 6 && isargs == 0) {
      // arrays longos sao agrupados em colunas, como no Node
      out = __rtd_group(out, 0xFFF9000000000000 | numeric, i2f(2 * depth), 0xFFF9000000000000 | (n > shown));
      if (ld64((out & 0xFFFFFFFFFFFF) + 8) != entries) multi = 1;
    }
    // propriedades nomeadas do array (index, input, groups)
    let ex = ld64(p + 48);
    if (ex != 0) {
      let exo = ex & 0xFFFFFFFFFFFF;
      let en = ld64(exo + 8);
      let ed = ld64(exo + 24);
      let j = 0;
      while (j < en) {
        let ekey = ld64(ed + j * 16);
        if (__rt_ispriv(ekey) == 0) {
          if (!__rt_isident(ekey & 0xFFFFFFFFFFFF)) ekey = __rt_quote(ekey);
          let e2 = __rt_cat(__rt_cat(ekey, ": "), __rt_inspect(ld64(ed + j * 16 + 8), depth + 1));
          total = total + ld64(e2 & 0xFFFFFFFFFFFF);
          if (__rt_find(e2 & 0xFFFFFFFFFFFF, "\n" & 0xFFFFFFFFFFFF, 0) >= 0) multi = 1;
          __rt_apush(out, e2);
          entries = entries + 1;
        }
        j++;
      }
    }
    if (isargs != 0) {
      open = "[Arguments] {";
      close = "}";
    }
  }
  n = entries;
  // mesma regra do Node: cabe em uma linha se total + 2n + indentação + 11 <= 80
  if (multi == 0 && __rt_cd - depth < 3 && total + 2 * n + 2 * depth + 10 + ld64(open & 0xFFFFFFFFFFFF) <= 80) {
    return __rt_cat(__rt_cat(__rt_cat(open, " "), __rt_cat(__rt_join(out, ", "), " ")), close);
  }
  let ind = __rt_repeat("  ", i2f(depth));
  let ind2 = __rt_cat(ind, "  ");
  let r = __rt_cat(open, "\n");
  r = __rt_cat(r, ind2);
  r = __rt_cat(r, __rt_join(out, __rt_cat(",\n", ind2)));
  r = __rt_cat(r, "\n");
  r = __rt_cat(r, ind);
  return __rt_cat(r, close);
}

// ---------------------------------------------------------------- funcoes "__rtd_": JS dinamico comum
// (compiladas como o codigo do usuario, nao como JS de sistema)

function __rtd_pad(s, w, left) {
  const n = w - s.length;
  if (n <= 0) return s;
  const sp = " ".repeat(n);
  return left ? sp + s : s + sp;
}

// groupArrayElements do Node: junta as entradas de um array longo em linhas com colunas alinhadas
function __rtd_group(output, numeric, indent, more) {
  const total = output.length - (more ? 1 : 0);
  let totalLength = 0;
  let maxLength = 0;
  const dataLen = [];
  for (let i = 0; i < total; i++) {
    const len = output[i].length;
    dataLen.push(len);
    totalLength += len + 2;
    if (maxLength < len) maxLength = len;
  }
  const actualMax = maxLength + 2;
  if (actualMax * 3 + indent < 80 && (totalLength / actualMax > 5 || maxLength <= 6)) {
    const averageBias = Math.sqrt(actualMax - totalLength / output.length);
    const biasedMax = Math.max(actualMax - 3 - averageBias, 1);
    const columns = Math.min(
      Math.round(Math.sqrt(2.5 * biasedMax * total) / biasedMax),
      Math.floor((80 - indent) / actualMax),
      12,
      15
    );
    if (columns <= 1) return output;
    const tmp = [];
    const maxLineLength = [];
    for (let i = 0; i < columns; i++) {
      let lineLength = 0;
      for (let j = i; j < total; j += columns) {
        if (dataLen[j] > lineLength) lineLength = dataLen[j];
      }
      maxLineLength.push(lineLength + 2);
    }
    for (let i = 0; i < total; i += columns) {
      const max = Math.min(i + columns, total);
      let str = "";
      let j = i;
      for (; j < max - 1; j++) {
        str += __rtd_pad(output[j] + ", ", maxLineLength[j - i], numeric);
      }
      if (numeric) str += __rtd_pad(output[j], maxLineLength[j - i] - 2, true);
      else str += output[j];
      tmp.push(str);
    }
    if (more) tmp.push(output[total]);
    return tmp;
  }
  return output;
}

// argumento de console.log: strings saem cruas, o resto no formato do inspect
function __rt_fmt(v) {
  if ((v >>> 48) == 0xFFFC) return v;
  return __rt_inspect(v, 0);
}
`;
