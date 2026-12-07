import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { issueSoloTicket, verifySoloRun, saveSoloRecord } from '../server/replayManager.js';
import { KEY, simulate } from '../client/js/engine/gameState.js';
import { BLITZ_FRAMES, BlitzMode } from '../client/js/modes/blitz.js';

let srv, base;
const uname = () => `t_${crypto.randomBytes(5).toString('hex')}`;

// tiny cookie-aware fetch client
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    return { status: res.status, data, headers: res.headers };
  };
  return { call, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

beforeAll(async () => {
  const { createServer } = await import('../server/server.js');
  srv = await createServer({ port: 0, quiet: true });
  base = `http://localhost:${srv.port}`;
});
afterAll(async () => srv?.close());

describe('Accounts & sessions', () => {
  it('registers, never returns the password hash, and keeps a session cookie', async () => {
    const c = client();
    const u = uname();
    const r = await c.call('POST', '/api/auth/register', { username: u, password: 'abc12345', nickname: 'Tester' });
    expect(r.status).toBe(201);
    expect(r.data.user.name).toBe('Tester');
    expect(JSON.stringify(r.data)).not.toMatch(/passwordHash|\$2[aby]\$/);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(r.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
    const me = await c.call('GET', '/api/auth/me');
    expect(me.data.user.username).toBe(u);
    const { prisma } = await import('../server/database.js');
    const row = await prisma.user.findUnique({ where: { username: u } });
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/); // bcrypt
    expect(row.passwordHash).not.toContain('abc12345');
  });
  it('validates input and rejects duplicates', async () => {
    const c = client();
    expect((await c.call('POST', '/api/auth/register', { username: 'x', password: 'abc12345' })).status).toBe(400);
    expect((await c.call('POST', '/api/auth/register', { username: uname(), password: 'short' })).status).toBe(400);
    expect((await c.call('POST', '/api/auth/register', { username: "a'; DROP TABLE", password: 'abc12345' })).status).toBe(400);
    const u = uname();
    await c.call('POST', '/api/auth/register', { username: u, password: 'abc12345' });
    expect((await client().call('POST', '/api/auth/register', { username: u.toUpperCase(), password: 'abc12345' })).status).toBe(409);
  });
  it('login / wrong password / logout', async () => {
    const u = uname();
    await client().call('POST', '/api/auth/register', { username: u, password: 'abc12345' });
    const c = client();
    expect((await c.call('POST', '/api/auth/login', { username: u, password: 'nope12345' })).status).toBe(401);
    expect((await c.call('POST', '/api/auth/login', { username: 'nobody_here', password: 'nope12345' })).status).toBe(401);
    expect((await c.call('POST', '/api/auth/login', { username: u, password: 'abc12345' })).status).toBe(200);
    expect((await c.call('GET', '/api/auth/me')).data.user).toBeTruthy();
    await c.call('POST', '/api/auth/logout');
    expect((await c.call('GET', '/api/auth/me')).data.user).toBeNull();
  });
  it('changing the password revokes old sessions on other devices', async () => {
    const u = uname();
    const a = client();
    await a.call('POST', '/api/auth/register', { username: u, password: 'abc12345' });
    const b = client();
    await b.call('POST', '/api/auth/login', { username: u, password: 'abc12345' });
    expect((await a.call('POST', '/api/auth/password', { current: 'abc12345', next: 'newpass999' })).status).toBe(200);
    expect((await a.call('GET', '/api/auth/me')).data.user).toBeTruthy();
    expect((await b.call('GET', '/api/auth/me')).data.user).toBeNull();
  });
  it('rejects a forged / tampered session token', async () => {
    const c = client();
    c.cookie = 'nf_session=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.invalidsig';
    expect((await c.call('GET', '/api/auth/me')).data.user).toBeNull();
    expect((await c.call('PUT', '/api/profile', { nickname: 'hax' })).status).toBe(401);
  });
});

describe('Security middleware', () => {
  it('blocks state-changing requests without the CSRF header or from foreign origins', async () => {
    const c = client();
    expect((await c.call('POST', '/api/auth/login', { username: 'a', password: 'b' }, { 'X-Requested-With': '' })).status).toBe(403);
    expect((await c.call('POST', '/api/auth/login', { username: 'a', password: 'b' }, { Origin: 'https://evil.example' })).status).toBe(403);
  });
  it('sends security headers (CSP etc.)', async () => {
    const res = await fetch(base + '/');
    expect(res.headers.get('content-security-policy')).toMatch(/script-src 'self'/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });
  it('accepts only real raster avatars (no SVG/script), size-limited', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: uname(), password: 'abc12345' });
    const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    expect((await c.call('PUT', '/api/profile/avatar', { image: svg })).status).toBe(400);
    const fakePng = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
    expect((await c.call('PUT', '/api/profile/avatar', { image: fakePng })).status).toBe(400);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const r = await c.call('PUT', '/api/profile/avatar', { image: png });
    expect(r.status).toBe(200);
    expect(r.data.user.hasAvatar).toBe(true);
    const img = await fetch(`${base}/api/users/${r.data.user.id}/avatar`);
    expect(img.headers.get('content-type')).toBe('image/png');
  });
  it('nickname with HTML is refused', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: uname(), password: 'abc12345' });
    expect((await c.call('PUT', '/api/profile', { nickname: '<img src=x>' })).status).toBe(400);
  });
});

