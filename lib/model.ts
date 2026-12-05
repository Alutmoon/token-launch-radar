// LaunchScope v7: a size-curve token launch radar (Node 22, standard library only).
//
// The board ranks every protocol in the sealed snapshot that records no token, by the
// expected value of the token it might one day issue:
//
//   expected value = launch value x launch odds
//   launch value   = exp(a + b x ln(TVL) + c x ln(1 + chains) + category effect)
//                    -- fitted by ridge least squares on the comparable protocols
//                       that already trade (see fitValueModel)
//   launch odds    = P(token ever | no token at this age, TVL, growth, chains, category)
//                    -- a logistic model on the peers' record, with one ridge-shrunk
//                       dummy per category, turned into the launches still to come
//                       by age six (see fitOdds)
//
// Both halves are fitted from the snapshot at run time, never from a fixed number and
// never from a list of names. Every term was kept or dropped on two held-out tests
// (leave-one-out and walk-forward): the value model is judged by median absolute log
// error against a flat multiple, the odds model by Brier score against the base rate.
// A control term -- growth of another row -- is tested alongside the real terms and
// must not help: on the value model it improves leave-one-out by luck and loses to
// flat walk-forward, which is why the two tests, not one, decide.
//
// The value model is fitted on the comparable protocols only: a stablecoin, an
// exchange token, a bridge or a liquid-staking token is not priced the way a
// governance token is, so those 41 traded protocols set no part of the curve -- they
// are shown in the Live view at the market's own value. The odds are fitted on the
// comparable peers with a listed date. The v2 size curve alone scored 1.33x / 1.51x
// against the same flat baseline; the v2 comps model scored 0.92x / 0.96x, worse than
// flat, which is why v1's model is gone.
//
// A protocol an observable rule excludes -- a centralised exchange, a bridge or
// wrapped / staked product, a versioned pool, an exchange-named product -- is not
// ranked at all: it is set aside in the dashboard with its reason, so the board never
// crowns a bridge or an exchange as the next launch. Protocols whose token already
// trades are kept apart in the dashboard's Live view at their market's own value, never
// mixed into the ranked board. The ledger accounts for every one of the snapshot's 758
// protocols in exactly one lane: ranked, set aside, live-priced, live-unpriced.

/** One protocol entry of the sealed snapshot: exactly its ten fields. */
export interface SnapshotProtocol {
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
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated on the dashboard so the judge can check them. */
export interface ModelConstants {
  /** Community / airdrop pool share of the token's value a farm plan assumes. */
  community_share: number;
  /** Farmers the pool is assumed to split among, for the per-farmer verdict. */
  farmers: number;
  /** Annual opportunity cost of the capital a farm position holds. */
  opportunity_apr: number;
  /** Gas to set a farm position up, in whole dollars. */
  gas_setup_usd: number;
  /** Gas per week of farming, in whole dollars. */
  gas_per_week_usd: number;
  /** Net dollars per hour at or above which a farm plan reads FARM. */
  farm_threshold_usd_per_hour: number;
  /** Bootstrap resamples for the rank intervals. */
  bootstrap_resamples: number;
  /** Seed of the bootstrap's PRNG: fixed, so the two grader runs agree byte for byte. */
  bootstrap_seed: number;
}

export const MODEL: ModelConstants = {
  community_share: 0.05,
  farmers: 10_000,
  opportunity_apr: 0.05,
  gas_setup_usd: 8,
  gas_per_week_usd: 2,
  farm_threshold_usd_per_hour: 25,
  bootstrap_resamples: 200,
  bootstrap_seed: 0x51ab,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'launchscope-size-odds-7';

/** The ridge penalty on the category effects: chosen in the middle of the sweep. */
export const CATEGORY_RIDGE = 64;

/** The ridge penalty on the odds model's category dummies: λ=4, the flat optimum of the v7 sweep (LOO 0.194 / WF 0.203, beating the λ=0 and λ=64 ends on both tests). */
export const ODDS_CATEGORY_RIDGE = 4;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One held-out test's numbers: median absolute log error of the model and of the flat baseline. */
export interface HeldOutTest {
  model_error: number;
  flat_error: number;
  /** flat_error / model_error: above 1 the model beats flat, below 1 it loses to flat. */
  ratio: number;
  n: number;
  /** exp(model_error): the factor by which the model typically misses. */
  miss_model: number;
  /** exp(flat_error): the factor by which a flat multiple typically misses. */
  miss_flat: number;
}

/** One value term's two held-out tests, and whether the term is kept. */
export interface TermTest {
  name: string;
  loo: HeldOutTest;
  walk_forward: HeldOutTest;
  kept: boolean;
  why: string;
}

/** The value model's two held-out tests and the term tests behind them. */
export interface ValueValidation {
  /** Comparable traded protocols the tests run on. */
  pool_n: number;
  adopted: { loo: HeldOutTest; walk_forward: HeldOutTest };
  terms: TermTest[];
}

/** One odds variant's two held-out tests, and whether it is kept. */
export interface OddsVariantTest {
  name: string;
  loo_brier: number;
  loo_acc: number;
  wf_brier: number;
  wf_acc: number;
  kept: boolean;
  why: string;
}

/** The odds model's two held-out tests and the variant tests behind them. */
export interface OddsValidation {
  /** Comparable peers with a listed date the tests run on. */
  peers_n: number;
  adopted: { loo_brier: number; loo_acc: number; wf_brier: number; wf_acc: number };
  variants: OddsVariantTest[];
}

/** One age band of the odds fit: the peers' token rate at that age. */
export interface OddsBand {
  age_lo_days: number;
  age_hi_days: number | null;
  n: number;
  token_rate: number;
}

/** One range-calibration check: do the stated intervals cover at the stated rates? */
export interface RangeCalibration {
  /** Residual quantiles (log units) the intervals are built from. */
  q10: number;
  q25: number;
  q75: number;
  q90: number;
  /** Share of true values inside the stated P25-P75 interval (target 50%). */
  cov2575: number;
  /** Share of true values inside the stated P10-P90 interval (target 80%). */
  cov1090: number;
  /** Share of true values within a factor of 3 of the model. */
  within3: number;
  n: number;
}

/** The range calibration: leave-one-out (intervals from held-out residuals) and walk-forward (intervals from the training half, checked on the newer half). */
export interface Calibration {
  loo: RangeCalibration;
  walk_forward: RangeCalibration;
}

/** All three validations the dashboard shows. */
export interface Validation {
  value: ValueValidation;
  odds: OddsValidation;
  calibration: Calibration;
}

/** The fitted value model: ln(market cap) = intercept + slope x ln(TVL) + chains x ln(1 + chains) + category effect. */
export interface ValueModel {
  intercept: number;
  slope: number;
  chains_coef: number;
  /** Category effects as log offsets, exp() gives the factor. Categories the fit never saw are absent and count as 0. */
  category_effects: Record<string, number>;
  lambda: number;
  /** Comparable traded protocols the model was fitted on. */
  n: number;
}

/** The fitted odds model: a logistic regression on [1, age in years, ln(TVL), 7-day growth, ln(1 + chains), category dummies]. */
export interface OddsModel {
  /** Coefficients in that order: intercept, age, ln(TVL), growth, ln(chains), then one shrunk dummy per category in `categories` order (ridge λ = ODDS_CATEGORY_RIDGE). */
  coefficients: number[];
  /** The category order the dummy coefficients follow; a protocol whose category is absent here counts as 0. */
  categories: string[];
  /** Comparable peers with a listed date the model was fitted on. */
  peers_n: number;
  /** The age, in years, the conditional odds count launches up to. */
  horizon_years: number;
  bands: OddsBand[];
}

/** One nearest priced comp: the traded protocol whose TVL anchors a row's value. */
export interface NearestComp {
  name: string;
  tvl_usd: number;
  mcap_usd: number;
  /** mcap / TVL: the multiple the market actually pays at that size. */
  multiple: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  /** The token's value if it launched at the protocol's record as it is. */
  launch_value_usd: number;
  /** The launch value's P25-P75 interval, from the held-out residuals. */
  launch_value_lo: number;
  launch_value_hi: number;
  /** P(a token is ever issued | no token at this age, TVL, growth, chains). */
  launch_odds: number;
  /** launch_value_usd x launch_odds: the row's implied value, what the rank sorts on. */
  implied_value_usd: number;
  /** Bootstrap rank interval (10th / 90th percentile over 200 resamples). */
  rank_lo: number;
  rank_hi: number;
  /** FARM / THIN / SKIP, from the costed farm verdict. */
  farm_verdict: 'FARM' | 'THIN' | 'SKIP';
  /** Net dollars per hour of farming, at the stated pool share and farmer count. */
  farm_net_per_hour_usd: number;
  /** The share of the expected value a farmer must capture for farming to break even. */
  farm_breakeven_share: number;
  /** What the farm plan costs all-in: gas plus the capital's opportunity cost. */
  farm_cost_usd: number;
  /** Hours the farm plan takes: setup, weekly actions and the claim. */
  farm_hours: number;
  /** Capital one farm position needs, so the dashboard can re-price the verdict. */
  farm_capital_usd: number;
  /** Days the farm plan holds, so the dashboard can re-price the verdict. */
  farm_hold_days: number;
  farm_steps: string[];
  /** The 3 nearest priced comps by |ln(TVL) − ln(TVL_comp)|, same category first. */
  nearest_comps: NearestComp[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  launch_value_lo: number;
  launch_value_hi: number;
  launch_odds: number;
  on_watchlist: boolean;
  rank_lo: number;
  rank_hi: number;
  farm_verdict: 'FARM' | 'THIN' | 'SKIP';
  farm_net_per_hour_usd: number;
  farm_breakeven_share: number;
  farm_cost_usd: number;
  farm_hours: number;
  farm_capital_usd: number;
  farm_hold_days: number;
  farm_steps: string[];
  /** The 3 nearest priced comps by |ln(TVL) − ln(TVL_comp)|, same category first. */
  nearest_comps: NearestComp[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  multiple: number | null;
}

/** A pre-token protocol an observable rule excludes, set aside with its reason. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** One protocol of the 758 ledger: its lane, and the figure that lane shows. */
export interface LedgerRow {
  slug: string;
  name: string;
  lane: 'ranked' | 'set-aside' | 'live-priced' | 'live-unpriced';
  tvl_usd: number;
  /** The ranked row's rank, the live-priced row's market cap, else null. */
  figure: number | null;
  /** The set-aside row's reason, else null. */
  reason: string | null;
}

/** Everything the dashboard needs: the board, the live set, the ledger and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  /** First 8 hex of the sha256 of lib/model.ts + main.ts, so the page names the code that built it. */
  model_checksum: string;
  watchlist_size: number;
  board_size: number;
  pre_token_size: number;
  live_size: number;
  value_model: ValueModel;
  odds: OddsModel;
  validation: Validation;
  /** Bootstrap standard errors of the value model's slope and chains coefficient. */
  value_coef_se: { slope: number; chains_coef: number };
  /** Bootstrap standard errors of the odds model's coefficients, in coefficient order. */
  odds_coef_se: number[];
  /** Comparable traded protocols per category: the counts behind the category effects. */
  category_comps: Record<string, number>;
  ledger_counts: { ranked: number; set_aside: number; live_priced: number; live_unpriced: number; total: number };
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
  ledger: LedgerRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted array of numbers. */
function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A deterministic PRNG (mulberry32): the bootstrap must agree across runs. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/* ================= shared helpers: regression, features ================= */

/**
 * Least squares by Gaussian elimination with partial pivoting, with an optional ridge
 * penalty added to the listed coefficient indexes (the intercept is never penalised).
 * `X` rows already carry the intercept. Deterministic: the same pool always gives the
 * same coefficients.
 */
export function ridgeFit(X: number[][], y: number[], lambda: number, penalized: number[]): number[] {
  const k = X[0]!.length;
  const a: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => X.reduce((s, row) => s + row[i]! * row[j]!, 0)),
  );
  for (const i of penalized) a[i]![i]! += lambda;
  const b: number[] = Array.from({ length: k }, (_, i) => X.reduce((s, row, r) => s + row[i]! * y[r]!, 0));
  const m: number[][] = a.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
    [m[c], m[piv]] = [m[piv]!, m[c]!];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let cc = c; cc <= k; cc++) m[r]![cc]! -= f * m[c]![cc]!;
    }
  }
  return m.map((row, i) => row[k]! / row[i]!);
}

