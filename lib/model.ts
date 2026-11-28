// Launch Radar — comparables model for token-radar-01.
//
// One sealed snapshot in, one ranked board out. The board ranks only
// protocols whose snapshot record shows no token (no market cap, no
// CoinGecko id, no symbol). Protocols that already trade are kept apart
// and shown with their market cap, never mixed into the ranking.
//
// The model has two stages, both fitted from the snapshot itself:
//
//   Stage 1 — comparables fit. On the protocols that already trade,
//   ordinary least squares of log(market cap) on log(TVL):
//       log(mcap) = a + b * log(tvl)
//   plus a per-category intercept shift: the mean residual of the
//   category's traded protocols, shrunk toward zero by n / (n + 3)
//   so a category with one or two traded names cannot drag the fit.
//   The fitted value F = exp(a + b * log(TVL) + shift[category]) is
//   the market cap a traded protocol of this size and kind would
//   typically carry. The global slope b is shared: most categories
//   have too few traded names for a stable slope of their own.
//
//   Stage 2 — issuance probability. p starts at the category's
//   token base rate (share of snapshot protocols in the category
//   that already trade with an observed market cap, smoothed toward
//   the overall rate with a prior weight of 10 protocols), then
//       size   0.70 + 0.60 / (1 + exp(-(log10(TVL) - 7.3) / 0.45))
//              bigger protocols are more likely to issue (0.70..1.30)
//       growth 1 + 0.15 * clamp(change_7d, -60, 120) / 100
//              growing TVL is a weak positive signal (0.91..1.18)
//       age    0.85 + 0.30 * min(age_days, 1095) / 1095
//              longer token-less operation raises the odds (0.85..1.15)
//              unknown age counts as 365 days
//   p = clamp(base_rate * size * growth * age, 0.02, 0.90).
//
//   implied_value_usd = round(F * p), at least $1.
//
// Validation: deterministic leave-out. The traded protocols, sorted
// by slug, are split by index mod 5; the fifth (index % 5 == 4) is
// held out, the fit is re-run on the other four fifths, and the
// fitted values are compared with the held-out market caps. The
// median absolute percentage error is reported in the dashboard and
// the README. No protocol name is ever special-cased: one function
// scores every row.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  prior_weight: number;
  size_center: number;
  size_scale: number;
  size_low: number;
  size_span: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  age_low: number;
  age_span: number;
  age_cap_days: number;
  unknown_age_days: number;
  prob_floor: number;
  prob_cap: number;
  shrink_k: number;
}

export const MODEL: ModelConstants = {
  prior_weight: 10,
  size_center: 7.3,
  size_scale: 0.45,
  size_low: 0.7,
  size_span: 0.6,
  growth_weight: 0.15,
  growth_floor: -60,
  growth_cap: 120,
  age_low: 0.85,
  age_span: 0.3,
  age_cap_days: 1095,
  unknown_age_days: 365,
  prob_floor: 0.02,
  prob_cap: 0.9,
  shrink_k: 3,
};

