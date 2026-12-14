import type { PEImport } from "./pe";

/** Funções de DLLs do sistema que o código gerado pode importar (nome -> DLL). */
export const KNOWN_IMPORTS: Record<string, string> = {
  // kernel32
  ExitProcess: "kernel32.dll",
  GetModuleHandleW: "kernel32.dll",
  VirtualAlloc: "kernel32.dll",
  VirtualFree: "kernel32.dll",
  GetStdHandle: "kernel32.dll",
  WriteFile: "kernel32.dll",
  WideCharToMultiByte: "kernel32.dll",
  GetTickCount64: "kernel32.dll",
  lstrcpynW: "kernel32.dll",
  Sleep: "kernel32.dll",
  QueryPerformanceCounter: "kernel32.dll",
  QueryPerformanceFrequency: "kernel32.dll",
  GetSystemTimeAsFileTime: "kernel32.dll",
  GetTimeZoneInformation: "kernel32.dll",
  FileTimeToSystemTime: "kernel32.dll",
  SystemTimeToFileTime: "kernel32.dll",
  SystemTimeToTzSpecificLocalTime: "kernel32.dll",
  GetUserDefaultLocaleName: "kernel32.dll",
  // user32
  RegisterClassExW: "user32.dll",
  CreateWindowExW: "user32.dll",
  DefWindowProcW: "user32.dll",
  PostQuitMessage: "user32.dll",
  GetMessageW: "user32.dll",
  TranslateMessage: "user32.dll",
  DispatchMessageW: "user32.dll",
  SetWindowTextW: "user32.dll",
  LoadCursorW: "user32.dll",
  BeginPaint: "user32.dll",
  EndPaint: "user32.dll",
  FillRect: "user32.dll",
  DrawTextW: "user32.dll",
  InvalidateRect: "user32.dll",
  AdjustWindowRect: "user32.dll",
  SetWindowPos: "user32.dll",
  SetCapture: "user32.dll",
  GetKeyState: "user32.dll",
  GetKeyboardState: "user32.dll",
  ToUnicode: "user32.dll",
  ReleaseCapture: "user32.dll",
  PeekMessageW: "user32.dll",
  MsgWaitForMultipleObjects: "user32.dll",
  timeBeginPeriod: "winmm.dll",
  SetTimer: "user32.dll",
  KillTimer: "user32.dll",
  CharUpperBuffW: "user32.dll",
  CharLowerBuffW: "user32.dll",
  // gdi32
  CreateFontW: "gdi32.dll",
  CreateSolidBrush: "gdi32.dll",
  DeleteObject: "gdi32.dll",
  SelectObject: "gdi32.dll",
  SetTextColor: "gdi32.dll",
  SetBkMode: "gdi32.dll",
  TextOutW: "gdi32.dll",
  CreateCompatibleDC: "gdi32.dll",
  CreateCompatibleBitmap: "gdi32.dll",
  DeleteDC: "gdi32.dll",
  BitBlt: "gdi32.dll",
  SaveDC: "gdi32.dll",
  RestoreDC: "gdi32.dll",
  IntersectClipRect: "gdi32.dll",
  CreateDIBSection: "gdi32.dll",
  GetTextExtentPoint32W: "gdi32.dll",
  ChoosePixelFormat: "gdi32.dll",
  SetPixelFormat: "gdi32.dll",
  GetDC: "user32.dll",
  LoadLibraryW: "kernel32.dll",
  GetProcAddress: "kernel32.dll",
  AlphaBlend: "msimg32.dll",
  // winmm (audio)
  waveOutOpen: "winmm.dll",
  waveOutPrepareHeader: "winmm.dll",
  waveOutWrite: "winmm.dll",
  // msvcrt (C runtime que acompanha o Windows)
  memcpy: "msvcrt.dll",
  memcmp: "msvcrt.dll",
  memset: "msvcrt.dll",
  _snwprintf: "msvcrt.dll",
  wcstod: "msvcrt.dll",
  towupper: "msvcrt.dll",
  towlower: "msvcrt.dll",
  fmod: "msvcrt.dll",
  floor: "msvcrt.dll",
  ceil: "msvcrt.dll",
  sqrt: "msvcrt.dll",
  pow: "msvcrt.dll",
  sin: "msvcrt.dll",
  cos: "msvcrt.dll",
  tan: "msvcrt.dll",
  atan: "msvcrt.dll",
  atan2: "msvcrt.dll",
  exp: "msvcrt.dll",
  log: "msvcrt.dll",
};

/** Agrupa nomes de funções por DLL no formato que o gerador de PE espera. */
export function groupImports(names: Iterable<string>): PEImport[] {
  const byDll = new Map<string, Set<string>>();
  for (const name of names) {
    const dll = KNOWN_IMPORTS[name];
    if (!dll) throw new Error(`Função importada desconhecida: ${name}`);
    if (!byDll.has(dll)) byDll.set(dll, new Set());
    byDll.get(dll)!.add(name);
  }
  return [...byDll].map(([dll, fns]) => ({ dll, functions: [...fns] }));
}
