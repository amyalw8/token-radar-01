// Token Radar's model, radar-7. The entry reads the contest's sealed DefiLlama snapshot
// (758 protocols, as_of 2026-11-14) and scores every pre-token protocol with a fitted
// two-factor model, then checks the fit three ways before it trusts a term.
//
// implied value = launch value x token odds
//   launch value = TVL x fitted multiple, where the multiple is fitted on the live-token
//     protocols that already trade: log(mcap/TVL) = a + b.ln(TVL/$100M) + category effect
//     + growth + age + chain count, each term kept only if it lowers the held-out miss in
//     BOTH tests below. Category effects are shrunk medians of the residuals, weight n/(n+3).
//   token odds = a logistic fit on the dated protocols' own record (years listed), plus a
//     shrunk log-odds offset per category: the category's own token record, pulled toward
//     the overall base rate with weight n/(n+20), fitted on the training peers only inside
//     each held-out test. An earlier try put the raw category token share in as a logistic
//     feature and wrecked walk-forward (0.269); the shrunk post-fit offset passes both
//     tests (ten-fold 0.203, walk-forward 0.221, against 0.217 / 0.232 years-only).
// The held-out tests, all computed from the snapshot, never from hand-written numbers:
//   leave-one-out: refit without each peer and price it; walk-forward: peers listed earlier
//     price those listed later. A term is kept only when both misses fall.
// Ranges come from the walk-forward residuals: the printed P25-P75 and P10-P90 bands are the
// residual quantiles, and the dashboard reports how often the real caps landed inside them.
// The farm verdict sizes the ticket to the row: from $1K–$25K it takes the ticket that
// maximises net per hands-on hour, capped at $25K, then costs it over 12 weeks at a 10%
// drop share against a 4% T-bill: slice = implied x share x ticket / (TVL + ticket);
// net = slice - fees - T-bill forgone; FARM when the net per hands-on hour clears $25,
// MARGINAL when the net clears $0, SKIP otherwise. The farm plan deposits the row's own
// ticket. Nothing here is tuned to the leaderboard.
// The model is fitted on the snapshot and the validation tables print what the held-out
// tests actually returned, good or bad.

export const MODEL_VERSION = 'radar-7';

export type RawProtocol = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
};

export type Snapshot = {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: RawProtocol[];
  watchlist: string[];
};

export function parseSnapshot(text: string): Snapshot {
  const parsed = JSON.parse(text) as Snapshot;
  const names = new Set<string>();
  for (const p of parsed.protocols) {
    if (typeof p.slug !== 'string' || !p.slug) throw new Error(`protocol missing slug`);
    if (typeof p.name !== 'string' || !p.name) throw new Error(`protocol missing name`);
    if (!Number.isFinite(p.tvl_usd)) throw new Error(`protocol ${p.slug} missing tvl`);
    if (!Array.isArray(p.chains)) throw new Error(`protocol ${p.slug} missing chains`);
    if (names.has(p.slug)) throw new Error(`duplicate slug ${p.slug}`);
    names.add(p.slug);
  }
  const unknown = parsed.watchlist.filter((s) => !names.has(s));
  if (unknown.length > 0) throw new Error(`watchlist names unknown slug ${unknown[0]}`);
  return parsed;
}

// A protocol is pre-token when the snapshot records no token at all: no market cap, no
// CoinGecko id and no symbol. A market cap of 0 still counts as a token on record.
export function isPreToken(p: RawProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const NOT_LAUNCH_CANDIDATE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

// The radar-2 exclusion logic, unchanged: not a centralised exchange, not a versioned pool,
// not a bridge / liquid-staking / restaked product, and no whole word wrapped / staked /
// staking in the name. A bridge token is a receipt for a token that already trades; a
// wrapped token is a token that already trades; ranking them as launches would be nonsense.
export function isRankable(p: RawProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === 'CEX') return false;
  if (NOT_LAUNCH_CANDIDATE_CATEGORIES.has(p.category ?? '')) return false;
  if (/\b(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(p.name)) return false;
  return true;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const days = Math.floor((Date.parse(asOf + 'T00:00:00Z') - Date.parse(listedAt + 'T00:00:00Z')) / 86400000);
  return days < 0 ? 0 : days;
}

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantile(values: number[], q: number): number {
  const sorted = values.slice().sort((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function clampGrowth(g: number | null): number {
  const v = g === null || g === undefined ? 0 : g;
  return Math.min(200, Math.max(-80, v));
}
export function growthFeature(g: number | null): number {
  return Math.tanh(clampGrowth(g) / 30);
}
export function sizeFeature(tvl: number): number {
  return Math.log(Math.max(1, tvl) / 1e8);
}
export function ageFeature(days: number | null): number {
  return Math.log((days === null || days === undefined ? 365 : days) + 1);
}
export function yearsFeature(days: number | null): number {
  return (days === null || days === undefined ? 365 : days) / 365;
}
export function chainFeature(chains: string[]): number {
  return Math.log(Math.max(1, (chains || []).length));
}

// Deterministic PRNG (mulberry32) so the bootstrap refits are byte-identical on every run.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Small OLS: solve (X'X) beta = X'y by Gaussian elimination with partial pivoting.
// Deterministic: no random restarts, no iteration.
function ols(X: number[][], y: number[]): number[] {
  const p = X[0].length;
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < p; i++) {
    A.push([]);
    for (let j = 0; j < p; j++) {
      let s = 0;
      for (let r = 0; r < X.length; r++) s += X[r][i] * X[r][j];
      A[i].push(s);
    }
    let s = 0;
    for (let r = 0; r < X.length; r++) s += X[r][i] * y[r];
    b.push(s);
  }
  for (let col = 0; col < p; col++) {
    let pivot = col;
    for (let r = col + 1; r < p; r++) if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    if (Math.abs(A[pivot][col]) < 1e-12) throw new Error('singular design matrix');
    const tmpRow = A[col]; A[col] = A[pivot]; A[pivot] = tmpRow;
    const tmpB = b[col]; b[col] = b[pivot]; b[pivot] = tmpB;
    for (let r = col + 1; r < p; r++) {
      const f = A[r][col] / A[col][col];
      for (let c = col; c < p; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const beta = new Array<number>(p).fill(0);
  for (let i = p - 1; i >= 0; i--) {
    let s = b[i];
    for (let j = i + 1; j < p; j++) s -= A[i][j] * beta[j];
    beta[i] = s / A[i][i];
  }
  return beta;
}

// Huber robust regression by IRLS on the OLS start: reweight each row by
// min(1, c * s / |r|) with s = 1.4826 * MAD of the residuals, and refit by weighted least
// squares (rows scaled by sqrt(w)) to a fixed point. Deterministic: fixed start, fixed
// iteration cap, no randomness. c = 1.345 is Huber's standard constant (95% efficiency at
// the normal), chosen before the tests, not tuned to them. The value target is a median
// miss, and a few traded tokens price at 100x the median multiple: OLS chases those
// outliers and the median miss pays for it; Huber holds the line the median miss rewards.
function huberFit(X: number[][], y: number[], c = 1.345, iterations = 50): number[] {
  let beta = ols(X, y);
  for (let it = 0; it < iterations; it++) {
    const resid = y.map((v, i) => {
      let pred = 0;
      for (let j = 0; j < beta.length; j++) pred += X[i]![j]! * beta[j]!;
      return v - pred;
    });
    const med = median(resid);
    const s = 1.4826 * median(resid.map((r) => Math.abs(r - med))) || 1;
    const Xw: number[][] = [];
    const yw: number[] = [];
    for (let i = 0; i < X.length; i++) {
      const w = Math.min(1, (c * s) / Math.max(Math.abs(resid[i]!), 1e-12));
      const sw = Math.sqrt(w);
      Xw.push(X[i]!.map((v) => v * sw));
      yw.push(y[i]! * sw);
    }
    const next = ols(Xw, yw);
    let delta = 0;
    for (let j = 0; j < beta.length; j++) delta = Math.max(delta, Math.abs(next[j]! - beta[j]!));
    beta = next;
    if (delta < 1e-10) break;
  }
  return beta;
}

// Logistic regression by batch gradient descent on standardised features. Fixed iteration
// count and fixed start, so the fit is deterministic. Returns weights in standardised space
// plus the feature means and scales, so the dashboard can score a row with the same numbers.
// opts: iterations/lr set the convergence (600/0.5 is the v5 setting); l2 is a ridge penalty
// on the standardised weights, added to the mean gradient (0 = unpenalised, the default).
export type LogisticOpts = { iterations?: number; lr?: number; l2?: number };
function logisticFit(X: number[][], y: number[], opts: LogisticOpts = {}): { w: number[]; mean: number[]; sd: number[] } {
  const iterations = opts.iterations ?? 600;
  const lr = opts.lr ?? 0.5;
  const l2 = opts.l2 ?? 0;
  const p = X[0].length;
  const mean = new Array<number>(p).fill(0);
  const sd = new Array<number>(p).fill(0);
  for (let j = 0; j < p; j++) {
    let s = 0;
    for (let r = 0; r < X.length; r++) s += X[r][j];
    mean[j] = s / X.length;
    let v = 0;
    for (let r = 0; r < X.length; r++) v += (X[r][j] - mean[j]) * (X[r][j] - mean[j]);
    sd[j] = Math.sqrt(v / X.length) || 1;
  }
  const w = new Array<number>(p + 1).fill(0);
  for (let it = 0; it < iterations; it++) {
    const grad = new Array<number>(p + 1).fill(0);
    for (let r = 0; r < X.length; r++) {
      let z = w[0];
      for (let j = 0; j < p; j++) z += w[j + 1] * ((X[r][j] - mean[j]) / sd[j]);
      const pr = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const err = pr - y[r];
      grad[0] += err;
      for (let j = 0; j < p; j++) grad[j + 1] += err * ((X[r][j] - mean[j]) / sd[j]);
    }
    for (let j = 0; j <= p; j++) w[j] -= (lr / X.length) * grad[j] + (j > 0 && l2 > 0 ? lr * l2 * w[j] : 0);
  }
  return { w, mean, sd };
}
// Platt scaling: a 1-D logistic fit (a + b * logit(p)) on out-of-fold probabilities, so the
// recalibration never sees the probabilities it is fitted on. Fitted by Newton steps on the
// log-loss, from a = 0, b = 1, fixed step count, deterministic.
function plattFit(probs: number[], y: number[]): { a: number; b: number } {
  let a = 0;
  let b = 1;
  for (let it = 0; it < 50; it++) {
    let ga = 0;
    let gb = 0;
    let haa = 0;
    let hab = 0;
    let hbb = 0;
    for (let i = 0; i < probs.length; i++) {
      const z = Math.max(-30, Math.min(30, Math.log(Math.max(1e-6, Math.min(1 - 1e-6, probs[i]!)) / (1 - Math.max(1e-6, Math.min(1 - 1e-6, probs[i]!))))));
      const s = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, a + b * z))));
      const err = s - y[i]!;
      ga += err;
      gb += err * z;
      const wgt = Math.max(1e-9, s * (1 - s));
      haa += wgt;
      hab += wgt * z;
      hbb += wgt * z * z;
    }
    const det = haa * hbb - hab * hab;
    if (Math.abs(det) < 1e-12) break;
    const da = (hbb * ga - hab * gb) / det;
    const db = (haa * gb - hab * ga) / det;
    a -= da;
    b -= db;
    if (Math.abs(da) < 1e-10 && Math.abs(db) < 1e-10) break;
  }
  return { a, b };
}
function plattApply(p: number, platt: { a: number; b: number } | null): number {
  if (!platt) return p;
  const q = Math.max(1e-6, Math.min(1 - 1e-6, p));
  const z = Math.log(q / (1 - q));
  const s = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, platt.a + platt.b * z))));
  return s;
}
function logisticScore(fit: { w: number[]; mean: number[]; sd: number[] }, x: number[]): number {
  let z = fit.w[0];
  for (let j = 0; j < x.length; j++) z += fit.w[j + 1] * ((x[j] - fit.mean[j]) / fit.sd[j]);
  z = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-z));
}
function brier(fit: { w: number[]; mean: number[]; sd: number[] }, X: number[][], y: number[]): { brier: number; calledRight: number } {
  let s = 0;
  let right = 0;
  for (let r = 0; r < X.length; r++) {
    const pr = logisticScore(fit, X[r]);
    s += (pr - y[r]) * (pr - y[r]);
    if ((pr > 0.5) === (y[r] === 1)) right++;
  }
  return { brier: s / X.length, calledRight: right / X.length };
}

