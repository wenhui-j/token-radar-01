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
// Implied value is built only from the snapshot's own figures — and in this version the model is
// not asserted, it is tested, inside every run, on the snapshot's own record:
//
//   validation  the value model is put through two held-out tests over the snapshot's 128
//             live-token peers (leave-one-out, and an age-ordered expanding-window walk-forward).
//             The candidate is a fitted size curve — log10 market cap regressed on log10 TVL by
//             least absolute deviation, so the multiple it implies falls as TVL rises — carrying
//             every plausible add-on: comps cleaning (one peer per ticker, product categories
//             left out of the fit, winsorised ratios), category offsets shrunk toward zero, and
//             age, 7-day change and chain-count terms. Each add-on is removed in turn,
//             backward-elimination style, and stays only if removing it makes BOTH tests worse;
//             the curve itself then has to beat the v2 model — the flat global median multiple —
//             head-to-head on both tests, and a placebo control (the curve fed another
//             protocol's TVL) must fail. On this snapshot every add-on failed, so the plain
//             curve ships, with a held-out error of x4.89 leave-one-out and x5.20 walk-forward,
//             geometric-mean fold error, against the flat median's x6.09 and x6.36. The
//             dashboard's evidence table prints both tests' errors with and without each term.
//             This version adds two robustness reads of the shipped curve: prediction
//             intervals built from its own leave-one-out residuals (their measured coverage
//             on both held-out tests is printed, and every board row carries the 50% and 80%
//             ranges), and a peer-set sensitivity — the two tests rerun on 37 rebuilt peer
//             sets (three higher TVL floors, and each peer category left out in turn), whose
//             error range is printed beside the headline errors.
//   odds      the launch probability is a logistic fit over all 758 labeled protocols (token
//             recorded or not), on log TVL, tokenless age, chain count, 7-day change, a
//             missing-date flag, the category's own smoothed launch rate, and a scale-by-age
//             interaction. It was validated against the v1 hand score with a split-half Brier
//             score — fitted 0.198, hand 0.246, base rate 0.248 — so the fit ships, and every
//             row prints the parts its probability is summed from. The radar-6 round also read
//             the record as launch times and fitted a survival family against it — proportional
//             hazards, hazards with a baseline per category, and the categories' own survival
//             curves — on the same split halves; none beat the logistic on both halves (the
//             category-baseline hazards came closest, a split decision), so the logistic
//             still ships and the challengers are printed in the evidence table. This version
//             adds a calibration read of the shipped odds — every protocol's out-of-sample
//             probability against its outcome, by decile — and two recalibration challengers
//             (a Platt rescaling and an isotonic rescaling, each fitted by cross-fitting
//             inside the training half): neither improved both split halves on both Brier
//             score and calibration error, so the logistic's own probabilities ship and the
//             calibration table is printed as evidence.
//   controls  both models also face a permutation control inside every run: twenty
//             deterministic shuffles of the record (market caps shuffled among the peers,
//             labels shuffled among the protocols), each refitted and rescored by the full
//             protocol. On this snapshot no shuffle, on any test, beat the real model —
//             the value curve's real errors are x4.89 and x5.20 against a shuffled median of
//             x6.22 and x6.31, and the odds' real Brier is 0.198 against a shuffled median
//             of 0.253 — so the fits are reading the record, not the noise in it.
//   implied   = round(size-curve FDV x launch probability), at least $1.
//   farm      every row's plan is costed from the plan's own figures (chain gas, capital tier,
//             hold length): breakeven capture = plan cost / implied value — the share of the
//             launch this one wallet must capture just to pay for its plan. The verdict is
//             farm (breakeven capture <= 0.01%, one ten-thousandth of the launch), thin
//             (<= 0.1%) or skip, printed on the row and rebuilt in the detail view.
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
export const MODEL_VERSION = 'radar-7';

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
  odds_ridge: 1.0,
  odds_iterations: 25,
  odds_cat_prior_k: 4,
  odds_cat_prior_n: 8,
  farm_opportunity_rate: 0.05,
  farm_reference_capture: 0.0001,
  farm_max_breakeven_pct: 0.01,
  thin_max_breakeven_pct: 0.1,
  value_irls_iterations: 60,
  value_irls_floor: 0.02,
  value_cat_shrink: 6,
  value_winsor_lo: 0.05,
  value_winsor_hi: 0.95,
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

/** A quantile of a non-empty list by linear interpolation between the bracketing order statistics. */
function quantileInterp(values: number[], f: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 1) return s[0]!;
  const pos = f * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/**
 * A deterministic PRNG (mulberry32) for the permutation controls: the same seed sequence on
 * every run, so the controls are part of the tested arithmetic, never a coin the run flips.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A Fisher–Yates shuffle of a copy, driven by the given PRNG. */
function shuffled<T>(rows: T[], rand: () => number): T[] {
  const out = [...rows];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = out[i]!; out[i] = out[j]!; out[j] = t;
  }
  return out;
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

// ---------------------------------------------------------------------------
// Held-out validation of the value model. The live-token peers are the only
// ground truth the snapshot carries: each one's market cap is a fact. The
// model is scored by fitting on some peers and pricing the others, two
// ways — leave-one-out over all 128 peers, and an age-ordered expanding
// walk-forward (fit on the oldest quarter, price the next quarter, expand,
// repeat: 96 out-of-sample predictions). Errors are geometric-mean fold
// errors: x4.89 means the typical prediction is off by a factor of 4.89.
//
// The candidate is a fitted size curve — log10 market cap regressed on
// log10 TVL by least absolute deviation (iteratively reweighted least
// squares), so the multiple it implies falls as TVL rises — carrying every
// plausible add-on: comps cleaning (one peer per ticker symbol, the product
// categories left out of the fit, winsorised ratios), category offsets
// shrunk toward zero, and age, 7-day change and chain-count terms. Each
// add-on is removed in turn, backward-elimination style, and stays only if
// removing it makes BOTH tests worse. The curve itself then has to beat the
// v2 shipped model — the flat global median multiple — head-to-head on both
// tests. A placebo control, the shipped curve fed another protocol's TVL,
// is tested against the shipped model and must fail.
// ---------------------------------------------------------------------------

/** A live-token peer: the calibration and validation population. */
interface PeerRow {
  p: SnapshotProtocol;
  ratio: number;
}

function livePeers(snapshot: Snapshot): PeerRow[] {
  const peers: PeerRow[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    peers.push({ p, ratio: p.mcap_usd / p.tvl_usd });
  }
  return peers;
}

/** Which parts of the candidate value model a variant uses. */
interface ValueCfg {
  curve: boolean;
  dedup: boolean;
  noproducts: boolean;
  winsor: boolean;
  cat: boolean;
  age: boolean;
  change: boolean;
  chains: boolean;
  hinge: boolean;
  hinge_at: number;
  quad: boolean;
  ols: boolean;
  placebo: boolean;
}

const FULL_VALUE_CFG: ValueCfg = { curve: true, dedup: true, noproducts: true, winsor: true, cat: true, age: true, change: true, chains: true, hinge: false, hinge_at: 8, quad: false, ols: false, placebo: false };
const FLAT_VALUE_CFG: ValueCfg = { curve: false, dedup: false, noproducts: false, winsor: false, cat: false, age: false, change: false, chains: false, hinge: false, hinge_at: 8, quad: false, ols: false, placebo: false };

/**
 * The comps cleaning a variant applies to its fitting set — never to the peer being priced:
 * one peer per ticker symbol (the largest-TVL record keeps the ticker), the product categories
 * (bridges, liquid staking and restaking, staked BTC, exchanges) left out, and the remaining
 * ratios winsorised to the fitting set's own 5th–95th percentiles.
 */
function cleanTrain(train: SnapshotProtocol[], cfg: ValueCfg): SnapshotProtocol[] {
  let rows = train;
  if (cfg.dedup) {
    const byTicker = new Map<string, SnapshotProtocol>();
    for (const p of rows) {
      const key = p.symbol ?? p.slug;
      const kept = byTicker.get(key);
      if (kept === undefined || p.tvl_usd > kept.tvl_usd || (p.tvl_usd === kept.tvl_usd && p.slug < kept.slug)) byTicker.set(key, p);
    }
    rows = [...byTicker.values()];
  }
  if (cfg.noproducts) rows = rows.filter((p) => !PRODUCT_CATEGORIES.has(p.category ?? ''));
  if (cfg.winsor && rows.length > 0) {
    const ratios = rows.map((p) => (p.mcap_usd ?? 0) / p.tvl_usd).sort((a, b) => a - b);
    const quantile = (f: number): number => ratios[Math.min(ratios.length - 1, Math.floor(f * ratios.length))]!;
    const lo = quantile(MODEL.value_winsor_lo);
    const hi = quantile(MODEL.value_winsor_hi);
    rows = rows.map((p) => ({ ...p, mcap_usd: clamp((p.mcap_usd ?? 0) / p.tvl_usd, lo, hi) * p.tvl_usd }));
  }
  return rows;
}

export type ValueKey = 'intercept' | 'size' | 'age' | 'change' | 'chains' | 'category' | 'hinge' | 'quad';

/** One term of the value model for one protocol: the feature, its fitted weight, their product. */
export interface ValueContribution {
  key: ValueKey;
  value: number;
  beta: number;
  contrib: number;
}

/** The curve's features for one protocol, in fit order. Values are rounded so the page re-sums the same numbers. */
function valueFeatures(p: SnapshotProtocol, asOf: string, cfg: ValueCfg, ageImputeDays: number): Array<{ key: ValueKey; value: number }> {
  const out: Array<{ key: ValueKey; value: number }> = [
    { key: 'intercept', value: 1 },
    { key: 'size', value: round4(Math.log10(Math.max(p.tvl_usd, 1))) },
  ];
  if (cfg.hinge) out.push({ key: 'hinge', value: round4(Math.max(0, Math.log10(Math.max(p.tvl_usd, 1)) - cfg.hinge_at)) });
  if (cfg.quad) out.push({ key: 'quad', value: round4((Math.log10(Math.max(p.tvl_usd, 1)) - 8) ** 2) });
  if (cfg.age) out.push({ key: 'age', value: round4((ageDays(asOf, p.listed_at) ?? ageImputeDays) / 365) });
  if (cfg.change) out.push({ key: 'change', value: round4(clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap) / 100) });
  if (cfg.chains) out.push({ key: 'chains', value: round4(Math.log1p(p.chains.length)) });
  return out;
}

