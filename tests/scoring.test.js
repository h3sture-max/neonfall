import { describe, it, expect } from 'vitest';
import { evaluateClear, isDifficult, computeStats } from '../client/js/engine/scoring.js';
import { gameWithBoard, press, locks } from './helpers.js';

const base = { spin: 'none', b2b: -1, combo: -1, perfectClear: false };

describe('Clear evaluation', () => {
  it('line clear attack table', () => {
    expect(evaluateClear({ ...base, lines: 1 }).attack).toBe(0);
    expect(evaluateClear({ ...base, lines: 2 }).attack).toBe(1);
    expect(evaluateClear({ ...base, lines: 3 }).attack).toBe(2);
    expect(evaluateClear({ ...base, lines: 4 }).attack).toBe(4);
  });
  it('names clears', () => {
    expect(evaluateClear({ ...base, lines: 1 }).name).toBe('SINGLE');
    expect(evaluateClear({ ...base, lines: 4 }).name).toBe('QUAD');
    expect(evaluateClear({ ...base, lines: 1, spin: 'full' }).name).toBe('T-SPIN SINGLE');
    expect(evaluateClear({ ...base, lines: 1, spin: 'mini' }).name).toBe('T-SPIN MINI SINGLE');
  });
  it('T-Spin attack', () => {
    expect(evaluateClear({ ...base, lines: 1, spin: 'full' }).attack).toBe(2);
    expect(evaluateClear({ ...base, lines: 2, spin: 'full' }).attack).toBe(4);
    expect(evaluateClear({ ...base, lines: 3, spin: 'full' }).attack).toBe(6);
    expect(evaluateClear({ ...base, lines: 1, spin: 'mini' }).attack).toBe(0);
    expect(evaluateClear({ ...base, lines: 2, spin: 'mini' }).attack).toBe(1);
  });
  it('difficult clears', () => {
    expect(isDifficult(4, 'none')).toBe(true);
    expect(isDifficult(1, 'mini')).toBe(true);
    expect(isDifficult(3, 'none')).toBe(false);
    expect(isDifficult(0, 'full')).toBe(false);
  });
  it('Back-to-Back adds +1 attack and 1.5x score on consecutive difficult clears', () => {
    const first = evaluateClear({ ...base, lines: 4 });
    expect(first.b2b).toBe(0);
    expect(first.b2bActive).toBe(false);
    const second = evaluateClear({ ...base, lines: 4, b2b: first.b2b });
    expect(second.b2bActive).toBe(true);
    expect(second.attack).toBe(5);
    expect(second.b2b).toBe(1);
    expect(second.score).toBe(1200);
  });
  it('a plain clear breaks B2B, a T-spin with no lines does not', () => {
    expect(evaluateClear({ ...base, lines: 2, b2b: 3 }).b2b).toBe(-1);
    expect(evaluateClear({ ...base, lines: 0, spin: 'full', b2b: 3 }).b2b).toBe(3);
    expect(evaluateClear({ ...base, lines: 0, b2b: 3 }).b2b).toBe(3);
  });
  it('combo increases with consecutive clears and resets on a non-clearing lock', () => {
    let s = { ...base };
    const combos = [];
    for (let i = 0; i < 5; i++) {
      const r = evaluateClear({ ...s, lines: 1 });
      combos.push(r.attack);
      s = { ...s, combo: r.combo, b2b: r.b2b };
    }
    expect(s.combo).toBe(4);
    expect(combos).toEqual([0, 0, 1, 1, 1]);
    expect(evaluateClear({ ...s, lines: 0 }).combo).toBe(-1);
  });
  it('perfect clear adds +10 attack', () => {
    const r = evaluateClear({ ...base, lines: 4, perfectClear: true });
    expect(r.attack).toBe(14);
    expect(r.score).toBe(800 + 2000);
  });
  it('score scales with level', () => {
    expect(evaluateClear({ ...base, lines: 1, level: 3 }).score).toBe(300);
  });
  it('APM / PPS / KPP', () => {
    const s = computeStats({ attack: 30, pieces: 120, keys: 360, lines: 40 }, 3600);
    expect(s.apm).toBeCloseTo(30);
    expect(s.pps).toBeCloseTo(2);
    expect(s.kpp).toBeCloseTo(3);
  });
});

describe('Scoring in game', () => {
  it('detects a perfect clear on the board', () => {
    const g = gameWithBoard(['###....###', '###....###']);
    g.piece = { type: 'O', rot: 0, x: 3, y: 30 };
    press(g, 'hardDrop');
    expect(locks(g)[0].pc).toBe(false);
    g.piece = { type: 'O', rot: 0, x: 5, y: 30 };
    press(g, 'hardDrop');
    const l = locks(g)[0];
    expect(l.lines).toBe(2);
    expect(l.pc).toBe(true);
    expect(g.stats.pcs).toBe(1);
    expect(l.attack).toBe(1 + 10);
  });
  it('tracks combo and B2B across locks', () => {
    const g = gameWithBoard(['.#########', '.#########', '.#########', '.#########', '.#########', '.#########', '.#########', '.#########']);
    g.piece = { type: 'I', rot: 1, x: -2, y: 30 };
    press(g, 'hardDrop');
    let l = locks(g)[0];
    expect(l.name).toBe('QUAD');
    g.piece = { type: 'I', rot: 1, x: -2, y: 30 };
    press(g, 'hardDrop');
    l = locks(g)[0];
    expect(l.b2bActive).toBe(true);
    expect(l.combo).toBe(1);
    expect(l.pc).toBe(true);
    expect(l.attack).toBe(4 + 1 + 0 + 10); // quad + b2b + combo(1)=0 + perfect clear
  });
});
