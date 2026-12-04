// Static (serverless) build: single-player only. Online menu entries stay visible but
// explain that they need the server version, and link to it when one is configured.
import { $, $$, h, clear, modal } from './dom.js';
import { CONFIG } from '../config.js';

export const ONLINE_SCREENS = ['play', 'lobby', 'room', 'ranked', 'leaderboard', 'profile', 'auth'];

function onlineLink(label = '온라인 버전 열기') {
  return CONFIG.onlineUrl ? h('a.btn.btn-small.btn-primary', { href: CONFIG.onlineUrl, target: '_blank', rel: 'noopener' }, label) : null;
}

export function showOnlineOnly() {
  modal('온라인 전용 기능', h('div',
    h('p', '이 페이지는 서버 없이 동작하는 싱글 플레이 버전입니다.'),
    h('p.muted.small', '대전·랭크·로그인·리더보드·프로필은 게임 서버가 있는 온라인 버전에서 이용할 수 있습니다.'),
    CONFIG.onlineUrl ? h('p.mt', onlineLink()) : null));
}

export function initOfflineMode() {
  document.body.classList.add('offline-build');
  $('#online-count').hidden = true;
  const status = $('#conn-status');
  status.dataset.state = 'solo';
  status.textContent = 'SINGLE PLAYER';
  clear($('#user-box')).append(onlineLink('온라인 대전 →') || '');

  for (const tile of $$('.menu-tile[data-go]')) {
    if (!ONLINE_SCREENS.includes(tile.dataset.go)) continue;
    // take the tile out of the router's [data-go] navigation and explain instead
    tile.dataset.online = tile.dataset.go;
    delete tile.dataset.go;
    tile.classList.add('locked');
    tile.querySelector('.tile-sub').textContent = '온라인 버전 전용';
    tile.addEventListener('click', showOnlineOnly);
  }
}
