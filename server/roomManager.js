// Rooms: create / join / leave / list, passwords, host powers, teams, spectators,
// chat, settings, starting games, rematches and first-to-N sets.
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { Match } from './gameServer.js';
import { VERSUS_RULES } from '../client/js/modes/versus.js';
import { cleanText } from './antiCheat.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_LIMITS = { minPlayers: 2, maxPlayers: 10, maxTeams: 4, maxFirstTo: 7 };

export class RoomError extends Error {}

function makeCode() {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}

export class Room {
  constructor(manager, { name, host, maxPlayers = 6, teamMode = 'ffa', isPrivate = false, passwordHash = null, system = false, ranked = false, firstTo = 1 }) {
    this.manager = manager;
    this.io = manager.io;
    this.code = manager.uniqueCode();
    this.name = name;
    this.hostId = host ? host.id : null;
    this.maxPlayers = maxPlayers;
    this.teamMode = teamMode;
    this.isPrivate = isPrivate;
    this.passwordHash = passwordHash;
    this.system = system; // created by matchmaking
    this.ranked = ranked;
    this.settings = { firstTo, gravity: VERSUS_RULES.gravity, garbageCap: VERSUS_RULES.garbageCap };
    this.members = new Map(); // userId -> {user, team, spectating, joinedAt}
    this.wins = new Map();
    this.state = 'lobby';
    this.match = null;
    this.chat = [];
    this.invited = new Set();
    this.lastResults = null;
    this.createdAt = Date.now();
    this.gameNumber = 0;
  }
  get channel() {
    return `room:${this.code}`;
  }
  players() {
    return [...this.members.values()].filter((m) => !m.spectating);
  }
  isHost(uid) {
    return this.hostId === uid;
  }
  publicSummary() {
    return {
      code: this.code, name: this.name, players: this.players().length, maxPlayers: this.maxPlayers,
      teamMode: this.teamMode, hasPassword: !!this.passwordHash, state: this.state,
      host: this.members.get(this.hostId)?.user.name || '',
    };
  }
  publicState() {
    const inMatch = this.match && !this.match.ended ? new Set(this.match.players.map((p) => p.id)) : new Set();
    return {
      code: this.code, name: this.name, hostId: this.hostId, maxPlayers: this.maxPlayers, teamMode: this.teamMode,
      isPrivate: this.isPrivate, hasPassword: !!this.passwordHash, state: this.state, settings: this.settings,
      ranked: this.ranked, system: this.system, matchId: this.match && !this.match.ended ? this.match.id : null,
      members: [...this.members.values()].map((m) => ({
        id: m.user.id, name: m.user.name, guest: !!m.user.guest, team: m.team, spectating: m.spectating,
        inGame: inMatch.has(m.user.id), wins: this.wins.get(m.user.id) || 0, rating: m.user.rating ?? null,
        hasAvatar: !!m.user.hasAvatar, avatarVersion: m.user.avatarVersion || 0,
      })),
      lastResults: this.lastResults,
    };
  }
  broadcast() {
    this.io.to(this.channel).emit('room:state', this.publicState());
  }
  system_(text) {
    const msg = { system: true, text, t: Date.now() };
    this.chat.push(msg);
    if (this.chat.length > 60) this.chat.shift();
    this.io.to(this.channel).emit('room:chat', msg);
  }
  say(user, text) {
    const clean = cleanText(text, 200);
    if (!clean) return;
    const msg = { from: user.name, id: user.id, text: clean, t: Date.now() };
    this.chat.push(msg);
    if (this.chat.length > 60) this.chat.shift();
    // users who blocked the sender don't receive their messages
    for (const m of this.members.values()) {
      if (this.manager.isBlocked(m.user.id, user.id)) continue;
      this.io.to(`user:${m.user.id}`).emit('room:chat', msg);
    }
  }
  addMember(user, { spectate = false } = {}) {
    const full = this.players().length >= this.maxPlayers;
    const midGame = this.state === 'playing';
    const team = this.teamMode === 'teams' ? this.smallestTeam() : null;
    this.members.set(user.id, { user, team, spectating: spectate || full || midGame, joinedAt: Date.now() });
    if (!this.hostId) this.hostId = user.id;
    this.io.in(`user:${user.id}`).socketsJoin(this.channel);
    this.system_(`${user.name} 님이 입장했습니다.`);
    if (midGame && this.match) for (const s of this.manager.socketsOf(user.id)) this.match.addSpectator(s);
    this.broadcast();
  }
  smallestTeam() {
    const counts = [0, 0];
    for (const m of this.members.values()) if (!m.spectating && m.team !== null && m.team < 2) counts[m.team]++;
    return counts[0] <= counts[1] ? 0 : 1;
  }
  removeMember(uid, reason = 'left') {
    const m = this.members.get(uid);
    if (!m) return;
    if (this.match && !this.match.ended && this.match.byId.has(uid)) this.match.forfeit(uid, reason);
    this.members.delete(uid);
    this.wins.delete(uid);
    this.io.in(`user:${uid}`).socketsLeave(this.channel);
    if (this.match) this.io.in(`user:${uid}`).socketsLeave(this.match.channel);
    this.system_(`${m.user.name} 님이 ${reason === 'kicked' ? '추방되었습니다' : '퇴장했습니다'}.`);
    if (this.hostId === uid) {
      const next = [...this.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
      this.hostId = next ? next.user.id : null;
      if (next) this.system_(`${next.user.name} 님이 방장이 되었습니다.`);
    }
    if (this.members.size === 0) return this.manager.deleteRoom(this);
    this.broadcast();
  }
  updateSettings(uid, s) {
    if (!this.isHost(uid) || this.system) throw new RoomError('방장만 설정을 바꿀 수 있습니다.');
    if (this.state !== 'lobby') throw new RoomError('게임 중에는 설정을 바꿀 수 없습니다.');
    if (s.name !== undefined) this.name = cleanText(s.name, 32) || this.name;
    if (s.maxPlayers !== undefined) this.maxPlayers = clampInt(s.maxPlayers, ROOM_LIMITS.minPlayers, ROOM_LIMITS.maxPlayers, this.maxPlayers);
    if (s.teamMode === 'ffa' || s.teamMode === 'teams') {
      this.teamMode = s.teamMode;
      for (const m of this.members.values()) m.team = this.teamMode === 'teams' ? (m.team ?? this.smallestTeam()) : null;
    }
    if (s.isPrivate !== undefined) this.isPrivate = !!s.isPrivate;
    if (s.firstTo !== undefined) this.settings.firstTo = clampInt(s.firstTo, 1, ROOM_LIMITS.maxFirstTo, 1);
    if (s.gravity !== undefined) this.settings.gravity = clampNum(s.gravity, 0.005, 1, VERSUS_RULES.gravity);
    if (s.garbageCap !== undefined) this.settings.garbageCap = clampInt(s.garbageCap, 1, 20, VERSUS_RULES.garbageCap);
    this.broadcast();
  }
  setTeam(uid, team) {
    const m = this.members.get(uid);
    if (!m || this.teamMode !== 'teams' || this.state !== 'lobby') return;
    m.team = clampInt(team, 0, ROOM_LIMITS.maxTeams - 1, 0);
    this.broadcast();
  }
  setSpectating(uid, on) {
    const m = this.members.get(uid);
    if (!m || this.state !== 'lobby' || this.system) return;
    if (!on && this.players().length >= this.maxPlayers) throw new RoomError('방이 가득 찼습니다.');
    m.spectating = !!on;
    if (!on && this.teamMode === 'teams') m.team = this.smallestTeam();
    this.broadcast();
  }
  canStart() {
    const ps = this.players();
    if (ps.length < ROOM_LIMITS.minPlayers) return '최소 2명이 필요합니다.';
    if (this.teamMode === 'teams' && new Set(ps.map((m) => m.team)).size < 2) return '팀전은 2개 이상의 팀이 필요합니다.';
    for (const m of ps) if (!this.manager.isOnline(m.user.id)) return `${m.user.name} 님이 접속 중이 아닙니다.`;
    return null;
  }
  start(byUid = null) {
    if (byUid !== null && !this.isHost(byUid)) throw new RoomError('방장만 게임을 시작할 수 있습니다.');
    if (this.state !== 'lobby') throw new RoomError('이미 게임 중입니다.');
    const err = this.canStart();
    if (err) throw new RoomError(err);
    clearTimeout(this.nextTimer);
    const rules = { ...VERSUS_RULES, gravity: this.settings.gravity, garbageCap: this.settings.garbageCap };
    const players = this.players().map((m) => {
      const prefs = this.manager.prefsOf(m.user.id);
      return { id: m.user.id, name: m.user.name, team: this.teamMode === 'teams' ? m.team : null, handling: prefs.handling, targetMode: prefs.targetMode, rating: m.user.rating, hasAvatar: m.user.hasAvatar, avatarVersion: m.user.avatarVersion, guest: !!m.user.guest };
    });
    this.gameNumber++;
    this.match = new Match({
      io: this.io, players, rules, teamMode: this.teamMode === 'teams',
      meta: { room: this.code, ranked: this.ranked, firstTo: this.settings.firstTo, game: this.gameNumber, wins: Object.fromEntries(this.wins) },
      onEnd: (r) => this.onMatchEnd(r),
    });
    this.state = 'playing';
    this.lastResults = null;
    this.match.start();
    for (const m of this.members.values()) {
      if (m.spectating) for (const s of this.manager.socketsOf(m.user.id)) this.match.addSpectator(s);
    }
    this.system_(`게임 시작! (${this.gameNumber}번째 게임)`);
    this.broadcast();
  }
  async onMatchEnd(result) {
    this.state = 'lobby';
    const winnerIds = result.winners;
    for (const id of winnerIds) this.wins.set(id, (this.wins.get(id) || 0) + 1);
    const firstTo = this.settings.firstTo;
    const setWinner = [...this.wins.entries()].find(([, w]) => w >= firstTo);
    const names = result.results.filter((r) => winnerIds.includes(r.id)).map((r) => r.name).join(', ');
    const TEAM = ['RED', 'BLUE', 'GREEN', 'YELLOW'];
    this.system_(result.winningTeam !== null && result.winningTeam !== undefined ? `${TEAM[result.winningTeam]} 팀 승리! (${names})` : `${names} 승리!`);
    let persisted = null;
    try {
      persisted = await this.manager.hooks.onMatchEnd?.({ room: this, result, setComplete: !!setWinner });
    } catch (e) {
      console.error('persist match failed', e);
    }
    this.lastResults = {
      matchId: result.matchId, replayId: persisted?.replayId || null, results: result.results, winningTeam: result.winningTeam ?? null,
      setWinner: setWinner ? setWinner[0] : null, wins: Object.fromEntries(this.wins), ratingChanges: persisted?.ratingChanges || null,
    };
    this.io.to(this.channel).emit('room:result', this.lastResults);
    if (setWinner) {
      const n = this.members.get(setWinner[0])?.user.name || '';
      if (firstTo > 1) this.system_(`${n} 님이 세트에서 승리했습니다! (선승 ${firstTo})`);
      this.wins.clear();
      if (this.system) this.closeLater();
    } else if (firstTo > 1 && !this.canStart()) {
      // next game of the set starts automatically
      this.nextTimer = setTimeout(() => {
        try { if (this.state === 'lobby' && this.members.size) this.start(); } catch (e) { this.system_(e.message); }
      }, 4000);
    } else if (this.system && firstTo > 1) {
      this.system_('상대가 없어 세트가 종료되었습니다.');
      this.closeLater();
    }
    this.broadcast();
  }
  closeLater() {
    this.closeTimer = setTimeout(() => this.manager.deleteRoom(this), 60_000);
  }
  destroy() {
    clearTimeout(this.nextTimer);
    clearTimeout(this.closeTimer);
    if (this.match && !this.match.ended) this.match.destroy();
  }
}

export class RoomManager {
  constructor(io, presence, hooks = {}) {
    this.io = io;
    this.presence = presence;
    this.hooks = hooks;
    this.rooms = new Map();
    this.userRoom = new Map();
  }
  uniqueCode() {
    let c;
    do c = makeCode();
    while (this.rooms.has(c));
    return c;
  }
  socketsOf(uid) {
    return this.presence.socketsOf(uid);
  }
  prefsOf(uid) {
    return this.presence.prefsOf(uid);
  }
  isOnline(uid) {
    return this.presence.isOnline(uid);
  }
  isBlocked(receiverId, senderId) {
    return this.presence.isBlocked(receiverId, senderId);
  }
  roomOf(uid) {
    const code = this.userRoom.get(uid);
    return code ? this.rooms.get(code) : null;
  }
  async create(user, opts = {}) {
    if (this.roomOf(user.id)) this.leave(user.id);
    const name = cleanText(opts.name, 32) || `${user.name}의 방`;
    const password = typeof opts.password === 'string' ? opts.password.slice(0, 32) : '';
    const room = new Room(this, {
      name, host: user,
      maxPlayers: clampInt(opts.maxPlayers, ROOM_LIMITS.minPlayers, ROOM_LIMITS.maxPlayers, 6),
      teamMode: opts.teamMode === 'teams' ? 'teams' : 'ffa',
      isPrivate: !!opts.isPrivate,
      passwordHash: password ? await bcrypt.hash(password, 8) : null,
      firstTo: clampInt(opts.firstTo, 1, ROOM_LIMITS.maxFirstTo, 1),
    });
    this.rooms.set(room.code, room);
    this.userRoom.set(user.id, room.code);
    room.addMember(user);
    return room;
  }
  // Rooms created by matchmaking: hidden, fixed players, starts automatically.
  createSystemRoom(users, { ranked, firstTo }) {
    for (const u of users) if (this.roomOf(u.id)) this.leave(u.id);
    const room = new Room(this, { name: ranked ? 'RANKED MATCH' : 'QUICK MATCH', host: null, maxPlayers: users.length, isPrivate: true, system: true, ranked, firstTo });
    this.rooms.set(room.code, room);
    for (const u of users) {
      this.userRoom.set(u.id, room.code);
      room.members.set(u.id, { user: u, team: null, spectating: false, joinedAt: Date.now() });
      this.io.in(`user:${u.id}`).socketsJoin(room.channel);
    }
    room.broadcast();
    return room;
  }
  async join(user, code, { password = '', spectate = false } = {}) {
    const room = this.rooms.get(String(code || '').toUpperCase().trim());
    if (!room) throw new RoomError('방을 찾을 수 없습니다.');
    if (room.members.has(user.id)) {
      this.userRoom.set(user.id, room.code);
      this.io.in(`user:${user.id}`).socketsJoin(room.channel);
      room.broadcast();
      return room;
    }
    if (room.system) throw new RoomError('매치메이킹 방에는 참가할 수 없습니다.');
    if (room.members.size >= ROOM_LIMITS.maxPlayers + 20) throw new RoomError('방이 가득 찼습니다.');
    if (room.passwordHash && !room.invited.has(user.id)) {
      const ok = typeof password === 'string' && password.length > 0 && (await bcrypt.compare(password.slice(0, 32), room.passwordHash));
      if (!ok) throw new RoomError('비밀번호가 올바르지 않습니다.');
    }
    if (this.roomOf(user.id)) this.leave(user.id);
    this.userRoom.set(user.id, room.code);
    room.addMember(user, { spectate });
    return room;
  }
  leave(uid, reason = 'left') {
    const room = this.roomOf(uid);
    this.userRoom.delete(uid);
    if (room) room.removeMember(uid, reason);
  }
  kick(hostId, targetId) {
    const room = this.roomOf(hostId);
    if (!room || !room.isHost(hostId) || targetId === hostId || !room.members.has(targetId)) throw new RoomError('추방할 수 없습니다.');
    this.userRoom.delete(targetId);
    this.io.to(`user:${targetId}`).emit('room:kicked', { code: room.code });
    room.removeMember(targetId, 'kicked');
  }
  transferHost(hostId, targetId) {
    const room = this.roomOf(hostId);
    if (!room || !room.isHost(hostId) || !room.members.has(targetId)) throw new RoomError('방장을 넘길 수 없습니다.');
    room.hostId = targetId;
    room.system_(`${room.members.get(targetId).user.name} 님이 방장이 되었습니다.`);
    room.broadcast();
  }
  deleteRoom(room) {
    room.destroy();
    for (const uid of room.members.keys()) if (this.userRoom.get(uid) === room.code) this.userRoom.delete(uid);
    this.io.to(room.channel).emit('room:closed', { code: room.code });
    this.io.in(room.channel).socketsLeave(room.channel);
    this.rooms.delete(room.code);
  }
  list() {
    return [...this.rooms.values()].filter((r) => !r.isPrivate && !r.system).map((r) => r.publicSummary()).slice(0, 100);
  }
  matchOf(uid) {
    const room = this.roomOf(uid);
    return room && room.match && !room.match.ended && room.match.byId.has(uid) ? room.match : null;
  }
}

function clampInt(v, lo, hi, def) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
}
function clampNum(v, lo, hi, def) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
}