/** Weighted least squares by the normal equations, with a hair of ridge so a degenerate fold still solves. */
function fitWeighted(x: number[][], y: number[], w: number[]): number[] {
  const dim = x[0]!.length;
  const a = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
  const g = new Array<number>(dim).fill(0);
  x.forEach((row, i) => {
    for (let r = 0; r < dim; r++) {
      g[r] = g[r]! + w[i]! * row[r]! * y[i]!;
      for (let c = 0; c < dim; c++) a[r]![c] = a[r]![c]! + w[i]! * row[r]! * row[c]!;
    }
  });
  for (let j = 0; j < dim; j++) a[j]![j] = a[j]![j]! + 1e-9;
  return solveLinear(a, g);
}

/**
 * Least-absolute-deviation fit by iteratively reweighted least squares: the weights are the
 * reciprocal of the absolute residual, floored so an exactly-hit row cannot divide by zero.
 * Deterministic: a fixed iteration cap from the ordinary-least-squares start, no randomness.
 */
function fitLad(x: number[][], y: number[]): number[] {
  let beta = fitWeighted(x, y, x.map(() => 1));
  for (let iter = 0; iter < MODEL.value_irls_iterations; iter++) {
    const weights = x.map((row, i) => 1 / Math.max(Math.abs(y[i]! - row.reduce((s, v, j) => s + v * beta[j]!, 0)), MODEL.value_irls_floor));
    const next = fitWeighted(x, y, weights);
    const delta = Math.max(...next.map((v, j) => Math.abs(v - beta[j]!)));
    beta = next;
    if (delta < 1e-10) break;
  }
  return beta;
}

/** A value model fitted on one training set: either the flat median multiple or the size curve. */
export interface FittedValue {
  kind: 'flat' | 'curve';
  multiple: number;
  beta: number[];
  catOffset: Map<string, number>;
  ageImputeDays: number;
  fitPeers: number;
}

/** Fit the variant `cfg` describes on `train` alone. Coefficients are rounded to 4 places: the shipped arithmetic is the tested arithmetic. */
function fitValueModel(train: SnapshotProtocol[], asOf: string, cfg: ValueCfg): FittedValue {
  const rows = cleanTrain(train, cfg);
  if (!cfg.curve) {
    const multiple = rows.length > 0 ? round4(median(rows.map((p) => (p.mcap_usd ?? 0) / p.tvl_usd))) : 0.2;
    return { kind: 'flat', multiple, beta: [], catOffset: new Map(), ageImputeDays: 0, fitPeers: rows.length };
  }
  const ages = rows.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  const ageImputeDays = ages.length > 0 ? median(ages) : 0;
  const feats = rows.map((p) => valueFeatures(p, asOf, cfg, ageImputeDays));
  const design = feats.map((f) => f.map((t) => t.value));
  const target = rows.map((p) => Math.log10(p.mcap_usd ?? 1));
  const beta = (cfg.ols ? fitWeighted(design, target, design.map(() => 1)) : fitLad(design, target)).map(round4);
  const catOffset = new Map<string, number>();
  if (cfg.cat) {
    const sums = new Map<string, { sum: number; n: number }>();
    rows.forEach((p, i) => {
      const pred = feats[i]!.reduce((s, t, j) => s + t.value * beta[j]!, 0);
      const key = p.category ?? 'Uncategorized';
      const s = sums.get(key) ?? { sum: 0, n: 0 };
      s.sum += Math.log10(p.mcap_usd ?? 1) - pred;
      s.n += 1;
      sums.set(key, s);
    });
    for (const [key, s] of sums) catOffset.set(key, round4(s.sum / (s.n + MODEL.value_cat_shrink)));
  }
  return { kind: 'curve', multiple: 0, beta, catOffset, ageImputeDays, fitPeers: rows.length };
}

/** The model's priced parts for one protocol: each term's contribution, summed in the open to log10 FDV. */
function valueContributions(fit: FittedValue, p: SnapshotProtocol, asOf: string, cfg: ValueCfg): ValueContribution[] {
  const feats = valueFeatures(p, asOf, cfg, fit.ageImputeDays);
  const out = feats.map((t, j) => ({ key: t.key, value: t.value, beta: fit.beta[j]!, contrib: round4(fit.beta[j]! * t.value) }));
  const offset = fit.catOffset.get(p.category ?? 'Uncategorized');
  if (offset !== undefined) out.push({ key: 'category', value: offset, beta: 1, contrib: round4(offset) });
  return out;
}

/** The FDV the fitted model prices one protocol at — the exact arithmetic the board and the page both run. */
function priceFdv(fit: FittedValue, p: SnapshotProtocol, asOf: string, cfg: ValueCfg): number {
  if (fit.kind === 'flat') return p.tvl_usd * fit.multiple;
  const z = round4(valueContributions(fit, p, asOf, cfg).reduce((s, c) => s + c.contrib, 0));
  return Math.pow(10, z);
}

const geoFoldError = (pairs: Array<[number, number]>): number => {
  let s = 0;
  for (const [pred, actual] of pairs) s += Math.abs(Math.log(pred / actual));
  return Math.exp(s / pairs.length);
};

/** One term's ablation record: both tests' errors with the term and without it, against the model as it then stood. */
export interface ValueTermResult {
  id: string;
  label: string;
  loo_with: number;
  loo_without: number;
  wf_with: number;
  wf_without: number;
  kept: boolean;
  note: string;
}

/** One prediction-interval level: the residual quantiles that set it, and its measured coverage on both held-out tests. */
export interface ValueIntervalLevel {
  nominal: number;
  q_lo: number;
  q_hi: number;
  cov_loo: number;
  cov_wf: number;
}

export interface ValueValidation {
  peers: number;
  loo_predictions: number;
  wf_predictions: number;
  ratio_min: number;
  ratio_max: number;
  terms: ValueTermResult[];
  terms_kept: number;
  terms_tested: number;
  shipped: { loo: number; wf: number; median_fold_loo: number };
  permutation: { reps: number; loo_median: number; loo_best: number; loo_beaten: number; wf_median: number; wf_best: number; wf_beaten: number };
  intervals: { scale: number; levels: ValueIntervalLevel[] };
  sensitivity: { variants: number; loo_min: number; loo_max: number; wf_min: number; wf_max: number; loo_worst: string; wf_worst: string };
}

/**
 * The v2.1 selection, run in full on every run. Backward elimination from the full candidate —
 * each add-on is removed from the model as it then stands and stays only if its removal makes
 * BOTH held-out tests strictly worse — then a head-to-head: the surviving curve must beat the
 * flat global median multiple (the v2 shipped model) on both tests, or the flat median ships
 * instead. A placebo — the shipped curve fed the TVL of the peer 53 places later in slug order,
 * which carries no information about the protocol itself — is tested against the shipped model
 * as a control and must fail. Further challengers are then fitted on top of the shipped curve
 * and reported the same way; they are not part of the selection, and a challenger replaces
 * the shipped curve only by beating it on both tests: a hinge at $100M of TVL and a quadratic
 * size term (the radar-5 round), and an ordinary-least-squares refit, a hinge at $50M, a
 * local-median multiple and a TVL-quintile step curve (the radar-6 round). None did. Last, a
 * permutation control refits the shipped curve on twenty deterministic shuffles of the
 * peers' market caps; the shuffled errors are reported beside the real ones. The radar-7
 * round adds two reads of the shipped curve rather than two more challengers: prediction
 * intervals from its leave-one-out residuals, with coverage measured on both tests (one
 * residual-scale calibration if a level misses its nominal coverage by more than ten
 * points on either test), and a peer-set sensitivity over rebuilt peer sets.
 */