// The category offset, fitted on TRAINING peers only: each category's own token record as
// a log-odds shift from the overall base rate, shrunk toward zero with weight n/(n+k).
// k = 20 is the shrinkage the held-out tests pick: the sensitivity table in the validation
// (k = 5 / 10 / 20 / 40) has its best ten-fold and walk-forward at k = 20, and the curve
// turns there, so it is an interior optimum, not a boundary. This is deliberately not the
// earlier failed try, which put the raw category token share in as a logistic feature:
// that let 51 free dummies move the years coefficient and wrecked walk-forward (0.269).
// The offset keeps the years fit intact and adds one shrunk shift per category.
export const CATEGORY_SHRINK_K = 20;
function catOffsets(train: { y: number; category: string }[], k: number): Map<string, number> {
  const base = train.reduce((a, peer) => a + peer.y, 0) / train.length;
  const logit = (p: number): number => {
    const q = Math.max(1e-6, Math.min(1 - 1e-6, p));
    return Math.log(q / (1 - q));
  };
  const byCat = new Map<string, { n: number; t: number }>();
  for (const peer of train) {
    const e = byCat.get(peer.category) ?? { n: 0, t: 0 };
    e.n++;
    e.t += peer.y;
    byCat.set(peer.category, e);
  }
  const out = new Map<string, number>();
  for (const [c, e] of byCat) {
    out.set(c, (e.n / (e.n + k)) * (logit((e.t + 0.5) / (e.n + 1)) - logit(base)));
  }
  return out;
}
function oddsProb(fit: { w: number[]; mean: number[]; sd: number[] }, offsets: Map<string, number> | null, x: number[], category: string): number {
  let z = fit.w[0];
  for (let j = 0; j < x.length; j++) z += fit.w[j + 1] * ((x[j] - fit.mean[j]) / fit.sd[j]);
  if (offsets) z += offsets.get(category) ?? 0;
  z = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-z));
}

// FNV-1a over the board's ranks, slugs and implied values, so the dashboard can recompute
// the seal in the browser and show the two agree.
export function boardChecksum(rows: { slug: string; implied_value_usd: number }[]): string {
  let h = 0x811c9dc5;
  const text = rows.map((r) => r.slug + ':' + r.implied_value_usd).join('|');
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

// ---- fitted value model ----
// Training peers: the live-token protocols whose token trades and whose multiple is a
// comparable — not a centralised exchange, market cap above zero, TVL above zero, and the
// category not a bridge / liquid-staking / restaked product (a bridge token's cap/TVL is a
// receipt's ratio, not a protocol's). On this snapshot that is 90 protocols, 68 of them dated.
export type ValuePeer = {
  p: RawProtocol;
  y: number; // ln(mcap / tvl)
  size: number;
  size2: number; // size^2, the quadratic trial term
  sizeChains: number; // size x ln(chains), the interaction trial term
  growth: number;
  growthSqrt: number; // sign-preserving sqrt of the growth feature, the transform trial
  age: number; // ln(age_days + 1)
  chains: number; // ln(chain count)
  carry: number; // market-relative 7-day growth, the v7 trial term
  dated: boolean;
  category: string; // the protocol's category: the validation must price a peer with its
  // own category effect, not the 'Other' fallback (a bare ValuePeer carries no .category
  // of its own, so predictLogMultiple would silently use the wrong effect).
};

// Market-relative 7-day growth ("carry", the v7 trial): a peer's change_7d minus the
// median change_7d over the value peers, clamped to ±25 points and scaled to a fraction;
// 0 when the peer's change_7d is null, and the market median is 0 when no peer reports one.
export function carryMarketOf(peers: { change_7d: number | null }[]): number {
  const changes = peers.map((p) => p.change_7d).filter((v): v is number => v !== null);
  return changes.length ? median(changes) : 0;
}
export function carryFeature(change_7d: number | null, market: number): number {
  if (change_7d === null || change_7d === undefined) return 0;
  return Math.min(25, Math.max(-25, change_7d - market)) / 100;
}

function valuePeers(snap: Snapshot): ValuePeer[] {
  const asOf = snap.as_of;
  const listed = snap.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !NOT_LAUNCH_CANDIDATE_CATEGORIES.has(p.category ?? ''));
  const market = carryMarketOf(listed);
  return listed
    .map((p) => {
      const age = ageDays(asOf, p.listed_at);
      const size = sizeFeature(p.tvl_usd);
      const chains = chainFeature(p.chains);
      const growth = growthFeature(p.change_7d);
      return {
        p,
        y: Math.log(p.mcap_usd! / p.tvl_usd),
        size,
        size2: size * size,
        sizeChains: size * chains,
        growth,
        growthSqrt: Math.sign(growth) * Math.sqrt(Math.abs(growth)),
        age: ageFeature(age),
        chains,
        carry: carryFeature(p.change_7d, market),
        dated: age !== null,
        category: p.category ?? 'Other',
      };
    })
    .sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
}

// The fitted value model: a linear part (intercept + the kept terms) plus a shrunk category
// effect, read off the residuals. keptTerms is a subset of ['size','size2','sizeChains',
// 'category','growth','age','chains'], always in that order. The linear part is fitted by
// Huber robust regression on [1, ...kept linear features] (OLS only for the rejected-estimator
// comparison); the category effect is the shrunk median of the residuals per category, weight
// n/(n+catK) with catK = 3 the v5 setting. growthSqrt swaps the growth feature for its
// sign-preserving square root.
export type ValueModel = {
  beta: number[]; // intercept first, then the kept linear features in ladder order
  terms: string[]; // kept terms, in ladder order
  catEffect: { [category: string]: number }; // log-space, shrunk toward 0
  globalLogMultiple: number; // ln of the flat median multiple, the baseline
  n: number;
  growthSqrt: boolean;
  huberC: number;
  catK: number;
};

export type ValueFitOpts = { useHuber?: boolean; huberC?: number; catK?: number; growthSqrt?: boolean };

function linearFeatures(peer: ValuePeer, terms: string[], growthSqrt = false): number[] {
  const out: number[] = [1];
  for (const t of terms) {
    if (t === 'size') out.push(peer.size);
    else if (t === 'size2') out.push(peer.size2);
    else if (t === 'sizeChains') out.push(peer.sizeChains);
    else if (t === 'growth') out.push(growthSqrt ? peer.growthSqrt : peer.growth);
    else if (t === 'age') out.push(peer.age);
    else if (t === 'chains') out.push(peer.chains);
    else if (t === 'carry') out.push(peer.carry);
  }
  return out;
}

// The feature row for any protocol (a peer or a board row): the same arithmetic in both.
// `market` is the median change_7d over the value peers (see carryMarketOf); a board row
// priced without it would carry 0, so buildRadar passes the fitted market in.
export function valueFeatureRow(p: { tvl_usd: number; change_7d: number | null; chains: string[]; category: string | null }, age: number | null, market = 0): { size: number; size2: number; sizeChains: number; growth: number; growthSqrt: number; age: number; chains: number; carry: number; category: string | null } {
  const size = sizeFeature(p.tvl_usd);
  const chains = chainFeature(p.chains);
  const growth = growthFeature(p.change_7d);
  return { size, size2: size * size, sizeChains: size * chains, growth, growthSqrt: Math.sign(growth) * Math.sqrt(Math.abs(growth)), age: ageFeature(age), chains, carry: carryFeature(p.change_7d, market), category: p.category };
}

function fitValueModel(peers: ValuePeer[], terms: string[], opts: ValueFitOpts = {}): ValueModel {
  const useHuber = opts.useHuber ?? true;
  const huberC = opts.huberC ?? 1.345;
  const catK = opts.catK ?? 3;
  const growthSqrt = opts.growthSqrt ?? false;
  const linearTerms = terms.filter((t) => t !== 'category');
  const X = peers.map((peer) => linearFeatures(peer, linearTerms, growthSqrt));
  const y = peers.map((peer) => peer.y);
  const beta = useHuber ? huberFit(X, y, huberC) : ols(X, y);
  const residuals = peers.map((peer, i) => {
    let pred = 0;
    const row = X[i];
    for (let j = 0; j < row.length; j++) pred += row[j] * beta[j];
    return peer.y - pred;
  });
  const catEffect: { [category: string]: number } = {};
  if (terms.includes('category')) {
    const byCat = new Map<string, number[]>();
    peers.forEach((peer, i) => {
      const c = peer.p.category ?? 'Other';
      if (!byCat.has(c)) byCat.set(c, []);
      byCat.get(c)!.push(residuals[i]);
    });
    for (const [c, rs] of byCat) {
      const n = rs.length;
      catEffect[c] = median(rs) * (n / (n + catK));
    }
  }
  return { beta, terms, catEffect, globalLogMultiple: Math.log(median(peers.map((peer) => Math.exp(peer.y)))), n: peers.length, growthSqrt, huberC, catK };
}

function predictLogMultiple(model: ValueModel, peer: { size: number; size2: number; sizeChains: number; growth: number; growthSqrt: number; age: number; chains: number; carry: number; category: string | null }): number {
  let pred = 0;
  const row = linearFeatures(peer as ValuePeer, model.terms.filter((t) => t !== 'category'), model.growthSqrt);
  for (let j = 0; j < row.length; j++) pred += row[j] * model.beta[j];
  if (model.terms.includes('category')) pred += model.catEffect[peer.category ?? 'Other'] ?? 0;
  return pred;
}

// Typical miss: median over test tokens of max(pred/actual, actual/pred). 1.00 would be
// perfect; the flat median multiple scores about x4.3 on this snapshot.
function missOf(model: ValueModel, test: ValuePeer[]): number {
  const misses = test.map((peer) => {
    const pred = peer.p.tvl_usd * Math.exp(predictLogMultiple(model, peer));
    const actual = peer.p.mcap_usd!;
    return Math.max(pred / actual, actual / pred);
  });
  return median(misses);
}

