// Profile: stats + graphs, recent matches (with replays), solo records,
// friends / requests / blocking, and account settings (nickname, bio, avatar, password).
import { $, h, clear, toast, avatarImg, timeAgo, confirmDialog } from './dom.js';
import { go } from './router.js';
import { api, auth } from '../net/api.js';
import { net, connect } from '../multiplayer/socket.js';
import { lineChart, CHART_COLORS } from './chart.js';
import { formatTime, MODES } from '../modes/index.js';
import { tierFor } from '../utils/ranks.js';
import { openServerReplay } from './replayView.js';
import { joinRoom, roomState } from '../multiplayer/room.js';

const fmtDuration = (sec) => {
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = Math.floor(sec % 60);
  return hh ? `${hh}시간 ${mm}분` : `${mm}분 ${ss}초`;
};

export async function renderProfile(userId) {
  const page = clear($('#profile-page'));
  const id = userId || auth.user?.id;
  page.append(h('div.page-head', h('button.btn-back', { onclick: () => history.length > 1 ? history.back() : go('menu') }, '← BACK'), h('h1', 'PROFILE')));
  if (!id) {
    page.append(h('div.card', h('p', '프로필을 보려면 로그인하세요.'), h('button.btn.btn-primary', { onclick: () => go('auth') }, '로그인 / 회원가입')));
    return;
  }
  let p;
  try {
    p = await api.get(`/api/users/${encodeURIComponent(id)}`);
  } catch (e) {
    page.append(h('div.card', h('p', e.message)));
    return;
  }
  const isMe = auth.user?.id === p.user.id;
  const tier = tierFor(p.rank.rating, p.rank.rd, p.rank.games);

  // ---- header
  const actions = h('div.row.gap');
  if (!isMe && auth.user) {
    actions.append(
      h('button.btn.btn-small', { onclick: () => api.post('/api/friends/request', { userId: p.user.id }).then((r) => toast(r.status === 'accepted' ? '친구가 되었습니다!' : '친구 요청을 보냈습니다.', { type: 'good' })).catch((e) => toast(e.message, { type: 'error' })) }, '친구 추가'),
      h('button.btn.btn-small.btn-danger', { onclick: async () => { if (await confirmDialog('차단', `${p.user.name} 님을 차단할까요? 채팅과 초대, 친구 요청이 차단됩니다.`)) api.post('/api/friends/block', { userId: p.user.id }).then(() => toast('차단했습니다.')).catch((e) => toast(e.message, { type: 'error' })); } }, '차단'));
  }
  page.append(h('div.card.profile-head',
    avatarImg(p.user, 'lg'),
    h('div.info',
      h('div.nick', p.user.name, ' ', h('span.status-dot', { class: `status-dot ${p.user.online ? 'on' : ''}`, title: p.user.online ? '접속 중' : '오프라인' })),
      h('div.uname', `@${p.user.username} · 가입 ${new Date(p.user.createdAt).toLocaleDateString()}`),
      p.user.bio ? h('p', p.user.bio) : null,
      actions),
    h('div', { style: { textAlign: 'right' } },
      h('div.rank-tier', { style: { color: tier.color } }, tier.name),
      h('div.rank-big', String(p.rank.rating)),
      h('div.muted.small', `±${p.rank.rd * 2} · ${p.rank.wins}승 ${p.rank.losses}패${p.rank.position ? ` · #${p.rank.position}` : ''}`))));

  // ---- stat tiles
  const s = p.stats;
  const tile = (k, v, accent = false) => h('div.stat-tile', h('div.k', k), h('div.v', { class: accent ? 'v accent' : 'v' }, v));
  page.append(h('div.profile-grid',
    tile('APM', s.apm.toFixed(1), true), tile('PPS', s.pps.toFixed(2), true), tile('KPP', s.kpp.toFixed(2)),
    tile('승률', `${(s.winRate * 100).toFixed(1)}%`), tile('대전 수', `${s.gamesPlayed} (${s.wins}승)`),
    tile('평균 생존 시간', fmtDuration(s.avgSurvival)), tile('최고 콤보', s.maxCombo), tile('총 공격량', s.totalAttack.toLocaleString()),
    tile('총 방어량', s.totalCancelled.toLocaleString()), tile('총 플레이 시간', fmtDuration(s.playTime)), tile('T-Spin', s.tspins), tile('Perfect Clear', s.pcs),
    tile('40 LINES 최고', s.sprintBest !== null ? formatTime(s.sprintBest) : '—', true), tile('BLITZ 최고', s.blitzBest !== null ? s.blitzBest.toLocaleString() : '—'),
    tile('SURVIVAL 최고', s.survivalBest !== null ? formatTime(s.survivalBest) : '—'), tile('KO', s.kos)));

  // ---- charts (oldest -> newest)
  const ms = p.matches.slice().reverse();
  const label = (m) => `${new Date(m.date).toLocaleDateString()} ${m.won ? '승' : '패'}`;
  const ranked = ms.filter((m) => m.ratingAfter !== null);
  page.append(h('div.charts-row',
    lineChart({ title: 'APM (최근 경기)', points: ms.map((m) => ({ value: m.apm, label: label(m) })), color: CHART_COLORS.cyan }),
    lineChart({ title: 'PPS (최근 경기)', points: ms.map((m) => ({ value: m.pps, label: label(m) })), color: CHART_COLORS.gold, format: (v) => v.toFixed(2) }),
    lineChart({ title: '레이팅 변화', points: ranked.map((m) => ({ value: m.ratingAfter, label: label(m) })), color: CHART_COLORS.violet, format: (v) => Math.round(v).toString() })));

  // ---- matches + solo
  const cols = h('div.profile-cols');
  const matchTable = h('table.table', h('tr', h('th', '결과'), h('th', '상대'), h('th.num', 'APM'), h('th.num', 'PPS'), h('th.num', '시간'), h('th', '')),
    p.matches.map((m) => h('tr.match-row',
      h('td', h('span', { class: m.won ? 'win' : 'loss' }, m.players > 2 ? `#${m.placement}` : m.won ? 'WIN' : 'LOSS'), m.ranked ? h('span.badge', { style: { marginLeft: '6px' } }, 'RANKED') : null,
        m.ratingAfter !== null ? h('div.muted.small', `${Math.round(m.ratingAfter)} (${m.ratingAfter >= m.ratingBefore ? '+' : ''}${Math.round(m.ratingAfter - m.ratingBefore)})`) : null),
      h('td', m.opponents.join(', '), h('div.muted.small', timeAgo(m.date))),
      h('td.num', m.apm.toFixed(1)), h('td.num', m.pps.toFixed(2)), h('td.num', formatTime(m.frames).slice(0, -4)),
      h('td', m.replayId ? h('button.btn.btn-small', { onclick: () => openServerReplay(m.replayId) }, '▶') : null))));
  const soloTable = h('table.table', h('tr', h('th', '모드'), h('th.num', '기록'), h('th', ''), h('th', '')),
    p.solo.map((r) => h('tr', h('td', MODES[r.mode]?.name || r.mode), h('td.num', MODES[r.mode]?.formatRecord(r.value) ?? r.value), h('td.muted.small', timeAgo(r.date)),
      h('td', r.replayId ? h('button.btn.btn-small', { onclick: () => openServerReplay(r.replayId) }, '▶') : null))));
  cols.append(
    h('div.card', h('h2', '최근 대전'), p.matches.length ? matchTable : h('div.empty', '아직 대전 기록이 없습니다.')),
    h('div', h('div.card', h('h2', '최근 솔로 기록'), p.solo.length ? soloTable : h('div.empty', '솔로 기록이 없습니다.')), isMe ? friendsCard() : null));
  page.append(cols);
  if (isMe) page.append(accountCard(p));
}

// ---------------- friends ----------------
let reloadFriends = null; // set while a friends card is on screen
function friendsCard() {
  const card = h('div.card.mt', h('h2', '친구'));
  const body = h('div', '불러오는 중…');
  const form = h('form.row.gap', { onsubmit: async (e) => {
    e.preventDefault();
    const name = e.target.elements.q.value.trim();
    if (!name) return;
    try {
      const r = await api.post('/api/friends/request', { username: name });
      toast(r.status === 'accepted' ? '친구가 되었습니다!' : '친구 요청을 보냈습니다.', { type: 'good' });
      e.target.reset();
      load();
    } catch (err) { toast(err.message, { type: 'error' }); }
  } }, h('input', { name: 'q', placeholder: '아이디로 친구 추가', maxLength: 20, style: { flex: 1 } }), h('button.btn.btn-small', { type: 'submit' }, '요청'));
  card.append(form, body);
  const act = (fn) => fn.then(load).catch((e) => toast(e.message, { type: 'error' }));
  async function load() {
    try {
      const f = await api.get('/api/friends');
      clear(body);
      const row = (u, ...btns) => h('div.friend-item', h('span', { class: `status-dot ${u.online ? 'on' : ''}` }), avatarImg(u),
        h('button.link-btn.grow', { onclick: () => go('profile', u.id) }, u.name), ...btns);
      if (f.incoming.length) body.append(h('h3.mt', '받은 요청'), ...f.incoming.map((u) => row(u,
        h('button.btn.btn-small', { onclick: () => act(api.post('/api/friends/accept', { userId: u.id })) }, '수락'),
        h('button.btn.btn-small', { onclick: () => act(api.post('/api/friends/decline', { userId: u.id })) }, '거절'))));
      body.append(h('h3.mt', `친구 ${f.friends.length}`));
      if (!f.friends.length) body.append(h('div.muted.small', '아직 친구가 없습니다.'));
      body.append(...f.friends.map((u) => row(u,
        u.online && roomState.room && !roomState.room.system ? h('button.btn.btn-small', { onclick: () => net.request('room:invite', { userId: u.id }).then(() => toast('초대를 보냈습니다.')).catch((e) => toast(e.message, { type: 'error' })) }, '초대') : null,
        h('button.btn.btn-small', { onclick: async () => (await confirmDialog('친구 삭제', `${u.name} 님을 친구에서 삭제할까요?`)) && act(api.del(`/api/friends/${u.id}`)) }, '삭제'))));
      if (f.outgoing.length) body.append(h('h3.mt', '보낸 요청'), ...f.outgoing.map((u) => row(u, h('button.btn.btn-small', { onclick: () => act(api.del(`/api/friends/${u.id}`)) }, '취소'))));
      if (f.blocked.length) body.append(h('h3.mt', '차단 목록'), ...f.blocked.map((u) => row(u, h('button.btn.btn-small', { onclick: () => act(api.del(`/api/friends/block/${u.id}`)) }, '차단 해제'))));
    } catch (e) {
      clear(body).append(e.message);
    }
  }
  load();
  reloadFriends = () => (card.isConnected ? load() : (reloadFriends = null));
  return card;
}

// ---------------- account ----------------
function accountCard(p) {
  const profileForm = h('form.account-form', { onsubmit: async (e) => {
    e.preventDefault();
    try {
      const r = await api.put('/api/profile', { nickname: e.target.elements.nickname.value, bio: e.target.elements.bio.value });
      auth.set(r.user);
      toast('프로필을 저장했습니다.', { type: 'good' });
      renderProfile();
    } catch (err) { toast(err.message, { type: 'error' }); }
  } },
  h('label', '닉네임', h('input', { name: 'nickname', value: p.user.name, maxLength: 20, required: true })),
  h('label', '소개', h('input', { name: 'bio', value: p.user.bio, maxLength: 160 })),
  h('button.btn', { type: 'submit' }, '프로필 저장'));

  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', onchange: (e) => uploadAvatar(e.target.files[0]) });
  const avatarBox = h('div.account-form', h('label', '프로필 이미지 (자동으로 128×128로 줄여서 업로드)', file),
    h('button.btn.btn-small', { onclick: () => api.del('/api/profile/avatar').then((r) => { auth.set(r.user); renderProfile(); }).catch((e) => toast(e.message, { type: 'error' })) }, '이미지 삭제'));

  const pwForm = h('form.account-form', { onsubmit: async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    if (f.next.value !== f.confirm.value) return toast('새 비밀번호가 일치하지 않습니다.', { type: 'error' });
    try {
      await api.post('/api/auth/password', { current: f.current.value, next: f.next.value });
      toast('비밀번호를 변경했습니다. 다른 기기에서는 로그아웃됩니다.', { type: 'good' });
      e.target.reset();
    } catch (err) { toast(err.message, { type: 'error' }); }
  } },
  h('label', '현재 비밀번호', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
  h('label', '새 비밀번호 (8자 이상, 영문+숫자)', h('input', { name: 'next', type: 'password', autocomplete: 'new-password', minLength: 8, required: true })),
  h('label', '새 비밀번호 확인', h('input', { name: 'confirm', type: 'password', autocomplete: 'new-password', required: true })),
  h('button.btn', { type: 'submit' }, '비밀번호 변경'));

  return h('div.card.mt', h('h2', '계정 설정'),
    h('div.profile-cols', h('div', profileForm, h('div.mt', avatarBox)), h('div', pwForm,
      h('button.btn.btn-danger.mt', { onclick: async () => {
        if (!(await confirmDialog('모든 기기에서 로그아웃', '이 계정의 모든 세션을 종료합니다.'))) return;
        await api.post('/api/auth/logout-all').catch(() => {});
        auth.set(null);
        connect();
        go('menu');
      } }, '모든 기기에서 로그아웃'))));
}

// Resize client-side to 128x128 JPEG to keep uploads tiny.
function uploadAvatar(f) {
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return toast('PNG, JPEG, WEBP 이미지만 가능합니다.', { type: 'error' });
  if (f.size > 8 * 1024 * 1024) return toast('파일이 너무 큽니다.', { type: 'error' });
  const img = new Image();
  const url = URL.createObjectURL(f);
  img.onload = async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const s = Math.min(img.width, img.height);
    g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
    URL.revokeObjectURL(url);
    try {
      const r = await api.put('/api/profile/avatar', { image: c.toDataURL('image/jpeg', 0.85) });
      auth.set(r.user);
      toast('프로필 이미지를 변경했습니다.', { type: 'good' });
      renderProfile();
    } catch (e) { toast(e.message, { type: 'error' }); }
  };
  img.onerror = () => toast('이미지를 읽을 수 없습니다.', { type: 'error' });
  img.src = url;
}

// Friend notifications (requests / accepted / presence)
export function initFriendNotifications() {
  net.on('friend:event', (e) => {
    if (e.type === 'request') toast(`${e.name || '누군가'} 님이 친구 요청을 보냈습니다.`, { timeout: 8000, actions: [{ label: '수락', onClick: () => api.post('/api/friends/accept', { userId: e.from }).then(() => { toast('친구가 되었습니다!', { type: 'good' }); reloadFriends?.(); }).catch((err) => toast(err.message, { type: 'error' })) }] });
    if (e.type === 'accepted') toast(`${e.name || '상대'} 님이 친구 요청을 수락했습니다.`, { type: 'good' });
    reloadFriends?.();
  });
  net.on('friend:presence', () => reloadFriends?.());
}

export { joinRoom };