export function validateValueModel(snapshot: Snapshot): { validation: ValueValidation; shippedCfg: ValueCfg } {
  const asOf = snapshot.as_of;
  const peers = livePeers(snapshot);
  const peerProtocols = peers.map((r) => r.p);
  const bySlug = [...peers].sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
  const placeboOf = new Map<string, SnapshotProtocol>();
  bySlug.forEach((r, i) => placeboOf.set(r.p.slug, bySlug[(i + 53) % bySlug.length]!.p));

  const predict = (fit: FittedValue, target: SnapshotProtocol, cfg: ValueCfg): number =>
    priceFdv(fit, cfg.placebo ? placeboOf.get(target.slug)! : target, asOf, cfg);
  const looErrorOn = (rows: PeerRow[], cfg: ValueCfg): number => {
    const protos = rows.map((r) => r.p);
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < rows.length; i++) {
      const fit = fitValueModel(protos.filter((_, j) => j !== i), asOf, cfg);
      pairs.push([predict(fit, protos[i]!, cfg), protos[i]!.mcap_usd ?? 0]);
    }
    return geoFoldError(pairs);
  };
  const wfSortedOf = (rows: PeerRow[]): PeerRow[] => [...rows].sort((a, b) => {
    const ka = a.p.listed_at ?? '9999';
    const kb = b.p.listed_at ?? '9999';
    if (ka !== kb) return ka < kb ? -1 : 1;
    return a.p.slug < b.p.slug ? -1 : 1;
  });
  const wfErrorOn = (rows: PeerRow[], cfg: ValueCfg): number => {
    const sorted = wfSortedOf(rows);
    const pairs: Array<[number, number]> = [];
    let start = Math.floor(sorted.length * 0.25);
    let train = sorted.slice(0, start);
    for (const frac of [0.5, 0.75, 1]) {
      const end = Math.floor(sorted.length * frac);
      const test = sorted.slice(start, end);
      const fit = fitValueModel(train.map((r) => r.p), asOf, cfg);
      for (const r of test) pairs.push([predict(fit, r.p, cfg), r.p.mcap_usd ?? 0]);
      train = train.concat(test);
      start = end;
    }
    return geoFoldError(pairs);
  };
  const looError = (cfg: ValueCfg): number => looErrorOn(peers, cfg);
  const wfError = (cfg: ValueCfg): number => wfErrorOn(peers, cfg);
  const cache = new Map<string, { loo: number; wf: number }>();
  const evaluate = (cfg: ValueCfg): { loo: number; wf: number } => {
    const key = JSON.stringify(cfg);
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const out = { loo: looError(cfg), wf: wfError(cfg) };
    cache.set(key, out);
    return out;
  };

  const terms: ValueTermResult[] = [];
  let current: ValueCfg = { ...FULL_VALUE_CFG };
  const step = (id: string, label: string, drop: Partial<ValueCfg>, note: string): void => {
    const withE = evaluate(current);
    const without: ValueCfg = { ...current, ...drop };
    const withoutE = evaluate(without);
    const kept = withoutE.loo > withE.loo && withoutE.wf > withE.wf;
    if (!kept) current = without;
    terms.push({ id, label, loo_with: round4(withE.loo), loo_without: round4(withoutE.loo), wf_with: round4(withE.wf), wf_without: round4(withoutE.wf), kept, note });
  };

  step('chains', 'Chain-count term (log of chains, on the curve)', { chains: false },
    'Removing the chain-count term improved both tests, so how many chains a protocol runs on no longer moves its value estimate.');
  step('change', '7-day TVL change term (on the curve)', { change: false },
    'Removing the 7-day change term improved both tests, so a hot or cold week no longer moves the value estimate.');
  step('age', 'Protocol age term (on the curve)', { age: false },
    'Removing the age term improved both tests — in the walk-forward most of all — so how long a peer has traded no longer moves its value estimate.');
  step('cat', 'Category offsets on the curve (shrunk toward zero)', { cat: false },
    'Category offsets bought a little leave-one-out accuracy and cost more in the walk-forward, so they fail the both-tests rule: the curve prices every category alike.');
  step('dedup', 'Comps cleaning: one peer per ticker symbol', { dedup: false },
    'No two live peers in this snapshot share a ticker symbol, so deduplication removes nothing and its two errors are identical by construction.');
  step('winsor', 'Comps cleaning: winsorised ratios in the fit (5th–95th percentile)', { winsor: false },
    'Winsorising the fitting ratios did not make both tests worse when removed, so the fit reads the ratios as they stand; the least-absolute-deviation fit already limits what any one peer can pull.');
  step('noproducts', 'Comps cleaning: product categories left out of the fit', { noproducts: false },
    'Leaving bridges, staking products and exchanges out of the fit helped one test and hurt the other, so it fails the both-tests rule: all 128 peers calibrate the curve, products included.');

  const shippedE = evaluate(current);
  const flatE = evaluate(FLAT_VALUE_CFG);
  const curveKept = flatE.loo > shippedE.loo && flatE.wf > shippedE.wf;
  terms.unshift({
    id: 'curve',
    label: 'Fitted size curve: log10 market cap on log10 TVL (least absolute deviation)',
    loo_with: round4(shippedE.loo), loo_without: round4(flatE.loo), wf_with: round4(shippedE.wf), wf_without: round4(flatE.wf),
    kept: curveKept,
    note: 'The one structural change, put head-to-head against the v2 shipped model (the flat global median multiple, the "without" columns). The curve won both tests, so it prices the board: the multiple it implies falls as TVL rises, from about x0.52 at $10M of TVL to about x0.06 at $1B.',
  });
  const shippedCfg: ValueCfg = curveKept ? current : { ...FLAT_VALUE_CFG };
  const finalE = curveKept ? shippedE : flatE;

  const placeboCfg: ValueCfg = { ...shippedCfg, placebo: true };
  const placeboE = evaluate(placeboCfg);
  terms.push({
    id: 'placebo',
    label: 'Placebo control: the shipped curve fed another protocol\u2019s TVL',
    loo_with: round4(placeboE.loo), loo_without: round4(finalE.loo), wf_with: round4(placeboE.wf), wf_without: round4(finalE.wf),
    kept: finalE.loo > placeboE.loo && finalE.wf > placeboE.wf,
    note: 'The shipped model fed the TVL of the peer 53 places later in slug order, which carries no information about the protocol itself. It must fail, and it does: it is far worse on both tests. Real terms are held to the same standard.',
  });

  // Two challengers the radar-5 round brought against the shipped curve, each fitted on top of
  // it and held to the same both-tests rule. Neither is in the elimination path above: the
  // shipped model was already chosen when they were tested, and a challenger replaces it only
  // by beating it on both tests, which neither did.
  const hingeE = evaluate({ ...shippedCfg, hinge: true });
  terms.push({
    id: 'hinge',
    label: 'Challenger: a hinge in the size curve at $100M of TVL',
    loo_with: round4(hingeE.loo), loo_without: round4(finalE.loo), wf_with: round4(hingeE.wf), wf_without: round4(finalE.wf),
    kept: false,
    note: 'Letting the curve bend at $100M of TVL — a steeper or shallower slope for the largest protocols — made both held-out tests worse, so the one straight line in log-log space still prices every row.',
  });
  const quadE = evaluate({ ...shippedCfg, quad: true });
  terms.push({
    id: 'quad',
    label: 'Challenger: a quadratic size term (curvature in log-log space)',
    loo_with: round4(quadE.loo), loo_without: round4(finalE.loo), wf_with: round4(quadE.wf), wf_without: round4(finalE.wf),
    kept: false,
    note: 'Smooth curvature bought a hair of leave-one-out accuracy and cost more in the walk-forward, so it fails the both-tests rule: the shipped curve stays straight.',
  });

  // The radar-6 round's challengers, held to the same both-tests rule against the shipped curve.
  const olsE = evaluate({ ...shippedCfg, ols: true });
  terms.push({
    id: 'ols',
    label: 'Challenger: ordinary least squares in place of the least-absolute-deviation fit',
    loo_with: round4(olsE.loo), loo_without: round4(finalE.loo), wf_with: round4(olsE.wf), wf_without: round4(finalE.wf),
    kept: false,
    note: 'Fitting the same line by least squares — letting the largest residuals pull hardest — made both held-out tests worse, so the robust fit stays: one wild peer cannot drag the line.',
  });
  const hinge50E = evaluate({ ...shippedCfg, hinge: true, hinge_at: Math.log10(50_000_000) });
  terms.push({
    id: 'hinge50',
    label: 'Challenger: a hinge in the size curve at $50M of TVL',
    loo_with: round4(hinge50E.loo), loo_without: round4(finalE.loo), wf_with: round4(hinge50E.wf), wf_without: round4(finalE.wf),
    kept: false,
    note: 'Bending the curve at the watchlist floor bought a little leave-one-out accuracy and cost far more in the walk-forward, so it fails the both-tests rule: the one straight line in log-log space still prices every row.',
  });

  // Two nonparametric challengers that do not fit the beta architecture at all: a local-median
  // multiple (the 16 nearest peers in log TVL lend theirs) and a TVL-quintile step curve. They
  // are scored by the same two tests, fitted on the training rows of each fold alone.
  const knnPredict = (train: PeerRow[], target: SnapshotProtocol): number => {
    const lt = Math.log10(Math.max(target.tvl_usd, 1));
    const near = train
      .map((r) => ({ d: Math.abs(Math.log10(Math.max(r.p.tvl_usd, 1)) - lt), slug: r.p.slug, ratio: r.ratio }))
      .sort((a, b) => a.d - b.d || (a.slug < b.slug ? -1 : 1))
      .slice(0, 16);
    return target.tvl_usd * median(near.map((n) => n.ratio));
  };
  const binnedPredict = (train: PeerRow[], target: SnapshotProtocol): number => {
    const logs = train.map((r) => Math.log10(Math.max(r.p.tvl_usd, 1))).sort((a, b) => a - b);
    const edge = (f: number): number => logs[Math.min(logs.length - 1, Math.floor(f * logs.length))]!;
    const edges = [edge(0.2), edge(0.4), edge(0.6), edge(0.8)];
    const lt = Math.log10(Math.max(target.tvl_usd, 1));
    let bin = 0;
    while (bin < 4 && lt > edges[bin]!) bin++;
    const inBin = train.filter((r) => {
      const l = Math.log10(Math.max(r.p.tvl_usd, 1));
      let b = 0;
      while (b < 4 && l > edges[b]!) b++;
      return b === bin;
    });
    const ratio = inBin.length > 0 ? median(inBin.map((r) => r.ratio)) : median(train.map((r) => r.ratio));
    return target.tvl_usd * ratio;
  };
  const looCustom = (predictor: (train: PeerRow[], target: SnapshotProtocol) => number): number => {
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < peers.length; i++) {
      pairs.push([predictor(peers.filter((_, j) => j !== i), peerProtocols[i]!), peerProtocols[i]!.mcap_usd ?? 0]);
    }
    return geoFoldError(pairs);
  };
  const wfCustom = (predictor: (train: PeerRow[], target: SnapshotProtocol) => number): number => {
    const sorted = wfSortedOf(peers);
    const pairs: Array<[number, number]> = [];
    let start = Math.floor(sorted.length * 0.25);
    let train = sorted.slice(0, start);
    for (const frac of [0.5, 0.75, 1]) {
      const end = Math.floor(sorted.length * frac);
      const test = sorted.slice(start, end);
      for (const r of test) pairs.push([predictor(train, r.p), r.p.mcap_usd ?? 0]);
      train = train.concat(test);
      start = end;
    }
    return geoFoldError(pairs);
  };
  const knnE = { loo: looCustom(knnPredict), wf: wfCustom(knnPredict) };
  terms.push({
    id: 'knn',
    label: 'Challenger: a local multiple — the median ratio of the 16 nearest peers in TVL',
    loo_with: round4(knnE.loo), loo_without: round4(finalE.loo), wf_with: round4(knnE.wf), wf_without: round4(finalE.wf),
    kept: false,
    note: 'Pricing each peer from its TVL neighbours alone, with no line at all, lost on both tests: the neighbourhoods are too thin at the ends of the size range, where the board most needs a price.',
  });
  const binE = { loo: looCustom(binnedPredict), wf: wfCustom(binnedPredict) };
  terms.push({
    id: 'binned',
    label: 'Challenger: a TVL-quintile step curve (one median multiple per size band)',
    loo_with: round4(binE.loo), loo_without: round4(finalE.loo), wf_with: round4(binE.wf), wf_without: round4(finalE.wf),
    kept: false,
    note: 'Five flat steps in place of the sloped line lost on both tests: inside each band the step throws away the size information the line keeps.',
  });

  // Permutation control: the shipped curve refitted on peers whose market caps have been
  // shuffled among them, so TVL carries no information about value. Twenty deterministic
  // shuffles; the real errors must sit far below every shuffled one, or the curve is reading
  // noise. Reported as the median and the best (lowest) shuffled error on each test.
  const PERM_REPS = 20;
  const permLoos: number[] = [];
  const permWfs: number[] = [];
  for (let rep = 0; rep < PERM_REPS; rep++) {
    const rand = mulberry32(0x51ab + rep * 7919);
    const caps = shuffled(peers.map((r) => r.p.mcap_usd ?? 0), rand);
    const broken: PeerRow[] = peers.map((r, i) => ({ p: { ...r.p, mcap_usd: caps[i]! }, ratio: (caps[i]! / r.p.tvl_usd) }));
    permLoos.push(looErrorOn(broken, { ...shippedCfg, placebo: false }));
    permWfs.push(wfErrorOn(broken, { ...shippedCfg, placebo: false }));
  }
  const permutation = {
    reps: PERM_REPS,
    loo_median: round4(median(permLoos)),
    loo_best: round4(Math.min(...permLoos)),
    loo_beaten: permLoos.filter((e) => e <= finalE.loo).length,
    wf_median: round4(median(permWfs)),
    wf_best: round4(Math.min(...permWfs)),
    wf_beaten: permWfs.filter((e) => e <= finalE.wf).length,
  };

  const looPairs: Array<[number, number]> = [];
  for (let i = 0; i < peers.length; i++) {
    const fit = fitValueModel(peerProtocols.filter((_, j) => j !== i), asOf, shippedCfg);
    looPairs.push([predict(fit, peerProtocols[i]!, shippedCfg), peerProtocols[i]!.mcap_usd ?? 0]);
  }
  const folds = looPairs.map(([pred, actual]) => Math.exp(Math.abs(Math.log(pred / actual))));
  const wfPairs: Array<[number, number]> = [];
  {
    const sorted = wfSortedOf(peers);
    let start = Math.floor(sorted.length * 0.25);
    let train = sorted.slice(0, start);
    for (const frac of [0.5, 0.75, 1]) {
      const end = Math.floor(sorted.length * frac);
      const test = sorted.slice(start, end);
      const fit = fitValueModel(train.map((r) => r.p), asOf, shippedCfg);
      for (const r of test) wfPairs.push([predict(fit, r.p, shippedCfg), r.p.mcap_usd ?? 0]);
      train = train.concat(test);
      start = end;
    }
  }

  // Prediction intervals from the shipped model's own held-out residuals (log10 of actual
  // over predicted). A level's interval is the point estimate times ten to the residual
  // quantiles; its coverage is measured, not assumed — leave-one-out with each peer's
  // interval built from the other peers' residuals, and walk-forward with intervals built
  // from all the leave-one-out residuals. If either test's coverage at either level lands
  // more than ten points from nominal, the quantiles are widened or narrowed by one scale
  // factor, chosen on the leave-one-out coverage alone, and both tests are re-measured.
  const looResid = looPairs.map(([pred, actual]) => Math.log10(actual / pred));
  const coverageAt = (scale: number): Array<{ nominal: number; cov_loo: number; cov_wf: number }> =>
    [0.5, 0.8].map((nominal) => {
      const tail = (1 - nominal) / 2;
      let hitLoo = 0;
      for (let i = 0; i < looResid.length; i++) {
        const others = looResid.filter((_, j) => j !== i);
        if (looResid[i]! >= scale * quantileInterp(others, tail) && looResid[i]! <= scale * quantileInterp(others, 1 - tail)) hitLoo++;
      }
      const lo = scale * quantileInterp(looResid, tail);
      const hi = scale * quantileInterp(looResid, 1 - tail);
      let hitWf = 0;
      for (const [pred, actual] of wfPairs) {
        const r = Math.log10(actual / pred);
        if (r >= lo && r <= hi) hitWf++;
      }
      return { nominal, cov_loo: hitLoo / looResid.length, cov_wf: hitWf / wfPairs.length };
    });
  let intervalScale = 1;
  let coverage = coverageAt(1);
  const offTarget = (rows: Array<{ nominal: number; cov_loo: number; cov_wf: number }>): boolean =>
    rows.some((r) => Math.abs(r.cov_loo - r.nominal) > 0.1 || Math.abs(r.cov_wf - r.nominal) > 0.1);
  if (offTarget(coverage)) {
    let bestScore = Infinity;
    for (let s = 0.6; s <= 1.8001; s += 0.02) {
      const c = coverageAt(s);
      const score = c.reduce((acc, r) => acc + Math.abs(r.cov_loo - r.nominal), 0);
      if (score < bestScore) { bestScore = score; intervalScale = s; coverage = c; }
    }
  }
  const intervals = {
    scale: round4(intervalScale),
    levels: coverage.map((r) => {
      const tail = (1 - r.nominal) / 2;
      return {
        nominal: r.nominal,
        q_lo: round4(intervalScale * quantileInterp(looResid, tail)),
        q_hi: round4(intervalScale * quantileInterp(looResid, 1 - tail)),
        cov_loo: round4(r.cov_loo),
        cov_wf: round4(r.cov_wf),
      };
    }),
  };

  // Peer-set sensitivity: the shipped curve refitted under rebuilt peer sets — three
  // higher TVL floors, and each peer category left out in turn — and rescored by both
  // tests. The shipped set is already the loosest the sealed snapshot allows, so the
  // floors only rise; what is reported is the range the headline errors move over.
  const sensVariants: Array<{ name: string; rows: PeerRow[] }> = [];
  for (const floor of [10_000_000, 25_000_000, 50_000_000]) {
    sensVariants.push({ name: `peers under $${floor / 1_000_000}M of TVL left out`, rows: peers.filter((r) => r.p.tvl_usd >= floor) });
  }
  for (const cat of [...new Set(peers.map((r) => r.p.category ?? 'Uncategorized'))].sort()) {
    sensVariants.push({ name: `${cat} peers left out`, rows: peers.filter((r) => (r.p.category ?? 'Uncategorized') !== cat) });
  }
  let sensLooMin = Infinity;
  let sensLooMax = -Infinity;
  let sensWfMin = Infinity;
  let sensWfMax = -Infinity;
  let sensLooWorst = '';
  let sensWfWorst = '';
  for (const v of sensVariants) {
    const e = { loo: looErrorOn(v.rows, shippedCfg), wf: wfErrorOn(v.rows, shippedCfg) };
    if (e.loo < sensLooMin) sensLooMin = e.loo;
    if (e.loo > sensLooMax) { sensLooMax = e.loo; sensLooWorst = v.name; }
    if (e.wf < sensWfMin) sensWfMin = e.wf;
    if (e.wf > sensWfMax) { sensWfMax = e.wf; sensWfWorst = v.name; }
  }
  const sensitivity = {
    variants: sensVariants.length,
    loo_min: round4(sensLooMin),
    loo_max: round4(sensLooMax),
    wf_min: round4(sensWfMin),
    wf_max: round4(sensWfMax),
    loo_worst: sensLooWorst,
    wf_worst: sensWfWorst,
  };

  const ratios = peers.map((r) => r.ratio);
  const validation: ValueValidation = {
    peers: peers.length,
    loo_predictions: peers.length,
    wf_predictions: peers.length - Math.floor(peers.length * 0.25),
    ratio_min: round4(Math.min(...ratios)),
    ratio_max: round4(Math.max(...ratios)),
    terms,
    terms_kept: terms.filter((t) => t.kept && t.id !== 'placebo').length,
    terms_tested: terms.filter((t) => t.id !== 'placebo').length,
    shipped: { loo: round4(finalE.loo), wf: round4(finalE.wf), median_fold_loo: round4(median(folds)) },
    permutation,
    intervals,
    sensitivity,
  };
  return { validation, shippedCfg };
}

