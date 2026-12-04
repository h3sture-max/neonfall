// Lock Delay: once a piece touches the ground it has `delay` frames before it locks.
// Moving/rotating resets the timer, but only `maxResets` times (prevents infinite stalling).
// Reaching a new lowest row restores the reset budget.
export class LockDelay {
  constructor(delay = 30, maxResets = 15) {
    this.delay = delay;
    this.maxResets = maxResets;
    this.reset(0);
  }
  reset(spawnY) {
    this.timer = 0;
    this.resets = 0;
    this.lowestY = spawnY;
  }
  onFall(y) {
    if (y > this.lowestY) {
      this.lowestY = y;
      this.resets = 0;
      this.timer = 0;
    }
  }
  // Called after a successful move/rotation
  onManeuver() {
    if (this.resets < this.maxResets) {
      this.timer = 0;
      this.resets++;
    }
  }
  // Called every frame; returns true when the piece must lock.
  update(grounded) {
    if (!grounded) return false;
    // Reset budget exhausted: lock as soon as the piece touches the ground.
    if (this.resets >= this.maxResets) return true;
    this.timer += 1;
    return this.timer >= this.delay;
  }
}