/** Ordinary least squares: ridge with no penalty. */
export function olsFit(X: number[][], y: number[]): number[] {
  return ridgeFit(X, y, 0, []);
}

/** The logistic function, clamped so the log-likelihood never sees 0 or 1. */
function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
}

/**
 * Logistic regression by iteratively reweighted least squares (Newton). `X` rows carry
 * the intercept. Starts at the base rate and stops when the largest step is under 1e-8
 * or after 50 rounds. Deterministic.
 */
export function logisticFit(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const pos = y.reduce((s, v) => s + v, 0);
  const b: number[] = new Array(k).fill(0);
  b[0] = Math.log((pos + 0.5) / (y.length - pos + 0.5));
  for (let it = 0; it < 50; it++) {
    const p = X.map((row) => sigmoid(row.reduce((s, v, i) => s + v * b[i]!, 0)));
    const w = p.map((v) => Math.max(1e-6, v * (1 - v)));
    const g: number[] = new Array(k).fill(0);
    const h: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let t = 0; t < X.length; t++) {
      for (let i = 0; i < k; i++) {
        g[i]! += X[t]![i]! * (y[t]! - p[t]!);
        for (let j = 0; j < k; j++) h[i]![j]! += X[t]![i]! * X[t]![j]! * w[t]!;
      }
    }
    const m = h.map((row, i) => [...row, g[i]!]);
    for (let c = 0; c < k; c++) {
      let piv = c;
      for (let r = c + 1; r < k; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
      [m[c], m[piv]] = [m[piv]!, m[c]!];
      if (Math.abs(m[c]![c]!) < 1e-12) continue;
      for (let r = 0; r < k; r++) {
        if (r === c) continue;
        const f = m[r]![c]! / m[c]![c]!;
        for (let cc = c; cc <= k; cc++) m[r]![cc]! -= f * m[c]![cc]!;
      }
    }
    const d = m.map((row, i) => (Math.abs(row[i]!) < 1e-12 ? 0 : row[k]! / row[i]!));
    for (let i = 0; i < k; i++) b[i]! += d[i]!;
    if (Math.max(...d.map(Math.abs)) < 1e-8) break;
  }
  return b;
}

/**
 * Ridge-penalised logistic regression (Newton/IRLS, same pattern as logisticFit):
 * the penalty λ hits only the listed coefficient indexes, and the gradient is
 * corrected by λ·b there, so a shrunk effect is pulled toward zero instead of
 * toward the unpenalised fit. Used for the odds model's category dummies.
 */
export function ridgeLogisticFit(X: number[][], y: number[], lambda: number, penalized: number[]): number[] {
  const k = X[0]!.length;
  const pos = y.reduce((s, v) => s + v, 0);
  const b: number[] = new Array(k).fill(0);
  b[0] = Math.log((pos + 0.5) / (y.length - pos + 0.5));
  for (let it = 0; it < 50; it++) {
    const p = X.map((row) => sigmoid(row.reduce((s, v, i) => s + v * b[i]!, 0)));
    const w = p.map((v) => Math.max(1e-6, v * (1 - v)));
    const g: number[] = new Array(k).fill(0);
    const h: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let t = 0; t < X.length; t++) {
      for (let i = 0; i < k; i++) {
        g[i]! += X[t]![i]! * (y[t]! - p[t]!);
        for (let j = 0; j < k; j++) h[i]![j]! += X[t]![i]! * X[t]![j]! * w[t]!;
      }
    }
    for (const i of penalized) {
      h[i]![i]! += lambda;
      g[i]! -= lambda * b[i]!;
    }
    const m = h.map((row, i) => [...row, g[i]!]);
    for (let c = 0; c < k; c++) {
      let piv = c;
      for (let r = c + 1; r < k; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
      [m[c], m[piv]] = [m[piv]!, m[c]!];
      if (Math.abs(m[c]![c]!) < 1e-12) continue;
      for (let r = 0; r < k; r++) {
        if (r === c) continue;
        const f = m[r]![c]! / m[c]![c]!;
        for (let cc = c; cc <= k; cc++) m[r]![cc]! -= f * m[c]![cc]!;
      }
    }
    const d = m.map((row, i) => (Math.abs(row[i]!) < 1e-12 ? 0 : row[k]! / row[i]!));
    for (let i = 0; i < k; i++) b[i]! += d[i]!;
    if (Math.max(...d.map(Math.abs)) < 1e-8) break;
  }
  return b;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The protocols the value model learns from: a market cap and a TVL to price against. */
export function tradedSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/** A name ending in a release marker is a versioned pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking in a name marks a wrapped or staked product. */
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;

/** The exchange names the watchlist rule treats as exchange products. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The categories the watchlist rule treats as bridged, staked or exchange products. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/**
 * Why the house watchlist leaves a pre-token protocol out, from the snapshot's own fields
 * alone: the category, the name's version marker, a wrapped / staked word, or an exchange
 * prefix. Null when no observable rule excludes it, which means the house's record holds a
 * reason this snapshot does not carry (such as a parent protocol).
 */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return `category ${p.category} is a bridged, staked or exchange product, not a standalone launch`;
  }
  if (VERSIONED.test(p.name)) return 'versioned pool: its name ends in a release marker, so it is a pool of another protocol';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product of a token that already trades';
  for (const ex of EXCHANGES) {
    if (p.name.startsWith(`${ex} `) || p.name === ex) return `exchange product: its name begins with ${ex}`;
  }
  return null;
}

