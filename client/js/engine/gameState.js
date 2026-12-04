// The Game: a deterministic, frame-based simulation (60 frames = 1 second).
// It contains NO rendering or DOM code so it runs identically in the browser
// (for instant local feedback) and on the server (as the authority).
//
// Everything that can change the game is an *event* tagged with the frame it happened on:
//   [frame, EV.KEYDOWN, key]  [frame, EV.KEYUP, key]  [frame, EV.GARBAGE, id, amount, col]
// Replaying the same events on the same seed reproduces the game exactly.

import { Board, WIDTH, HEIGHT, BUFFER_HEIGHT } from './board.js';
import { BagRandomizer, PIECE_ID, spawnPosition, SHAPES } from './pieces.js';
import { collides, dropDistance, isGrounded } from './collision.js';
import { tryRotate, detectTSpin } from './rotation.js';
import { ShiftController, tryShift } from './movement.js';
import { Gravity, softDropSpeed, gravityForLevel, INSTANT_SDF } from './gravity.js';
import { LockDelay } from './lockDelay.js';
import { Hold } from './hold.js';
import { evaluateClear, computeStats } from './scoring.js';
import { GarbageQueue } from './garbage.js';
import { RNG } from './rng.js';

export const FPS = 60;
export const KEYS = ['moveLeft', 'moveRight', 'softDrop', 'hardDrop', 'rotateCCW', 'rotateCW', 'rotate180', 'hold'];
export const KEY = Object.fromEntries(KEYS.map((k, i) => [k, i]));
export const EV = { KEYDOWN: 0, KEYUP: 1, GARBAGE: 2 };

export const DEFAULT_RULES = {
  gravity: 0.02, // G (cells per frame)
  gravityIncrease: 0, // added to gravity every frame (custom mode)
  gravityMax: 20,
  lockDelay: 30, // frames
  maxLockResets: 15,
  garbageDelay: 20, // frames before received garbage can enter the board
  garbageCap: 8, // max garbage lines per piece
  hold: true,
  lineGoal: 0, // 0 = none (sprint uses 40)
  timeLimit: 0, // frames, 0 = none (blitz uses 7200)
  levelMode: 'none', // 'none' | 'blitz' | 'survival'
  survival: null, // { startInterval, minInterval, accel }
  lockOut: false,
};

export const DEFAULT_HANDLING = { das: 10, arr: 2, sdf: 6 };

export const HANDLING_LIMITS = {
  das: [1, 20],
  arr: [0, 5],
  sdf: [5, INSTANT_SDF],
};

export function sanitizeHandling(h = {}) {
  const out = {};
  for (const k of Object.keys(HANDLING_LIMITS)) {
    const [lo, hi] = HANDLING_LIMITS[k];
    const v = Number(h[k]);
    out[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v * 10) / 10)) : DEFAULT_HANDLING[k];
  }
  return out;
}

export class Game {
  constructor({ seed, rules = {}, handling = {} } = {}) {
    this.seed = seed >>> 0;
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.handling = sanitizeHandling({ ...DEFAULT_HANDLING, ...handling });
    this.board = new Board(WIDTH, HEIGHT);
    this.bag = new BagRandomizer(this.seed);
    this.garbageRng = new RNG((this.seed ^ 0x5bd1e995) >>> 0);
    this.queue = [];
    this.hold = new Hold(this.rules.hold);
    this.shift = new ShiftController(this.handling);
    this.gravity = new Gravity();
    this.lock = new LockDelay(this.rules.lockDelay, this.rules.maxLockResets);
    this.garbage = new GarbageQueue({ delay: this.rules.garbageDelay, cap: this.rules.garbageCap });
    this.frame = 0;
    this.held = new Array(KEYS.length).fill(false);
    this.piece = null;
    this.lastRotation = null;
    this.b2b = -1;
    this.combo = -1;
    this.level = 1;
    this.currentGravity = this.rules.gravity;
    this.score = 0;
    this.over = false;
    this.result = null; // 'finish' | 'topout'
    this.endReason = null;
    this.stats = {
      pieces: 0, lines: 0, keys: 0, attack: 0, sent: 0, cancelled: 0, received: 0,
      tspins: 0, minis: 0, quads: 0, pcs: 0, maxCombo: 0, maxB2b: 0, singles: 0, doubles: 0, triples: 0,
    };
    this.log = []; // every applied event, for replays & server verification
    this.outbox = []; // emitted events (lock, attack, topout...) consumed by UI/server
    this.survivalTimer = 0;
    this.fillQueue();
    this.spawn(this.nextFromQueue());
  }

