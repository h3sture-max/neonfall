// Global leaderboards: ranked (season rating) and solo records.
import { $, $$, h, clear, avatarImg } from './dom.js';
import { go } from './router.js';
import { api, auth } from '../net/api.js';
import { MODES } from '../modes/index.js';
import { tierFor } from '../utils/ranks.js';

let tab = 'ranked';

export function initLeaderboard() {
  $('#lb-tabs').addEventListener('click', (e) => {
    const t = e.target.dataset.lb;
    if (!t) return;
    tab = t;
    renderLeaderboard();
  });
}

export async function renderLeaderboard() {
  $$('#lb-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.lb === tab));
  const table = clear($('#lb-table'));
  const season = $('#lb-season');
  season.textContent = '';
  table.append(h('tr', h('td', '불러오는 중…')));
  try {
    const r = await api.get(`/api/leaderboard/${tab}?limit=100`);
    clear(table);
    const nameCell = (u) => h('td', h('button.link-btn', { onclick: () => go('profile', u.id) }, avatarImg(u), u.name));
    if (tab === 'ranked') {
      season.textContent = `${r.season.name} · ${new Date(r.season.startsAt).toLocaleDateString()} 시작`;
      table.append(h('tr', h('th', '#'), h('th', '플레이어'), h('th', '티어'), h('th.num', '레이팅'), h('th.num', '승'), h('th.num', '패')));
      for (const x of r.rows) {
        const t = tierFor(x.rating, x.rd, x.games);
        table.append(h('tr', { class: x.user.id === auth.user?.id ? 'me' : '' }, h('td', x.rank), nameCell(x.user),
          h('td', h('span', { style: { color: t.color, fontWeight: 800 } }, t.name)), h('td.num', `${x.rating} ±${x.rd * 2}`), h('td.num', x.wins), h('td.num', x.losses)));
      }
    } else {
      const m = MODES[tab];
      table.append(h('tr', h('th', '#'), h('th', '플레이어'), h('th.num', m.recordKey === 'score' ? '점수' : '시간')));
      for (const x of r.rows) table.append(h('tr', { class: x.user.id === auth.user?.id ? 'me' : '' }, h('td', x.rank), nameCell(x.user), h('td.num', m.formatRecord(x.value))));
    }
    if (!r.rows.length) table.append(h('tr', h('td.empty', { colSpan: 6 }, '아직 기록이 없습니다.')));
  } catch (e) {
    clear(table).append(h('tr', h('td', e.message)));
  }
}
