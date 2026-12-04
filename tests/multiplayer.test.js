import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { io as ioc } from 'socket.io-client';
import { Match } from '../server/gameServer.js';
import { PlayerSim, chooseTarget } from '../server/gameLogic.js';
import { validateBatch } from '../server/antiCheat.js';
import { Game, KEY } from '../client/js/engine/gameState.js';
import { VERSUS_RULES } from '../client/js/modes/versus.js';

// ---- fake socket.io server that records emits ----
function fakeIo() {
  const sent = [];
  const target = (room) => ({
    emit: (ev, data) => sent.push({ room, ev, data }),
    socketsJoin() {},
    socketsLeave() {},
  });
  return { sent, to: target, in: target };
}

function makeMatch(n = 2, opts = {}) {
  const io = fakeIo();
  const ended = [];
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, team: opts.teams ? i % 2 : null, handling: { das: 8, arr: 0, sdf: 41 } }));
  const m = new Match({ io, players, rules: VERSUS_RULES, teamMode: !!opts.teams, onEnd: (r) => ended.push(r) });
  m.start();
  m.startWall = Date.now() - 100_000; // pretend the game started long ago so frame timing checks pass
  clearInterval(m.timer);
  return { m, io, ended };
}

// A client-side mirror: same seed/rules/handling as the server sim
function clientFor(m, pid) {
  const p = m.byId.get(pid);
  const g = new Game({ seed: m.seed, rules: m.rules, handling: p.handling });
  return { g, seq: 0, idx: 0 };
}
function batch(c, frames = 6) {
  for (let i = 0; i < frames; i++) c.g.tick();
  c.g.drain();
  const events = c.g.log.slice(c.idx);
  c.idx = c.g.log.length;
  return { seq: c.seq++, frame: c.g.frame, events, hash: c.g.hash() };
}

