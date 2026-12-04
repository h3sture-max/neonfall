// Match: one online game between 2..10 players, simulated by the server.
// Clients send input batches; the server re-simulates them (authoritative), routes attacks
// as garbage, detects KOs, decides the winner, and broadcasts compact snapshots.
import crypto from 'node:crypto';
import { PlayerSim, chooseTarget } from './gameLogic.js';
import { LIMITS } from './antiCheat.js';
import { FPS } from '../client/js/engine/gameState.js';

const FRAME_MS = 1000 / FPS;
export const COUNTDOWN_MS = 3000;
const SNAP_INTERVAL = 100;
const MAX_VIOLATIONS = 6;

export class Match {
  /**
   * @param {object} o
   * @param {import('socket.io').Server} o.io
   * @param {{id:string,name:string,team:number|null,handling:object,targetMode?:string}[]} o.players
   * @param {object} o.rules
   * @param {boolean} o.teamMode
   * @param {(result)=>void} o.onEnd
   */
  constructor({ io, players, rules, teamMode = false, onEnd, meta = {} }) {
    this.io = io;
    this.id = crypto.randomBytes(8).toString('hex');
    this.channel = `match:${this.id}`;
    this.seed = crypto.randomInt(1, 0x7fffffff);
    this.rules = rules;
    this.teamMode = teamMode;
    this.onEnd = onEnd;
    this.meta = meta;
    this.garbageSeq = 0;
    this.players = players.map((p) => {
      const sim = new PlayerSim({ id: p.id, name: p.name, team: p.team, seed: this.seed, rules, handling: p.handling });
      sim.targetMode = p.targetMode || 'even';
      sim.info = p;
      return sim;
    });
    this.byId = new Map(this.players.map((p) => [p.id, p]));
    this.attackFeed = [];
    this.koOrder = [];
    this.ended = false;
    this.lastSnapKeys = new Map();
  }

  expectedFrame(p, now = Date.now()) {
    return Math.floor((now - this.startWall - p.wallOffset) / FRAME_MS);
  }

  publicPlayers() {
    return this.players.map((p) => ({ id: p.id, name: p.name, team: p.team, rating: p.info.rating ?? null, hasAvatar: !!p.info.hasAvatar, avatarVersion: p.info.avatarVersion || 0 }));
  }

  startPayload(forId = null) {
    const p = forId ? this.byId.get(forId) : null;
    return {
      matchId: this.id,
      seed: this.seed,
      rules: this.rules,
      teamMode: this.teamMode,
      players: this.publicPlayers(),
      you: p ? p.id : null,
      handling: p ? p.handling : null,
      targetMode: p ? p.targetMode : null,
      startIn: Math.max(0, this.startWall - Date.now()),
      meta: this.meta,
    };
  }

  start() {
    this.startWall = Date.now() + COUNTDOWN_MS;
    for (const p of this.players) {
      this.io.in(`user:${p.id}`).socketsJoin(this.channel);
      this.io.to(`user:${p.id}`).emit('game:start', this.startPayload(p.id));
    }
    this.timer = setInterval(() => this.update(), SNAP_INTERVAL);
  }

  addSpectator(socket) {
    socket.join(this.channel);
    socket.emit('game:start', this.startPayload(null));
    socket.emit('game:snaps', { s: this.players.map((p) => p.snapshot(true)), a: [] });
  }

  onInput(pid, batch) {
    const p = this.byId.get(pid);
    if (!p || !p.alive || this.ended) return;
    const res = p.processBatch(batch, this.expectedFrame(p));
    if (res.duplicate) return;
    if (!res.ok) {
      p.violations.push(res.error);
      if (p.violations.length >= MAX_VIOLATIONS) return this.ko(p, 'anticheat');
      if (res.error === 'seq_gap' || res.error === 'bad_frame' || res.error === 'event_frame_out_of_range') this.sendResync(p);
      return;
    }
    for (const e of res.events) {
      if (e.type === 'attack') this.routeAttack(p, e.amount);
      else if (e.type === 'end' && e.result === 'topout') this.ko(p, e.reason);
    }
    if (res.resync && p.alive) this.sendResync(p);
  }

  routeAttack(from, amount) {
    if (amount <= 0) return;
    const target = chooseTarget(from, this.players, this.teamMode);
    if (!target) return;
    const id = ++this.garbageSeq;
    const col = Math.floor(Math.random() * 10);
    const now = Date.now();
    const deadline = Math.max(this.expectedFrame(target, now), target.game.frame) + LIMITS.garbageGrace;
    const g = { id, amount, col, deadline, from: from.id };
    target.addPendingGarbage(g);
    target.attackers.set(from.id, from.game.frame);
    target.receivedCount++;
    target.lastAttacker = from.id;
    this.io.to(`user:${target.id}`).emit('game:garbage', { id, amount, col, from: from.id });
    this.attackFeed.push([from.id, target.id, amount]);
  }

  sendResync(p) {
    const now = Date.now();
    if (p.lastResyncAt && now - p.lastResyncAt < 400) return;
    p.lastResyncAt = now;
    p.resyncId = (p.resyncId || 0) + 1;
    this.io.to(`user:${p.id}`).emit('game:resync', { matchId: this.id, frame: p.game.frame, log: p.game.log, lastSeq: p.lastSeq, rid: p.resyncId });
  }