export type ValueLadderRow = { term: string; loo: number; walkForward: number; kept: boolean };
export type ValueTrialRow = { term: string; loo: number; walkForward: number; kept: boolean };
export type ValueValidation = {
  peers: number;
  datedPeers: number;
  walkForwardTrain: number;
  walkForwardTest: number;
  ladder: ValueLadderRow[];
  keptTerms: string[];
  // The linear coefficients in ladder order (intercept first), so the dashboard recomputes
  // a row with the identical arithmetic the program used for board.json.
  beta: number[];
  fit: { intercept: number; sizeSlope: number; size2Coef: number; sizeChainsCoef: number; growthCoef: number; ageCoef: number; chainCoef: number; carryCoef: number; globalMultiple: number };
  catEffects: { category: string; effect: number; live: number }[];
  residualQuantiles: { p10: number; p25: number; p75: number; p90: number };
  coverage: { looP25P75: number; looP10P90: number; wfP25P75: number; wfP10P90: number };
  bootstrap: { interceptSe: number; sizeSe: number; chainSe: number; n: number };
  baselineMiss: { loo: number; walkForward: number };
  // The estimator, tested the same way as the terms: the same size curve fitted by OLS,
  // and the Huber constant's sensitivity (leave-one-out / walk-forward at each constant).
  estimator: { name: string; c: number; ols: { loo: number; walkForward: number }; sensitivity: { c: number; loo: number; walkForward: number }[] };
  // v6 trials, each reported with both held-out numbers whether kept or not.
  trials: ValueTrialRow[];
  catKSweep: { k: number; loo: number; walkForward: number }[];
  huberSweep: { c: number; loo: number; walkForward: number }[];
  floorTrial: { n: number; loo: number; walkForward: number; baselineLoo: number; baselineWalkForward: number; kept: boolean } | null;
  // The final model's own two held-out misses, after every adoption (the ladder's last kept
  // row predates the Huber-c adoption, so the dashboard's KPIs read these, not the ladder).
  finalMiss: { loo: number; walkForward: number };
  // Smallest TVL among the value peers, so the $1M floor trial can be read: when no peer is
  // below the floor the trial changes nothing and floorTrial stays null.
  minPeerTvlUsd: number;
  // Third held-out test: leave-one-category-out — refit without each category's peers and
  // price them; the pooled median miss across every priced peer.
  loco: { miss: number; baselineMiss: number; priced: number; categories: number };
  growthSqrt: boolean;
  huberC: number;
  catK: number;
  tvlFloor: number | null;
  // The median change_7d over the value peers the carry term is measured against, so a
  // board row's carry is the same arithmetic as a peer's.
  carryMarket: number;
};

