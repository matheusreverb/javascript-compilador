/**
 * `new Audio("som.wav")` do mini navegador. Os arquivos WAV usados (literais ".wav" no JS ou `data:audio/wav`) entram
 * no .exe já convertidos para PCM de 16 bits a 44100 Hz (audio/wav.ts) e são tocados por um mixer sobre o waveOut do
 * Windows (rt-audio.ts): várias instâncias tocam ao mesmo tempo, até 32 vozes.
 *
 * Suportado: play(), pause(), currentTime, duration, volume, muted, loop, paused, ended, cloneNode(), load(),
 * addEventListener/onended/onplay/onpause. Não suportado: MP3/OGG, playbackRate, AudioContext (Web Audio).
 */
export const AUDIO_SOURCE = String.raw`
let __sounds = {};
const __audioPlaying = [];
let __audioTimer = 0;
const __AUDIO_RATE = 44100;

function __audioBoot(sounds) {
  __sounds = sounds;
}

function __audioTick() {
  __aupump();
  for (let i = __audioPlaying.length - 1; i >= 0; i--) {
    const a = __audioPlaying[i];
    if (__aupos(a._tok) < 0) {
      __audioPlaying.splice(i, 1);
      a._tok = -1;
      a._pos = 0;
      a._ended = true;
      a._fire("ended");
    }
  }
  if (__audioPlaying.length === 0 && __audioTimer !== 0) {
    clearInterval(__audioTimer);
    __audioTimer = 0;
  }
}

class Audio {
  constructor(src) {
    this._src = src === undefined || src === null ? "" : String(src);
    this._tok = -1;
    this._pos = 0;
    this._vol = 1;
    this._muted = false;
    this._loop = false;
    this._ended = false;
    this._ls = {};
    this.onended = null;
    this.onplay = null;
    this.onpause = null;
    this.preload = "auto";
    this.autoplay = false;
    this.playbackRate = 1;
  }

  get src() { return this._src; }
  set src(v) {
    this._stop();
    this._src = String(v);
    this._pos = 0;
    this._ended = false;
  }
  get currentSrc() { return this._src; }
  get readyState() { return __sounds[this._src] === undefined ? 0 : 4; }
  get duration() {
    const s = __sounds[this._src];
    return s === undefined ? NaN : s[1] / __AUDIO_RATE;
  }
  get paused() { return this._tok < 0; }
  get ended() { return this._ended; }
  get currentTime() {
    return (this._tok >= 0 ? Math.max(0, __aupos(this._tok)) : this._pos) / __AUDIO_RATE;
  }
  set currentTime(t) {
    const s = __sounds[this._src];
    let f = Math.max(0, Math.round(t * __AUDIO_RATE));
    if (s !== undefined && f > s[1]) f = s[1];
    const wasPlaying = this._tok >= 0;
    this._stop();
    this._pos = f;
    this._ended = false;
    if (wasPlaying) this.play();
  }
  get volume() { return this._vol; }
  set volume(v) {
    this._vol = v < 0 ? 0 : v > 1 ? 1 : +v;
    this._apply();
  }
  get muted() { return this._muted; }
  set muted(v) {
    this._muted = !!v;
    this._apply();
  }
  get loop() { return this._loop; }
  set loop(v) {
    this._loop = !!v;
    this._apply();
  }

  _apply() {
    if (this._tok >= 0) __auset(this._tok, this._muted ? 0 : Math.round(this._vol * 256), this._loop ? 1 : 0);
  }

  _stop() {
    if (this._tok < 0) return;
    this._pos = Math.max(0, __aupos(this._tok));
    __austop(this._tok);
    this._tok = -1;
    const i = __audioPlaying.indexOf(this);
    if (i >= 0) __audioPlaying.splice(i, 1);
  }

  _fire(type) {
    const e = { type, target: this, currentTarget: this };
    const h = this["on" + type];
    if (typeof h === "function") h.call(this, e);
    const list = this._ls[type];
    if (list !== undefined) for (const fn of list.slice()) fn.call(this, e);
  }

  addEventListener(type, fn) {
    if (this._ls[type] === undefined) this._ls[type] = [];
    if (this._ls[type].indexOf(fn) < 0) this._ls[type].push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._ls[type];
    if (list === undefined) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  play() {
    const s = __sounds[this._src];
    if (s === undefined || this._tok >= 0 || s[1] === 0) return Promise.resolve();
    if (this._ended || this._pos >= s[1]) this._pos = 0;
    const tok = __auplay(s[2], s[1] * 4 + s[0], (this._muted ? 0 : Math.round(this._vol * 256)) | (this._loop ? 65536 : 0), this._pos);
    if (tok < 0) return Promise.resolve(); // sem dispositivo de audio ou sem vaga
    this._tok = tok;
    this._ended = false;
    __audioPlaying.push(this);
    if (__audioTimer === 0) __audioTimer = setInterval(__audioTick, 10);
    __aupump(); // o som sai ja, sem esperar o proximo tique
    this._fire("play");
    return Promise.resolve();
  }

  pause() {
    if (this._tok < 0) return;
    this._stop();
    this._fire("pause");
  }

  load() {
    this._stop();
    this._pos = 0;
    this._ended = false;
  }

  canPlayType(type) { return /wav/i.test(String(type)) ? "probably" : ""; }

  cloneNode() {
    const a = new Audio(this._src);
    a._vol = this._vol;
    a._muted = this._muted;
    a._loop = this._loop;
    return a;
  }
}
`;
