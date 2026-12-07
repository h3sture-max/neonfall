// NEONFALL server: Express (static files + REST API) and Socket.IO (real-time play).
import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { Server } from 'socket.io';
import { authRouter, sessionUser } from './authentication.js';
import { apiRouter } from './api.js';
import { Presence } from './presence.js';
import { RoomManager } from './roomManager.js';
import { Matchmaker } from './matchmaking.js';
import { setupSockets } from './sockets.js';
import { prisma, recordMatch, getActiveSeason, disconnectDb } from './database.js';
import { manifest, serviceWorker } from './pwa.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROD = process.env.NODE_ENV === 'production';

export async function createServer({ port = Number(process.env.PORT) || 3000, quiet = false } = {}) {
  const app = express();
  if (process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0') app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'font-src': ["'self'", 'data:'],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': PROD ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: PROD,
  }));
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));

  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  // CSRF protection for the JSON API: state-changing requests must come from our own
  // origin and carry a custom header (which cross-site forms/images cannot add).
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (req.get('X-Requested-With') !== 'fetch') return res.status(403).json({ error: 'CSRF check failed' });
    const origin = req.get('Origin');
    if (origin) {
      const host = req.get('host');
      let ok = allowed.includes(origin);
      try { ok = ok || new URL(origin).host === host; } catch { ok = false; }
      if (!ok) return res.status(403).json({ error: 'Origin not allowed' });
    }
    next();
  });
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false }));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: allowed.length ? { origin: allowed, credentials: true } : undefined,
    maxHttpBufferSize: 256 * 1024,
    // Cross-site WebSocket hijacking protection: browsers always send Origin on the
    // websocket handshake, so only accept our own host or explicitly allowed origins.
    allowRequest: (req, cb) => {
      const origin = req.headers.origin;
      if (!origin) return cb(null, true); // non-browser clients (tests, tools) send no Origin
      let ok = allowed.includes(origin);
      try { ok = ok || new URL(origin).host === req.headers.host; } catch { ok = false; }
      cb(ok ? null : 'origin not allowed', ok);
    },
    pingInterval: 10_000,
    pingTimeout: 8_000,
    connectionStateRecovery: undefined,
  });

  const presence = new Presence(io);
  const rooms = new RoomManager(io, presence, {
    onMatchEnd: ({ room, result }) => recordMatch({ room, result }).then((r) => {
      // refresh in-memory ratings after ranked games
      if (r.ratingChanges) for (const [id, ch] of Object.entries(r.ratingChanges)) {
        presence.updateUser(id, { rating: ch.after, rd: ch.rd });
        const m = room.members.get(id);
        if (m) Object.assign(m.user, { rating: ch.after, rd: ch.rd });
      }
      return r;
    }),
  });
  const matchmaker = new Matchmaker({ io, rooms, presence });
  const sockets = setupSockets({ io, presence, rooms, matchmaker });

  const refreshUser = (id) => sockets.refreshUser(id, async (uid) => {
    const u = await prisma.user.findUnique({ where: { id: uid }, include: { profile: true } });
    return u && sessionUser(u);
  }).catch(() => {});
  const onFriendEvent = (targetId, type, fromId) => {
    if (type === 'blocklist') return sockets.reloadBlocks(targetId).catch(() => {});
    io.to(`user:${targetId}`).emit('friend:event', { type, from: fromId, name: presence.get(fromId)?.user.name || '' });
  };

  app.use('/api/auth', authRouter({ onUserChanged: refreshUser }));
  app.use('/api', apiRouter({ presence, onUserChanged: refreshUser, onFriendEvent }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // health check for load balancers / container orchestrators
  app.get('/healthz', async (req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ ok: true, uptime: Math.round(process.uptime()), online: presence.count() });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // installable app (PWA): manifest + service worker at the site root (its scope)
  let swCache = null;
  app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').json(manifest()));
  app.get('/sw.js', (req, res) => {
    const src = PROD ? (swCache ??= serviceWorker(ROOT)) : serviceWorker(ROOT); // dev: always reflect edited files
    res.set('Cache-Control', 'no-cache').type('application/javascript').send(src);
  });

  // static frontend
  app.use('/client', express.static(path.join(ROOT, 'client'), { maxAge: PROD ? '1h' : 0, index: false }));
  app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));

  // error handler: never leak stack traces to clients
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: '요청이 너무 큽니다.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '잘못된 요청 형식입니다.' });
    console.error('[http]', err);
    res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  });

  await getActiveSeason();
  await new Promise((resolve) => httpServer.listen(port, resolve));
  const actualPort = httpServer.address().port;
  if (!quiet) console.log(`NEONFALL server listening on http://localhost:${actualPort}`);

  async function close() {
    matchmaker.stop();
    sockets.stop();
    for (const r of rooms.rooms.values()) r.destroy();
    io.close();
    await new Promise((r) => httpServer.close(() => r()));
  }
  return { app, io, httpServer, port: actualPort, rooms, presence, matchmaker, close };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const srv = await createServer();
  const shutdown = async (sig) => {
    console.log(`${sig} received, shutting down...`);
    await srv.close();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
}