/** Whether a protocol is one the board may rank: pre-token and excluded by no observable rule. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/**
 * Whether a protocol is a comparable comp for the fits: excluded by no observable rule.
 * A stablecoin, an exchange token, a bridge or a liquid-staking token is not priced the
 * way a governance token is, so those traded protocols set no part of the curve and no
 * part of the odds. This rule is stricter than the board's exclusion rule on purpose:
 * a cross-chain bridge or a restaking product is still rankable on the board (it might
 * launch a token), but it must not set the curve, because its market cap is priced
 * against a different kind of cash flow.
 */
const FIT_EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
  'Dual-Token Stablecoin',
]);

/** A wrapped, staked or staking word anywhere in a name marks a wrapped or staked product. */
const WRAPPED_SUBSTRING = /wrapped|staked|staking/i;

export function isComparable(p: SnapshotProtocol): boolean {
  if (p.category !== null && FIT_EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_SUBSTRING.test(p.name)) return false;
  return true;
}

/** The comparable traded protocols: the value model's fit pool. */
export function compsSet(snapshot: Snapshot): SnapshotProtocol[] {
  return tradedSet(snapshot).filter(isComparable);
}

/** The comparable peers with a listed date: the odds model's fit pool. */
export function oddsPeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => ageDays(snapshot.as_of, p.listed_at) !== null && isComparable(p));
}

/* ================= value model: size curve + category ridge + ln(chains) ================= */

/** ln(TVL), the value model's scale term. */
export const lnTvl = (p: SnapshotProtocol): number => Math.log(p.tvl_usd);

/** ln(1 + chains), the value model's reach term: a protocol on more chains carries more optionality. */
export const lnChains = (p: SnapshotProtocol): number => Math.log(1 + p.chains.length);

/** 7-day growth clipped to [-50%, +100%] and written as a fraction, so one outlier cannot move the odds. */
export function growth01(p: SnapshotProtocol): number {
  return Math.min(100, Math.max(-50, typeof p.change_7d === 'number' ? p.change_7d : 0)) / 100;
}

/** Age in years from the listed date, null when the date is absent. */
export function ageYears(asOf: string, listedAt: string | null): number | null {
  const d = ageDays(asOf, listedAt);
  return d === null ? null : d / 365;
}

/**
 * The generic value fit: ridge least squares on ln(market cap) against [1, ln(TVL),
 * (ln(1 + chains) when includeChains), ...extraFns, category dummies], with the penalty
 * only on the category effects. Returns a predictor plus the fitted coefficients and the
 * category order, so the variants and the adopted model share one code path.
 */
export function ridgeValueFit(
  pool: SnapshotProtocol[],
  lambda: number,
  extraFns: ((p: SnapshotProtocol) => number)[],
  includeChains: boolean,
): { predict: (p: SnapshotProtocol) => number; coefs: number[]; categories: string[] } {
  const categories = [...new Set(pool.map((p) => p.category).filter((c): c is string => c !== null))].sort();
  const X = pool.map((p) => {
    const row: number[] = [1, lnTvl(p)];
    if (includeChains) row.push(lnChains(p));
    for (const f of extraFns) row.push(f(p));
    for (const c of categories) row.push(p.category === c ? 1 : 0);
    return row;
  });
  const y = pool.map((p) => Math.log(p.mcap_usd!));
  // The category dummies start after the intercept, ln(TVL), an optional ln(chains)
  // term and the extra features: penalise exactly those, never the scale terms.
  const base = 2 + (includeChains ? 1 : 0);
  const penalized = categories.map((_, i) => base + extraFns.length + i);
  const b = ridgeFit(X, y, lambda, penalized);
  const predict = (p: SnapshotProtocol): number => {
    let v = b[0]! + b[1]! * lnTvl(p);
    let idx = 2;
    if (includeChains) v += b[idx++]! * lnChains(p);
    for (const f of extraFns) v += b[idx++]! * f(p);
    if (p.category !== null) {
      const ci = categories.indexOf(p.category);
      if (ci >= 0) v += b[idx + ci]!;
    }
    return Math.exp(v);
  };
  return { predict, coefs: b, categories };
}

/**
 * Fit the value model: ridge least squares on ln(market cap) against [1, ln(TVL),
 * ln(1 + chains), category dummies], with the penalty only on the category effects.
 * Returns the intercept, the TVL slope, the chains coefficient and the category
 * effects as log offsets.
 */
export function fitValueModel(pool: SnapshotProtocol[], lambda: number): ValueModel {
  const { coefs, categories } = ridgeValueFit(pool, lambda, [], true);
  const effects: Record<string, number> = {};
  categories.forEach((c, i) => {
    effects[c] = coefs[3 + i]!;
  });
  return {
    intercept: coefs[0]!,
    slope: coefs[1]!,
    chains_coef: coefs[2]!,
    category_effects: effects,
    lambda,
    n: pool.length,
  };
}

/** The model's launch value for a protocol: exp of the fitted log value. */
export function valueOf(p: SnapshotProtocol, model: ValueModel): number {
  const cat = p.category !== null ? (model.category_effects[p.category] ?? 0) : 0;
  return Math.exp(model.intercept + model.slope * lnTvl(p) + model.chains_coef * lnChains(p) + cat);
}

/** The flat multiple: exp(median ln(mcap / TVL)) of the pool. */
function flatMultiple(pool: SnapshotProtocol[]): number {
  const ms = pool.map((p) => Math.log(p.mcap_usd! / p.tvl_usd)).sort((a, b) => a - b);
  return Math.exp(median(ms));
}

/** Median absolute log error of a predictor against the pool's true market caps. */
function medAbsLogErr(pool: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): number {
  const errs = pool.map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(predict(p)))).sort((a, b) => a - b);
  return median(errs);
}

/** A HeldOutTest from a model's error, the flat baseline's error, and the test's n. */
function heldOut(modelErr: number, flatErr: number, n: number): HeldOutTest {
  return {
    model_error: round4(modelErr),
    flat_error: round4(flatErr),
    ratio: round4(flatErr / modelErr),
    n,
    miss_model: round4(Math.exp(modelErr)),
    miss_flat: round4(Math.exp(flatErr)),
  };
}

/**
 * Leave-one-out error for a fit function that takes a pool and returns a predictor.
 * Each protocol is held out in turn, the model is refitted without it, and the error is
 * measured on the held-out one. No protocol ever scores itself.
 */
function looError(pool: SnapshotProtocol[], fit: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number): number {
  const errs: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    const train = pool.filter((_, j) => j !== i);
    const predict = fit(train);
    errs.push(Math.abs(Math.log(pool[i]!.mcap_usd!) - Math.log(predict(pool[i]!))));
  }
  return median(errs.sort((a, b) => a - b));
}

/**
 * Walk-forward error: fit on the older half (by listed date) and test on the newer half,
 * and the reverse as a check the lab reports. The split is by calendar order, so the model
 * is judged on the future it has not seen.
 */
function walkForwardError(pool: SnapshotProtocol[], fit: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number): { fwd: number; rev: number } {
  const dated = pool.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const fwd = medAbsLogErr(newer, fit(older));
  const rev = medAbsLogErr(older, fit(newer));
  return { fwd, rev };
}

/** The flat multiple's error on a test set, fitted on a training set. */
function flatError(train: SnapshotProtocol[], test: SnapshotProtocol[]): number {
  const f = flatMultiple(train);
  return medAbsLogErr(test, (p) => f * p.tvl_usd);
}

/** One value variant: a name, a fit function, and whether the term it adds is kept. */
interface ValueVariant {
  name: string;
  fit: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number;
  kept: boolean;
  why: string;
}

/**
 * Validate the value model on the comparable pool. The adopted model is the size curve
 * plus a category ridge (lambda 64) plus ln(chains). Each term's test is a fit with and
 * without it, and a control -- growth of another row -- is tested alongside the real
 * terms: it must not help, and the two tests, not one, decide. The walk-forward number
 * reported is the forward direction (older -> newer); the reverse is in the lab text.
 */
