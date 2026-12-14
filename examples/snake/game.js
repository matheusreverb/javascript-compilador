const W = 24;
const H = 16;
const N = W * H;
const board = document.getElementById("tabuleiro");
const stats = document.getElementById("stats");
const cells = [];
const drawn = new Uint8Array(N);
const grid = new Uint8Array(N);
const CLASSES = ["c", "c corpo", "c cabeca", "c comida"];

for (let y = 0; y < H; y++) {
  const row = document.createElement("div");
  row.className = "linha";
  for (let x = 0; x < W; x++) {
    const cell = document.createElement("div");
    cell.className = "c";
    row.appendChild(cell);
    cells.push(cell);
  }
  board.appendChild(row);
}

let seed = 12345;
function rnd(n) {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
}

let snake = [];
let dir = 1;
let nextDir = 1;
let food = 0;
let score = 0;
let auto = false;
let turbo = false;
let dead = false;
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

function placeFood() {
  do {
    food = rnd(N);
  } while (grid[food] !== 0);
}

function reset() {
  grid.fill(0);
  snake = [8 * W + 4, 8 * W + 3, 8 * W + 2];
  for (const s of snake) grid[s] = 1;
  dir = 1;
  nextDir = 1;
  score = 0;
  dead = false;
  placeFood();
}

function free(x, y) {
  if (x < 0 || y < 0 || x >= W || y >= H) return false;
  return grid[y * W + x] === 0 || y * W + x === snake[snake.length - 1];
}

function think() {
  const head = snake[0];
  const hx = head % W;
  const hy = (head - hx) / W;
  const fx = food % W;
  const fy = (food - fx) / W;
  let best = -1;
  let bestD = 1e9;
  for (let d = 0; d < 4; d++) {
    if ((d + 2) % 4 === dir) continue;
    const nx = hx + DX[d];
    const ny = hy + DY[d];
    if (!free(nx, ny)) continue;
    const dist = Math.abs(nx - fx) + Math.abs(ny - fy);
    if (dist < bestD) {
      bestD = dist;
      best = d;
    }
  }
  if (best >= 0) nextDir = best;
}

function step() {
  if (dead) {
    reset();
    return;
  }
  if (auto) think();
  dir = nextDir;
  const head = snake[0];
  const nx = (head % W) + DX[dir];
  const ny = Math.floor(head / W) + DY[dir];
  if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
    dead = true;
    return;
  }
  const idx = ny * W + nx;
  const tail = snake[snake.length - 1];
  if (grid[idx] !== 0 && idx !== tail) {
    dead = true;
    return;
  }
  snake.unshift(idx);
  grid[idx] = 1;
  if (idx === food) {
    score++;
    placeFood();
  } else {
    const t = snake.pop();
    if (t !== idx) grid[t] = 0;
  }
}

function paint() {
  const now = new Uint8Array(N);
  for (let i = 0; i < snake.length; i++) now[snake[i]] = 1;
  now[snake[0]] = 2;
  now[food] = 3;
  for (let i = 0; i < N; i++) {
    if (now[i] !== drawn[i]) {
      drawn[i] = now[i];
      cells[i].className = CLASSES[now[i]];
    }
  }
}

window.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && dir !== 2) nextDir = 0;
  else if (e.key === "ArrowRight" && dir !== 3) nextDir = 1;
  else if (e.key === "ArrowDown" && dir !== 0) nextDir = 2;
  else if (e.key === "ArrowLeft" && dir !== 1) nextDir = 3;
  else if (e.key === "a" || e.key === "A") auto = !auto;
  else if (e.key === "t" || e.key === "T") turbo = !turbo;
  else if (e.key === "r" || e.key === "R") reset();
});

let last = 0;
let acc = 0;
let frames = 0;
let winStart = 0;
let worst = 0;
let fps = 0;
let steps = 0;

function frame(t) {
  if (last === 0) {
    last = t;
    winStart = t;
  }
  const dt = t - last;
  last = t;
  if (dt > worst) worst = dt;
  acc += dt;
  if (turbo) {
    step();
    steps++;
    acc = 0;
  } else {
    while (acc >= 120) {
      acc -= 120;
      step();
      steps++;
    }
  }
  paint();
  frames++;
  if (t - winStart >= 1000) {
    fps = Math.round((frames * 1000) / (t - winStart));
    document.title = "fps=" + fps + " pior=" + Math.round(worst) + "ms placar=" + score + " passos=" + steps;
    winStart = t;
    frames = 0;
    worst = 0;
  }
  stats.textContent = "fps: " + fps + "  |  placar: " + score + "  |  passos: " + steps + (auto ? "  [auto]" : "") + (turbo ? "  [turbo]" : "");
  requestAnimationFrame(frame);
}

reset();
requestAnimationFrame(frame);