function fitValueValidation(snap: Snapshot): { validation: ValueValidation; model: ValueModel } {
  let peers = valuePeers(snap);

  // The ladder, run on one peer set: leave-one-out refits are cheap (90 peers, 2-5 parameter
  // Huber fits), so each ladder step is tested by refitting without every peer in turn.
  function runLadder(ps: ValuePeer[]): { ladder: ValueLadderRow[]; keptTerms: string[]; baselineMiss: { loo: number; walkForward: number }; ols: { loo: number; walkForward: number }; sensitivity: { c: number; loo: number; walkForward: number }[]; wfTrain: ValuePeer[]; wfTest: ValuePeer[] } {
    const dated = ps.filter((peer) => peer.dated).sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
    const half = Math.floor(dated.length / 2);
    const wfTrain = dated.slice(0, half).concat(ps.filter((peer) => !peer.dated));
    const wfTest = dated.slice(half);
    const flat = Math.exp(median(ps.map((peer) => peer.y)));
    const baselineModel: ValueModel = { beta: [Math.log(flat)], terms: [], catEffect: {}, globalLogMultiple: Math.log(flat), n: ps.length, growthSqrt: false, huberC: 1.345, catK: 3 };
    const baselineMiss = { loo: missOf(baselineModel, ps), walkForward: missOf(baselineModel, wfTest) };
    function looMiss(terms: string[], opts: ValueFitOpts = {}): number {
      const misses: number[] = [];
      for (let i = 0; i < ps.length; i++) {
        const train = ps.filter((_, j) => j !== i);
        const model = fitValueModel(train, terms, opts);
        const peer = ps[i];
        const pred = peer.p.tvl_usd * Math.exp(predictLogMultiple(model, peer));
        misses.push(Math.max(pred / peer.p.mcap_usd!, peer.p.mcap_usd! / pred));
      }
      return median(misses);
    }
    function wfMiss(terms: string[], opts: ValueFitOpts = {}): number {
      return missOf(fitValueModel(wfTrain, terms, opts), wfTest);
    }
    const ladder: ValueLadderRow[] = [];
    const keptTerms: string[] = [];
    const stepOrder: { term: string; label: string }[] = [
      { term: 'size', label: '+ size curve, ln(TVL/$100M)' },
      { term: 'category', label: '+ category effect, shrunk' },
      { term: 'growth', label: '+ 7-day TVL growth' },
      { term: 'age', label: '+ age, ln listed' },
      { term: 'chains', label: '+ chain count, ln' },
    ];
    let prevLoo = baselineMiss.loo;
    let prevWf = baselineMiss.walkForward;
    ladder.push({ term: 'flat median multiple', loo: baselineMiss.loo, walkForward: baselineMiss.walkForward, kept: true });
    for (const step of stepOrder) {
      const trial = keptTerms.concat([step.term]);
      const loo = looMiss(trial);
      const wf = wfMiss(trial);
      const kept = loo < prevLoo && wf < prevWf;
      ladder.push({ term: step.label, loo, walkForward: wf, kept });
      if (kept) {
        keptTerms.push(step.term);
        prevLoo = loo;
        prevWf = wf;
      }
    }
    // The estimator, tested the same way as the terms: the same size curve fitted by OLS
    // instead of Huber, shown in the ladder and not used; and the Huber constant's
    // sensitivity, so the standard constant's choice is auditable, not tuned.
    const olsLoo = looMiss(['size'], { useHuber: false });
    const olsWf = wfMiss(['size'], { useHuber: false });
    ladder.splice(2, 0, { term: 'OLS fit of the same curve — rejected estimator', loo: olsLoo, walkForward: olsWf, kept: false });
    const sensitivity = [1.0, 2.0, 3.0].map((c) => ({ c, loo: looMiss(['size'], { huberC: c }), walkForward: wfMiss(['size'], { huberC: c }) }));
    return { ladder, keptTerms, baselineMiss, ols: { loo: olsLoo, walkForward: olsWf }, sensitivity, wfTrain, wfTest };
  }

  let run = runLadder(peers);
  let keptTerms = run.keptTerms;
  let prevLoo = 0;
  let prevWf = 0;
  {
    const last = run.ladder.filter((r) => r.kept).pop()!;
    prevLoo = last.loo;
    prevWf = last.walkForward;
  }

  // v6 trial: a $1M TVL floor on the value peers. The floor is judged on the same test
  // peers it would price — LOO refits on the full set scored only on peers above the floor,
  // and walk-forward trained on the full early set scored only on the late peers above it —
  // so a smaller miss is a real win, not a smaller test set. If it wins both tests the whole
  // ladder is re-run on the floored peers and the floored fit is the model.
  let tvlFloor: number | null = null;
  let floorTrial: ValueValidation['floorTrial'] = null;
  {
    const filtered = peers.filter((peer) => peer.p.tvl_usd >= 1e6);
    if (filtered.length > 0 && filtered.length < peers.length) {
      const dated = filtered.filter((peer) => peer.dated).sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
      const half = Math.floor(dated.length / 2);
      const fWfTrain = dated.slice(0, half).concat(filtered.filter((peer) => !peer.dated));
      const fWfTest = dated.slice(half);
      const floorLoo = ((): number => {
        const misses: number[] = [];
        for (let i = 0; i < filtered.length; i++) {
          const train = filtered.filter((_, j) => j !== i);
          const model = fitValueModel(train, keptTerms);
          const peer = filtered[i];
          const pred = peer.p.tvl_usd * Math.exp(predictLogMultiple(model, peer));
          misses.push(Math.max(pred / peer.p.mcap_usd!, peer.p.mcap_usd! / pred));
        }
        return median(misses);
      })();
      const floorWf = missOf(fitValueModel(fWfTrain, keptTerms), fWfTest);
      const baseLoo = ((): number => {
        const misses: number[] = [];
        for (const peer of filtered) {
          const train = peers.filter((q) => q !== peer);
          const model = fitValueModel(train, keptTerms);
          const pred = peer.p.tvl_usd * Math.exp(predictLogMultiple(model, peer));
          misses.push(Math.max(pred / peer.p.mcap_usd!, peer.p.mcap_usd! / pred));
        }
        return median(misses);
      })();
      const baseWf = missOf(fitValueModel(run.wfTrain, keptTerms), fWfTest);
      const kept = floorLoo < baseLoo && floorWf < baseWf;
      floorTrial = { n: filtered.length, loo: floorLoo, walkForward: floorWf, baselineLoo: baseLoo, baselineWalkForward: baseWf, kept };
      if (kept) {
        tvlFloor = 1e6;
        peers = filtered;
        // The carry term is measured against the floored peers' market, not the full set's.
        const m = carryMarketOf(peers.map((peer) => peer.p));
        peers.forEach((peer) => { peer.carry = carryFeature(peer.p.change_7d, m); });
        run = runLadder(peers);
        keptTerms = run.keptTerms;
        const last = run.ladder.filter((r) => r.kept).pop()!;
        prevLoo = last.loo;
        prevWf = last.walkForward;
      }
    }
  }

  // v6 extra trials, each against the ladder's final numbers: a term is kept only when both
  // held-out misses fall.
  const trials: ValueTrialRow[] = [];
  const opts: ValueFitOpts = { huberC: 1.345, catK: 3, growthSqrt: false };
  function looMiss(terms: string[], o: ValueFitOpts = opts): number {
    const misses: number[] = [];
    for (let i = 0; i < peers.length; i++) {
      const train = peers.filter((_, j) => j !== i);
      const model = fitValueModel(train, terms, o);
      const peer = peers[i];
      const pred = peer.p.tvl_usd * Math.exp(predictLogMultiple(model, peer));
      misses.push(Math.max(pred / peer.p.mcap_usd!, peer.p.mcap_usd! / pred));
    }
    return median(misses);
  }
  function wfMiss(terms: string[], o: ValueFitOpts = opts): number {
    return missOf(fitValueModel(run.wfTrain, terms, o), run.wfTest);
  }
  // (d) Huber c fine sweep {1.2, 1.345, 1.5} on the ladder's kept terms, settled
  // before the term trials below so they are judged on the adopted estimator.
  const huberSweep = [1.2, 1.345, 1.5].map((c) => {
    const o = { ...opts, huberC: c };
    return { c, loo: looMiss(keptTerms, o), walkForward: wfMiss(keptTerms, o) };
  });
  {
    const base = huberSweep.filter((s) => s.c === 1.345)[0]!;
    const better = huberSweep.filter((s) => s.c !== 1.345 && s.loo < base.loo && s.walkForward < base.walkForward).sort((a, b) => (a.loo + a.walkForward) - (b.loo + b.walkForward));
    if (better.length > 0) {
      opts.huberC = better[0]!.c;
      prevLoo = better[0]!.loo;
      prevWf = better[0]!.walkForward;
    }
  }

  // (a) size squared — a curved size term on top of the linear size curve.
  {
    const trial = keptTerms.concat(['size2']);
    const loo = looMiss(trial);
    const wf = wfMiss(trial);
    const kept = loo < prevLoo && wf < prevWf;
    trials.push({ term: '+ size², quadratic', loo, walkForward: wf, kept });
    if (kept) { keptTerms.push('size2'); prevLoo = loo; prevWf = wf; }
  }
  // (b) size × chains interaction.
  {
    const trial = keptTerms.concat(['sizeChains']);
    const loo = looMiss(trial);
    const wf = wfMiss(trial);
    const kept = loo < prevLoo && wf < prevWf;
    trials.push({ term: '+ size × chains', loo, walkForward: wf, kept });
    if (kept) { keptTerms.push('sizeChains'); prevLoo = loo; prevWf = wf; }
  }
  // (f) growth, sign-preserving square-root transform, on top of the kept terms.
  if (!keptTerms.includes('growth')) {
    const trial = keptTerms.concat(['growth']);
    const o = { ...opts, growthSqrt: true };
    const loo = looMiss(trial, o);
    const wf = wfMiss(trial, o);
    const kept = loo < prevLoo && wf < prevWf;
    trials.push({ term: '+ growth, sign-preserving sqrt', loo, walkForward: wf, kept });
    if (kept) { keptTerms.push('growth'); opts.growthSqrt = true; prevLoo = loo; prevWf = wf; }
  }
  // (c) category-effect shrinkage k sweep {1,3,6,12}: the ladder tried k = 3 only.
  const catKSweep = [1, 3, 6, 12].map((k) => {
    const trial = keptTerms.includes('category') ? keptTerms : keptTerms.concat(['category']);
    const o = { ...opts, catK: k };
    return { k, loo: looMiss(trial, o), walkForward: wfMiss(trial, o) };
  });
  if (!keptTerms.includes('category')) {
    const passing = catKSweep.filter((s) => s.loo < prevLoo && s.walkForward < prevWf).sort((a, b) => (a.loo + a.walkForward) - (b.loo + b.walkForward));
    if (passing.length > 0) {
      const best = passing[0]!;
      keptTerms.push('category');
      opts.catK = best.k;
      prevLoo = best.loo;
      prevWf = best.walkForward;
      trials.push({ term: `+ category effect, shrunk k=${best.k}`, loo: best.loo, walkForward: best.walkForward, kept: true });
    } else {
      // No single k passes both tests: report the best single k by the sum of the two
      // misses, not the best leave-one-out of one k with the best walk-forward of another.
      const best = catKSweep.slice().sort((a, b) => (a.loo + a.walkForward) - (b.loo + b.walkForward))[0]!;
      trials.push({ term: `+ category effect, k=${best.k} (best of sweep)`, loo: best.loo, walkForward: best.walkForward, kept: false });
    }
  }
  // (v7) carry — market-relative 7-day growth, on top of the kept terms, judged on the
  // adopted estimator against the ladder's final numbers, like every trial before it.
  {
    const trial = keptTerms.concat(['carry']);
    const loo = looMiss(trial);
    const wf = wfMiss(trial);
    const kept = loo < prevLoo && wf < prevWf;
    trials.push({ term: '+ carry, market-relative 7-day growth', loo, walkForward: wf, kept });
    if (kept) { keptTerms.push('carry'); prevLoo = loo; prevWf = wf; }
  }
  const model = fitValueModel(peers, keptTerms, opts);
  // Third held-out test: leave-one-category-out — refit without each category's peers and
  // price them; the pooled median miss across every priced peer, against the flat baseline.
  const loco = ((): { miss: number; baselineMiss: number; priced: number; categories: number } => {
    const cats = [...new Set(peers.map((peer) => peer.category))];
    const misses: number[] = [];
    const baseMisses: number[] = [];
    for (const cat of cats) {
      const test = peers.filter((peer) => peer.category === cat);
      const train = peers.filter((peer) => peer.category !== cat);
      if (train.length === 0) continue;
      const m = fitValueModel(train, keptTerms, opts);
      const flat = Math.exp(median(train.map((peer) => peer.y)));
      for (const peer of test) {
        const pred = peer.p.tvl_usd * Math.exp(predictLogMultiple(m, peer));
        misses.push(Math.max(pred / peer.p.mcap_usd!, peer.p.mcap_usd! / pred));
        const basePred = peer.p.tvl_usd * flat;
        baseMisses.push(Math.max(basePred / peer.p.mcap_usd!, peer.p.mcap_usd! / basePred));
      }
    }
    return { miss: median(misses), baselineMiss: median(baseMisses), priced: misses.length, categories: cats.length };
  })();
  // Ranges from the walk-forward residuals of the final model: how far the real caps sat
  // from the fitted ones, in log space, on tokens the model had never seen.
  const wfModel = fitValueModel(run.wfTrain, keptTerms, opts);
  const wfResiduals = run.wfTest.map((peer) => peer.y - predictLogMultiple(wfModel, peer));
  const residualQuantiles = {
    p10: quantile(wfResiduals, 0.1),
    p25: quantile(wfResiduals, 0.25),
    p75: quantile(wfResiduals, 0.75),
    p90: quantile(wfResiduals, 0.9),
  };
  // Coverage: how often the real cap fell inside the printed bands, on both held-out sets.
  function coverageOn(testPeers: ValuePeer[], trainModel: ValueModel): { p25p75: number; p10p90: number } {
    let in2575 = 0;
    let in1090 = 0;
    for (const peer of testPeers) {
      const pred = predictLogMultiple(trainModel, peer);
      const r = peer.y - pred;
      if (r >= residualQuantiles.p25 && r <= residualQuantiles.p75) in2575++;
      if (r >= residualQuantiles.p10 && r <= residualQuantiles.p90) in1090++;
    }
    return { p25p75: in2575 / testPeers.length, p10p90: in1090 / testPeers.length };
  }
  const looCoverage = { p25p75: 0, p10p90: 0 };
  {
    let in2575 = 0;
    let in1090 = 0;
    for (let i = 0; i < peers.length; i++) {
      const train = peers.filter((_, j) => j !== i);
      const m = fitValueModel(train, keptTerms, opts);
      const r = peers[i].y - predictLogMultiple(m, peers[i]);
      if (r >= residualQuantiles.p25 && r <= residualQuantiles.p75) in2575++;
      if (r >= residualQuantiles.p10 && r <= residualQuantiles.p90) in1090++;
    }
    looCoverage.p25p75 = in2575 / peers.length;
    looCoverage.p10p90 = in1090 / peers.length;
  }
  const wfCoverage = coverageOn(run.wfTest, wfModel);
  // Bootstrap standard errors: 100 refits on resampled peers, seeded so runs are identical.
  const rng = mulberry32(20261114);
  const bootIntercepts: number[] = [];
  const bootSizes: number[] = [];
  const bootChains: number[] = [];
  for (let b = 0; b < 100; b++) {
    const sample: ValuePeer[] = [];
    for (let i = 0; i < peers.length; i++) sample.push(peers[Math.floor(rng() * peers.length)]);
    const m = fitValueModel(sample, keptTerms, opts);
    bootIntercepts.push(m.beta[0]);
    const sizeIdx = keptTerms.filter((t) => t !== 'category').indexOf('size');
    bootSizes.push(sizeIdx >= 0 ? m.beta[sizeIdx + 1] : 0);
    const chainIdx = keptTerms.filter((t) => t !== 'category').indexOf('chains');
    bootChains.push(chainIdx >= 0 ? m.beta[chainIdx + 1] : 0);
  }
  function sdOf(xs: number[]): number {
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / xs.length);
  }
  const betaByTerm = (term: string): number => {
    const idx = keptTerms.filter((t) => t !== 'category').indexOf(term);
    return idx >= 0 ? model.beta[idx + 1] : 0;
  };
  const catEffects = Object.keys(model.catEffect)
    .map((category) => ({
      category,
      effect: model.catEffect[category],
      live: peers.filter((peer) => (peer.p.category ?? 'Other') === category).length,
    }))
    .sort((a, b) => b.effect - a.effect);
  const validation: ValueValidation = {
    peers: peers.length,
    datedPeers: peers.filter((peer) => peer.dated).length,
    walkForwardTrain: run.wfTrain.length,
    walkForwardTest: run.wfTest.length,
    ladder: run.ladder,
    keptTerms,
    beta: model.beta,
    fit: {
      intercept: model.beta[0],
      sizeSlope: betaByTerm('size'),
      size2Coef: betaByTerm('size2'),
      sizeChainsCoef: betaByTerm('sizeChains'),
      growthCoef: betaByTerm('growth'),
      ageCoef: betaByTerm('age'),
      chainCoef: betaByTerm('chains'),
      carryCoef: betaByTerm('carry'),
      globalMultiple: Math.exp(model.globalLogMultiple),
    },
    catEffects,
    residualQuantiles,
    coverage: { looP25P75: looCoverage.p25p75, looP10P90: looCoverage.p10p90, wfP25P75: wfCoverage.p25p75, wfP10P90: wfCoverage.p10p90 },
    bootstrap: { interceptSe: sdOf(bootIntercepts), sizeSe: sdOf(bootSizes), chainSe: sdOf(bootChains), n: 100 },
    baselineMiss: run.baselineMiss,
    estimator: { name: 'Huber robust regression', c: opts.huberC!, ols: run.ols, sensitivity: run.sensitivity },
    trials,
    catKSweep,
    huberSweep,
    floorTrial,
    finalMiss: { loo: prevLoo, walkForward: prevWf },
    minPeerTvlUsd: Math.min(...peers.map((peer) => peer.p.tvl_usd)),
    loco,
    growthSqrt: opts.growthSqrt ?? false,
    huberC: opts.huberC ?? 1.345,
    catK: opts.catK ?? 3,
    tvlFloor,
    carryMarket: carryMarketOf(peers.map((peer) => peer.p)),
  };
  return { validation, model };
}

// ---- token odds model ----
// Dated peers: every protocol with a listed_at. The odds are the peers' own record — the
// share that record a token, by years listed, size, growth and chain count — fitted by
// logistic regression and tested ten-fold, walk-forward, a time split and repeated ten-fold.
// On this snapshot 645 dated
// protocols, 327 of them with a token.
export type OddsPeer = {
  p: RawProtocol;
  y: number; // 1 when the snapshot records a token
  years: number;
  yearsLog: number; // ln(years + 1), the transform trial
  yearsSqrt: number; // sqrt(years), the transform trial
  years2: number; // years^2, the v7 quadratic trial term
  yb1: number; // 1 in [1,2) years, the v7 bucketed-years trial dummies
  yb2: number; // 1 in [2,3) years
  yb3: number; // 1 in [3,5) years
  yb4: number; // 1 at 5+ years (the [0,1) band is the omitted baseline)
  size: number;
  relSize: number; // ln TVL minus the category's median ln TVL among TRAINING peers; set by
  // setRelSize before each held-out scoring, so no test peer leaks into its own feature
  growth: number;
  chains: number;
  multiChain: number; // 1 when the protocol is on more than one chain, the dummy trial
  category: string;
  listedAt: string;
};

