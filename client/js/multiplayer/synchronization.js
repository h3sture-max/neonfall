// Versus client: runs the local game with instant response (client-side prediction),
// streams input batches to the server, applies garbage from the server, and accepts
// server corrections (resync). Opponents are drawn from server snapshots.
import { Game, FPS } from '../engine/gameState.js';
import { GameSession } from '../core/session.js';
import { gameView, TEAM_COLORS } from '../ui/gameView.js';
import { net } from './socket.js';
import { sfx } from '../utils/audio.js';
import { h } from '../ui/dom.js';
import { VersusMode } from '../modes/versus.js';

const FRAME_MS = 1000 / FPS;
const BATCH_FRAMES = 6;

export class VersusClient {
  /**
   * @param {object} start - 'game:start' or 'game:resume' payload from the server
   * @param {{onEnd?:Function}} [hooks]
   */
  constructor(start, hooks = {}) {
    this.info = start;
    this.hooks = hooks;
    this.matchId = start.matchId;
    this.me = start.you;
    this.players = new Map(start.players.map((p) => [p.id, { ...p, dead: false, snap: null }]));
    this.isPlayer = !!start.you && start.alive !== false;
    this.seq = 0;
    this.logIdx = 0;
    this.lastSentFrame = 0;
    this.rid = 0;
    this.ended = false;
    this.unsubs = [];
  }

  opponentsList() {
    return [...this.players.values()].filter((p) => p.id !== this.me).map((p) => ({ id: p.id, name: p.name, team: this.info.teamMode ? p.team : null }));
  }

  start() {
    const me = this.players.get(this.me);
    const multi = this.players.size > 2;
    gameView.setup({
      mode: this.info.meta?.ranked ? 'RANKED' : 'VERSUS',
      sub: this.subtitle(),
      hud: VersusMode.hud,
      player: me ? { name: me.name, rating: me.rating ? `${me.rating} TR` : '' } : null,
      hasPlayer: this.isPlayer,
      quit: 'room',
    });
    gameView.setOpponents(this.opponentsList(), multi && this.isPlayer ? (id) => this.setManualTarget(id) : null);
    gameView.onLayout = () => this.redrawOpponents(true);
    this.listen();
    if (this.isPlayer) this.startLocalGame();
    else this.startSpectating();
  }

  subtitle() {
    const m = this.info.meta || {};
    const parts = [];
    if (m.firstTo > 1) parts.push(`선승 ${m.firstTo} · ${m.game}게임`);
    if (this.info.teamMode) parts.push('팀 대전');
    if (!this.isPlayer) parts.push('관전 중');
    return parts.join(' · ');
  }

  startLocalGame(resume = null) {
    const p = this.info;
    let game = new Game({ seed: p.seed, rules: p.rules, handling: p.handling });
    let startAt = performance.now() + Math.max(0, p.startIn - net.rtt / 2);
    let countdown = Math.ceil(p.startIn / 1000);
    if (resume) {
      game = this.rebuild(resume.log, resume.frame, []);
      this.seq = resume.lastSeq + 1;
      this.lastSentFrame = resume.frame;
      this.logIdx = game.log.length;
      startAt = performance.now() - resume.frame * FRAME_MS;
      countdown = 0;
      for (const g of resume.pending || []) game.receiveGarbage(g.id, g.amount, g.col);
    }
    this.game = game;
    this.session = new GameSession({
      game,
      view: gameView,
      pausable: false,
      onFrame: () => this.maybeSend(),
      onEnd: () => this.onLocalEnd(),
      onPauseMenu: () => this.showForfeitMenu(),
    });
    this.session.start({ countdown, startAt });
  }

  startSpectating() {
    this.raf = requestAnimationFrame(this.specLoop = () => {
      this.raf = requestAnimationFrame(this.specLoop);
      this.redrawOpponents();
    });
  }

  listen() {
    const on = (ev, fn) => this.unsubs.push(net.on(ev, fn));
    on('game:garbage', (g) => this.onGarbage(g));
    on('game:resync', (r) => r.matchId === this.matchId && this.onResync(r));
    on('game:snaps', (d) => this.onSnaps(d));
    on('game:ko', (k) => this.onKo(k));
    on('game:pstatus', (s) => gameView.opponents.get(s.id)?.setDisconnected(!s.connected));
    on('game:end', (e) => e.matchId === this.matchId && this.onEnd(e));
    on('room:chat', (m) => this.chatLine(m));
  }

