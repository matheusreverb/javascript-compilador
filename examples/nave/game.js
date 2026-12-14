// Nave contra meteoros em WebGL: sprites de um atlas PNG desenhados em lote (um drawArrays por quadro),
// estrelas rolando na GPU, HUD em HTML. A: piloto automatico, B: +1000 sprites para medir desempenho.
const W = 640;
const H = 400;
const CAP = 2048; // quads por quadro
const STAR_LAYERS = 3;
const STARS_PER_LAYER = 30;

const gl = document.getElementById("tela").getContext("webgl");
const hud = document.getElementById("hud");
const msg = document.getElementById("msg");

function shader(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

const FRAG = [
  "precision mediump float;",
  "varying vec2 vUv;",
  "uniform sampler2D uTex;",
  "uniform float uAlpha;",
  "void main() {",
  "  vec4 c = texture2D(uTex, vUv);",
  "  gl_FragColor = vec4(c.rgb, c.a * uAlpha);",
  "}",
].join("\n");

function program(vertexSrc) {
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vertexSrc));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p);
  gl.uniform2f(gl.getUniformLocation(p, "uRes"), W, H);
  gl.uniform1i(gl.getUniformLocation(p, "uTex"), 0);
  return p;
}

// sprites: posicao em pixels e uv de um atlas
const prog = program([
  "attribute vec2 aPos;",
  "attribute vec2 aUv;",
  "uniform vec2 uRes;",
  "varying vec2 vUv;",
  "void main() {",
  "  vUv = aUv;",
  "  gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0);",
  "}",
].join("\n"));
const aPos = gl.getAttribLocation(prog, "aPos");
const aUv = gl.getAttribLocation(prog, "aUv");
const uAlpha = gl.getUniformLocation(prog, "uAlpha");

// estrelas: centro + canto por vertice; a rolagem (com volta ao topo) e feita na GPU, uma vez por estrela
const starProg = program([
  "attribute vec2 aCenter;",
  "attribute vec2 aCorner;",
  "uniform vec2 uRes;",
  "uniform float uShift;",
  "uniform float uSize;",
  "varying vec2 vUv;",
  "void main() {",
  "  float y = mod(aCenter.y + uShift, uRes.y + 16.0) - 8.0;",
  "  vec2 p = vec2(aCenter.x, y) + aCorner * uSize;",
  "  vUv = vec2(3.0 + aCorner.x * 0.5 + 0.5, aCorner.y * 0.5 + 0.5) * vec2(0.25, 1.0);",
  "  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);",
  "}",
].join("\n"));
const sCenter = gl.getAttribLocation(starProg, "aCenter");
const sCorner = gl.getAttribLocation(starProg, "aCorner");
const sShift = gl.getUniformLocation(starProg, "uShift");
const sSize = gl.getUniformLocation(starProg, "uSize");
const sAlpha = gl.getUniformLocation(starProg, "uAlpha");

// textura: atlas de 4 sprites de 32x32 (nave, meteoro, tiro, estrela)
const tex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, tex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, document.getElementById("sprites"));
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
gl.enable(gl.BLEND);
gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

let seed = 987654321;
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}

// ---- lote de quads: x, y, u, v por vertice, 6 vertices por quad ----
const verts = new Array(CAP * 24).fill(0);
let nq = 0;

function quad(cell, cx, cy, w, h) {
  if (nq >= CAP) return;
  const x0 = cx - w / 2;
  const x1 = x0 + w;
  const y0 = cy - h / 2;
  const y1 = y0 + h;
  const u0 = cell * 0.25;
  const u1 = u0 + 0.25;
  let o = nq * 24;
  verts[o] = x0; verts[o + 1] = y0; verts[o + 2] = u0; verts[o + 3] = 0;
  verts[o + 4] = x1; verts[o + 5] = y0; verts[o + 6] = u1; verts[o + 7] = 0;
  verts[o + 8] = x0; verts[o + 9] = y1; verts[o + 10] = u0; verts[o + 11] = 1;
  verts[o + 12] = x1; verts[o + 13] = y0; verts[o + 14] = u1; verts[o + 15] = 0;
  verts[o + 16] = x1; verts[o + 17] = y1; verts[o + 18] = u1; verts[o + 19] = 1;
  verts[o + 20] = x0; verts[o + 21] = y1; verts[o + 22] = u0; verts[o + 23] = 1;
  nq++;
}

const spriteBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf);
gl.bufferData(gl.ARRAY_BUFFER, CAP * 24 * 4, gl.DYNAMIC_DRAW);