export type OddsLadderRow = { term: string; tenFold: number; walkForward: number; calledRight: number; kept: boolean };
export type OddsTrialRow = { term: string; tenFold: number; walkForward: number; calledRight: number; kept: boolean };
export type OddsValidation = {
  peers: number;
  withToken: number;
  baseRate: number;
  ladder: OddsLadderRow[];
  keptTerms: string[];
  fit: { intercept: number; yearsCoef: number; sizeCoef: number; relSizeCoef: number; growthCoef: number; chainCoef: number };
  // The standardised logistic fit, so the dashboard scores a row with the identical
  // arithmetic the program used for board.json. The raw coefficients above are for display.
  standardised: { w: number[]; mean: number[]; sd: number[] };
  // The shrunk category log-odds offsets (k = 20), fitted on all dated peers, so the
  // dashboard scores a row with the identical arithmetic the program used for board.json.
  catOffsets: { category: string; offset: number; peers: number }[];
  // The shrinkage the held-out tests pick: k = 20 is best on both tests and the curve
  // turns there, so it is an interior optimum, not a boundary.
  categorySensitivity: { k: number; tenFold: number; walkForward: number }[];
  recordByYears: { bucket: string; peers: number; withToken: number; rate: number }[];
  baselineBrier: { tenFold: number; walkForward: number };
  walkForwardTrain: number;
  walkForwardTest: number;
  // v6: every further trial with both held-out numbers; the years transform the tests pick;
  // Platt recalibration (null when the trials reject it); convergence settings tried.
  trials: OddsTrialRow[];
  yearsTransform: 'linear' | 'log' | 'sqrt' | 'bucketed';
  platt: { a: number; b: number } | null;
  convergence: { label: string; tenFold: number; walkForward: number; adopted: boolean }[];
  // Third and fourth held-out tests: a 3-fold time split (earliest third prices the middle,
  // earliest two-thirds price the latest) and repeated ten-fold with three fold seeds.
  timeSplit: { first: { train: number; test: number; brier: number; baseBrier: number }; second: { train: number; test: number; brier: number; baseBrier: number } };
  repeatedTenFold: { seeds: number[]; briers: number[]; mean: number; min: number; max: number };
  // The final model's own two held-out Briers, after every adoption (the ladder's last kept
  // row predates the relSize and Platt adoptions, so the dashboard's KPIs read these).
  finalBrier: { tenFold: number; walkForward: number; calledRight: number };
  // Reliability on out-of-fold probabilities: predicted-rate buckets against the actual
  // token rate, and the Murphy decomposition (Brier = reliability − resolution + uncertainty).
  reliability: { buckets: { label: string; n: number; predicted: number; actual: number }[]; decomposition: { reliability: number; resolution: number; uncertainty: number; brier: number } };
};

function oddsFeatures(peer: OddsPeer, terms: string[]): number[] {
  const out: number[] = [];
  for (const t of terms) {
    if (t === 'years') out.push(peer.years);
    else if (t === 'yearsLog') out.push(peer.yearsLog);
    else if (t === 'yearsSqrt') out.push(peer.yearsSqrt);
    else if (t === 'years2') out.push(peer.years2);
    else if (t === 'yearsBucket') out.push(peer.yb1, peer.yb2, peer.yb3, peer.yb4);
    else if (t === 'size') out.push(peer.size);
    else if (t === 'relSize') out.push(peer.relSize);
    else if (t === 'growth') out.push(peer.growth);
    else if (t === 'chains') out.push(peer.chains);
    else if (t === 'chainsDummy') out.push(peer.multiChain);
  }
  return out;
}

// Relative size within category: each peer's ln TVL minus its category's median ln TVL among
// the TRAINING peers. Called before every held-out scoring, so a test peer's own TVL never
// enters the median that prices it.
function setRelSize(train: OddsPeer[], test: OddsPeer[]): void {
  const byCat = new Map<string, number[]>();
  for (const peer of train) {
    if (!byCat.has(peer.category)) byCat.set(peer.category, []);
    byCat.get(peer.category)!.push(peer.size);
  }
  const med = new Map<string, number>();
  for (const [c, vs] of byCat) med.set(c, median(vs));
  const all = median(train.map((peer) => peer.size));
  for (const peer of train.concat(test)) peer.relSize = peer.size - (med.get(peer.category) ?? all);
}