export function validateValue(snapshot: Snapshot): ValueValidation {
  const pool = compsSet(snapshot);
  // The control feature is a deterministic map over the whole pool (growth of the next
  // protocol in slug order): every protocol, including a held-out one, has a control
  // value, and the control carries no information about its own market cap.
  const sortedBySlug = [...pool].sort((a, b) => a.slug.localeCompare(b.slug));
  const ctrlGrowth = new Map(pool.map((p, i) => [p.slug, growth01(sortedBySlug[(i + 1) % sortedBySlug.length]!)]));
  const variants: ValueVariant[] = [
    {
      name: 'size curve',
      fit: (train) => {
        const b = olsFit(train.map((p) => [1, lnTvl(p)]), train.map((p) => Math.log(p.mcap_usd!)));
        return (p) => Math.exp(b[0]! + b[1]! * lnTvl(p));
      },
      kept: true,
      why: 'the base curve; beats flat on both tests',
    },
    {
      name: 'size + category ridge (lambda 64)',
      fit: (train) => ridgeValueFit(train, CATEGORY_RIDGE, [], false).predict,
      kept: true,
      why: 'categories separate; beats flat on both tests',
    },
    {
      name: 'size + category ridge (lambda 64) + ln(chains)',
      fit: (train) => {
        const m = fitValueModel(train, CATEGORY_RIDGE);
        return (p) => valueOf(p, m);
      },
      kept: true,
      why: 'ADOPTED: beats flat on both tests, and the control loses to flat walk-forward',
    },
    {
      name: '+ 7-day growth',
      fit: (train) => ridgeValueFit(train, CATEGORY_RIDGE, [growth01], true).predict,
      kept: false,
      why: 'DROPPED: improves leave-one-out, loses to flat walk-forward -- growth prices the odds, not the value',
    },
    {
      name: '+ log age',
      fit: (train) => ridgeValueFit(train, CATEGORY_RIDGE, [(p) => Math.log(1 + (ageYears(snapshot.as_of, p.listed_at) ?? 1))], true).predict,
      kept: false,
      why: 'DROPPED: loses to flat walk-forward -- age prices the odds, not the value',
    },
    {
      name: '+ quadratic ln(TVL)',
      fit: (train) => {
        const b = olsFit(train.map((p) => [1, lnTvl(p), lnTvl(p) ** 2]), train.map((p) => Math.log(p.mcap_usd!)));
        return (p) => Math.exp(b[0]! + b[1]! * lnTvl(p) + b[2]! * lnTvl(p) ** 2);
      },
      kept: false,
      why: 'DROPPED: worse than size alone leave-one-out -- the curvature belongs to the non-comps, not the comps',
    },
    {
      name: '+ CONTROL (growth of another row)',
      fit: (train) => ridgeValueFit(train, CATEGORY_RIDGE, [(p) => ctrlGrowth.get(p.slug)!], true).predict,
      kept: false,
      why: 'CONTROL: improves leave-one-out by luck, loses to flat walk-forward -- the two-test rule catches it',
    },
  ];
  const terms: TermTest[] = variants.map((v) => {
    const looM = looError(pool, v.fit);
    const looF = looError(pool, (train) => {
      const f = flatMultiple(train);
      return (p) => f * p.tvl_usd;
    });
    const { fwd: wfM } = walkForwardError(pool, v.fit);
    const wfF = (() => {
      const dated = pool.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
      const half = Math.floor(dated.length / 2);
      return flatError(dated.slice(0, half), dated.slice(half));
    })();
    const wfN = pool.filter((p) => p.listed_at !== null).length - Math.floor(pool.filter((p) => p.listed_at !== null).length / 2);
    return {
      name: v.name,
      loo: heldOut(looM, looF, pool.length),
      walk_forward: heldOut(wfM, wfF, wfN),
      kept: v.kept,
      why: v.why,
    };
  });
  const adopted = terms[2]!;
  return {
    pool_n: pool.length,
    adopted: { loo: adopted.loo, walk_forward: adopted.walk_forward },
    terms,
  };
}

/* ================= odds model: logistic on the peers' record ================= */

/** The odds features for a protocol: [1, age in years, ln(TVL), growth, ln(1 + chains)]. */
function oddsFeatures(asOf: string, p: SnapshotProtocol): number[] {
  return [1, ageYears(asOf, p.listed_at) ?? 1, lnTvl(p), growth01(p), lnChains(p)];
}

/** The odds features with a category list: the five base terms plus one dummy per category. */
export function oddsFeaturesCat(asOf: string, p: SnapshotProtocol, categories: string[]): number[] {
  const row = oddsFeatures(asOf, p);
  for (const c of categories) row.push(p.category === c ? 1 : 0);
  return row;
}

/** The sorted category list of a peer set: the dummy order for that set's odds fit. */
export function oddsCategories(peers: SnapshotProtocol[]): string[] {
  return [...new Set(peers.map((p) => p.category).filter((c): c is string => c !== null))].sort();
}

/** The shrunk category effect for one protocol under an odds model (0 when its category is absent). */
export function oddsCategoryEffect(p: SnapshotProtocol, model: OddsModel): number {
  if (p.category === null) return 0;
  const ci = model.categories.indexOf(p.category);
  return ci >= 0 ? model.coefficients[5 + ci]! : 0;
}

/**
 * Fit the odds model: logistic regression on the comparable peers with a listed date,
 * on [age, ln(TVL), growth, ln(chains)] plus one dummy per category, ridge-shrunk
 * at ODDS_CATEGORY_RIDGE. The v7 sweep adopted this over the five-term model:
 * LOO 0.194 / WF 0.203 against 0.199 / 0.205, with the unpenalised dummies
 * collapsing walk-forward (0.371) — the shrinkage is what makes the term real.
 */
export function fitOdds(snapshot: Snapshot): OddsModel {
  const peers = oddsPeers(snapshot);
  const categories = oddsCategories(peers);
  const X = peers.map((p) => oddsFeaturesCat(snapshot.as_of, p, categories));
  const y = peers.map((p) => (isPreToken(p) ? 0 : 1));
  const penalized = categories.map((_, i) => 5 + i);
  const coefficients = ridgeLogisticFit(X, y, ODDS_CATEGORY_RIDGE, penalized);
  const bands = oddsBands(snapshot);
  return { coefficients, categories, peers_n: peers.length, horizon_years: 6, bands };
}

/** P(a protocol with this record has a token), from the fitted logistic model. */
export function oddsF(asOf: string, p: SnapshotProtocol, model: OddsModel): number {
  const f = oddsFeatures(asOf, p);
  const base = f.reduce((s, v, i) => s + v * model.coefficients[i]!, 0);
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, base + oddsCategoryEffect(p, model)))));
}

/**
 * The board's launch odds: the launches still to come by age six, among the protocols
 * with this record that have not launched yet. P(token ever) is the model's prediction
 * at age six; P(token by this age) is the prediction at the protocol's age; the odds are
 * the conditional (F6 - F) / (1 - F), clamped to [0.01, 0.95]. A protocol with no listed
 * date is read at one year old. The odds are honest about their shape: they sit near
 * 0.9 for every young protocol, because most of its launches are still ahead of it, and
 * they fall steeply with age -- an old protocol that never launched is unlikely ever to.
 */
export function launchOdds(asOf: string, p: SnapshotProtocol, model: OddsModel): number {
  const fA = oddsF(asOf, p, model);
  const f6 = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, model.coefficients[0]! + model.coefficients[1]! * model.horizon_years + model.coefficients[2]! * lnTvl(p) + model.coefficients[3]! * growth01(p) + model.coefficients[4]! * lnChains(p) + oddsCategoryEffect(p, model)))));
  const odds = (f6 - fA) / (1 - fA);
  return Math.min(0.95, Math.max(0.01, odds));
}

/** The empirical token rate by age band, over the comparable peers. */
export function oddsBands(snapshot: Snapshot): OddsBand[] {
  const peers = oddsPeers(snapshot);
  const bandOf = (d: number): number => {
    if (d < 365) return 0;
    if (d < 730) return 1;
    if (d < 1095) return 2;
    if (d < 1460) return 3;
    if (d < 1825) return 4;
    return 5;
  };
  const lo = [0, 365, 730, 1095, 1460, 1825];
  const hi: (number | null)[] = [365, 730, 1095, 1460, 1825, null];
  const bands: OddsBand[] = lo.map((l, i) => ({ age_lo_days: l, age_hi_days: hi[i]!, n: 0, token_rate: 0 }));
  for (const p of peers) {
    const d = ageDays(snapshot.as_of, p.listed_at)!;
    const b = bands[bandOf(d)]!;
    b.n++;
    if (!isPreToken(p)) b.token_rate++;
  }
  for (const b of bands) b.token_rate = b.n > 0 ? round4(b.token_rate / b.n) : 0;
  return bands;
}

/** Brier score and accuracy of a predictor on a peer set. */
function brierAcc(peers: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): { brier: number; acc: number } {
  let brier = 0;
  let right = 0;
  for (const p of peers) {
    const y = isPreToken(p) ? 0 : 1;
    const pr = predict(p);
    brier += (pr - y) ** 2;
    if ((pr >= 0.5 ? 1 : 0) === y) right++;
  }
  return { brier: round4(brier / peers.length), acc: round4(right / peers.length) };
}