// estrelas: camadas estaticas; cada vertice leva o centro da estrela e o canto (-1 ou 1)
const starBuf = gl.createBuffer();
{
  const CORNERS = [-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1];
  const sv = [];
  for (let l = 0; l < STAR_LAYERS; l++) {
    for (let i = 0; i < STARS_PER_LAYER; i++) {
      const cx = rnd() * W;
      const cy = rnd() * H;
      for (let k = 0; k < 6; k++) sv.push(cx, cy, CORNERS[k * 2], CORNERS[k * 2 + 1]);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, starBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(sv), gl.STATIC_DRAW);
}

function attribs(a, b) {
  gl.enableVertexAttribArray(a);
  gl.enableVertexAttribArray(b);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 16, 0);
  gl.vertexAttribPointer(b, 2, gl.FLOAT, false, 16, 8);
}

// ---- sons ----
// cada efeito tem algumas instancias de Audio (uma por voz), usadas em rodizio, para repetir sem cortar o anterior
let soundOn = true;
function makeSfx(file, n, vol) {
  const pool = [];
  for (let i = 0; i < n; i++) {
    const a = new Audio(file);
    a.volume = vol;
    pool.push(a);
  }
  let next = 0;
  return function () {
    if (!soundOn) return;
    const a = pool[next];
    next = (next + 1) % n;
    a.currentTime = 0;
    a.play();
  };
}
const sfxShot = makeSfx("tiro.wav", 4, 0.3);
const sfxBoom = makeSfx("explosao.wav", 4, 0.6);
const sfxHit = makeSfx("dano.wav", 2, 0.9);
const music = new Audio("musica.wav");
music.loop = true;
music.volume = 0.25;
music.play();

// ---- jogo ----
const keys = {};
let player, bullets, enemies, debris;
let score, lives, level, over, auto, stress;
let spawnT, time;

function reset() {
  player = { x: W / 2, y: H - 44, cool: 0, inv: 0 };
  bullets = [];
  enemies = [];
  score = 0;
  lives = 3;
  level = 1;
  over = false;
  spawnT = 0.5;
  time = 0;
  msg.textContent = "";
}

function setStress(on) {
  stress = on;
  debris = [];
  if (on) {
    for (let i = 0; i < 1000; i++) {
      debris.push({ x: rnd() * W, y: rnd() * H, vx: (rnd() - 0.5) * 240, vy: (rnd() - 0.5) * 240, s: 8 + rnd() * 10 });
    }
  }
}

function spawn() {
  const size = 22 + rnd() * 22;
  enemies.push({
    x: size + rnd() * (W - 2 * size),
    y: -size,
    vx: (rnd() - 0.5) * 60,
    vy: 70 + rnd() * 50 + level * 12,
    s: size,
    hp: size > 36 ? 2 : 1,
  });
}

function autopilot() {
  // desvia do meteoro mais perigoso a frente; sem perigo, alinha com o mais proximo
  let move = 0;
  let near = null;
  let nearD = 1e9;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const dy = player.y - e.y;
    if (dy < -10 || dy > 170) continue;
    const dx = e.x - player.x;
    if (Math.abs(dx) < e.s / 2 + 34 && dy < nearD) {
      nearD = dy;
      near = e;
    }
  }
  if (near !== null && nearD < 150) {
    move = near.x >= player.x ? -1 : 1;
    if (player.x < 40) move = 1;
    if (player.x > W - 40) move = -1;
  } else {
    let tgt = null;
    let best = 1e9;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.y > 0 && e.y < player.y - 20 && player.y - e.y < best) {
        best = player.y - e.y;
        tgt = e;
      }
    }
    if (tgt !== null) move = tgt.x < player.x - 6 ? -1 : tgt.x > player.x + 6 ? 1 : 0;
  }
  return move;
}