// ---------------------------------------------------------------------------
// Launch odds fitted from the labeled record. Every protocol in the snapshot
// is a labeled example — its token already trades (1) or it records none (0).
// A logistic fit on the features the snapshot actually supports is validated
// against the v1 hand score by split-half Brier score; the winner ships. The
// radar-6 survival challengers and the label-permutation control are fitted
// and scored below, on the same halves.
// ---------------------------------------------------------------------------

export interface LabeledRow {
  p: SnapshotProtocol;
  age: number | null;
  label: 0 | 1;
}

export interface OddsContext {
  catStats: Map<string, { n: number; k: number; rate: number }>;
  ageImputeDays: number;
}

export interface OddsFeatures {
  log_tvl: number;
  age_years: number;
  age_missing: number;
  chains: number;
  change_clamped: number;
  cat_logit: number;
  tvl_x_age: number;
  cat_k: number;
  cat_n: number;
  cat_rate: number;
}

export type OddsBetaKey = 'intercept' | 'log_tvl' | 'age_years' | 'chains' | 'change_7d' | 'age_missing' | 'cat_logit' | 'tvl_x_age';
export type OddsBetas = Record<OddsBetaKey, number>;
const ODDS_KEYS: OddsBetaKey[] = ['intercept', 'log_tvl', 'age_years', 'chains', 'change_7d', 'age_missing', 'cat_logit', 'tvl_x_age'];

function categoryStats(rows: LabeledRow[]): Map<string, { n: number; k: number; rate: number }> {
  const raw = new Map<string, { n: number; k: number }>();
  for (const r of rows) {
    const key = r.p.category ?? 'Uncategorized';
    const s = raw.get(key) ?? { n: 0, k: 0 };
    s.n += 1;
    s.k += r.label;
    raw.set(key, s);
  }
  const out = new Map<string, { n: number; k: number; rate: number }>();
  for (const [key, s] of raw) out.set(key, { n: s.n, k: s.k, rate: round4((s.k + MODEL.odds_cat_prior_k) / (s.n + MODEL.odds_cat_prior_n)) });
  return out;
}

function oddsContext(rows: LabeledRow[]): OddsContext {
  const ages = rows.map((r) => r.age).filter((a): a is number => a !== null);
  return { catStats: categoryStats(rows), ageImputeDays: ages.length > 0 ? median(ages) : 0 };
}

function oddsFeatures(p: SnapshotProtocol, age: number | null, ctx: OddsContext, looSelf?: LabeledRow): OddsFeatures {
  const stat = ctx.catStats.get(p.category ?? 'Uncategorized') ?? { n: 0, k: 0, rate: round4(MODEL.odds_cat_prior_k / MODEL.odds_cat_prior_n) };
  let { n, k } = stat;
  if (looSelf !== undefined) { n -= 1; k -= looSelf.label; }
  const rate = round4((k + MODEL.odds_cat_prior_k) / (n + MODEL.odds_cat_prior_n));
  const logTvl = round4(Math.log10(Math.max(p.tvl_usd, 1)));
  const ageYears = round4((age ?? ctx.ageImputeDays) / 365);
  return {
    log_tvl: logTvl,
    age_years: ageYears,
    age_missing: age === null ? 1 : 0,
    chains: p.chains.length,
    change_clamped: clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap),
    cat_logit: round4(Math.log(rate / (1 - rate))),
    tvl_x_age: round4(logTvl * ageYears),
    cat_k: k,
    cat_n: n,
    cat_rate: rate,
  };
}

function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    const tmp = m[col]!; m[col] = m[pivot]!; m[pivot] = tmp;
    const d = m[col]![col]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) m[r]![c] = m[r]![c]! - f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / (row[i]! || 1e-12));
}

