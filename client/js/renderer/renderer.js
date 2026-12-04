// Canvas renderer. Reads game state and draws it; never mutates the game.
import { SHAPES, ID_PIECE, BOX_SIZE } from '../engine/pieces.js';
import { WIDTH, HEIGHT, VISIBLE_HEIGHT } from '../engine/board.js';

const spriteCache = new Map();

// Pre-renders one block of a given color/size to an offscreen canvas (fast drawImage later).
function blockSprite(color, size, dpr) {
  const key = `${color}|${size}|${dpr}`;
  let c = spriteCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const px = Math.max(1, Math.round(size * dpr));
  c.width = c.height = px;
  const g = c.getContext('2d');
  const s = px;
  const grad = g.createLinearGradient(0, 0, s, s);
  grad.addColorStop(0, shade(color, 0.18));
  grad.addColorStop(1, shade(color, -0.12));
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  const b = Math.max(1, Math.round(s * 0.12));
  g.fillStyle = 'rgba(255,255,255,0.28)';
  g.fillRect(0, 0, s, b);
  g.fillRect(0, 0, b, s);
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.fillRect(0, s - b, s, b);
  g.fillRect(s - b, 0, b, s);
  spriteCache.set(key, c);
  if (spriteCache.size > 400) spriteCache.delete(spriteCache.keys().next().value);
  return c;
}

export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt))));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

function setupCanvas(canvas, w, h) {
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  return { ctx, dpr };
}

export class BoardRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{cell:number, buffer?:number, bar?:boolean, mini?:boolean}} opts
   */
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.opts = { buffer: 3, bar: true, mini: false, ...opts };
    this.resize(this.opts.cell);
  }
  resize(cell) {
    this.cell = cell;
    this.barW = this.opts.bar ? Math.max(6, Math.round(cell * 0.4)) : 0;
    this.gap = this.opts.bar ? Math.max(2, Math.round(cell * 0.12)) : 0;
    this.fieldX = this.barW + this.gap;
    this.fieldY = this.opts.buffer * cell;
    this.width = this.fieldX + WIDTH * cell;
    this.height = this.fieldY + VISIBLE_HEIGHT * cell;
    const { ctx, dpr } = setupCanvas(this.canvas, this.width, this.height);
    this.ctx = ctx;
    this.dpr = dpr;
  }
  // Board row y (0..HEIGHT) -> canvas pixel y
  rowY(y) {
    return this.fieldY + (y - (HEIGHT - VISIBLE_HEIGHT)) * this.cell;
  }
  colX(x) {
    return this.fieldX + x * this.cell;
  }
  drawCell(x, y, color, alpha = 1) {
    const py = this.rowY(y);
    if (py + this.cell <= 0) return;
    const ctx = this.ctx;
    if (alpha !== 1) ctx.globalAlpha = alpha;
    ctx.drawImage(blockSprite(color, this.cell, this.dpr), this.colX(x), py, this.cell, this.cell);
    if (alpha !== 1) ctx.globalAlpha = 1;
  }
  /**
   * state: { cells:Uint8Array, piece, ghostY, garbage:[{amount, ready}], frame, dead }
   */
  draw(state, settings, fx = null) {
    const { ctx, cell } = this;
    const colors = settings.visual.colors;
    ctx.clearRect(0, 0, this.width, this.height);
    // field background
    ctx.fillStyle = 'rgba(5,7,13,0.86)';
    ctx.fillRect(this.fieldX, this.fieldY, WIDTH * cell, VISIBLE_HEIGHT * cell);
    if (settings.game.grid && !this.opts.mini) {
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < WIDTH; x++) {
        ctx.moveTo(this.colX(x) + 0.5, this.fieldY);
        ctx.lineTo(this.colX(x) + 0.5, this.height);
      }
      for (let y = 1; y < VISIBLE_HEIGHT; y++) {
        ctx.moveTo(this.fieldX, this.fieldY + y * cell + 0.5);
        ctx.lineTo(this.fieldX + WIDTH * cell, this.fieldY + y * cell + 0.5);
      }
      ctx.stroke();
    }
    // locked cells
    const cells = state.cells;
    const top = HEIGHT - VISIBLE_HEIGHT - this.opts.buffer;
    for (let y = Math.max(0, top); y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const v = cells[y * WIDTH + x];
        if (v) this.drawCell(x, y, state.dead ? '#3a3f4d' : colors[ID_PIECE[v]], y < HEIGHT - VISIBLE_HEIGHT ? 0.55 : 1);
      }
    }
    // ghost + active piece
    const p = state.piece;
    if (p && !state.dead) {
      const color = colors[p.type];
      const shape = SHAPES[p.type][p.rot];
      if (settings.game.ghost && state.ghostY != null && state.ghostY !== p.y) {
        ctx.globalAlpha = 0.28;
        for (const [dx, dy] of shape) {
          const gx = this.colX(p.x + dx), gy = this.rowY(state.ghostY + dy);
          ctx.fillStyle = color;
          ctx.fillRect(gx + 1, gy + 1, cell - 2, cell - 2);
        }
        ctx.globalAlpha = 1;
      }
      // lock-delay fade: piece dims slightly as lock approaches
      const lockAlpha = state.lockRatio ? 1 - state.lockRatio * 0.35 : 1;
      for (const [dx, dy] of shape) this.drawCell(p.x + dx, p.y + dy, color, lockAlpha);
    }
    // border
    ctx.strokeStyle = state.danger ? 'rgba(255,70,90,0.9)' : 'rgba(150,170,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(this.fieldX - 1, this.fieldY - 1, WIDTH * cell + 2, VISIBLE_HEIGHT * cell + 2);
    if (state.dead) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(this.fieldX, this.fieldY, WIDTH * cell, VISIBLE_HEIGHT * cell);
    }
    if (this.opts.bar) this.drawGarbageBar(state.garbage || [], state.frame || 0);
    if (fx) fx.drawOnBoard(ctx, this);
  }
  drawGarbageBar(entries, frame) {
    const { ctx, cell } = this;
    const h = VISIBLE_HEIGHT * cell;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, this.fieldY, this.barW, h);
    let y = this.fieldY + h;
    for (const e of entries) {
      const eh = Math.min(e.amount * cell, y - this.fieldY);
      if (eh <= 0) break;
      const ready = e.ready <= frame;
      ctx.fillStyle = ready ? '#ff3b55' : '#ffb03b';
      ctx.fillRect(0, y - eh, this.barW, eh - 1);
      y -= eh;
    }
  }
}