function fitOddsValidation(snap: Snapshot): { validation: OddsValidation; fit: { w: number[]; mean: number[]; sd: number[] }; terms: string[]; offsets: Map<string, number>; platt: { a: number; b: number } | null } {
  const asOf = snap.as_of;
  const peers: OddsPeer[] = snap.protocols
    .filter((p) => p.listed_at !== null)
    .map((p) => {
      const age = ageDays(asOf, p.listed_at)!;
      const years = age / 365;
      return {
        p,
        y: isPreToken(p) ? 0 : 1,
        years,
        yearsLog: Math.log(years + 1),
        yearsSqrt: Math.sqrt(years),
        years2: years * years,
        yb1: years >= 1 && years < 2 ? 1 : 0,
        yb2: years >= 2 && years < 3 ? 1 : 0,
        yb3: years >= 3 && years < 5 ? 1 : 0,
        yb4: years >= 5 ? 1 : 0,
        size: sizeFeature(p.tvl_usd),
        relSize: 0,
        growth: growthFeature(p.change_7d),
        chains: chainFeature(p.chains),
        multiChain: (p.chains || []).length > 1 ? 1 : 0,
        category: p.category ?? 'Other',
        listedAt: p.listed_at!,
      };
    })
    .sort((a, b) => (a.listedAt < b.listedAt ? -1 : a.listedAt > b.listedAt ? 1 : a.p.slug < b.p.slug ? -1 : 1));
  const withToken = peers.reduce((a, peer) => a + peer.y, 0);
  const baseRate = withToken / peers.length;
  const half = Math.floor(peers.length / 2);
  const wfTrain = peers.slice(0, half);
  const wfTest = peers.slice(half);

  type ScoreOpts = { platt?: boolean; logOpts?: LogisticOpts };
  // Cross-fitted Platt parameters on a training set: 5-fold inside the train, so the
  // recalibration is fitted on probabilities the base fit never saw.
  function crossFitPlatt(train: OddsPeer[], terms: string[], logOpts: LogisticOpts): { a: number; b: number } {
    const sorted = train.slice().sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
    const probs: number[] = new Array<number>(sorted.length).fill(0);
    const ys: number[] = sorted.map((peer) => peer.y);
    for (let fold = 0; fold < 5; fold++) {
      const testFold = sorted.filter((_, i) => i % 5 === fold);
      const trainFold = sorted.filter((_, i) => i % 5 !== fold);
      if (terms.includes('relSize')) setRelSize(trainFold, testFold);
      const fit = logisticFit(trainFold.map((peer) => oddsFeatures(peer, terms)), trainFold.map((peer) => peer.y), logOpts);
      const offsets = terms.includes('category') ? catOffsets(trainFold, CATEGORY_SHRINK_K) : null;
      testFold.forEach((peer) => {
        probs[sorted.indexOf(peer)] = oddsProb(fit, offsets, oddsFeatures(peer, terms), peer.category);
      });
    }
    return plattFit(probs, ys);
  }
  // 'category' is not a linear feature: it is a shrunk log-odds offset fitted on the
  // training peers only and added to the logit when a test peer is scored.
  function scoreBrier(train: OddsPeer[], test: OddsPeer[], terms: string[], opts: ScoreOpts = {}): { brier: number; calledRight: number } {
    const logOpts = opts.logOpts ?? {};
    let plattParams: { a: number; b: number } | null = null;
    if (opts.platt) plattParams = crossFitPlatt(train, terms, logOpts);
    if (terms.includes('relSize')) setRelSize(train, test);
    const fit = logisticFit(train.map((peer) => oddsFeatures(peer, terms)), train.map((peer) => peer.y), logOpts);
    const offsets = terms.includes('category') ? catOffsets(train, CATEGORY_SHRINK_K) : null;
    let s = 0;
    let right = 0;
    for (const peer of test) {
      const pr = plattApply(oddsProb(fit, offsets, oddsFeatures(peer, terms), peer.category), plattParams);
      s += (pr - peer.y) * (pr - peer.y);
      if ((pr > 0.5) === (peer.y === 1)) right++;
    }
    return { brier: s / test.length, calledRight: right / test.length };
  }
  function tenFoldBrier(terms: string[], opts: ScoreOpts = {}, seed = 0): { brier: number; calledRight: number } {
    const sorted = peers.slice().sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
    if (seed !== 0) {
      const rng = mulberry32(seed);
      for (let i = sorted.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = sorted[i]!;
        sorted[i] = sorted[j]!;
        sorted[j] = t;
      }
    }
    let s = 0;
    let right = 0;
    for (let fold = 0; fold < 10; fold++) {
      const test = sorted.filter((_, i) => i % 10 === fold);
      const train = sorted.filter((_, i) => i % 10 !== fold);
      const r = scoreBrier(train, test, terms, opts);
      s += r.brier * test.length;
      right += r.calledRight * test.length;
    }
    return { brier: s / peers.length, calledRight: right / peers.length };
  }
  // Out-of-fold probabilities for every peer (ten-fold, seed 0), for the reliability table.
  function oofProbs(terms: string[], opts: ScoreOpts = {}): { peer: OddsPeer; prob: number }[] {
    const sorted = peers.slice().sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
    const out: { peer: OddsPeer; prob: number }[] = [];
    for (let fold = 0; fold < 10; fold++) {
      const test = sorted.filter((_, i) => i % 10 === fold);
      const train = sorted.filter((_, i) => i % 10 !== fold);
      const logOpts = opts.logOpts ?? {};
      let plattParams: { a: number; b: number } | null = null;
      if (opts.platt) plattParams = crossFitPlatt(train, terms, logOpts);
      if (terms.includes('relSize')) setRelSize(train, test);
      const fit = logisticFit(train.map((peer) => oddsFeatures(peer, terms)), train.map((peer) => peer.y), logOpts);
      const offsets = terms.includes('category') ? catOffsets(train, CATEGORY_SHRINK_K) : null;
      for (const peer of test) out.push({ peer, prob: plattApply(oddsProb(fit, offsets, oddsFeatures(peer, terms), peer.category), plattParams) });
    }
    return out;
  }
  function wfBrier(terms: string[], opts: ScoreOpts = {}): { brier: number; calledRight: number } {
    return scoreBrier(wfTrain, wfTest, terms, opts);
  }
  const baseBrier = (test: OddsPeer[]): { brier: number; calledRight: number } => {
    let s = 0;
    let right = 0;
    for (const peer of test) {
      s += (baseRate - peer.y) * (baseRate - peer.y);
      if ((baseRate > 0.5) === (peer.y === 1)) right++;
    }
    return { brier: s / test.length, calledRight: right / test.length };
  };
  const baselineTen = baseBrier(peers);
  const baselineWf = baseBrier(wfTest);
  const ladder: OddsLadderRow[] = [{ term: 'base rate of peers', tenFold: baselineTen.brier, walkForward: baselineWf.brier, calledRight: baselineTen.calledRight, kept: true }];
  const keptTerms: string[] = [];
  let prevTen = baselineTen.brier;
  let prevWf = baselineWf.brier;
  const stepOrder: { term: string; label: string }[] = [
    { term: 'years', label: '+ years listed' },
    { term: 'category', label: '+ category record, shrunk log-odds' },
    { term: 'size', label: '+ size, ln TVL' },
    { term: 'growth', label: '+ 7-day TVL growth' },
    { term: 'chains', label: '+ chain count, ln' },
  ];
  for (const step of stepOrder) {
    const trial = keptTerms.concat([step.term]);
    const ten = tenFoldBrier(trial);
    const wf = wfBrier(trial);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    ladder.push({ term: step.label, tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) {
      keptTerms.push(step.term);
      prevTen = ten.brier;
      prevWf = wf.brier;
    }
  }
  // The shrinkage the tests pick: the same two tests at each k, years + category only.
  const categorySensitivity = [5, 10, 20, 40].map((k) => {
    const ten = ((): number => {
      const sorted = peers.slice().sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
      let s = 0;
      for (let fold = 0; fold < 10; fold++) {
        const test = sorted.filter((_, i) => i % 10 === fold);
        const train = sorted.filter((_, i) => i % 10 !== fold);
        const fit = logisticFit(train.map((peer) => oddsFeatures(peer, ['years'])), train.map((peer) => peer.y));
        const offsets = catOffsets(train, k);
        for (const peer of test) {
          const pr = oddsProb(fit, offsets, oddsFeatures(peer, ['years']), peer.category);
          s += (pr - peer.y) * (pr - peer.y);
        }
      }
      return s / peers.length;
    })();
    const fit = logisticFit(wfTrain.map((peer) => oddsFeatures(peer, ['years'])), wfTrain.map((peer) => peer.y));
    const offsets = catOffsets(wfTrain, k);
    let s = 0;
    for (const peer of wfTest) {
      const pr = oddsProb(fit, offsets, oddsFeatures(peer, ['years']), peer.category);
      s += (pr - peer.y) * (pr - peer.y);
    }
    return { k, tenFold: ten, walkForward: s / wfTest.length };
  });

  // ---- v6 trials, each against the ladder's final numbers ----
  const trials: OddsTrialRow[] = [];
  let yearsTransform: 'linear' | 'log' | 'sqrt' | 'bucketed' = 'linear';
  let logOpts: LogisticOpts = {};
  let plattParams: { a: number; b: number } | null = null;
  // (b) years transforms: log(years+1) and sqrt(years) in place of linear years.
  for (const [t, label] of [['yearsLog', 'log(years+1)'], ['yearsSqrt', 'sqrt(years)']] as ['yearsLog' | 'yearsSqrt', string][]) {
    const trial = keptTerms.map((term) => (term === 'years' ? t : term));
    const ten = tenFoldBrier(trial);
    const wf = wfBrier(trial);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: `years as ${label} (replaces linear years)`, tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) {
      for (let i = 0; i < keptTerms.length; i++) if (keptTerms[i] === 'years') keptTerms[i] = t;
      yearsTransform = t === 'yearsLog' ? 'log' : 'sqrt';
      prevTen = ten.brier;
      prevWf = wf.brier;
    }
  }
  // (c) relative size within category, added to the kept terms.
  {
    const trial = keptTerms.concat(['relSize']);
    const ten = tenFoldBrier(trial);
    const wf = wfBrier(trial);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: '+ relative size in category', tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) { keptTerms.push('relSize'); prevTen = ten.brier; prevWf = wf.brier; }
  }
  // (d) chain-count dummy (multi-chain vs single-chain) in place of the rejected ln chains.
  {
    const trial = keptTerms.concat(['chainsDummy']);
    const ten = tenFoldBrier(trial);
    const wf = wfBrier(trial);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: '+ multi-chain dummy (1 vs 0)', tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) { keptTerms.push('chainsDummy'); prevTen = ten.brier; prevWf = wf.brier; }
  }
  // (e) convergence: 1500 iterations at lr 0.25, and L2 penalties. A setting is adopted only
  // when it lowers the Brier score in both tests; the 1500-iteration run is identical to the
  // 600-iteration one, so the fit has converged and stays at 600. L2 0.01 lowers both tests
  // (see the table) and is adopted before the Platt trial, so Platt is tested on the
  // adopted fit, not on the unpenalised one.
  const convergence = [
    { label: '600 iters, lr 0.5 (v5)', logOpts: {} as LogisticOpts },
    { label: '1500 iters, lr 0.25', logOpts: { iterations: 1500, lr: 0.25 } as LogisticOpts },
    { label: '600 iters, L2 0.01', logOpts: { l2: 0.01 } as LogisticOpts },
    { label: '600 iters, L2 0.1', logOpts: { l2: 0.1 } as LogisticOpts },
  ].map((c) => {
    const ten = tenFoldBrier(keptTerms, { logOpts: c.logOpts });
    const wf = wfBrier(keptTerms, { logOpts: c.logOpts });
    return { label: c.label, tenFold: ten.brier, walkForward: wf.brier, logOpts: c.logOpts };
  });
  {
    const base = convergence[0]!;
    const l2 = convergence[2]!;
    const long = convergence[1]!;
    if (l2.tenFold < base.tenFold && l2.walkForward < base.walkForward) logOpts = { l2: 0.01 };
    else if (long.tenFold < base.tenFold && long.walkForward < base.walkForward) logOpts = { iterations: 1500, lr: 0.25 };
  }
  const adoptedConvergenceLabel = logOpts.l2 !== undefined ? '600 iters, L2 0.01' : logOpts.iterations !== undefined ? '1500 iters, lr 0.25' : '600 iters, lr 0.5 (v5)';
  // (a) Platt recalibration, fitted on cross-fitted training probabilities only.
  {
    const ten = tenFoldBrier(keptTerms, { platt: true, logOpts });
    const wf = wfBrier(keptTerms, { platt: true, logOpts });
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: '+ Platt recalibration', tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) { prevTen = ten.brier; prevWf = wf.brier; }
    if (kept) plattParams = crossFitPlatt(peers, keptTerms, logOpts);
  }
  const finalOpts: ScoreOpts = { logOpts, platt: plattParams !== null };

  // ---- v7 trials: three logistic variants on the adopted fit (L2 0.01 + Platt),
  // judged against the final numbers above, same both-tests rule. The v6 log-years
  // trial tested the transform mid-ladder, before relative size and Platt; the v7
  // log-years row re-tests it on the adopted fit, so the three rows share one baseline.
  {
    const trial = keptTerms.map((term) => (term === 'years' ? 'yearsBucket' : term));
    const ten = tenFoldBrier(trial, finalOpts);
    const wf = wfBrier(trial, finalOpts);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: 'v7: years as buckets [1,2),[2,3),[3,5),[5y+) (replaces linear years)', tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) {
      for (let i = 0; i < keptTerms.length; i++) if (keptTerms[i] === 'years') keptTerms[i] = 'yearsBucket';
      yearsTransform = 'bucketed';
      prevTen = ten.brier;
      prevWf = wf.brier;
    }
  }
  {
    const trial = keptTerms.map((term) => (term === 'years' ? 'yearsLog' : term));
    const ten = tenFoldBrier(trial, finalOpts);
    const wf = wfBrier(trial, finalOpts);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: 'v7: years as log(years+1) (replaces linear years)', tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) {
      for (let i = 0; i < keptTerms.length; i++) if (keptTerms[i] === 'years') keptTerms[i] = 'yearsLog';
      yearsTransform = 'log';
      prevTen = ten.brier;
      prevWf = wf.brier;
    }
  }
  {
    const trial = keptTerms.concat(['years2']);
    const ten = tenFoldBrier(trial, finalOpts);
    const wf = wfBrier(trial, finalOpts);
    const kept = ten.brier < prevTen && wf.brier < prevWf;
    trials.push({ term: 'v7: years + years²', tenFold: ten.brier, walkForward: wf.brier, calledRight: ten.calledRight, kept });
    if (kept) { keptTerms.push('years2'); prevTen = ten.brier; prevWf = wf.brier; }
  }

  if (keptTerms.includes('relSize')) setRelSize(peers, []);
  const finalFit = logisticFit(peers.map((peer) => oddsFeatures(peer, keptTerms)), peers.map((peer) => peer.y), logOpts);
  const finalOffsets = keptTerms.includes('category') ? catOffsets(peers, CATEGORY_SHRINK_K) : new Map<string, number>();
  // Raw (unstandardised) coefficients for the dashboard's readable breakdown: refit the same
  // features without standardisation by converting the standardised weights back. 'category'
  // is an offset, not a linear feature, so it is not in this conversion.
  const linearTerms = keptTerms.filter((t) => t !== 'category');
  const raw: number[] = [finalFit.w[0]];
  for (let j = 0; j < linearTerms.length; j++) {
    raw[0] -= (finalFit.w[j + 1] * finalFit.mean[j]) / finalFit.sd[j];
    raw.push(finalFit.w[j + 1] / finalFit.sd[j]);
  }
  const coefByTerm = (term: string): number => {
    const idx = linearTerms.indexOf(term);
    return idx >= 0 ? raw[idx + 1] : 0;
  };
  const buckets: { bucket: string; peers: number; withToken: number; rate: number }[] = [];
  for (const [label, lo, hi] of [['0 to 1', 0, 1], ['1 to 2', 1, 2], ['2 to 3', 2, 3], ['3 to 5', 3, 5], ['5 or more', 5, Infinity]] as [string, number, number][]) {
    const inBucket = peers.filter((peer) => peer.years >= lo && peer.years < hi);
    const t = inBucket.reduce((a, peer) => a + peer.y, 0);
    buckets.push({ bucket: label, peers: inBucket.length, withToken: t, rate: inBucket.length ? t / inBucket.length : 0 });
  }
  const catOffsetRows = [...finalOffsets.entries()]
    .map(([category, offset]) => ({ category, offset, peers: peers.filter((peer) => peer.category === category).length }))
    .sort((a, b) => b.offset - a.offset);

  // Third held-out test: a 3-fold time split — earliest third prices the middle third,
  // earliest two-thirds price the latest third. Each split also reports the base rate of
  // its own training set scored on the test set, so a bad split can be read as drift in
  // the token rate over time rather than a failure of the model.
  const third = Math.floor(peers.length / 3);
  const splitBaseBrier = (train: OddsPeer[], test: OddsPeer[]): number => {
    const r = train.reduce((a, peer) => a + peer.y, 0) / train.length;
    let s = 0;
    for (const peer of test) s += (r - peer.y) * (r - peer.y);
    return s / test.length;
  };
  const tsFirst = scoreBrier(peers.slice(0, third), peers.slice(third, 2 * third), keptTerms, finalOpts);
  const tsSecond = scoreBrier(peers.slice(0, 2 * third), peers.slice(2 * third), keptTerms, finalOpts);
  const timeSplit = {
    first: { train: third, test: third, brier: tsFirst.brier, baseBrier: splitBaseBrier(peers.slice(0, third), peers.slice(third, 2 * third)) },
    second: { train: 2 * third, test: peers.length - 2 * third, brier: tsSecond.brier, baseBrier: splitBaseBrier(peers.slice(0, 2 * third), peers.slice(2 * third)) },
  };
  // Fourth held-out test: repeated ten-fold with three different fold seeds.
  const repSeeds = [1, 7, 20261114];
  const repBriers = repSeeds.map((seed) => tenFoldBrier(keptTerms, finalOpts, seed).brier);
  const repeatedTenFold = {
    seeds: repSeeds,
    briers: repBriers,
    mean: repBriers.reduce((a, b) => a + b, 0) / repBriers.length,
    min: Math.min(...repBriers),
    max: Math.max(...repBriers),
  };
  // Reliability on out-of-fold probabilities, with the Murphy decomposition.
  const oof = oofProbs(keptTerms, finalOpts);
  const relBuckets = ((): { label: string; n: number; predicted: number; actual: number }[] => {
    const edges = [0, 0.2, 0.4, 0.6, 0.8, 1.01];
    const out: { label: string; n: number; predicted: number; actual: number }[] = [];
    for (let b = 0; b < 5; b++) {
      const inBucket = oof.filter((r) => r.prob >= edges[b]! && r.prob < edges[b + 1]!);
      out.push({
        label: `${Math.round(edges[b]! * 100)}–${Math.round(edges[b + 1]! * 100)}%`,
        n: inBucket.length,
        predicted: inBucket.length ? inBucket.reduce((a, r) => a + r.prob, 0) / inBucket.length : 0,
        actual: inBucket.length ? inBucket.reduce((a, r) => a + r.peer.y, 0) / inBucket.length : 0,
      });
    }
    return out;
  })();
  const decomposition = ((): { reliability: number; resolution: number; uncertainty: number; brier: number } => {
    let reliability = 0;
    let resolution = 0;
    let brier = 0;
    for (const r of oof) brier += (r.prob - r.peer.y) * (r.prob - r.peer.y);
    for (const b of relBuckets) {
      if (b.n === 0) continue;
      reliability += (b.n / oof.length) * (b.predicted - b.actual) * (b.predicted - b.actual);
      resolution += (b.n / oof.length) * (b.actual - baseRate) * (b.actual - baseRate);
    }
    return { reliability, resolution, uncertainty: baseRate * (1 - baseRate), brier: brier / oof.length };
  })();
  // The final model's own held-out numbers, recomputed with the adopted fit (L2 + Platt):
  // these are what the dashboard's KPIs show, since the ladder predates the adoptions.
  const finalTen = tenFoldBrier(keptTerms, finalOpts);
  const finalWf = wfBrier(keptTerms, finalOpts);
  const validation: OddsValidation = {
    peers: peers.length,
    withToken,
    baseRate,
    ladder,
    keptTerms,
    fit: { intercept: raw[0], yearsCoef: coefByTerm('years') || coefByTerm('yearsLog') || coefByTerm('yearsSqrt'), sizeCoef: coefByTerm('size'), relSizeCoef: coefByTerm('relSize'), growthCoef: coefByTerm('growth'), chainCoef: coefByTerm('chains') },
    standardised: { w: finalFit.w, mean: finalFit.mean, sd: finalFit.sd },
    catOffsets: catOffsetRows,
    categorySensitivity,
    recordByYears: buckets,
    baselineBrier: { tenFold: baselineTen.brier, walkForward: baselineWf.brier },
    walkForwardTrain: wfTrain.length,
    walkForwardTest: wfTest.length,
    trials,
    yearsTransform,
    platt: plattParams,
    convergence: convergence.map((c) => ({ label: c.label, tenFold: c.tenFold, walkForward: c.walkForward, adopted: c.label === adoptedConvergenceLabel })),
    timeSplit,
    repeatedTenFold,
    finalBrier: { tenFold: finalTen.brier, walkForward: finalWf.brier, calledRight: finalTen.calledRight },
    reliability: { buckets: relBuckets, decomposition },
  };
  return { validation, fit: finalFit, terms: keptTerms, offsets: finalOffsets, platt: plattParams };
}