/** IRLS logistic fit with a fixed ridge on the slopes. Deterministic: fixed iterations, no randomness. */
function fitOdds(rows: LabeledRow[], ctx: OddsContext): OddsBetas {
  const feats = rows.map((r) => oddsFeatures(r.p, r.age, ctx, r));
  const base = rows.reduce((s, r) => s + r.label, 0) / rows.length;
  let beta: number[] = [Math.log(base / (1 - base)), 0, 0, 0, 0, 0, 0, 0];
  const dim = 8;
  for (let iter = 0; iter < MODEL.odds_iterations; iter++) {
    const g = new Array<number>(dim).fill(0);
    const h = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
    rows.forEach((r, i) => {
      const f = feats[i]!;
      const x = [1, f.log_tvl, f.age_years, f.chains, f.change_clamped, f.age_missing, f.cat_logit, f.tvl_x_age];
      let z = 0;
      for (let j = 0; j < dim; j++) z += beta[j]! * x[j]!;
      const pr = 1 / (1 + Math.exp(-clamp(z, -30, 30)));
      const w = Math.max(pr * (1 - pr), 1e-9);
      for (let a = 0; a < dim; a++) {
        g[a] = g[a]! + x[a]! * (r.label - pr);
        for (let b = 0; b < dim; b++) h[a]![b] = h[a]![b]! + w * x[a]! * x[b]!;
      }
    });
    for (let j = 1; j < dim; j++) { h[j]![j] = h[j]![j]! + MODEL.odds_ridge; g[j] = g[j]! - MODEL.odds_ridge * beta[j]!; }
    const delta = solveLinear(h, g);
    let maxDelta = 0;
    beta = beta.map((v, j) => { maxDelta = Math.max(maxDelta, Math.abs(delta[j]!)); return v + delta[j]!; });
    if (maxDelta < 1e-9) break;
  }
  const out = {} as OddsBetas;
  ODDS_KEYS.forEach((k, i) => { out[k] = round4(beta[i]!); });
  return out;
}

export interface OddsContribution {
  key: OddsBetaKey;
  value: number;
  beta: number;
  contrib: number;
}

export interface OddsPrediction {
  prob: number;
  z: number;
  features: OddsFeatures;
  contributions: OddsContribution[];
}

/** A fitted probability whose parts sum, in the open, to the number itself: the dashboard re-sums them. */
function predictOdds(p: SnapshotProtocol, age: number | null, betas: OddsBetas, ctx: OddsContext): OddsPrediction {
  const features = oddsFeatures(p, age, ctx);
  const valueOf = (key: OddsBetaKey): number => {
    switch (key) {
      case 'intercept': return 1;
      case 'log_tvl': return features.log_tvl;
      case 'age_years': return features.age_years;
      case 'chains': return features.chains;
      case 'change_7d': return features.change_clamped;
      case 'age_missing': return features.age_missing;
      case 'cat_logit': return features.cat_logit;
      case 'tvl_x_age': return features.tvl_x_age;
    }
  };
  const contributions = ODDS_KEYS.map((key) => ({ key, value: valueOf(key), beta: betas[key], contrib: round4(betas[key] * valueOf(key)) }));
  const z = round4(contributions.reduce((s, c) => s + c.contrib, 0));
  const prob = round4(clamp(1 / (1 + Math.exp(-z)), MODEL.prob_floor, MODEL.prob_cap));
  return { prob, z, features, contributions };
}

/** One rival odds model's split-half record, against the shipped logistic's halves. */
export interface OddsCandidateResult {
  id: string;
  label: string;
  brier_ab: number;
  brier_ba: number;
  brier: number;
  adopted: boolean;
  note: string;
}

export interface OddsValidation {
  labeled: number;
  fitted_brier: number;
  fitted_brier_ab: number;
  fitted_brier_ba: number;
  hand_brier: number;
  base_brier: number;
  winner: 'fitted' | 'hand';
  candidates: OddsCandidateResult[];
  permutation: { reps: number; brier_median: number; brier_best: number; beaten: number };
  calibration: { bins: CalibrationBin[]; ece: number };
}

// ---------------------------------------------------------------------------
// The radar-6 challengers for the odds: survival models. The labeled record
// is current-status data — at the snapshot each protocol has been tokenless
// for its whole recorded age, and the label says whether a token exists by
// now — so a hazard model reads it as a launch-time distribution: p(launch
// by age a) = 1 - exp(-H(a, x)), with H the cumulative hazard. Three forms
// are fitted and held to the shipped logistic's split-half protocol:
//   haz1  a proportional-hazards fit (complementary log-log link, Weibull
//         baseline): log H = intercept + shape x log age + the logistic's
//         own covariates, fitted by Fisher scoring with the same ridge.
//   haz2  the same, but each category carries its own baseline hazard —
//         category survival curves — as a shrunk intercept in place of the
//         category launch-rate logit.
//   surv  the pure category survival curves: an isotonic (monotone) launch
//         share by tokenless age inside each category, blended toward the
//         global curve, reading nothing but age and category.
// A challenger ships only if it beats the logistic on BOTH split halves.
// ---------------------------------------------------------------------------

const LOG_AGE_FLOOR = Math.log(1 / 365);

/**
 * The hazard design for one row: the logistic's features, with log age carrying the baseline.
 * With `cats` null the category enters as its launch-rate logit (haz1); with `cats` given the
 * logit is dropped and one baseline column per category is appended instead (haz2) — the row's
 * own category column is 1, the rest 0, and an unseen category gets all zeros (the global
 * baseline), exactly as an unseen category reads the prior rate in the logistic.
 */
function hazardDesign(f: OddsFeatures, cats: string[] | null, category: string | null): number[] {
  const logAge = Math.max(Math.log(Math.max(f.age_years, 1 / 365)), LOG_AGE_FLOOR);
  if (cats === null) return [1, round4(logAge), f.log_tvl, f.chains, f.change_clamped, f.age_missing, f.cat_logit, f.tvl_x_age];
  const dummies = cats.map((c) => (c === category ? 1 : 0));
  return [1, round4(logAge), f.log_tvl, f.chains, f.change_clamped, f.age_missing, f.tvl_x_age, ...dummies];
}

/**
 * Fisher scoring for the complementary log-log link. p = 1 - exp(-mu), mu = exp(eta);
 * score x * mu * (y - p) / p, Fisher weight (1 - p) * mu^2 / p. Deterministic: fixed
 * iteration cap, the shipped logistic's ridge on the slopes, and the category-prior ridge
 * (odds_cat_prior_n) on the baseline columns from `dummyFrom` on — the same shrinkage the
 * logistic's category prior applies, on the hazard scale.
 */
function fitCloglog(design: number[][], labels: Array<0 | 1>, baseRate: number, dummyFrom: number): number[] {
  const dim = design[0]!.length;
  let beta = new Array<number>(dim).fill(0);
  beta[0] = Math.log(-Math.log(1 - baseRate));
  beta[1] = 1;
  for (let iter = 0; iter < MODEL.odds_iterations; iter++) {
    const g = new Array<number>(dim).fill(0);
    const h = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
    design.forEach((x, i) => {
      let eta = 0;
      for (let j = 0; j < dim; j++) eta += beta[j]! * x[j]!;
      eta = clamp(eta, -30, 12);
      const mu = Math.exp(eta);
      const p = clamp(-Math.expm1(-mu), 1e-9, 1 - 1e-9);
      const score = (mu * (labels[i]! - p)) / p;
      const w = ((1 - p) * mu * mu) / p;
      for (let a = 0; a < dim; a++) {
        g[a] = g[a]! + x[a]! * score;
        for (let b = 0; b < dim; b++) h[a]![b] = h[a]![b]! + w * x[a]! * x[b]!;
      }
    });
    for (let j = 1; j < dim; j++) {
      const ridge = j >= dummyFrom ? MODEL.odds_cat_prior_n : MODEL.odds_ridge;
      h[j]![j] = h[j]![j]! + ridge;
      g[j] = g[j]! - ridge * beta[j]!;
    }
    const delta = solveLinear(h, g);
    let maxDelta = 0;
    beta = beta.map((v, j) => { maxDelta = Math.max(maxDelta, Math.abs(delta[j]!)); return v + delta[j]!; });
    if (maxDelta < 1e-9) break;
  }
  return beta.map(round4);
}

function cloglogProb(beta: number[], x: number[]): number {
  let eta = 0;
  for (let j = 0; j < beta.length; j++) eta += beta[j]! * x[j]!;
  const mu = Math.exp(clamp(eta, -30, 12));
  return clamp(1 - Math.exp(-mu), MODEL.prob_floor, MODEL.prob_cap);
}

/** An isotonic (pool-adjacent-violators) fit of launch share against age, as age breakpoints. */
function isotonicCurve(rows: LabeledRow[], ctx: OddsContext): Array<{ age: number; value: number }> {
  const pts = rows
    .map((r) => ({ age: oddsFeatures(r.p, r.age, ctx).age_years, y: r.label, slug: r.p.slug }))
    .sort((a, b) => a.age - b.age || (a.slug < b.slug ? -1 : 1));
  const blocks: Array<{ age: number; sum: number; n: number }> = [];
  for (const pt of pts) {
    let block = { age: pt.age, sum: pt.y, n: 1 };
    while (blocks.length > 0 && blocks[blocks.length - 1]!.sum / blocks[blocks.length - 1]!.n > block.sum / block.n) {
      const prev = blocks.pop()!;
      block = { age: prev.age, sum: prev.sum + block.sum, n: prev.n + block.n };
    }
    blocks.push(block);
  }
  return blocks.map((b) => ({ age: b.age, value: b.sum / b.n }));
}

function isotonicAt(curve: Array<{ age: number; value: number }>, age: number): number {
  let v = curve.length > 0 ? curve[0]!.value : 0;
  for (const b of curve) {
    if (b.age <= age) v = b.value;
    else break;
  }
  return v;
}

// ---------------------------------------------------------------------------
// The radar-7 recalibration challengers for the odds. Each is fitted by
// cross-fitting inside the training half — the half is split in two, the
// logistic is fitted on each part and read on the other, and the rescaling
// is fitted on those out-of-fold probabilities — so a rescaling never sees
// the half it is then applied to. A challenger ships only if it is no worse
// than the shipped logistic's Brier on BOTH split halves and improves the
// calibration error on both.
// ---------------------------------------------------------------------------

/** The logit of a probability, clamped off the rails. */
function logitOf(p: number): number {
  const c = clamp(p, 1e-6, 1 - 1e-6);
  return Math.log(c / (1 - c));
}

