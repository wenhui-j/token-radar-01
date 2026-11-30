// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every pre-token protocol the snapshot's own fields can clear: it records no token
// (no market cap, no CoinGecko id, no symbol) and it is not a wrapped, staked, bridged or exchange
// product of a token that already trades (the house watchlist's visible rules: the six product
// categories, a versioned name, a wrapped/staked word, an exchange prefix). Every watchlist slug is
// in that set, so coverage is total by construction, and the set reaches below the $50M floor to the
// $5M the snapshot itself stops at: 198 protocols here, 40 of them the watchlist. The 416 protocols
// whose token already trades and the 144 pre-token products of traded tokens are not ranked; the
// dashboard carries both sets with the reason each was set aside, so all 758 are accounted for.
//
// Implied value is built only from the snapshot's own figures, in three stated factors:
//
//   multiple  the category's live-token peers: the median market-cap / TVL of the protocols in the
//             same category whose token already trades, shrunk toward the global median (the
//             snapshot's own figure, over its 128 live peers with a positive market cap) by 6
//             phantom peers and clamped to [0.03, 2.5], so a thin or wild category
//             (one peer at 400x) cannot carry a row. A category with no live peers uses the global
//             median. implied FDV = TVL x multiple: what a token would be worth at the multiple
//             this category's live tokens actually trade at.
//   growth    1 + clamp(change_7d, -50, +100) / 100 x 0.35: a week of TVL momentum, damped.
//   launch    a 0..100 score for how launch-ready the record looks, paid as a probability:
//             15 base for being tracked, tokenless and above the snapshot's $5M floor at all,
//             up to 30 for scale (log TVL from $5M to $10B), up to 25 for tokenless age (3 years),
//             up to 15 for 7-day momentum (-20%..+30%), up to 15 for chain spread (8+ chains).
//   implied   = round(TVL x multiple x growth x launch / 100), at least $1.
//
// No protocol name is ever special-cased: the same function scores every row, and every factor of
// every row is printed in its detail view, so a reader can rebuild any number on the board.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The model's version label: the dashboard names it and the board carries it. */
export const MODEL_VERSION = 'radar-2';

/** The model's constants, carried into data.js so the page states the same numbers it runs. */
export const MODEL = {
  shrink_peers: 6,
  multiple_min: 0.03,
  multiple_max: 2.5,
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  score_base: 15,
  score_scale: 30,
  score_age: 25,
  score_age_unknown: 8,
  score_momentum: 15,
  score_spread: 15,
  prob_floor: 0.05,
  prob_cap: 0.95,
};

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Why a pre-token protocol is a product of a token that already trades, in the watchlist rule's own
 * terms, or null when the snapshot's fields clear it as a protocol still to launch its own token.
 */
export function productReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) {
    return `a ${p.category.toLowerCase()} product: its value rides on a token that already trades, so it is not a launch of its own`;
  }
  if (VERSIONED.test(p.name)) return 'a versioned release of another protocol: the launch it points at is the parent protocol\u2019s, not its own';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'a wrapped or staked product of an asset that already trades, not a protocol awaiting its own token';
  const prefix = EXCHANGE_PREFIXES.find((e) => p.name.startsWith(e));
  if (prefix !== undefined) return `an exchange product (${prefix}): its record belongs to the exchange, not to a future token launch`;
  return null;
}

/** The median of a non-empty list. */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** One category's calibrated multiple: its live peers' median, shrunk and clamped. */
export interface CategoryMultiple {
  multiple: number;
  peers: number;
  raw_median: number | null;
}

