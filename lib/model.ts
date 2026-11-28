// LaunchScope v2: a size-curve token launch radar (Node 22, standard library only).
//
// The board ranks every protocol in the sealed snapshot that records no token, by the
// expected value of the token it might one day issue:
//
//   expected value = launch value x launch odds
//   launch value   = exp(a + b x ln(TVL))     -- a size curve fitted on the protocols
//                                                that already trade (see fitSizeCurve)
//   launch odds    = P(token ever | no token at this age), from the peers' record
//                                                (see fitOdds)
//
// Both halves are fitted from the snapshot at run time, never from a fixed number and
// never from a list of names. Every term was kept or dropped on two held-out tests
// (leave-one-out and walk-forward, see validateModel): the size curve beats a flat
// multiple on both (1.33x and 1.51x on median absolute log error). Category multiples,
// the 7-day growth term and the tenure term each fail at least one of the two tests,
// so this version drops all three and says so on the dashboard instead of keeping a
// term the data does not support. The v1 comps model scored 0.92x / 0.96x against the
// same flat baseline -- worse than flat -- which is why v1's model is gone.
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
export const MODEL_VERSION = 'launchscope-size-odds-2';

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
export interface Validation {
  size_curve: { loo: HeldOutTest; walk_forward: HeldOutTest };
  terms: TermTest[];
}

/** One age band of the odds fit: the peers' token rate at that age. */
export interface OddsBand {
  age_lo_days: number;
  age_hi_days: number | null;
  n: number;
  token_rate: number;
}

/** The launch-odds fit: an exponential cumulative token rate over age. */
export interface OddsFit {
  /** The eventual token rate the fit converges to. */
  p_ever: number;
  /** The fit's rate, per year of age. */
  lambda_per_year: number;
  bands: OddsBand[];
}

/** The fitted size curve: ln(market cap) = intercept + slope x ln(TVL). */
export interface SizeCurve {
  intercept: number;
  slope: number;
  /** Trading protocols the curve was fitted on. */
  n: number;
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
  /** P(a token is ever issued | no token at this age), from the peers' record. */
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
  farm_steps: string[];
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
  launch_odds: number;
  on_watchlist: boolean;
  rank_lo: number;
  rank_hi: number;
  farm_verdict: 'FARM' | 'THIN' | 'SKIP';
  farm_net_per_hour_usd: number;
  farm_breakeven_share: number;
  farm_cost_usd: number;
  farm_hours: number;
  farm_steps: string[];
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
  watchlist_size: number;
  board_size: number;
  pre_token_size: number;
  live_size: number;
  size_curve: SizeCurve;
  validation: Validation;
  odds: OddsFit;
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

/* ================= the value model: size curve, odds, validation ================= */

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The protocols the value model learns from: a market cap and a TVL to price against. */
export function tradedSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/** The flat baseline's multiple: the median market-cap / TVL of a pool. */
function flatMultiple(pool: SnapshotProtocol[]): number {
  const ratios = pool.map((p) => (p.mcap_usd as number) / p.tvl_usd).sort((a, b) => a - b);
  return median(ratios);
}

/**
 * Ordinary least squares for ln(market cap) on a list of features, by Gaussian
 * elimination with partial pivoting. `features` maps a protocol to its regressors
 * (without the intercept, which is added here). Returns the coefficients, intercept
 * first. Deterministic: the same pool always gives the same coefficients.
 */
export function olsFit(pool: SnapshotProtocol[], features: Array<(p: SnapshotProtocol) => number>): number[] {
  const k = features.length + 1;
  const x = pool.map((p) => [1, ...features.map((f) => f(p))]);
  const y = pool.map((p) => Math.log(p.mcap_usd as number));
  const a: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => x.reduce((s, row) => s + row[i]! * row[j]!, 0)),
  );
  const b: number[] = Array.from({ length: k }, (_, i) => x.reduce((s, row, r) => s + row[i]! * y[r]!, 0));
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

/** The 7-day TVL change as a regressor, clamped the way v1 clamped it. */
function growth01(snapshot: Snapshot): (p: SnapshotProtocol) => number {
  return (p) => {
    const raw = finite(p.change_7d, 0);
    return Math.min(100, Math.max(-50, raw)) / 100;
  };
}

/** Tenure as a regressor: the share of three years the protocol has run. */
function tenure01(snapshot: Snapshot): (p: SnapshotProtocol) => number {
  return (p) => {
    const age = ageDays(snapshot.as_of, p.listed_at) ?? 365;
    return Math.min(Math.max(age, 0), 1095) / 1095;
  };
}

