// Replays & verified solo records.
// Solo runs are verified by re-simulating the submitted inputs on the server with the
// seed the server issued. A forged time/score cannot pass because the server recomputes it.
import crypto from 'node:crypto';
import { simulate, sanitizeHandling, EV, FPS } from '../client/js/engine/gameState.js';
import { MODES, RECORD_MODES } from '../client/js/modes/index.js';
import { validateEvents, KeyRateMonitor } from './antiCheat.js';
import { prisma } from './database.js';

const TICKET_TTL = 2 * 60 * 60_000;
const tickets = new Map(); // ticket -> {userId, mode, seed, issuedAt}

setInterval(() => {
  const now = Date.now();
  for (const [k, t] of tickets) if (now - t.issuedAt > TICKET_TTL) tickets.delete(k);
}, 60_000).unref();

export function issueSoloTicket(userId, mode) {
  if (!RECORD_MODES.includes(mode)) throw new Error('알 수 없는 모드입니다.');
  // at most 5 open tickets per user
  const mine = [...tickets.entries()].filter(([, t]) => t.userId === userId).sort((a, b) => a[1].issuedAt - b[1].issuedAt);
  while (mine.length >= 5) tickets.delete(mine.shift()[0]);
  const ticket = crypto.randomBytes(16).toString('hex');
  const seed = crypto.randomInt(1, 0x7fffffff);
  tickets.set(ticket, { userId, mode, seed, issuedAt: Date.now() });
  return { ticket, seed };
}

/** Verifies a submitted solo replay. Returns {game, mode} or throws. */
export function verifySoloRun({ userId, ticket, replay, now = Date.now() }) {
  const t = tickets.get(ticket);
  if (!t || t.userId !== userId) throw new Error('유효하지 않은 게임 티켓입니다.');
  tickets.delete(ticket); // single use
  if (!replay || !Array.isArray(replay.events) || !Number.isInteger(replay.endFrame)) throw new Error('잘못된 리플레이 형식입니다.');
  const mode = MODES[t.mode];
  const endFrame = replay.endFrame;
  if (endFrame < 1 || endFrame > 60 * 60 * 60) throw new Error('잘못된 게임 길이입니다.');
  // structure check (reuses online validation; solo runs may not contain garbage events)
  const events = replay.events;
  if (events.length > 200_000) throw new Error('리플레이가 너무 큽니다.');
  const err = validateEvents(events, 0, endFrame + 1);
  if (err) throw new Error(`리플레이 검증 실패 (${err})`);
  if (events.some((e) => e[1] === EV.GARBAGE)) throw new Error('리플레이 검증 실패 (garbage)');
  const rate = new KeyRateMonitor();
  for (let i = 0; i < events.length; i += 50) if (!rate.add(events.slice(i, i + 50))) throw new Error('비정상적인 입력 속도가 감지되었습니다.');
  // a run cannot finish faster than real time
  const minElapsed = (endFrame / FPS) * 1000 * 0.97;
  if (now - t.issuedAt < minElapsed) throw new Error('게임 시간이 실제 경과 시간과 맞지 않습니다.');
  const handling = sanitizeHandling(replay.handling);
  const game = simulate({ seed: t.seed, rules: mode.rules, handling, events, untilFrame: endFrame + 1, maxFrames: endFrame + 1 });
  if (!game.over || game.frame !== endFrame) throw new Error('리플레이 재현 결과가 제출된 결과와 다릅니다.');
  if (!mode.isValid(game)) throw new Error('완료되지 않은 게임입니다.');
  return { game, mode, seed: t.seed, handling };
}

export async function saveSoloRecord({ userId, game, mode, seed, handling, events }) {
  const value = mode.recordValue(game);
  const st = game.getStats();
  const bestField = { sprint: 'sprintBest', blitz: 'blitzBest', survival: 'survivalBest' }[mode.id];
  const stats = await prisma.gameStatistics.upsert({ where: { userId }, create: { userId }, update: {} });
  const prev = stats[bestField];
  const personalBest = prev === null || mode.better(value, prev);
  const record = await prisma.soloRecord.create({
    data: {
      userId, mode: mode.id, value, frames: game.frame, pps: st.pps, apm: st.apm, kpp: st.kpp, lines: st.lines, pieces: st.pieces,
      replay: {
        create: {
          mode: mode.id,
          data: { mode: mode.id, players: [{ id: userId, seed, rules: game.rules, handling, events, endFrame: game.frame }] },
        },
      },
    },
    include: { replay: true },
  });
  await prisma.gameStatistics.update({
    where: { userId },
    data: {
      soloGames: { increment: 1 }, soloFrames: { increment: game.frame }, totalLines: { increment: st.lines },
      totalPieces: { increment: st.pieces }, totalKeys: { increment: st.keys }, totalTspins: { increment: st.tspins + st.minis },
      totalPcs: { increment: st.pcs },
      ...(personalBest ? { [bestField]: value } : {}),
    },
  });
  await prisma.$executeRaw`UPDATE "GameStatistics" SET "maxCombo" = GREATEST("maxCombo", ${Math.max(0, st.maxCombo)}) WHERE "userId" = ${userId}`;
  // global rank of this user's best
  const best = personalBest ? value : prev;
  const asc = mode.better(1, 2);
  const better = await prisma.gameStatistics.count({ where: { [bestField]: asc ? { lt: best } : { gt: best } } });
  return { value, personalBest, rank: better + 1, replayId: record.replay.id, recordId: record.id };
}

export async function getReplay(id) {
  const r = await prisma.replay.findUnique({
    where: { id },
    include: { match: { include: { players: true } }, soloRecord: { include: { user: { include: { profile: true } } } } },
  });
  if (!r) return null;
  const data = r.data;
  if (r.soloRecord) {
    const u = r.soloRecord.user;
    data.players[0].name = u.profile?.nickname || u.username;
  }
  data.title = `${(MODES[data.mode]?.name || 'VERSUS')} 리플레이`;
  data.createdAt = r.createdAt;
  return data;
}
