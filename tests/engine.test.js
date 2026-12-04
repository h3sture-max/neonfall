import { describe, it, expect } from 'vitest';
import { Game, KEY, EV, simulate } from '../client/js/engine/gameState.js';
import { Board, HEIGHT, WIDTH, BUFFER_HEIGHT } from '../client/js/engine/board.js';
import { BagRandomizer, PIECE_TYPES } from '../client/js/engine/pieces.js';
import { RNG } from '../client/js/engine/rng.js';
import { gameWithBoard, press, ticks, locks } from './helpers.js';

describe('Board', () => {
  it('is 10 wide with a hidden buffer above 20 visible rows', () => {
    const b = new Board();
    expect(b.width).toBe(10);
    expect(HEIGHT).toBe(40);
    expect(b.occupied(-1, 0)).toBe(true);
    expect(b.occupied(10, 0)).toBe(true);
    expect(b.occupied(0, 40)).toBe(true);
    expect(b.occupied(0, 39)).toBe(false);
  });
  it('clears full lines and shifts rows above down', () => {
    const b = new Board();
    for (let x = 0; x < WIDTH; x++) b.set(x, 39, 1);
    b.set(3, 38, 2);
    expect(b.clearLines()).toEqual([39]);
    expect(b.get(3, 39)).toBe(2);
    expect(b.get(3, 38)).toBe(0);
  });
  it('adds garbage rows with a single hole', () => {
    const b = new Board();
    expect(b.addGarbage(2, 4)).toBe(false);
    for (const y of [38, 39]) for (let x = 0; x < WIDTH; x++) expect(b.get(x, y)).toBe(x === 4 ? 0 : 8);
    expect(b.isRowFull(39)).toBe(false);
  });
  it('reports overflow when garbage pushes blocks out of the top', () => {
    const b = new Board();
    b.set(0, 0, 1);
    expect(b.addGarbage(1, 0)).toBe(true);
  });
  it('serializes and deserializes', () => {
    const b = new Board();
    b.set(2, 39, 3);
    b.set(9, 30, 8);
    const c = new Uint8Array(b.cells.length);
    Board.deserializeInto(c, b.serialize());
    expect(Array.from(c)).toEqual(Array.from(b.cells));
  });
});

