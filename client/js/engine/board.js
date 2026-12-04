// The playfield: WIDTH columns × HEIGHT rows, stored in a flat Uint8Array.
// Row 0 is the very top of the hidden buffer; rows [HEIGHT-VISIBLE, HEIGHT) are visible.
// Cell values: 0 = empty, 1..7 = piece colors, 8 = garbage.
import { GARBAGE_ID } from './pieces.js';

export const WIDTH = 10;
export const VISIBLE_HEIGHT = 20;
export const BUFFER_HEIGHT = 20;
export const HEIGHT = VISIBLE_HEIGHT + BUFFER_HEIGHT;

export class Board {
  constructor(width = WIDTH, height = HEIGHT) {
    this.width = width;
    this.height = height;
    this.cells = new Uint8Array(width * height);
  }
  get(x, y) {
    return this.cells[y * this.width + x];
  }
  set(x, y, v) {
    this.cells[y * this.width + x] = v;
  }
  inside(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }
  // Out-of-bounds cells (walls/floor) count as occupied.
  occupied(x, y) {
    if (!this.inside(x, y)) return true;
    return this.cells[y * this.width + x] !== 0;
  }
  isRowFull(y) {
    const o = y * this.width;
    for (let x = 0; x < this.width; x++) if (this.cells[o + x] === 0) return false;
    return true;
  }
  isRowEmpty(y) {
    const o = y * this.width;
    for (let x = 0; x < this.width; x++) if (this.cells[o + x] !== 0) return false;
    return true;
  }
  isEmpty() {
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i] !== 0) return false;
    return true;
  }
  // Removes all full rows, shifts everything above down. Returns cleared row indices.
  clearLines() {
    const cleared = [];
    for (let y = 0; y < this.height; y++) if (this.isRowFull(y)) cleared.push(y);
    if (cleared.length === 0) return cleared;
    const w = this.width;
    const next = new Uint8Array(this.cells.length);
    let dst = this.height - 1;
    for (let y = this.height - 1; y >= 0; y--) {
      if (cleared.includes(y)) continue;
      next.set(this.cells.subarray(y * w, y * w + w), dst * w);
      dst--;
    }
    this.cells = next;
    return cleared;
  }
  // Pushes `count` garbage rows in from the bottom with an empty cell at `hole`.
  // Returns true if blocks were pushed out of the top (=> top out).
  addGarbage(count, hole) {
    const w = this.width;
    let overflow = false;
    for (let y = 0; y < count; y++) if (!this.isRowEmpty(y)) overflow = true;
    this.cells.copyWithin(0, count * w);
    for (let y = this.height - count; y < this.height; y++) {
      for (let x = 0; x < w; x++) this.set(x, y, x === hole ? 0 : GARBAGE_ID);
    }
    return overflow;
  }
  // Height of the tallest column (0 = empty board)
  stackHeight() {
    for (let y = 0; y < this.height; y++) if (!this.isRowEmpty(y)) return this.height - y;
    return 0;
  }
  clone() {
    const b = new Board(this.width, this.height);
    b.cells.set(this.cells);
    return b;
  }
  // Compact string of visible + a few buffer rows, used for network snapshots.
  serialize(rows = VISIBLE_HEIGHT + 4) {
    let s = '';
    for (let y = this.height - rows; y < this.height; y++)
      for (let x = 0; x < this.width; x++) s += this.cells[y * this.width + x].toString(16);
    return s;
  }
  static deserializeInto(cells, str, width = WIDTH, height = HEIGHT) {
    const rows = str.length / width;
    cells.fill(0);
    for (let i = 0; i < str.length; i++) {
      const y = height - rows + Math.floor(i / width);
      cells[y * width + (i % width)] = parseInt(str[i], 16) || 0;
    }
  }
}
