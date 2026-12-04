// VERSUS: online battle rules (shared by client and server).
import { formatTime } from './sprint.js';

export const VERSUS_RULES = {
  gravity: 0.02,
  gravityIncrease: 0.0000045, // gravity slowly rises so games always end
  gravityMax: 1,
  lockDelay: 30,
  maxLockResets: 15,
  garbageDelay: 20,
  garbageCap: 8,
  hold: true,
};

export const VersusMode = {
  id: 'versus',
  name: 'VERSUS',
  rules: VERSUS_RULES,
  hud: (game) => [
    ['TIME', formatTime(game.frame)],
    ['SENT', game.stats.sent],
  ],
};
