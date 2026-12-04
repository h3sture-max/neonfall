// GameView: owns the game screen DOM (board, hold, next, HUD, overlays, opponents)
// and turns game events into visuals + sounds.
import { $, h, clear } from './dom.js';
import { BoardRenderer, PieceBoxRenderer } from '../renderer/renderer.js';
import { Effects } from '../renderer/effects.js';
import { getSettings } from '../utils/storage.js';
import { sfx } from '../utils/audio.js';
import { HEIGHT, VISIBLE_HEIGHT } from '../engine/board.js';
import { Board } from '../engine/board.js';

export const TEAM_COLORS = ['#ff5b6e', '#4f8dff', '#4ef08a', '#ffd23f'];

// Converts a live Game into a render state
export function stateFromGame(game) {
  const p = game.piece;
  const grounded = p && game.lock.timer > 0;
  return {
    cells: game.board.cells,
    piece: game.over ? null : p,
    ghostY: p ? game.ghostY() : null,
    garbage: game.garbage.entries,
    frame: game.frame,
    dead: game.over && game.result === 'topout',
    danger: game.board.stackHeight() > 16 || (game.board.stackHeight() + game.garbage.total() > 18),
    lockRatio: grounded ? Math.min(1, game.lock.timer / game.lock.delay) : 0,
    hold: game.hold.piece,
    holdUsed: game.hold.used,
    next: game.queue,
  };
}

// Converts a network snapshot ({b, p, h, n, g, ...}) into a render state
export function stateFromSnapshot(snap, cache) {
  if (!cache.cells) cache.cells = new Uint8Array(10 * HEIGHT);
  if (snap.b !== undefined && snap.b !== cache.lastBoard) {
    Board.deserializeInto(cache.cells, snap.b);
    cache.lastBoard = snap.b;
  }
  return {
    cells: cache.cells,
    piece: snap.p ? { type: snap.p[0], rot: snap.p[1], x: snap.p[2], y: snap.p[3] } : null,
    ghostY: null,
    garbage: snap.g ? [{ amount: snap.g, ready: 0 }] : [],
    frame: 1,
    dead: !!snap.dead,
    danger: false,
    hold: snap.h || null,
    next: typeof snap.n === 'string' ? snap.n.split('') : snap.n || [],
  };
}

export class OpponentView {
  constructor({ id, name, team = null, duel = false, cell = 12, onClick }) {
    this.id = id;
    this.cache = {};
    this.canvas = h('canvas');
    this.nameEl = h('div.opp-name', team !== null ? h('span.team-dot', { style: { background: TEAM_COLORS[team % 4] } }) : null, name);
    this.statsEl = h('div.opp-stats');
    this.renderer = new BoardRenderer(this.canvas, { cell, buffer: duel ? 2 : 0, bar: true, mini: !duel });
    if (duel) {
      this.holdCanvas = h('canvas');
      this.nextCanvas = h('canvas');
      this.holdR = new PieceBoxRenderer(this.holdCanvas, { cell: Math.round(cell * 0.7), slots: 1 });
      this.nextR = new PieceBoxRenderer(this.nextCanvas, { cell: Math.round(cell * 0.7), slots: 5 });
      this.el = h('div.opp.duel', this.canvas, h('div.opp-side', this.nameEl, h('div.panel-label', 'HOLD'), this.holdCanvas, h('div.panel-label', 'NEXT'), this.nextCanvas, this.statsEl));
    } else {
      this.el = h('div.opp', { onclick: () => onClick?.(id) }, this.nameEl, this.canvas, this.statsEl);
    }
  }
  draw(state) {
    const s = getSettings();
    this.renderer.draw(state, s);
    if (this.holdR) this.holdR.draw([state.hold], s, state.holdUsed);
    if (this.nextR) this.nextR.draw(state.next, s);
  }
  drawSnapshot(snap) {
    this.draw(stateFromSnapshot(snap, this.cache));
  }
  setStats(text) {
    if (this.statsEl.textContent !== text) this.statsEl.textContent = text;
  }
  setDead(dead, label = 'KO') {
    this.el.classList.toggle('dead', dead);
    const tag = this.el.querySelector('.ko-tag');
    if (dead && !tag) this.el.appendChild(h('div.ko-tag', label));
    if (!dead && tag) tag.remove();
  }
  setTargeted(on) {
    this.el.classList.toggle('targeted', on);
  }
  setDisconnected(on) {
    this.el.classList.toggle('disconnected', on);
  }
}

