// Visual feedback: line-clear flashes, lock flashes, particles, screen shake,
// floating action text (T-SPIN DOUBLE, B2B, COMBO...) and big banners.
import { Particles } from './particles.js';
import { SHAPES } from '../engine/pieces.js';
import { WIDTH } from '../engine/board.js';

export class Effects {
  constructor({ shakeTarget, textContainer, getSettings }) {
    this.shakeTarget = shakeTarget;
    this.textContainer = textContainer;
    this.getSettings = getSettings;
    this.particles = new Particles();
    this.flashes = []; // {rows:[y], t}
    this.lockFlash = null; // {cells:[[x,y]], t}
    this.shake = { x: 0, y: 0, vx: 0, vy: 0 };
  }
  get on() {
    return this.getSettings().visual.effects;
  }
  // Called for every event emitted by the game
  handle(e, renderer, game) {
    const s = this.getSettings().visual;
    if (e.type === 'lock') {
      if (s.animations) this.lockFlash = { cells: SHAPES[e.piece.type][e.piece.rot].map(([dx, dy]) => [e.piece.x + dx, e.piece.y + dy]), t: 8 };
      if (e.lines > 0 && s.animations) this.flashes.push({ rows: e.clearedRows, t: 14 });
      if (e.lines > 0 && s.particles && renderer) {
        const color = s.colors[e.piece.type];
        for (const row of e.clearedRows) {
          const py = renderer.rowY(row) + renderer.cell / 2;
          for (let x = 0; x < WIDTH; x += 2) renderer && this.particles.emit(renderer.colX(x) + renderer.cell, py, x % 4 ? '#ffffff' : color, 2, { speed: 3 + e.lines, life: 35 });
        }
      }
      this.actionText(e, game);
    } else if (e.type === 'hardDrop') {
      if (s.shake && e.distance > 2) this.kick(0, 2.5);
    } else if (e.type === 'garbageRise') {
      if (s.shake) this.kick(0, -3 - Math.min(e.amount, 8));
    } else if (e.type === 'levelUp') {
      this.popText(`LEVEL ${e.level}`, 'level');
    }
  }
  actionText(e, game) {
    if (e.spin !== 'none' || e.lines >= 4) this.popText(e.name, e.spin !== 'none' ? 'spin' : 'quad');
    else if (e.lines > 0) this.popText(e.name, 'clear');
    if (e.b2bActive && e.b2b > 0) this.popText(`B2B ×${e.b2b}`, 'b2b');
    if (e.combo >= 1) this.popText(`${e.combo} COMBO`, 'combo');
    if (e.pc) this.banner('ALL CLEAR', 'pc');
    if (e.sent > 0 && this.on) this.popText(`+${e.sent}`, 'attack');
  }
  popText(text, kind) {
    if (!this.textContainer) return;
    const el = document.createElement('div');
    el.className = `action-text action-${kind}`;
    el.textContent = text;
    this.textContainer.appendChild(el);
    while (this.textContainer.children.length > 6) this.textContainer.firstChild.remove();
    setTimeout(() => el.remove(), 1600);
  }
  banner(text, kind) {
    const host = this.shakeTarget;
    if (!host) return;
    const el = document.createElement('div');
    el.className = `board-banner banner-${kind}`;
    el.textContent = text;
    host.appendChild(el);
    setTimeout(() => el.remove(), 2000);
  }
  kick(x, y) {
    this.shake.vx += x;
    this.shake.vy += y;
  }
  update() {
    this.particles.update();
    for (let i = this.flashes.length - 1; i >= 0; i--) if (--this.flashes[i].t <= 0) this.flashes.splice(i, 1);
    if (this.lockFlash && --this.lockFlash.t <= 0) this.lockFlash = null;
    // spring-damped screen shake
    const s = this.shake;
    s.vx += -s.x * 0.3;
    s.vy += -s.y * 0.3;
    s.vx *= 0.7;
    s.vy *= 0.7;
    s.x += s.vx;
    s.y += s.vy;
    if (this.shakeTarget) {
      if (Math.abs(s.x) + Math.abs(s.y) < 0.05) {
        s.x = s.y = 0;
        this.shakeTarget.style.transform = '';
      } else this.shakeTarget.style.transform = `translate(${s.x.toFixed(2)}px, ${s.y.toFixed(2)}px)`;
    }
  }
  drawOnBoard(ctx, r) {
    for (const f of this.flashes) {
      ctx.fillStyle = `rgba(255,255,255,${(f.t / 14) * 0.7})`;
      for (const row of f.rows) {
        const h = r.cell * (f.t / 14);
        ctx.fillRect(r.fieldX, r.rowY(row) + (r.cell - h) / 2, WIDTH * r.cell, h);
      }
    }
    if (this.lockFlash) {
      ctx.fillStyle = `rgba(255,255,255,${(this.lockFlash.t / 8) * 0.45})`;
      for (const [x, y] of this.lockFlash.cells) ctx.fillRect(r.colX(x), r.rowY(y), r.cell, r.cell);
    }
    this.particles.draw(ctx);
  }
  reset() {
    this.particles.clear();
    this.flashes.length = 0;
    this.lockFlash = null;
    if (this.textContainer) this.textContainer.textContent = '';
  }
}
