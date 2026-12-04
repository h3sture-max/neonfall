// Matchmaking queues (casual & ranked).
// Players are paired with the closest rating inside an acceptable window that widens
// the longer they wait. Both players must confirm (connection check) before the match starts.
import crypto from 'node:crypto';

const ACCEPT_MS = 10_000;

export function ratingWindow(waitMs) {
  return Math.min(1200, 100 + (waitMs / 1000) * 30);
}

// Pure pairing step (exported for tests): entries [{user, rating, joinedAt}] -> [[a, b], ...]
export function findPairs(entries, now = Date.now()) {
  const sorted = [...entries].sort((a, b) => a.rating - b.rating);
  const used = new Set();
  const pairs = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    if (used.has(a)) continue;
    let best = null;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (used.has(b)) continue;
      const diff = Math.abs(a.rating - b.rating);
      if (diff > Math.min(ratingWindow(now - a.joinedAt), ratingWindow(now - b.joinedAt))) continue;
      if (a.avoid?.has(b.user.id) || b.avoid?.has(a.user.id)) continue;
      if (!best || diff < Math.abs(a.rating - best.rating)) best = b;
    }
    if (best) {
      used.add(a);
      used.add(best);
      pairs.push([a, best]);
    }
  }
  return pairs;
}

export class Matchmaker {
  constructor({ io, rooms, presence }) {
    this.io = io;
    this.rooms = rooms;
    this.presence = presence;
    this.queues = { casual: new Map(), ranked: new Map() };
    this.proposals = new Map(); // id -> {type, entries, accepted:Set, timer}
    this.timer = setInterval(() => this.tick(), 1000);
  }
  queueOf(uid) {
    for (const [type, q] of Object.entries(this.queues)) if (q.has(uid)) return type;
    return null;
  }
  join(user, type) {
    if (!this.queues[type]) throw new Error('알 수 없는 큐입니다.');
    if (type === 'ranked' && user.guest) throw new Error('랭크 매치는 로그인이 필요합니다.');
    if (this.rooms.matchOf(user.id)) throw new Error('게임 중에는 대기열에 들어갈 수 없습니다.');
    this.leave(user.id, false);
    if (this.rooms.roomOf(user.id)) this.rooms.leave(user.id);
    this.queues[type].set(user.id, { user, rating: user.rating ?? 1500, joinedAt: Date.now(), avoid: new Set() });
    this.sendStatus(user.id);
  }
  leave(uid, notify = true) {
    let was = false;
    for (const q of Object.values(this.queues)) was = q.delete(uid) || was;
    for (const [id, p] of this.proposals) {
      if (p.entries.some((e) => e.user.id === uid)) this.cancelProposal(id, uid);
    }
    if (was && notify) this.io.to(`user:${uid}`).emit('mm:status', { queued: false });
    return was;
  }
  sendStatus(uid) {
    const type = this.queueOf(uid);
    if (!type) return;
    const e = this.queues[type].get(uid);
    const wait = Date.now() - e.joinedAt;
    this.io.to(`user:${uid}`).emit('mm:status', { queued: true, type, wait: Math.floor(wait / 1000), window: Math.round(ratingWindow(wait)), size: this.queues[type].size });
  }
  tick() {
    const now = Date.now();
    for (const [type, q] of Object.entries(this.queues)) {
      // drop players who went offline
      for (const uid of q.keys()) if (!this.presence.isOnline(uid)) q.delete(uid);
      for (const [a, b] of findPairs([...q.values()], now)) {
        q.delete(a.user.id);
        q.delete(b.user.id);
        this.propose(type, [a, b]);
      }
      for (const uid of q.keys()) this.sendStatus(uid);
    }
  }
  propose(type, entries) {
    const id = crypto.randomBytes(6).toString('hex');
    const p = { id, type, entries, accepted: new Set() };
    p.timer = setTimeout(() => this.cancelProposal(id, null), ACCEPT_MS);
    this.proposals.set(id, p);
    for (const e of entries) {
      const opp = entries.find((x) => x !== e).user;
      this.io.to(`user:${e.user.id}`).emit('mm:found', { id, type, timeout: ACCEPT_MS, opponent: { id: opp.id, name: opp.name, rating: opp.rating ?? null } });
    }
  }
  accept(uid, id) {
    const p = this.proposals.get(id);
    if (!p || !p.entries.some((e) => e.user.id === uid)) return;
    p.accepted.add(uid);
    if (p.accepted.size === p.entries.length) {
      clearTimeout(p.timer);
      this.proposals.delete(id);
      const users = p.entries.map((e) => this.presence.get(e.user.id)?.user || e.user);
      if (!users.every((u) => this.presence.isOnline(u.id))) return this.cancelProposal(id, null);
      const room = this.rooms.createSystemRoom(users, { ranked: p.type === 'ranked', firstTo: p.type === 'ranked' ? 2 : 1 });
      for (const u of users) this.io.to(`user:${u.id}`).emit('mm:matched', { code: room.code, ranked: p.type === 'ranked' });
      setTimeout(() => {
        try {
          room.start();
        } catch (e) {
          room.system_(e.message);
        }
      }, 1500);
    }
  }
  // decliner: user who declined/left (null = timeout). Others who accepted go back to the queue.
  cancelProposal(id, decliner) {
    const p = this.proposals.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.proposals.delete(id);
    for (const e of p.entries) {
      const uid = e.user.id;
      if (uid === decliner) continue;
      if (p.accepted.has(uid) && this.presence.isOnline(uid)) {
        const other = p.entries.find((x) => x !== e).user.id;
        this.queues[p.type].set(uid, { ...e, avoid: new Set([...(e.avoid || []), other]) });
        this.io.to(`user:${uid}`).emit('mm:requeued', { reason: '상대가 응답하지 않아 다시 대기열에 들어갑니다.' });
        this.sendStatus(uid);
      } else {
        this.io.to(`user:${uid}`).emit('mm:status', { queued: false, reason: '매치를 수락하지 않아 대기열에서 나갔습니다.' });
      }
    }
  }
  stop() {
    clearInterval(this.timer);
    for (const p of this.proposals.values()) clearTimeout(p.timer);
  }
}
