// Lobby (room list, create/join) and room screen (players, teams, host controls, chat, invites).
import { $, h, clear, toast, modal, avatarImg } from '../ui/dom.js';
import { go, currentScreen } from '../ui/router.js';
import { net } from './socket.js';
import { auth, api } from '../net/api.js';
import { TEAM_COLORS } from '../ui/gameView.js';
import { openServerReplay } from '../ui/replayView.js';
import { tierFor } from '../utils/ranks.js';

export const roomState = { room: null, chat: [] };
const TEAM_NAMES = ['RED', 'BLUE', 'GREEN', 'YELLOW'];

// ---------------- lobby ----------------
export async function refreshRoomList() {
  const list = $('#room-list');
  try {
    const { rooms } = await net.request('room:list');
    clear(list);
    if (!rooms.length) list.append(h('div.empty', '공개 방이 없습니다. 새로 만들어 보세요!'));
    for (const r of rooms) {
      list.append(h('div.room-item',
        h('div.grow', h('div.room-name', r.name, r.hasPassword ? ' 🔒' : ''), h('div.room-meta', `${r.teamMode === 'teams' ? '팀 대전' : '개인전'} · 방장 ${r.host} · ${r.state === 'playing' ? '게임 중' : '대기 중'}`)),
        h('span.mono', `${r.players}/${r.maxPlayers}`),
        h('button.btn.btn-small', { onclick: () => joinRoom(r.code, r.hasPassword) }, r.players >= r.maxPlayers || r.state === 'playing' ? '관전' : '참가')));
    }
  } catch (e) {
    clear(list).append(h('div.empty', e.message));
  }
}

export async function joinRoom(code, needsPassword = false, password = '') {
  if (needsPassword && !password) {
    const input = h('input', { type: 'password', maxLength: 32, placeholder: '비밀번호' });
    modal('비밀번호 입력', input, [
      { label: '취소' },
      { label: '참가', primary: true, onClick: () => joinRoom(code, false, input.value) },
    ]);
    setTimeout(() => input.focus(), 50);
    return;
  }
  try {
    const r = await net.request('room:join', { code, password });
    go('room', r.code);
  } catch (e) {
    toast(e.message, { type: 'error' });
  }
}

export function initLobby() {
  $('#room-refresh').addEventListener('click', refreshRoomList);
  $('#create-room-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await net.request('room:create', {
        name: f.get('name'), maxPlayers: Number(f.get('maxPlayers')), teamMode: f.get('teamMode'),
        isPrivate: f.has('isPrivate'), password: f.get('password') || '',
      });
      go('room', r.code);
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  });
  $('#join-code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    joinRoom(String(f.get('code')).toUpperCase(), false, f.get('password') || '');
  });
  const nameInput = $('#create-room-form [name=name]');
  auth.onChange(() => (nameInput.value = `${net.user?.name || auth.user?.name || 'Player'}의 방`));

  // ---- room screen controls ----
  $('#room-leave').addEventListener('click', () => leaveRoom());
  $('#room-start').addEventListener('click', () => net.request('room:start').catch((e) => toast(e.message, { type: 'error' })));
  $('#room-spectate').addEventListener('click', () => {
    const me = myMember();
    net.request('room:spectate', { on: !me?.spectating }).catch((e) => toast(e.message, { type: 'error' }));
  });
  $('#room-invite').addEventListener('click', inviteDialog);
  $('#room-code').addEventListener('click', () => {
    navigator.clipboard?.writeText(roomState.room?.code || '');
    toast('방 코드를 복사했습니다.');
  });
  $('#room-chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = e.target.elements.msg;
    const text = input.value.trim();
    if (!text) return;
    net.request('room:chat', { text }).catch((err) => toast(err.message, { type: 'error' }));
    input.value = '';
  });

  net.on('room:state', (r) => {
    roomState.room = r;
    if (currentScreen() === 'room') renderRoom();
  });
  net.on('room:chat', (m) => {
    roomState.chat.push(m);
    if (roomState.chat.length > 80) roomState.chat.shift();
    if (currentScreen() === 'room') appendChat(m);
  });
  net.on('room:kicked', () => {
    roomState.room = null;
    toast('방에서 추방되었습니다.', { type: 'error' });
    go('lobby');
  });
  net.on('room:closed', ({ code }) => {
    if (roomState.room?.code !== code) return;
    roomState.room = null;
    if (currentScreen() === 'room') go('menu');
  });
  net.on('room:invite', ({ code, name, from }) => {
    toast(`${from.name} 님이 "${name}" 방에 초대했습니다.`, { timeout: 15000, actions: [{ label: '참가', onClick: () => joinRoom(code) }] });
  });
  net.on('room:result', (r) => {
    if (roomState.room) roomState.room.lastResults = r;
    if (currentScreen() === 'room') renderRoom();
  });
}