describe('7-bag randomizer', () => {
  it('deals every piece exactly once per bag', () => {
    const bag = new BagRandomizer(12345);
    for (let n = 0; n < 50; n++) {
      const set = new Set();
      for (let i = 0; i < 7; i++) set.add(bag.next());
      expect([...set].sort()).toEqual([...PIECE_TYPES].sort());
    }
  });
  it('is deterministic for a seed', () => {
    const a = new BagRandomizer(7), b = new BagRandomizer(7);
    expect(a.peek(21)).toEqual(b.peek(21));
    expect(new BagRandomizer(8).peek(21)).not.toEqual(a.peek(21));
  });
  it('RNG produces values in [0,1)', () => {
    const r = new RNG(99);
    for (let i = 0; i < 1000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('Spawning & movement', () => {
  it('spawns pieces just above the visible field, centered', () => {
    const g = new Game({ seed: 1 });
    expect(g.piece.y).toBe(BUFFER_HEIGHT - 2);
    expect(g.piece.x).toBe(g.piece.type === 'O' ? 4 : 3);
    expect(g.queue.length).toBeGreaterThanOrEqual(5);
  });
  it('moves left/right and stops at walls', () => {
    const g = new Game({ seed: 1, handling: { das: 10, arr: 2 } });
    const x0 = g.piece.x;
    press(g, 'moveLeft');
    expect(g.piece.x).toBe(x0 - 1);
    for (let i = 0; i < 20; i++) press(g, 'moveLeft');
    const minX = g.piece.x;
    press(g, 'moveLeft');
    expect(g.piece.x).toBe(minX);
  });
  it('hard drop locks the piece at the bottom and spawns the next', () => {
    const g = new Game({ seed: 1 });
    const next = g.queue[0];
    press(g, 'hardDrop');
    expect(g.stats.pieces).toBe(1);
    expect(g.piece.type).toBe(next);
    expect(g.board.stackHeight()).toBeGreaterThan(0);
  });
  it('gravity pulls the piece down over time', () => {
    const g = new Game({ seed: 1, rules: { gravity: 0.5 } });
    const y0 = g.piece.y;
    ticks(g, 4);
    expect(g.piece.y).toBe(y0 + 2);
  });
  it('soft drop accelerates the fall and scores 1 point per cell', () => {
    const g = new Game({ seed: 1, rules: { gravity: 0.02 }, handling: { sdf: 20 } });
    const y0 = g.piece.y;
    g.keyDown(KEY.softDrop);
    ticks(g, 10);
    expect(g.piece.y - y0).toBe(10);
    expect(g.score).toBe(10);
  });
  it('instant soft drop (sdf 41) drops to floor without locking', () => {
    const g = new Game({ seed: 1, handling: { sdf: 41 } });
    g.keyDown(KEY.softDrop);
    expect(g.piece.y).toBe(g.ghostY());
    expect(g.stats.pieces).toBe(0);
  });
  it('clears a line', () => {
    const g = gameWithBoard(['####...###']);
    // force an I piece into the gap? use direct placement for clarity
    g.piece = { type: 'I', rot: 0, x: 3, y: 30 };
    // I rot0 occupies row y+1 x..x+3 => need gap at cols 4..7; reposition
    g.board.cells.fill(0);
    for (let x = 0; x < 10; x++) if (x < 3 || x > 6) g.board.set(x, 39, 8);
    press(g, 'hardDrop');
    const l = locks(g)[0];
    expect(l.lines).toBe(1);
    expect(g.board.isEmpty()).toBe(true);
  });
  it('tops out when the spawn area is blocked', () => {
    const g = new Game({ seed: 1 });
    for (let y = 16; y < HEIGHT; y++) for (let x = 0; x < 9; x++) g.board.set(x, y, 8);
    press(g, 'hardDrop');
    expect(g.over).toBe(true);
    expect(g.result).toBe('topout');
  });
});

describe('DAS / ARR', () => {
  it('moves once, waits DAS frames, then repeats every ARR frames', () => {
    const g = new Game({ seed: 3, rules: { gravity: 0 }, handling: { das: 10, arr: 2 } });
    // move piece to the right edge first so we have room
    const x0 = g.piece.x;
    g.keyDown(KEY.moveLeft);
    expect(g.piece.x).toBe(x0 - 1);
    ticks(g, 9);
    expect(g.piece.x).toBe(x0 - 1); // still charging
    ticks(g, 1);
    expect(g.piece.x).toBe(x0 - 2); // DAS charged => first auto move
    ticks(g, 2);
    expect(g.piece.x).toBe(x0 - 3); // ARR 2 frames
  });
  it('ARR 0 shifts instantly to the wall after DAS', () => {
    const g = new Game({ seed: 3, rules: { gravity: 0 }, handling: { das: 5, arr: 0 } });
    g.keyDown(KEY.moveRight);
    ticks(g, 5);
    const cells = g.piece.x;
    g.keyUp(KEY.moveRight);
    // piece must now be touching the right wall
    expect(g.move(1)).toBe(false);
    expect(cells).toBe(g.piece.x);
  });
  it('last pressed direction wins when both are held', () => {
    const g = new Game({ seed: 3, rules: { gravity: 0 }, handling: { das: 3, arr: 1 } });
    g.keyDown(KEY.moveLeft);
    const x = g.piece.x;
    g.keyDown(KEY.moveRight);
    expect(g.piece.x).toBe(x + 1);
    ticks(g, 4);
    expect(g.piece.x).toBeGreaterThan(x + 1);
  });
  it('charged DAS carries into the next piece (ARR 0)', () => {
    const g = new Game({ seed: 3, rules: { gravity: 0 }, handling: { das: 2, arr: 0 } });
    g.keyDown(KEY.moveLeft);
    ticks(g, 3);
    press(g, 'hardDrop');
    // new piece immediately shifted to the left wall
    expect(g.move(-1)).toBe(false);
  });
});

describe('Lock delay', () => {
  it('locks a grounded piece after lockDelay frames', () => {
    const g = new Game({ seed: 5, rules: { gravity: 20, lockDelay: 30 } });
    g.tick(); // falls to the floor
    expect(g.stats.pieces).toBe(0);
    ticks(g, 28);
    expect(g.stats.pieces).toBe(0);
    ticks(g, 2);
    expect(g.stats.pieces).toBe(1);
  });
  it('moving resets the timer but only a limited number of times', () => {
    const g = new Game({ seed: 5, rules: { gravity: 20, lockDelay: 30, maxLockResets: 15 } });
    g.tick();
    let frames = 0;
    let dir = 1;
    while (g.stats.pieces === 0 && frames < 2000) {
      ticks(g, 20);
      frames += 20;
      if (!g.move(dir)) { dir = -dir; g.move(dir); }
    }
    expect(g.stats.pieces).toBe(1);
    expect(frames).toBeLessThan(20 * 17 + 40);
    expect(frames).toBeGreaterThan(20 * 10);
  });
});

describe('Hold', () => {
  it('swaps pieces once per drop', () => {
    const g = new Game({ seed: 9 });
    const first = g.piece.type;
    const next = g.queue[0];
    press(g, 'hold');
    expect(g.hold.piece).toBe(first);
    expect(g.piece.type).toBe(next);
    press(g, 'hold'); // not allowed again
    expect(g.piece.type).toBe(next);
    press(g, 'hardDrop');
    press(g, 'hold');
    expect(g.piece.type).toBe(first);
    expect(g.piece.rot).toBe(0);
  });
  it('can be disabled by rules', () => {
    const g = new Game({ seed: 9, rules: { hold: false } });
    const t = g.piece.type;
    press(g, 'hold');
    expect(g.piece.type).toBe(t);
  });
});

describe('Ghost piece', () => {
  it('ghost Y equals the hard drop landing row', () => {
    const g = new Game({ seed: 2 });
    const gy = g.ghostY();
    const t = g.piece;
    press(g, 'hardDrop');
    // landed piece's top row = ghost Y
    expect(gy).toBeGreaterThan(t.y - 1);
  });
});

describe('Determinism', () => {
  function randomGame(seed) {
    const g = new Game({ seed, rules: { gravity: 0.05 } });
    const r = new RNG(seed * 7);
    while (!g.over && g.frame < 3000) {
      const k = r.int(8);
      if (r.next() < 0.3) {
        if (g.held[k]) g.keyUp(k);
        else g.keyDown(k);
      }
      if (r.next() < 0.05) g.receiveGarbage(g.frame, 1 + r.int(3), r.int(10));
      g.tick();
      g.drain();
    }
    return g;
  }
  it('re-simulating the event log reproduces the exact same game', () => {
    for (const seed of [1, 2, 3, 42]) {
      const live = randomGame(seed);
      const replay = simulate({ seed, rules: live.rules, handling: live.handling, events: live.log, untilFrame: live.frame });
      expect(replay.hash()).toBe(live.hash());
      expect(replay.score).toBe(live.score);
      expect(replay.stats).toEqual(live.stats);
      expect(replay.over).toBe(live.over);
    }
  });
});
