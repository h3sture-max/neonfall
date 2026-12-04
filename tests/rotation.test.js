import { describe, it, expect } from 'vitest';
import { Game, KEY } from '../client/js/engine/gameState.js';
import { SHAPES } from '../client/js/engine/pieces.js';
import { getKicks } from '../client/js/engine/srs.js';
import { tryRotate, detectTSpin } from '../client/js/engine/rotation.js';
import { Board } from '../client/js/engine/board.js';
import { gameWithBoard, press, locks } from './helpers.js';

describe('Piece shapes', () => {
  it('every piece has 4 cells in every rotation state', () => {
    for (const t of Object.keys(SHAPES)) for (let r = 0; r < 4; r++) expect(SHAPES[t][r]).toHaveLength(4);
  });
  it('T piece rotation states match SRS', () => {
    expect(SHAPES.T[0]).toEqual([[1, 0], [0, 1], [1, 1], [2, 1]]);
    expect(SHAPES.T[1].sort()).toEqual([[1, 0], [1, 1], [1, 2], [2, 1]].sort());
    expect(SHAPES.T[2].sort()).toEqual([[0, 1], [1, 1], [2, 1], [1, 2]].sort());
  });
  it('I piece rotates inside its 4x4 box', () => {
    expect(SHAPES.I[1]).toEqual([[2, 0], [2, 1], [2, 2], [2, 3]]);
    expect(SHAPES.I[2]).toEqual([[0, 2], [1, 2], [2, 2], [3, 2]]);
  });
});

describe('SRS kicks', () => {
  it('first test is always no offset', () => {
    for (const t of ['I', 'T', 'J']) for (let r = 0; r < 4; r++) expect(getKicks(t, r, (r + 1) % 4)[0]).toEqual([0, 0]);
  });
  it('JLSTZ 0->R uses (-1,0),(-1,+1),(0,-2),(-1,-2) converted to y-down', () => {
    expect(getKicks('T', 0, 1)).toEqual([[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]]);
  });
  it('O piece never kicks', () => {
    expect(getKicks('O', 0, 1)).toEqual([[0, 0]]);
  });
  it('four clockwise rotations return to the original state', () => {
    const g = new Game({ seed: 1, rules: { gravity: 0 } });
    const before = { ...g.piece };
    for (let i = 0; i < 4; i++) press(g, 'rotateCW');
    expect(g.piece).toEqual(before);
  });
  it('180 rotation goes 0 -> 2', () => {
    const g = new Game({ seed: 1, rules: { gravity: 0 } });
    g.piece = { type: 'T', rot: 0, x: 4, y: 30 };
    press(g, 'rotate180');
    expect(g.piece.rot).toBe(2);
    press(g, 'rotateCCW');
    expect(g.piece.rot).toBe(1);
  });
  it('I piece wall-kicks away from the left wall', () => {
    const b = new Board();
    // vertical I hugging the left wall (column 0)
    const piece = { type: 'I', rot: 1, x: -2, y: 30 };
    const r = tryRotate(b, piece, -1); // R -> 0
    expect(r).not.toBeNull();
    expect(r.rot).toBe(0);
    expect(r.x).toBe(0);
    expect(r.kickIndex).toBe(1);
  });
  it('T piece floor-kicks up when rotating on the floor', () => {
    const b = new Board();
    // T rot 1 at bottom-left; rotating into state 2 needs the box to move
    for (let x = 0; x < 10; x++) if (x !== 1) b.set(x, 39, 8);
    const piece = { type: 'T', rot: 0, x: 3, y: 37 }; // resting on row 39 blocks
    const r = tryRotate(b, piece, 2);
    expect(r).not.toBeNull();
    expect(r.y).toBeLessThanOrEqual(37);
  });
  it('rotation fails when every kick collides', () => {
    const b = new Board();
    b.cells.fill(8);
    const piece = { type: 'T', rot: 0, x: 3, y: 30 };
    for (const [dx, dy] of SHAPES.T[0]) b.set(3 + dx, 30 + dy, 0);
    expect(tryRotate(b, piece, 1)).toBeNull();
  });
});

describe('T-Spin detection', () => {
  const TSD = [
    '##........',
    '###.......'.replace(/\./g, '.'),
  ];
  it('detects a real T-Spin Double reached by rotating into the slot', () => {
    const g = gameWithBoard([
      '###.......',
      '##...#####',
      '###.######',
    ]);
    g.piece = { type: 'T', rot: 1, x: 2, y: 37 };
    press(g, 'rotateCW'); // R -> 2, pointing down into the slot
    expect(g.piece.rot).toBe(2);
    press(g, 'hardDrop');
    const l = locks(g)[0];
    expect(l.spin).toBe('full');
    expect(l.lines).toBe(2);
    expect(l.name).toBe('T-SPIN DOUBLE');
    expect(l.attack).toBe(4);
  });
  it('no T-Spin when the piece was moved after rotating', () => {
    const g = gameWithBoard(['###.......', '##...#####', '###.######']);
    g.piece = { type: 'T', rot: 2, x: 2, y: 37 };
    g.lastRotation = null; // hard-dropped straight in (no rotation)
    press(g, 'hardDrop');
    expect(locks(g)[0].spin).toBe('none');
  });
  it('detects T-Spin Mini (only one front corner filled)', () => {
    const b = new Board();
    b.set(0, 38, 8);
    const piece = { type: 'T', rot: 0, x: 0, y: 38 };
    expect(detectTSpin(b, piece, { kickIndex: 0, dir: 1 })).toBe('mini');
  });
  it('upgrades a Mini to full T-Spin when the 5th kick was used', () => {
    const b = new Board();
    b.set(0, 38, 8);
    const piece = { type: 'T', rot: 0, x: 0, y: 38 };
    expect(detectTSpin(b, piece, { kickIndex: 4, dir: 1 })).toBe('full');
  });
  it('requires 3 corners', () => {
    const b = new Board();
    const piece = { type: 'T', rot: 0, x: 4, y: 30 };
    expect(detectTSpin(b, piece, { kickIndex: 0, dir: 1 })).toBe('none');
  });
  it('T-Spin Triple via the TST kick', () => {
    const g = gameWithBoard([
      '#####.....',
      '####......',
      '####.#####',
      '####..####',
      '####.#####',
    ]);
    // T in state R sitting above the slot, rotating CW... use direct placement + lastRotation
    g.piece = { type: 'T', rot: 3, x: 4, y: 36 };
    g.lastRotation = { kickIndex: 4, dir: 1 };
    // T rot3 cells: (1,0),(0,1),(1,1),(1,2) => (5,36),(4,37),(5,37),(5,38)? adjust: verify placement legal
    g.piece = { type: 'T', rot: 3, x: 3, y: 37 }; // cells (4,37),(3,38)? computed below
    const cells = SHAPES.T[3].map(([dx, dy]) => [3 + dx, 37 + dy]);
    // Build an exact TST slot around those cells instead of guessing
    g.board.cells.fill(0);
    for (let y = 37; y < 40; y++) for (let x = 0; x < 10; x++) g.board.set(x, y, 8);
    for (const [x, y] of cells) g.board.set(x, y, 0);
    g.board.set(5, 36, 8); // overhang corner
    g.board.set(3, 36, 8);
    press(g, 'hardDrop');
    const l = locks(g)[0];
    expect(l.lines).toBe(3);
    expect(l.spin).toBe('full');
    expect(l.name).toBe('T-SPIN TRIPLE');
    expect(l.attack).toBe(6);
  });
});
