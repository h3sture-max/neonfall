// Socket.IO connection, identity (guest or logged in), latency, online count.
import { io } from '/socket.io/socket.io.esm.min.js';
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

export function connect() {
  if (net.socket) {
    net.socket.removeAllListeners();
    net.socket.disconnect();
  }
  setStatus('connecting');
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