  // ---------- queue & spawning ----------
  fillQueue() {
    while (this.queue.length < 7) this.queue.push(this.bag.next());
  }
  nextFromQueue() {
    const t = this.queue.shift();
    this.fillQueue();
    return t;
  }
  spawn(type) {
    const { x } = spawnPosition(type, WIDTH);
    let y = BUFFER_HEIGHT - 2;
    const piece = { type, rot: 0, x, y };
    if (collides(this.board, type, 0, x, y)) {
      piece.y -= 1;
      if (collides(this.board, type, 0, x, piece.y)) {
        this.piece = piece;
        return this.topOut('blockout');
      }
    }
    this.piece = piece;
    this.lastRotation = null;
    this.gravity.reset();
    this.lock.reset(piece.y);
    // Pre-charged DAS carries over to the new piece (instant shift with ARR 0)
    if (this.shift.charged && this.handling.arr === 0) this.shift.repeat((dx) => this.move(dx), Infinity);
    if (this.held[KEY.softDrop] && this.handling.sdf >= INSTANT_SDF) this.sonicDrop();
  }

  // ---------- event API ----------
  applyEvent(ev) {
    if (this.over) return;
    switch (ev[1]) {
      case EV.KEYDOWN: return this.keyDown(ev[2]);
      case EV.KEYUP: return this.keyUp(ev[2]);
      case EV.GARBAGE: return this.receiveGarbage(ev[2], ev[3], ev[4]);
    }
  }
  keyDown(k) {
    if (this.over || k < 0 || k >= KEYS.length || this.held[k]) return false;
    this.held[k] = true;
    this.log.push([this.frame, EV.KEYDOWN, k]);
    this.stats.keys++;
    switch (k) {
      case KEY.moveLeft: this.shift.press(-1); this.move(-1); break;
      case KEY.moveRight: this.shift.press(1); this.move(1); break;
      case KEY.softDrop: if (this.handling.sdf >= INSTANT_SDF) this.sonicDrop(); break;
      case KEY.hardDrop: this.hardDrop(); break;
      case KEY.rotateCCW: this.rotate(-1); break;
      case KEY.rotateCW: this.rotate(1); break;
      case KEY.rotate180: this.rotate(2); break;
      case KEY.hold: this.doHold(); break;
    }
    return true;
  }
  keyUp(k) {
    if (k < 0 || k >= KEYS.length || !this.held[k]) return false;
    this.held[k] = false;
    this.log.push([this.frame, EV.KEYUP, k]);
    if (k === KEY.moveLeft) this.shift.release(-1);
    if (k === KEY.moveRight) this.shift.release(1);
    return true;
  }
  receiveGarbage(id, amount, col, internal = false) {
    if (this.over) return;
    amount = Math.max(0, Math.min(30, amount | 0));
    col = Math.max(0, Math.min(WIDTH - 1, col | 0));
    // Self-generated garbage (survival) is reproduced by the seed, so it is not logged.
    if (!internal) this.log.push([this.frame, EV.GARBAGE, id, amount, col]);
    this.garbage.receive({ id, amount, col }, this.frame);
    this.stats.received += amount;
    this.emit({ type: 'garbageIn', amount });
  }

