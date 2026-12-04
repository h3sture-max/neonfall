import { Game, KEY } from '../client/js/engine/gameState.js';
import { HEIGHT, WIDTH } from '../client/js/engine/board.js';

// Builds a Game whose bottom rows match `rows` (array of strings, top to bottom,
// '#' = block, '.' = empty). The last string is the bottom row of the field.
export function gameWithBoard(rows, opts = {}) {
  const g = new Game({ seed: 1, ...opts });
  g.board.cells.fill(0);
  rows.forEach((line, i) => {
    const y = HEIGHT - rows.length + i;
    for (let x = 0; x < WIDTH; x++) if (line[x] === '#') g.board.set(x, y, 8);
  });
  return g;
}

export function press(g, key) {
  g.keyDown(KEY[key]);
  g.keyUp(KEY[key]);
}

export function ticks(g, n) {
  for (let i = 0; i < n; i++) g.tick();
}

export function locks(g) {
  return g.drain().filter((e) => e.type === 'lock');
}
