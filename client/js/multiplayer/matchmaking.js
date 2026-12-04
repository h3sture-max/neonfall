// Matchmaking UI: Quick Play (casual) and Ranked queues, match-found confirmation.
import { $, h, toast, modal } from '../ui/dom.js';
import { go } from '../ui/router.js';
import { net } from './socket.js';
import { auth, api } from '../net/api.js';
import { tierFor } from '../utils/ranks.js';
import { sfx } from '../utils/audio.js';

let state = { queued: false, type: null };
let foundModal = null;

function statusEl(type) {
  return type === 'ranked' ? $('#ranked-status') : $('#casual-status');
}

function render() {
  for (const type of ['casual', 'ranked']) {
    const el = statusEl(type);
    const mine = state.queued && state.type === type;
    el.classList.toggle('searching', mine);
    el.textContent = mine ? `상대를 찾는 중… ${state.wait || 0}초 · 대기 ${state.size || 1}명 · 탐색 범위 ±${state.window || 100}` : '대기 중이 아닙니다.';
    const find = type === 'ranked' ? $('#ranked-find') : $('#casual-find');
    const cancel = type === 'ranked' ? $('#ranked-cancel') : $('#casual-cancel');
    find.disabled = state.queued;
    cancel.disabled = !mine;
  }
}

export async function joinQueue(type) {
  if (type === 'ranked' && !auth.user) {
    toast('랭크 매치는 로그인이 필요합니다.', { type: 'error' });
    return go('auth');
  }
  try {
    await net.request('mm:join', { type });
    state = { queued: true, type, wait: 0 };
    render();
  } catch (e) {
    toast(e.message, { type: 'error' });
  }
}

export async function leaveQueue() {
  await net.request('mm:leave').catch(() => {});
  state = { queued: false };
  render();
}

export function initMatchmaking() {
  $('#casual-find').addEventListener('click', () => joinQueue('casual'));
  $('#ranked-find').addEventListener('click', () => joinQueue('ranked'));
  $('#casual-cancel').addEventListener('click', leaveQueue);
  $('#ranked-cancel').addEventListener('click', leaveQueue);
  net.on('mm:status', (s) => {
    state = s.queued ? s : { queued: false };
    if (s.reason) toast(s.reason);
    render();
  });
  net.on('mm:requeued', (s) => toast(s.reason));
  net.on('mm:found', (f) => {
    sfx.countdown(0);
    foundModal?.close();
    let left = Math.round(f.timeout / 1000);
    const timer = h('span.mono', `${left}`);
    const body = h('div', h('p', `상대: `, h('b', f.opponent.name), f.opponent.rating ? ` (${f.opponent.rating} TR)` : ''), h('p.muted', '연결을 확인합니다. 수락하면 바로 게임이 시작됩니다. 남은 시간: ', timer, '초'));
    const iv = setInterval(() => { left--; timer.textContent = left; if (left <= 0) { clearInterval(iv); foundModal?.close(); } }, 1000);
    foundModal = modal(f.type === 'ranked' ? '랭크 매치 발견!' : '상대를 찾았습니다!', body, [
      { label: '거절', onClick: () => { clearInterval(iv); leaveQueue(); } },
      { label: '수락', primary: true, onClick: () => { clearInterval(iv); net.request('mm:accept', { id: f.id }).catch(() => {}); body.textContent = '상대의 수락을 기다리는 중…'; return false; } },
    ]);
  });
  net.on('mm:matched', ({ code }) => {
    foundModal?.close();
    foundModal = null;
    state = { queued: false };
    render();
    go('room', code);
  });
  render();
}

export async function renderRankCard() {
  const card = $('#rank-card');
  card.textContent = '';
  if (!auth.user) {
    card.append(h('h2', '랭크'), h('p.muted', '랭크 매치에 참여하려면 로그인하세요.'), h('button.btn.btn-primary', { onclick: () => go('auth') }, '로그인 / 회원가입'));
    return;
  }
  try {
    const p = await api.get(`/api/users/${auth.user.id}`);
    const t = tierFor(p.rank.rating, p.rank.rd, p.rank.games);
    card.append(
      h('h2', `${p.rank.season} 랭크`),
      h('div.rank-tier', { style: { color: t.color } }, t.name, t.provisional ? h('span.muted.small', ` (배치 ${Math.min(p.rank.games, 5)}/5)`) : null),
      h('div.rank-big', `${p.rank.rating}`, h('span.muted.small', ` ±${p.rank.rd * 2}`)),
      h('div.muted', `${p.rank.wins}승 ${p.rank.losses}패 · 최고 ${p.rank.peak}${p.rank.position ? ` · 글로벌 #${p.rank.position}` : ''}`),
      h('p.muted.small', 'Glicko-2 레이팅: 실력 추정치와 불확실도(±)를 함께 계산하며, 경기가 쌓일수록 정확해집니다.'));
  } catch (e) {
    card.append(h('p.muted', e.message));
  }
}

export function queueState() {
  return state;
}