// Draws a piece centered inside a box (for hold & next queue)
export function drawMiniPiece(ctx, type, cx, cy, cell, color, dpr, alpha = 1) {
  const shape = SHAPES[type][0];
  let minX = 9, maxX = -9, minY = 9, maxY = -9;
  for (const [x, y] of shape) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const w = (maxX - minX + 1) * cell, h = (maxY - minY + 1) * cell;
  const ox = cx - w / 2 - minX * cell, oy = cy - h / 2 - minY * cell;
  ctx.globalAlpha = alpha;
  for (const [x, y] of shape) ctx.drawImage(blockSprite(color, cell, dpr), ox + x * cell, oy + y * cell, cell, cell);
  ctx.globalAlpha = 1;
}

export class PieceBoxRenderer {
  constructor(canvas, { cell, slots = 1 }) {
    this.canvas = canvas;
    this.cell = cell;
    this.setSlots(slots);
  }
  setSlots(slots) {
    this.slots = slots;
    this.slotH = this.cell * 3;
    this.w = this.cell * 4.6;
    this.h = Math.max(this.slotH * slots, this.slotH);
    const { ctx, dpr } = setupCanvas(this.canvas, this.w, this.h);
    this.ctx = ctx;
    this.dpr = dpr;
  }
  draw(types, settings, dim = false) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    types.slice(0, this.slots).forEach((t, i) => {
      if (!t) return;
      const c = i === 0 ? this.cell : this.cell * 0.85;
      drawMiniPiece(ctx, t, this.w / 2, i * this.slotH + this.slotH / 2, c, dim ? '#4a4f5c' : settings.visual.colors[t], this.dpr);
    });
  }
}

export { BOX_SIZE };