  // ---------- maneuvers ----------
  move(dx) {
    if (!this.piece || this.over) return false;
    if (!tryShift(this.board, this.piece, dx)) return false;
    this.lastRotation = null;
    if (isGrounded(this.board, this.piece)) this.lock.onManeuver();
    this.emit({ type: 'move' });
    return true;
  }
  rotate(dir) {
    if (!this.piece || this.over) return false;
    const r = tryRotate(this.board, this.piece, dir);
    if (!r) return false;
    Object.assign(this.piece, { rot: r.rot, x: r.x, y: r.y });
    this.lastRotation = { kickIndex: r.kickIndex, dir };
    this.lock.onFall(this.piece.y);
    if (isGrounded(this.board, this.piece)) this.lock.onManeuver();
    this.emit({ type: 'rotate', spin: detectTSpin(this.board, this.piece, this.lastRotation) });
    return true;
  }
  sonicDrop() {
    const d = dropDistance(this.board, this.piece);
    if (d > 0) {
      this.piece.y += d;
      this.lastRotation = null;
      this.score += d;
      this.lock.onFall(this.piece.y);
    }
  }
  hardDrop() {
    if (!this.piece || this.over) return;
    const d = dropDistance(this.board, this.piece);
    if (d > 0) this.lastRotation = null;
    this.piece.y += d;
    this.score += 2 * d;
    this.emit({ type: 'hardDrop', distance: d });
    this.lockPiece();
  }
  doHold() {
    if (!this.piece || this.over) return;
    const out = this.hold.swap(this.piece.type);
    if (out === false) return;
    this.emit({ type: 'hold' });
    this.spawn(out || this.nextFromQueue());
  }

  // ---------- frame update ----------
  tick() {
    if (this.over) return;
    const p = this.piece;
    // 1) DAS / ARR
    this.shift.update((dx) => this.move(dx));
    // 2) gravity / soft drop
    let g = this.currentGravity;
    const soft = this.held[KEY.softDrop];
    if (soft) g = Math.max(g, softDropSpeed(this.currentGravity, this.handling.sdf));
    const fallen = this.gravity.apply(this.board, p, g);
    if (fallen > 0) {
      this.lastRotation = null;
      this.lock.onFall(p.y);
      if (soft) this.score += fallen;
    }
    // 3) lock delay
    if (this.lock.update(isGrounded(this.board, p))) this.lockPiece();
    // 4) mode-specific timers
    this.updateModes();
    this.frame++;
    if (!this.over && this.rules.timeLimit && this.frame >= this.rules.timeLimit) this.finish('time');
  }

  updateModes() {
    if (this.over) return;
    const r = this.rules;
    if (r.gravityIncrease) this.currentGravity = Math.min(r.gravityMax, this.currentGravity + r.gravityIncrease);
    if (r.levelMode === 'survival' && r.survival) {
      const s = r.survival;
      const minutes = this.frame / 3600;
      const interval = Math.max(s.minInterval, s.startInterval - s.accel * this.frame / 60);
      this.survivalTimer += 1;
      if (this.survivalTimer >= interval) {
        this.survivalTimer = 0;
        this.receiveGarbage(-1, 1, this.garbageRng.int(WIDTH), true);
      }
      const level = 1 + Math.floor(minutes * 2);
      if (level !== this.level) {
        this.level = level;
        this.currentGravity = Math.min(r.gravityMax, Math.max(r.gravity, gravityForLevel(level)));
        this.emit({ type: 'levelUp', level });
      }
    }
  }