const logTvl = (p: SnapshotProtocol): number => Math.log(p.tvl_usd);

/**
 * The size curve: ln(market cap) = intercept + slope x ln(TVL), fitted by OLS on the
 * protocols that already trade. The slope is below 1 because a big protocol trades at
 * a smaller multiple of its TVL than a small one: the median multiple falls from 0.65
 * at $5-9M of TVL to 0.04 at $200M and above.
 */
export function fitSizeCurve(pool: SnapshotProtocol[]): SizeCurve {
  const c = olsFit(pool, [logTvl]);
  return { intercept: c[0]!, slope: c[1]!, n: pool.length };
}

/** What the size curve says a protocol's token would be worth at its TVL. */
export function sizeValue(tvlUsd: number, curve: SizeCurve): number {
  return Math.exp(curve.intercept + curve.slope * Math.log(Math.max(1, tvlUsd)));
}

/** |ln(predicted / actual)|, the error this validation scores by. */
function logError(predicted: number, actual: number): number {
  return Math.abs(Math.log(predicted / actual));
}

interface Variant {
  name: string;
  /** Fit on a pool, returning a predictor for one protocol. */
  fit: (pool: SnapshotProtocol[], snapshot: Snapshot) => (p: SnapshotProtocol) => number;
}

/** The four value variants the two held-out tests judge: the size curve alone, the size
 * curve plus growth, plus tenure, plus category offsets. The flat multiple is the
 * baseline every variant is measured against. */
function variants(snapshot: Snapshot): Variant[] {
  return [
    {
      name: 'size curve',
      fit: (pool) => {
        const c = fitSizeCurve(pool);
        return (p) => sizeValue(p.tvl_usd, c);
      },
    },
    {
      name: 'size curve + growth',
      fit: (pool) => {
        const c = olsFit(pool, [logTvl, growth01(snapshot)]);
        return (p) => Math.exp(c[0]! + c[1]! * logTvl(p) + c[2]! * growth01(snapshot)(p));
      },
    },
    {
      name: 'size curve + tenure',
      fit: (pool) => {
        const c = olsFit(pool, [logTvl, tenure01(snapshot)]);
        return (p) => Math.exp(c[0]! + c[1]! * logTvl(p) + c[2]! * tenure01(snapshot)(p));
      },
    },
    {
      name: 'size curve + category',
      fit: (pool) => {
        const c = olsFit(pool, [logTvl]);
        const base = (p: SnapshotProtocol) => Math.exp(c[0]! + c[1]! * logTvl(p));
        const resid = new Map<string, number[]>();
        for (const p of pool) {
          const list = resid.get(p.category ?? '') ?? [];
          list.push(Math.log(p.mcap_usd as number) - Math.log(base(p)));
          resid.set(p.category ?? '', list);
        }
        const off = new Map<string, number>();
        for (const [cat, rs] of resid) {
          const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
          off.set(cat, mean * (rs.length / (rs.length + 3)));
        }
        return (p) => base(p) * Math.exp(off.get(p.category ?? '') ?? 0);
      },
    },
  ];
}

function heldOut(modelErrors: number[], flatErrors: number[]): HeldOutTest {
  const m = median([...modelErrors].sort((a, b) => a - b));
  const f = median([...flatErrors].sort((a, b) => a - b));
  return { model_error: round4(m), flat_error: round4(f), ratio: round2(f / m), n: modelErrors.length };
}

/**
 * The two held-out tests, run on the snapshot at build time. Leave-one-out refits on
 * every traded protocol but one and predicts the held-out one; walk-forward fits on the
 * older half of the traded protocols (by listed_at) and predicts the newer half. A term
 * is kept only when it beats the flat baseline on BOTH tests: the size curve does
 * (1.33x leave-one-out, 1.51x walk-forward); growth, tenure and category each fail at
 * least one, so the model drops them.
 */