  ko(p, reason = 'topout') {
    if (!p.alive || this.ended) return;
    p.alive = false;
    p.endReason = reason;
    p.game.forceEnd('topout', reason);
    p.game.drain();
    p.koFrame = p.game.frame;
    p.placement = this.players.filter((x) => x.alive).length + 1;
    this.koOrder.push(p.id);
    const killer = p.lastAttacker ? this.byId.get(p.lastAttacker) : null;
    if (killer && killer !== p) killer.kos++;
    p.boardDirty = true;
    this.io.to(this.channel).emit('game:ko', { id: p.id, by: killer ? killer.id : null, placement: p.placement, reason });
    this.checkEnd();
  }

  checkEnd() {
    const alive = this.players.filter((p) => p.alive);
    const done = this.teamMode ? new Set(alive.map((p) => p.team)).size <= 1 : alive.length <= 1;
    if (done) this.finish();
  }

  update() {
    if (this.ended) return;
    const now = Date.now();
    for (const p of this.players) {
      if (!p.alive) continue;
      const discNow = p.connected ? 0 : now - p.disconnectedAt;
      if (p.totalDisconnected + discNow > LIMITS.maxDisconnectMs) { this.ko(p, 'disconnect'); continue; }
      if (p.connected && now > this.startWall && now - Math.max(p.lastBatchAt, this.startWall) > LIMITS.lagForfeitMs) { this.ko(p, 'lag'); continue; }
      if (this.ended) return;
    }
    if (this.ended) return;
    const snaps = [];
    for (const p of this.players) {
      const s = p.snapshot();
      const key = JSON.stringify(s);
      if (s.b !== undefined || this.lastSnapKeys.get(p.id) !== key) {
        snaps.push(s);
        this.lastSnapKeys.set(p.id, key);
      }
    }
    if (snaps.length || this.attackFeed.length) {
      this.io.to(this.channel).emit('game:snaps', { s: snaps, a: this.attackFeed });
      this.attackFeed = [];
    }
  }

  onDisconnect(pid) {
    const p = this.byId.get(pid);
    if (!p || !p.alive || !p.connected) return;
    p.connected = false;
    p.disconnectedAt = Date.now();
    this.io.to(this.channel).emit('game:pstatus', { id: pid, connected: false });
  }

  // A player came back: re-anchor their timeline and send everything needed to rebuild the game.
  onReconnect(pid, socket) {
    const p = this.byId.get(pid);
    if (!p) return false;
    socket.join(this.channel);
    const now = Date.now();
    if (!p.connected) {
      p.totalDisconnected += now - p.disconnectedAt;
      p.connected = true;
      p.disconnectedAt = null;
      p.lastBatchAt = now;
      this.io.to(this.channel).emit('game:pstatus', { id: pid, connected: true });
    }
    if (p.alive && now > this.startWall) p.wallOffset = now - this.startWall - p.game.frame * FRAME_MS;
    socket.emit('game:resume', {
      ...this.startPayload(pid),
      alive: p.alive,
      frame: p.game.frame,
      log: p.game.log,
      lastSeq: p.lastSeq,
      pending: [...p.pending.values()].map(({ id, amount, col, from }) => ({ id, amount, col, from })),
    });
    socket.emit('game:snaps', { s: this.players.map((x) => x.snapshot(true)), a: [] });
    return true;
  }

  setTarget(pid, mode, targetId) {
    const p = this.byId.get(pid);
    if (!p) return;
    if (['even', 'random', 'ko', 'attackers'].includes(mode)) p.targetMode = mode;
    if (mode === 'manual' && this.byId.has(targetId) && targetId !== pid) {
      p.targetMode = 'manual';
      p.manualTarget = targetId;
    }
  }

  forfeit(pid, reason = 'forfeit') {
    const p = this.byId.get(pid);
    if (p) this.ko(p, reason);
  }

  finish() {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.timer);
    const alive = this.players.filter((p) => p.alive);
    for (const p of alive) {
      p.placement = 1;
      p.game.forceEnd('finish', 'winner');
      p.game.drain();
    }
    const duration = Math.max(1, ...this.players.map((p) => p.game.frame));
    const results = this.players
      .map((p) => {
        const st = p.game.getStats();
        return {
          id: p.id, name: p.name, team: p.team, placement: p.placement, kos: p.kos, reason: p.endReason || null,
          stats: {
            apm: round(st.apm, 2), pps: round(st.pps, 3), kpp: round(st.kpp, 3), attack: st.attack, sent: st.sent,
            received: st.received, cancelled: st.cancelled, lines: st.lines, pieces: st.pieces, maxCombo: Math.max(0, st.maxCombo),
            tspins: st.tspins + st.minis, pcs: st.pcs, quads: st.quads, frames: p.game.frame, score: p.game.score, keys: st.keys,
          },
        };
      })
      .sort((a, b) => a.placement - b.placement);
    const replay = {
      matchId: this.id,
      mode: 'versus',
      teamMode: this.teamMode,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, team: p.team, seed: this.seed, rules: this.rules, handling: p.handling,
        events: p.game.log, endFrame: p.game.frame,
      })),
      duration,
    };
    // In team mode the whole surviving team wins, including teammates who were knocked out earlier.
    const winningTeam = this.teamMode && alive.length ? alive[0].team : null;
    const winners = winningTeam !== null
      ? this.players.filter((p) => p.team === winningTeam).map((p) => p.id)
      : results.filter((r) => r.placement === 1).map((r) => r.id);
    for (const r of results) r.won = winners.includes(r.id);
    const payload = { matchId: this.id, winners, results, winningTeam };
    this.io.to(this.channel).emit('game:end', payload);
    this.io.in(this.channel).socketsLeave(this.channel);
    this.onEnd?.({ ...payload, replay, match: this });
  }

  destroy() {
    clearInterval(this.timer);
    this.ended = true;
  }
}

function round(v, d) {
  const m = Math.pow(10, d);
  return Math.round(v * m) / m;
}
