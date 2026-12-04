// Server-side validation of everything a client sends during a game.
// The client only ever sends *inputs*; results are computed by the server simulation,
// so these checks focus on malformed data, impossible timing and inhuman input rates.
import { EV, KEYS } from '../client/js/engine/gameState.js';

export const LIMITS = {
  maxBatchSpan: 60 * 30, // a single batch may cover at most 30 s
  maxEventsPerBatch: 800,
  maxEventsPerFrame: 24,
  aheadTolerance: 45, // frames a client may run ahead of the server clock (clock skew/jitter)
  maxKeysPerSecond: 40, // sustained key presses per second (humans top out around 20)
  lagForfeitMs: 20_000, // connected but not sending inputs for this long => forfeit
  maxDisconnectMs: 30_000, // total disconnected time allowed per game
  garbageGrace: 120, // frames a client has to acknowledge incoming garbage
};

const isInt = (v) => Number.isInteger(v);

/**
 * Structural validation of an input batch. Returns null if OK, or an error string.
 * @param {{seq:number, frame:number, events:any[], hash?:number}} batch
 * @param {number} currentFrame - server simulation frame for this player
 */
export function validateBatch(batch, currentFrame) {
  if (!batch || typeof batch !== 'object') return 'bad_batch';
  const { seq, frame, events, hash } = batch;
  if (!isInt(seq) || seq < 0) return 'bad_seq';
  if (!isInt(frame) || frame < currentFrame) return 'bad_frame';
  if (frame - currentFrame > LIMITS.maxBatchSpan) return 'span_too_large';
  if (!Array.isArray(events) || events.length > LIMITS.maxEventsPerBatch) return 'bad_events';
  if (hash !== undefined && hash !== null && !(isInt(hash) && hash >= 0 && hash <= 0xffffffff)) return 'bad_hash';
  return validateEvents(events, currentFrame, frame);
}

/** Validates an event list whose frames must lie in [from, to). */
export function validateEvents(events, from, to) {
  if (!Array.isArray(events)) return 'bad_events';
  const currentFrame = from;
  const frame = to;
  let last = currentFrame;
  let perFrame = 0;
  for (const ev of events) {
    if (!Array.isArray(ev) || ev.length < 3 || ev.length > 5) return 'bad_event';
    const [f, type, a] = ev;
    if (!isInt(f) || f < currentFrame || f >= frame) return 'event_frame_out_of_range';
    if (f < last) return 'events_unsorted';
    perFrame = f === last ? perFrame + 1 : 1;
    if (perFrame > LIMITS.maxEventsPerFrame) return 'too_many_events_in_frame';
    last = f;
    if (type === EV.KEYDOWN || type === EV.KEYUP) {
      if (!isInt(a) || a < 0 || a >= KEYS.length) return 'bad_key';
    } else if (type === EV.GARBAGE) {
      if (!isInt(a)) return 'bad_garbage_id';
    } else return 'bad_event_type';
  }
  return null;
}

// Sliding-window key rate check (per player). Returns true if the rate is plausible.
export class KeyRateMonitor {
  constructor(windowFrames = 120) {
    this.windowFrames = windowFrames;
    this.frames = [];
  }
  add(events) {
    for (const ev of events) if (ev[1] === EV.KEYDOWN) this.frames.push(ev[0]);
    const last = this.frames.length ? this.frames[this.frames.length - 1] : 0;
    while (this.frames.length && this.frames[0] < last - this.windowFrames) this.frames.shift();
    const perSecond = this.frames.length / (this.windowFrames / 60);
    return perSecond <= LIMITS.maxKeysPerSecond;
  }
}

// Token bucket rate limiter for socket events (per socket, per event group)
export class RateLimiter {
  constructor(ratePerSec, burst) {
    this.rate = ratePerSec;
    this.burst = burst;
    this.tokens = burst;
    this.last = Date.now();
  }
  take(n = 1) {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

// Plain-text sanitation for names / chat: strip control chars, collapse whitespace, cap length.
export function cleanText(s, max = 200) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