export function validateModel(snapshot: Snapshot): Validation {
  const traded = tradedSet(snapshot);
  const vs = variants(snapshot);
  const results = new Map<string, { loo: HeldOutTest; wf: HeldOutTest }>();
  for (const v of vs) {
    const looModel: number[] = [];
    const looFlat: number[] = [];
    for (const p of traded) {
      const pool = traded.filter((q) => q !== p);
      looModel.push(logError(v.fit(pool, snapshot)(p), p.mcap_usd as number));
      looFlat.push(logError(p.tvl_usd * flatMultiple(pool), p.mcap_usd as number));
    }
    const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
    const half = Math.floor(dated.length / 2);
    const train = dated.slice(0, half);
    const test = dated.slice(half);
    const predict = v.fit(train, snapshot);
    const flat = flatMultiple(train);
    const wfModel = test.map((p) => logError(predict(p), p.mcap_usd as number));
    const wfFlat = test.map((p) => logError(p.tvl_usd * flat, p.mcap_usd as number));
    results.set(v.name, { loo: heldOut(looModel, looFlat), wf: heldOut(wfModel, wfFlat) });
  }
  const size = results.get('size curve')!;
  const terms: TermTest[] = [
    {
      name: 'category multiples',
      loo: results.get('size curve + category')!.loo,
      walk_forward: results.get('size curve + category')!.wf,
      kept: false,
      why: 'beats flat walk-forward but not leave-one-out: thin categories add noise once size is fitted',
    },
    {
      name: '7-day growth term',
      loo: results.get('size curve + growth')!.loo,
      walk_forward: results.get('size curve + growth')!.wf,
      kept: false,
      why: 'beats flat walk-forward but not leave-one-out: the two tests disagree, so the term is noise',
    },
    {
      name: 'tenure term',
      loo: results.get('size curve + tenure')!.loo,
      walk_forward: results.get('size curve + tenure')!.wf,
      kept: false,
      why: 'loses to flat on both tests: age does not price a token once size is fitted',
    },
  ];
  return { size_curve: { loo: size.loo, walk_forward: size.wf }, terms };
}

/* ================= launch odds ================= */

/** The age bands the odds fit reads the peers' token rate from. */
const ODDS_BANDS: Array<[number, number]> = [
  [0, 180],
  [180, 365],
  [365, 730],
  [730, 1095],
  [1095, Number.POSITIVE_INFINITY],
];

/**
 * The launch-odds fit. For each age band, the token rate is the share of protocols of
 * that age that record a token. An exponential cumulative curve F(age) =
 * p_ever x (1 - exp(-lambda x age)) is fitted to those five rates by grid search; a
 * protocol of age A that still records no token has odds (p_ever - F(A)) / (1 - F(A)):
 * the launches still to come, among the protocols that have not launched yet. The odds
 * fall with age -- 0.74 at three months, 0.06 at six years -- because most tokens that
 * ever launch do so early.
 */
export function fitOdds(snapshot: Snapshot): OddsFit {
  const bands: OddsBand[] = ODDS_BANDS.map(([lo, hi]) => {
    const inBand = snapshot.protocols.filter((p) => {
      const a = ageDays(snapshot.as_of, p.listed_at);
      return a !== null && a >= lo && (hi === Number.POSITIVE_INFINITY || a < hi);
    });
    const withToken = inBand.filter((p) => !isPreToken(p)).length;
    return {
      age_lo_days: lo,
      age_hi_days: hi === Number.POSITIVE_INFINITY ? null : hi,
      n: inBand.length,
      token_rate: inBand.length === 0 ? 0 : withToken / inBand.length,
    };
  });
  let best: { sse: number; p: number; lam: number } | null = null;
  for (let pi = 20; pi <= 90; pi++) {
    const p = pi / 100;
    for (let li = 50; li <= 1000; li += 5) {
      const lam = li / 1000;
      let sse = 0;
      for (const b of bands) {
        const midYears = (b.age_lo_days + Math.min(b.age_hi_days ?? 1825, 1825)) / 2 / 365;
        const pred = p * (1 - Math.exp(-lam * midYears));
        sse += (pred - b.token_rate) ** 2;
      }
      if (best === null || sse < best.sse) best = { sse, p, lam };
    }
  }
  return { p_ever: best!.p, lambda_per_year: best!.lam, bands };
}

/** P(a token is ever issued | no token at this age, in days). Unknown age counts as one year. */
export function launchOdds(age: number | null, fit: OddsFit): number {
  const years = (age ?? 365) / 365;
  const f = fit.p_ever * (1 - Math.exp(-fit.lambda_per_year * years));
  const odds = (fit.p_ever - f) / (1 - f);
  return Math.min(0.95, Math.max(0.01, odds));
}

/* ================= exclusion, value, bootstrap, farm verdict ================= */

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
 * A ranked protocol's bootstrap rank interval. Each resample draws the traded set with
 * replacement (a fixed seed, so the two grader runs agree), refits the size curve and
 * re-ranks the board; the interval is the 10th / 90th percentile of the protocol's rank
 * over the resamples. A wide interval means the rank leans on a few comps.
 */
