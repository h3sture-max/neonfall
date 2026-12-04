// Socket.IO connection, identity (guest or logged in), latency, online count.
import { CONFIG } from '../config.js';
import { getSettings, onSettingsChange } from '../utils/storage.js';

const GUEST_KEY = 'nf.guestToken';
const handlers = new Map(); // event -> Set(fn), survives reconnects

export const net = {
  socket: null,
  user: null,
  rtt: 80,
  connected: false,
  on(event, fn) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(fn);
    if (this.socket) this.socket.on(event, fn);
    return () => {
      handlers.get(event).delete(fn);
      this.socket?.off(event, fn);
    };
  },
  // emit with acknowledgement -> Promise (rejects on {error} or timeout)
  request(event, data = {}, timeout = 8000) {
    return new Promise((resolve, reject) => {
      if (!this.socket || !this.connected) return reject(new Error('서버에 연결되어 있지 않습니다.'));
      this.socket.timeout(timeout).emit(event, data, (err, res) => {
        if (err) return reject(new Error('서버 응답 시간이 초과되었습니다.'));
        if (res && res.error) return reject(new Error(res.error));
        resolve(res);
      });
    });
  },
  send(event, data) {
    if (this.socket && this.connected) this.socket.emit(event, data);
  },
};

function setStatus(state) {
  const el = document.getElementById('conn-status');
  if (!el) return;
  el.dataset.state = state;
  el.textContent = { online: 'ONLINE', offline: 'OFFLINE', connecting: 'CONNECTING' }[state];
}

function sendPrefs() {
  const s = getSettings();
  net.send('prefs', { handling: s.handling, targetMode: s.game.targeting });
}
onSettingsChange(() => sendPrefs());

async function measureRtt() {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    try {
      await net.request('time', {}, 3000);
      samples.push(performance.now() - t0);
    } catch {
      /* ignore */
    }
  }
  if (samples.length) net.rtt = Math.min(...samples);
}

// The Socket.IO client is served by our own server; load it lazily so the page
// still starts (single-player) when the server is unreachable.
let ioPromise = null;
function loadIo() {
  ioPromise ??= import('/socket.io/socket.io.esm.min.js').then((m) => m.io).catch((e) => {
    ioPromise = null;
    throw e;
  });
  return ioPromise;
}

export async function connect() {
  if (CONFIG.offline) return null;
  setStatus('connecting');
  let io;
  try {
    io = await loadIo();
  } catch {
    setStatus('offline');
    return null;
  }
  // tear down after the await so overlapping connect() calls never leave two sockets alive
  if (net.socket) {
    net.socket.removeAllListeners();
    net.socket.disconnect();
  }
  const socket = io({
    auth: { guestToken: sessionStorage.getItem(GUEST_KEY) || undefined },
    transports: ['websocket', 'polling'],
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
  });
  net.socket = socket;
  for (const [event, fns] of handlers) for (const fn of fns) socket.on(event, fn);
  socket.on('connect', () => {
    net.connected = true;
    setStatus('online');
    sendPrefs();
    measureRtt();
  });
  socket.on('disconnect', () => {
    net.connected = false;
    setStatus('offline');
  });
  socket.on('connect_error', () => setStatus('offline'));
  socket.io.on('reconnect_attempt', () => setStatus('connecting'));
  socket.on('session', ({ user, guestToken }) => {
    net.user = user;
    if (guestToken) sessionStorage.setItem(GUEST_KEY, guestToken);
  });
  socket.on('online', ({ count }) => {
    const el = document.querySelector('#online-count span');
    if (el) el.textContent = count;
  });
  return socket;
}
