// Replay viewer. Replays store only inputs + garbage events (input-based replays),
// so they are tiny; playback re-simulates them with the same deterministic engine.
// Seeking backwards = re-simulate from frame 0 (fast: thousands of frames per ms).
import { $, h, clear, toast } from './dom.js';
import { go } from './router.js';
import { gameView, stateFromGame } from './gameView.js';
import { Game } from '../engine/gameState.js';
import { formatTime } from '../modes/index.js';
import { api } from '../net/api.js';

let pending = null;
let viewer = null;

export function openReplay(data) {
  pending = data;
  go('game', 'replay');
}

export async function openServerReplay(id) {
  try {
    const r = await api.get(`/api/replays/${encodeURIComponent(id)}`);
    openReplay(r.replay);
  } catch (e) {
    toast(`리플레이를 불러올 수 없습니다: ${e.message}`, { type: 'error' });
  }
}

class ReplayViewer {
  constructor(data) {
    this.data = data;
    this.players = data.players.map((p) => ({ ...p, events: p.events.slice().sort((a, b) => a[0] - b[0]) }));
    this.endFrame = Math.max(...this.players.map((p) => p.endFrame));
    this.pov = 0;
    this.speed = 1;
    this.playing = true;
    this.frame = 0;
    this.raf = 0;
    this.loop = this.loop.bind(this);
    this.reset();
  }
  reset() {
    this.sims = this.players.map((p) => ({ game: new Game({ seed: p.seed, rules: p.rules, handling: p.handling }), i: 0, p }));
    this.frame = 0;
  }
  setupView() {
    const me = this.players[this.pov];
    const others = this.players.map((p, i) => ({ id: i, name: p.name, team: p.team ?? null })).filter((o) => o.id !== this.pov);
    gameView.setup({ mode: this.data.title || 'REPLAY', sub: me.name, player: { name: me.name }, opponents: [], quit: this.data.returnTo || (this.data.mode && this.data.mode !== 'versus' ? 'solo' : 'profile') });
    $('#replay-bar').classList.remove('hidden');
    gameView.setOpponents(others, (id) => this.setPov(id));
    gameView.layout();
    const sel = $('#rp-player');
    clear(sel);
    this.players.forEach((p, i) => sel.append(h('option', { value: i, selected: i === this.pov }, p.name)));
    sel.classList.toggle('hidden', this.players.length < 2);
    $('#rp-seek').max = this.endFrame;
  }
  setPov(i) {
    this.pov = Number(i);
    this.setupView();
  }
  // advance every simulation to frame `target`; `fx` = feed events to visuals/sound
  advanceTo(target, fx) {
    target = Math.min(target, this.endFrame);
    for (const s of this.sims) {
      const g = s.game;
      const until = Math.min(target, s.p.endFrame);
      while (g.frame < until && !g.over) {
        while (s.i < s.p.events.length && s.p.events[s.i][0] <= g.frame) g.applyEvent(s.p.events[s.i++]);
        if (g.over) break;
        g.tick();
        const evs = g.drain();
        if (fx && s === this.sims[this.pov]) for (const e of evs) gameView.onGameEvent(e, g);
      }
      if (until >= s.p.endFrame && !g.over) {
        while (s.i < s.p.events.length && s.p.events[s.i][0] <= g.frame) g.applyEvent(s.p.events[s.i++]);
        const evs = g.drain();
        if (fx && s === this.sims[this.pov]) for (const e of evs) gameView.onGameEvent(e, g);
      }
    }
    this.frame = target;
  }
  seek(frame) {
    frame = Math.max(0, Math.min(this.endFrame, Math.round(frame)));
    if (frame < this.frame) {
      this.reset();
      gameView.fx.reset();
    }
    this.advanceTo(frame, false);
    this.draw();
  }
  start() {
    this.setupView();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }
  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(100, now - this.last);
    this.last = now;
    if (this.playing && this.frame < this.endFrame) {
      this.exact = (this.exact ?? this.frame) + (dt / 1000) * 60 * this.speed;
      this.advanceTo(Math.floor(this.exact), this.speed <= 2);
      if (this.frame >= this.endFrame) this.setPlaying(false);
    }
    gameView.fx.update();
    this.draw();
  }
  draw() {
    const main = this.sims[this.pov].game;
    gameView.render(main);
    for (const [id, view] of gameView.opponents) {
      const g = this.sims[id].game;
      view.draw(stateFromGame(g));
      view.setDead(g.over && g.result === 'topout');
      const st = g.getStats();
      view.setStats(`${st.apm.toFixed(0)} APM · ${st.pps.toFixed(2)} PPS`);
    }
    $('#rp-seek').value = this.frame;
    $('#rp-time').textContent = `${formatTime(this.frame).slice(0, -4)} / ${formatTime(this.endFrame).slice(0, -4)}`;
  }
  setPlaying(on) {
    if (on && this.frame >= this.endFrame) this.seek(0);
    this.playing = on;
    this.exact = this.frame;
    $('#rp-toggle').textContent = on ? '❚❚' : '▶';
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    $('#replay-bar').classList.add('hidden');
  }
}

export function initReplayControls() {
  $('#replay-bar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rp]');
    if (!b || !viewer) return;
    const a = b.dataset.rp;
    if (a === 'toggle') viewer.setPlaying(!viewer.playing);
    if (a === 'restart') { viewer.seek(0); viewer.setPlaying(true); }
    if (a === 'back') { viewer.seek(viewer.frame - 300); viewer.exact = viewer.frame; }
    if (a === 'fwd') { viewer.seek(viewer.frame + 300); viewer.exact = viewer.frame; }
  });
  $('#rp-speed').addEventListener('change', (e) => viewer && (viewer.speed = Number(e.target.value)));
  $('#rp-seek').addEventListener('input', (e) => { if (viewer) { viewer.seek(Number(e.target.value)); viewer.exact = viewer.frame; } });
  $('#rp-player').addEventListener('change', (e) => viewer && viewer.setPov(e.target.value));
  window.addEventListener('keydown', (e) => {
    if (!viewer || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') { e.preventDefault(); viewer.setPlaying(!viewer.playing); }
    if (e.code === 'ArrowLeft') { e.preventDefault(); viewer.seek(viewer.frame - 300); viewer.exact = viewer.frame; }
    if (e.code === 'ArrowRight') { e.preventDefault(); viewer.seek(viewer.frame + 300); viewer.exact = viewer.frame; }
    if (e.code === 'Escape') go('menu');
  });
}

export function enterReplay() {
  if (!pending) return go('menu');
  destroyReplay();
  viewer = new ReplayViewer(pending);
  viewer.start();
}

export function destroyReplay() {
  if (viewer) viewer.destroy();
  viewer = null;
}
