// Collision detection: does a piece at (x, y, rot) overlap walls, floor or blocks?
import { SHAPES } from './pieces.js';

export function collides(board, type, rot, x, y) {
  const cells = SHAPES[type][rot];
  for (let i = 0; i < cells.length; i++) {
    if (board.occupied(x + cells[i][0], y + cells[i][1])) return true;
  }
  return false;
}

export function pieceCells(piece) {
  return SHAPES[piece.type][piece.rot].map(([dx, dy]) => [piece.x + dx, piece.y + dy]);
}

// How far the piece can fall straight down (used for ghost piece & hard drop)
export function dropDistance(board, piece) {
  let d = 0;
  while (!collides(board, piece.type, piece.rot, piece.x, piece.y + d + 1)) d++;
  return d;
}

export function isGrounded(board, piece) {
  return collides(board, piece.type, piece.rot, piece.x, piece.y + 1);
}