export class GameView {
  constructor() {
    this.root = $('#screen-game');
    this.boardWrap = $('#board-wrap');
    this.overlay = $('#board-overlay');
    this.statsEl = $('#stats-list');
    this.playerCard = $('#player-card');
    this.playerArea = $('#player-area');
    this.oppLeft = $('#opp-left');
    this.oppRight = $('#opp-right');
    this.board = new BoardRenderer($('#board-canvas'), { cell: 28 });
    this.holdR = new PieceBoxRenderer($('#hold-canvas'), { cell: 22, slots: 1 });
    this.nextR = new PieceBoxRenderer($('#next-canvas'), { cell: 22, slots: 5 });
    this.fx = new Effects({ shakeTarget: this.boardWrap, textContainer: $('#action-texts'), getSettings });
    this.opponents = new Map();
    this.hud = null;
    this.lastHud = '';
    this.hasPlayer = true;
    this.lastMoveSound = 0;
    window.addEventListener('resize', () => this.root.classList.contains('active') && this.layout());
  }
  setup({ mode = '', sub = '', hud = null, player = null, opponents = [], hasPlayer = true, retry = false, quit = 'menu' }) {
    $('#game-mode-label').textContent = mode;
    $('#game-sub-label').textContent = sub;
    $('#game-retry').classList.toggle('hidden', !retry);
    $('#replay-bar').classList.add('hidden');
    this.hud = hud;
    this.quitTarget = quit;
    this.lastHud = '';
    this.hasPlayer = hasPlayer;
    this.playerArea.classList.toggle('hidden', !hasPlayer);
    this.root.classList.remove('anim-lose');
    this.boardWrap.classList.remove('anim-win');
    this.fx.reset();
    this.clearOverlay();
    clear(this.playerCard);
    if (player) {
      this.playerCard.append(h('div.pname', player.name));
      if (player.rating) this.playerCard.append(h('div.prating', player.rating));
    }
    this.setOpponents(opponents);
    const s = getSettings();
    this.nextR.setSlots(Math.max(1, Math.min(6, s.game.nextCount)));
    document.body.classList.toggle('no-anim', !s.visual.animations);
    this.layout();
  }
  setOpponents(list, onClick) {
    clear(this.oppLeft);
    clear(this.oppRight);
    this.opponents.clear();
    this.oppList = list;
    this.oppClick = onClick;
    this.layout();
  }
  layout() {
    const availH = Math.max(320, window.innerHeight - 56 - 60 - ($('#replay-bar').classList.contains('hidden') ? 0 : 56));
    const availW = window.innerWidth;
    const list = this.oppList || [];
    const n = list.length;
    let cell = Math.floor(availH / (VISIBLE_HEIGHT + 5));
    if (n >= 1) cell = Math.min(cell, Math.floor((availW * (n === 1 ? 0.5 : 0.42)) / (10 + 9.5)));
    if (!this.hasPlayer) cell = 0;
    cell = this.hasPlayer ? Math.max(14, Math.min(34, cell)) : 0;
    if (cell) {
      this.board.resize(cell);
      this.holdR.cell = Math.round(cell * 0.75);
      this.holdR.setSlots(1);
      this.nextR.cell = Math.round(cell * 0.75);
      this.nextR.setSlots(this.nextR.slots);
      for (const side of $$side()) side.style.width = `${Math.round(cell * 4.6)}px`;
    }
    // opponents
    clear(this.oppLeft);
    clear(this.oppRight);
    this.opponents.clear();
    if (!n) return;
    const duel = n === 1 && this.hasPlayer;
    let oppCell;
    if (duel) oppCell = Math.max(12, Math.floor(cell * 0.82));
    else {
      const perSide = Math.ceil(n / (this.hasPlayer ? 2 : 1));
      const cols = perSide > 4 ? 3 : perSide > 1 ? 2 : 1;
      const rows = Math.ceil(perSide / cols);
      const sideW = this.hasPlayer ? (availW - cell * 20) / 2 - 30 : availW - 60;
      oppCell = Math.floor(Math.min((availH - rows * 40) / rows / 20.5, sideW / cols / 11.2));
      oppCell = Math.max(5, Math.min(this.hasPlayer ? 18 : 26, oppCell));
      this.oppLeft.className = `opponents cols-${cols}`;
      this.oppRight.className = `opponents cols-${cols}`;
    }
    list.forEach((o, i) => {
      const v = new OpponentView({ ...o, duel, cell: oppCell, onClick: this.oppClick });
      this.opponents.set(o.id, v);
      const target = duel || !this.hasPlayer ? this.oppRight : i % 2 === 0 ? this.oppRight : this.oppLeft;
      target.appendChild(v.el);
    });
    if (!this.hasPlayer && n > 1) {
      this.oppRight.className = `opponents cols-${Math.min(5, Math.ceil(Math.sqrt(n * 1.6)))}`;
    }
    this.onLayout?.();
  }
  render(game) {
    if (!this.hasPlayer || !game) return;
    const s = getSettings();
    const st = stateFromGame(game);
    this.board.draw(st, s, this.fx);
    this.holdR.draw([st.hold], s, st.holdUsed);
    this.nextR.draw(st.next, s);
    this.renderHud(game);
  }
  renderHud(game) {
    const rows = [];
    if (this.hud) rows.push(...this.hud(game));
    const st = game.getStats();
    rows.push(['APM', st.apm.toFixed(1)], ['PPS', st.pps.toFixed(2)], ['KPP', st.kpp.toFixed(2)]);
    const key = rows.map((r) => r.join(':')).join('|');
    if (key === this.lastHud) return;
    this.lastHud = key;
    clear(this.statsEl);
    rows.forEach(([k, v], i) => this.statsEl.append(h('div', { class: i === 0 ? 'primary' : '' }, h('dt', k), h('dd', String(v)))));
  }
  onGameEvent(e, game) {
    this.fx.handle(e, this.board, game);
    switch (e.type) {
      case 'move': {
        const now = performance.now();
        if (now - this.lastMoveSound > 25) sfx.move();
        this.lastMoveSound = now;
        break;
      }
      case 'rotate': (e.spin !== 'none' ? sfx.spinRotate : sfx.rotate)(); break;
      case 'hold': sfx.hold(); break;
      case 'hardDrop': sfx.hardDrop(); this.justHardDropped = true; break;
      case 'lock':
        if (e.pc) sfx.pc();
        else if (e.spin !== 'none' && e.lines) sfx.tspin();
        else if (e.lines >= 4) sfx.quad();
        else if (e.lines) sfx.clear(e.lines, Math.max(0, e.combo));
        else if (!this.justHardDropped) sfx.softLock();
        if (e.b2bActive) sfx.b2b();
        this.justHardDropped = false;
        break;
      case 'attack': sfx.attack(); break;
      case 'garbageRise': sfx.garbage(); break;
      case 'end': if (e.result === 'topout') this.root.classList.add('anim-lose'); break;
    }
  }
  showCountdown(n) {
    this.clearOverlay();
    if (n > 0) this.overlay.append(h('div.countdown', String(n)));
    else {
      const go = h('div.countdown', 'GO!');
      this.overlay.append(go);
      setTimeout(() => go.remove(), 700);
    }
  }
  showPause(on, { onResume, onRetry, onQuit } = this.pauseHandlers || {}) {
    this.clearOverlay();
    if (!on) return;
    this.overlay.append(h('div.overlay-panel', h('h2', 'PAUSED'),
      h('div.btns',
        h('button.btn.btn-primary', { onclick: () => onResume?.() }, '계속하기 (Esc)'),
        onRetry && h('button.btn', { onclick: () => onRetry() }, '다시 시작 (R)'),
        h('button.btn', { onclick: () => onQuit?.() }, '메뉴로'))));
  }
  showPanel({ title, big = null, stats = [], buttons = [], kind = '' }) {
    this.clearOverlay();
    const panel = h('div.overlay-panel', { class: `overlay-panel ${kind}` }, h('h2', title));
    if (big !== null) panel.append(h('div.big', big));
    if (stats.length) panel.append(h('dl', stats.map(([k, v]) => [h('dt', k), h('dd', String(v))])));
    if (buttons.length) panel.append(h('div.btns', buttons.map((b) => h('button.btn', { class: b.primary ? 'btn btn-primary' : 'btn', onclick: b.onClick }, b.label))));
    this.overlay.append(panel);
    return panel;
  }
  clearOverlay() {
    clear(this.overlay);
  }
  celebrate() {
    this.boardWrap.classList.add('anim-win');
  }
}

function $$side() {
  return document.querySelectorAll('#player-area .side');
}

export const gameView = new GameView();
