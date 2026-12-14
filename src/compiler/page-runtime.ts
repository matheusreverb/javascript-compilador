import { utf16z } from "../native/bytes";
import type { Symbols } from "../native/pe";
import { Cond, Reg, type Label, type X64Assembler } from "../native/x64";
import type { PageModel } from "../layout/layout";

/**
 * Runtime de página nativa (Win32 + GDI), emitido como código de máquina.
 *
 * O layout foi calculado na compilação: o desenho é uma sequência de chamadas ao GDI
 * com coordenadas constantes (sem interpretador de display list). Os pontos dinâmicos
 * são: texto substituível por elemento (textContent) e handlers de clique por elemento.
 */

export interface PageLabels {
  run: Label;
  wndproc: Label;
  setText: Label;
  setTitle: Label;
  paint: Label;
  /** devolve em rax os ms ate o proximo timer/promessa pendente (-1 = nenhum); definida pelo Compiler */
  pump: Label;
  /** roda pump e (re)arma o timer do Windows da janela */
  arm: Label;
}

/** Offsets (relativos à área reservada) da memória gravável do runtime. */
export interface PageBss {
  wc: number;
  msg: number;
  hMain: number;
  hInst: number;
  tflag: number;
  rect: number;
  ps: number;
  tbuf: number;
  fonts: number;
  handlers: number;
  texts: number;
  bufs: number;
  size: number;
}

export function pageBss(page: PageModel): PageBss {
  const n = page.ids.length;
  const nf = page.fonts.length;
  const fonts = 760;
  const handlers = fonts + nf * 8;
  const texts = handlers + n * 8;
  const bufs = texts + n * 8;
  return {
    wc: 0, msg: 80, hMain: 128, hInst: 136, tflag: 144, rect: 152, ps: 168, tbuf: 248,
    fonts, handlers, texts, bufs, size: bufs,
  };
}

/** Funções do Windows usadas pelo runtime de página. */
export const PAGE_IMPORT_NAMES: string[] = [
  "GetModuleHandleW", "ExitProcess", "lstrcpynW",
  "RegisterClassExW", "CreateWindowExW", "DefWindowProcW", "PostQuitMessage", "GetMessageW",
  "TranslateMessage", "DispatchMessageW", "SetWindowTextW", "LoadCursorW", "BeginPaint", "EndPaint",
  "PeekMessageW", "MsgWaitForMultipleObjects", "timeBeginPeriod", "FillRect", "DrawTextW", "InvalidateRect", "AdjustWindowRect",
  "CreateFontW", "CreateSolidBrush", "DeleteObject", "SelectObject", "SetTextColor", "SetBkMode",
  "TextOutW", "CreateCompatibleDC", "CreateCompatibleBitmap", "DeleteDC", "BitBlt",
];

export function pageData(page: PageModel): Record<string, Uint8Array> {
  const data: Record<string, Uint8Array> = {
    wnd_class: utf16z("JsNativeWnd"),
    face: utf16z("Arial"),
    title: utf16z(page.title),
  };
  page.items.forEach((it, i) => {
    if (it.kind === "text") data[`pg_t${i}`] = utf16z(it.text);
  });
  return data;
}

const colorref = (rgb: number): number => ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff);
const packXY = (lo: number, hi: number): bigint => BigInt(lo) | (BigInt(hi) << 32n);

/** Rótulos do runtime em JS de sistema (rt-page.ts) usados pela página dinâmica. */
export interface DynamicHooks {
  /** __rt_pgcreate(rcx = endereço do wndproc): registra a classe e cria a janela */
  create: Label;
  /** __rt_pgproc(hwnd, msg, wparam, lparam) */
  proc: Label;
}

/** Área de memória do runtime dinâmico (mesmos deslocamentos da estática para MSG, RECT, PAINTSTRUCT e título). */
export function dynamicBss(): PageBss {
  return { wc: 0, msg: 80, hMain: 128, hInst: 136, tflag: 144, rect: 152, ps: 168, tbuf: 248, fonts: 760, handlers: 760, texts: 760, bufs: 760, size: 1664 }; // 1280..1536: formatos das caixas arredondadas; 1536..1600: criacao de imagens; 1600..1664: medida de texto (rt-page.ts)
}