export const MODEL_VERSION = 'launch-radar-1';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 24;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface ModelBreakdown {
  fitted_value_usd: number;
  intercept: number;
  slope: number;
  category_shift: number;
  base_rate: number;
  size_multiplier: number;
  growth_multiplier: number;
  age_multiplier: number;
  issue_probability: number;
  age_days: number | null;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  token_status: 'pre-token';
  implied_value_usd: number;
  fitted_value_usd: number;
  issue_probability: number;
  model: ModelBreakdown;
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  fitted_value_usd: number;
  issue_probability: number;
  base_rate: number;
  size_multiplier: number;
  growth_multiplier: number;
  age_multiplier: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface ValidationResult {
  method: string;
  train_n: number;
  test_n: number;
  median_ape_pct: number;
  mean_ape_pct: number;
  intercept: number;
  slope: number;
  r2_train: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  validation: ValidationResult;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** Traded protocols usable as comparables: positive TVL and market cap. */
function traded(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols
    .filter((p) => !isPreToken(p) && p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0)
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

interface Fit {
  intercept: number;
  slope: number;
  shifts: Map<string, number>;
  r2: number;
}

/** OLS log(mcap) ~ log(TVL) plus shrunk per-category intercept shifts. */
function fitComparables(train: SnapshotProtocol[], model: ModelConstants): Fit {
  const xs = train.map((p) => Math.log(p.tvl_usd));
  const ys = train.map((p) => Math.log(p.mcap_usd as number));
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) * (xs[i]! - mx);
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const residByCat = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const cat = train[i]!.category ?? 'Other';
    const r = ys[i]! - (intercept + slope * xs[i]!);
    const arr = residByCat.get(cat) ?? [];
    arr.push(r);
    residByCat.set(cat, arr);
  }
  const shifts = new Map<string, number>();
  for (const [cat, rs] of residByCat) {
    const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
    shifts.set(cat, (mean * rs.length) / (rs.length + model.shrink_k));
  }
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i]! + (shifts.get(train[i]!.category ?? 'Other') ?? 0);
    ssRes += (ys[i]! - pred) * (ys[i]! - pred);
    ssTot += (ys[i]! - my) * (ys[i]! - my);
  }
  return { intercept, slope, shifts, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

function fittedValue(p: SnapshotProtocol, fit: Fit): number {
  const shift = fit.shifts.get(p.category ?? 'Other') ?? 0;
  return Math.exp(fit.intercept + fit.slope * Math.log(p.tvl_usd) + shift);
}

/** Category token base rate, smoothed toward the overall rate.
 * "Already trades" means an observed market cap (mcap_usd != null):
 * many protocols carry a token record with no priced market cap, and
 * counting those would overstate how often a category's protocols
 * reach a traded token. */
function baseRates(protocols: SnapshotProtocol[], model: ModelConstants): { overall: number; byCat: Map<string, number> } {
  const total = protocols.length;
  const live = protocols.filter((p) => p.mcap_usd !== null).length;
  const overall = total === 0 ? 0 : live / total;
  const counts = new Map<string, { n: number; live: number }>();
  for (const p of protocols) {
    const cat = p.category ?? 'Other';
    const c = counts.get(cat) ?? { n: 0, live: 0 };
    c.n += 1;
    if (p.mcap_usd !== null) c.live += 1;
    counts.set(cat, c);
  }
  const byCat = new Map<string, number>();
  for (const [cat, c] of counts) {
    byCat.set(cat, (c.live + model.prior_weight * overall) / (c.n + model.prior_weight));
  }
  return { overall, byCat };
}

export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  fit: Fit,
  rates: { overall: number; byCat: Map<string, number> },
  model: ModelConstants,
): { implied: number; fitted: number; prob: number; breakdown: ModelBreakdown } {
  const age = ageDays(asOf, p.listed_at);
  const fitted = fittedValue(p, fit);
  const baseRate = rates.byCat.get(p.category ?? 'Other') ?? rates.overall;
  const sizeMult = model.size_low + model.size_span / (1 + Math.exp(-(Math.log10(Math.max(1, p.tvl_usd)) - model.size_center) / model.size_scale));
  const growthPct = clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (model.growth_weight * growthPct) / 100;
  const ageForModel = age ?? model.unknown_age_days;
  const ageMult = model.age_low + (model.age_span * Math.min(Math.max(ageForModel, 0), model.age_cap_days)) / model.age_cap_days;
  const prob = clamp(baseRate * sizeMult * growthMult * ageMult, model.prob_floor, model.prob_cap);
  const implied = Math.max(1, Math.round(fitted * prob));
  return {
    implied,
    fitted: Math.max(1, Math.round(fitted)),
    prob: round4(prob),
    breakdown: {
      fitted_value_usd: Math.max(1, Math.round(fitted)),
      intercept: round4(fit.intercept),
      slope: round4(fit.slope),
      category_shift: round4(fit.shifts.get(p.category ?? 'Other') ?? 0),
      base_rate: round4(baseRate),
      size_multiplier: round4(sizeMult),
      growth_multiplier: round4(growthMult),
      age_multiplier: round4(ageMult),
      issue_probability: round4(prob),
      age_days: age,
    },
  };
}

