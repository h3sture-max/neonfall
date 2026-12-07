// Entry point: wires screens, settings, audio, auth and networking together.
import { registerScreen, startRouter, go, currentScreen } from './ui/router.js';
import { renderSettings, applyVisuals } from './ui/settings.js';
import { initSolo, renderSoloMenu, enterSoloGame, destroySolo, canLeaveSolo } from './ui/solo.js';
import { initReplayControls, enterReplay, destroyReplay } from './ui/replayView.js';
import { unlockAudio, startMusic } from './utils/audio.js';
import { onSettingsChange } from './utils/storage.js';
import { gameView } from './ui/gameView.js';
import { confirmDialog, toast } from './ui/dom.js';
import { connect, net } from './multiplayer/socket.js';
import { initLobby, refreshRoomList, enterRoom, roomState } from './multiplayer/room.js';
import { initMatchmaking, renderRankCard } from './multiplayer/matchmaking.js';
import { VersusClient } from './multiplayer/synchronization.js';
import { initAuth, renderUserBox } from './ui/auth.js';
import { loadMe, auth } from './net/api.js';
import { renderProfile, initFriendNotifications } from './ui/profile.js';
import { initLeaderboard, renderLeaderboard } from './ui/leaderboard.js';
import { CONFIG } from './config.js';
import { initOfflineMode, ONLINE_SCREENS, showOnlineOnly } from './ui/offline.js';
import { initPwa } from './utils/pwa.js';

applyVisuals();
onSettingsChange(applyVisuals);
initPwa();

// ---------- online versus lifecycle ----------
let versus = null;
let pendingStart = null;

function startVersus(payload) {
  versus?.destroy();
  versus = new VersusClient(payload, {
    onEnd: () => {
      const sys = roomState.room?.system;
      versus.showResults({
        note: sys && (payload.meta?.firstTo || 1) > 1 ? '세트가 끝나지 않았다면 다음 게임이 곧 시작됩니다.' : '',
        buttons: [
          { label: sys ? '메뉴로' : '방으로 돌아가기', primary: true, onClick: () => go(sys ? (payload.meta?.ranked ? 'ranked' : 'play') : 'room') },
        ],
      });
    },
  });
  versus.start();
}

net.on('game:start', (p) => {
  pendingStart = p;
  if (currentScreen() === 'game') {
    destroySolo();
    destroyReplay();
    startVersus(p);
  } else go('game', 'versus');
});
net.on('game:resume', (p) => {
  pendingStart = p;
  if (currentScreen() === 'game' && versus && versus.matchId === p.matchId) return; // already running here
  if (currentScreen() === 'game') startVersus(p);
  else go('game', 'versus');
});
net.on('room:result', (r) => {
  // add replay link + rating change to the result panel when the server has stored the game
  if (!versus || !versus.lastEnd || versus.lastEnd.matchId !== r.matchId) return;
  const ch = r.ratingChanges?.[net.user?.id];
  const sys = roomState.room?.system;
  versus.showResults({
    rating: ch ? `${ch.after} TR (${ch.delta >= 0 ? '+' : ''}${ch.delta})` : null,
    note: r.setWinner && (versus.info.meta?.firstTo || 1) > 1 ? `세트 종료 · ${r.results.find((x) => x.id === r.setWinner)?.name || ''} 승리` : sys && !r.setWinner ? '다음 게임이 곧 시작됩니다…' : '',
    buttons: [
      ...(r.replayId ? [{ label: '리플레이 보기', onClick: () => import('./ui/replayView.js').then((m) => m.openServerReplay(r.replayId)) }] : []),
      { label: sys ? '메뉴로' : '방으로 돌아가기', primary: true, onClick: () => go(sys ? (roomState.room?.ranked ? 'ranked' : 'play') : 'room') },
    ],
  });
});

// ---------- screens ----------
// In the static (offline) build, screens that need the server only explain that and go back.
const screen = (name, opts) => registerScreen(name, CONFIG.offline && ONLINE_SCREENS.includes(name)
  ? { enter: () => { go('menu'); showOnlineOnly(); } }
  : opts);
screen('menu');
screen('settings', { enter: renderSettings });
screen('solo', { enter: renderSoloMenu });
screen('play');
screen('profile', { enter: (id) => renderProfile(id) });
screen('leaderboard', { enter: renderLeaderboard });
screen('ranked', { enter: renderRankCard });
screen('auth', { enter: () => auth.user && go('menu') });
screen('lobby', { enter: refreshRoomList });
screen('room', {
  enter: (code) => enterRoom(code),
  canLeave: async (target) => {
    if (target === 'game' || !roomState.room) return true;
    return true;
  },
});
registerScreen('game', {
  enter(param) {
    if (param === 'solo') enterSoloGame();
    else if (param === 'replay') enterReplay();
    else if (param === 'versus') {
      if (pendingStart && (!versus || versus.matchId !== pendingStart.matchId || versus.ended)) startVersus(pendingStart);
      else if (!pendingStart) go(roomState.room ? 'room' : 'menu');
    } else go('menu');
  },
  leave() {
    destroySolo();
    destroyReplay();
    if (versus) {
      versus.destroy();
      versus = null;
      pendingStart = null;
    }
  },
  canLeave: async (target) => {
    if (versus && !versus.ended && versus.isPlayer && versus.game && !versus.game.over) {
      const ok = await confirmDialog('기권', '게임을 나가면 기권 처리됩니다. 나갈까요?');
      if (ok) net.request('game:forfeit').catch(() => {});
      return ok;
    }
    return canLeaveSolo(target);
  },
});

document.getElementById('game-quit').addEventListener('click', () => go(gameView.quitTarget || 'menu'));

initSolo();
initReplayControls();
initLobby();
initMatchmaking();
initAuth();
initLeaderboard();
initFriendNotifications();

// Audio may only start after a user gesture
window.addEventListener('pointerdown', () => { unlockAudio(); startMusic(); }, { once: true });
window.addEventListener('keydown', () => { unlockAudio(); startMusic(); }, { once: true });

if (CONFIG.offline) {
  initOfflineMode();
} else {
  await loadMe();
  renderUserBox();
  connect();
  net.on('session', () => renderUserBox());
}
startRouter();
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message || '오류가 발생했습니다.', { type: 'error' }));
