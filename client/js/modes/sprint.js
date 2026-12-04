// 40 LINES: clear 40 lines as fast as possible. Lower time is better.
export const SprintMode = {
  id: 'sprint',
  name: '40 LINES',
  description: '40줄을 가장 빠르게 제거하세요.',
  rules: { lineGoal: 40 },
  recordKey: 'time',
  better: (a, b) => a < b,
  // Only a finished run counts as a record
  isValid: (game) => game.result === 'finish' && game.stats.lines >= 40,
  recordValue: (game) => game.frame,
  formatRecord: (frames) => formatTime(frames),
  hud: (game) => [
    ['LINES', `${Math.min(game.stats.lines, 40)}/40`],
    ['TIME', formatTime(game.frame)],
  ],
};

export function formatTime(frames) {
  const ms = Math.round((frames / 60) * 1000);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${m}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}
