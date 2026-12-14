/**
 * Mixer de áudio sobre o waveOut do Windows (winmm.dll), em JS de sistema (mesmas regras de rt.ts).
 *
 * Todo som chega já em PCM 16 bits a 44100 Hz, mono ou estéreo (ver audio/wav.ts). A saída é sempre estéreo de 16 bits:
 * 6 buffers de 512 quadros (~70 ms no total) ficam na fila do driver. __rt_aupump (chamada a cada ~10 ms por um
 * setInterval do JS, só enquanto há som tocando) mistura um buffer novo para cada buffer que o driver terminou
 * (WHDR_DONE) e o devolve à fila. Sem som tocando, nada é mixado nem escrito.
 *
 * Uma "voz" é uma reprodução em andamento. O JS recebe um token (geração * 32 + posição na tabela) e o usa para
 * parar, consultar a posição ou mudar volume/repetição; o token vira inválido quando a voz acaba.
 *
 * Memória (__rt_aumem, 64 KB): 0 HWAVEOUT, 16 WAVEFORMATEX, 128.. seis WAVEHDR (48 bytes), 512.. acumulador
 * (1024 somas de 64 bits), 12288.. tabela de 32 vozes (64 bytes: dados, quadros, canais, posição, volume 0..256,
 * repetir, ativa, geração), 16384.. seis buffers de 2048 bytes.
 */
export const RT_AUDIO_SOURCE = String.raw`
let __rt_aust = 0;
let __rt_aumem = 0;
let __rt_augen = 0;

// 1 = pronto, 2 = sem dispositivo de audio
function __rt_auopen() {
  if (__rt_aust != 0) return __rt_aust;
  __rt_aust = 2;
  let m = imp("VirtualAlloc", 0, 65536, 12288, 4);
  if (m == 0) return 2;
  let f = m + 16;
  st16(f, 1);
  st16(f + 2, 2);
  st32(f + 4, 44100);
  st32(f + 8, 176400);
  st16(f + 12, 4);
  st16(f + 14, 16);
  st16(f + 16, 0);
  // waveOutOpen(&hwo, WAVE_MAPPER, &formato, sem callback)
  if ((imp("waveOutOpen", m, 4294967295, f, 0, 0, 0) & 0xFFFFFFFF) != 0) return 2;
  let i = 0;
  while (i < 6) {
    let h = m + 128 + i * 48;
    st64(h, m + 16384 + i * 2048);
    st32(h + 8, 2048);
    imp("waveOutPrepareHeader", ld64(m), h, 48);
    i = i + 1;
  }
  __rt_aumem = m;
  __rt_aust = 1;
  return 1;
}

// endereco da voz do token (0 = token invalido ou voz que ja acabou)
function __rt_aufind(t) {
  if (__rt_aumem == 0) return 0;
  let p = __rt_aumem + 12288 + (t & 31) * 64;
  if (ld64(p + 48) != 0 && ld64(p + 56) == (t >> 5)) return p;
  return 0;
}

function __rt_aunact() {
  let n = 0;
  let s = 0;
  while (s < 32) {
    if (ld64(__rt_aumem + 12288 + s * 64 + 48) != 0) n = n + 1;
    s = s + 1;
  }
  return n;
}

// soma os proximos 512 quadros de uma voz no acumulador; no fim do som repete ou desativa a voz
function __rt_auvoice(p, acc) {
  let d = ld64(p);
  let frames = ld64(p + 8);
  let ch = ld64(p + 16);
  let pos = ld64(p + 24);
  let vol = ld64(p + 32);
  let lp = ld64(p + 40);
  let i = 0;
  while (i < 512) {
    if (pos >= frames) {
      if (lp != 0 && frames > 0) {
        pos = 0;
      } else {
        st64(p + 48, 0);
        st64(p + 24, pos);
        return 0;
      }
    }
    let l = 0;
    let r = 0;
    if (ch == 1) {
      l = (ld16(d + pos * 2) ^ 32768) - 32768;
      r = l;
    } else {
      l = (ld16(d + pos * 4) ^ 32768) - 32768;
      r = (ld16(d + pos * 4 + 2) ^ 32768) - 32768;
    }
    st64(acc + i * 16, ld64(acc + i * 16) + l * vol / 256);
    st64(acc + i * 16 + 8, ld64(acc + i * 16 + 8) + r * vol / 256);
    pos = pos + 1;
    i = i + 1;
  }
  st64(p + 24, pos);
  return 0;
}

function __rt_aumix(buf) {
  let acc = __rt_aumem + 512;
  let i = 0;
  while (i < 1024) {
    st64(acc + i * 8, 0);
    i = i + 1;
  }
  let s = 0;
  while (s < 32) {
    let p = __rt_aumem + 12288 + s * 64;
    if (ld64(p + 48) != 0) __rt_auvoice(p, acc);
    s = s + 1;
  }
  i = 0;
  while (i < 1024) {
    let v = ld64(acc + i * 8);
    if (v > 32767) v = 32767;
    if (v < 0 - 32768) v = 0 - 32768;
    st16(buf + i * 2, v & 65535);
    i = i + 1;
  }
  return 0;
}

// toca: data = string de amostras, meta = quadros * 4 + canais, opts = volume (0..256) | repetir << 16, start = quadro inicial
// devolve o token da voz, ou -1 se nao ha dispositivo ou vaga
function __rt_auplay(data, meta, opts, start) {
  if (__rt_auopen() != 1) return i2f(0 - 1);
  let mt = f2i(meta);
  let op = f2i(opts);
  let s = 0;
  while (s < 32) {
    let p = __rt_aumem + 12288 + s * 64;
    if (ld64(p + 48) == 0) {
      __rt_augen = __rt_augen + 1;
      st64(p, __rt_textptr(data));
      st64(p + 8, mt >> 2);
      st64(p + 16, mt & 3);
      st64(p + 24, f2i(start));
      st64(p + 32, op & 65535);
      st64(p + 40, (op >> 16) & 1);
      st64(p + 56, __rt_augen);
      st64(p + 48, 1);
      return i2f(__rt_augen * 32 + s);
    }
    s = s + 1;
  }
  return i2f(0 - 1);
}

function __rt_austop(t) {
  let p = __rt_aufind(f2i(t));
  if (p != 0) st64(p + 48, 0);
  return 0;
}

// quadro atual da voz, ou -1 se acabou
function __rt_aupos(t) {
  let p = __rt_aufind(f2i(t));
  if (p == 0) return i2f(0 - 1);
  return i2f(ld64(p + 24));
}

function __rt_auset(t, vol, lp) {
  let p = __rt_aufind(f2i(t));
  if (p != 0) {
    st64(p + 32, f2i(vol));
    st64(p + 40, f2i(lp));
  }
  return 0;
}

// completa a fila do driver; devolve quantas vozes seguem tocando
function __rt_aupump() {
  if (__rt_aust != 1) return i2f(0);
  let m = __rt_aumem;
  let i = 0;
  while (i < 6) {
    let h = m + 128 + i * 48;
    if ((ld32(h + 24) & 16) == 0 && __rt_aunact() > 0) {
      __rt_aumix(m + 16384 + i * 2048);
      imp("waveOutWrite", ld64(m), h, 48);
    }
    i = i + 1;
  }
  return i2f(__rt_aunact());
}
`;
