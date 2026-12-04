// Rank tiers derived from Glicko-2 rating (shared by client and server).
export const TIERS = [
  { name: 'IRON', min: 0, color: '#8a8f9c' },
  { name: 'BRONZE', min: 1150, color: '#c98a4b' },
  { name: 'SILVER', min: 1350, color: '#c7d0dc' },
  { name: 'GOLD', min: 1550, color: '#ffd23f' },
  { name: 'PLATINUM', min: 1750, color: '#5ef0d0' },
  { name: 'DIAMOND', min: 1950, color: '#6fb6ff' },
  { name: 'MASTER', min: 2150, color: '#c46bff' },
  { name: 'GRANDMASTER', min: 2350, color: '#ff4f7a' },
];
export const PROVISIONAL_RD = 110;
export const PLACEMENT_GAMES = 5;

export function tierFor(rating, rd = 0, games = 99) {
  if (games < PLACEMENT_GAMES || rd > PROVISIONAL_RD) return { name: 'UNRANKED', color: '#8c94ad', provisional: true };
  let t = TIERS[0];
  for (const x of TIERS) if (rating >= x.min) t = x;
  return { ...t, provisional: false };
}
