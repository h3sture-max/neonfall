// Gravity is measured in G = cells per frame (at 60 frames per second).
// 0.02G = one cell every 50 frames; 20G = instantly to the floor.
import { collides } from './collision.js';

export const INSTANT_SDF = 41;

export function softDropSpeed(gravity, sdf) {
  if (sdf >= INSTANT_SDF) return 20;
  return Math.max(gravity, 0.05) * sdf;
}

export class Gravity {
  constructor() {
    this.accum = 0;
  }
  reset() {
    this.accum = 0;
  }
  // Moves the piece down according to speed `g`; returns cells fallen.
  apply(board, piece, g) {
    this.accum += g;
    let fallen = 0;
    while (this.accum >= 1) {
      if (collides(board, piece.type, piece.rot, piece.x, piece.y + 1)) {
        this.accum = 0;
        break;
      }
      piece.y += 1;
      this.accum -= 1;
      fallen++;
    }
    return fallen;
  }
}

// Survival / Blitz difficulty curves
export function gravityForLevel(level) {
  // Roughly follows guideline speeds, converted to G (cells per frame).
  const secondsPerRow = Math.pow(0.8 - (level - 1) * 0.007, level - 1);
  return Math.min(20, 1 / (secondsPerRow * 60));
}
