// Horizontal movement with DAS (Delayed Auto Shift) and ARR (Auto Repeat Rate).
// DAS: frames a direction must be held before auto-repeat starts.
// ARR: frames between each repeated move once DAS has charged (0 = instant to wall).
import { collides } from './collision.js';

export function tryShift(board, piece, dx) {
  if (collides(board, piece.type, piece.rot, piece.x + dx, piece.y)) return false;
  piece.x += dx;
  return true;
}

export class ShiftController {
  constructor(handling) {
    this.das = handling.das;
    this.arr = handling.arr;
    this.left = false;
    this.right = false;
    this.dir = 0; // currently active direction (-1, 0, 1)
    this.dasTimer = 0;
    this.arrTimer = 0;
    this.charged = false;
  }
  press(dir) {
    if (dir < 0) this.left = true;
    else this.right = true;
    this.dir = dir; // most recently pressed direction wins
    this.dasTimer = 0;
    this.arrTimer = 0;
    this.charged = false;
  }
  release(dir) {
    if (dir < 0) this.left = false;
    else this.right = false;
    if (this.dir === dir) {
      const other = dir < 0 ? this.right : this.left;
      this.dir = other ? -dir : 0;
      this.dasTimer = 0;
      this.arrTimer = 0;
      this.charged = false;
    }
  }
  // Called once per frame. `shift(dx)` attempts a move and returns success.
  // Returns number of cells actually moved.
  update(shift) {
    if (this.dir === 0) return 0;
    let moved = 0;
    this.dasTimer += 1;
    if (!this.charged) {
      if (this.dasTimer >= this.das) {
        this.charged = true;
        this.arrTimer = 0;
        moved += this.repeat(shift, this.arr === 0 ? Infinity : 1);
      }
      return moved;
    }
    if (this.arr === 0) return this.repeat(shift, Infinity);
    this.arrTimer += 1;
    let steps = 0;
    while (this.arrTimer >= this.arr && steps < 10) {
      this.arrTimer -= this.arr;
      steps++;
    }
    return this.repeat(shift, steps);
  }
  repeat(shift, times) {
    let n = 0;
    for (let i = 0; i < times && i < 10; i++) {
      if (!shift(this.dir)) break;
      n++;
    }
    return n;
  }
}