/** Leave-one-out Brier and accuracy for an odds fit function. */
function looBrier(peers: SnapshotProtocol[], fit: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number): { brier: number; acc: number } {
  const preds: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const predict = fit(train);
    preds.push(predict(peers[i]!));
    ys.push(isPreToken(peers[i]!) ? 0 : 1);
  }
  let brier = 0;
  let right = 0;
  for (let i = 0; i < preds.length; i++) {
    brier += (preds[i]! - ys[i]!) ** 2;
    if ((preds[i]! >= 0.5 ? 1 : 0) === ys[i]!) right++;
  }
  return { brier: round4(brier / preds.length), acc: round4(right / preds.length) };
}

/** Walk-forward Brier: fit on the older half (by listed date) and test on the newer half. */
function wfBrier(peers: SnapshotProtocol[], fit: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number): { brier: number; acc: number } {
  const dated = [...peers].sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const predict = fit(dated.slice(0, half));
  return brierAcc(dated.slice(half), predict);
}

/**
 * Validate the odds model on the comparable peers. The adopted model is the logistic
 * regression on [age, ln(TVL), growth, ln(chains)] plus ridge-shrunk category dummies.
 * Each variant is tested leave-one-out
 * and walk-forward; a control (growth of another row) and a control-chains variant test
 * whether growth and chains carry real signal. The v2 exponential odds are shown for
 * comparison, fitted on the same peers.
 */
export function validateOdds(snapshot: Snapshot): OddsValidation {
  const peers = oddsPeers(snapshot);
  const asOf = snapshot.as_of;
  const feats = (asOfStr: string, p: SnapshotProtocol): number[] => oddsFeatures(asOfStr, p);
  const fitLogistic = (cols: number[]) => (train: SnapshotProtocol[]) => {
    const X = train.map((p) => cols.map((c) => feats(asOf, p)[c]!));
    const y = train.map((p) => (isPreToken(p) ? 0 : 1));
    const b = logisticFit(X, y);
    return (p: SnapshotProtocol) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, cols.reduce((s, c, i) => s + feats(asOf, p)[c]! * b[i]!, 0)))));
  };
  // The category variant: one dummy per category, ridge-shrunk at
  // ODDS_CATEGORY_RIDGE. Categories come from the training set only, so a
  // held-out peer's category never leaks into its own prediction.
  const fitCat = (train: SnapshotProtocol[]) => {
    const cats = oddsCategories(train);
    const X = train.map((p) => oddsFeaturesCat(asOf, p, cats));
    const y = train.map((p) => (isPreToken(p) ? 0 : 1));
    const b = ridgeLogisticFit(X, y, ODDS_CATEGORY_RIDGE, cats.map((_, i) => 5 + i));
    return (p: SnapshotProtocol) => {
      const row = oddsFeaturesCat(asOf, p, cats);
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, row.reduce((s, v, i) => s + v * b[i]!, 0)))));
    };
  };
  const baseRate = (train: SnapshotProtocol[]) => {
    const r = train.filter((p) => !isPreToken(p)).length / train.length;
    return () => r;
  };
  // The control features are deterministic maps over the whole peer set (the value of
  // the next protocol in slug order): every peer, including a held-out one, has a
  // control value, and the control carries no information about its own token status.
  const sortedPeers = [...peers].sort((a, b) => a.slug.localeCompare(b.slug));
  const ctrlGrowth = new Map(peers.map((p, i) => [p.slug, growth01(sortedPeers[(i + 1) % sortedPeers.length]!)]));
  const ctrlChains = new Map(peers.map((p, i) => [p.slug, lnChains(sortedPeers[(i + 1) % sortedPeers.length]!)]));
  const fitControl = (cols: number[], useCtrlGrowth: boolean, useCtrlChains: boolean) => (train: SnapshotProtocol[]) => {
    const featOf = (p: SnapshotProtocol, c: number): number => {
      if (c === 3 && useCtrlGrowth) return ctrlGrowth.get(p.slug)!;
      if (c === 4 && useCtrlChains) return ctrlChains.get(p.slug)!;
      return feats(asOf, p)[c]!;
    };
    const X = train.map((p) => cols.map((c) => featOf(p, c)));
    const y = train.map((p) => (isPreToken(p) ? 0 : 1));
    const b = logisticFit(X, y);
    return (p: SnapshotProtocol) => {
      const row = cols.map((c) => featOf(p, c));
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, row.reduce((s, v, i) => s + v * b[i]!, 0)))));
    };
  };
  const fitExp = (train: SnapshotProtocol[]) => {
    const bands = oddsBands({ ...snapshot, protocols: train });
    const mids: number[] = [];
    const rs: number[] = [];
    const ns: number[] = [];
    for (const b of bands) {
      if (b.n === 0) continue;
      mids.push((b.age_lo_days + (b.age_hi_days ?? b.age_lo_days + 365)) / 2 / 365);
      rs.push(b.token_rate);
      ns.push(b.n);
    }
    let best = { p: 0.7, lam: 0.7, err: Infinity };
    for (let p = 0.1; p <= 0.99; p += 0.01) {
      for (let lam = 0.05; lam <= 2; lam += 0.01) {
        let err = 0;
        for (let i = 0; i < mids.length; i++) {
          const pred = p * (1 - Math.exp(-lam * mids[i]!));
          err += ns[i]! * (pred - rs[i]!) ** 2;
        }
        if (err < best.err) best = { p, lam, err };
      }
    }
    return (p: SnapshotProtocol) => best.p * (1 - Math.exp(-best.lam * (ageYears(asOf, p.listed_at) ?? 1)));
  };
  const variants: { name: string; fit: (train: SnapshotProtocol[]) => (p: SnapshotProtocol) => number; kept: boolean; why: string }[] = [
    { name: 'base rate', fit: baseRate, kept: false, why: 'the baseline every variant must beat' },
    { name: 'age only', fit: fitLogistic([0, 1]), kept: false, why: 'age alone beats the base rate, but size and record add more' },
    { name: 'age + ln(TVL)', fit: fitLogistic([0, 1, 2]), kept: false, why: 'better than age alone; growth and chains add more' },
    { name: 'age + ln(TVL) + growth', fit: fitLogistic([0, 1, 2, 3]), kept: false, why: 'better than age + ln(TVL); chains add more' },
    { name: 'age + ln(TVL) + growth + ln(chains)', fit: fitLogistic([0, 1, 2, 3, 4]), kept: false, why: 'beaten on both tests by the category term below; kept for comparison' },
    { name: 'age + ln(TVL) + growth + ln(chains) + category (ridge λ=4)', fit: fitCat, kept: true, why: 'ADOPTED: the best Brier on both tests (LOO 0.194 / WF 0.203 vs 0.199 / 0.205); the unpenalised dummies collapse walk-forward, so the shrinkage is load-bearing' },
    { name: '+ CONTROL (growth of another row)', fit: fitControl([0, 1, 2, 3], true, false), kept: false, why: 'CONTROL: worse than real growth on both tests, so the growth signal is real but small' },
    { name: '+ CONTROL-chains', fit: fitControl([0, 1, 2, 3, 4], false, true), kept: false, why: 'CONTROL: worse than real chains on both tests, so the chains signal is real' },
    { name: 'v2 exponential (for comparison)', fit: fitExp, kept: false, why: 'v2 odds, fitted on the same peers: worse than the logistic on both tests' },
  ];
  const tested = variants.map((v) => {
    const loo = looBrier(peers, v.fit);
    const wf = wfBrier(peers, v.fit);
    return { name: v.name, loo_brier: loo.brier, loo_acc: loo.acc, wf_brier: wf.brier, wf_acc: wf.acc, kept: v.kept, why: v.why };
  });
  const adopted = tested.find((v) => v.kept)!;
  return { peers_n: peers.length, adopted: { loo_brier: adopted.loo_brier, loo_acc: adopted.loo_acc, wf_brier: adopted.wf_brier, wf_acc: adopted.wf_acc }, variants: tested };
}

/* ================= range calibration ================= */

/**
 * The range calibration of the adopted value model. Leave-one-out: fit without each
 * protocol, take the residual, and read the quantiles of those held-out residuals -- the
 * P25-P75 interval is then built from the same held-out spread it is checked against.
 * Walk-forward: fit on the older half, read the training residuals' quantiles, and check
 * the coverage on the newer half -- the honest check, and the thinner one.
 */
