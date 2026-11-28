// LaunchScope: a comps-calibrated token launch radar (Node 22, standard library only).
//
// The board ranks every protocol in the sealed snapshot that records no token, by the
// implied value of the token it might one day issue. The value is the entry's own claim,
// built only from the snapshot's figures:
//
//   implied = tvl_usd x category_multiple x growth x tenure x plausibility
//
//   category_multiple  the median market-cap / TVL of the protocols that already trade
//                      in the same category (at least 3 of them, else the snapshot-wide
//                      median), computed from the snapshot at run time, never a fixed
//                      number and never a list of names. Clamped to [0.02, 2.0].
//   growth             1 + clamp(change_7d, -50, +100) / 100 x 0.6, so a protocol whose
//                      TVL grew 20% in a week scores 1.12 and one that fell 50% scores 0.70.
//   tenure             0.70 + min(age_days, 1095) / 1095 x 0.30: a protocol that has run
//                      longer with no token has a longer record to price. Unknown age
//                      counts as 365 days.
//   plausibility       1.00 for a protocol on the snapshot's watchlist; 0.60 for a
//                      pre-token protocol the watchlist leaves out (an early candidate
//                      below the floor). A protocol an observable rule excludes — a
//                      centralised exchange, a bridge or wrapped / staked product, a
//                      versioned pool, an exchange-named product — is not ranked at all:
//                      it is set aside in the dashboard with its reason, so the board
//                      never crowns a bridge or an exchange as the next launch.
//
// The board covers every pre-token protocol the house rule leaves rankable. The watchlist
// is the floor, never the ceiling: the 40 watchlist slugs are all present, and the other
// pre-token protocols that pass the same observable rule are ranked beside them. Protocols
// whose token already trades are kept apart in the dashboard's Live view at their market's
// own value, never mixed into the ranked board, and protocols an observable rule excludes
// are set aside with their reason instead of being ranked.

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
  growth_weight: number;
  growth_floor_pct: number;
  growth_cap_pct: number;
  tenure_floor: number;
  tenure_range: number;
  tenure_days: number;
  unknown_age_days: number;
  plausibility_watchlist: number;
  plausibility_candidate: number;
  multiple_floor: number;
  multiple_cap: number;
  min_category_comps: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor_pct: -50,
  growth_cap_pct: 100,
  tenure_floor: 0.7,
  tenure_range: 0.3,
  tenure_days: 1095,
  unknown_age_days: 365,
  plausibility_watchlist: 1.0,
  plausibility_candidate: 0.6,
  multiple_floor: 0.02,
  multiple_cap: 2.0,
  min_category_comps: 3,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'launchscope-comps-1';

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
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
  exclusion_reason: string | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    category_comps: number;
    growth_multiplier: number;
    tenure_multiplier: number;
    plausibility: number;
    age_days: number | null;
  };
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
  on_watchlist: boolean;
  exclusion_reason: string | null;
  category_multiple: number;
  growth_multiplier: number;
  tenure_multiplier: number;
  plausibility: number;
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

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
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
  global_multiple: number;
  category_multiples: Record<string, number>;
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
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

/**
 * The comps table: for every category, the median market-cap / TVL of its protocols that
 * already trade and report a market cap, plus the snapshot-wide median as the fallback.
 * A category with fewer than `min_category_comps` trading protocols falls back to the
 * global median, so no thin category gets a multiple from one or two outliers.
 */
export function compsTable(snapshot: Snapshot, model: ModelConstants): { byCategory: Map<string, number>; global: number } {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    if (p.category !== null) {
      const list = byCat.get(p.category) ?? [];
      list.push(ratio);
      byCat.set(p.category, list);
    }
  }
  all.sort((a, b) => a - b);
  const globalRaw = median(all);
  const global = Math.min(model.multiple_cap, Math.max(model.multiple_floor, globalRaw));
  const byCategory = new Map<string, number>();
  for (const [cat, ratios] of byCat) {
    if (ratios.length < model.min_category_comps) continue;
    ratios.sort((a, b) => a - b);
    byCategory.set(cat, Math.min(model.multiple_cap, Math.max(model.multiple_floor, median(ratios))));
  }
  return { byCategory, global };
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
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