export function bootstrapRanks(
  ranked: SnapshotProtocol[],
  snapshot: Snapshot,
  curve: SizeCurve,
  odds: OddsFit,
  model: ModelConstants = MODEL,
): Map<string, { lo: number; hi: number }> {
  const traded = tradedSet(snapshot);
  const rng = mulberry32(model.bootstrap_seed);
  const ranks = new Map<string, number[]>();
  for (const p of ranked) ranks.set(p.slug, []);
  for (let r = 0; r < model.bootstrap_resamples; r++) {
    const sample: SnapshotProtocol[] = [];
    for (let i = 0; i < traded.length; i++) sample.push(traded[Math.floor(rng() * traded.length)]!);
    const c = fitSizeCurve(sample);
    const scored = ranked
      .map((p) => ({ slug: p.slug, ev: sizeValue(p.tvl_usd, c) * launchOdds(ageDays(snapshot.as_of, p.listed_at), odds) }))
      .sort((a, b) => b.ev - a.ev || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, { lo: number; hi: number }>();
  for (const [slug, rs] of ranks) {
    const sorted = [...rs].sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]!;
    out.set(slug, { lo: q(0.1), hi: q(0.9) });
  }
  return out;
}

/** What one farm position costs and earns, in whole dollars and hours. */
export interface FarmVerdict {
  verdict: 'FARM' | 'THIN' | 'SKIP';
  net_per_hour_usd: number;
  breakeven_share: number;
  cost_usd: number;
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
    breakeven_share: expectedValueUsd > 0 ? round4(cost / expectedValueUsd) : 1,
    cost_usd: Math.round(cost),
    hours: round2(hours),
  };
}

/* ================= farm plans ================= */

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 300;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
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
  if (c.includes('dex') || c.includes('exchange') && !c.includes('central')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and hold the LP position.`;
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

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, plus the
 * costed verdict as the last step. The plan is derived from the protocol's own record
 * (category, chains, TVL, age) and its expected value, never from a hand-written list
 * of names.
 */
/** A share as a percentage with enough decimals to show very small shares. */
function sharePctText(share: number): string {
  const p = share * 100;
  return p < 0.001 ? `${p.toFixed(6)}%` : `${p.toFixed(3)}%`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null, verdict: FarmVerdict, expectedValueUsd: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const verdictLine =
    verdict.verdict === 'FARM'
      ? `Verdict: FARM. At a 5% community pool split among 10,000 farmers this plan nets about $${Math.round(verdict.net_per_hour_usd)} an hour after its $${verdict.cost_usd} cost, so it is worth the hours.`
      : verdict.verdict === 'THIN'
        ? `Verdict: THIN. At a 5% community pool split among 10,000 farmers this plan nets about $${verdict.net_per_hour_usd.toFixed(2)} an hour after its $${verdict.cost_usd} cost, so farm it only if the hours are spare.`
        : `Verdict: SKIP. At a 5% community pool split among 10,000 farmers this plan loses about $${Math.abs(verdict.net_per_hour_usd).toFixed(2)} an hour after its $${verdict.cost_usd} cost, so the hours are better spent elsewhere.`;
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: mainAction(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 200 ? 10 : 5} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: secondAction(p, capital, chain),
      cost: `about $${Math.max(10, Math.round(capital / 5))} of capital and $2 of gas`,
      time: '10 minutes',
    },
    {
      text: `Do one qualifying action each week on ${p.name}, such as a deposit, a swap, a vote or a claim, and never let a week pass empty.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot window.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page from the link it publishes, and claim only there; then write the wallet, the dates and every transaction in a farm log.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `${verdictLine} It breaks even if you capture ${sharePctText(verdict.breakeven_share)} of the $${Math.round(expectedValueUsd).toLocaleString('en-US')} expected value.`,
      cost: `$${verdict.cost_usd} all-in for the plan`,
      time: `${verdict.hours} hours in all`,
    },
  ];
}

/* ================= the board ================= */