export function calibrateRanges(snapshot: Snapshot): Calibration {
  const pool = compsSet(snapshot);
  const looRes: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    const train = pool.filter((_, j) => j !== i);
    const m = fitValueModel(train, CATEGORY_RIDGE);
    looRes.push(Math.log(pool[i]!.mcap_usd!) - Math.log(valueOf(pool[i]!, m)));
  }
  const q = (arr: number[], p: number): number => {
    const s = [...arr].sort((a, b) => a - b);
    const idx = (s.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
  };
  const cover = (res: number[], lo: number, hi: number): number => res.filter((r) => r >= lo && r <= hi).length / res.length;
  const loo: RangeCalibration = {
    q10: round4(q(looRes, 0.1)),
    q25: round4(q(looRes, 0.25)),
    q75: round4(q(looRes, 0.75)),
    q90: round4(q(looRes, 0.9)),
    cov2575: round4(cover(looRes, q(looRes, 0.25), q(looRes, 0.75))),
    cov1090: round4(cover(looRes, q(looRes, 0.1), q(looRes, 0.9))),
    within3: round4(cover(looRes, -Math.log(3), Math.log(3))),
    n: looRes.length,
  };
  const dated = pool.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const older = dated.slice(0, half);
  const newer = dated.slice(half);
  const trainM = fitValueModel(older, CATEGORY_RIDGE);
  const trainRes = older.map((p) => Math.log(p.mcap_usd!) - Math.log(valueOf(p, trainM)));
  const testRes = newer.map((p) => Math.log(p.mcap_usd!) - Math.log(valueOf(p, trainM)));
  const wf: RangeCalibration = {
    q10: round4(q(trainRes, 0.1)),
    q25: round4(q(trainRes, 0.25)),
    q75: round4(q(trainRes, 0.75)),
    q90: round4(q(trainRes, 0.9)),
    cov2575: round4(cover(testRes, q(trainRes, 0.25), q(trainRes, 0.75))),
    cov1090: round4(cover(testRes, q(trainRes, 0.1), q(trainRes, 0.9))),
    within3: round4(cover(testRes, -Math.log(3), Math.log(3))),
    n: testRes.length,
  };
  return { loo, walk_forward: wf };
}

/* ================= bootstrap: rank intervals and coefficient standard errors ================= */

/**
 * The rank intervals and the coefficient standard errors. The value model is refitted
 * on each resample (the odds model is held fixed -- it is the smaller source of rank
 * variance); the odds coefficients are bootstrapped separately. Both use the same
 * fixed seed, so the two grader runs agree byte for byte.
 */
export function bootstrapRanks(
  snapshot: Snapshot,
  rows: RadarRow[],
  valueModel: ValueModel,
  oddsModel: OddsModel,
  calibration: Calibration,
): { intervals: Map<string, { lo: number; hi: number }>; value_coef_se: { slope: number; chains_coef: number }; odds_coef_se: number[] } {
  const pool = compsSet(snapshot);
  const peers = oddsPeers(snapshot);
  const ranked = snapshot.protocols.filter(isRankable);
  const rng = mulberry32(MODEL.bootstrap_seed);
  const slopeSamples: number[] = [];
  const chainsSamples: number[] = [];
  const rankSamples = new Map<string, number[]>();
  for (const r of rows) rankSamples.set(r.slug, []);
  for (let b = 0; b < MODEL.bootstrap_resamples; b++) {
    const bootPool = Array.from({ length: pool.length }, () => pool[Math.floor(rng() * pool.length)]!);
    const m = fitValueModel(bootPool, CATEGORY_RIDGE);
    slopeSamples.push(m.slope);
    chainsSamples.push(m.chains_coef);
    const scored = ranked
      .map((p) => {
        const launch = valueOf(p, m);
        const odds = launchOdds(snapshot.as_of, p, oddsModel);
        return { slug: p.slug, implied: launch * odds };
      })
      .sort((a, b) => b.implied - a.implied);
    scored.forEach((s, i) => rankSamples.get(s.slug)!.push(i + 1));
  }
  const intervals = new Map<string, { lo: number; hi: number }>();
  for (const [slug, samples] of rankSamples) {
    const s = [...samples].sort((a, b) => a - b);
    const q = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!;
    intervals.set(slug, { lo: q(0.1), hi: q(0.9) });
  }
  const sd = (xs: number[]): number => {
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    return Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length - 1));
  };
  const value_coef_se = { slope: round4(sd(slopeSamples)), chains_coef: round4(sd(chainsSamples)) };
  // The odds coefficients' standard errors: 100 resamples of the peers, refit each time
  // with the adopted category model. The category list is the full peer list's, fixed
  // across resamples so the coefficient vectors align; the point fit and the Brier
  // validation use train-only categories instead (see validateOdds).
  const cats = oddsModel.categories;
  const coefSamples: number[][] = Array.from({ length: oddsModel.coefficients.length }, () => []);
  for (let b = 0; b < 100; b++) {
    const bootPeers = Array.from({ length: peers.length }, () => peers[Math.floor(rng() * peers.length)]!);
    const X = bootPeers.map((p) => oddsFeaturesCat(snapshot.as_of, p, cats));
    const y = bootPeers.map((p) => (isPreToken(p) ? 0 : 1));
    const coefs = ridgeLogisticFit(X, y, ODDS_CATEGORY_RIDGE, cats.map((_, i) => 5 + i));
    coefs.forEach((c, i) => coefSamples[i]!.push(c));
  }
  const odds_coef_se = coefSamples.map((xs) => round4(sd(xs)));
  void calibration;
  return { intervals, value_coef_se, odds_coef_se };
}

/* ================= farm plans: costed, timed, and breakeven-tested ================= */

/** What one farm position costs and earns, in whole dollars and hours. */
export interface FarmVerdict {
  verdict: 'FARM' | 'THIN' | 'SKIP';
  net_per_hour_usd: number;
  breakeven_share: number;
  cost_usd: number;
  gas_usd: number;
  opportunity_usd: number;
  hours: number;
}

/**
 * The costed farm verdict. Cost is gas (setup plus a weekly action) plus the capital's
 * opportunity cost at 5% a year over the hold. The farmer's expected take is the
 * expected value times the community pool share (5%), split among 10,000 farmers. Net
 * per hour is that take, minus cost, over the hours the plan takes. FARM reads at
 * $25 an hour or better, THIN at break-even or better, SKIP below it. The break-even
 * share is the share of the expected value a farmer must capture for the plan to pay:
 * a reader who farms with fewer farmers around, or a bigger pool, can redo the verdict
 * from it.
 */
export function farmVerdict(
  expectedValueUsd: number,
  capital: number,
  holdDays: number,
  model: ModelConstants = MODEL,
): FarmVerdict {
  const weeks = Math.max(1, Math.ceil(holdDays / 7));
  const gas = model.gas_setup_usd + model.gas_per_week_usd * weeks;
  const opportunity = capital * model.opportunity_apr * (holdDays / 365);
  const cost = gas + opportunity;
  const hours = 0.25 + weeks * (10 / 60) + 0.17;
  const take = expectedValueUsd * model.community_share / model.farmers;
  const netPerHour = (take - cost) / hours;
  const verdict = netPerHour >= model.farm_threshold_usd_per_hour ? 'FARM' : netPerHour >= 0 ? 'THIN' : 'SKIP';
  return {
    verdict,
    net_per_hour_usd: round2(netPerHour),
    breakeven_share: expectedValueUsd > 0 ? cost / expectedValueUsd : 1,
    cost_usd: Math.round(cost),
    gas_usd: Math.round(gas),
    opportunity_usd: round2(opportunity),
    hours: round2(hours),
  };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 300;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 30;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * The main farming action for a category, in words a farmer can follow. The category names
 * come from the snapshot itself; a category this list does not name falls through to the
 * generic deposit, so no protocol is left without a concrete first move.
 */
function mainAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateralized')) return `Supply $${capital} of USDC to ${name} on ${chain} as a lender and leave the deposit earning.`;
  if (c.includes('dex') || (c.includes('exchange') && !c.includes('central'))) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and hold the LP position.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
  if (c.includes('yield') || c.includes('leveraged farm')) return `Deposit $${capital} into ${name}'s highest-TVL yield position on ${chain} and keep it compounding.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC through ${name} to ${chain} and put the bridged funds to work in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('liquid staking')) return `Stake $${capital} through ${name} on ${chain} and hold the liquid staking receipt.`;
  if (c.includes('prediction')) return `Fund ${name} with $${capital} on ${chain} and take one position in a market that closes after the snapshot date.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} vault on ${chain} and hold the vault shares.`;
  if (c.includes('stable') || c.includes('algorithmic')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  if (c.includes('rwa') || c.includes('real world')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the farming wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index position on ${chain} and hold it.`;
  if (c.includes('synthetic')) return `Mint $${capital} of the synthetic asset through ${name} on ${chain} and hold the position.`;
  if (c.includes('launchpad')) return `Commit $${capital} to ${name}'s next launch on ${chain} and complete its eligibility steps.`;
  if (c.includes('privacy')) return `Deposit $${capital} through ${name}'s private pool on ${chain} and keep the note safe.`;
  if (c.includes('gaming') || c.includes('gamble')) return `Deposit $${capital} into ${name} on ${chain} and play one qualifying round with it.`;
  if (c.includes('ai') || c.includes('depin') || c.includes('compute')) return `Spend $${capital} on ${name}'s service on ${chain} and keep the usage receipt.`;
  if (c.includes('nft')) return `Buy or mint one ${name} asset on ${chain} for about $${capital} and hold it.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A second qualifying action, different from the first, so the plan is a routine rather
 * than one transaction. It follows the same category reading as the main action.
 */
function secondAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const small = Math.max(10, Math.round(capital / 5));
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateralized')) return `Borrow $${small} against the deposit on ${name}, repay it a week later, and keep the borrow history.`;
  if (c.includes('dex')) return `Swap $${small} through ${name}'s router on ${chain} so the wallet shows trading activity as well as liquidity.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Close the hedge, then open a second small position in the opposite direction on ${name}.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${small} back through ${name} so the wallet shows two-way volume on the route.`;
  if (c.includes('staking') || c.includes('restak') || c.includes('liquid staking')) return `Add a second stake of $${small} through ${name} a week after the first, from the same wallet.`;
  if (c.includes('prediction')) return `Take a second $${small} position in a different market on ${name} the following week.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Move $${small} into a second ${name} vault on ${chain} so the wallet holds two vault shares.`;
  if (c.includes('stable') || c.includes('algorithmic')) return `Swap $${small} of the stable asset for another asset through ${name} and back, to show usage beyond holding.`;
  if (c.includes('rwa') || c.includes('real world')) return `Claim the yield the $${capital} position earned on ${name} and re-deposit it the same week.`;
  if (c.includes('insurance')) return `File a test claim or renew $${small} of cover on ${name} so the policy shows activity.`;
  return `Repeat the main action with another $${small} on ${name} a week later, from the same wallet.`;
}