/** Deterministic leave-out validation of the comparables fit. */
export function validateFit(all: SnapshotProtocol[], model: ModelConstants): ValidationResult {
  const live = traded(all);
  const train = live.filter((_, i) => i % 5 !== 4);
  const test = live.filter((_, i) => i % 5 === 4);
  const fit = fitComparables(train, model);
  const apes = test
    .map((p) => Math.abs(fittedValue(p, fit) - (p.mcap_usd as number)) / (p.mcap_usd as number))
    .sort((a, b) => a - b);
  const mid = Math.floor(apes.length / 2);
  const median = apes.length % 2 === 1 ? apes[mid]! : (apes[mid - 1]! + apes[mid]!) / 2;
  const mean = apes.reduce((s, v) => s + v, 0) / Math.max(1, apes.length);
  return {
    method: 'leave-out: traded protocols sorted by slug, every 5th held out (index % 5 == 4); fit re-run on the other 4/5; fitted value vs actual market cap',
    train_n: train.length,
    test_n: test.length,
    median_ape_pct: round4(median * 100),
    mean_ape_pct: round4(mean * 100),
    intercept: round4(fit.intercept),
    slope: round4(fit.slope),
    r2_train: round4(fit.r2),
  };
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const fit = fitComparables(traded(snapshot.protocols), model);
  const rates = baseRates(snapshot.protocols, model);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);
  const scored = [...chosen.values()].map((p) => {
    const s = scoreProtocol(p, snapshot.as_of, fit, rates, model);
    return { p, ...s };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    age_days: s.breakdown.age_days,
    token_status: 'pre-token',
    implied_value_usd: s.implied,
    fitted_value_usd: s.fitted,
    issue_probability: s.prob,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Keep the position open and check the protocol's own page before changing anything.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Open ${name} on ${chain}, place $${capital} in its main lending market as a supplier, and leave the supplied balance untouched.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return `Open ${name} on ${chain} and add $${capital} to its deepest liquidity pool; keep the LP tokens in the same wallet.`;
  }
  if (c.includes('bridge')) {
    return `Move $${capital} of USDC across ${name} onto ${chain}, then put the bridged funds to work inside the destination app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Route $${capital} of the chain's staking asset through ${name} on ${chain} and hold the staking receipt it returns.`;
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return `Fund a ${name} account on ${chain} with $${capital} of USDC margin and open one small hedged position.`;
  }
  if (c.includes('prediction')) {
    return `Fund a ${name} account with $${capital} and take one small position in an active market.`;
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) {
    return `Put $${capital} into a ${name} vault on ${chain} and keep the vault shares in the farming wallet.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the farming wallet.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of the yield-bearing asset ${name} offers on ${chain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active in the farming wallet.`;
  }
  return `Open ${name} on ${chain}, deposit $${capital} of USDC into its main product, and keep the position open.`;
}

function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Borrow a small amount against the supplied $${capital} on ${name}, then repay it in full within the same week.`;
  if (c.includes('dex') || c.includes('yield')) return `Swap a small amount through ${name} on ${chain} so the wallet shows both providing and trading activity.`;
  if (c.includes('bridge')) return `Bridge a second, smaller amount back through ${name} to show two-way use.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim any staking rewards ${name} shows for the position and restake them instead of withdrawing.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and reopen a smaller one, so the account shows more than one trade.`;
  return `Use a second feature of ${name} on ${chain} — a swap, a vote, or a claim — so the wallet is not a single-deposit address.`;
}

/** Seven steps per protocol, derived from its category, chain, TVL and age. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  return [
    {
      text: `Set up a fresh wallet used only for this farm, write its seed phrase on paper and keep it offline, then fund it on ${chain} with gas plus the $${capital} you plan to use.`,
      cost: `about $${gas} of gas for the first transactions`,
      time: '10 minutes',
    },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and about $${gas} of gas`, time: '15 minutes to set up' },
    {
      text: secondActionFor(p, capital, chain),
      cost: 'about $2 of gas',
      time: '10 minutes, one week after the first deposit',
    },
    {
      text: `Repeat one qualifying on-chain action every week — a deposit top-up, a swap, or a vote — for ${Math.ceil(hold / 7)} weeks, and keep a note of each transaction hash.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Leave the full $${capital} position in place for at least ${hold} days, so the activity spans more than one snapshot window.`,
      cost: `the $${capital} stays locked in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check the points or rewards page linked from ${p.name}'s own site and the contract address on ${chain}'s block explorer before claiming anything; never pay a fee to claim.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Log the wallet address, deposit dates and every transaction hash, then plan the exit: withdraw in two tranches and keep enough gas in the wallet for the final transaction.`,
      cost: 'about $3 of gas to exit',
      time: '10 minutes to log, 15 minutes to exit',
    },
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    fitted_value_usd: row.fitted_value_usd,
    issue_probability: row.issue_probability,
    base_rate: row.model.base_rate,
    size_multiplier: row.model.size_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    age_multiplier: row.model.age_multiplier,
    farm_steps: row.farm_steps,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const validation = validateFit(snapshot.protocols, model);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    validation,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
