// GameSession: runs a Game in real time (fixed 60 Hz timestep anchored to the
// wall clock), forwards keyboard input, and drives rendering, effects and sound.
import { FPS } from '../engine/gameState.js';
import { input } from './input.js';
import { sfx } from '../utils/audio.js';

const FRAME_MS = 1000 / FPS;

export class GameSession {
  /**
   * @param {object} o
   * @param {import('../engine/gameState.js').Game} o.game
   * @param {object} o.view - GameView
   * @param {boolean} [o.controllable=true]
   * @param {boolean} [o.pausable=true]
   * @param {(events:any[])=>void} [o.onEvents]
   * @param {(ev:any[])=>void} [o.onInput] - called with each logged input event
   * @param {()=>void} [o.onFrame] - after each simulated frame
   * @param {(game)=>void} [o.onEnd]
   * @param {()=>void} [o.onRetry]
   * @param {()=>void} [o.onPauseMenu]
   */
  constructor(o) {
    Object.assign(this, { controllable: true, pausable: true }, o);
    this.running = false;
    this.paused = false;
    this.ended = false;
    this.raf = 0;
    this.loop = this.loop.bind(this);
  }
  // Starts after a 3-2-1 countdown (ms) ; startAt lets multiplayer clients share a start time
  start({ countdown = 3, startAt = null } = {}) {
    const now = performance.now();
    this.startTime = startAt ?? now + countdown * 1000;
    this.running = true;
    this.lastCount = null;
    if (this.controllable) {
      input.attach({
        onAction: (k, down) => this.handleAction(k, down),
        onMeta: (m) => {
          if (m === 'pause' && this.pausable) this.togglePause();
          if (m === 'pause' && !this.pausable) this.onPauseMenu?.();
          if (m === 'retry' && this.onRetry) this.onRetry();
        },
      });
    }
    this.view.render(this.game);
    this.raf = requestAnimationFrame(this.loop);
  }
  get countingDown() {
    return performance.now() < this.startTime;
  }
  handleAction(k, down) {
    if (!this.running || this.paused || this.ended) return;
    const game = this.game;
    if (this.countingDown) {
      // During the countdown only movement/soft-drop may be pressed (applied at frame 0)
      if (down && k > 2) return;
      if (!(down ? game.keyDown(k) : game.keyUp(k))) return;
    } else {
      this.catchUp();
      const ok = down ? game.keyDown(k) : game.keyUp(k);
      if (!ok) return;
    }
    this.onInput?.(game.log[game.log.length - 1]);
    this.flush();
    this.view.render(game);
  }
  // Simulate all frames up to "now" (keeps the game locked to real time)
  catchUp() {
    if (this.paused || this.ended) return;
    const target = Math.min(Math.floor((performance.now() - this.startTime) / FRAME_MS), this.game.frame + 60 * 60);
    let steps = 0;
    while (this.game.frame < target && !this.game.over) {
      this.game.tick();
      this.flush();
      this.onFrame?.();
      steps++;
    }
    return steps;
  }
  loop() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (now < this.startTime) {
      const n = Math.ceil((this.startTime - now) / 1000);
      if (n !== this.lastCount) {
        this.lastCount = n;
        this.view.showCountdown(n);
        sfx.countdown(n);
      }
    } else if (this.lastCount !== 0 && this.lastCount !== null) {
      this.lastCount = 0;
      this.view.showCountdown(0);
      sfx.countdown(0);
    }
    if (!this.paused && !this.countingDown) this.catchUp();
    this.view.fx?.update();
    this.view.render(this.game);
    if (this.game.over && !this.ended) this.end();
  }
  flush() {
    const events = this.game.drain();
    if (!events.length) return;
    for (const e of events) this.view.onGameEvent(e, this.game);
    this.onEvents?.(events);
  }
  togglePause() {
    if (this.ended || this.countingDown) return;
    if (this.paused) this.resume();
    else this.pause();
  }
  pause() {
    if (!this.pausable || this.paused || this.ended) return;
    this.catchUp();
    // release held keys so nothing auto-repeats after resuming
    input.releaseAll();
    this.paused = true;
    this.pausedAt = performance.now();
    this.view.showPause(true);
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    // shift the timeline so no frames are "owed" for the paused duration (+ short countdown)
    const resumeDelay = 1000;
    this.startTime += performance.now() - this.pausedAt + resumeDelay;
    this.lastCount = null;
    this.view.showPause(false);
  }
  end() {
    this.ended = true;
    input.detach();
    this.view.render(this.game);
    this.onEnd?.(this.game);
  }
  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    input.detach();
  }
}