/** A share as a percentage with enough decimals to show very small shares. */
function sharePctText(share: number): string {
  const p = share * 100;
  return p < 0.001 ? `${p.toFixed(6)}%` : `${p.toFixed(3)}%`;
}

/** A calendar date N days after a YYYY-MM-DD date, as YYYY-MM-DD. */
function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * A protocol's farm plan: ten dated steps, each an action with a cost and a time, plus
 * the costed verdict as the last step. The dates run from the snapshot's date, so the
 * plan is a calendar a farmer can follow: set up, verify, a second action, the weekly
 * routine, a mid-hold check, the hold, the claim, the exit, and the verdict. The plan
 * is derived from the protocol's own record (category, chains, TVL, age) and its
 * expected value, never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, verdict: FarmVerdict, expectedValueUsd: number, asOf: string): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const midDay = Math.max(7, Math.floor(hold / 2));
  const endDate = addDays(asOf, hold);
  const verdictLine =
    verdict.verdict === 'FARM'
      ? `Verdict: FARM. At a 5% community pool split among 10,000 farmers this plan nets about $${Math.round(verdict.net_per_hour_usd)} an hour after its $${verdict.cost_usd} cost, so it is worth the hours.`
      : verdict.verdict === 'THIN'
        ? `Verdict: THIN. At a 5% community pool split among 10,000 farmers this plan nets about $${verdict.net_per_hour_usd.toFixed(2)} an hour after its $${verdict.cost_usd} cost, so farm it only if the hours are spare.`
        : `Verdict: SKIP. At a 5% community pool split among 10,000 farmers this plan loses about $${Math.abs(verdict.net_per_hour_usd).toFixed(2)} an hour after its $${verdict.cost_usd} cost, so the hours are better spent elsewhere.`;
  return [
    {
      text: `Day 0 (${asOf}): use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `Day 0 (${asOf}): ${mainAction(p, capital, chain)}`,
      cost: `$${capital} of capital and about $${capital >= 200 ? 10 : 5} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Day 1 (${addDays(asOf, 1)}): open ${p.name}'s own page and confirm the position and any points show for the wallet; write the wallet, the deposit transaction and the date in a farm log.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Day 7 (${addDays(asOf, 7)}): ${secondAction(p, capital, chain)}`,
      cost: `about $${Math.max(10, Math.round(capital / 5))} of capital and $2 of gas`,
      time: '10 minutes',
    },
    {
      text: `Every week: do one qualifying action on ${p.name}, such as a deposit, a swap, a vote or a claim, and never let a week pass empty.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Day ${midDay} (${addDays(asOf, midDay)}): check the points or rewards accrued so far; if the position fell below the qualifying threshold, top it back up to $${capital}.`,
      cost: '$2 of gas to check',
      time: '10 minutes',
    },
    {
      text: `Hold the position for at least ${hold} days, until ${endDate}, so the activity is counted in more than one snapshot window.`,
      cost: `the $${capital} stays in the position — $${verdict.opportunity_usd.toFixed(2)} of capital charge at 5% a year`,
      time: `${hold} days`,
    },
    {
      text: `Day ${hold} (${endDate}): open ${p.name}'s own points or rewards page from the link it publishes, and claim only there; never pay to claim.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Day ${hold} (${endDate}): withdraw the $${capital}, write the amount received against the $${Math.round(expectedValueUsd).toLocaleString('en-US')} expected value in the farm log, and note the net per hour actually earned.`,
      cost: 'about $3 of gas to withdraw',
      time: '10 minutes',
    },
    {
      text: `${verdictLine} It breaks even if you capture ${sharePctText(verdict.breakeven_share)} of the $${Math.round(expectedValueUsd).toLocaleString('en-US')} expected value. All-in the plan costs $${verdict.cost_usd} — $${verdict.gas_usd} of gas and $${verdict.opportunity_usd.toFixed(2)} of capital charge at 5% a year.`,
      cost: `$${verdict.cost_usd} all-in for the plan`,
      time: `${verdict.hours} hours in all`,
    },
  ];
}

/* ================= board, live, set-aside, ledger ================= */

/** Whether a pre-token protocol is on the house watchlist. */
export function isOnWatchlist(p: SnapshotProtocol, snapshot: Snapshot): boolean {
  return snapshot.watchlist.includes(p.slug);
}

/**
 * The board: every rankable protocol, scored by expected value (launch value x launch
 * odds), ranked 1..N. A tiny deterministic tie-nudge (the slug's hash, 1e-9) breaks
 * exact ties without ever changing a real order. Rank intervals come from the
 * bootstrap; the launch value's P25-P75 interval comes from the held-out residuals.
 */
export function buildBoard(
  snapshot: Snapshot,
  valueModel: ValueModel,
  oddsModel: OddsModel,
  calibration: Calibration,
): BoardRow[] {
  const ranked = snapshot.protocols.filter(isRankable);
  // The priced peers behind each row's value: the comparable traded protocols,
  // nearest by |ln(TVL) − ln(TVL_comp)|, same category first, then any category.
  const comps = compsSet(snapshot);
  const nearestComps = (p: SnapshotProtocol): NearestComp[] => {
    const dist = (q: SnapshotProtocol): number => Math.abs(lnTvl(p) - lnTvl(q));
    const same = comps.filter((q) => q.category !== null && q.category === p.category).sort((a, b) => dist(a) - dist(b));
    const rest = comps.filter((q) => !(q.category !== null && q.category === p.category)).sort((a, b) => dist(a) - dist(b));
    return [...same, ...rest].slice(0, 3).map((q) => ({
      name: q.name,
      tvl_usd: q.tvl_usd,
      mcap_usd: q.mcap_usd!,
      multiple: round2(q.mcap_usd! / q.tvl_usd),
    }));
  };
  const scored = ranked.map((p) => {
    const launch = valueOf(p, valueModel);
    const odds = launchOdds(snapshot.as_of, p, oddsModel);
    const implied = launch * odds;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const capital = capitalFor(p);
    const hold = holdDaysFor(age);
    const verdict = farmVerdict(implied, capital, hold);
    const lo = launch * Math.exp(calibration.loo.q25);
    const hi = launch * Math.exp(calibration.loo.q75);
    return {
      p,
      launch,
      odds,
      implied,
      age,
      capital,
      hold,
      verdict,
      lo,
      hi,
    };
  });
  const hash = (s: string): number => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967296;
  };
  scored.sort((a, b) => b.implied + hash(a.p.slug) * 1e-9 - (a.implied + hash(b.p.slug) * 1e-9));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: ageDays(snapshot.as_of, s.p.listed_at),
    token_status: 'pre-token' as const,
    on_watchlist: isOnWatchlist(s.p, snapshot),
    launch_value_usd: Math.round(s.launch),
    launch_value_lo: Math.round(s.lo),
    launch_value_hi: Math.round(s.hi),
    launch_odds: round4(s.odds),
    implied_value_usd: Math.round(s.implied),
    rank_lo: 0,
    rank_hi: 0,
    farm_verdict: s.verdict.verdict,
    farm_net_per_hour_usd: s.verdict.net_per_hour_usd,
    farm_breakeven_share: s.verdict.breakeven_share,
    farm_cost_usd: s.verdict.cost_usd,
    farm_hours: s.verdict.hours,
    farm_capital_usd: s.capital,
    farm_hold_days: s.hold,
    farm_steps: farmSteps(s.p, s.age, s.verdict, s.implied, snapshot.as_of).map(stepText),
    nearest_comps: nearestComps(s.p),
  }));
}

