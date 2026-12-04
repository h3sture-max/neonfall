// Socket.IO event handlers: identity, presence, rooms, games, matchmaking, invites.
import { socketIdentity } from './authentication.js';
import { RateLimiter, cleanText } from './antiCheat.js';
import { RoomError } from './roomManager.js';
import { loadBlockList, friendIds } from './api.js';
import { isRegistered } from './database.js';

const ROOM_GRACE_MS = 60_000; // keep a disconnected user's room seat this long

export function setupSockets({ io, presence, rooms, matchmaker }) {
  const leaveTimers = new Map();

  const broadcastOnline = () => io.emit('online', { count: presence.count() });
  let onlineTimer = null;
  const scheduleOnline = () => {
    if (onlineTimer) return;
    onlineTimer = setTimeout(() => { onlineTimer = null; broadcastOnline(); }, 1000);
  };

  async function notifyFriends(uid, online) {
    if (!isRegistered(uid)) return;
    try {
      for (const f of await friendIds(uid)) io.to(`user:${f}`).emit('friend:presence', { id: uid, online });
    } catch { /* db down: ignore */ }
  }

  io.use(async (socket, next) => {
    try {
      const { user, guestToken } = await socketIdentity(socket);
      socket.data.user = user;
      socket.data.guestToken = guestToken;
      next();
    } catch (e) {
      next(new Error('auth_failed'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    const uid = user.id;
    const wasOnline = presence.isOnline(uid);
    const entry = presence.add(socket, user);
    socket.data.user = entry.user;
    socket.join(`user:${uid}`);
    clearTimeout(leaveTimers.get(uid));
    leaveTimers.delete(uid);
    if (!user.guest) {
      loadBlockList(uid).then((ids) => presence.setBlocked(uid, ids)).catch(() => {});
      if (!wasOnline) notifyFriends(uid, true);
    }
    socket.emit('session', { user: entry.user, guestToken: socket.data.guestToken || null });
    scheduleOnline();

    // Rejoin room / running game after a reconnect
    const room = rooms.roomOf(uid);
    if (room) {
      socket.join(room.channel);
      socket.emit('room:state', room.publicState());
      const match = rooms.matchOf(uid);
      if (match) match.onReconnect(uid, socket);
      else if (room.match && !room.match.ended) room.match.addSpectator(socket);
    }

    const limits = {
      input: new RateLimiter(90, 240),
      general: new RateLimiter(12, 30),
      chat: new RateLimiter(1.5, 5),
      heavy: new RateLimiter(0.5, 3),
    };
    const me = () => socket.data.user;
    // Wraps a handler: rate limit + error -> ack({error})
    const on = (event, limiter, fn) => {
      socket.on(event, async (payload, ack) => {
        if (typeof ack !== 'function') ack = () => {};
        if (!limiter.take()) return ack({ error: '요청이 너무 빠릅니다.' });
        try {
          const r = await fn(payload ?? {}, ack);
          if (r !== undefined) ack(r);
        } catch (e) {
          if (!(e instanceof RoomError) && !(e instanceof Error && e.message)) console.error(event, e);
          ack({ error: e instanceof RoomError || e.message ? e.message : '서버 오류' });
        }
      });
    };

    on('prefs', limits.general, (p) => {
      presence.setPrefs(uid, p);
      const m = rooms.matchOf(uid);
      if (m && p.targetMode) m.setTarget(uid, p.targetMode);
      return { ok: true };
    });
    on('time', limits.general, () => ({ t: Date.now() }));

    // ----- rooms -----
    on('room:list', limits.general, () => ({ rooms: rooms.list() }));
    on('room:create', limits.heavy, async (p) => {
      if (matchmaker.queueOf(uid)) matchmaker.leave(uid);
      const r = await rooms.create(me(), p);
      return { code: r.code };
    });
    on('room:join', limits.heavy, async (p) => {
      if (matchmaker.queueOf(uid)) matchmaker.leave(uid);
      const r = await rooms.join(me(), cleanText(p.code, 8), { password: p.password, spectate: !!p.spectate });
      return { code: r.code };
    });
    on('room:leave', limits.general, () => {
      rooms.leave(uid);
      return { ok: true };
    });
    on('room:sync', limits.general, () => {
      const r = rooms.roomOf(uid);
      if (!r) return { room: null };
      socket.join(r.channel);
      return { room: r.publicState(), chat: r.chat.filter((m) => m.system || !presence.isBlocked(uid, m.id)) };
    });
    on('room:settings', limits.general, (p) => {
      const r = rooms.roomOf(uid);
      if (!r) throw new RoomError('방에 있지 않습니다.');
      r.updateSettings(uid, p);
      return { ok: true };
    });
    on('room:start', limits.general, () => {
      const r = rooms.roomOf(uid);
      if (!r) throw new RoomError('방에 있지 않습니다.');
      r.start(uid);
      return { ok: true };
    });
    on('room:kick', limits.general, (p) => (rooms.kick(uid, String(p.userId)), { ok: true }));
    on('room:host', limits.general, (p) => (rooms.transferHost(uid, String(p.userId)), { ok: true }));
    on('room:team', limits.general, (p) => (rooms.roomOf(uid)?.setTeam(uid, p.team), { ok: true }));
    on('room:spectate', limits.general, (p) => (rooms.roomOf(uid)?.setSpectating(uid, !!p.on), { ok: true }));
    on('room:chat', limits.chat, (p) => {
      const r = rooms.roomOf(uid);
      if (!r) throw new RoomError('방에 있지 않습니다.');
      r.say(me(), p.text);
      return { ok: true };
    });
    on('room:invite', limits.heavy, async (p) => {
      const r = rooms.roomOf(uid);
      if (!r || r.system) throw new RoomError('초대할 방이 없습니다.');
      const target = String(p.userId || '');
      if (me().guest) throw new RoomError('친구 초대는 로그인 후 가능합니다.');
      if (!(await friendIds(uid)).includes(target)) throw new RoomError('친구만 초대할 수 있습니다.');
      if (!presence.isOnline(target)) throw new RoomError('친구가 접속 중이 아닙니다.');
      if (presence.isBlocked(target, uid)) return { ok: true }; // silently dropped
      r.invited.add(target);
      io.to(`user:${target}`).emit('room:invite', { code: r.code, name: r.name, from: { id: uid, name: me().name } });
      return { ok: true };
    });

    // ----- game -----
    socket.on('game:input', (batch) => {
      if (!limits.input.take()) return;
      const m = rooms.matchOf(uid);
      if (m && batch && batch.matchId === m.id) m.onInput(uid, batch);
    });
    on('game:target', limits.general, (p) => {
      const m = rooms.matchOf(uid);
      if (m) m.setTarget(uid, String(p.mode || ''), String(p.id || ''));
      return { ok: true };
    });
    on('game:forfeit', limits.general, () => {
      rooms.matchOf(uid)?.forfeit(uid, 'forfeit');
      return { ok: true };
    });

    // ----- matchmaking -----
    on('mm:join', limits.heavy, (p) => {
      matchmaker.join(me(), p.type === 'ranked' ? 'ranked' : 'casual');
      return { ok: true };
    });
    on('mm:leave', limits.general, () => ({ ok: matchmaker.leave(uid) }));
    on('mm:accept', limits.general, (p) => {
      matchmaker.accept(uid, String(p.id || ''));
      return { ok: true };
    });

    socket.on('disconnect', () => {
      const offline = presence.remove(socket);
      scheduleOnline();
      if (!offline) return;
      matchmaker.leave(uid, false);
      notifyFriends(uid, false);
      const m = rooms.matchOf(uid);
      if (m) m.onDisconnect(uid);
      if (rooms.roomOf(uid)) {
        leaveTimers.set(uid, setTimeout(() => {
          leaveTimers.delete(uid);
          if (!presence.isOnline(uid)) rooms.leave(uid, 'disconnect');
        }, ROOM_GRACE_MS));
      }
    });
  });

  return {
    async refreshUser(id, sessionUserFn) {
      const u = await sessionUserFn(id);
      if (!u) return;
      presence.updateUser(id, u);
      for (const s of presence.socketsOf(id)) s.emit('session', { user: presence.get(id).user });
      const r = rooms.roomOf(id);
      if (r && r.members.has(id)) {
        r.members.get(id).user = presence.get(id).user;
        r.broadcast();
      }
    },
    async reloadBlocks(id) {
      presence.setBlocked(id, await loadBlockList(id));
    },
    stop() {
      for (const t of leaveTimers.values()) clearTimeout(t);
      clearTimeout(onlineTimer);
    },
  };
}
