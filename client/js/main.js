// Entry point: wires screens, settings, audio, auth and networking together.
import { registerScreen, startRouter, go } from './ui/router.js';
import { renderSettings, applyVisuals } from './ui/settings.js';
import { initSolo, renderSoloMenu, enterSoloGame, destroySolo, canLeaveSolo } from './ui/solo.js';
import { initReplayControls, enterReplay, destroyReplay } from './ui/replayView.js';
import { unlockAudio, startMusic } from './utils/audio.js';
import { onSettingsChange } from './utils/storage.js';
import { gameView } from './ui/gameView.js';

applyVisuals();
onSettingsChange(applyVisuals);

registerScreen('menu');
registerScreen('settings', { enter: renderSettings });
registerScreen('solo', { enter: renderSoloMenu });
registerScreen('game', {
  enter(param) {
    if (param === 'solo') enterSoloGame();
    else if (param === 'replay') enterReplay();
    else go('menu');
  },
  leave() {
    destroySolo();
    destroyReplay();
  },
  canLeave: () => canLeaveSolo(),
});

initSolo();
document.getElementById('game-quit').addEventListener('click', () => go(gameView.quitTarget || 'menu'));
initReplayControls();

// Audio may only start after a user gesture
window.addEventListener('pointerdown', () => { unlockAudio(); startMusic(); }, { once: true });
window.addEventListener('keydown', () => { unlockAudio(); startMusic(); }, { once: true });

startRouter();
