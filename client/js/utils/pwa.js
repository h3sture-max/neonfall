// Installable app support: registers the service worker (offline single-player)
// and shows an "install" button when the browser offers installation.
import { toast } from '../ui/dom.js';

let deferredPrompt = null;

export function initPwa() {
  const btn = document.getElementById('install-app');
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('[pwa] service worker not registered:', e.message));
    });
  }
  // Chrome / Edge (desktop, Chromebook, Android) fire this when the app can be installed
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (btn) btn.hidden = false;
  });
  btn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    btn.hidden = true;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
    deferredPrompt = null;
    if (outcome !== 'accepted') btn.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    if (btn) btn.hidden = true;
    deferredPrompt = null;
    toast('앱이 설치되었습니다. 앱 목록에서 NEONFALL을 찾아 실행하세요.', { type: 'good' });
  });
}