  // ---------- sending inputs ----------
  maybeSend(force = false) {
    const g = this.game;
    if (!g || this.ended) return;
    const pending = g.log.length > this.logIdx;
    if (!force && !pending && g.frame - this.lastSentFrame < BATCH_FRAMES) return;
    if (!force && pending && g.frame - this.lastSentFrame < 2) return;
    this.sendBatch(g.frame);
  }
  sendBatch(frame, final = false) {
    const g = this.game;
    const events = g.log.slice(this.logIdx).filter((e) => e[0] < frame);
    this.logIdx += events.length;
    net.send('game:input', { matchId: this.matchId, seq: this.seq++, frame, events, hash: final ? null : g.hash(), rid: this.rid });
    this.lastSentFrame = frame;
  }
  onLocalEnd() {
    // our prediction says we topped out: flush everything so the server can confirm it
    if (this.game.log.length > this.logIdx) this.sendBatch(this.game.frame + 1, true);
    if (!this.ended) gameView.showPanel({ title: 'KO', big: null, kind: 'result-lose', stats: [['', '다른 플레이어의 게임이 끝날 때까지 기다리는 중…']] });
  }

  // ---------- server -> client ----------
  onGarbage(g) {
    if (!this.session || !this.game || this.game.over) return;
    this.session.catchUp();
    this.game.receiveGarbage(g.id, g.amount, g.col);
    this.session.flush();
    const from = this.players.get(g.from);
    if (from) gameView.fx.popText(`← ${g.amount} ${from.name}`, 'combo');
  }

  // Server correction: rebuild our game from the authoritative log, then re-apply
  // our own inputs that the server has not processed yet.
  onResync(r) {
    if (!this.game || this.ended) return;
    const local = this.game.log.filter((e) => e[0] >= r.frame);
    const serverGarbage = new Set(r.log.filter((e) => e[1] === 2).map((e) => e[2]));
    const target = this.game.frame;
    const rebuilt = this.rebuild(r.log, r.frame, local.filter((e) => !(e[1] === 2 && serverGarbage.has(e[2]))), target);
    this.rid = r.rid;
    // events already sent (frame < lastSentFrame) must not be sent again
    let idx = rebuilt.log.findIndex((e) => e[0] >= this.lastSentFrame);
    this.logIdx = idx === -1 ? rebuilt.log.length : idx;
    this.game = rebuilt;
    this.session.game = rebuilt;
    if (this.session.ended && !rebuilt.over) {
      // the server says we're still alive: resume playing
      const startTime = this.session.startTime;
      this.session.destroy();
      this.session = new GameSession({ game: rebuilt, view: gameView, pausable: false, onFrame: () => this.maybeSend(), onEnd: () => this.onLocalEnd(), onPauseMenu: () => this.showForfeitMenu() });
      this.session.start({ startAt: startTime });
      gameView.clearOverlay();
    }
  }

  rebuild(serverLog, serverFrame, localEvents, untilFrame = serverFrame) {
    const p = this.info;
    const g = new Game({ seed: p.seed, rules: p.rules, handling: p.handling });
    const all = [...serverLog.filter((e) => e[0] < serverFrame), ...localEvents];
    let i = 0;
    while (!g.over && g.frame < untilFrame) {
      while (i < all.length && all[i][0] <= g.frame) g.applyEvent(all[i++]);
      if (g.over) break;
      g.tick();
    }
    while (!g.over && i < all.length && all[i][0] <= g.frame) g.applyEvent(all[i++]);
    g.drain();
    return g;
  }

  onSnaps({ s, a }) {
    for (const snap of s) {
      const p = this.players.get(snap.id);
      if (!p) continue;
      p.snap = { ...(p.snap || {}), ...snap };
      p.dirty = true;
    }
    for (const [from, to, amount] of a || []) {
      if (from === this.me) {
        const v = gameView.opponents.get(to);
        if (v) {
          v.setTargeted(true);
          clearTimeout(v.targetTimer);
          v.targetTimer = setTimeout(() => v.setTargeted(this.manualTarget === to), 900);
        }
      }
    }
    if (!this.isPlayer) this.redrawOpponents();
  }

  redrawOpponents(force = false) {
    for (const [id, view] of gameView.opponents) {
      const p = this.players.get(id);
      if (!p || !p.snap || (!p.dirty && !force)) continue;
      if (force) view.cache = {};
      view.drawSnapshot(force ? { ...p.snap, b: p.snap.b } : p.snap);
      if (p.snap.st) view.setStats(`${p.snap.st[0]} APM · ${p.snap.st[1]} PPS · ${p.snap.st[2]} 공격`);
      view.setDead(p.dead || p.snap.dead);
      p.dirty = false;
    }
  }

