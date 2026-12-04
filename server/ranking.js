// Glicko-2 rating system (Mark Glickman, 2012).
// Each player has a rating (r), a rating deviation (RD: how uncertain the rating is)
// and a volatility (σ: how erratic their results are). New players have a high RD,
// so their rating moves fast; it settles as more games are played.
const SCALE = 173.7178;
const TAU = 0.5;
const EPS = 0.000001;

const g = (phi) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu, muj, phij) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

/**
 * @param {{rating:number, rd:number, volatility:number}} player
 * @param {{rating:number, rd:number, score:number}[]} results  score: 1 win, 0.5 draw, 0 loss
 * @returns {{rating:number, rd:number, volatility:number}}
 */
export function glicko2(player, results) {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.volatility;
  if (!results.length) {
    const phiStar = Math.sqrt(phi * phi + sigma * sigma);
    return { rating: player.rating, rd: Math.min(350, phiStar * SCALE), volatility: sigma };
  }
  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muj = (r.rating - 1500) / SCALE;
    const phij = r.rd / SCALE;
    const e = E(mu, muj, phij);
    const gj = g(phij);
    vInv += gj * gj * e * (1 - e);
    deltaSum += gj * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // volatility update (Illinois algorithm)
  const a = Math.log(sigma * sigma);
  const f = (x) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * Math.pow(phi * phi + v + ex, 2)) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  let guard = 0;
  while (Math.abs(B - A) > EPS && guard++ < 100) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  const newSigma = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * deltaSum;
  return {
    rating: newMu * SCALE + 1500,
    rd: Math.max(30, Math.min(350, newPhi * SCALE)),
    volatility: newSigma,
  };
}

// Convenience for a 1v1 game: returns updated [a, b].
export function rate1v1(a, b, aWon) {
  const na = glicko2(a, [{ rating: b.rating, rd: b.rd, score: aWon ? 1 : 0 }]);
  const nb = glicko2(b, [{ rating: a.rating, rd: a.rd, score: aWon ? 0 : 1 }]);
  return [na, nb];
}
