// Incoming garbage queue: attacks received wait here, can be cancelled by
// the player's own attacks, and enter the board when a piece locks without clearing lines.

export class GarbageQueue {
  constructor({ delay = 20, cap = 8 } = {}) {
    this.delay = delay; // frames before received garbage becomes "ready"
    this.cap = cap; // max lines that can enter the board per piece
    this.entries = []; // {id, amount, col, ready}
  }
  receive({ id, amount, col }, frame) {
    if (amount <= 0) return;
    this.entries.push({ id, amount, col, ready: frame + this.delay });
  }
  total() {
    let t = 0;
    for (const e of this.entries) t += e.amount;
    return t;
  }
  // Uses outgoing attack to cancel incoming garbage (oldest first).
  // Returns { remaining, cancelled }.
  cancel(attack) {
    let remaining = attack;
    let cancelled = 0;
    while (remaining > 0 && this.entries.length) {
      const e = this.entries[0];
      const n = Math.min(e.amount, remaining);
      e.amount -= n;
      remaining -= n;
      cancelled += n;
      if (e.amount === 0) this.entries.shift();
    }
    return { remaining, cancelled };
  }
  // Removes up to `cap` ready lines from the queue. Returns [{amount, col}] chunks.
  take(frame) {
    let budget = this.cap;
    const out = [];
    while (budget > 0 && this.entries.length && this.entries[0].ready <= frame) {
      const e = this.entries[0];
      const n = Math.min(e.amount, budget);
      out.push({ amount: n, col: e.col, id: e.id });
      e.amount -= n;
      budget -= n;
      if (e.amount === 0) this.entries.shift();
    }
    return out;
  }
}