function update(dt) {
  if (over) return;
  time += dt;
  level = 1 + Math.floor(time / 15);

  let mx = 0;
  let my = 0;
  let fire = !!keys[" "];
  if (keys["ArrowLeft"] || keys["a"] || keys["A"]) mx -= 1;
  if (keys["ArrowRight"] || keys["d"] || keys["D"]) mx += 1;
  if (keys["ArrowUp"] || keys["w"] || keys["W"]) my -= 1;
  if (keys["ArrowDown"] || keys["s"] || keys["S"]) my += 1;
  if (auto) {
    mx = autopilot();
    my = 0;
    fire = true;
  }
  player.x = Math.max(18, Math.min(W - 18, player.x + mx * 260 * dt));
  player.y = Math.max(40, Math.min(H - 20, player.y + my * 200 * dt));
  if (player.inv > 0) player.inv -= dt;
  player.cool -= dt;
  if (fire && player.cool <= 0) {
    bullets.push({ x: player.x, y: player.y - 22 });
    player.cool = 0.16;
    sfxShot();
  }

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.y -= 480 * dt;
    if (b.y < -20) bullets.splice(i, 1);
  }

  spawnT -= dt;
  if (spawnT <= 0) {
    spawn();
    spawnT = Math.max(0.22, 0.85 - level * 0.07);
  }

  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    if (e.x < e.s / 2 || e.x > W - e.s / 2) e.vx = -e.vx;
    if (e.y > H + e.s) {
      enemies.splice(i, 1);
      continue;
    }
    let dead = false;
    for (let j = bullets.length - 1; j >= 0; j--) {
      const b = bullets[j];
      if (Math.abs(b.x - e.x) < e.s / 2 + 3 && Math.abs(b.y - e.y) < e.s / 2 + 8) {
        bullets.splice(j, 1);
        e.hp--;
        if (e.hp <= 0) {
          dead = true;
          score += 10 * level;
          sfxBoom();
        }
        break;
      }
    }
    if (dead) {
      enemies.splice(i, 1);
      continue;
    }
    if (player.inv <= 0 && Math.abs(e.x - player.x) < e.s / 2 + 8 && Math.abs(e.y - player.y) < e.s / 2 + 10) {
      enemies.splice(i, 1);
      lives--;
      player.inv = 1.5;
      sfxHit();
      if (lives <= 0) {
        over = true;
        msg.textContent = "FIM DE JOGO - placar " + score + ". Pressione R para recomecar.";
      }
    }
  }

  if (stress) {
    for (let i = 0; i < debris.length; i++) {
      const d = debris[i];
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.x < 0 || d.x > W) d.vx = -d.vx;
      if (d.y < 0 || d.y > H) d.vy = -d.vy;
    }
  }
}

function render(t) {
  nq = 0;
  if (stress) {
    for (let i = 0; i < debris.length; i++) quad(1, debris[i].x, debris[i].y, debris[i].s, debris[i].s);
  }
  for (let i = 0; i < enemies.length; i++) quad(1, enemies[i].x, enemies[i].y, enemies[i].s, enemies[i].s);
  for (let i = 0; i < bullets.length; i++) quad(2, bullets[i].x, bullets[i].y, 12, 28);
  if (!over && (player.inv <= 0 || Math.floor(t / 80) % 2 === 0)) quad(0, player.x, player.y, 40, 40);

  gl.viewport(0, 0, W, H);
  gl.clearColor(0.04, 0.05, 0.1, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);

  // estrelas
  gl.useProgram(starProg);
  gl.bindBuffer(gl.ARRAY_BUFFER, starBuf);
  attribs(sCenter, sCorner);
  gl.uniform1f(sAlpha, 0.8);
  for (let l = 0; l < STAR_LAYERS; l++) {
    gl.uniform1f(sShift, (t / 1000) * (18 + l * 38));
    gl.uniform1f(sSize, 1 + l);
    gl.drawArrays(gl.TRIANGLES, l * STARS_PER_LAYER * 6, STARS_PER_LAYER * 6);
  }

  // sprites do jogo
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts);
  attribs(aPos, aUv);
  gl.uniform1f(uAlpha, 1);
  gl.drawArrays(gl.TRIANGLES, 0, nq * 6);
}

window.addEventListener("keydown", (e) => {
  const k = e.key === "Spacebar" || e.code === "Space" ? " " : e.key;
  keys[k] = true;
  if (k === "a" || k === "A") {
    auto = !auto;
  } else if (k === "b" || k === "B") {
    setStress(!stress);
  } else if (k === "r" || k === "R") {
    reset();
  } else if (k === "m" || k === "M") {
    soundOn = !soundOn;
    music.muted = !soundOn;
  }
});
window.addEventListener("keyup", (e) => {
  const k = e.key === "Spacebar" || e.code === "Space" ? " " : e.key;
  keys[k] = false;
});

let last = 0;
let frames = 0;
let winStart = 0;
let worst = 0;
let fps = 0;
let hudAt = 0;

function frame(t) {
  if (last === 0) {
    last = t;
    winStart = t;
  }
  let dt = (t - last) / 1000;
  last = t;
  if (dt > 0.05) dt = 0.05;
  if (dt * 1000 > worst) worst = dt * 1000;
  update(dt);
  render(t);
  frames++;
  if (t - winStart >= 1000) {
    fps = Math.round((frames * 1000) / (t - winStart));
    document.title = "fps=" + fps + " pior=" + Math.round(worst) + "ms placar=" + score + " vidas=" + lives + " sprites=" + nq + " musica=" + (music.paused ? "parada" : music.currentTime.toFixed(1));
    winStart = t;
    frames = 0;
    worst = 0;
  }
  if (t - hudAt >= 250) {
    hudAt = t;
    hud.textContent = "Placar: " + score + "   Vidas: " + lives + "   Nivel: " + level + "   FPS: " + fps + "   Sprites: " + nq + (auto ? "   [auto]" : "") + (stress ? "   [carga]" : "");
  }
  requestAnimationFrame(frame);
}

auto = false;
stress = false;
debris = [];
reset();
requestAnimationFrame(frame);