function myMember() {
  return roomState.room?.members.find((m) => m.id === net.user?.id);
}

export async function enterRoom(code) {
  try {
    const r = await net.request('room:sync');
    if (!r.room || (code && r.room.code !== code)) {
      if (code) {
        await net.request('room:join', { code }).catch((e) => { throw e; });
        return enterRoom(code);
      }
      return go('lobby');
    }
    roomState.room = r.room;
    roomState.chat = r.chat || [];
    renderRoom(true);
  } catch (e) {
    toast(e.message, { type: 'error' });
    go('lobby');
  }
}

export async function leaveRoom() {
  await net.request('room:leave').catch(() => {});
  roomState.room = null;
  go('lobby');
}

function renderRoom(fullChat = false) {
  const r = roomState.room;
  if (!r) return;
  const meId = net.user?.id;
  const isHost = r.hostId === meId;
  $('#room-title').textContent = r.name;
  $('#room-code').textContent = r.code;
  const players = r.members.filter((m) => !m.spectating);
  const specs = r.members.filter((m) => m.spectating);
  $('#room-count').textContent = `${players.length}/${r.maxPlayers}`;
  const list = clear($('#room-players'));
  for (const m of players) {
    const row = h('div.room-player', { style: { '--team-color': r.teamMode === 'teams' && m.team !== null ? TEAM_COLORS[m.team] : 'transparent' } },
      avatarImg(m, 'md'),
      h('div.grow',
        h('div.name', m.name, m.id === meId ? ' (나)' : ''),
        h('div.muted.small', m.guest ? 'GUEST' : m.rating ? `${m.rating} TR` : '')),
      m.id === r.hostId ? h('span.badge.host', 'HOST') : null,
      r.settings.firstTo > 1 || m.wins ? h('span.badge.green', `${m.wins}승`) : null,
      m.inGame ? h('span.badge', '게임 중') : null);
    if (r.teamMode === 'teams') {
      if (m.id === meId && r.state === 'lobby') {
        row.append(h('select', { onchange: (e) => net.request('room:team', { team: Number(e.target.value) }) },
          TEAM_NAMES.map((n, i) => h('option', { value: i, selected: m.team === i }, n))));
      } else row.append(h('span.badge', { style: { color: TEAM_COLORS[m.team] } }, TEAM_NAMES[m.team] || ''));
    }
    if (isHost && m.id !== meId && !r.system) {
      row.append(h('button.btn.btn-small', { title: '방장 넘기기', onclick: () => net.request('room:host', { userId: m.id }).catch((e) => toast(e.message, { type: 'error' })) }, '👑'));
      row.append(h('button.btn.btn-small.btn-danger', { onclick: () => net.request('room:kick', { userId: m.id }).catch((e) => toast(e.message, { type: 'error' })) }, '추방'));
    }
    if (!m.guest) row.querySelector('.name').style.cursor = 'pointer';
    row.querySelector('.name').addEventListener('click', () => !m.guest && go('profile', m.id));
    list.append(row);
  }
  const specEl = clear($('#room-spectators'));
  specEl.append(specs.length ? specs.map((m) => m.name).join(', ') : '없음');
  $('#room-host-controls').classList.toggle('hidden', !isHost || r.system);
  $('#room-start').disabled = r.state !== 'lobby';
  $('#room-spectate').textContent = myMember()?.spectating ? '플레이어로 참가' : '관전으로 전환';
  $('#room-spectate').classList.toggle('hidden', r.system);
  $('#room-invite').classList.toggle('hidden', r.system || !auth.user);
  renderSettings(r, isHost);
  renderResults(r);
  if (fullChat) {
    clear($('#room-chat'));
    roomState.chat.forEach(appendChat);
  }
  if (r.state === 'playing' && r.matchId && !myMember()?.inGame) {
    // a game is running: offer to watch it
    const res = $('#room-results');
    res.prepend(h('div.row.gap', h('span.muted', '게임이 진행 중입니다.'), h('button.btn.btn-small', { onclick: () => go('game', 'versus') }, '관전하기')));
  }
}