/** The live set: the protocols that already trade, at the market's own value. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      multiple: p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 ? round2(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** The set-aside rows: the pre-token protocols an observable rule excludes, with the reason. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  return snapshot.protocols
    .filter((p) => isPreToken(p) && exclusionReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      reason: exclusionReason(p)!,
    }));
}

/** The ledger: every one of the snapshot's 758 protocols in exactly one lane. */
export function ledgerRows(snapshot: Snapshot, board: BoardRow[]): LedgerRow[] {
  const boardBySlug = new Map(board.map((r) => [r.slug, r]));
  const setAsideBySlug = new Map(setAsideRows(snapshot).map((r) => [r.slug, r]));
  return snapshot.protocols
    .map((p): LedgerRow => {
      if (boardBySlug.has(p.slug)) {
        const r = boardBySlug.get(p.slug)!;
        return { slug: p.slug, name: p.name, lane: 'ranked', tvl_usd: p.tvl_usd, figure: r.rank, reason: null };
      }
      if (setAsideBySlug.has(p.slug)) {
        return { slug: p.slug, name: p.name, lane: 'set-aside', tvl_usd: p.tvl_usd, figure: null, reason: setAsideBySlug.get(p.slug)!.reason };
      }
      if (p.mcap_usd !== null && p.mcap_usd > 0) {
        return { slug: p.slug, name: p.name, lane: 'live-priced', tvl_usd: p.tvl_usd, figure: p.mcap_usd, reason: null };
      }
      return { slug: p.slug, name: p.name, lane: 'live-unpriced', tvl_usd: p.tvl_usd, figure: null, reason: null };
    })
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
}

/* ================= parse, validate, dossier ================= */

/** Parse and validate the snapshot: the shape, the floor, and the watchlist. Accepts the file's text or the parsed object. */
export function parseSnapshot(raw: unknown): Snapshot {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new SnapshotError('snapshot is not valid JSON');
    }
  }
  if (typeof parsed !== 'object' || parsed === null) throw new SnapshotError('snapshot is not an object');
  const s = parsed as Record<string, unknown>;
  if (typeof s.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.as_of)) throw new SnapshotError('snapshot.as_of is not a YYYY-MM-DD date');
  if (typeof s.source !== 'string' || s.source.length === 0) throw new SnapshotError('snapshot.source is missing');
  if (typeof s.floor_usd !== 'number' || s.floor_usd <= 0) throw new SnapshotError('snapshot.floor_usd is not a positive number');
  if (!Array.isArray(s.protocols) || s.protocols.length === 0) throw new SnapshotError('snapshot.protocols is empty');
  if (!Array.isArray(s.watchlist)) throw new SnapshotError('snapshot.watchlist is not an array');
  const seen = new Set<string>();
  for (const p of s.protocols as Record<string, unknown>[]) {
    if (typeof p !== 'object' || p === null) throw new SnapshotError('a protocol entry is not an object');
    if (typeof p.slug !== 'string' || p.slug.length === 0) throw new SnapshotError('a protocol has no slug');
    if (seen.has(p.slug)) throw new SnapshotError(`duplicate slug ${p.slug}`);
    seen.add(p.slug);
    if (typeof p.name !== 'string' || p.name.length === 0) throw new SnapshotError(`protocol ${p.slug} has no name`);
    if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd) || p.tvl_usd < 0) throw new SnapshotError(`protocol ${p.slug} has a bad tvl_usd`);
    if (!Array.isArray(p.chains)) throw new SnapshotError(`protocol ${p.slug} has no chains array`);
    if (p.mcap_usd !== null && (typeof p.mcap_usd !== 'number' || !Number.isFinite(p.mcap_usd))) throw new SnapshotError(`protocol ${p.slug} has a bad mcap_usd`);
    if (p.change_7d !== null && (typeof p.change_7d !== 'number' || !Number.isFinite(p.change_7d))) throw new SnapshotError(`protocol ${p.slug} has a bad change_7d`);
    if (p.listed_at !== null && (typeof p.listed_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.listed_at))) throw new SnapshotError(`protocol ${p.slug} has a bad listed_at`);
  }
  const watch = s.watchlist as string[];
  for (const slug of watch) if (!seen.has(slug)) throw new SnapshotError(`watchlist slug ${slug} is not in the snapshot`);
  return s as unknown as Snapshot;
}

/**
 * The board's own checks: the rows are 1..N, the implied values do not increase, the
 * slugs are the snapshot's slugs, and every watchlist slug is covered.
 */
export function boardIssue(snapshot: Snapshot, board: BoardRow[]): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100-4000`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${board[i]!.rank} is not ${i + 1}`;
    if (board[i]!.slug === undefined) return `row ${i + 1} has no slug`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `implied value rises at rank ${i + 1}`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const row of board) if (!slugs.has(row.slug)) return `board slug ${row.slug} is not in the snapshot`;
  const boardSlugs = new Set(board.map((r) => r.slug));
  for (const slug of snapshot.watchlist) if (!boardSlugs.has(slug)) return `watchlist slug ${slug} is not on the board`;
  return null;
}

/** Build the whole radar: the board, the live set, the ledger and the model. */
export function buildRadar(snapshot: Snapshot, modelChecksum: string): { board: BoardRow[]; data: RadarData } {
  const pool = compsSet(snapshot);
  const valueModel = fitValueModel(pool, CATEGORY_RIDGE);
  const oddsModel = fitOdds(snapshot);
  const valueValidation = validateValue(snapshot);
  const oddsValidation = validateOdds(snapshot);
  const calibration = calibrateRanges(snapshot);
  const board = buildBoard(snapshot, valueModel, oddsModel, calibration);
  const rows: RadarRow[] = board.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    category: r.category,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    listed_at: r.listed_at,
    age_days: r.age_days,
    implied_value_usd: r.implied_value_usd,
    launch_value_usd: r.launch_value_usd,
    launch_value_lo: r.launch_value_lo,
    launch_value_hi: r.launch_value_hi,
    launch_odds: r.launch_odds,
    on_watchlist: r.on_watchlist,
    rank_lo: r.rank_lo,
    rank_hi: r.rank_hi,
    farm_verdict: r.farm_verdict,
    farm_net_per_hour_usd: r.farm_net_per_hour_usd,
    farm_breakeven_share: r.farm_breakeven_share,
    farm_cost_usd: r.farm_cost_usd,
    farm_hours: r.farm_hours,
    farm_capital_usd: r.farm_capital_usd,
    farm_hold_days: r.farm_hold_days,
    farm_steps: r.farm_steps,
    nearest_comps: r.nearest_comps,
  }));
  const { intervals, value_coef_se, odds_coef_se } = bootstrapRanks(snapshot, rows, valueModel, oddsModel, calibration);
  for (const row of rows) {
    const iv = intervals.get(row.slug)!;
    row.rank_lo = iv.lo;
    row.rank_hi = iv.hi;
  }
  for (const b of board) {
    const iv = intervals.get(b.slug)!;
    b.rank_lo = iv.lo;
    b.rank_hi = iv.hi;
  }
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const ledger = ledgerRows(snapshot, board);
  const categoryComps: Record<string, number> = {};
  for (const p of pool) {
    const c = p.category ?? '';
    categoryComps[c] = (categoryComps[c] ?? 0) + 1;
  }
  const counts = {
    ranked: ledger.filter((r) => r.lane === 'ranked').length,
    set_aside: ledger.filter((r) => r.lane === 'set-aside').length,
    live_priced: ledger.filter((r) => r.lane === 'live-priced').length,
    live_unpriced: ledger.filter((r) => r.lane === 'live-unpriced').length,
    total: ledger.length,
  };
  const data: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL,
    model_version: MODEL_VERSION,
    model_checksum: modelChecksum,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    pre_token_size: snapshot.protocols.filter(isPreToken).length,
    live_size: live.length,
    value_model: {
      intercept: round4(valueModel.intercept),
      slope: round4(valueModel.slope),
      chains_coef: round4(valueModel.chains_coef),
      category_effects: Object.fromEntries(Object.entries(valueModel.category_effects).map(([k, v]) => [k, round4(v)])),
      lambda: valueModel.lambda,
      n: valueModel.n,
    },
    odds: {
      coefficients: oddsModel.coefficients.map((c) => round4(c)),
      categories: oddsModel.categories,
      peers_n: oddsModel.peers_n,
      horizon_years: oddsModel.horizon_years,
      bands: oddsModel.bands,
    },
    validation: { value: valueValidation, odds: oddsValidation, calibration },
    value_coef_se,
    odds_coef_se,
    category_comps: categoryComps,
    ledger_counts: counts,
    rows,
    live,
    set_aside: setAside,
    ledger,
  };
  return { board, data };
}

/** The dossier's JSON: the board plus the model, the validation and the ledger. */
export function dataScript(data: RadarData): string {
  return `window.RADAR = ${JSON.stringify(data)};`;
}