  onKo({ id, by, placement }) {
    const p = this.players.get(id);
    if (p) p.dead = true;
    const v = gameView.opponents.get(id);
    if (v) v.setDead(true, `#${placement}`);
    if (by === this.me && id !== this.me) {
      sfx.ko();
      gameView.fx.banner('K.O.', 'ko');
    }
    if (id === this.me && this.game && !this.game.over) {
      // server eliminated us (e.g. disconnect/lag/topout it detected first)
      this.game.forceEnd('topout', 'server');
    }
    this.redrawOpponents();
  }

  onEnd(e) {
    this.ended = true;
    this.session?.destroy();
    cancelAnimationFrame(this.raf);
    const mine = e.results.find((r) => r.id === this.me);
    const won = mine && (e.winners ? e.winners.includes(this.me) : mine.placement === 1);
    if (mine) (won ? sfx.win : sfx.lose)();
    if (won) gameView.celebrate();
    this.lastEnd = e;
    this.showResults();
    this.hooks.onEnd?.(e);
  }

  showResults(extra = {}) {
    const e = this.lastEnd;
    if (!e) return;
    const mine = e.results.find((r) => r.id === this.me);
    const won = mine && (e.winners ? e.winners.includes(this.me) : mine.placement === 1);
    const teamGame = e.winningTeam !== null && e.winningTeam !== undefined;
    const title = !mine ? '게임 종료' : won ? 'VICTORY' : teamGame ? 'DEFEAT' : `#${mine.placement} DEFEAT`;
    const dot = (t) => (t === null || t === undefined ? null : h('span.team-dot', { style: { background: TEAM_COLORS[t] } }));
    const table = h('table.table', h('tr', h('th', '#'), h('th', '플레이어'), h('th.num', 'APM'), h('th.num', 'PPS'), h('th.num', '공격'), h('th.num', 'KO')),
      e.results.map((r) => h('tr', { class: r.id === this.me ? 'me' : '' }, h('td', r.placement), h('td', dot(r.team), r.name), h('td.num', r.stats.apm.toFixed(1)), h('td.num', r.stats.pps.toFixed(2)), h('td.num', r.stats.sent), h('td.num', r.kos))));
    const panel = gameView.showPanel({ title, kind: won ? 'result-win' : 'result-lose', buttons: extra.buttons || [] });
    panel.insertBefore(table, panel.querySelector('.btns'));
    if (extra.note) panel.insertBefore(h('p.muted.small', extra.note), panel.querySelector('.btns'));
    if (extra.rating) panel.insertBefore(h('div.big', extra.rating), table);
    if (teamGame) panel.insertBefore(h('div.team-win', dot(e.winningTeam), `${['RED', 'BLUE', 'GREEN', 'YELLOW'][e.winningTeam]} 팀 승리`), table);
  }

  setManualTarget(id) {
    if (!this.players.get(id) || this.players.get(id).dead) return;
    this.manualTarget = id;
    for (const [oid, v] of gameView.opponents) v.setTargeted(oid === id);
    net.request('game:target', { mode: 'manual', id }).catch(() => {});
  }
  setStrategy(mode) {
    this.manualTarget = null;
    for (const v of gameView.opponents.values()) v.setTargeted(false);
    net.request('game:target', { mode }).catch(() => {});
  }

  showForfeitMenu() {
    if (this.ended || !this.game || this.game.over) return;
    if (this.forfeitPanel) {
      this.forfeitPanel.remove();
      this.forfeitPanel = null;
      return;
    }
    this.forfeitPanel = gameView.showPanel({
      title: '온라인 게임',
      stats: [['', '온라인 게임은 일시정지할 수 없습니다.']],
      buttons: [
        { label: '계속하기', primary: true, onClick: () => { gameView.clearOverlay(); this.forfeitPanel = null; } },
        { label: '기권하기', onClick: () => { net.request('game:forfeit').catch(() => {}); gameView.clearOverlay(); this.forfeitPanel = null; } },
      ],
    });
  }

  chatLine(m) {
    const box = document.getElementById('game-chat');
    if (!box) return;
    box.classList.remove('hidden');
    box.append(h('div', m.system ? h('span.sys', m.text) : [h('b', `${m.from}: `), m.text]));
    while (box.children.length > 30) box.firstChild.remove();
    box.scrollTop = box.scrollHeight;
  }

  destroy() {
    this.ended = true;
    this.session?.destroy();
    cancelAnimationFrame(this.raf);
    this.unsubs.forEach((u) => u());
    gameView.onLayout = null;
    const box = document.getElementById('game-chat');
    if (box) { box.textContent = ''; box.classList.add('hidden'); }
  }
}
