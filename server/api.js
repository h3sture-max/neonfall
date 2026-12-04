// REST API: solo records, leaderboards, profiles, avatars, friends, replays.
import express from 'express';
import { prisma, getActiveSeason, getRank } from './database.js';
import { requireAuth, optionalAuth, validateNickname, sessionUser } from './authentication.js';
import { issueSoloTicket, verifySoloRun, saveSoloRecord, getReplay } from './replayManager.js';
import { RECORD_MODES } from '../client/js/modes/index.js';
import { cleanText } from './antiCheat.js';

const MAX_AVATAR = 200 * 1024;
const ID_RE = /^[a-z0-9]{10,40}$/i;

// Wrap async handlers so errors reach the error middleware
const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function publicUser(u, rank = null) {
  return {
    id: u.id,
    username: u.username,
    name: u.profile?.nickname || u.username,
    hasAvatar: !!u.profile?.avatarMime,
    avatarVersion: u.profile?.avatarVersion || 0,
    rating: rank ? Math.round(rank.rating) : undefined,
  };
}

export function apiRouter({ presence, onUserChanged, onFriendEvent }) {
  const r = express.Router();

  r.get('/health', (req, res) => res.json({ ok: true, online: presence.count(), time: Date.now() }));

  // ---------- solo ----------
  r.post('/solo/start', requireAuth, (req, res) => {
    try {
      res.json(issueSoloTicket(req.user.id, String(req.body?.mode || '')));
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  r.post('/solo/submit', requireAuth, a(async (req, res) => {
    let v;
    try {
      v = verifySoloRun({ userId: req.user.id, ticket: String(req.body?.ticket || ''), replay: req.body?.replay });
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    const out = await saveSoloRecord({ userId: req.user.id, ...v, events: req.body.replay.events });
    res.json(out);
  }));

  r.get('/records/me', requireAuth, a(async (req, res) => {
    const s = await prisma.gameStatistics.findUnique({ where: { userId: req.user.id } });
    res.json({ bests: { sprint: s?.sprintBest ?? null, blitz: s?.blitzBest ?? null, survival: s?.survivalBest ?? null } });
  }));

  // ---------- leaderboards ----------
  r.get('/leaderboard/:type', optionalAuth, a(async (req, res) => {
    const type = req.params.type;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    if (type === 'ranked') {
      const season = await getActiveSeason();
      const rows = await prisma.rank.findMany({
        where: { seasonId: season.id, gamesPlayed: { gt: 0 } },
        orderBy: [{ rating: 'desc' }],
        take: limit,
        include: { user: { include: { profile: true } } },
      });
      return res.json({
        season: { id: season.id, name: season.name, startsAt: season.startsAt },
        rows: rows.map((x, i) => ({ rank: i + 1, user: publicUser(x.user), rating: Math.round(x.rating), rd: Math.round(x.rd), wins: x.wins, losses: x.losses, games: x.gamesPlayed })),
      });
    }
    if (!RECORD_MODES.includes(type)) return res.status(404).json({ error: '알 수 없는 순위표입니다.' });
    const field = { sprint: 'sprintBest', blitz: 'blitzBest', survival: 'survivalBest' }[type];
    const asc = type === 'sprint';
    const rows = await prisma.gameStatistics.findMany({
      where: { [field]: { not: null } },
      orderBy: { [field]: asc ? 'asc' : 'desc' },
      take: limit,
      include: { user: { include: { profile: true } } },
    });
    res.json({ rows: rows.map((x, i) => ({ rank: i + 1, user: publicUser(x.user), value: x[field] })) });
  }));

  r.get('/seasons/current', a(async (req, res) => res.json({ season: await getActiveSeason() })));

  // ---------- users & profiles ----------
  r.get('/users/search', requireAuth, a(async (req, res) => {
    const q = cleanText(String(req.query.q || ''), 20);
    if (q.length < 2) return res.json({ users: [] });
    const users = await prisma.user.findMany({
      where: { OR: [{ username: { contains: q.toLowerCase() } }, { profile: { nickname: { contains: q, mode: 'insensitive' } } }] },
      take: 10,
      include: { profile: true },
    });
    res.json({ users: users.map((u) => ({ ...publicUser(u), online: presence.isOnline(u.id) })) });
  }));

  r.get('/users/:id', optionalAuth, a(async (req, res) => {
    const id = req.params.id;
    if (!ID_RE.test(id)) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
    const u = await prisma.user.findUnique({ where: { id }, include: { profile: true, stats: true } });
    if (!u) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
    const rank = await getRank(id);
    const season = await getActiveSeason();
    const above = await prisma.rank.count({ where: { seasonId: season.id, gamesPlayed: { gt: 0 }, rating: { gt: rank.rating } } });
    const recent = await prisma.matchPlayer.findMany({
      where: { userId: id },
      orderBy: { match: { createdAt: 'desc' } },
      take: 30,
      include: { match: { include: { players: { select: { userId: true, name: true, placement: true } }, replay: { select: { id: true } } } } },
    });
    const solos = await prisma.soloRecord.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, take: 10, include: { replay: { select: { id: true } } } });
    const s = u.stats || {};
    const pieceTotal = s.totalPieces || 0;
    const versusMinutes = (s.totalFrames || 0) / 3600;
    res.json({
      user: { ...publicUser(u), bio: u.profile?.bio || '', createdAt: u.createdAt, online: presence.isOnline(id) },
      rank: { rating: Math.round(rank.rating), rd: Math.round(rank.rd), wins: rank.wins, losses: rank.losses, games: rank.gamesPlayed, peak: Math.round(rank.peakRating), position: rank.gamesPlayed ? above + 1 : null, season: season.name },
      stats: {
        gamesPlayed: s.gamesPlayed || 0, wins: s.wins || 0, losses: s.losses || 0,
        winRate: s.gamesPlayed ? s.wins / s.gamesPlayed : 0,
        apm: versusMinutes ? s.totalAttack / versusMinutes : 0,
        pps: s.totalFrames ? recent.reduce((t, m) => t + m.pps, 0) / Math.max(1, recent.length) : 0,
        kpp: pieceTotal ? s.totalKeys / pieceTotal : 0,
        avgSurvival: s.gamesPlayed ? s.totalFrames / s.gamesPlayed / 60 : 0,
        maxCombo: s.maxCombo || 0, totalAttack: s.totalAttack || 0, totalCancelled: s.totalCancelled || 0, totalSent: s.totalSent || 0,
        totalReceived: s.totalReceived || 0, playTime: ((s.totalFrames || 0) + (s.soloFrames || 0)) / 60,
        tspins: s.totalTspins || 0, pcs: s.totalPcs || 0, kos: s.totalKos || 0, lines: s.totalLines || 0, pieces: pieceTotal,
        sprintBest: s.sprintBest ?? null, blitzBest: s.blitzBest ?? null, survivalBest: s.survivalBest ?? null, soloGames: s.soloGames || 0,
      },
      matches: recent.map((m) => ({
        matchId: m.matchId, replayId: m.match.replay?.id || null, date: m.match.createdAt, ranked: m.match.ranked, players: m.match.playerCount,
        placement: m.placement, won: m.won, apm: m.apm, pps: m.pps, kpp: m.kpp, sent: m.sent, frames: m.frames,
        ratingBefore: m.ratingBefore, ratingAfter: m.ratingAfter,
        opponents: m.match.players.filter((p) => p.userId !== id).map((p) => p.name).slice(0, 3),
      })),
      solo: solos.map((x) => ({ mode: x.mode, value: x.value, pps: x.pps, date: x.createdAt, replayId: x.replay?.id || null })),
    });
  }));

  r.get('/users/:id/avatar', a(async (req, res) => {
    const id = req.params.id;
    const p = ID_RE.test(id) ? await prisma.profile.findUnique({ where: { userId: id }, select: { avatar: true, avatarMime: true } }) : null;
    if (!p?.avatar) return res.redirect('/client/assets/images/avatar.svg');
    res.set('Content-Type', p.avatarMime);
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('Content-Security-Policy', "default-src 'none'");
    res.send(Buffer.from(p.avatar));
  }));

  r.put('/profile', requireAuth, a(async (req, res) => {
    const data = {};
    if (req.body?.nickname !== undefined) {
      const n = validateNickname(req.body.nickname);
      if (n.error) return res.status(400).json({ error: n.error });
      data.nickname = n.value;
    }
    if (req.body?.bio !== undefined) data.bio = cleanText(String(req.body.bio), 160);
    await prisma.profile.update({ where: { userId: req.user.id }, data });
    const u = await prisma.user.findUnique({ where: { id: req.user.id }, include: { profile: true } });
    onUserChanged?.(u.id);
    res.json({ user: await sessionUser(u) });
  }));

  // Avatar upload: client sends a small data URL. Only PNG/JPEG/WEBP verified by magic bytes
  // are accepted (no SVG => no script injection), max 200 KB.
  r.put('/profile/avatar', requireAuth, a(async (req, res) => {
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.image || ''));
    if (!m) return res.status(400).json({ error: 'PNG, JPEG, WEBP 이미지만 업로드할 수 있습니다.' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_AVATAR) return res.status(413).json({ error: '이미지가 너무 큽니다 (최대 200KB).' });
    const sig = buf.subarray(0, 12);
    const okSig =
      (m[1] === 'image/png' && sig[0] === 0x89 && sig.toString('ascii', 1, 4) === 'PNG') ||
      (m[1] === 'image/jpeg' && sig[0] === 0xff && sig[1] === 0xd8) ||
      (m[1] === 'image/webp' && sig.toString('ascii', 0, 4) === 'RIFF' && sig.toString('ascii', 8, 12) === 'WEBP');
    if (!okSig) return res.status(400).json({ error: '이미지 파일이 올바르지 않습니다.' });
    await prisma.profile.update({ where: { userId: req.user.id }, data: { avatar: buf, avatarMime: m[1], avatarVersion: { increment: 1 } } });
    const u = await prisma.user.findUnique({ where: { id: req.user.id }, include: { profile: true } });
    onUserChanged?.(u.id);
    res.json({ user: await sessionUser(u) });
  }));

  r.delete('/profile/avatar', requireAuth, a(async (req, res) => {
    await prisma.profile.update({ where: { userId: req.user.id }, data: { avatar: null, avatarMime: null, avatarVersion: { increment: 1 } } });
    const u = await prisma.user.findUnique({ where: { id: req.user.id }, include: { profile: true } });
    onUserChanged?.(u.id);
    res.json({ user: await sessionUser(u) });
  }));

  // ---------- friends & blocking ----------
  r.get('/friends', requireAuth, a(async (req, res) => {
    const me = req.user.id;
    const rows = await prisma.friend.findMany({
      where: { OR: [{ fromId: me }, { toId: me }] },
      include: { from: { include: { profile: true } }, to: { include: { profile: true } } },
    });
    const out = { friends: [], incoming: [], outgoing: [], blocked: [] };
    for (const f of rows) {
      const other = f.fromId === me ? f.to : f.from;
      const u = { ...publicUser(other), online: presence.isOnline(other.id) };
      if (f.status === 'ACCEPTED') out.friends.push(u);
      else if (f.status === 'PENDING') (f.fromId === me ? out.outgoing : out.incoming).push(u);
      else if (f.status === 'BLOCKED' && f.fromId === me) out.blocked.push(u);
    }
    out.friends.sort((x, y) => Number(y.online) - Number(x.online) || x.name.localeCompare(y.name));
    res.json(out);
  }));

  async function relation(a, b) {
    return prisma.friend.findMany({ where: { OR: [{ fromId: a, toId: b }, { fromId: b, toId: a }] } });
  }

  r.post('/friends/request', requireAuth, a(async (req, res) => {
    const me = req.user.id;
    const { userId, username } = req.body || {};
    const target = userId
      ? await prisma.user.findUnique({ where: { id: String(userId) } })
      : await prisma.user.findUnique({ where: { username: String(username || '').toLowerCase().slice(0, 20) } });
    if (!target || target.id === me) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
    const rel = await relation(me, target.id);
    if (rel.some((f) => f.status === 'BLOCKED')) return res.status(403).json({ error: '친구 요청을 보낼 수 없습니다.' });
    if (rel.some((f) => f.status === 'ACCEPTED')) return res.status(409).json({ error: '이미 친구입니다.' });
    const incoming = rel.find((f) => f.fromId === target.id && f.status === 'PENDING');
    if (incoming) {
      await prisma.friend.update({ where: { id: incoming.id }, data: { status: 'ACCEPTED' } });
      onFriendEvent?.(target.id, 'accepted', me);
      return res.json({ status: 'accepted' });
    }
    if (rel.some((f) => f.fromId === me)) return res.status(409).json({ error: '이미 요청을 보냈습니다.' });
    await prisma.friend.create({ data: { fromId: me, toId: target.id, status: 'PENDING' } });
    onFriendEvent?.(target.id, 'request', me);
    res.json({ status: 'pending' });
  }));

  r.post('/friends/accept', requireAuth, a(async (req, res) => {
    const me = req.user.id;
    const from = String(req.body?.userId || '');
    const f = await prisma.friend.findUnique({ where: { fromId_toId: { fromId: from, toId: me } } });
    if (!f || f.status !== 'PENDING') return res.status(404).json({ error: '요청을 찾을 수 없습니다.' });
    await prisma.friend.update({ where: { id: f.id }, data: { status: 'ACCEPTED' } });
    onFriendEvent?.(from, 'accepted', me);
    res.json({ ok: true });
  }));

  r.post('/friends/decline', requireAuth, a(async (req, res) => {
    await prisma.friend.deleteMany({ where: { fromId: String(req.body?.userId || ''), toId: req.user.id, status: 'PENDING' } });
    res.json({ ok: true });
  }));

  r.delete('/friends/:userId', requireAuth, a(async (req, res) => {
    const me = req.user.id;
    const other = req.params.userId;
    await prisma.friend.deleteMany({ where: { status: { in: ['ACCEPTED', 'PENDING'] }, OR: [{ fromId: me, toId: other }, { fromId: other, toId: me }] } });
    res.json({ ok: true });
  }));

  r.post('/friends/block', requireAuth, a(async (req, res) => {
    const me = req.user.id;
    const other = String(req.body?.userId || '');
    if (other === me || !(await prisma.user.findUnique({ where: { id: other } }))) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
    await prisma.$transaction([
      prisma.friend.deleteMany({ where: { status: { in: ['ACCEPTED', 'PENDING'] }, OR: [{ fromId: me, toId: other }, { fromId: other, toId: me }] } }),
      prisma.friend.upsert({ where: { fromId_toId: { fromId: me, toId: other } }, create: { fromId: me, toId: other, status: 'BLOCKED' }, update: { status: 'BLOCKED' } }),
    ]);
    onFriendEvent?.(me, 'blocklist');
    res.json({ ok: true });
  }));

  r.delete('/friends/block/:userId', requireAuth, a(async (req, res) => {
    await prisma.friend.deleteMany({ where: { fromId: req.user.id, toId: req.params.userId, status: 'BLOCKED' } });
    onFriendEvent?.(req.user.id, 'blocklist');
    res.json({ ok: true });
  }));

  // ---------- replays ----------
  r.get('/replays/:id', a(async (req, res) => {
    if (!ID_RE.test(req.params.id)) return res.status(404).json({ error: '리플레이를 찾을 수 없습니다.' });
    const replay = await getReplay(req.params.id);
    if (!replay) return res.status(404).json({ error: '리플레이를 찾을 수 없습니다.' });
    res.json({ replay });
  }));

  return r;
}

export async function loadBlockList(userId) {
  const rows = await prisma.friend.findMany({ where: { fromId: userId, status: 'BLOCKED' }, select: { toId: true } });
  return rows.map((r) => r.toId);
}

export async function friendIds(userId) {
  const rows = await prisma.friend.findMany({ where: { status: 'ACCEPTED', OR: [{ fromId: userId }, { toId: userId }] } });
  return rows.map((f) => (f.fromId === userId ? f.toId : f.fromId));
}

export { getRank };