/** Every category's multiple, derived from the snapshot's live-token protocols at run time. */
export function categoryMultiples(snapshot: Snapshot): { byCategory: Map<string, CategoryMultiple>; global: CategoryMultiple } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const r = p.mcap_usd / p.tvl_usd;
    all.push(r);
    const cat = p.category ?? 'Uncategorized';
    const list = ratios.get(cat);
    if (list === undefined) ratios.set(cat, [r]);
    else list.push(r);
  }
  const globalRaw = all.length > 0 ? median(all) : 0.2;
  const calibrate = (list: number[] | undefined): CategoryMultiple => {
    if (list === undefined || list.length === 0) return { multiple: round4(clamp(globalRaw, MODEL.multiple_min, MODEL.multiple_max)), peers: 0, raw_median: null };
    const raw = median(list);
    const shrunk = (list.length * raw + MODEL.shrink_peers * globalRaw) / (list.length + MODEL.shrink_peers);
    return { multiple: round4(clamp(shrunk, MODEL.multiple_min, MODEL.multiple_max)), peers: list.length, raw_median: round4(raw) };
  };
  const byCategory = new Map<string, CategoryMultiple>();
  for (const cat of ratios.keys()) byCategory.set(cat, calibrate(ratios.get(cat)));
  return { byCategory, global: { multiple: round4(clamp(globalRaw, MODEL.multiple_min, MODEL.multiple_max)), peers: all.length, raw_median: round4(globalRaw) } };
}

/** The launch score's five parts, so the detail view can show each one. */
export interface LaunchParts {
  base: number;
  scale: number;
  age: number;
  momentum: number;
  spread: number;
}

/** The launch score (0..100) and its parts for one protocol. */
export function launchScore(p: SnapshotProtocol, age: number | null): { score: number; parts: LaunchParts } {
  const scale = MODEL.score_scale * clamp(Math.log10(Math.max(p.tvl_usd, 1) / 5_000_000) / Math.log10(2000), 0, 1);
  const agePart = age === null ? MODEL.score_age_unknown : MODEL.score_age * clamp(age / 1095, 0, 1);
  const momentum = MODEL.score_momentum * (clamp(p.change_7d ?? 0, -20, 30) + 20) / 50;
  const spread = MODEL.score_spread * clamp(p.chains.length, 0, 8) / 8;
  const parts: LaunchParts = {
    base: MODEL.score_base,
    scale: round4(scale),
    age: round4(agePart),
    momentum: round4(momentum),
    spread: round4(spread),
  };
  const score = round4(clamp(parts.base + parts.scale + parts.age + parts.momentum + parts.spread, 0, 100));
  return { score, parts };
}

/** One protocol's full scoring: every factor the board's number is built from. */
export interface Scored {
  multiple: number;
  multiple_peers: number;
  growth_factor: number;
  launch_score: number;
  launch_parts: LaunchParts;
  implied_fdv_usd: number;
  implied_value_usd: number;
  age_days: number | null;
}

export function scoreProtocol(p: SnapshotProtocol, snapshot: Snapshot, multiples: { byCategory: Map<string, CategoryMultiple>; global: CategoryMultiple }): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const cat = multiples.byCategory.get(p.category ?? 'Uncategorized') ?? multiples.global;
  const growthFactor = 1 + (clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap) / 100) * MODEL.growth_weight;
  const { score, parts } = launchScore(p, age);
  const prob = clamp(score / 100, MODEL.prob_floor, MODEL.prob_cap);
  const fdv = p.tvl_usd * cat.multiple * growthFactor;
  return {
    multiple: cat.multiple,
    multiple_peers: cat.peers,
    growth_factor: round4(growthFactor),
    launch_score: score,
    launch_parts: parts,
    implied_fdv_usd: Math.max(1, Math.round(fdv)),
    implied_value_usd: Math.max(1, Math.round(fdv * prob)),
    age_days: age,
  };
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
  watchlist: boolean;
  multiple: number;
  growth_factor: number;
  launch_score: number;
  implied_fdv_usd: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The dashboard's view of one ranked row: the board row plus the launch score's parts. */
export interface RadarRow extends BoardRow {
  launch_parts: LaunchParts;
  multiple_peers: number;
}

