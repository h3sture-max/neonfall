import { describe, it, expect } from 'vitest';
import { findPairs, ratingWindow } from '../server/matchmaking.js';

const e = (id, rating, waitedSec, now) => ({ user: { id }, rating, joinedAt: now - waitedSec * 1000 });

describe('Matchmaking pairing', () => {
  it('pairs the closest ratings inside the window', () => {
    const now = Date.now();
    const pairs = findPairs([e('a', 1500, 0, now), e('b', 1520, 0, now), e('c', 1900, 0, now), e('d', 1880, 0, now)], now);
    const ids = pairs.map(([x, y]) => [x.user.id, y.user.id].sort().join(''));
    expect(ids.sort()).toEqual(['ab', 'cd']);
  });
  it('does not pair players far apart until they have waited', () => {
    const now = Date.now();
    expect(findPairs([e('a', 1200, 0, now), e('b', 1700, 0, now)], now)).toHaveLength(0);
    expect(findPairs([e('a', 1200, 20, now), e('b', 1700, 20, now)], now)).toHaveLength(1);
  });
  it('window grows with waiting time and is capped', () => {
    expect(ratingWindow(0)).toBe(100);
    expect(ratingWindow(10_000)).toBe(400);
    expect(ratingWindow(10_000_000)).toBe(1200);
  });
  it('respects avoid lists (player who just declined)', () => {
    const now = Date.now();
    const a = e('a', 1500, 0, now);
    a.avoid = new Set(['b']);
    expect(findPairs([a, e('b', 1500, 0, now)], now)).toHaveLength(0);
  });
});
