// BLITZ: score as many points as possible in 2 minutes.
// Score multiplies by level; combos, T-Spins, B2B and Perfect Clears give bonuses.
import { formatTime } from './sprint.js';
import { gravityForLevel } from '../engine/gravity.js';

export const BLITZ_FRAMES = 120 * 60;

export const BlitzMode = {
  id: 'blitz',
  name: 'BLITZ',
  description: '2분 동안 최대한 높은 점수를 기록하세요.',
  rules: { timeLimit: BLITZ_FRAMES, levelMode: 'blitz', gravity: gravityForLevel(1) },
  recordKey: 'score',
  better: (a, b) => a > b,
  isValid: (game) => game.result === 'finish' && game.frame >= BLITZ_FRAMES,
  recordValue: (game) => game.score,
  formatRecord: (v) => Number(v).toLocaleString(),
  hud: (game) => [
    ['SCORE', game.score.toLocaleString()],
    ['LEVEL', game.level],
    ['TIME', formatTime(Math.max(0, BLITZ_FRAMES - game.frame))],
  ],
};