export function emitPageRuntime(a: X64Assembler, sym: Symbols, L: PageLabels, page: PageModel, bssBase: number, dyn?: DynamicHooks): void {
  const B = dyn ? dynamicBss() : pageBss(page);
  const R = (off: number) => sym.bss() + bssBase + off;
  const call = (fn: string) => a.callRip(sym.iat(fn));
  const { rax, rcx, rdx, r8, r9, r10, r11, rbp, rsp, rbx, rsi, rdi, r12, r13, r14, r15 } = Reg;
  const W = page.clientW;
  const H = page.clientH;
  const WINDOW_STYLE = 0x00ca0000; // WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX (tamanho fixo)

  // ---------- run: cria fontes e janela e roda o loop de mensagens ----------
  const noTitleBuf = a.label();
  const loopTop = a.label();
  const loopDone = a.label();
  a.bind(L.run);
  a.push(rbp).mov(rbp, rsp).subRsp(112);

  if (dyn) {
    a.leaLabel(rcx, L.wndproc).call(dyn.create); // __rt_pgcreate: registra a classe e cria a janela
  } else {
  a.zero(rcx);
  call("GetModuleHandleW");
  a.storeRip(R(B.hInst), rax);

  a.movImm(rax, 80).storeRip(R(B.wc + 0), rax); // cbSize
  a.leaLabel(rax, L.wndproc).storeRip(R(B.wc + 8), rax);
  a.loadRip(rax, R(B.hInst)).storeRip(R(B.wc + 24), rax);
  a.zero(rcx).movImm(rdx, 32512); // IDC_ARROW
  call("LoadCursorW");
  a.storeRip(R(B.wc + 40), rax);
  a.leaRip(rax, sym.data("wnd_class")).storeRip(R(B.wc + 64), rax);
  a.leaRip(rcx, R(B.wc));
  call("RegisterClassExW");

  page.fonts.forEach((f, i) => {
    a.movImm(rcx, -Math.round(f.size)).zero(rdx).zero(r8).zero(r9);
    a.movImm(rax, f.bold ? 700 : 400).storeMem(rsp, 32, rax); // peso
    a.zero(rax);
    for (const off of [40, 48, 56]) a.storeMem(rsp, off, rax); // itálico, sublinhado, tachado
    a.movImm(rax, 1).storeMem(rsp, 64, rax); // DEFAULT_CHARSET
    a.zero(rax).storeMem(rsp, 72, rax).storeMem(rsp, 80, rax); // precisões
    a.movImm(rax, 4).storeMem(rsp, 88, rax); // ANTIALIASED_QUALITY
    a.zero(rax).storeMem(rsp, 96, rax); // família/pitch
    a.leaRip(rax, sym.data("face")).storeMem(rsp, 104, rax);
    call("CreateFontW");
    a.storeRip(R(B.fonts + i * 8), rax);
  });

  // tamanho externo da janela para a área cliente W x H
  a.zero(rax).storeRip(R(B.rect), rax);
  a.movImm(rax, packXY(W, H)).storeRip(R(B.rect + 8), rax);
  a.leaRip(rcx, R(B.rect)).movImm(rdx, WINDOW_STYLE).zero(r8);
  call("AdjustWindowRect");
  a.loadRip(rax, R(B.rect)).mov(rcx, rax).movsxd(rcx, rcx).sar(rax, 32); // rcx = left, rax = top
  a.loadRip(rdx, R(B.rect + 8)).mov(r8, rdx).movsxd(r8, r8).sar(rdx, 32); // r8 = right, rdx = bottom
  a.sub(r8, rcx).sub(rdx, rax); // r8 = largura, rdx = altura
  a.storeMem(rsp, 48, r8).storeMem(rsp, 56, rdx);
  a.movImm(rax, 0x80000000).storeMem(rsp, 32, rax).storeMem(rsp, 40, rax); // CW_USEDEFAULT
  a.zero(rax).storeMem(rsp, 64, rax).storeMem(rsp, 72, rax);
  a.loadRip(rax, R(B.hInst)).storeMem(rsp, 80, rax);
  a.zero(rax).storeMem(rsp, 88, rax);
  a.zero(rcx).leaRip(rdx, sym.data("wnd_class")).leaRip(r8, sym.data("title"));
  a.loadRip(rax, R(B.tflag)).test(rax, rax).jcc(Cond.e, noTitleBuf); // document.title definido antes?
  a.leaRip(r8, R(B.tbuf));
  a.bind(noTitleBuf);
  a.movImm(r9, WINDOW_STYLE | 0x10000000); // + WS_VISIBLE
  call("CreateWindowExW");
  a.storeRip(R(B.hMain), rax);
  }

  // laco de mensagens: trata as mensagens pendentes; quando nao ha nenhuma, roda os timers/promessas
  // vencidos do JS e dorme (MsgWaitForMultipleObjects) ate o proximo timer ou a proxima mensagem
  const idle = a.label();
  const haveWait = a.label();
  a.movImm(rcx, 1);
  call("timeBeginPeriod"); // resolucao de 1 ms para os timers
  a.bind(loopTop);
  // PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE): o 5o argumento vai na pilha, [rsp+32]
  a.movImm(rax, 1).storeMem(rsp, 32, rax);
  a.leaRip(rcx, R(B.msg)).zero(rdx).zero(r8).zero(r9);
  call("PeekMessageW");
  a.test(rax, rax).jcc(Cond.e, idle);
  a.loadRip(rax, R(B.msg + 8)).mov32(rax, rax);
  a.cmpImm(rax, 0x12).jcc(Cond.e, loopDone); // WM_QUIT
  a.leaRip(rcx, R(B.msg));
  call("TranslateMessage");
  a.leaRip(rcx, R(B.msg));
  call("DispatchMessageW");
  a.jmp(loopTop);
  a.bind(idle);
  a.call(L.pump); // rax = ms ate o proximo evento do JS (-1: nenhum)
  a.mov(r9, rax);
  a.cmpImm(r9, 0).jcc(Cond.ge, haveWait);
  a.movImm(r9, 0xffffffff); // INFINITE
  a.bind(haveWait);
  a.zero(rcx).zero(rdx).zero(r8);
  a.movImm(rax, 0x4ff).storeMem(rsp, 32, rax); // QS_ALLINPUT
  call("MsgWaitForMultipleObjects");
  a.jmp(loopTop);
  a.bind(loopDone);
  a.zero(rcx);
  call("ExitProcess");

  // ---------- arm: roda os eventos vencidos do JS (o laco de mensagens cuida de esperar o proximo) ----------
  a.bind(L.arm);
  a.push(rbp).mov(rbp, rsp).subRsp(48);
  a.call(L.pump);
  a.leave().ret();

  if (dyn) {
    // wndproc: delega ao JS de sistema; depois de eventos de teclado e mouse roda o pump (timers, promessas e re-layout)
    const skip = a.label();
    a.bind(L.wndproc);
    a.push(rbp).mov(rbp, rsp).subRsp(48);
    a.mov32(rdx, rdx);
    a.storeMem(rbp, -16, rdx);
    a.call(dyn.proc);
    a.storeMem(rbp, -8, rax);
    a.loadMem(rax, rbp, -16);
    a.cmpImm(rax, 0x100).jcc(Cond.l, skip);
    a.cmpImm(rax, 0x20a).jcc(Cond.g, skip);
    a.call(L.arm);
    a.bind(skip);
    a.loadMem(rax, rbp, -8);
    a.leave().ret();
    return;
  }
  // ---------- setText(rcx = elemento, rdx = texto UTF-16 terminado em NUL, na memória do runtime) ----------
  const textDone = a.label();
  a.bind(L.setText);
  a.push(rbp).mov(rbp, rsp).subRsp(48);
  a.mov(r11, rcx).shl(r11, 3).leaRip(r10, R(B.texts)).add(r11, r10);
  a.storeMem(r11, 0, rdx); // texts[elem] = ponteiro do texto (a memória do runtime nunca é liberada ainda)
  a.loadRip(rcx, R(B.hMain)).test(rcx, rcx).jcc(Cond.e, textDone);
  a.zero(rdx).zero(r8);
  call("InvalidateRect");
  a.bind(textDone);
  a.leave().ret();

  // ---------- setTitle(rcx = texto UTF-16 terminado em NUL) ----------
  const titleDone = a.label();
  a.bind(L.setTitle);
  a.push(rbp).mov(rbp, rsp).subRsp(32);
  a.mov(rdx, rcx).leaRip(rcx, R(B.tbuf)).movImm(r8, 255);
  call("lstrcpynW");
  a.movImm(rax, 1).storeRip(R(B.tflag), rax);
  a.loadRip(rcx, R(B.hMain)).test(rcx, rcx).jcc(Cond.e, titleDone);
  a.leaRip(rdx, R(B.tbuf));
  call("SetWindowTextW");
  a.bind(titleDone);
  a.leave().ret();

  // ---------- wndproc(rcx = hwnd, rdx = msg, r8 = wparam, r9 = lparam) ----------
  const notPaint = a.label();
  const notErase = a.label();
  const notClick = a.label();
  const dflt = a.label();
  const clickDone = a.label();
  a.bind(L.wndproc);
  a.push(rbp).mov(rbp, rsp).subRsp(48);
  a.mov32(rax, rdx);
  a.cmpImm(rax, 0x0f).jcc(Cond.ne, notPaint); // WM_PAINT
  a.call(L.paint);
  a.zero(rax).leave().ret();
  a.bind(notPaint);
  a.cmpImm(rax, 0x14).jcc(Cond.ne, notErase); // WM_ERASEBKGND: já desenhamos tudo
  a.movImm(rax, 1).leave().ret();
  a.bind(notErase);
  a.cmpImm(rax, 0x202).jcc(Cond.ne, notClick); // WM_LBUTTONUP
  a.mov(r10, r9).shl(r10, 48).shr(r10, 48); // x
  a.mov(r11, r9).shr(r11, 16).shl(r11, 48).shr(r11, 48); // y
  for (const h of page.hits) {
    const next = a.label();
    a.cmpImm(r10, h.x).jcc(Cond.l, next);
    a.cmpImm(r10, h.x + h.w).jcc(Cond.ge, next);
    a.cmpImm(r11, h.y).jcc(Cond.l, next);
    a.cmpImm(r11, h.y + h.h).jcc(Cond.ge, next);
    a.loadRip(rax, R(B.handlers + h.elem * 8)).test(rax, rax).jcc(Cond.e, clickDone);
    // o handler e um valor-funcao (NaN-boxed): ponteiro -> [codigo][ambiente]
    a.shl(rax, 16).shr(rax, 16);
    a.loadMem(r10, rax, 8).loadMem(rax, rax, 0);
    a.movImm(r11, 0xfffa000000000000n);
    for (const r of [rcx, rdx, r8, r9]) a.mov(r, r11);
    a.callReg(rax);
    a.call(L.arm); // o handler pode ter criado promessas/timers
    a.jmp(clickDone);
    a.bind(next);
  }
  a.bind(clickDone);
  a.zero(rax).leave().ret();
  a.bind(notClick);
  a.cmpImm(rax, 0x2).jcc(Cond.ne, dflt); // WM_DESTROY
  a.zero(rcx);
  call("PostQuitMessage");
  a.zero(rax).leave().ret();
  a.bind(dflt);
  call("DefWindowProcW");
  a.leave().ret();

  // ---------- paint(rcx = hwnd): desenha tudo num bitmap e copia para a janela ----------
  a.bind(L.paint);
  a.push(rbp).mov(rbp, rsp);
  for (const r of [rbx, rsi, rdi, r12, r13, r14, r15]) a.push(r);
  a.subRsp(120); // locais: RECT em rsp+80, pincel em rsp+96
  a.mov(r15, rcx);
  a.mov(rcx, r15).leaRip(rdx, R(B.ps));
  call("BeginPaint");
  a.mov(rdi, rax); // hdc da janela
  a.mov(rcx, rdi);
  call("CreateCompatibleDC");
  a.mov(rsi, rax); // hdc em memória
  a.mov(rcx, rdi).movImm(rdx, W).movImm(r8, H);
  call("CreateCompatibleBitmap");
  a.mov(r12, rax);
  a.mov(rcx, rsi).mov(rdx, r12);
  call("SelectObject");
  a.mov(r13, rax); // bitmap original
  a.mov(rcx, rsi).movImm(rdx, 1); // TRANSPARENT
  call("SetBkMode");

  const fillRect = (x: number, y: number, w: number, h: number, rgb: number) => {
    if (w <= 0 || h <= 0) return;
    a.movImm(rax, packXY(x, y)).storeMem(rsp, 80, rax);
    a.movImm(rax, packXY(x + w, y + h)).storeMem(rsp, 88, rax);
    a.movImm(rcx, colorref(rgb));
    call("CreateSolidBrush");
    a.storeMem(rsp, 96, rax);
    a.mov(rcx, rsi).leaMem(rdx, rsp, 80).mov(r8, rax);
    call("FillRect");
    a.loadMem(rcx, rsp, 96);
    call("DeleteObject");
  };

  fillRect(0, 0, W, H, page.background);

  let curFont = -1;
  let curColor = -1;
  page.items.forEach((it, i) => {
    if (it.kind === "rect") return fillRect(it.x, it.y, it.w, it.h, it.color);

    if (it.font !== curFont) {
      a.mov(rcx, rsi).loadRip(rdx, R(B.fonts + it.font * 8));
      call("SelectObject");
      curFont = it.font;
    }
    if (it.color !== curColor) {
      a.mov(rcx, rsi).movImm(rdx, colorref(it.color));
      call("SetTextColor");
      curColor = it.color;
    }
    const next = a.label();
    if (it.elem >= 0) {
      a.loadRip(rax, R(B.texts + it.elem * 8)).test(rax, rax);
      if (it.cont) {
        a.jcc(Cond.ne, next); // texto substituído: este pedaço some
      } else {
        const normal = a.label();
        a.jcc(Cond.e, normal);
        // texto substituído por JS: desenha centralizado/alinhado dentro da caixa do elemento
        const b = it.box;
        a.mov(rdx, rax);
        a.movImm(rax, packXY(b.x, b.y)).storeMem(rsp, 80, rax);
        a.movImm(rax, packXY(b.x + b.w, b.y + b.h)).storeMem(rsp, 88, rax);
        const align = b.align === "center" ? 1 : b.align === "right" ? 2 : 0;
        a.movImm(rax, 0x20 | 0x100 | 0x4 | align).storeMem(rsp, 32, rax); // SINGLELINE|NOCLIP|VCENTER|align
        a.mov(rcx, rsi).movImm(r8, -1).leaMem(r9, rsp, 80);
        call("DrawTextW");
        a.jmp(next);
        a.bind(normal);
      }
    }
    a.mov(rcx, rsi).movImm(rdx, it.x).movImm(r8, it.y).leaRip(r9, sym.data(`pg_t${i}`));
    a.movImm(rax, [...it.text].reduce((n, ch) => n + (ch.codePointAt(0)! > 0xffff ? 2 : 1), 0)).storeMem(rsp, 32, rax);
    call("TextOutW");
    a.bind(next);
  });

  // copia o bitmap pronto para a janela
  a.movImm(rax, H).storeMem(rsp, 32, rax);
  a.storeMem(rsp, 40, rsi);
  a.zero(rax).storeMem(rsp, 48, rax).storeMem(rsp, 56, rax);
  a.movImm(rax, 0x00cc0020).storeMem(rsp, 64, rax); // SRCCOPY
  a.mov(rcx, rdi).zero(rdx).zero(r8).movImm(r9, W);
  call("BitBlt");

  a.mov(rcx, rsi).mov(rdx, r13);
  call("SelectObject");
  a.mov(rcx, r12);
  call("DeleteObject");
  a.mov(rcx, rsi);
  call("DeleteDC");
  a.mov(rcx, r15).leaRip(rdx, R(B.ps));
  call("EndPaint");

  a.zero(rax).addRsp(120);
  for (const r of [r15, r14, r13, r12, rdi, rsi, rbx]) a.pop(r);
  a.pop(rbp).ret();
}