describe('Server-authoritative match', () => {
  it('re-simulates client inputs and stays in sync (hash match)', () => {
    const { m, io } = makeMatch();
    const c = clientFor(m, 'p0');
    for (let i = 0; i < 10; i++) {
      c.g.keyDown(KEY.moveLeft);
      c.g.keyUp(KEY.moveLeft);
      c.g.keyDown(KEY.hardDrop);
      c.g.keyUp(KEY.hardDrop);
      m.onInput('p0', batch(c));
    }
    expect(m.byId.get('p0').game.hash()).toBe(c.g.hash());
    expect(m.byId.get('p0').game.stats.pieces).toBe(10);
    expect(io.sent.filter((s) => s.ev === 'game:resync')).toHaveLength(0);
  });

  it('routes attacks as garbage; the receiver acknowledges and both sims agree', () => {
    const { m, io } = makeMatch();
    const b = clientFor(m, 'p1');
    m.routeAttack(m.byId.get('p0'), 4);
    const msg = io.sent.find((s) => s.ev === 'game:garbage');
    expect(msg.room).toBe('user:p1');
    expect(msg.data.amount).toBe(4);
    // client applies it at its current frame and includes the ack in the next batch
    b.g.receiveGarbage(msg.data.id, msg.data.amount, msg.data.col);
    b.g.keyDown(KEY.hardDrop);
    m.onInput('p1', batch(b, 30));
    b.g.keyUp(KEY.hardDrop);
    for (let i = 0; i < 3; i++) m.onInput('p1', batch(b, 10));
    b.g.keyDown(KEY.hardDrop);
    m.onInput('p1', batch(b, 10));
    const s = m.byId.get('p1');
    expect(s.pending.size).toBe(0);
    expect(s.game.stats.received).toBe(4);
    expect(s.game.hash()).toBe(b.g.hash());
  });

  it('client cannot change garbage amount: server uses its own record', () => {
    const { m, io } = makeMatch();
    const b = clientFor(m, 'p1');
    m.routeAttack(m.byId.get('p0'), 6);
    const { id } = io.sent.find((s) => s.ev === 'game:garbage').data;
    b.g.receiveGarbage(id, 1, 0); // tampered amount
    m.onInput('p1', batch(b));
    expect(m.byId.get('p1').game.stats.received).toBe(6);
  });

  it('forces unacknowledged garbage after the deadline and resyncs the client', () => {
    const { m, io } = makeMatch();
    const b = clientFor(m, 'p1');
    // align p1's clock so its expected frame is ~0 when the attack is sent
    const p1 = m.byId.get('p1');
    p1.wallOffset = Date.now() - m.startWall;
    m.routeAttack(m.byId.get('p0'), 3);
    p1.wallOffset = 0;
    // client "ignores" the garbage and keeps sending inputs
    for (let i = 0; i < 40; i++) m.onInput('p1', batch(b, 6));
    expect(m.byId.get('p1').game.stats.received).toBe(3);
    const rs = io.sent.filter((s) => s.ev === 'game:resync');
    expect(rs.length).toBeGreaterThan(0);
    expect(rs[0].data.log.some((e) => e[1] === 2)).toBe(true);
  });

  it('rejects batches from the future (speed hack) and malformed data', () => {
    const { m } = makeMatch();
    m.startWall = Date.now(); // game just started
    const c = clientFor(m, 'p0');
    m.onInput('p0', batch(c, 600)); // 10 seconds of frames instantly
    expect(m.byId.get('p0').violations).toContain('too_fast');
    expect(m.byId.get('p0').game.frame).toBe(0);
    expect(validateBatch({ seq: 0, frame: 10, events: [[5, 0, 99]] }, 0)).toBe('bad_key');
    expect(validateBatch({ seq: 0, frame: 10, events: [[5, 0, 1], [3, 0, 1]] }, 0)).toBe('events_unsorted');
    expect(validateBatch({ seq: 0, frame: 10, events: [[12, 0, 1]] }, 0)).toBe('event_frame_out_of_range');
    expect(validateBatch({ seq: 'x', frame: 10, events: [] }, 0)).toBe('bad_seq');
  });

  it('ignores duplicate batches', () => {
    const { m } = makeMatch();
    const c = clientFor(m, 'p0');
    c.g.keyDown(KEY.hardDrop);
    const b1 = batch(c);
    m.onInput('p0', b1);
    m.onInput('p0', b1);
    expect(m.byId.get('p0').game.stats.pieces).toBe(1);
  });

  it('detects desync via hash and sends a resync', () => {
    const { m, io } = makeMatch();
    const c = clientFor(m, 'p0');
    const b = batch(c);
    b.hash = (b.hash + 1) >>> 0;
    m.onInput('p0', b);
    expect(io.sent.some((s) => s.ev === 'game:resync')).toBe(true);
  });

  it('a top-out is a KO and the last player standing wins', () => {
    const { m, ended } = makeMatch(3);
    for (const pid of ['p1', 'p2']) {
      const c = clientFor(m, pid);
      for (let i = 0; i < 40 && m.byId.get(pid).alive; i++) {
        c.g.keyDown(KEY.hardDrop);
        c.g.keyUp(KEY.hardDrop);
        m.onInput(pid, batch(c, 2));
      }
    }
    expect(ended).toHaveLength(1);
    expect(ended[0].winners).toEqual(['p0']);
    const placements = Object.fromEntries(ended[0].results.map((r) => [r.id, r.placement]));
    expect(placements).toEqual({ p0: 1, p1: 3, p2: 2 });
    expect(ended[0].replay.players).toHaveLength(3);
  });

  it('team mode ends when only one team is alive', () => {
    const { m, ended } = makeMatch(4, { teams: true }); // p0,p2 team 0; p1,p3 team 1
    m.forfeit('p1');
    expect(ended).toHaveLength(0);
    m.forfeit('p3');
    expect(ended).toHaveLength(1);
    expect(ended[0].winningTeam).toBe(0);
    expect(ended[0].winners.sort()).toEqual(['p0', 'p2']);
  });

  it('team mode: a teammate knocked out earlier still shares the win', () => {
    const { m, ended } = makeMatch(4, { teams: true }); // p0,p2 team 0; p1,p3 team 1
    m.forfeit('p2');
    m.forfeit('p1');
    m.forfeit('p3');
    expect(ended).toHaveLength(1);
    expect(ended[0].winningTeam).toBe(0);
    expect(ended[0].winners.sort()).toEqual(['p0', 'p2']);
    const byId = Object.fromEntries(ended[0].results.map((r) => [r.id, r]));
    expect(byId.p2.won).toBe(true);
    expect(byId.p1.won).toBe(false);
    expect(byId.p2.placement).toBeGreaterThan(1); // individual placement is still kept
  });

  it('targeting never hits teammates and respects manual targets', () => {
    const { m } = makeMatch(4, { teams: true });
    const p0 = m.byId.get('p0');
    for (let i = 0; i < 20; i++) expect(chooseTarget(p0, m.players, true).team).toBe(1);
    p0.targetMode = 'manual';
    p0.manualTarget = 'p3';
    expect(chooseTarget(p0, m.players, true).id).toBe('p3');
  });
});

