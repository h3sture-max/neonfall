// Database access (PostgreSQL via Prisma). Prisma uses parameterized queries,
// so user input is never concatenated into SQL (prevents SQL injection).
import { PrismaClient } from '@prisma/client';
import { rate1v1 } from './ranking.js';

export const prisma = new PrismaClient();

let seasonCache = null;
export async function getActiveSeason() {
  if (seasonCache && Date.now() - seasonCache.at < 60_000) return seasonCache.season;
  let season = await prisma.season.findFirst({ where: { active: true }, orderBy: { id: 'desc' } });
  if (!season) season = await prisma.season.create({ data: { name: 'SEASON 1' } });
  seasonCache = { season, at: Date.now() };
  return season;
}

export async function getRank(userId) {
  const season = await getActiveSeason();
  return prisma.rank.upsert({
    where: { userId_seasonId: { userId, seasonId: season.id } },
    update: {},
    create: { userId, seasonId: season.id },
  });
}

export const isRegistered = (id) => typeof id === 'string' && !id.startsWith('g_');

// Stores a finished online game: Match, MatchPlayers, Replay, statistics and (ranked) ratings.
export async function recordMatch({ room, result }) {
  const season = await getActiveSeason();
  const ranked = !!room.ranked && result.results.length === 2 && result.results.every((r) => isRegistered(r.id));
  const ratingChanges = {};
  const ratingRows = {};
  if (ranked) {
    const [a, b] = result.results;
    const [ra, rb] = await Promise.all([getRank(a.id), getRank(b.id)]);
    const aWon = a.placement === 1;
    const [na, nb] = rate1v1(ra, rb, aWon);
    for (const [r, before, after, won] of [[a, ra, na, aWon], [b, rb, nb, !aWon]]) {
      ratingRows[r.id] = { before, after, won };
      ratingChanges[r.id] = { before: Math.round(before.rating), after: Math.round(after.rating), delta: Math.round(after.rating - before.rating), rd: Math.round(after.rd) };
    }
  }
  const replay = result.replay;
  const duration = replay.duration;
  const created = await prisma.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id: result.matchId, roomCode: room.code, ranked, teamMode: !!replay.teamMode, seasonId: season.id,
        duration, playerCount: result.results.length,
        players: {
          create: result.results.map((r) => ({
            userId: isRegistered(r.id) ? r.id : null, name: r.name, team: r.team, placement: r.placement, won: r.won ?? r.placement === 1,
            kos: r.kos, apm: r.stats.apm, pps: r.stats.pps, kpp: r.stats.kpp, attack: r.stats.attack, sent: r.stats.sent,
            received: r.stats.received, cancelled: r.stats.cancelled, lines: r.stats.lines, pieces: r.stats.pieces,
            maxCombo: r.stats.maxCombo, tspins: r.stats.tspins, pcs: r.stats.pcs, frames: r.stats.frames,
            ratingBefore: ratingRows[r.id] ? ratingRows[r.id].before.rating : null,
            ratingAfter: ratingRows[r.id] ? ratingRows[r.id].after.rating : null,
          })),
        },
      },
    });
    const rep = await tx.replay.create({ data: { matchId: result.matchId, mode: 'versus', data: replay } });
    for (const r of result.results) {
      if (!isRegistered(r.id)) continue;
      const s = r.stats;
      const won = r.won ?? r.placement === 1;
      await tx.gameStatistics.upsert({
        where: { userId: r.id },
        create: {
          userId: r.id, gamesPlayed: 1, wins: won ? 1 : 0, losses: won ? 0 : 1, totalFrames: s.frames, totalAttack: s.attack,
          totalSent: s.sent, totalReceived: s.received, totalCancelled: s.cancelled, totalLines: s.lines, totalPieces: s.pieces,
          totalKeys: s.keys, totalTspins: s.tspins, totalPcs: s.pcs, totalKos: r.kos, maxCombo: s.maxCombo,
        },
        update: {
          gamesPlayed: { increment: 1 }, wins: { increment: won ? 1 : 0 }, losses: { increment: won ? 0 : 1 },
          totalFrames: { increment: s.frames }, totalAttack: { increment: s.attack }, totalSent: { increment: s.sent },
          totalReceived: { increment: s.received }, totalCancelled: { increment: s.cancelled }, totalLines: { increment: s.lines },
          totalPieces: { increment: s.pieces }, totalKeys: { increment: s.keys }, totalTspins: { increment: s.tspins },
          totalPcs: { increment: s.pcs }, totalKos: { increment: r.kos },
        },
      });
      await tx.$executeRaw`UPDATE "GameStatistics" SET "maxCombo" = GREATEST("maxCombo", ${s.maxCombo}) WHERE "userId" = ${r.id}`;
      const rr = ratingRows[r.id];
      if (rr) {
        await tx.rank.update({
          where: { userId_seasonId: { userId: r.id, seasonId: season.id } },
          data: {
            rating: rr.after.rating, rd: rr.after.rd, volatility: rr.after.volatility,
            wins: { increment: rr.won ? 1 : 0 }, losses: { increment: rr.won ? 0 : 1 }, gamesPlayed: { increment: 1 },
            peakRating: Math.max(rr.before.peakRating, rr.after.rating),
          },
        });
      }
    }
    return rep;
  });
  return { replayId: created.id, ratingChanges: ranked ? ratingChanges : null };
}

export async function disconnectDb() {
  await prisma.$disconnect();
}
