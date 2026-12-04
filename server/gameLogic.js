// Server-side game simulation for one player in a match (the authority),
// plus attack targeting strategies.
import { Game, EV, sanitizeHandling } from '../client/js/engine/gameState.js';
import { validateBatch, KeyRateMonitor, LIMITS } from './antiCheat.js';

export class PlayerSim {
  constructor({ id, name, team = null, seed, rules, handling }) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.handling = sanitizeHandling(handling);
    this.game = new Game({ seed, rules, handling: this.handling });
    this.lastSeq = -1;
    this.pending = new Map(); // garbage id -> {id, amount, col, deadline, from}
    this.applied = new Set(); // garbage ids already in the simulation
    this.alive = true;
    this.placement = null;
    this.koFrame = null;
    this.connected = true;
    this.disconnectedAt = null;
    this.totalDisconnected = 0;
    this.wallOffset = 0; // ms the player's timeline is shifted after reconnects
    this.lastBatchAt = Date.now();
    this.keyRate = new KeyRateMonitor();
    this.boardDirty = true;
    this.attackers = new Map(); // playerId -> last frame they attacked us
    this.lastAttacker = null;
    this.targetMode = 'even';
    this.manualTarget = null;
    this.receivedCount = 0; // how many attacks were directed at us (for 'even')
    this.kos = 0;
    this.desyncs = 0;
    this.resyncId = 0;
    this.violations = [];
  }

  addPendingGarbage(g) {
    this.pending.set(g.id, g);
  }

  // Inject garbage the client failed to acknowledge in time (server correction).
  forceDueGarbage(frame) {
    let forced = false;
    for (const [id, g] of this.pending) {
      if (g.deadline <= frame) {
        this.game.receiveGarbage(id, g.amount, g.col);
        this.pending.delete(id);
        this.applied.add(id);
        forced = true;
      }
    }
    return forced;
  }

  /**
   * Processes one input batch from the client.
   * @returns {{ok:boolean, error?:string, duplicate?:boolean, resync?:boolean, events:any[]}}
   */
  processBatch(batch, expectedFrame) {
    const out = { ok: true, events: [], resync: false };
    if (!this.alive) return out;
    if (batch && Number.isInteger(batch.seq) && batch.seq <= this.lastSeq) return { ...out, duplicate: true };
    const err = validateBatch(batch, this.game.frame);
    if (err) return { ok: false, error: err, events: [] };
    if (batch.seq !== this.lastSeq + 1) return { ok: false, error: 'seq_gap', events: [] };
    if (batch.frame > expectedFrame + LIMITS.aheadTolerance) return { ok: false, error: 'too_fast', events: [] };
    if (!this.keyRate.add(batch.events)) return { ok: false, error: 'input_rate', events: [] };
    this.lastSeq = batch.seq;
    this.lastBatchAt = Date.now();

    const g = this.game;
    let i = 0;
    const evs = batch.events;
    while (g.frame < batch.frame && !g.over) {
      if (this.forceDueGarbage(g.frame)) out.resync = true;
      while (i < evs.length && evs[i][0] === g.frame && !g.over) {
        const ev = evs[i++];
        if (ev[1] === EV.GARBAGE) {
          const id = ev[2];
          const pend = this.pending.get(id);
          if (pend) {
            // amount/column always come from the server's record, never from the client
            g.receiveGarbage(id, pend.amount, pend.col);
            this.pending.delete(id);
            this.applied.add(id);
          } else if (this.applied.has(id)) {
            out.resync = true; // server already forced it; client must be corrected
          } else {
            this.violations.push('unknown_garbage');
          }
        } else {
          g.applyEvent(ev);
        }
      }
      if (g.over) break;
      g.tick();
      out.events.push(...g.drain());
    }
    out.events.push(...g.drain());
    if (out.events.some((e) => e.type === 'lock' || e.type === 'garbageRise')) this.boardDirty = true;
    // Batches built before the client applied our latest resync are not hash-checked
    // (they were computed on the old state and are already being corrected).
    const upToDate = (batch.rid | 0) === (this.resyncId | 0);
    if (!g.over && upToDate && Number.isInteger(batch.hash) && batch.hash !== g.hash()) {
      this.desyncs++;
      out.resync = true;
    }
    return out;
  }

  snapshot(full = false) {
    const g = this.game;
    const s = {
      id: this.id,
      p: g.piece && !g.over ? [g.piece.type, g.piece.rot, g.piece.x, g.piece.y] : null,
      h: g.hold.piece,
      n: g.queue.slice(0, 5).join(''),
      g: g.garbage.total(),
      st: statsLine(g),
      dead: !this.alive,
    };
    if (full || this.boardDirty) s.b = g.board.serialize();
    this.boardDirty = false;
    return s;
  }
}

function statsLine(g) {
  const st = g.getStats();
  return [Math.round(st.apm * 10) / 10, Math.round(st.pps * 100) / 100, st.sent, st.lines];
}

// Picks who receives an attack from `from`, given all players in the match.
export function chooseTarget(from, players, teamMode, rng = Math.random) {
  const enemies = players.filter((p) => p !== from && p.alive && (!teamMode || p.team !== from.team));
  if (!enemies.length) return null;
  if (enemies.length === 1) return enemies[0];
  switch (from.targetMode) {
    case 'manual': {
      const t = enemies.find((p) => p.id === from.manualTarget);
      if (t) return t;
      break;
    }
    case 'ko': {
      // the opponent closest to topping out (tallest stack + pending garbage)
      return enemies.reduce((a, b) => (danger(b) > danger(a) ? b : a));
    }
    case 'attackers': {
      const atk = enemies.filter((p) => from.attackers.has(p.id) && from.game.frame - from.attackers.get(p.id) < 60 * 20);
      if (atk.length) return atk[Math.floor(rng() * atk.length)];
      break;
    }
    case 'random':
      return enemies[Math.floor(rng() * enemies.length)];
  }
  // 'even': whoever has been targeted the least so far
  let min = Infinity;
  let pick = [];
  for (const p of enemies) {
    if (p.receivedCount < min) { min = p.receivedCount; pick = [p]; }
    else if (p.receivedCount === min) pick.push(p);
  }
  return pick[Math.floor(rng() * pick.length)];
}

function danger(p) {
  return p.game.board.stackHeight() + p.game.garbage.total();
}