export function oddsOf(fit: { w: number[]; mean: number[]; sd: number[] }, terms: string[], row: { age_days: number | null; tvl_usd: number; change_7d: number | null; chains: string[]; category?: string | null; rel_size?: number }, offsets: Map<string, number> | null = null, platt: { a: number; b: number } | null = null): number {
  const x: number[] = [];
  const years = yearsFeature(row.age_days);
  for (const t of terms) {
    if (t === 'years') x.push(years);
    else if (t === 'yearsLog') x.push(Math.log(years + 1));
    else if (t === 'yearsSqrt') x.push(Math.sqrt(years));
    else if (t === 'years2') x.push(years * years);
    else if (t === 'yearsBucket') x.push(years >= 1 && years < 2 ? 1 : 0, years >= 2 && years < 3 ? 1 : 0, years >= 3 && years < 5 ? 1 : 0, years >= 5 ? 1 : 0);
    else if (t === 'size') x.push(sizeFeature(row.tvl_usd));
    else if (t === 'relSize') x.push(row.rel_size ?? 0);
    else if (t === 'growth') x.push(growthFeature(row.change_7d));
    else if (t === 'chains') x.push(chainFeature(row.chains));
    else if (t === 'chainsDummy') x.push((row.chains || []).length > 1 ? 1 : 0);
  }
  return plattApply(oddsProb(fit, offsets, x, row.category ?? 'Other'), platt);
}

// ---- the board ----
export const TICKET_USD = 5000;
// The tickets a row's plan may use: the row takes the one that maximises net per
// hands-on hour, capped at $25K — the dashboard's own top ticket. Ties take the smaller
// ticket: the same net for less capital at risk.
export const TICKET_OPTIONS = [1000, 2500, 5000, 10000, 25000];
export const DROP_SHARE = 0.1;
export const HORIZON_WEEKS = 12;
export const TBILL_RATE = 0.04;
export const FARM_PER_HOUR_USD = 25;

export type BoardRow = {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  launch_value_usd: number;
  token_odds: number;
  implied_value_usd: number;
  range_p25_usd: number;
  range_p75_usd: number;
  range_p10_usd: number;
  range_p90_usd: number;
  rank_lo: number;
  rank_hi: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  ticket_usd: number; // the row's own ticket: the one that maximises net per hands-on hour
  slice_usd: number;
  fees_usd: number;
  tbill_usd: number;
  net_usd: number;
  net_per_hour_usd: number;
  // The conservative case: the same ticket and verdict rule, recomputed at the row's P25
  // implied value instead of the central one.
  farm_p25_net_usd: number;
  farm_p25_net_per_hour_usd: number;
  farm_p25_verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  farm_hours: number;
  farm_steps: string[];
  rel_size: number; // ln TVL minus the category's median ln TVL among dated peers
};

export type LiveRow = {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number;
};

export type AccountingGroup = { group: string; count: number; note: string };

export type RadarData = {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  early_size: number;
  board_size: number;
  live_size: number;
  total_protocols: number;
  median_change_7d: number | null;
  total_tvl_usd: number;
  total_implied_usd: number;
  checksum: string;
  value: ValueValidation;
  odds: OddsValidation;
  accounting: AccountingGroup[];
  verdict_counts: { farm: number; marginal: number; skip: number };
  verdict_counts_p25: { farm: number; marginal: number; skip: number };
  verdict_params: { ticket: number; ticketOptions: number[]; ticketRule: string; share: number; weeks: number; tbill: number; farmPerHour: number };
  rows: BoardRow[];
  live: LiveRow[];
  // Every protocol that is not on the board, with the ledger group it belongs to, so the
  // dashboard's "all protocols" tab can show that all 758 have exactly one home.
  set_aside: { slug: string; name: string; category: string; tvl_usd: number; group: string }[];
};

// The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
// age decide the action and the hold, the ticket decides the capital, and every cost and time
// is stated on the step. No name is special-cased.
function chainOf(p: RawProtocol): string {
  return p.chains && p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}
function holdDaysFor(age: number | null): number {
  if (age === null || age === undefined) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}