// ---- full network test over real Socket.IO + database ----
describe('Socket.IO rooms (integration)', () => {
  let srv;
  const clients = [];
  const url = () => `http://localhost:${srv.port}`;
  const connect = () => new Promise((resolve) => {
    const s = ioc(url(), { transports: ['websocket'], forceNew: true });
    clients.push(s);
    s.on('session', ({ user, guestToken }) => { s.user = user; s.guestToken = guestToken; resolve(s); });
  });
  const req = (s, ev, data = {}) => new Promise((res) => s.emit(ev, data, res));
  const once = (s, ev) => new Promise((res) => s.once(ev, res));

  beforeAll(async () => {
    const { createServer } = await import('../server/server.js');
    srv = await createServer({ port: 0, quiet: true });
  });
  afterAll(async () => {
    clients.forEach((c) => c.close());
    await srv?.close();
  });

  it('create/join/password/kick/host transfer/chat', async () => {
    const [a, b, c] = await Promise.all([connect(), connect(), connect()]);
    const { code } = await req(a, 'room:create', { name: '<b>xss</b> room', maxPlayers: 4, password: 'pw123' });
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    expect((await req(b, 'room:join', { code, password: 'wrong' })).error).toBeTruthy();
    expect((await req(b, 'room:join', { code, password: 'pw123' })).code).toBe(code);
    const st = srv.rooms.rooms.get(code).publicState();
    expect(st.members.map((m) => m.id).sort()).toEqual([a.user.id, b.user.id].sort());
    expect(st.name).toBe('<b>xss</b> room'); // stored as plain text; the client renders with textContent
    // only host can start / kick
    expect((await req(b, 'room:start')).error).toBeTruthy();
    const chat = once(a, 'room:chat');
    await req(b, 'room:chat', { text: 'hello\u0000 world' });
    expect((await chat).text).toBe('hello world');
    await req(c, 'room:join', { code, password: 'pw123' });
    const kicked = once(c, 'room:kicked');
    await req(a, 'room:kick', { userId: c.user.id });
    await kicked;
    await req(a, 'room:host', { userId: b.user.id });
    expect(srv.rooms.rooms.get(code).hostId).toBe(b.user.id);
    await req(a, 'room:leave');
    await req(b, 'room:leave');
    expect(srv.rooms.rooms.has(code)).toBe(false);
  });

  it('plays a real 1v1 game over the network: server decides the winner and stores it', async () => {
    const [a, b] = await Promise.all([connect(), connect()]);
    const { code } = await req(a, 'room:create', { name: 'duel' });
    await req(b, 'room:join', { code });
    const startA = once(a, 'game:start');
    const startB = once(b, 'game:start');
    expect((await req(a, 'room:start')).ok).toBe(true);
    const [sa, sb] = await Promise.all([startA, startB]);
    expect(sa.seed).toBe(sb.seed);
    expect(sa.you).toBe(a.user.id);
    await new Promise((r) => setTimeout(r, sa.startIn + 100));
    // B hard-drops every few frames until topping out; A idles but keeps sending heartbeats
    const gb = new Game({ seed: sb.seed, rules: sb.rules, handling: sb.handling });
    const ga = new Game({ seed: sa.seed, rules: sa.rules, handling: sa.handling });
    const endP = once(a, 'game:end');
    const resultP = once(a, 'room:result');
    let seqA = 0, seqB = 0, idxB = 0;
    for (let f = 0; f < 120 && !gb.over; f += 3) {
      gb.keyDown(KEY.hardDrop);
      gb.keyUp(KEY.hardDrop);
      for (let i = 0; i < 3; i++) { gb.tick(); ga.tick(); }
      const evs = gb.log.slice(idxB); idxB = gb.log.length;
      b.emit('game:input', { matchId: sb.matchId, seq: seqB++, frame: gb.over ? gb.frame + 1 : gb.frame, events: evs, hash: gb.over ? null : gb.hash() });
      a.emit('game:input', { matchId: sa.matchId, seq: seqA++, frame: ga.frame, events: [], hash: ga.hash() });
      await new Promise((r) => setTimeout(r, 55));
    }
    const end = await endP;
    expect(end.winners).toEqual([a.user.id]);
    const result = await resultP;
    expect(result.replayId).toBeTruthy();
    const { prisma } = await import('../server/database.js');
    const match = await prisma.match.findUnique({ where: { id: end.matchId }, include: { players: true, replay: true } });
    expect(match.players).toHaveLength(2);
    expect(match.replay.data.players[0].events.length).toBeGreaterThanOrEqual(0);
  }, 20_000);

  it('reconnecting during a game resumes it (game:resume)', async () => {
    const [a, b] = await Promise.all([connect(), connect()]);
    const { code } = await req(a, 'room:create', { name: 'reconnect' });
    await req(b, 'room:join', { code });
    const started = once(b, 'game:start');
    await req(a, 'room:start');
    const sb = await started;
    b.close(); // connection lost
    await new Promise((r) => setTimeout(r, 300));
    const sim = srv.rooms.matchOf(sb.you).byId.get(sb.you);
    expect(sim.connected).toBe(false);
    // comes back with the same guest token => same identity
    const b2 = ioc(url(), { transports: ['websocket'], forceNew: true, auth: { guestToken: b.guestToken } });
    clients.push(b2);
    const resume = await once(b2, 'game:resume');
    expect(resume.you).toBe(sb.you);
    expect(resume.matchId).toBe(sb.matchId);
    expect(Array.isArray(resume.log)).toBe(true);
    expect(sim.connected).toBe(true);
    await req(a, 'room:leave'); // leaving mid-game = forfeit
    expect(srv.rooms.rooms.get(code)?.match?.ended ?? true).toBe(true);
  });
});
