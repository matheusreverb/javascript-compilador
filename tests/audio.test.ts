import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeWav, encodeWav, MIX_RATE } from "../src/audio/wav";
import { compileLoadedPage } from "../src/compiler/compile";
import { buildPage } from "../src/compiler/page";

const toolArgs = (extra: string[]) => ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "tests/window-tool.ps1", ...extra];

function sine(seconds: number, rate: number, hz = 440): Int16Array {
  const n = Math.round(seconds * rate);
  return Int16Array.from({ length: n }, (_, i) => Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 12000));
}

describe("decodeWav", () => {
  it("lê PCM de 16 bits mono a 44100 Hz sem mexer nas amostras", () => {
    const s = decodeWav(encodeWav(Int16Array.from([0, 1000, -1000, 32767, -32768]), 1, MIX_RATE));
    expect(s.channels).toBe(1);
    expect(s.frames).toBe(5);
    expect(Array.from(s.samples)).toEqual([0, 1000, -1000, 32767, -32768].map((v) => Math.max(-32768, Math.min(32767, Math.round((v / 32768) * 32767)))));
  });

  it("mantém o estéreo intercalado", () => {
    const s = decodeWav(encodeWav(Int16Array.from([100, -100, 200, -200]), 2, MIX_RATE));
    expect(s.channels).toBe(2);
    expect(s.frames).toBe(2);
    expect(s.samples[0]!).toBeGreaterThan(0);
    expect(s.samples[1]!).toBeLessThan(0);
    expect(s.samples[2]!).toBeGreaterThan(s.samples[0]!);
  });

  it("reamostra para 44100 Hz mantendo a duração", () => {
    const s = decodeWav(encodeWav(sine(0.5, 22050), 1, 22050));
    expect(s.frames).toBe(22050);
    const peak = Math.max(...Array.from(s.samples).map(Math.abs));
    expect(peak).toBeGreaterThan(11000);
    expect(peak).toBeLessThan(12100);
  });

  it("converte 8 bits (sem sinal), 24 bits e float de 32 bits", () => {
    const hdr = (tag: number, bits: number, body: number[]): Uint8Array => {
      const out = new Uint8Array(44 + body.length);
      const v = new DataView(out.buffer);
      [..."RIFF"].forEach((c, i) => (out[i] = c.charCodeAt(0)));
      v.setUint32(4, 36 + body.length, true);
      [..."WAVEfmt "].forEach((c, i) => (out[8 + i] = c.charCodeAt(0)));
      v.setUint32(16, 16, true);
      v.setUint16(20, tag, true);
      v.setUint16(22, 1, true);
      v.setUint32(24, MIX_RATE, true);
      v.setUint32(28, (MIX_RATE * bits) / 8, true);
      v.setUint16(32, bits / 8, true);
      v.setUint16(34, bits, true);
      [..."data"].forEach((c, i) => (out[36 + i] = c.charCodeAt(0)));
      v.setUint32(40, body.length, true);
      out.set(body, 44);
      return out;
    };
    const u8 = decodeWav(hdr(1, 8, [128, 255, 0]));
    expect(Array.from(u8.samples)).toEqual([0, 32511, -32767]);
    const i24 = decodeWav(hdr(1, 24, [0, 0, 0x40, 0, 0, 0xc0]));
    expect(Array.from(i24.samples)).toEqual([16384, -16383]); // Math.round arredonda -16383,5 para cima
    const f = new Uint8Array(8);
    new DataView(f.buffer).setFloat32(0, 0.5, true);
    new DataView(f.buffer).setFloat32(4, -2, true); // fora da faixa: satura
    const f32 = decodeWav(hdr(3, 32, Array.from(f)));
    expect(Array.from(f32.samples)).toEqual([16384, -32768]);
  });

  it("recusa o que não é PCM com uma mensagem clara", () => {
    const bad = encodeWav(Int16Array.from([1, 2]), 1, MIX_RATE);
    bad[20] = 0x55; // formato 0x55 = MP3 dentro de WAV
    expect(() => decodeWav(bad)).toThrow(/não suportado/);
    expect(() => decodeWav(Uint8Array.from([1, 2, 3]))).toThrow(/WAV/);
  });
});