describe('Verified solo records', () => {
  it('rejects a forged run (impossible time / not replayable)', async () => {
    const c = client();
    await c.call('POST', '/api/auth/register', { username: uname(), password: 'abc12345' });
    const t = await c.call('POST', '/api/solo/start', { mode: 'sprint' });
    expect(t.data.seed).toBeGreaterThan(0);
    // claims a 1-second 40 lines with no inputs
    const r = await c.call('POST', '/api/solo/submit', { ticket: t.data.ticket, replay: { events: [], endFrame: 60, handling: {} } });
    expect(r.status).toBe(400);
    // ticket is single-use
    const r2 = await c.call('POST', '/api/solo/submit', { ticket: t.data.ticket, replay: { events: [], endFrame: 60 } });
    expect(r2.status).toBe(400);
  });
  it('accepts a run that re-simulates correctly and stores the best + replay', async () => {
    const c = client();
    const reg = await c.call('POST', '/api/auth/register', { username: uname(), password: 'abc12345' });
    const userId = reg.data.user.id;
    // a full 2-minute blitz: pieces spread left / right / center
    const events = [];
    let i = 0;
    for (let f = 60; f < 7000; f += 280, i++) {
      const k = [KEY.moveLeft, KEY.moveRight, null][i % 3];
      if (k !== null) events.push([f, 0, k], [f + 30, 1, k]);
      events.push([f + 31, 0, KEY.hardDrop], [f + 32, 1, KEY.hardDrop]);
    }
    // pick a ticket whose seed this scripted input survives (it tops out on a few seeds)
    let ticket;
    for (let tries = 0; tries < 30; tries++) {
      const t = issueSoloTicket(userId, 'blitz');
      const g = simulate({ seed: t.seed, rules: BlitzMode.rules, handling: {}, events, untilFrame: BLITZ_FRAMES + 1, maxFrames: BLITZ_FRAMES + 1 });
      if (g.result === 'finish') { ticket = t.ticket; break; }
    }
    const v = verifySoloRun({ userId, ticket, replay: { events, endFrame: BLITZ_FRAMES, handling: {} }, now: Date.now() + 200_000 });
    expect(v.game.frame).toBe(BLITZ_FRAMES);
    const saved = await saveSoloRecord({ userId, ...v, events });
    expect(saved.personalBest).toBe(true);
    expect(saved.value).toBe(v.game.score);
    const lb = await c.call('GET', '/api/leaderboard/blitz');
    expect(lb.data.rows.some((x) => x.user.id === userId)).toBe(true);
    const rep = await c.call('GET', `/api/replays/${saved.replayId}`);
    expect(rep.data.replay.players[0].events).toHaveLength(events.length);
    // a claimed end frame that doesn't match the simulation is rejected
    const t2 = issueSoloTicket(userId, 'blitz');
    expect(() => verifySoloRun({ userId, ticket: t2.ticket, replay: { events, endFrame: BLITZ_FRAMES - 10 }, now: Date.now() + 200_000 })).toThrow();
  });
});

describe('Friends & blocking', () => {
  it('request -> accept -> list, and blocking removes the friendship', async () => {
    const a = client(), b = client();
    const ua = uname(), ub = uname();
    const ra = await a.call('POST', '/api/auth/register', { username: ua, password: 'abc12345' });
    const rb = await b.call('POST', '/api/auth/register', { username: ub, password: 'abc12345' });
    expect((await a.call('POST', '/api/friends/request', { username: ub })).data.status).toBe('pending');
    expect((await b.call('GET', '/api/friends')).data.incoming[0].id).toBe(ra.data.user.id);
    await b.call('POST', '/api/friends/accept', { userId: ra.data.user.id });
    expect((await a.call('GET', '/api/friends')).data.friends[0].id).toBe(rb.data.user.id);
    await b.call('POST', '/api/friends/block', { userId: ra.data.user.id });
    expect((await a.call('GET', '/api/friends')).data.friends).toHaveLength(0);
    expect((await a.call('POST', '/api/friends/request', { username: ub })).status).toBe(403);
    expect((await b.call('GET', '/api/friends')).data.blocked).toHaveLength(1);
  });
});

describe('transport hardening', () => {
  it('health check reports database connectivity', async () => {
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it('rejects websocket handshakes from foreign origins', async () => {
    const res = await fetch(`${base}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    const ok = await fetch(`${base}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: base } });
    expect(ok.status).toBe(200);
  });
});

describe('installable app (PWA)', () => {
  it('serves a valid manifest with installable icons', async () => {
    const res = await fetch(`${base}/manifest.webmanifest`);
    expect(res.headers.get('content-type')).toContain('application/manifest+json');
    const m = await res.json();
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('./');
    const sizes = m.icons.map((i) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    for (const i of m.icons) expect((await fetch(`${base}/${i.src}`)).status).toBe(200);
  });

  it('serves an uncached service worker that never touches the API or the socket', async () => {
    const res = await fetch(`${base}/sw.js`);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const src = await res.text();
    expect(src).toContain('client/js/main.js');
    expect(src).toContain('(api|socket\\.io|healthz)');
    // every precached file must exist, or the worker would fail to install
    const list = JSON.parse(src.match(/const PRECACHE = (\[.*\]);/)[1]);
    for (const f of list) expect((await fetch(new URL(f, `${base}/`))).status, f).toBe(200);
  });
});