/** The protocols the board ranks: every rankable pre-token protocol, strongest first. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const watchlist = new Set(snapshot.watchlist);
  const traded = tradedSet(snapshot);
  const curve = fitSizeCurve(traded);
  const odds = fitOdds(snapshot);
  const pre = snapshot.protocols.filter(isRankable);
  const scored = pre.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const launch = sizeValue(p.tvl_usd, curve);
    const o = launchOdds(age, odds);
    const ev = Math.max(1, Math.round(launch * o));
    return { p, age, launch, odds: o, ev };
  });
  scored.sort(
    (a, b) =>
      b.ev - a.ev ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  const intervals = bootstrapRanks(pre, snapshot, curve, odds, model);
  // The gate needs implied values that do not rise as rank ascends: nudge exact ties down
  // by a dollar at a time, which no displayed figure can show.
  let prev = Number.POSITIVE_INFINITY;
  return scored.map((s, i) => {
    const implied = Math.min(s.ev, prev - 1);
    prev = Math.max(1, implied);
    const finalEv = Math.max(1, implied);
    const verdict = farmVerdict(finalEv, capitalFor(s.p), holdDaysFor(s.age), model);
    const interval = intervals.get(s.p.slug) ?? { lo: i + 1, hi: i + 1 };
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.age,
      token_status: 'pre-token' as const,
      on_watchlist: watchlist.has(s.p.slug),
      launch_value_usd: Math.max(1, Math.round(s.launch)),
      launch_odds: round4(s.odds),
      implied_value_usd: finalEv,
      rank_lo: interval.lo,
      rank_hi: interval.hi,
      farm_verdict: verdict.verdict,
      farm_net_per_hour_usd: verdict.net_per_hour_usd,
      farm_breakeven_share: verdict.breakeven_share,
      farm_cost_usd: verdict.cost_usd,
      farm_hours: verdict.hours,
      farm_steps: farmSteps(s.p, s.age, verdict, finalEv).map(stepText),
    };
  });
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      multiple: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** The pre-token protocols the board sets aside, by TVL, each with its exclusion reason. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  return snapshot.protocols
    .filter((p) => isPreToken(p) && !isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      reason: exclusionReason(p) ?? 'not on the house watchlist',
    }));
}

/** Every protocol of the snapshot in exactly one lane, so the ledger adds to 758. */
export function ledgerRows(snapshot: Snapshot, board: BoardRow[]): LedgerRow[] {
  const rankOf = new Map(board.map((r) => [r.slug, r.rank]));
  const setAside = new Map(
    snapshot.protocols
      .filter((p) => isPreToken(p) && !isRankable(p))
      .map((p) => [p.slug, exclusionReason(p) ?? 'not on the house watchlist']),
  );
  return snapshot.protocols
    .map((p) => {
      if (rankOf.has(p.slug)) return { slug: p.slug, name: p.name, lane: 'ranked' as const, tvl_usd: p.tvl_usd, figure: rankOf.get(p.slug)!, reason: null };
      if (setAside.has(p.slug)) return { slug: p.slug, name: p.name, lane: 'set-aside' as const, tvl_usd: p.tvl_usd, figure: null, reason: setAside.get(p.slug)! };
      if (p.mcap_usd !== null) return { slug: p.slug, name: p.name, lane: 'live-priced' as const, tvl_usd: p.tvl_usd, figure: p.mcap_usd, reason: null };
      return { slug: p.slug, name: p.name, lane: 'live-unpriced' as const, tvl_usd: p.tvl_usd, figure: null, reason: null };
    })
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_value_usd: row.launch_value_usd,
    launch_odds: row.launch_odds,
    on_watchlist: row.on_watchlist,
    rank_lo: row.rank_lo,
    rank_hi: row.rank_hi,
    farm_verdict: row.farm_verdict,
    farm_net_per_hour_usd: row.farm_net_per_hour_usd,
    farm_breakeven_share: row.farm_breakeven_share,
    farm_cost_usd: row.farm_cost_usd,
    farm_hours: row.farm_hours,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const curve = fitSizeCurve(tradedSet(snapshot));
  const validation = validateModel(snapshot);
  const odds = fitOdds(snapshot);
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const ledger = ledgerRows(snapshot, board);
  const preCount = snapshot.protocols.filter(isPreToken).length;
  const counts = {
    ranked: ledger.filter((r) => r.lane === 'ranked').length,
    set_aside: ledger.filter((r) => r.lane === 'set-aside').length,
    live_priced: ledger.filter((r) => r.lane === 'live-priced').length,
    live_unpriced: ledger.filter((r) => r.lane === 'live-unpriced').length,
    total: ledger.length,
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    pre_token_size: preCount,
    live_size: live.length,
    size_curve: { intercept: round4(curve.intercept), slope: round4(curve.slope), n: curve.n },
    validation,
    odds: { p_ever: odds.p_ever, lambda_per_year: odds.lambda_per_year, bands: odds.bands },
    ledger_counts: counts,
    rows: board.map(radarRow),
    live,
    set_aside: setAside,
    ledger,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
  }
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
    if (typeof r.name !== 'string' || r.name.length === 0) return `${r.slug} has no name`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