describe("new Audio no .exe", () => {
  const wav = encodeWav(sine(1, 22050), 1, 22050); // 1 s, reamostrado na compilação
  const defaults = {
    "tom.wav": wav,
    "longo.wav": encodeWav(sine(4, 22050), 1, 22050),
    "curto.wav": encodeWav(sine(0.3, 44100), 1, 44100),
  };

  const page = (js: string, files: Record<string, Uint8Array> = defaults) =>
    buildPage(`<html><head><title>a</title></head><body><p id="x">x</p><script>${js}</script></body></html>`, "base", () => "", (p) => {
      const name = p.replace(/^base[\\/]/, "");
      const f = files[name];
      if (!f) throw new Error("sem arquivo " + name);
      return f;
    });

  async function runTitle(js: string, settleMs: number): Promise<string> {
    const loaded = page(js);
    expect(loaded.audio).toBe(true);
    expect(loaded.dynamic).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "jsc-audio-"));
    const exe = join(dir, "a.exe");
    writeFileSync(exe, compileLoadedPage(loaded).exe);
    const child = spawn(exe, [], { stdio: "ignore" });
    const exited = new Promise((resolve) => child.on("exit", resolve));
    try {
      const out = execFileSync("powershell", toolArgs(["-SettleMs", String(settleMs)]), { encoding: "utf8", timeout: 60000 }).trim().split(/\r?\n/);
      return out[0]!;
    } finally {
      child.kill();
      await exited;
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }


  // título = estado do som + relógio da página (ms desde o play), para comparar com o currentTime
  const trace = (file: string) => `
    const a = new Audio("${file}");
    let ev = "";
    a.addEventListener("ended", function () { ev = "fim"; });
    const t0 = performance.now();
    a.play();
    setInterval(function () {
      document.title = "ev=" + ev + " t=" + Math.round(a.currentTime * 1000) + " el=" + Math.round(performance.now() - t0) +
        " paused=" + a.paused + " ended=" + a.ended + " dur=" + Math.round(a.duration * 100);
    }, 40);
  `;
  const num = (s: string, k: string) => Number(new RegExp(`${k}=(\\d+)`).exec(s)?.[1] ?? NaN);

  it("embute o WAV reamostrado e liga o mixer", () => {
    const loaded = page(trace("tom.wav"));
    expect(loaded.js).toContain('"tom.wav":[1,44100,"');
    expect(loaded.model.warnings.filter((w) => /som/i.test(w))).toEqual([]);
  });

  it("avisa quando o WAV não é PCM, sem derrubar a compilação", () => {
    const bad = encodeWav(Int16Array.from([1, 2]), 1, MIX_RATE);
    bad[20] = 0x55;
    const loaded = page(`new Audio("tom.wav").play();`, { "tom.wav": bad });
    expect(loaded.audio).toBe(true);
    expect(loaded.js).toContain("__audioBoot({})");
    expect(loaded.model.warnings.join("\n")).toMatch(/Som ignorado/);
  });

  it("toca em tempo real: currentTime acompanha o relógio da página", async () => {
    const mid = await runTitle(trace("longo.wav"), 400);
    const t = num(mid, "t");
    const el = num(mid, "el");
    expect(el, mid).toBeGreaterThan(300);
    expect(t, mid).toBeGreaterThan(100);
    expect(Math.abs(t - el), mid).toBeLessThan(250); // a posição do mixer anda à frente do relógio por causa da fila (~70 ms)
    expect(mid).toContain("paused=false");
    expect(mid).toContain("ended=false");
    expect(mid).toContain("dur=400");
  }, 90000);

  it("dispara 'ended' no fim e volta a ficar pausado", async () => {
    const end = await runTitle(trace("curto.wav"), 1500);
    expect(end).toContain("ev=fim");
    expect(end).toContain("ended=true");
    expect(end).toContain("paused=true");
    expect(end).toContain("dur=30");
  }, 90000);

  it("pause() congela a posição e play() continua dali; volume e loop valem", async () => {
    const js = `
      const a = new Audio("longo.wav");
      a.volume = 0.5;
      a.loop = true;
      a.play();
      let frozen = -1;
      setTimeout(function () { a.pause(); frozen = Math.round(a.currentTime * 1000); }, 200);
      setTimeout(function () { a.play(); }, 700);
      setInterval(function () {
        document.title = "frozen=" + frozen + " t=" + Math.round(a.currentTime * 1000) + " paused=" + a.paused + " vol=" + a.volume + " loop=" + a.loop;
      }, 40);
    `;
    const out = await runTitle(js, 1800);
    const frozen = num(out, "frozen");
    expect(frozen, out).toBeGreaterThan(100);
    expect(out).toContain("paused=false");
    expect(out).toContain("vol=0.5");
    expect(out).toContain("loop=true");
    expect(num(out, "t"), out).toBeGreaterThan(frozen); // continuou depois do pause
  }, 90000);

  it("várias instâncias tocam juntas", async () => {
    const js = `
      const list = [];
      for (let i = 0; i < 5; i++) { const a = new Audio("longo.wav"); a.play(); list.push(a); }
      setInterval(function () {
        let n = 0;
        for (const a of list) if (!a.paused) n++;
        document.title = "tocando=" + n;
      }, 40);
    `;
    expect(await runTitle(js, 400)).toBe("tocando=5");
  }, 90000);
});
