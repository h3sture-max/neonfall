// Lightweight particle system drawn on the board canvas.
export class Particles {
  constructor(max = 400) {
    this.max = max;
    this.list = [];
  }
  emit(x, y, color, count, { speed = 3, spread = Math.PI * 2, angle = -Math.PI / 2, life = 40, size = 3, gravity = 0.12 } = {}) {
    for (let i = 0; i < count; i++) {
      if (this.list.length >= this.max) this.list.shift();
      const a = angle + (Math.random() - 0.5) * spread;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.list.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color, size: size * (0.5 + Math.random()), gravity });
    }
  }
  update() {
    const l = this.list;
    for (let i = l.length - 1; i >= 0; i--) {
      const p = l[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.vx *= 0.98;
      if (--p.life <= 0) l.splice(i, 1);
    }
  }
  draw(ctx) {
    for (const p of this.list) {
      ctx.globalAlpha = p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }
  clear() {
    this.list.length = 0;
  }
}