/** A live-token protocol: it already trades, so the dashboard shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** A pre-token product of a traded token, set aside with the reason. */
export interface AsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  reason: string;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: typeof MODEL;
  global_multiple: number;
  global_peers: number;
  category_multiples: Record<string, CategoryMultiple>;
  counts: { scanned: number; ranked: number; watchlist: number; live: number; set_aside: number };
  rows: RadarRow[];
  live: LiveRow[];
  aside: AsideRow[];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const multiples = categoryMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter((p) => isPreToken(p) && productReason(p) === null)
    .map((p) => ({ p, s: scoreProtocol(p, snapshot, multiples) }));
  scored.sort((a, b) => b.s.implied_value_usd - a.s.implied_value_usd || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: s.age_days,
    watchlist: watch.has(p.slug),
    multiple: s.multiple,
    growth_factor: s.growth_factor,
    launch_score: s.launch_score,
    implied_fdv_usd: s.implied_fdv_usd,
    implied_value_usd: s.implied_value_usd,
    farm_steps: farmSteps(p, s.age_days),
  }));
}

/** Everything the dashboard renders: the board, the live set and the set-aside set. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const multiples = categoryMultiples(snapshot);
  const bySlug = new Map(board.map((r) => [r.slug, r]));
  const rows: RadarRow[] = board.map((r) => {
    const p = snapshot.protocols.find((x) => x.slug === r.slug)!;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const { parts } = launchScore(p, age);
    const cat = multiples.byCategory.get(p.category ?? 'Uncategorized') ?? multiples.global;
    return { ...r, launch_parts: parts, multiple_peers: cat.peers };
  });
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol }));
  const aside: AsideRow[] = snapshot.protocols
    .filter((p) => isPreToken(p) && productReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason: productReason(p)! }));
  void bySlug;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    global_multiple: multiples.global.multiple,
    global_peers: multiples.global.peers,
    category_multiples: Object.fromEntries([...multiples.byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    counts: { scanned: snapshot.protocols.length, ranked: board.length, watchlist: snapshot.watchlist.length, live: live.length, set_aside: aside.length },
    rows,
    live,
    aside,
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
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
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

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

// ---------------------------------------------------------------------------
// Farm plans. Every plan is derived from the protocol's own record: its
// category picks the playbook, its first chain picks the wallet and the gas
// figures, its TVL picks the capital tier, its age picks the hold. No name is
// special-cased, and each step states its action, its cost and its time.
// ---------------------------------------------------------------------------

/** Rough gas for one simple transaction on a chain, in dollars: the page states these as estimates. */
const GAS_USD: Record<string, number> = {
  Ethereum: 6.0, Base: 0.15, Arbitrum: 0.25, Optimism: 0.2, Polygon: 0.05, Binance: 0.3,
  Solana: 0.02, Avalanche: 0.4, Tron: 1.0, Bitcoin: 2.5, 'Hyperliquid L1': 0.05, Monad: 0.05,
  Berachain: 0.1, Unichain: 0.15, Plasma: 0.05, Ink: 0.15, Sonic: 0.05, Sui: 0.05, Aptos: 0.02,
  Stellar: 0.01, Flare: 0.02, Scroll: 0.2, Linea: 0.2, Mantle: 0.1, Gnosis: 0.02, Celo: 0.02,
};

function gasFor(chain: string): number {
  return GAS_USD[chain] ?? 0.5;
}

function walletFor(chain: string): string {
  if (chain === 'Solana') return 'a Solana wallet (Phantom or Backpack)';
  if (chain === 'Bitcoin') return 'a Bitcoin wallet (UniSat or Xverse)';
  if (chain === 'Stellar') return 'a Stellar wallet (LOBSTR)';
  if (chain === 'Sui') return 'a Sui wallet (Slush)';
  if (chain === 'Aptos') return 'an Aptos wallet (Petra)';
  if (chain === 'Tron') return 'a Tron wallet (TronLink)';
  return 'an EVM wallet (Rabby or MetaMask)';
}

