// Hold: swap the current piece into the hold slot, once per piece.
export class Hold {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.piece = null;
    this.used = false;
  }
  // Returns the type that should become active (null = take next from queue), or false if not allowed.
  swap(current) {
    if (!this.enabled || this.used) return false;
    const out = this.piece;
    this.piece = current;
    this.used = true;
    return out;
  }
  unlock() {
    this.used = false;
  }
}
