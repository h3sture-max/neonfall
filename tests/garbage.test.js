import { describe, it, expect } from 'vitest';
import { GarbageQueue } from '../client/js/engine/garbage.js';
import { Game } from '../client/js/engine/gameState.js';
import { HEIGHT } from '../client/js/engine/board.js';
import { gameWithBoard, press, locks, ticks } from './helpers.js';

describe('GarbageQueue', () => {
  it('cancels oldest garbage first and returns the remainder', () => {
    const q = new GarbageQueue({ delay: 0 });
    q.receive({ id: 1, amount: 3, col: 0 }, 0);
    q.receive({ id: 2, amount: 2, col: 5 }, 0);
    expect(q.cancel(4)).toEqual({ remaining: 0, cancelled: 4 });
    expect(q.entries).toEqual([{ id: 2, amount: 1, col: 5, ready: 0 }]);
    expect(q.cancel(5)).toEqual({ remaining: 4, cancelled: 1 });
    expect(q.total()).toBe(0);
  });
  it('only releases garbage after the delay and respects the cap', () => {
    const q = new GarbageQueue({ delay: 20, cap: 8 });
    q.receive({ id: 1, amount: 10, col: 3 }, 0);
    expect(q.take(19)).toEqual([]);
    expect(q.take(20)).toEqual([{ amount: 8, col: 3, id: 1 }]);
    expect(q.total()).toBe(2);
  });
});

describe('Garbage in game', () => {
  it('received garbage enters on the next non-clearing lock', () => {
    const g = new Game({ seed: 4, rules: { garbageDelay: 0 } });
    g.receiveGarbage(1, 3, 7);
    press(g, 'hardDrop');
    for (let y = HEIGHT - 3; y < HEIGHT; y++) {
      expect(g.board.get(7, y)).toBe(0);
      expect(g.board.get(0, y)).toBe(8);
    }
    expect(g.garbage.total()).toBe(0);
  });
  it('garbage waits while the delay has not passed', () => {
    const g = new Game({ seed: 4, rules: { garbageDelay: 30, gravity: 0 } });
    g.receiveGarbage(1, 2, 0);
    press(g, 'hardDrop');
    expect(g.garbage.total()).toBe(2);
    ticks(g, 30);
    press(g, 'hardDrop');
    expect(g.garbage.total()).toBe(0);
  });
  it('clearing lines cancels incoming garbage instead of sending', () => {
    const g = gameWithBoard(['.#########', '.#########', '.#########', '.#########'], { rules: { garbageDelay: 0 } });
    g.receiveGarbage(1, 3, 2);
    g.piece = { type: 'I', rot: 1, x: -2, y: 30 };
    press(g, 'hardDrop');
    const evs = g.drain();
    const l = evs.find((e) => e.type === 'lock');
    expect(l.attack).toBe(4 + 10); // quad + perfect clear
    expect(l.cancelled).toBe(3);
    expect(l.sent).toBe(11);
    expect(evs.find((e) => e.type === 'attack').amount).toBe(11);
    expect(g.garbage.total()).toBe(0);
  });
  it('garbage does not enter on a line-clearing lock', () => {
    const g = gameWithBoard(['####.#####'], { rules: { garbageDelay: 0 } });
    g.receiveGarbage(1, 1, 0);
    g.piece = { type: 'I', rot: 1, x: 2, y: 30 };
    press(g, 'hardDrop');
    // single = 0 attack, so nothing cancelled; garbage stays queued
    expect(g.garbage.total()).toBe(1);
  });
  it('tops out when garbage pushes the stack past the top', () => {
    const g = new Game({ seed: 4, rules: { garbageDelay: 0, garbageCap: 30 } });
    for (let y = 2; y < HEIGHT; y++) g.board.set(0, y, 8);
    g.receiveGarbage(1, 8, 5);
    press(g, 'hardDrop');
    expect(g.over).toBe(true);
    expect(g.endReason).toBe('garbage');
  });
  it('survival mode generates rising garbage deterministically', () => {
    const rules = { levelMode: 'survival', survival: { startInterval: 60, minInterval: 20, accel: 1 }, garbageDelay: 0 };
    const a = new Game({ seed: 11, rules });
    const b = new Game({ seed: 11, rules });
    for (let i = 0; i < 300; i++) {
      for (const g of [a, b]) {
        if (i % 40 === 0) press(g, 'hardDrop');
        g.tick();
      }
    }
    expect(a.stats.received).toBeGreaterThan(3);
    expect(a.hash()).toBe(b.hash());
    expect(a.log.some((e) => e[1] === 2)).toBe(false); // self-generated garbage is not logged
  });
});