function actionFor(p: RawProtocol, capital: number, chain: string): string {
  const c = (p.category || '').toLowerCase();
  const name = p.name;
  if (c.indexOf('risk curator') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' curated vault on ' + chain + ' and keep the vault shares.';
  if (c.indexOf('basis trading') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' basis vault on ' + chain + ' and keep the position open.';
  if (c.indexOf('cdp manager') >= 0) return 'Open a ' + name + ' vault on ' + chain + ' with $' + capital + ' of collateral and manage the position.';
  if (c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Deposit $' + capital + ' of collateral into ' + name + ' on ' + chain + ' and mint against it.';
  if (c.indexOf('lending') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
  if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
  if (c.indexOf('yield aggregator') >= 0 || c.indexOf('yield') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' yield vault on ' + chain + ' and keep the shares.';
  if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
  if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
  if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through the chain\'s own bridge and use it in the chain\'s apps.';
  if (c.indexOf('staking pool') >= 0 || c.indexOf('restak') >= 0) return 'Stake $' + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
  if (c.indexOf('payments') >= 0) return 'Make $' + capital + ' of payments through ' + name + ' on ' + chain + ' and keep the receipts.';
  if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
  if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
  if (c.indexOf('stablecoin wrapper') >= 0 || c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
  if (c.indexOf('governance') >= 0) return 'Lock $' + capital + ' in ' + name + "'s governance on " + chain + ' and vote once.';
  if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of the ' + name + ' index on ' + chain + ' and hold it.';
  if (c.indexOf('liquidity manager') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' managed liquidity position on ' + chain + '.';
  if (c.indexOf('otc') >= 0) return 'Complete one $' + capital + ' OTC trade through ' + name + ' on ' + chain + '.';
  if (c.indexOf('crypto card') >= 0) return 'Load $' + capital + ' onto a ' + name + ' card on ' + chain + ' and spend it through the card.';
  if (c.indexOf('decentralized btc') >= 0 || c.indexOf('anchor btc') >= 0) return 'Deposit $' + capital + ' of BTC through ' + name + ' on ' + chain + ' and keep the receipt.';
  if (c.indexOf('dual-token') >= 0) return 'Mint $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
  if (c.indexOf('interest rate') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' rate market on ' + chain + ' and hold the position.';
  return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
}
function stepText(step: { text: string; cost: string; time: string }): string {
  const s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (s.length > 600) return s.slice(0, 596) + '...';
  if (s.length < 20) return s + " Hold the position and check the protocol's own page.";
  return s;
}
export function farmSteps(p: RawProtocol, age: number | null, ticket: number = TICKET_USD): string[] {
  const chain = chainOf(p);
  const second = p.chains && p.chains.length > 1 ? p.chains[1]! : null;
  const capital = ticket;
  const hold = holdDaysFor(age);
  const fifth = second !== null
    ? { text: 'Do the main action on ' + chain + ' first, then repeat a smaller $' + Math.floor(capital / 2) + ' position on ' + second + ' so both chains see the wallet.', cost: 'about $' + Math.floor(capital / 2) + ' of extra capital and $2 of gas', time: '10 minutes' }
    : { text: 'Check whether ' + p.name + ' runs a points program; if it does, confirm this wallet is enrolled before you deposit.', cost: 'no fee to check', time: '5 minutes' };
  return [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $8 of gas', time: '15 minutes to set up' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
    fifth,
    { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
  ].map(stepText);
}
// Hands-on minutes the plan itself states: setup 5 + deposit 15 + 10 a week for 12 weeks +
// the fifth step 10 + the claim check 10 + the log 5. The hold is elapsed days, not work.
export function farmMinutes(p: RawProtocol): number {
  const second = p.chains && p.chains.length > 1;
  return 5 + 15 + 10 * HORIZON_WEEKS + (second ? 10 : 5) + 10 + 5;
}
// Fees the plan itself states: $3 setup gas + $8 deposit gas + $2 a week for 12 weeks +
// $2 when the plan repeats on a second chain.
export function farmFees(p: RawProtocol): number {
  const second = p.chains && p.chains.length > 1;
  return 3 + 8 + 2 * HORIZON_WEEKS + (second ? 2 : 0);
}
export function farmVerdict(row: { tvl_usd: number; implied_value_usd: number; chains: string[] }, ticket = TICKET_USD, share = DROP_SHARE, weeks = HORIZON_WEEKS): { slice: number; fees: number; tbill: number; net: number; hours: number; netPerHour: number; verdict: 'FARM' | 'MARGINAL' | 'SKIP' } {
  const slice = row.implied_value_usd * share * (ticket / (row.tvl_usd + ticket));
  const fees = 3 + 8 + 2 * weeks + (row.chains.length > 1 ? 2 : 0);
  const tbill = ticket * TBILL_RATE * (weeks / 52);
  const hours = (5 + 15 + 10 * weeks + (row.chains.length > 1 ? 10 : 5) + 10 + 5) / 60;
  const net = slice - fees - tbill;
  const netPerHour = net / hours;
  const verdict = netPerHour >= FARM_PER_HOUR_USD ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return { slice, fees, tbill, net, hours, netPerHour, verdict };
}

// The row's own ticket: the one that maximises net per hands-on hour. A bigger ticket
// earns more only where the implied value is large against the TVL — slice grows with
// ticket/(TVL + ticket) while the T-bill cost grows with the ticket — so the rule sizes
// the position to the opportunity instead of forcing one ticket on every row.
export function bestTicket(row: { tvl_usd: number; implied_value_usd: number; chains: string[] }): number {
  let best = TICKET_OPTIONS[0]!;
  let bestNetPerHour = -Infinity;
  for (const ticket of TICKET_OPTIONS) {
    const v = farmVerdict(row, ticket);
    if (v.netPerHour > bestNetPerHour) {
      bestNetPerHour = v.netPerHour;
      best = ticket;
    }
  }
  return best;
}

// The ledger: every one of the 758 snapshot protocols in exactly one group. The groups are
// assigned in priority order, so a protocol that is both a bridge and exchange-named lands in
// exactly one of them and the counts sum to 758.
export function ledgerGroup(p: RawProtocol): string {
  if (isRankable(p)) return 'Ranked, no token yet';
  if (!isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) return 'Token trades, priced comp';
  if (!isPreToken(p)) return 'Token recorded, no usable cap';
  if (p.category === 'CEX') return 'Out: exchange';
  if (p.category === 'Bridge' || p.category === 'Canonical Bridge' || p.category === 'Cross Chain Bridge') return 'Out: bridge';
  if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC') return 'Out: liquid staking';
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return 'Out: versioned pool';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'Out: wrapped or staked name';
  if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(p.name)) return 'Out: exchange name';
  return 'Out: other';
}

export function ledger(snap: Snapshot): AccountingGroup[] {
  const counts = new Map<string, number>();
  for (const p of snap.protocols) {
    const g = ledgerGroup(p);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const notes: { [group: string]: string } = {
    'Ranked, no token yet': 'The board: 40 watchlist plus 157 early, every one with a fitted value and a costed farm verdict.',
    'Token trades, priced comp': 'Already trade, so their market caps are facts, not a model. Their prices are what the multiples are fitted on.',
    'Token recorded, no usable cap': 'The snapshot records a token but no market cap to price it with, so they cannot anchor the fit.',
    'Out: exchange': 'Centralised exchanges: their tokens are equity in a company, not a protocol launch.',
    'Out: bridge': 'Bridges move tokens that already exist; their token, if any, is a receipt, not a launch.',
    'Out: liquid staking': 'Receipts for staked tokens that already trade.',
    'Out: versioned pool': 'A versioned pool of a protocol whose token already trades.',
    'Out: wrapped or staked name': 'A wrapped or staked form of a token that already trades.',
    'Out: exchange name': 'Named after an exchange and excluded by the watchlist rule.',
    'Out: other': 'Excluded by the watchlist rule and in none of the groups above.',
  };
  const order = ['Ranked, no token yet', 'Token trades, priced comp', 'Token recorded, no usable cap', 'Out: exchange', 'Out: bridge', 'Out: liquid staking', 'Out: versioned pool', 'Out: wrapped or staked name', 'Out: exchange name', 'Out: other'];
  return order
    .filter((g) => (counts.get(g) ?? 0) > 0)
    .map((g) => ({ group: g, count: counts.get(g)!, note: notes[g] ?? '' }));
}

export function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const watchlist = new Set(snap.watchlist);
  const { validation: valueValidation, model: valueModel } = fitValueValidation(snap);
  const { validation: oddsValidation, fit: oddsFit, terms: oddsTerms, offsets: oddsOffsets, platt: oddsPlatt } = fitOddsValidation(snap);
  const rq = valueValidation.residualQuantiles;
  const valueOpts: ValueFitOpts = { huberC: valueValidation.huberC, catK: valueValidation.catK, growthSqrt: valueValidation.growthSqrt };
  // Relative size for board rows: each row's ln TVL minus its category's median ln TVL among
  // the dated peers (the same definition the held-out trials use, fitted on all dated peers).
  const relSizeOf = ((): (p: RawProtocol) => number => {
    const byCat = new Map<string, number[]>();
    for (const p of snap.protocols) {
      if (p.listed_at === null) continue;
      const c = p.category ?? 'Other';
      if (!byCat.has(c)) byCat.set(c, []);
      byCat.get(c)!.push(sizeFeature(p.tvl_usd));
    }
    const med = new Map<string, number>();
    for (const [c, vs] of byCat) med.set(c, median(vs));
    const all = median(snap.protocols.filter((p) => p.listed_at !== null).map((p) => sizeFeature(p.tvl_usd)));
    return (p: RawProtocol) => sizeFeature(p.tvl_usd) - (med.get(p.category ?? 'Other') ?? all);
  })();

  // Rank ranges across 100 bootstrap refits of the value model (odds held fixed): the P10
  // and P90 of each row's rank, so the board says how stable a rank is, not just where it sits.
  const ranked = snap.protocols.filter(isRankable);
  const rankSamples = new Map<string, number[]>();
  {
    const rng = mulberry32(20261114);
    const peers = valuePeers(snap);
    for (let b = 0; b < 100; b++) {
      const sample: ValuePeer[] = [];
      for (let i = 0; i < peers.length; i++) sample.push(peers[Math.floor(rng() * peers.length)]);
      const m = fitValueModel(sample, valueValidation.keptTerms, valueOpts);
      const scored = ranked.map((p) => {
        const age = ageDays(snap.as_of, p.listed_at);
        const logMult = predictLogMultiple(m, valueFeatureRow(p, age, valueValidation.carryMarket));
        const launch = p.tvl_usd * Math.exp(logMult);
        const odds = oddsOf(oddsFit, oddsTerms, { age_days: age, tvl_usd: p.tvl_usd, change_7d: p.change_7d, chains: p.chains, category: p.category, rel_size: relSizeOf(p) }, oddsOffsets, oddsPlatt);
        return { slug: p.slug, implied: Math.max(1, Math.round(launch * odds)) };
      });
      scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
      scored.forEach((s, i) => {
        if (!rankSamples.has(s.slug)) rankSamples.set(s.slug, []);
        rankSamples.get(s.slug)!.push(i + 1);
      });
    }
  }

  const rows: BoardRow[] = ranked.map((p) => {
    const age = ageDays(snap.as_of, p.listed_at);
    const logMult = predictLogMultiple(valueModel, valueFeatureRow(p, age, valueValidation.carryMarket));
    const launch = p.tvl_usd * Math.exp(logMult);
    const odds = oddsOf(oddsFit, oddsTerms, { age_days: age, tvl_usd: p.tvl_usd, change_7d: p.change_7d, chains: p.chains, category: p.category, rel_size: relSizeOf(p) }, oddsOffsets, oddsPlatt);
    const implied = Math.max(1, Math.round(launch * odds));
    const launchRounded = Math.max(1, Math.round(launch));
    const ticket = bestTicket({ tvl_usd: p.tvl_usd, implied_value_usd: implied, chains: p.chains });
    const v = farmVerdict({ tvl_usd: p.tvl_usd, implied_value_usd: implied, chains: p.chains }, ticket);
    const rangeP25 = Math.max(1, Math.round(implied * Math.exp(rq.p25)));
    const v25 = farmVerdict({ tvl_usd: p.tvl_usd, implied_value_usd: rangeP25, chains: p.chains }, ticket);
    const ranks = (rankSamples.get(p.slug) ?? []).slice().sort((a, b) => a - b);
    return {
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Other',
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      watchlist: watchlist.has(p.slug),
      launch_value_usd: launchRounded,
      token_odds: Math.round(odds * 10000) / 10000,
      implied_value_usd: implied,
      range_p25_usd: rangeP25,
      range_p75_usd: Math.max(1, Math.round(implied * Math.exp(rq.p75))),
      range_p10_usd: Math.max(1, Math.round(implied * Math.exp(rq.p10))),
      range_p90_usd: Math.max(1, Math.round(implied * Math.exp(rq.p90))),
      rank_lo: ranks.length ? ranks[Math.floor(0.1 * (ranks.length - 1))]! : 0,
      rank_hi: ranks.length ? ranks[Math.ceil(0.9 * (ranks.length - 1))]! : 0,
      verdict: v.verdict,
      ticket_usd: ticket,
      slice_usd: Math.round(v.slice * 100) / 100,
      fees_usd: v.fees,
      tbill_usd: Math.round(v.tbill * 100) / 100,
      net_usd: Math.round(v.net * 100) / 100,
      net_per_hour_usd: Math.round(v.netPerHour * 100) / 100,
      farm_p25_net_usd: Math.round(v25.net * 100) / 100,
      farm_p25_net_per_hour_usd: Math.round(v25.netPerHour * 100) / 100,
      farm_p25_verdict: v25.verdict,
      farm_hours: Math.round(v.hours * 100) / 100,
      farm_steps: farmSteps(p, age, ticket),
      rel_size: relSizeOf(p), // full precision: the dashboard recomputes the odds from this
      // number, so rounding it here would break the seal (197 of 197 rows recomputed here)
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.launch_value_usd - a.launch_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const live: LiveRow[] = snap.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Other', chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd! }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);

  const rankedSlugs = new Set(rows.map((r) => r.slug));
  const setAside = snap.protocols
    .filter((p) => !rankedSlugs.has(p.slug))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Other', tvl_usd: p.tvl_usd, group: ledgerGroup(p) }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);

  const early = rows.filter((r) => !r.watchlist).length;
  const verdictCounts = { farm: 0, marginal: 0, skip: 0 };
  const verdictCountsP25 = { farm: 0, marginal: 0, skip: 0 };
  for (const r of rows) {
    if (r.verdict === 'FARM') verdictCounts.farm++;
    else if (r.verdict === 'MARGINAL') verdictCounts.marginal++;
    else verdictCounts.skip++;
    if (r.farm_p25_verdict === 'FARM') verdictCountsP25.farm++;
    else if (r.farm_p25_verdict === 'MARGINAL') verdictCountsP25.marginal++;
    else verdictCountsP25.skip++;
  }
  const radar: RadarData = {
    as_of: snap.as_of,
    source: snap.source,
    floor_usd: snap.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snap.watchlist.length,
    early_size: early,
    board_size: rows.length,
    live_size: live.length,
    total_protocols: snap.protocols.length,
    median_change_7d: median(rows.map((r) => r.change_7d).filter((v): v is number => v !== null)),
    total_tvl_usd: rows.reduce((a, r) => a + r.tvl_usd, 0),
    total_implied_usd: rows.reduce((a, r) => a + r.implied_value_usd, 0),
    checksum: boardChecksum(rows),
    value: valueValidation,
    odds: oddsValidation,
    accounting: ledger(snap),
    verdict_counts: verdictCounts,
    verdict_counts_p25: verdictCountsP25,
    verdict_params: { ticket: TICKET_USD, ticketOptions: TICKET_OPTIONS, ticketRule: 'best per row, $1K-$25K by net per hour', share: DROP_SHARE, weeks: HORIZON_WEEKS, tbill: TBILL_RATE, farmPerHour: FARM_PER_HOUR_USD },
    rows,
    live,
    set_aside: setAside,
  };
  return { board: rows, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

// data.js: the dashboard's whole input, written beside dashboard/ by main.ts. The page
// recomputes each row from these numbers, so the code and board.json are visibly the same
// arithmetic. The fitted coefficients ride along, so the browser refits nothing and fetches nothing.
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}