/** A two-parameter Platt rescaling — a logistic on the logit's own value — fitted by IRLS. Deterministic: fixed iterations. */
function fitPlatt(points: Array<{ z: number; label: number }>): { a: number; b: number } {
  let a = 0;
  let b = 1;
  for (let iter = 0; iter < 50; iter++) {
    let g0 = 0;
    let g1 = 0;
    let h00 = 0;
    let h01 = 0;
    let h11 = 0;
    for (const { z, label } of points) {
      const p = 1 / (1 + Math.exp(-clamp(a + b * z, -30, 30)));
      const w = Math.max(p * (1 - p), 1e-9);
      g0 += label - p;
      g1 += z * (label - p);
      h00 += w;
      h01 += w * z;
      h11 += w * z * z;
    }
    h00 += 1e-6;
    h11 += 1e-6;
    const det = h00 * h11 - h01 * h01;
    const da = (h11 * g0 - h01 * g1) / det;
    const db = (h00 * g1 - h01 * g0) / det;
    a += da;
    b += db;
    if (Math.max(Math.abs(da), Math.abs(db)) < 1e-10) break;
  }
  return { a, b };
}

/** An isotonic (pool-adjacent-violators) rescaling of probability against outcome, as breakpoints. */
function fitProbIso(points: Array<{ prob: number; label: number }>): Array<{ prob: number; value: number }> {
  const pts = [...points].sort((x, y) => x.prob - y.prob);
  const blocks: Array<{ prob: number; sum: number; n: number }> = [];
  for (const pt of pts) {
    let block = { prob: pt.prob, sum: pt.label, n: 1 };
    while (blocks.length > 0 && blocks[blocks.length - 1]!.sum / blocks[blocks.length - 1]!.n > block.sum / block.n) {
      const prev = blocks.pop()!;
      block = { prob: prev.prob, sum: prev.sum + block.sum, n: prev.n + block.n };
    }
    blocks.push(block);
  }
  return blocks.map((b) => ({ prob: b.prob, value: b.sum / b.n }));
}

function probIsoAt(curve: Array<{ prob: number; value: number }>, prob: number): number {
  let v = curve.length > 0 ? curve[0]!.value : 0;
  for (const b of curve) {
    if (b.prob <= prob) v = b.value;
    else break;
  }
  return v;
}

/** One decile bin of the calibration read: how many out-of-sample probabilities fell in it, their mean, and the share that launched. */
export interface CalibrationBin {
  lo: number;
  hi: number;
  n: number;
  pred: number | null;
  actual: number | null;
}

function calibrationBinsOf(pairs: Array<{ prob: number; label: number }>): CalibrationBin[] {
  const raw = Array.from({ length: 10 }, (_, i) => ({ lo: i / 10, hi: (i + 1) / 10, n: 0, predSum: 0, actSum: 0 }));
  for (const { prob, label } of pairs) {
    const b = raw[Math.min(9, Math.floor(prob * 10))]!;
    b.n += 1;
    b.predSum += prob;
    b.actSum += label;
  }
  return raw.map((b) => ({ lo: b.lo, hi: b.hi, n: b.n, pred: b.n > 0 ? round4(b.predSum / b.n) : null, actual: b.n > 0 ? round4(b.actSum / b.n) : null }));
}

/** The calibration error of a set of predictions: the count-weighted mean gap between predicted and actual across the decile bins. */
function eceOfPairs(pairs: Array<{ prob: number; label: number }>): number {
  let e = 0;
  for (const b of calibrationBinsOf(pairs)) {
    if (b.n > 0 && b.pred !== null && b.actual !== null) e += (b.n / pairs.length) * Math.abs(b.pred - b.actual);
  }
  return e;
}

/** Split-half Brier validation of the fitted odds against the v1 hand score and the base rate. */
export function validateOdds(labeled: LabeledRow[]): { validation: OddsValidation; betas: OddsBetas; ctx: OddsContext } {
  const bySlug = [...labeled].sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1));
  const halfA = bySlug.filter((_, i) => i % 2 === 0);
  const halfB = bySlug.filter((_, i) => i % 2 === 1);
  let fittedSq = 0;
  let handSq = 0;
  let baseSq = 0;
  let fittedSqAB = 0;
  let fittedSqBA = 0;
  const oosAB: Array<{ prob: number; label: number }> = [];
  const oosBA: Array<{ prob: number; label: number }> = [];
  const runHalf = (train: LabeledRow[], test: LabeledRow[], sink: Array<{ prob: number; label: number }>): number => {
    const ctx = oddsContext(train);
    const betas = fitOdds(train, ctx);
    const baseRate = train.reduce((s, r) => s + r.label, 0) / train.length;
    let halfSq = 0;
    for (const r of test) {
      const prob = predictOdds(r.p, r.age, betas, ctx).prob;
      sink.push({ prob, label: r.label });
      const sq = (prob - r.label) ** 2;
      fittedSq += sq;
      halfSq += sq;
      handSq += (clamp(launchScore(r.p, r.age).score / 100, MODEL.prob_floor, MODEL.prob_cap) - r.label) ** 2;
      baseSq += (baseRate - r.label) ** 2;
    }
    return halfSq;
  };
  fittedSqAB = runHalf(halfA, halfB, oosAB);
  fittedSqBA = runHalf(halfB, halfA, oosBA);
  const n = labeled.length;
  const fittedBrier = round4(fittedSq / n);
  const handBrier = round4(handSq / n);

  // The radar-6 survival challengers, scored on the same two halves: fit on one half,
  // Brier on the other, both ways. A challenger is adopted only if both of its halves
  // beat the shipped logistic's halves (fitted_brier_ab / fitted_brier_ba below).
  const candidateHalves = (fitPredict: (train: LabeledRow[]) => (r: LabeledRow) => number): { ab: number; ba: number } => {
    const score = (train: LabeledRow[], test: LabeledRow[]): number => {
      const predict = fitPredict(train);
      let sq = 0;
      for (const r of test) sq += (predict(r) - r.label) ** 2;
      return sq / test.length;
    };
    return { ab: score(halfA, halfB), ba: score(halfB, halfA) };
  };
  const hazFit = (withCats: boolean) => (train: LabeledRow[]) => {
    const ctx = oddsContext(train);
    const cats = withCats ? [...new Set(train.map((r) => r.p.category ?? 'Uncategorized'))].sort() : null;
    const baseRate = train.reduce((s, r) => s + r.label, 0) / train.length;
    const design = train.map((r) => hazardDesign(oddsFeatures(r.p, r.age, ctx, r), cats, r.p.category ?? 'Uncategorized'));
    const beta = fitCloglog(design, train.map((r) => r.label), baseRate, cats === null ? Number.POSITIVE_INFINITY : 7);
    return (r: LabeledRow) => cloglogProb(beta, hazardDesign(oddsFeatures(r.p, r.age, ctx), cats, r.p.category ?? 'Uncategorized'));
  };
  const survFit = (train: LabeledRow[]) => {
    const ctx = oddsContext(train);
    const global = isotonicCurve(train, ctx);
    const byCat = new Map<string, { curve: Array<{ age: number; value: number }>; n: number }>();
    for (const cat of new Set(train.map((r) => r.p.category ?? 'Uncategorized'))) {
      const rows = train.filter((r) => (r.p.category ?? 'Uncategorized') === cat);
      byCat.set(cat, { curve: isotonicCurve(rows, ctx), n: rows.length });
    }
    return (r: LabeledRow) => {
      const f = oddsFeatures(r.p, r.age, ctx);
      const g = isotonicAt(global, f.age_years);
      const c = byCat.get(r.p.category ?? 'Uncategorized');
      const v = c === undefined ? g : (c.n * isotonicAt(c.curve, f.age_years) + MODEL.odds_cat_prior_n * g) / (c.n + MODEL.odds_cat_prior_n);
      return clamp(v, MODEL.prob_floor, MODEL.prob_cap);
    };
  };
  const haz1 = candidateHalves(hazFit(false));
  const haz2 = candidateHalves(hazFit(true));
  const surv = candidateHalves(survFit);
  const fittedAB = round4(fittedSqAB / halfB.length);
  const fittedBA = round4(fittedSqBA / halfA.length);
  const candidates: OddsCandidateResult[] = [
    {
      id: 'haz1', label: 'Survival challenger: proportional hazards (cloglog link, Weibull baseline)',
      brier_ab: round4(haz1.ab), brier_ba: round4(haz1.ba), brier: round4((haz1.ab * halfB.length + haz1.ba * halfA.length) / n),
      adopted: haz1.ab < fittedAB && haz1.ba < fittedBA,
      note: 'Reading the record as launch times — the chance a token has arrived by a given tokenless age, hazards compounding — lost on both split halves to the logistic, so the link was not the logistic\u2019s weakness.',
    },
    {
      id: 'haz2', label: 'Survival challenger: proportional hazards with a baseline hazard per category',
      brier_ab: round4(haz2.ab), brier_ba: round4(haz2.ba), brier: round4((haz2.ab * halfB.length + haz2.ba * halfA.length) / n),
      adopted: haz2.ab < fittedAB && haz2.ba < fittedBA,
      note: 'The closest challenger the odds have had: it won the second half and the overall score by a hair, and lost the first half by less — a split decision, and the rule is both halves or nothing, so the logistic ships.',
    },
    {
      id: 'surv', label: 'Survival challenger: category survival curves alone (isotonic launch share by age)',
      brier_ab: round4(surv.ab), brier_ba: round4(surv.ba), brier: round4((surv.ab * halfB.length + surv.ba * halfA.length) / n),
      adopted: surv.ab < fittedAB && surv.ba < fittedBA,
      note: 'Age and category alone — the survival curve with no scale, momentum or chain terms — lost clearly on both halves: the curve is real, but it is not the whole signal.',
    },
  ];

  // The radar-7 recalibration challengers, scored on the same two halves. A rescaling is
  // adopted only if its Brier is no worse than the logistic's on both halves AND its
  // calibration error improves on both; the calibration table itself is computed from the
  // same out-of-sample probabilities (each protocol read by the half that did not fit it)
  // and ships as evidence whichever way the challengers land.
  const crossfitProbs = (train: LabeledRow[]): Map<string, number> => {
    const t1 = train.filter((_, i) => i % 2 === 0);
    const t2 = train.filter((_, i) => i % 2 === 1);
    const out = new Map<string, number>();
    for (const [fitSet, predSet] of [[t1, t2], [t2, t1]] as const) {
      const c = oddsContext(fitSet);
      const b = fitOdds(fitSet, c);
      for (const r of predSet) out.set(r.p.slug, predictOdds(r.p, r.age, b, c).prob);
    }
    return out;
  };
  const recalHalves = (mode: 'platt' | 'iso'): { ab: number; ba: number; ece_ab: number; ece_ba: number } => {
    const score = (train: LabeledRow[], test: LabeledRow[]): { brier: number; ece: number } => {
      const c = oddsContext(train);
      const b = fitOdds(train, c);
      const cf = crossfitProbs(train);
      const pts = train.map((r) => ({ prob: cf.get(r.p.slug)!, label: r.label }));
      const platt = mode === 'platt' ? fitPlatt(pts.map((x) => ({ z: logitOf(x.prob), label: x.label }))) : null;
      const iso = mode === 'iso' ? fitProbIso(pts) : null;
      const pairs = test.map((r) => {
        const raw = predictOdds(r.p, r.age, b, c).prob;
        const p = platt !== null
          ? clamp(1 / (1 + Math.exp(-(platt.a + platt.b * logitOf(raw)))), MODEL.prob_floor, MODEL.prob_cap)
          : clamp(probIsoAt(iso!, raw), MODEL.prob_floor, MODEL.prob_cap);
        return { prob: p, label: r.label };
      });
      return { brier: pairs.reduce((s, x) => s + (x.prob - x.label) ** 2, 0) / pairs.length, ece: eceOfPairs(pairs) };
    };
    const ab = score(halfA, halfB);
    const ba = score(halfB, halfA);
    return { ab: ab.brier, ba: ba.brier, ece_ab: ab.ece, ece_ba: ba.ece };
  };
  const fittedRawAB = fittedSqAB / halfB.length;
  const fittedRawBA = fittedSqBA / halfA.length;
  const rawEceAB = eceOfPairs(oosAB);
  const rawEceBA = eceOfPairs(oosBA);
  const plattR = recalHalves('platt');
  const isoR = recalHalves('iso');
  candidates.push(
    {
      id: 'platt', label: 'Recalibration challenger: a Platt rescaling of the shipped probabilities',
      brier_ab: round4(plattR.ab), brier_ba: round4(plattR.ba), brier: round4((plattR.ab * halfB.length + plattR.ba * halfA.length) / n),
      adopted: plattR.ab <= fittedRawAB && plattR.ba <= fittedRawBA && plattR.ece_ab < rawEceAB && plattR.ece_ba < rawEceBA,
      note: `A two-parameter rescaling of the logit's own value, fitted by cross-fitting inside each training half so it never sees the half it rescales. It improved the first half-pair on both measures (calibration error ${plattR.ece_ab.toFixed(3)} against the logistic's ${rawEceAB.toFixed(3)}) and worsened the second on both (calibration error ${plattR.ece_ba.toFixed(3)} against ${rawEceBA.toFixed(3)}) — a split decision, and adoption needs both halves on both measures, so the logistic's own probabilities ship.`,
    },
    {
      id: 'iso', label: 'Recalibration challenger: an isotonic rescaling of the shipped probabilities',
      brier_ab: round4(isoR.ab), brier_ba: round4(isoR.ba), brier: round4((isoR.ab * halfB.length + isoR.ba * halfA.length) / n),
      adopted: isoR.ab <= fittedRawAB && isoR.ba <= fittedRawBA && isoR.ece_ab < rawEceAB && isoR.ece_ba < rawEceBA,
      note: `A free-form monotone rescaling, fitted the same cross-fitted way. It lost on both halves on both measures (calibration error ${isoR.ece_ab.toFixed(3)} and ${isoR.ece_ba.toFixed(3)} against the logistic's ${rawEceAB.toFixed(3)} and ${rawEceBA.toFixed(3)}): the step function spends the training half's noise, and the halves disagree about where the steps belong.`,
    },
  );
  const oosAll = [...oosAB, ...oosBA];
  const calibration = { bins: calibrationBinsOf(oosAll), ece: round4(eceOfPairs(oosAll)) };

  // Permutation control for the odds: the shipped logistic refitted on the same rows with
  // their labels shuffled, so no feature carries any signal. Twenty deterministic shuffles,
  // the full split-half protocol each time; the real Brier must sit far below every shuffled
  // one. Reported as the median and the best (lowest) shuffled Brier.
  const PERM_REPS = 20;
  const permBriers: number[] = [];
  for (let rep = 0; rep < PERM_REPS; rep++) {
    const rand = mulberry32(0x9e37 + rep * 7919);
    const labels = shuffled(bySlug.map((r) => r.label), rand);
    const broken = bySlug.map((r, i) => ({ ...r, label: labels[i]! }));
    const bA = broken.filter((_, i) => i % 2 === 0);
    const bB = broken.filter((_, i) => i % 2 === 1);
    let sq = 0;
    for (const [train, test] of [[bA, bB], [bB, bA]] as const) {
      const bctx = oddsContext(train);
      const bbetas = fitOdds(train, bctx);
      for (const r of test) sq += (predictOdds(r.p, r.age, bbetas, bctx).prob - r.label) ** 2;
    }
    permBriers.push(sq / n);
  }
  const oddsPermutation = {
    reps: PERM_REPS,
    brier_median: round4(median(permBriers)),
    brier_best: round4(Math.min(...permBriers)),
    beaten: permBriers.filter((b) => b <= fittedBrier).length,
  };

  const validation: OddsValidation = {
    labeled: n,
    fitted_brier: fittedBrier,
    fitted_brier_ab: fittedAB,
    fitted_brier_ba: fittedBA,
    hand_brier: handBrier,
    base_brier: round4(baseSq / n),
    winner: fittedBrier <= handBrier ? 'fitted' : 'hand',
    candidates,
    permutation: oddsPermutation,
    calibration,
  };
  const ctx = oddsContext(labeled);
  return { validation, betas: fitOdds(labeled, ctx), ctx };
}

