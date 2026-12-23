// Glicko-2, following Glickman's paper: http://www.glicko.net/glicko/glicko2.pdf

export interface Glicko {
  rating: number;
  rd: number;
  vol: number;
}

export interface GlickoResult {
  rating: number;
  rd: number;
  /** 1 = win, 0.5 = draw, 0 = loss. */
  score: number;
}

const SCALE = 173.7178;
const EPSILON = 0.000001;

export const DEFAULT_GLICKO: Glicko = { rating: 1500, rd: 350, vol: 0.06 };

export interface GlickoOptions {
  /** System constant constraining volatility change (paper suggests 0.3–1.2). */
  tau: number;
  minRd: number;
  maxRd: number;
}

export const PUZZLE_GLICKO_OPTIONS: GlickoOptions = { tau: 0.75, minRd: 45, maxRd: 350 };

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu: number, muj: number, phij: number) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

/** One rating period. With no results, only RD grows (step 6 of the paper). */
export function glicko2Update(player: Glicko, results: GlickoResult[], opts: GlickoOptions = { tau: 0.5, minRd: 0, maxRd: 350 }): Glicko {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;
  const clampRd = (rd: number) => Math.min(opts.maxRd, Math.max(opts.minRd, rd));

  if (results.length === 0) {
    return { ...player, rd: clampRd(Math.sqrt(phi * phi + sigma * sigma) * SCALE) };
  }

  // Step 3–4: estimated variance and improvement.
  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muj = (r.rating - 1500) / SCALE;
    const phij = r.rd / SCALE;
    const e = E(mu, muj, phij);
    vInv += g(phij) ** 2 * e * (1 - e);
    deltaSum += g(phij) * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Step 5: new volatility (Illinois algorithm).
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (opts.tau * opts.tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * opts.tau) < 0) k++;
    B = a - k * opts.tau;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const newSigma = Math.exp(A / 2);

  // Steps 6–8.
  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * deltaSum;
  return { rating: newMu * SCALE + 1500, rd: clampRd(newPhi * SCALE), vol: newSigma };
}
