// Piece definitions. Board coordinates: x grows right, y grows DOWN.
// Each piece lives in an N×N bounding box; rotation states 0,R(1),2,L(3)
// are produced by rotating that box clockwise (true SRS rotation).
import { RNG } from './rng.js';

export const PIECE_TYPES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
export const PIECE_ID = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 };
export const ID_PIECE = [null, 'I', 'O', 'T', 'S', 'Z', 'J', 'L', 'G'];
export const GARBAGE_ID = 8;

const BASE = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};

function rotateCW(m) {
  const n = m.length;
  const out = m.map((row) => row.slice());
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) out[r][c] = m[n - 1 - c][r];
  return out;
}

// SHAPES[type][rot] => array of [dx, dy] cell offsets inside the bounding box
export const SHAPES = {};
export const BOX_SIZE = {};
for (const t of PIECE_TYPES) {
  SHAPES[t] = [];
  BOX_SIZE[t] = BASE[t].length;
  let m = BASE[t];
  for (let rot = 0; rot < 4; rot++) {
    const cells = [];
    for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) if (m[y][x]) cells.push([x, y]);
    SHAPES[t].push(cells);
    m = rotateCW(m);
  }
}

export function spawnPosition(type, width) {
  // Centered horizontally (left-biased), sitting just above the visible field.
  const size = BOX_SIZE[type];
  return { x: Math.floor((width - size) / 2), y: 0 };
}

// 7-bag randomizer: each "bag" contains all 7 pieces once, in random order.
export class BagRandomizer {
  constructor(seed) {
    this.rng = new RNG(seed);
    this.queue = [];
  }
  refill() {
    this.queue.push(...this.rng.shuffle(PIECE_TYPES.slice()));
  }
  next() {
    if (this.queue.length === 0) this.refill();
    return this.queue.shift();
  }
  peek(n) {
    while (this.queue.length < n) this.refill();
    return this.queue.slice(0, n);
  }
}
