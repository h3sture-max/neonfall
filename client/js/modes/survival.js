// SURVIVAL: garbage keeps rising and gravity speeds up. Survive as long as possible.
import { formatTime } from './sprint.js';

export const SurvivalMode = {
  id: 'survival',
  name: 'SURVIVAL',
  description: '점점 빨라지는 쓰레기 줄을 버티며 오래 생존하세요.',
  rules: {
    levelMode: 'survival',
    garbageDelay: 0,
    garbageCap: 4,
    survival: { startInterval: 180, minInterval: 35, accel: 0.9 },
  },
  recordKey: 'time',
  better: (a, b) => a > b,
  isValid: (game) => game.over && game.frame > 0,
  recordValue: (game) => game.frame,
  formatRecord: (frames) => formatTime(frames),
  hud: (game) => [
    ['TIME', formatTime(game.frame)],
    ['LEVEL', game.level],
    ['INCOMING', game.garbage.total()],
  ],
};
