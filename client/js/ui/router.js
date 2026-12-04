// Hash-based router: #/menu, #/solo, #/room/ABC123, #/profile/<id> ...
// Each screen registers enter/leave hooks; browser back/forward works.
import { $$ } from './dom.js';

const screens = new Map();
let current = null;
let currentParam = null;

export function registerScreen(name, hooks = {}) {
  screens.set(name, hooks);
}

export function go(name, param = '') {
  const hash = `#/${name}${param ? `/${encodeURIComponent(param)}` : ''}`;
  if (location.hash === hash) return route();
  location.hash = hash;
}

export function currentScreen() {
  return current;
}

async function route() {
  const [, name = 'menu', param = ''] = location.hash.split('/');
  const target = screens.has(name) ? name : 'menu';
  const decoded = decodeURIComponent(param);
  if (current && screens.get(current).canLeave && !(await screens.get(current).canLeave(target))) {
    history.replaceState(null, '', `#/${current}${currentParam ? `/${encodeURIComponent(currentParam)}` : ''}`);
    return;
  }
  if (current && (current !== target || currentParam !== decoded)) screens.get(current).leave?.();
  const prev = current;
  current = target;
  currentParam = decoded;
  for (const s of $$('.screen')) s.classList.toggle('active', s.dataset.screen === (screens.get(target).element || target));
  screens.get(target).enter?.(decoded, prev);
  window.scrollTo(0, 0);
}

export function startRouter() {
  window.addEventListener('hashchange', route);
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-go]');
    if (t) {
      e.preventDefault();
      go(t.dataset.go);
    }
  });
  route();
}