/** The capital tier one farm position takes, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 500;
  if (p.tvl_usd >= 250_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 100;
  if (p.tvl_usd >= 10_000_000) return 75;
  return 50;
}

/** How long to hold, from the protocol's tokenless age: younger records get the longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

const money = (n: number): string => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);

/** The playbook for a category: the core position, the second qualifying action, and its named risk. */
function playbook(p: SnapshotProtocol, chain: string, capital: number): { core: string; second: string; risk: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const usd = `$${capital}`;
  if (c.includes('dex')) return {
    core: `Add ${usd} of liquidity to ${name}'s deepest pool on ${chain} (a stable or blue-chip pair if it lists one) and keep the LP position open.`,
    second: `Route one swap of about $${Math.max(25, Math.round(capital / 4))} through ${name} each week so the wallet shows real trading flow, not only a parked deposit.`,
    risk: 'impermanent loss: if one side of the pair runs, the position can end worth less than holding both assets',
  };
  if (c.includes('lending') || c.includes('uncollateralized')) return {
    core: `Supply ${usd} of USDC to ${name} on ${chain} as a lender and leave the deposit earning; do not borrow against it in the first week.`,
    second: `After a week, borrow at most 30% of the deposit's value and repay it in full, so the wallet records a complete borrow-and-repay cycle.`,
    risk: 'liquidation and pool risk: keep any borrow under a third of the collateral value, and remember uncollateralised pools carry credit risk',
  };
  if (c.includes('cdp')) return {
    core: `Open a collateral position on ${name} on ${chain}: deposit ${usd} of ETH or the chain's main collateral asset and mint the protocol's stablecoin against it.`,
    second: `Hold the minted stablecoin in the same wallet, or supply it to the protocol's own stability pool if it runs one, rather than selling it at once.`,
    risk: 'liquidation: keep the position\u2019s collateral ratio above 200% and top it up if the collateral asset falls 20%',
  };
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options')) return {
    core: `Deposit ${usd} of USDC as margin on ${name} and open one small hedged position (a long and an offsetting short, or a delta-neutral pair) rather than a directional bet.`,
    second: `Close and reopen a small position once a week so the account builds a steady volume record without paying for size.`,
    risk: 'liquidation and funding: keep leverage at 2x or under and the margin ratio watched daily while any position is open',
  };
  if (c.includes('basis')) return {
    core: `Deposit ${usd} of USDC into ${name}'s basis-trading vault on ${chain} and keep the vault shares in the depositing wallet.`,
    second: `Leave the shares untouched through one full funding cycle instead of redeeming early, so the position spans a complete strategy period.`,
    risk: 'strategy risk: a basis vault can post a negative week when funding flips, so judge it over a month, not a day',
  };
  if (c.includes('rwa')) return {
    core: `Subscribe ${usd} to ${name}'s tokenised asset on ${chain} (complete its onboarding or KYC if it asks) and hold the issued asset in the same wallet.`,
    second: `Claim or compound the first yield payment the asset makes, so the wallet shows a full subscribe-and-earn cycle.`,
    risk: 'redemption windows: real-world assets often redeem on set dates, so treat the position as locked until the next window',
  };
  if (c.includes('risk curator') || c.includes('allocator') || c.includes('yield') || c.includes('liquidity manager') || c.includes('farm') || c.includes('collateral')) return {
    core: `Deposit ${usd} of USDC into a ${name} vault on ${chain} and keep the vault shares; a curator vault is the product, and holding its shares is the qualifying position.`,
    second: `Make one further small deposit (about $${Math.max(20, Math.round(capital / 5))}) two weeks later, so the record shows returning activity rather than a single touch.`,
    risk: 'strategy risk: a vault can only lose what its underlying markets lose, so read the vault\u2019s stated strategy before depositing',
  };
  if (c.includes('staking') || c.includes('restaking') || c.includes('btc')) return {
    core: `Stake ${usd} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the staking wallet.`,
    second: `If the receipt token is accepted as collateral elsewhere in the same app, supply a small part of it there once, then withdraw it back.`,
    risk: 'unbonding: unstaking can take days to weeks, and a receipt token can trade under the staked asset\u2019s price in a rush',
  };
  if (c.includes('chain')) return {
    core: `Bridge ${usd} of USDC to ${chain} and hold the chain's gas token in the wallet, then make ${name}'s own apps the wallet's home for the season.`,
    second: `Use two or three of the chain's native apps (a swap, a lend, a mint) in the first week so the wallet reads as a real early user of the chain.`,
    risk: 'bridge risk: bridge only what the position needs, and keep the rest on the chain it started on',
  };
  if (c.includes('prediction')) return {
    core: `Fund ${name} with ${usd} and place small positions on its two most liquid markets, sized so no single market holds more than a fifth of the funds.`,
    second: `Settle one position to completion instead of selling out early, so the account records a full trade-and-settle cycle.`,
    risk: 'market risk: a prediction position can go to zero, so size it as a cost of farming, never as an investment',
  };
  if (c.includes('stablecoin') || c.includes('dual-token')) return {
    core: `Mint or deposit ${usd} of ${name}'s stable asset on ${chain} through the protocol's own app and hold it in the minting wallet.`,
    second: `Supply part of the minted balance to the protocol's own pool or savings rate if it offers one, and keep the rest liquid.`,
    risk: 'depeg risk: a young stable asset can trade under its peg, so check its price before minting more',
  };
  if (c.includes('insurance')) return {
    core: `Buy ${usd} of cover from ${name} on ${chain} against a position you actually hold, and keep the policy for its full term.`,
    second: `Renew or extend the cover once before it lapses, so the wallet shows a second term rather than a single purchase.`,
    risk: 'cover terms: read what the policy excludes before paying, since cover that excludes your loss pays nothing',
  };
  if (c.includes('payment') || c.includes('card')) return {
    core: `Open a ${name} account, complete its verification, and fund it with ${usd} so the account is active rather than merely registered.`,
    second: `Make two or three ordinary payments or card transactions across separate weeks, the way a real user of the product would.`,
    risk: 'account terms: keep the balance small until the product\u2019s withdrawal path has been tested once',
  };
  if (c.includes('index')) return {
    core: `Mint ${usd} of ${name}'s index token on ${chain} and hold it; the mint itself is the qualifying action for an index protocol.`,
    second: `Add a second small mint two weeks later rather than one larger one, so the record shows a returning holder.`,
    risk: 'tracking risk: an index token follows its basket, so its price moves with the whole basket, not one asset',
  };
  if (c.includes('otc') || c.includes('marketplace')) return {
    core: `Register on ${name}, complete the verification it asks for, and complete one small trade of about ${usd} through its order book or desk.`,
    second: `Complete a second, smaller trade in a later week so the account shows repeat use of the venue.`,
    risk: 'counterparty terms: settle only through the venue\u2019s own escrow or settlement flow, never off-platform',
  };
  return {
    core: `Deposit ${usd} of USDC into ${name} on ${chain} through its own app and keep the position open in the depositing wallet.`,
    second: `Repeat a small qualifying action (a deposit, a claim or a vote) in a later week, so the record shows a returning user.`,
    risk: 'smart-contract risk: this is a young protocol, so farm it with one wallet and only the capital the plan names',
  };
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, chains, TVL, age). No name is special-cased.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const book = playbook(p, chain, capital);
  const raw = [
    `Set up ${walletFor(chain)} used only for farming, fund it with about $${capital + 25} on ${chain}, and keep its recovery phrase offline. Cost: about ${money(gas)} of gas to make the wallet's first transaction. Time: 10 minutes.`,
    `${book.core} Cost: $${capital} of capital plus about ${money(gas * 2)} of gas for the deposit transactions. Time: 15 minutes to set up.`,
    `${book.second} Cost: about ${money(gas)} of gas. Time: 10 minutes.`,
    `Return once a week to repeat one qualifying action in ${p.name} (a deposit, a swap, a claim or a vote) so the wallet's record spans the whole season. Cost: about ${money(gas)} of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity is counted in more than one weekly snapshot of the protocol. Cost: the $${capital} stays in the position; the named risk is ${book.risk}. Time: ${hold} days.`,
    `Watch ${p.name}'s own announcements page for a points or token announcement, claim only from a link that page publishes, and unwind the position the same way it was opened. Cost: nothing to check, never pay anyone to claim. Time: 15 minutes to unwind.`,
  ];
  return raw.map((s) => {
    const t = s.trim();
    if (t.length > 600) return `${t.slice(0, 596)}...`;
    if (t.length < 20) return `${t} Hold the position and check the protocol's own page.`;
    return t;
  });
}
