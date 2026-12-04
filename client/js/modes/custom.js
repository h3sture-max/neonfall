// CUSTOM: free play with user-defined rules. Not ranked, records are not saved.
import { formatTime } from './sprint.js';

export const CUSTOM_DEFAULTS = {
  gravity: 0.02,
  gravityIncrease: 0,
  lockDelay: 30,
  maxLockResets: 15,
  lineGoal: 0,
  timeLimitSec: 0,
  hold: true,
  survivalGarbage: false,
  lockOut: false,
};

export const CUSTOM_LIMITS = {
  gravity: [0, 20],
  gravityIncrease: [0, 0.01],
  lockDelay: [1, 300],
  maxLockResets: [0, 100],
  lineGoal: [0, 1000],
  timeLimitSec: [0, 3600],
};

export function customRules(opts = {}) {
  const o = { ...CUSTOM_DEFAULTS, ...opts };
  for (const [k, [lo, hi]] of Object.entries(CUSTOM_LIMITS)) {
    const v = Number(o[k]);
    o[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : CUSTOM_DEFAULTS[k];
  }
  const rules = {
    gravity: o.gravity,
    gravityIncrease: o.gravityIncrease,
    lockDelay: Math.round(o.lockDelay),
    maxLockResets: Math.round(o.maxLockResets),
    lineGoal: Math.round(o.lineGoal),
    timeLimit: Math.round(o.timeLimitSec * 60),
    hold: !!o.hold,
    lockOut: !!o.lockOut,
  };
  if (o.survivalGarbage) {
    rules.levelMode = 'survival';
    rules.garbageDelay = 0;
    rules.survival = { startInterval: 180, minInterval: 35, accel: 0.9 };
  }
  return rules;
}

export const CustomMode = {
  id: 'custom',
  name: 'CUSTOM',
  description: '중력, 락 딜레이, 목표 등 규칙을 직접 정해 플레이합니다.',
  rules: customRules(),
  recordKey: null,
  isValid: () => false,
  hud: (game) => [
    ['LINES', game.stats.lines + (game.rules.lineGoal ? `/${game.rules.lineGoal}` : '')],
    ['TIME', formatTime(game.rules.timeLimit ? Math.max(0, game.rules.timeLimit - game.frame) : game.frame)],
    ['SCORE', game.score.toLocaleString()],
  ],
};