function renderSettings(r, isHost) {
  const box = clear($('#room-settings'));
  const editable = isHost && r.state === 'lobby' && !r.system;
  const set = (patch) => net.request('room:settings', patch).catch((e) => toast(e.message, { type: 'error' }));
  const field = (label, ctl) => h('label', label, ctl);
  const sel = (key, opts, val, parse = (v) => v) => h('select', { disabled: !editable, onchange: (e) => set({ [key]: parse(e.target.value) }) }, opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val) }, l)));
  box.append(
    field('최대 인원', sel('maxPlayers', [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, `${n}명`]), r.maxPlayers, Number)),
    field('모드', sel('teamMode', [['ffa', '개인전'], ['teams', '팀 대전']], r.teamMode)),
    field('선승제', sel('firstTo', [1, 2, 3, 4, 5, 7].map((n) => [n, n === 1 ? '단판' : `${n}선승`]), r.settings.firstTo, Number)),
    field('중력', sel('gravity', [[0.01, '느림'], [0.02, '보통'], [0.05, '빠름'], [0.1, '매우 빠름']], r.settings.gravity, Number)),
    field('한 번에 들어오는 쓰레기 줄', sel('garbageCap', [[4, '4줄'], [8, '8줄'], [12, '12줄'], [20, '무제한']], r.settings.garbageCap, Number)),
    field('공개 여부', sel('isPrivate', [['false', '공개'], ['true', '비공개']], String(r.isPrivate), (v) => v === 'true')),
  );
}

function renderResults(r) {
  const box = clear($('#room-results'));
  const res = r.lastResults;
  if (!res) return;
  box.append(h('h3', '최근 게임 결과'));
  box.append(h('table.table',
    h('tr', h('th', '#'), h('th', '플레이어'), h('th.num', 'APM'), h('th.num', 'PPS'), h('th.num', '공격'), h('th.num', 'KO'), res.ratingChanges ? h('th.num', '레이팅') : null),
    res.results.map((x) => {
      const ch = res.ratingChanges?.[x.id];
      return h('tr', { class: x.id === net.user?.id ? 'me' : '' }, h('td', x.placement), h('td', x.name), h('td.num', x.stats.apm.toFixed(1)), h('td.num', x.stats.pps.toFixed(2)), h('td.num', x.stats.sent), h('td.num', x.kos),
        ch ? h('td.num', { style: { color: ch.delta >= 0 ? 'var(--good)' : 'var(--bad)' } }, `${ch.after} (${ch.delta >= 0 ? '+' : ''}${ch.delta})`) : null);
    })));
  if (res.replayId) box.append(h('button.btn.btn-small.mt', { onclick: () => openServerReplay(res.replayId) }, '▶ 리플레이 보기'));
}

function appendChat(m) {
  const log = $('#room-chat');
  log.append(m.system ? h('div.sys', m.text) : h('div', h('b', `${m.from}: `), m.text));
  while (log.children.length > 100) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}

async function inviteDialog() {
  try {
    const f = await api.get('/api/friends');
    const online = f.friends.filter((x) => x.online);
    const body = h('div', online.length ? online.map((u) => h('div.friend-item', avatarImg(u), h('span.grow', u.name),
      h('button.btn.btn-small', { onclick: (e) => net.request('room:invite', { userId: u.id }).then(() => { e.target.disabled = true; e.target.textContent = '초대함'; }).catch((err) => toast(err.message, { type: 'error' })) }, '초대'))) : h('p.muted', '접속 중인 친구가 없습니다.'));
    modal('친구 초대', body);
  } catch (e) {
    toast(e.message, { type: 'error' });
  }
}

export function tierLabel(user) {
  if (!user || user.guest || user.rating === null || user.rating === undefined) return '';
  const t = tierFor(user.rating, user.rd ?? 0, user.rankedGames ?? 99);
  return t.name;
}
