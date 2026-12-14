/**
 * WebGL 1 do mini navegador: `canvas.getContext("webgl")` devolve um contexto cujos metodos viram chamadas ao OpenGL do
 * Windows (ver rt-gl.ts). So entra na pagina quando o JS usa getContext. Cada chamada resolve a funcao pelo nome
 * (opengl32.dll ou wglGetProcAddress) uma unica vez e a chama por ponteiro com argumentos inteiros; valores float
 * vao por memoria (glUniform1fv, glClearBufferfv...), por isso lineWidth, depthRange, polygonOffset, blendColor e
 * sampleCoverage ainda nao fazem nada.
 *
 * O GLSL do WebGL (ES 1.00) e traduzido para o GLSL 1.20 do desktop: ganha `#version 120`, e `precision` e
 * lowp/mediump/highp somem. Shaders que ja trazem `#version` seguem como estao.
 *
 * Varios contextos dividem o mesmo contexto OpenGL (programas, buffers e texturas sao compartilhados).
 */
export const GL_SOURCE = String.raw`
const __GLC = {
  DEPTH_BUFFER_BIT: 0x100, STENCIL_BUFFER_BIT: 0x400, COLOR_BUFFER_BIT: 0x4000,
  POINTS: 0, LINES: 1, LINE_LOOP: 2, LINE_STRIP: 3, TRIANGLES: 4, TRIANGLE_STRIP: 5, TRIANGLE_FAN: 6,
  ZERO: 0, ONE: 1, SRC_COLOR: 0x300, ONE_MINUS_SRC_COLOR: 0x301, SRC_ALPHA: 0x302, ONE_MINUS_SRC_ALPHA: 0x303,
  DST_ALPHA: 0x304, ONE_MINUS_DST_ALPHA: 0x305, DST_COLOR: 0x306, ONE_MINUS_DST_COLOR: 0x307, SRC_ALPHA_SATURATE: 0x308,
  FUNC_ADD: 0x8006, FUNC_SUBTRACT: 0x800a, FUNC_REVERSE_SUBTRACT: 0x800b,
  ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STREAM_DRAW: 0x88e0, STATIC_DRAW: 0x88e4, DYNAMIC_DRAW: 0x88e8,
  FRONT: 0x404, BACK: 0x405, FRONT_AND_BACK: 0x408,
  CULL_FACE: 0xb44, BLEND: 0xbe2, DITHER: 0xbd0, STENCIL_TEST: 0xb90, DEPTH_TEST: 0xb71, SCISSOR_TEST: 0xc11, POLYGON_OFFSET_FILL: 0x8037,
  CW: 0x900, CCW: 0x901,
  NEVER: 0x200, LESS: 0x201, EQUAL: 0x202, LEQUAL: 0x203, GREATER: 0x204, NOTEQUAL: 0x205, GEQUAL: 0x206, ALWAYS: 0x207,
  KEEP: 0x1e00, REPLACE: 0x1e01, INCR: 0x1e02, DECR: 0x1e03, INVERT: 0x150a, INCR_WRAP: 0x8507, DECR_WRAP: 0x8508,
  BYTE: 0x1400, UNSIGNED_BYTE: 0x1401, SHORT: 0x1402, UNSIGNED_SHORT: 0x1403, INT: 0x1404, UNSIGNED_INT: 0x1405, FLOAT: 0x1406,
  DEPTH_COMPONENT: 0x1902, ALPHA: 0x1906, RGB: 0x1907, RGBA: 0x1908, LUMINANCE: 0x1909, LUMINANCE_ALPHA: 0x190a,
  FRAGMENT_SHADER: 0x8b30, VERTEX_SHADER: 0x8b31, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82, DELETE_STATUS: 0x8b80,
  VALIDATE_STATUS: 0x8b83, ATTACHED_SHADERS: 0x8b85, ACTIVE_UNIFORMS: 0x8b86, ACTIVE_ATTRIBUTES: 0x8b89, SHADER_TYPE: 0x8b4f,
  TEXTURE_2D: 0xde1, TEXTURE_CUBE_MAP: 0x8513, TEXTURE0: 0x84c0, TEXTURE1: 0x84c1, TEXTURE2: 0x84c2, TEXTURE3: 0x84c3,
  TEXTURE_MAG_FILTER: 0x2800, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600, LINEAR: 0x2601, NEAREST_MIPMAP_NEAREST: 0x2700, LINEAR_MIPMAP_NEAREST: 0x2701,
  NEAREST_MIPMAP_LINEAR: 0x2702, LINEAR_MIPMAP_LINEAR: 0x2703, REPEAT: 0x2901, CLAMP_TO_EDGE: 0x812f, MIRRORED_REPEAT: 0x8370,
  FRAMEBUFFER: 0x8d40, RENDERBUFFER: 0x8d41, COLOR_ATTACHMENT0: 0x8ce0, DEPTH_ATTACHMENT: 0x8d00, STENCIL_ATTACHMENT: 0x8d20,
  DEPTH_STENCIL_ATTACHMENT: 0x821a, FRAMEBUFFER_COMPLETE: 0x8cd5, DEPTH_COMPONENT16: 0x81a5, DEPTH_STENCIL: 0x84f9,
  RGBA4: 0x8056, RGB5_A1: 0x8057, RGB565: 0x8d62, STENCIL_INDEX8: 0x8d48,
  UNPACK_ALIGNMENT: 0xcf5, PACK_ALIGNMENT: 0xd05, UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  NO_ERROR: 0, INVALID_ENUM: 0x500, INVALID_VALUE: 0x501, INVALID_OPERATION: 0x502, OUT_OF_MEMORY: 0x505,
  MAX_TEXTURE_SIZE: 0xd33, MAX_VERTEX_ATTRIBS: 0x8869, MAX_TEXTURE_IMAGE_UNITS: 0x8872, VIEWPORT: 0xba2,
  VERSION: 0x1f02, VENDOR: 0x1f00, RENDERER: 0x1f01,
};
const __glF = {};
let __glCur = -1;
let __glReady = 0;

class __GLObj {
  constructor(id) { this._id = id; }
}

// chama a funcao do OpenGL pelo nome (resolvida uma vez) com argumentos inteiros
function __glC(name, args) {
  let f = __glF[name];
  if (f === undefined) {
    f = __glfn(name);
    __glF[name] = f;
  }
  if (f === 0) throw new Error("WebGL: funcao indisponivel nesta placa de video: " + name);
  return __glcall(f, args);
}

// bytes por elemento de um array tipado (0 = array comum, enviado como float32)
function __glSize(tt) {
  if (tt === 0 || tt === 8 || tt === 6 || tt === 7) return 4;
  if (tt <= 3) return 1;
  if (tt <= 5) return 2;
  return 8;
}

// GLSL ES 1.00 -> GLSL 1.20 do desktop
function __glFixSrc(src) {
  let s = String(src);
  if (/^\s*#version/.test(s)) return s;
  s = s.replace(/\bprecision\s+(lowp|mediump|highp)\s+\w+\s*;/g, "");
  s = s.replace(/\b(lowp|mediump|highp)\s+/g, "");
  return "#version 120\n" + s;
}

// texto de ate max caracteres escrito pelo OpenGL em addr
function __glText(addr, n) {
  let out = "";
  for (let i = 0; i < n; i++) out += String.fromCharCode(__glget(addr + i) & 255);
  return out;
}

class __WebGL {
  constructor(canvas, id) {
    this.canvas = canvas;
    this._cv = id;
    this._clr = [0, 0, 0, 0];
    this._cd = 1;
    this._cs = 0;
    this._vp = [0, 0, 300, 150];
    this._flipY = false;
    this._err = 0;
    for (const k in __GLC) this[k] = __GLC[k];
  }
  get drawingBufferWidth() { return this.canvas._imgSize(0); }
  get drawingBufferHeight() { return this.canvas._imgSize(1); }
  _use() {
    if (__glCur !== this._cv) {
      __glbind(this._cv);
      __glCur = this._cv;
      __glC("glViewport", this._vp);
    }
  }
  _resized() {
    const w = this.canvas._imgSize(0) | 0;
    const h = this.canvas._imgSize(1) | 0;
    __glresize(this._cv, w, h);
    this._vp = [0, 0, w, h];
    if (__glCur === this._cv) __glC("glViewport", this._vp);
  }
  isContextLost() { return false; }
  getContextAttributes() {
    return { alpha: true, antialias: false, depth: true, stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: false, failIfMajorPerformanceCaveat: false };
  }
  getSupportedExtensions() { return []; }
  getExtension(name) { return null; }
  getError() {
    this._use();
    const e = this._err;
    if (e !== 0) {
      this._err = 0;
      return e;
    }
    return __glC("glGetError", []);
  }
  getParameter(p) {
    this._use();
    if (p === 0x1f02) return "WebGL 1.0";
    if (p === 0x1f00) return "js-native";
    if (p === 0x1f01) return "OpenGL";
    if (p === 0xba2) return this._vp.slice();
    const s = __glscratch();
    __glC("glGetIntegerv", [p, s]);
    return __glget(s);
  }
  flush() { this._use(); __glC("glFlush", []); }
  finish() { this._use(); __glC("glFinish", []); }

  // ---- estado ----
  viewport(x, y, w, h) {
    this._vp = [x | 0, y | 0, w | 0, h | 0];
    if (__glCur === this._cv) __glC("glViewport", this._vp);
  }
  scissor(x, y, w, h) { this._use(); __glC("glScissor", [x | 0, y | 0, w | 0, h | 0]); }
  enable(c) { this._use(); __glC("glEnable", [c]); }
  disable(c) { this._use(); __glC("glDisable", [c]); }
  blendFunc(s, d) { this._use(); __glC("glBlendFunc", [s, d]); }
  blendFuncSeparate(a, b, c, d) { this._use(); __glC("glBlendFuncSeparate", [a, b, c, d]); }
  blendEquation(m) { this._use(); __glC("glBlendEquation", [m]); }
  blendEquationSeparate(a, b) { this._use(); __glC("glBlendEquationSeparate", [a, b]); }
  depthFunc(f) { this._use(); __glC("glDepthFunc", [f]); }
  depthMask(f) { this._use(); __glC("glDepthMask", [f ? 1 : 0]); }
  colorMask(r, g, b, a) { this._use(); __glC("glColorMask", [r ? 1 : 0, g ? 1 : 0, b ? 1 : 0, a ? 1 : 0]); }
  cullFace(m) { this._use(); __glC("glCullFace", [m]); }
  frontFace(m) { this._use(); __glC("glFrontFace", [m]); }
  stencilFunc(f, r, m) { this._use(); __glC("glStencilFunc", [f, r | 0, m | 0]); }
  stencilOp(a, b, c) { this._use(); __glC("glStencilOp", [a, b, c]); }
  stencilMask(m) { this._use(); __glC("glStencilMask", [m | 0]); }
  lineWidth(w) {}
  depthRange(n, f) {}
  polygonOffset(a, b) {}
  blendColor(r, g, b, a) {}
  sampleCoverage(v, i) {}
  hint(t, m) {}
  clearColor(r, g, b, a) { this._clr = [r, g, b, a]; }
  clearDepth(d) { this._cd = d; }
  clearStencil(s) { this._cs = s | 0; }
  clear(mask) {
    this._use();
    const s = __glscratch();
    if (mask & 0x4000) {
      for (let i = 0; i < 4; i++) __glputf(s + i * 4, this._clr[i]);
      __glC("glClearBufferfv", [0x1800, 0, s]);
    }
    if (mask & 0x100) {
      __glputf(s, this._cd);
      __glC("glClearBufferfv", [0x1801, 0, s]);
    }
    if (mask & 0x400) {
      __glput(s, this._cs);
      __glC("glClearBufferiv", [0x1802, 0, s]);
    }
  }

  // ---- buffers ----
  _gen(fn) {
    this._use();
    const s = __glscratch();
    __glC(fn, [1, s]);
    return new __GLObj(__glget(s));
  }
  _del(fn, o) {
    if (!o) return;
    this._use();
    const s = __glscratch();
    __glput(s, o._id);
    __glC(fn, [1, s]);
  }
  createBuffer() { return this._gen("glGenBuffers"); }
  deleteBuffer(b) { this._del("glDeleteBuffers", b); }
  bindBuffer(t, b) { this._use(); __glC("glBindBuffer", [t, b ? b._id : 0]); }
  bufferData(t, d, u) {
    this._use();
    if (typeof d === "number") {
      __glC("glBufferData", [t, d, 0, u]);
      return;
    }
    const tt = __tisty(d);
    __glC("glBufferData", [t, d.length * __glSize(tt), __glbuf(d, tt), u]);
  }
  bufferSubData(t, off, d) {
    this._use();
    const tt = __tisty(d);
    __glC("glBufferSubData", [t, off, d.length * __glSize(tt), __glbuf(d, tt)]);
  }
  enableVertexAttribArray(i) { this._use(); __glC("glEnableVertexAttribArray", [i]); }
  disableVertexAttribArray(i) { this._use(); __glC("glDisableVertexAttribArray", [i]); }
  vertexAttribPointer(i, size, type, norm, stride, off) {
    this._use();
    __glC("glVertexAttribPointer", [i, size, type, norm ? 1 : 0, stride, off]);
  }
  drawArrays(mode, first, count) { this._use(); __glC("glDrawArrays", [mode, first, count]); }
  drawElements(mode, count, type, off) { this._use(); __glC("glDrawElements", [mode, count, type, off]); }

  // ---- shaders e programas ----
  createShader(type) {
    this._use();
    const o = new __GLObj(__glC("glCreateShader", [type]));
    o._type = type;
    o._src = "";
    return o;
  }
  shaderSource(sh, src) {
    this._use();
    sh._src = String(src);
    __glC("glShaderSource", [sh._id, 1, __glcs(__glFixSrc(sh._src), 1), 0]);
  }
  getShaderSource(sh) { return sh._src; }
  compileShader(sh) { this._use(); __glC("glCompileShader", [sh._id]); }
  getShaderParameter(sh, p) {
    this._use();
    const s = __glscratch();
    __glC("glGetShaderiv", [sh._id, p, s]);
    const v = __glget(s);
    return p === 0x8b81 || p === 0x8b80 ? v !== 0 : v;
  }
  getShaderInfoLog(sh) {
    this._use();
    const s = __glscratch();
    __glC("glGetShaderInfoLog", [sh._id, 700, s, s + 16]);
    return __glText(s + 16, __glget(s));
  }
  deleteShader(sh) { if (sh) { this._use(); __glC("glDeleteShader", [sh._id]); } }
  createProgram() { this._use(); return new __GLObj(__glC("glCreateProgram", [])); }
  attachShader(p, sh) { this._use(); __glC("glAttachShader", [p._id, sh._id]); }
  detachShader(p, sh) { this._use(); __glC("glDetachShader", [p._id, sh._id]); }
  linkProgram(p) { this._use(); __glC("glLinkProgram", [p._id]); }
  validateProgram(p) { this._use(); __glC("glValidateProgram", [p._id]); }
  useProgram(p) { this._use(); __glC("glUseProgram", [p ? p._id : 0]); }
  deleteProgram(p) { if (p) { this._use(); __glC("glDeleteProgram", [p._id]); } }
  getProgramParameter(p, pn) {
    this._use();
    const s = __glscratch();
    __glC("glGetProgramiv", [p._id, pn, s]);
    const v = __glget(s);
    return pn === 0x8b82 || pn === 0x8b83 || pn === 0x8b80 ? v !== 0 : v;
  }
  getProgramInfoLog(p) {
    this._use();
    const s = __glscratch();
    __glC("glGetProgramInfoLog", [p._id, 700, s, s + 16]);
    return __glText(s + 16, __glget(s));
  }
  getAttribLocation(p, name) { this._use(); return __glC("glGetAttribLocation", [p._id, __glcs(name, 0)]); }
  bindAttribLocation(p, i, name) { this._use(); __glC("glBindAttribLocation", [p._id, i, __glcs(name, 0)]); }
  getUniformLocation(p, name) {
    this._use();
    const l = __glC("glGetUniformLocation", [p._id, __glcs(name, 0)]);
    return l < 0 ? null : new __GLObj(l);
  }

  // ---- uniforms ----
  _uf(n, l, x, y, z, w) {
    if (l === null || l === undefined) return;
    this._use();
    const s = __glscratch();
    __glputf(s, x);
    if (n > 1) __glputf(s + 4, y);
    if (n > 2) __glputf(s + 8, z);
    if (n > 3) __glputf(s + 12, w);
    __glC("glUniform" + n + "fv", [l._id, 1, s]);
  }
  uniform1f(l, x) { this._uf(1, l, x, 0, 0, 0); }
  uniform2f(l, x, y) { this._uf(2, l, x, y, 0, 0); }
  uniform3f(l, x, y, z) { this._uf(3, l, x, y, z, 0); }
  uniform4f(l, x, y, z, w) { this._uf(4, l, x, y, z, w); }
  uniform1i(l, x) { if (l) { this._use(); __glC("glUniform1i", [l._id, x | 0]); } }
  uniform2i(l, x, y) { if (l) { this._use(); __glC("glUniform2i", [l._id, x | 0, y | 0]); } }
  uniform3i(l, x, y, z) { if (l) { this._use(); __glC("glUniform3i", [l._id, x | 0, y | 0, z | 0]); } }
  uniform4i(l, x, y, z, w) { if (l) { this._use(); __glC("glUniform4i", [l._id, x | 0, y | 0, z | 0, w | 0]); } }
  _ufv(n, l, a) {
    if (!l) return;
    this._use();
    __glC("glUniform" + n + "fv", [l._id, (a.length / n) | 0, __glbuf(a, 8)]);
  }
  uniform1fv(l, a) { this._ufv(1, l, a); }
  uniform2fv(l, a) { this._ufv(2, l, a); }
  uniform3fv(l, a) { this._ufv(3, l, a); }
  uniform4fv(l, a) { this._ufv(4, l, a); }
  _uiv(n, l, a) {
    if (!l) return;
    this._use();
    __glC("glUniform" + n + "iv", [l._id, (a.length / n) | 0, __glbuf(a, 6)]);
  }
  uniform1iv(l, a) { this._uiv(1, l, a); }
  uniform2iv(l, a) { this._uiv(2, l, a); }
  uniform3iv(l, a) { this._uiv(3, l, a); }
  uniform4iv(l, a) { this._uiv(4, l, a); }
  _um(n, l, t, a) {
    if (!l) return;
    this._use();
    __glC("glUniformMatrix" + n + "fv", [l._id, (a.length / (n * n)) | 0, t ? 1 : 0, __glbuf(a, 8)]);
  }
  uniformMatrix2fv(l, t, a) { this._um(2, l, t, a); }
  uniformMatrix3fv(l, t, a) { this._um(3, l, t, a); }
  uniformMatrix4fv(l, t, a) { this._um(4, l, t, a); }

  // ---- texturas ----
  createTexture() { return this._gen("glGenTextures"); }
  deleteTexture(t) { this._del("glDeleteTextures", t); }
  bindTexture(t, tex) { this._use(); __glC("glBindTexture", [t, tex ? tex._id : 0]); }
  activeTexture(u) { this._use(); __glC("glActiveTexture", [u]); }
  texParameteri(t, p, v) { this._use(); __glC("glTexParameteri", [t, p, v | 0]); }
  texParameterf(t, p, v) { this._use(); __glC("glTexParameteri", [t, p, v | 0]); }
  generateMipmap(t) { this._use(); __glC("glGenerateMipmap", [t]); }
  pixelStorei(p, v) {
    if (p === 0x9240) this._flipY = !!v;
    else if (p === 0x9241 || p === 0x9243) return;
    else {
      this._use();
      __glC("glPixelStorei", [p, v | 0]);
    }
  }
  // fonte de imagem: um <img> com PNG embutido
  _src(s) {
    const i = s !== null && s !== undefined && s.tag === "img" ? __imgInfo(s) : null;
    if (i === null || i.data === null) throw new TypeError("texImage2D: so aceita <img> com um PNG embutido");
    return i;
  }
  texImage2D(...a) {
    this._use();
    if (a.length >= 9) {
      const px = a[8];
      const ptr = px === null || px === undefined ? 0 : __glbuf(px, __tisty(px));
      __glC("glTexImage2D", [a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], ptr]);
      return;
    }
    const i = this._src(a[5]);
    __glC("glTexImage2D", [a[0], a[1], a[2], i.w, i.h, 0, a[3], a[4], __glimgptr(i.data, i.w, this._flipY ? -i.h : i.h)]);
  }
  texSubImage2D(...a) {
    this._use();
    if (a.length >= 9) {
      const px = a[8];
      __glC("glTexSubImage2D", [a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], __glbuf(px, __tisty(px))]);
      return;
    }
    const i = this._src(a[6]);
    __glC("glTexSubImage2D", [a[0], a[1], a[2], a[3], i.w, i.h, a[4], a[5], __glimgptr(i.data, i.w, this._flipY ? -i.h : i.h)]);
  }

  // ---- framebuffers ----
  createFramebuffer() { return this._gen("glGenFramebuffers"); }
  deleteFramebuffer(f) { this._del("glDeleteFramebuffers", f); }
  bindFramebuffer(t, f) { this._use(); __glC("glBindFramebuffer", [t, f ? f._id : __glfbo(this._cv)]); }
  framebufferTexture2D(t, att, tt, tex, lv) { this._use(); __glC("glFramebufferTexture2D", [t, att, tt, tex ? tex._id : 0, lv | 0]); }
  framebufferRenderbuffer(t, att, rt, rb) { this._use(); __glC("glFramebufferRenderbuffer", [t, att, rt, rb ? rb._id : 0]); }
  checkFramebufferStatus(t) { this._use(); return __glC("glCheckFramebufferStatus", [t]); }
  createRenderbuffer() { return this._gen("glGenRenderbuffers"); }
  deleteRenderbuffer(r) { this._del("glDeleteRenderbuffers", r); }
  bindRenderbuffer(t, r) { this._use(); __glC("glBindRenderbuffer", [t, r ? r._id : 0]); }
  renderbufferStorage(t, f, w, h) { this._use(); __glC("glRenderbufferStorage", [t, f === 0x84f9 ? 0x88f0 : f, w | 0, h | 0]); }
}

__glHook = function (canvas, attrs) {
  if (__glReady === 0) __glReady = __glopen();
  if (__glReady !== 1) return null;
  const id = __glnew(canvas._imgSize(0) | 0, canvas._imgSize(1) | 0);
  if (id < 0) return null;
  const gl = new __WebGL(canvas, id);
  gl._vp = [0, 0, canvas._imgSize(0) | 0, canvas._imgSize(1) | 0];
  gl._use();
  return gl;
};
`;
