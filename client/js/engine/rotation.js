// Rotation with SRS wall/floor kicks and T-Spin corner detection.
import { collides } from './collision.js';
import { getKicks } from './srs.js';

// dir: 1 = clockwise, -1 = counter-clockwise, 2 = 180°
// Returns { rot, x, y, kickIndex } on success, or null if every kick test fails.
export function tryRotate(board, piece, dir) {
  const from = piece.rot;
  const to = (from + (dir === 2 ? 2 : dir) + 4) % 4;
  const kicks = getKicks(piece.type, from, to);
  for (let i = 0; i < kicks.length; i++) {
    const nx = piece.x + kicks[i][0];
    const ny = piece.y + kicks[i][1];
    if (!collides(board, piece.type, to, nx, ny)) return { rot: to, x: nx, y: ny, kickIndex: i };
  }
  return null;
}

// Corners of the T piece's 3×3 box relative to its center (1,1):
// order: top-left, top-right, bottom-right, bottom-left
const CORNERS = [[0, 0], [2, 0], [2, 2], [0, 2]];
// "Front" corners (the side the T points to) for each rotation state
const FRONT = [[0, 1], [1, 2], [2, 3], [3, 0]];

// Guideline T-Spin detection.
// - The last successful maneuver must be a rotation.
// - At least 3 of the 4 diagonal corners must be occupied (walls count).
// - Both front corners occupied => full T-Spin, otherwise T-Spin Mini,
//   except that a rotation using the last (5th) SRS kick is always a full T-Spin.
export function detectTSpin(board, piece, lastRotation) {
  if (piece.type !== 'T' || !lastRotation) return 'none';
  const filled = CORNERS.map(([cx, cy]) => board.occupied(piece.x + cx, piece.y + cy));
  const count = filled.filter(Boolean).length;
  if (count < 3) return 'none';
  const [a, b] = FRONT[piece.rot];
  if (filled[a] && filled[b]) return 'full';
  if (lastRotation.kickIndex === 4 && lastRotation.dir !== 2) return 'full';
  return 'mini';
}