  lockPiece() {
    const p = this.piece;
    const spin = detectTSpin(this.board, p, this.lastRotation);
    const id = PIECE_ID[p.type];
    let allHidden = true;
    for (const [dx, dy] of SHAPES[p.type][p.rot]) {
      this.board.set(p.x + dx, p.y + dy, id);
      if (p.y + dy >= BUFFER_HEIGHT) allHidden = false;
    }
    const clearedRows = this.board.clearLines();
    const lines = clearedRows.length;
    const pc = lines > 0 && this.board.isEmpty();
    const res = evaluateClear({ lines, spin, b2b: this.b2b, combo: this.combo, perfectClear: pc, level: this.level });
    this.b2b = res.b2b;
    this.combo = res.combo;
    this.score += res.score;

    const s = this.stats;
    s.pieces++;
    s.lines += lines;
    s.attack += res.attack;
    if (lines === 1 && spin === 'none') s.singles++;
    if (lines === 2 && spin === 'none') s.doubles++;
    if (lines === 3 && spin === 'none') s.triples++;
    if (lines >= 4) s.quads++;
    if (spin === 'full' && lines > 0) s.tspins++;
    if (spin === 'mini' && lines > 0) s.minis++;
    if (pc) s.pcs++;
    s.maxCombo = Math.max(s.maxCombo, res.combo);
    s.maxB2b = Math.max(s.maxB2b, res.b2b);

    let sent = res.attack;
    let cancelled = 0;
    if (res.attack > 0) {
      const c = this.garbage.cancel(res.attack);
      sent = c.remaining;
      cancelled = c.cancelled;
      s.cancelled += cancelled;
      s.sent += sent;
    }
    if (this.rules.levelMode === 'blitz') {
      const level = Math.min(20, 1 + Math.floor(s.lines / 8));
      if (level !== this.level) {
        this.level = level;
        this.currentGravity = Math.max(this.rules.gravity, gravityForLevel(level));
        this.emit({ type: 'levelUp', level });
      }
    }

    this.emit({
      type: 'lock', piece: { ...p }, lines, spin, name: res.name, attack: res.attack, sent, cancelled,
      b2b: res.b2b, b2bActive: res.b2bActive, combo: res.combo, pc, clearedRows, score: res.score,
    });
    if (sent > 0) this.emit({ type: 'attack', amount: sent, frame: this.frame });

    let garbageTopOut = false;
    if (lines === 0) {
      for (const chunk of this.garbage.take(this.frame)) {
        if (this.board.addGarbage(chunk.amount, chunk.col)) garbageTopOut = true;
        this.emit({ type: 'garbageRise', amount: chunk.amount });
      }
    }
    this.hold.unlock();
    this.piece = null;
    if (garbageTopOut) return this.topOut('garbage');
    if (this.rules.lockOut && allHidden) return this.topOut('lockout');
    if (this.rules.lineGoal && s.lines >= this.rules.lineGoal) return this.finish('lines');
    this.spawn(this.nextFromQueue());
  }

  topOut(reason) {
    this.over = true;
    this.result = 'topout';
    this.endReason = reason;
    this.emit({ type: 'end', result: 'topout', reason });
  }
  finish(reason) {
    this.over = true;
    this.result = 'finish';
    this.endReason = reason;
    this.emit({ type: 'end', result: 'finish', reason });
  }
  // External termination (forfeit, disconnect, server decision)
  forceEnd(result = 'topout', reason = 'forced') {
    if (this.over) return;
    this.over = true;
    this.result = result;
    this.endReason = reason;
    this.emit({ type: 'end', result, reason });
  }

  emit(e) {
    this.outbox.push(e);
  }
  drain() {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }

  // ---------- read-only helpers ----------
  ghostY() {
    if (!this.piece) return 0;
    return this.piece.y + dropDistance(this.board, this.piece);
  }
  getStats() {
    return { ...this.stats, ...computeStats(this.stats, this.frame), score: this.score, frame: this.frame, level: this.level };
  }
  // Compact fingerprint of the state for desync detection (FNV-1a).
  hash() {
    let h = 0x811c9dc5;
    const mix = (v) => {
      h ^= v & 0xff;
      h = Math.imul(h, 0x01000193);
    };
    const c = this.board.cells;
    for (let i = 0; i < c.length; i++) mix(c[i]);
    const p = this.piece;
    if (p) [PIECE_ID[p.type], p.rot, p.x, p.y + 64].forEach(mix);
    mix(this.garbage.total());
    mix(this.combo + 1);
    mix(this.b2b + 1);
    mix(this.stats.pieces);
    mix(this.stats.pieces >> 8);
    return h >>> 0;
  }
}

// Runs a recorded event list through a fresh game up to `untilFrame` (or end).
// Events must be sorted by frame. Used by replays and server verification.
export function simulate({ seed, rules, handling, events, untilFrame = Infinity, maxFrames = 60 * 60 * 30 }) {
  const game = new Game({ seed, rules, handling });
  let i = 0;
  const limit = Math.min(untilFrame, maxFrames);
  while (!game.over && game.frame < limit) {
    while (i < events.length && events[i][0] <= game.frame) game.applyEvent(events[i++]);
    if (game.over) break;
    game.tick();
    game.drain();
  }
  // Events stamped on the final frame were applied before that frame ticked.
  while (!game.over && i < events.length && events[i][0] <= game.frame) game.applyEvent(events[i++]);
  game.drain();
  return game;
}