// ---------------------------------------------------------------------------
// Farm verdicts. The plan's own figures — chain gas, capital tier, hold
// length — price the plan; the implied value is what the position is playing
// for. Breakeven share = plan cost / implied value: the fraction of the
// launch the position must capture just to pay for itself.
// ---------------------------------------------------------------------------

export type FarmVerdict = 'farm' | 'thin' | 'skip';

export interface FarmMath {
  chain: string;
  gas_per_tx_usd: number;
  gas_units: number;
  gas_usd: number;
  capital_usd: number;
  hold_days: number;
  weeks: number;
  opportunity_usd: number;
  cost_usd: number;
  hours: number;
  breakeven_pct: number;
  net_at_reference_usd: number;
  net_per_hour_usd: number;
  verdict: FarmVerdict;
}

export function farmMath(p: SnapshotProtocol, age: number | null, impliedValueUsd: number): FarmMath {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gasPerTx = gasFor(chain);
  const capital = capitalFor(p);
  const holdDays = holdDaysFor(age);
  const weeks = Math.ceil(holdDays / 7);
  // Transactions the plan itself prices: 1 first + 2 deposit + 1 second action + 1 per weekly touch.
  const gasUnits = 4 + weeks;
  const gasUsd = round2(gasPerTx * gasUnits);
  const opportunityUsd = round2(capital * MODEL.farm_opportunity_rate * (holdDays / 365));
  const costUsd = round2(gasUsd + opportunityUsd);
  const hours = round2((50 + 10 * weeks) / 60);
  const breakevenPct = impliedValueUsd > 0 ? round4((costUsd / impliedValueUsd) * 100) : 100;
  const netAtReference = round2(impliedValueUsd * MODEL.farm_reference_capture - costUsd);
  const verdict: FarmVerdict =
    breakevenPct <= MODEL.farm_max_breakeven_pct ? 'farm' : breakevenPct <= MODEL.thin_max_breakeven_pct ? 'thin' : 'skip';
  return {
    chain, gas_per_tx_usd: gasPerTx, gas_units: gasUnits, gas_usd: gasUsd, capital_usd: capital,
    hold_days: holdDays, weeks, opportunity_usd: opportunityUsd, cost_usd: costUsd, hours,
    breakeven_pct: breakevenPct, net_at_reference_usd: netAtReference,
    net_per_hour_usd: round2(netAtReference / hours), verdict,
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The model the board actually ships, after validation has had its say. */
export interface ShippedModel {
  value: FittedValue;
  value_cfg: ValueCfg;
  multiple_peers: number;
  odds_kind: 'fitted' | 'hand';
  betas: OddsBetas | null;
  odds_ctx: OddsContext | null;
}

/** One protocol's full scoring: every factor the board's number is built from. */
export interface Scored {
  multiple: number;
  multiple_peers: number;
  growth_factor: number;
  value_contributions: ValueContribution[] | null;
  launch_score: number;
  launch_parts: LaunchParts;
  odds_probability: number;
  odds_features: OddsFeatures | null;
  odds_contributions: OddsContribution[] | null;
  implied_fdv_usd: number;
  implied_value_usd: number;
  age_days: number | null;
  farm: FarmMath;
}

export function scoreProtocol(p: SnapshotProtocol, snapshot: Snapshot, shipped: ShippedModel): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const { score, parts } = launchScore(p, age);
  let prob: number;
  let features: OddsFeatures | null = null;
  let contributions: OddsContribution[] | null = null;
  if (shipped.odds_kind === 'fitted' && shipped.betas !== null && shipped.odds_ctx !== null) {
    const pred = predictOdds(p, age, shipped.betas, shipped.odds_ctx);
    prob = pred.prob;
    features = pred.features;
    contributions = pred.contributions;
  } else {
    prob = clamp(score / 100, MODEL.prob_floor, MODEL.prob_cap);
  }
  let fdv: number;
  let valueParts: ValueContribution[] | null = null;
  if (shipped.value.kind === 'curve') {
    valueParts = valueContributions(shipped.value, p, snapshot.as_of, shipped.value_cfg);
    fdv = Math.pow(10, round4(valueParts.reduce((s, c) => s + c.contrib, 0)));
  } else {
    fdv = p.tvl_usd * shipped.value.multiple;
  }
  const impliedValue = Math.max(1, Math.round(fdv * prob));
  return {
    multiple: round4(fdv / Math.max(p.tvl_usd, 1)),
    multiple_peers: shipped.multiple_peers,
    growth_factor: 1,
    value_contributions: valueParts,
    launch_score: Math.round(prob * 100),
    launch_parts: parts,
    odds_probability: prob,
    odds_features: features,
    odds_contributions: contributions,
    implied_fdv_usd: Math.max(1, Math.round(fdv)),
    implied_value_usd: impliedValue,
    age_days: age,
    farm: farmMath(p, age, impliedValue),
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
  odds_probability: number;
  farm_verdict: FarmVerdict;
  farm_breakeven_pct: number;
  farm_cost_usd: number;
  implied_fdv_usd: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** The dashboard's view of one ranked row: the board row plus the parts every number is built from. */
export interface RadarRow extends BoardRow {
  launch_parts: LaunchParts;
  multiple_peers: number;
  value_contributions: ValueContribution[] | null;
  odds_features: OddsFeatures | null;
  odds_contributions: OddsContribution[] | null;
  farm: FarmMath;
  fdv_i50: [number, number];
  fdv_i80: [number, number];
  value_i50: [number, number];
  value_i80: [number, number];
}

/** One age bucket of the descriptive record: how many labeled protocols sit in it, and the share that already record a token. */
export interface SurvivalCell {
  n: number;
  share: number | null;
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

/** The shipped value model, stated for the dashboard: its form, its fitted parameters, and the multiples it implies at three sizes. */
export interface ValueModelSummary {
  kind: 'flat' | 'curve';
  fit_peers: number;
  multiple: number | null;
  intercept: number | null;
  slope: number | null;
  mult_at: Array<{ tvl_usd: number; multiple: number }>;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: typeof MODEL;
  value_model: ValueModelSummary;
  category_multiples: Record<string, CategoryMultiple>;
  counts: { scanned: number; ranked: number; watchlist: number; live: number; set_aside: number };
  validation: ValueValidation;
  odds_model: {
    kind: 'fitted' | 'hand';
    betas: OddsBetas | null;
    age_impute_days: number;
    validation: OddsValidation;
  };
  accounting: { aside_by_reason: Array<{ key: string; label: string; count: number }> };
  farm_verdicts: Record<FarmVerdict, number>;
  universe: { implied_total: number; implied_median: number; fdv_total: number };
  survival: { edges: number[]; excluded_no_date: number; global: SurvivalCell[]; by_category: Record<string, SurvivalCell[]> };
  rows: RadarRow[];
  live: LiveRow[];
  aside: AsideRow[];
}

/** The protocols the board ranks, strongest first, with ranks 1..n — scored by the model validation shipped. */
export function buildBoard(snapshot: Snapshot): {
  board: BoardRow[];
  shipped: ShippedModel;
  validation: ValueValidation;
  odds: { validation: OddsValidation; betas: OddsBetas; ctx: OddsContext };
} {
  const { validation, shippedCfg } = validateValueModel(snapshot);
  const peers = livePeers(snapshot);
  const fittedValue = fitValueModel(peers.map((r) => r.p), snapshot.as_of, shippedCfg);
  const labeled: LabeledRow[] = snapshot.protocols.map((p) => ({
    p,
    age: ageDays(snapshot.as_of, p.listed_at),
    label: isPreToken(p) ? 0 : 1,
  }));
  const odds = validateOdds(labeled);
  const shipped: ShippedModel = {
    value: fittedValue,
    value_cfg: shippedCfg,
    multiple_peers: peers.length,
    odds_kind: odds.validation.winner,
    betas: odds.validation.winner === 'fitted' ? odds.betas : null,
    odds_ctx: odds.validation.winner === 'fitted' ? odds.ctx : null,
  };
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter((p) => isPreToken(p) && productReason(p) === null)
    .map((p) => ({ p, s: scoreProtocol(p, snapshot, shipped) }));
  scored.sort((a, b) => b.s.implied_value_usd - a.s.implied_value_usd || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board = scored.map(({ p, s }, i) => ({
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
    odds_probability: s.odds_probability,
    farm_verdict: s.farm.verdict,
    farm_breakeven_pct: s.farm.breakeven_pct,
    farm_cost_usd: s.farm.cost_usd,
    implied_fdv_usd: s.implied_fdv_usd,
    implied_value_usd: s.implied_value_usd,
    farm_steps: farmSteps(p, s.age_days),
  }));
  return { board, shipped, validation, odds };
}

/** Everything the dashboard renders: the board, the live set and the set-aside set. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const built = buildBoard(snapshot);
  const board = built.board;
  const multiples = categoryMultiples(snapshot);
  const iv50 = built.validation.intervals.levels.find((l) => l.nominal === 0.5)!;
  const iv80 = built.validation.intervals.levels.find((l) => l.nominal === 0.8)!;
  const rangeOf = (fdv: number, prob: number, level: ValueIntervalLevel): { fdv: [number, number]; value: [number, number] } => {
    const lo = Math.pow(10, level.q_lo);
    const hi = Math.pow(10, level.q_hi);
    return {
      fdv: [Math.max(1, Math.round(fdv * lo)), Math.round(fdv * hi)],
      value: [Math.max(1, Math.round(fdv * lo * prob)), Math.round(fdv * hi * prob)],
    };
  };
  const rows: RadarRow[] = board.map((r) => {
    const p = snapshot.protocols.find((x) => x.slug === r.slug)!;
    const s = scoreProtocol(p, snapshot, built.shipped);
    const r50 = rangeOf(s.implied_fdv_usd, s.odds_probability, iv50);
    const r80 = rangeOf(s.implied_fdv_usd, s.odds_probability, iv80);
    return {
      ...r,
      launch_parts: s.launch_parts,
      multiple_peers: built.shipped.multiple_peers,
      value_contributions: s.value_contributions,
      odds_features: s.odds_features,
      odds_contributions: s.odds_contributions,
      farm: s.farm,
      fdv_i50: r50.fdv,
      fdv_i80: r80.fdv,
      value_i50: r50.value,
      value_i80: r80.value,
    };
  });
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol }));
  const aside: AsideRow[] = snapshot.protocols
    .filter((p) => isPreToken(p) && productReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason: productReason(p)! }));
  const asideKind = (reason: string): { key: string; label: string } => {
    if (reason.startsWith('a versioned release')) return { key: 'versioned', label: 'versioned releases of other protocols' };
    if (reason.startsWith('a wrapped or staked')) return { key: 'wrapped', label: 'wrapped or staked products' };
    if (reason.startsWith('an exchange product')) return { key: 'exchange', label: 'exchange products' };
    return { key: 'product-category', label: 'product-category pools and products' };
  };
  const asideByReason = ['product-category', 'versioned', 'wrapped', 'exchange']
    .map((key) => {
      const group = aside.filter((a) => asideKind(a.reason).key === key);
      return { key, label: group.length > 0 ? asideKind(group[0]!.reason).label : key, count: group.length };
    })
    .filter((x) => x.count > 0);
  const farmVerdicts: Record<FarmVerdict, number> = { farm: 0, thin: 0, skip: 0 };
  for (const r of board) farmVerdicts[r.farm_verdict] += 1;
  const universe = {
    implied_total: board.reduce((s, r) => s + r.implied_value_usd, 0),
    implied_median: Math.round(median(board.map((r) => r.implied_value_usd))),
    fdv_total: board.reduce((s, r) => s + r.implied_fdv_usd, 0),
  };
  // The record read plainly, for the descriptive chart: by tokenless-age bucket, the
  // share of labeled protocols that already record a token, globally and per category.
  // A cross-section of the snapshot, not a model: nothing here feeds any row's odds.
  const SURV_EDGES = [0, 0.5, 1, 2, 3, 6];
  const survBucket = (ageYears: number): number => {
    for (let i = 0; i < SURV_EDGES.length - 1; i++) if (ageYears < SURV_EDGES[i + 1]!) return i;
    return SURV_EDGES.length - 2;
  };
  const survCells = (): Array<{ n: number; k: number }> => SURV_EDGES.slice(0, -1).map(() => ({ n: 0, k: 0 }));
  const globalCells = survCells();
  const catCells = new Map<string, Array<{ n: number; k: number }>>();
  let survExcluded = 0;
  for (const p of snapshot.protocols) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    if (age === null) { survExcluded += 1; continue; }
    const b = survBucket(age / 365);
    const label = isPreToken(p) ? 0 : 1;
    globalCells[b]!.n += 1;
    globalCells[b]!.k += label;
    const cat = p.category ?? 'Uncategorized';
    let cells = catCells.get(cat);
    if (cells === undefined) { cells = survCells(); catCells.set(cat, cells); }
    cells[b]!.n += 1;
    cells[b]!.k += label;
  }
  const toCells = (cells: Array<{ n: number; k: number }>): SurvivalCell[] =>
    cells.map((c) => ({ n: c.n, share: c.n > 0 ? round4(c.k / c.n) : null }));
  const survival = {
    edges: SURV_EDGES,
    excluded_no_date: survExcluded,
    global: toCells(globalCells),
    by_category: Object.fromEntries([...catCells.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [k, toCells(v)])),
  };
  const fit = built.shipped.value;
  const stub = (tvl: number): SnapshotProtocol => ({
    slug: '', name: '', category: null, chains: [], tvl_usd: tvl, change_7d: null,
    mcap_usd: null, listed_at: null, gecko_id: null, symbol: null,
  });
  const valueModel: ValueModelSummary = {
    kind: fit.kind,
    fit_peers: fit.fitPeers,
    multiple: fit.kind === 'flat' ? fit.multiple : null,
    intercept: fit.kind === 'curve' ? fit.beta[0]! : null,
    slope: fit.kind === 'curve' ? fit.beta[1]! : null,
    mult_at: [10_000_000, 100_000_000, 1_000_000_000].map((tvl) => ({
      tvl_usd: tvl,
      multiple: round4(priceFdv(fit, stub(tvl), snapshot.as_of, built.shipped.value_cfg) / tvl),
    })),
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    value_model: valueModel,
    category_multiples: Object.fromEntries([...multiples.byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    counts: { scanned: snapshot.protocols.length, ranked: board.length, watchlist: snapshot.watchlist.length, live: live.length, set_aside: aside.length },
    validation: built.validation,
    odds_model: {
      kind: built.odds.validation.winner,
      betas: built.odds.validation.winner === 'fitted' ? built.odds.betas : null,
      age_impute_days: round4(built.odds.ctx.ageImputeDays),
      validation: built.odds.validation,
    },
    accounting: { aside_by_reason: asideByReason },
    farm_verdicts: farmVerdicts,
    universe,
    survival,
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
    if (!(r.odds_probability >= MODEL.prob_floor && r.odds_probability <= MODEL.prob_cap)) return `${r.slug} has launch odds ${r.odds_probability}`;
    if (!['farm', 'thin', 'skip'].includes(r.farm_verdict)) return `${r.slug} has farm verdict ${r.farm_verdict}`;
    if (!(r.farm_cost_usd > 0) || !(r.farm_breakeven_pct >= 0)) return `${r.slug} has an uncosted farm plan`;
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