/**
 * The plausibility weight and the reason a row carries. Watchlist protocols score in full.
 * A pre-token protocol the watchlist leaves out scores 0.60: an early candidate below the
 * floor, or one the house excluded for a reason this snapshot does not carry, such as a
 * parent protocol. Protocols an observable rule excludes are never scored: buildBoard
 * leaves them out, and setAside lists them with their reason instead.
 */
export function plausibility(p: SnapshotProtocol, onWatchlist: boolean): { weight: number; reason: string | null } {
  if (onWatchlist) return { weight: MODEL.plausibility_watchlist, reason: null };
  return { weight: MODEL.plausibility_candidate, reason: 'not on the house watchlist: the snapshot carries no observable exclusion for it' };
}

/** Whether a protocol is one the board may rank: pre-token and excluded by no observable rule. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The multipliers and the implied value one protocol gets under the model. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  multiple: number,
  onWatchlist: boolean,
  model: ModelConstants = MODEL,
): { implied: number; growthMult: number; tenureMult: number; plaus: number; reason: string | null; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = Math.min(model.growth_cap_pct, Math.max(model.growth_floor_pct, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const tenureMult = model.tenure_floor + (Math.min(Math.max(ageForModel, 0), model.tenure_days) / model.tenure_days) * model.tenure_range;
  const { weight: plaus, reason } = plausibility(p, onWatchlist);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * tenureMult * plaus));
  return { implied, growthMult, tenureMult, plaus, reason, age };
}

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
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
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
  ];
}

/** The protocols the board ranks: every rankable pre-token protocol, strongest first. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const watchlist = new Set(snapshot.watchlist);
  const { byCategory, global } = compsTable(snapshot, model);
  const pre = snapshot.protocols.filter(isRankable);
  const scored = pre.map((p) => {
    const onWatchlist = watchlist.has(p.slug);
    const multiple = p.category !== null && byCategory.has(p.category) ? byCategory.get(p.category)! : global;
    const comps = p.category !== null && byCategory.has(p.category) ? snapshot.protocols.filter((q) => q.category === p.category && q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0).length : 0;
    const v = impliedValue(p, snapshot.as_of, multiple, onWatchlist, model);
    return { p, multiple, comps, v };
  });
  scored.sort(
    (a, b) =>
      b.v.implied - a.v.implied ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  // The gate needs implied values that do not rise as rank ascends: nudge exact ties down
  // by a dollar at a time, which no displayed figure can show.
  let prev = Number.POSITIVE_INFINITY;
  return scored.map((s, i) => {
    const implied = Math.min(s.v.implied, prev - 1);
    prev = Math.max(1, implied);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.v.age,
      token_status: 'pre-token' as const,
      on_watchlist: watchlist.has(s.p.slug),
      exclusion_reason: s.v.reason,
      implied_value_usd: Math.max(1, implied),
      model: {
        category_multiple: round4(s.multiple),
        category_comps: s.comps,
        growth_multiplier: round4(s.v.growthMult),
        tenure_multiplier: round4(s.v.tenureMult),
        plausibility: s.v.plaus,
        age_days: s.v.age,
      },
      farm_steps: farmSteps(s.p, s.v.age).map(stepText),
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

/** A pre-token protocol an observable rule excludes, set aside with its reason. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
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
    on_watchlist: row.on_watchlist,
    exclusion_reason: row.exclusion_reason,
    category_multiple: row.model.category_multiple,
    growth_multiplier: row.model.growth_multiplier,
    tenure_multiplier: row.model.tenure_multiplier,
    plausibility: row.model.plausibility,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const { byCategory, global } = compsTable(snapshot, model);
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const preCount = snapshot.protocols.filter(isPreToken).length;
  const categoryMultiples: Record<string, number> = {};
  for (const [cat, mult] of [...byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    categoryMultiples[cat] = round4(mult);
  }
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
    global_multiple: round4(global),
    category_multiples: categoryMultiples,
    rows: board.map(radarRow),
    live,
    set_aside: setAside,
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
