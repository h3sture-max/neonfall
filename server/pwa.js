// Installable app (PWA) support shared by the Node server and the static build:
// the web app manifest and a service worker whose precache list + version are
// generated from the files on disk, so a new deploy always ships a new worker.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const SKIP = new Set(['.DS_Store']);

function walk(dir, base) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export function manifest() {
  return {
    name: 'NEONFALL — Competitive Block Puzzle',
    short_name: 'NEONFALL',
    description: '블록 퍼즐: 40 LINES · BLITZ · SURVIVAL · 실시간 대전',
    lang: 'ko',
    start_url: './',
    scope: './',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0a0d16',
    theme_color: '#0a0d16',
    categories: ['games'],
    icons: [
      { src: 'client/assets/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'client/assets/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'client/assets/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

/**
 * Builds the service worker source.
 * @param {string} root project (or dist) folder holding index.html and client/
 * @param {{configSource?: string}} [o] override for client/js/config.js content (static build)
 */
export function serviceWorker(root, { configSource } = {}) {
  const files = walk(path.join(root, 'client'), root).sort();
  const hash = createHash('sha256');
  for (const f of ['index.html', ...files]) hash.update(f).update(readFileSync(path.join(root, f)));
  if (configSource) hash.update(configSource);
  const version = hash.digest('hex').slice(0, 12);
  const precache = ['./', 'manifest.webmanifest', ...files];
  return `// Generated service worker (version ${version}).
// Network-first: online players always get the newest files; the cache is the
// fallback that lets the installed app open and play single-player offline.
const VERSION = ${JSON.stringify(version)};
const CACHE = 'neonfall-' + VERSION;
const PRECACHE = ${JSON.stringify(precache)};

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('neonfall-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // only our own static files; never the API, the realtime socket or health checks
  if (url.origin !== self.location.origin || /\\/(api|socket\\.io|healthz)(\\/|$)/.test(url.pathname)) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      const cached = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const shell = await caches.match('./');
        if (shell) return shell;
      }
      throw err;
    }
  })());
});
`;
}
