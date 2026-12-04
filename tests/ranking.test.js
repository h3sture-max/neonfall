import { describe, it, expect } from 'vitest';
import { glicko2, rate1v1 } from '../server/ranking.js';
import { tierFor } from '../client/js/utils/ranks.js';

describe('Glicko-2', () => {
  it('matches the reference example from Glickman\'s paper', () => {
    const r = glicko2({ rating: 1500, rd: 200, volatility: 0.06 }, [
      { rating: 1400, rd: 30, score: 1 },
      { rating: 1550, rd: 100, score: 0 },
      { rating: 1700, rd: 300, score: 0 },
    ]);
    expect(r.rating).toBeCloseTo(1464.06, 1);
    expect(r.rd).toBeCloseTo(151.52, 1);
    expect(r.volatility).toBeCloseTo(0.05999, 4);
  });
  it('winner gains, loser drops; upset moves ratings more', () => {
    const a = { rating: 1500, rd: 100, volatility: 0.06 };
    const b = { rating: 1500, rd: 100, volatility: 0.06 };
    const [na, nb] = rate1v1(a, b, true);
    expect(na.rating).toBeGreaterThan(1500);
    expect(nb.rating).toBeLessThan(1500);
    const strong = { rating: 1900, rd: 80, volatility: 0.06 };
    const [weakWin] = rate1v1(a, strong, true);
    expect(weakWin.rating - 1500).toBeGreaterThan(na.rating - 1500);
  });
  it('uncertain (high RD) players move more than established ones', () => {
    const newbie = { rating: 1500, rd: 350, volatility: 0.06 };
    const vet = { rating: 1500, rd: 50, volatility: 0.06 };
    const opp = { rating: 1500, rd: 100, volatility: 0.06 };
    const n = rate1v1(newbie, opp, true)[0].rating - 1500;
    const v = rate1v1(vet, opp, true)[0].rating - 1500;
    expect(n).toBeGreaterThan(v * 3);
  });
  it('tiers', () => {
    expect(tierFor(1500, 350, 0).name).toBe('UNRANKED');
    expect(tierFor(1600, 80, 20).name).toBe('GOLD');
    expect(tierFor(2500, 60, 50).name).toBe('GRANDMASTER');
  });
});
