// Single-player flow: mode selection, running a game, results and records.
import { $, h, clear, toast, confirmDialog } from './dom.js';
import { go } from './router.js';
import { gameView } from './gameView.js';
import { Game } from '../engine/gameState.js';
import { randomSeed } from '../engine/rng.js';
import { GameSession } from '../core/session.js';
import { MODES, RECORD_MODES, formatTime } from '../modes/index.js';
import { customRules } from '../modes/custom.js';
import { getSettings, getLocalRecords, saveLocalRecord } from '../utils/storage.js';
import { sfx } from '../utils/audio.js';
import { api, auth } from '../net/api.js';
import { openReplay } from './replayView.js';

let session = null;
let pending = null; // {modeId, custom}
let serverBests = {};

export function renderSoloMenu() {
  const grid = $('#solo-grid');
  clear(grid);
  const local = getLocalRecords();
  for (const id of RECORD_MODES) {
    const m = MODES[id];
    const best = serverBests[id] ?? local[id]?.best ?? null;
    grid.append(h('button.solo-card', { onclick: () => startSolo(id) },
      h('h2', m.name), h('div.muted.small', m.description),
      h('div.pb', h('small', auth.user ? 'PERSONAL BEST' : 'PERSONAL BEST (로컬)'), best === null ? '—' : m.formatRecord(best))));
  }
  if (auth.user) {
    api.get('/api/records/me').then((r) => {
      const changed = JSON.stringify(r.bests) !== JSON.stringify(serverBests);
      serverBests = r.bests || {};
      if (changed) renderSoloMenu();
    }).catch(() => {});
  }
}

export function initSolo() {
  $('#custom-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const opts = Object.fromEntries(f.entries());
    for (const k of ['hold', 'survivalGarbage', 'lockOut', 'useHandling']) opts[k] = f.has(k);
    startSolo('custom', opts);
  });
  $('#game-retry').addEventListener('click', () => session && pending && restart());
}

export function startSolo(modeId, custom = null) {
  pending = { modeId, custom };
  go('game', 'solo');
}

export function enterSoloGame() {
  if (!pending) return go('solo');
  restart();
}

async function restart() {
  destroySolo();
  const { modeId, custom } = pending;
  const mode = MODES[modeId];
  const settings = getSettings();
  let rules = mode.rules;
  let handling = settings.handling;
  if (modeId === 'custom') {
    rules = customRules(custom || {});
    if (custom?.useHandling) handling = { ...handling, das: Number(custom.das), arr: Number(custom.arr) };
  }
  // Logged-in players get a server-issued seed so the run can be verified for the leaderboard.
  let seed = randomSeed();
  let ticket = null;
  if (auth.user && RECORD_MODES.includes(modeId)) {
    try {
      const r = await api.post('/api/solo/start', { mode: modeId });
      seed = r.seed;
      ticket = r.ticket;
    } catch {
      toast('서버에 연결할 수 없어 기록이 로컬에만 저장됩니다.', { type: 'error' });
    }
  }
  const game = new Game({ seed, rules, handling });
  gameView.setup({
    mode: mode.name,
    sub: modeId === 'custom' ? '사용자 정의 규칙' : '',
    hud: mode.hud,
    player: auth.user ? { name: auth.user.nickname } : { name: 'GUEST' },
    retry: true,
    quit: 'solo',
  });
  const s = new GameSession({
    game,
    view: gameView,
    pausable: true,
    onRetry: () => restart(),
    onEnd: (g) => onSoloEnd(g, mode, { seed, ticket, rules, handling }),
  });
  gameView.pauseHandlers = { onResume: () => s.resume(), onRetry: () => restart(), onQuit: () => go('solo') };
  session = s;
  s.start({ countdown: 3 });
  document.addEventListener('visibilitychange', autoPause);
}

function autoPause() {
  if (document.hidden && session && !session.ended) session.pause();
}

async function onSoloEnd(game, mode, meta) {
  document.removeEventListener('visibilitychange', autoPause);
  const st = game.getStats();
  const valid = mode.isValid(game);
  let title = game.result === 'topout' ? 'GAME OVER' : game.endReason === 'time' ? 'TIME UP' : 'FINISHED';
  let big = null;
  let note = '';
  if (valid) {
    if (mode.id === 'survival') title = 'SURVIVED';
    const value = mode.recordValue(game);
    big = mode.formatRecord(value);
    const { isBest } = saveLocalRecord(mode.id, value, mode.better);
    if (isBest) note = '★ 로컬 최고 기록!';
    if (meta.ticket) {
      api.post('/api/solo/submit', {
        ticket: meta.ticket,
        replay: { events: game.log, endFrame: game.frame, handling: meta.handling },
      }).then((r) => {
        if (r.personalBest) toast(`서버 검증 완료 · 새로운 개인 최고 기록! (${mode.formatRecord(r.value)})`, { type: 'good' });
        else toast(`서버 검증 완료 · 기록 ${mode.formatRecord(r.value)}`, { type: 'good' });
        if (r.rank) toast(`글로벌 순위 #${r.rank}`, { type: 'good' });
      }).catch((e) => toast(`기록 검증 실패: ${e.message}`, { type: 'error' }));
    }
    sfx.win();
    gameView.celebrate();
  } else {
    if (mode.id === 'sprint') title = game.result === 'topout' ? 'GAME OVER' : 'INCOMPLETE';
    sfx.lose();
  }
  const replayData = {
    title: `${mode.name} 리플레이`,
    players: [{ name: auth.user?.nickname || 'GUEST', seed: game.seed, rules: game.rules, handling: game.handling, events: game.log.slice(), endFrame: game.frame }],
    mode: mode.id,
  };
  gameView.showPanel({
    title,
    big,
    kind: valid ? 'result-win' : 'result-lose',
    stats: [
      ...(note ? [['', note]] : []),
      ['시간', formatTime(game.frame)],
      ['점수', game.score.toLocaleString()],
      ['줄', st.lines],
      ['블록', st.pieces],
      ['PPS', st.pps.toFixed(2)],
      ['APM', st.apm.toFixed(1)],
      ['KPP', st.kpp.toFixed(2)],
      ['최대 콤보', Math.max(0, st.maxCombo)],
      ['T-Spin', st.tspins + st.minis],
      ['All Clear', st.pcs],
    ],
    buttons: [
      { label: '다시 하기 (R)', primary: true, onClick: () => restart() },
      { label: '리플레이 보기', onClick: () => openReplay(replayData) },
      { label: '메뉴로', onClick: () => go('solo') },
    ],
  });
  // allow R to retry from the result screen
  const onKey = (e) => {
    if (getSettings().keys.retry.includes(e.code) && session?.ended) {
      window.removeEventListener('keydown', onKey);
      restart();
    }
  };
  window.addEventListener('keydown', onKey);
  session.cleanupKey = () => window.removeEventListener('keydown', onKey);
}

export function destroySolo() {
  if (session) {
    session.cleanupKey?.();
    session.destroy();
    session = null;
  }
  document.removeEventListener('visibilitychange', autoPause);
}

export async function canLeaveSolo() {
  if (!session || session.ended || session.game.frame < 60) return true;
  session.pause();
  const ok = await confirmDialog('게임 종료', '진행 중인 게임을 종료할까요?');
  if (!ok) session.resume();
  return ok;
}

export function hasSoloSession() {
  return !!session;
}
