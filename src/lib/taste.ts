import type { Painting, RawIndex } from './types';

export interface FeatureSpace {
  dims: number;
  rows: number;
  values: Float32Array;
}

export interface PositiveSignal {
  row: number;
  weight: number;
  time: number;
  age: number;
}

export interface NegativeSignal {
  row: number;
  strong: boolean;
  time?: number;
}

export interface FeedSignals {
  positives: PositiveSignal[];
  negatives: NegativeSignal[];
}

export interface FeedPick {
  row: number;
  seedRow: number | null;
}

export interface LogisticModel {
  w: Float32Array;
  b: number;
}

export function decodeFeatures(index: RawIndex, bytes: ArrayBuffer): FeatureSpace {
  const { dims, scale } = index;
  const raw = new Int8Array(bytes);
  const values = new Float32Array(raw.length);
  const unit = scale / 127;
  for (let k = 0; k < raw.length; k += 1) values[k] = raw[k] * unit;
  return { dims, rows: index.items.length, values };
}

export function cosine(space: FeatureSpace, a: number, b: number): number {
  const { dims, values } = space;
  let sum = 0;
  const ia = a * dims;
  const ib = b * dims;
  for (let d = 0; d < dims; d += 1) sum += values[ia + d] * values[ib + d];
  return sum;
}

export function fingerprint(bytes: ArrayBuffer): number {
  const raw = new Uint8Array(bytes);
  let hash = 0x811c9dc5;
  for (let k = 0; k < raw.length; k += 1) hash = Math.imul(hash ^ raw[k], 0x01000193);
  return hash >>> 0;
}

export function decodeLookalikes(
  space: FeatureSpace,
  embedBytes: ArrayBuffer,
  nearBytes: ArrayBuffer | null
): Uint16Array[] | null {
  if (!nearBytes || nearBytes.byteLength < 8 || nearBytes.byteLength % 4) return null;
  const [rows, print] = new Uint32Array(nearBytes, 0, 2);
  if (rows !== space.rows || print !== fingerprint(embedBytes)) return null;
  const pairs = new Uint16Array(nearBytes, 8);
  for (let i = 0; i < pairs.length; i += 1) {
    if (pairs[i] >= rows) return null;
  }
  const count = new Uint32Array(rows);
  for (let i = 0; i < pairs.length; i += 1) count[pairs[i]] += 1;
  const out = Array.from(count, n => new Uint16Array(n));
  const at = new Uint32Array(rows);
  for (let k = 0; k < pairs.length; k += 2) {
    const a = pairs[k];
    const b = pairs[k + 1];
    out[a][at[a]++] = b;
    out[b][at[b]++] = a;
  }
  return out;
}

// ── Swipe taste model (logistic regression + PU fallback) ────────────

export const SWIPE_TARGET_YES = 10;
const LEARN_MIN = 3;
const DECAY = 0.005;
const SPREAD_TOP = 600;
const SPREAD = 0.25;

export function trainLogistic(space: FeatureSpace, marked: [number, number][]): LogisticModel {
  const { dims, values } = space;
  const w = new Float32Array(dims);
  let b = 0;
  const rate = 2;
  for (let step = 0; step < 300; step += 1) {
    const gw = new Float32Array(dims);
    let gb = 0;
    for (const [row, y] of marked) {
      const at = row * dims;
      let z = b;
      for (let d = 0; d < dims; d += 1) z += w[d] * values[at + d];
      const err = 1 / (1 + Math.exp(-z)) - y;
      for (let d = 0; d < dims; d += 1) gw[d] += err * values[at + d];
      gb += err;
    }
    for (let d = 0; d < dims; d += 1) w[d] -= rate * (gw[d] / marked.length + DECAY * w[d]);
    b -= (rate * gb) / marked.length;
  }
  return { w, b };
}

export function scoreLogistic(space: FeatureSpace, model: LogisticModel, row: number): number {
  const { dims, values } = space;
  const at = row * dims;
  let z = model.b;
  for (let d = 0; d < dims; d += 1) z += model.w[d] * values[at + d];
  return z;
}

function laplaceCholesky(space: FeatureSpace, marked: [number, number][], model: LogisticModel): Float64Array {
  const { dims, values } = space;
  const n = dims + 1;
  const H = new Float64Array(n * n);
  const x = new Float64Array(n);
  x[dims] = 1;
  for (const [row] of marked) {
    for (let d = 0; d < dims; d += 1) x[d] = values[row * dims + d];
    const p = 1 / (1 + Math.exp(-scoreLogistic(space, model, row)));
    const s = p * (1 - p);
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j <= i; j += 1) H[i * n + j] += s * x[i] * x[j];
    }
  }
  const prior = marked.length * DECAY;
  for (let i = 0; i < n; i += 1) H[i * n + i] += prior;
  for (let j = 0; j < n; j += 1) {
    let sum = H[j * n + j];
    for (let k = 0; k < j; k += 1) sum -= H[j * n + k] ** 2;
    H[j * n + j] = Math.sqrt(Math.max(1e-12, sum));
    for (let i = j + 1; i < n; i += 1) {
      let t = H[i * n + j];
      for (let k = 0; k < j; k += 1) t -= H[i * n + k] * H[j * n + k];
      H[i * n + j] = t / H[j * n + j];
    }
  }
  return H;
}

function drawThompson(model: LogisticModel, L: Float64Array): LogisticModel {
  const dims = model.w.length;
  const n = dims + 1;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const u = Math.max(1e-12, 1 - Math.random());
    x[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    let t = x[i];
    for (let k = i + 1; k < n; k += 1) t -= L[k * n + i] * x[k];
    x[i] = t / L[i * n + i];
  }
  const w = new Float32Array(dims);
  for (let d = 0; d < dims; d += 1) w[d] = model.w[d] + x[d];
  return { w, b: model.b + x[dims] };
}

export interface SwipeScorer {
  hasModel: boolean;
  scoreRow: (row: number) => number;
  nextCard: (exclude: Set<number>) => number;
  rankedMatches: (exclude: Set<number>, limit?: number) => number[];
}

// Builds a unified swipe scorer that NEVER blocks users when they have < 3 left swipes:
// - With >= 3 likes and >= 3 passes: full logistic regression + Thompson sampling.
// - With >= 1 like and < 3 passes: positive-unlabeled cosine scoring (top-3 liked similarity
//   minus any passes), so results always unlock smoothly at 10 likes!
export function buildSwipeScorer(
  space: FeatureSpace,
  paintings: Painting[],
  yesRows: number[],
  noRows: number[]
): SwipeScorer {
  const sources = new Map<string, number[]>();
  paintings.forEach((p, row) => {
    const source = p.file.startsWith('eu-') ? p.museum : p.file.split('-')[0];
    let list = sources.get(source);
    if (!list) {
      list = [];
      sources.set(source, list);
    }
    list.push(row);
  });
  const bySource = [...sources.values()];
  const weights = bySource.map(rows => Math.sqrt(rows.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  function randomUnseen(exclude: Set<number>): number {
    for (let tries = 0; tries < 1200; tries += 1) {
      let left = Math.random() * totalWeight;
      let bucket = bySource[bySource.length - 1];
      for (let k = 0; k < bySource.length; k += 1) {
        left -= weights[k];
        if (left < 0) {
          bucket = bySource[k];
          break;
        }
      }
      const row = bucket[Math.floor(Math.random() * bucket.length)];
      if (!exclude.has(row)) return row;
    }
    for (let row = 0; row < space.rows; row += 1) {
      if (!exclude.has(row)) return row;
    }
    return -1;
  }

  const useLogistic = yesRows.length >= LEARN_MIN && noRows.length >= LEARN_MIN;
  let model: LogisticModel | null = null;
  let chol: Float64Array | null = null;

  if (useLogistic) {
    const marked: [number, number][] = [
      ...yesRows.map(r => [r, 1] as [number, number]),
      ...noRows.map(r => [r, 0] as [number, number])
    ];
    model = trainLogistic(space, marked);
    chol = laplaceCholesky(space, marked, model);
  }

  function scoreRow(row: number): number {
    if (model) {
      return 1 / (1 + Math.exp(-scoreLogistic(space, model, row)));
    }
    if (yesRows.length === 0) return 0;
    const top = [-1, -1, -1];
    for (const y of yesRows) {
      const s = cosine(space, y, row);
      if (s > top[2]) {
        top[2] = s;
        top.sort((a, b) => b - a);
      }
    }
    const valid = top.filter(v => v > -1);
    const pos = valid.reduce((a, b) => a + b, 0) / valid.length;
    let neg = 0;
    for (const n of noRows) {
      const s = cosine(space, n, row);
      if (s > 0.55) neg = Math.max(neg, (s - 0.55) * 1.4);
    }
    return Math.max(0, Math.min(1, (pos + 1) / 2 - neg));
  }

  function nextCard(exclude: Set<number>): number {
    if (model && chol) {
      const sampled = drawThompson(model, chol);
      let bestRow = -1;
      let bestScore = -Infinity;
      for (let row = 0; row < space.rows; row += 1) {
        if (exclude.has(row)) continue;
        const s = scoreLogistic(space, sampled, row);
        if (s > bestScore) {
          bestScore = s;
          bestRow = row;
        }
      }
      if (bestRow >= 0) return bestRow;
    }
    // Before logistic regression kicks in, mix random exploration with an occasional
    // medium-distance neighbor once they have >= 3 likes so the deck feels responsive.
    if (yesRows.length >= 3 && Math.random() < 0.35) {
      const seed = yesRows[Math.floor(Math.random() * yesRows.length)];
      let pick = -1;
      let best = -Infinity;
      for (let tries = 0; tries < 80; tries += 1) {
        const candidate = randomUnseen(exclude);
        if (candidate < 0) break;
        const sim = cosine(space, seed, candidate);
        if (sim > 0.35 && sim < 0.78 && sim > best) {
          best = sim;
          pick = candidate;
        }
      }
      if (pick >= 0) return pick;
    }
    return randomUnseen(exclude);
  }

  function rankedMatches(exclude: Set<number>, limit = 240): number[] {
    const scored: [number, number][] = [];
    for (let row = 0; row < space.rows; row += 1) {
      if (!exclude.has(row)) scored.push([scoreRow(row), row]);
    }
    scored.sort((a, b) => b[0] - a[0]);

    // Spread out the top picks so 15 near-identical still lifes don't dominate the top.
    const head = scored.slice(0, Math.min(SPREAD_TOP, scored.length));
    const nearest = new Float32Array(head.length);
    const taken = new Uint8Array(head.length);
    const out: number[] = [];
    const takeCount = Math.min(limit, head.length);
    for (let n = 0; n < takeCount; n += 1) {
      let pick = -1;
      let top = -Infinity;
      for (let k = 0; k < head.length; k += 1) {
        if (taken[k]) continue;
        const value = head[k][0] - SPREAD * nearest[k];
        if (value > top) {
          top = value;
          pick = k;
        }
      }
      if (pick < 0) break;
      taken[pick] = 1;
      out.push(head[pick][1]);
      for (let k = 0; k < head.length; k += 1) {
        if (!taken[k]) {
          nearest[k] = Math.max(nearest[k], cosine(space, head[k][1], head[pick][1]));
        }
      }
    }
    return out;
  }

  return {
    hasModel: useLogistic || yesRows.length >= SWIPE_TARGET_YES,
    scoreRow,
    nextCard,
    rankedMatches
  };
}

// ── Explore wall taste engine (with anti-flower-trap diversity) ──────

const NEAR = 60;
const FAR: [number, number] = [30, 250];
const EXPLORE_FAR = 0.14;
const LOOKALIKE = 0.72;
const SWIPE_LOOKALIKE = 0.85;
const TWIN = 0.88;
const CROWD_START = 0.56; // Lowered from 0.80 so 10 flower bouquets cannot stack together.
const CROWD_WEIGHT = 1.25;
const CLUSTER_LINK = 0.62; // Two saves above this count as the same visual cluster.
const SCREEN_WINDOW = 16;
const FRESH = 10;
const MEMORY = 40;
const LINK = 0.15;
const CUT = 0.35;
const PUSH = 2;
const DEEP = 0.5;
const MUTED = 0.1;

export function countDistinctClusters(space: FeatureSpace, rows: number[]): number {
  const centers: number[] = [];
  for (const r of rows) {
    const joins = centers.some(c => cosine(space, c, r) >= CLUSTER_LINK);
    if (!joins) centers.push(r);
  }
  return centers.length;
}

// Adaptive exploration ratio:
// When a visitor only has 1 narrow cluster (e.g., liked 2 flowers), half the feed
// stays fresh & diverse so they can discover other subjects without clicking ×.
// As their saves span 3+ clusters, the wall tightens naturally to their full taste.
export function adaptiveProbeRatio(clusterCount: number): number {
  if (clusterCount <= 0) return 1;
  if (clusterCount === 1) return 0.5;
  if (clusterCount === 2) return 0.28;
  return 0.1;
}

export interface TasteEngine {
  feed: (
    signals: FeedSignals,
    taken: Set<number>,
    screen: number[],
    count: number,
    fatigue?: Map<number, number>,
    swipeScorer?: SwipeScorer | null
  ) => FeedPick[];
  similar: (seed: number, signals: FeedSignals) => (taken: Set<number>, screen: number[], count: number) => number[];
  ideas: (members: number[]) => (taken: Set<number>, screen: number[], count: number) => number[];
  similarToGroup: (members: number[], exclude: Set<number>, count: number) => number[];
}

export function createTasteEngine(
  space: FeatureSpace,
  paintings: Painting[],
  alike: Uint16Array[] | null
): TasteEngine {
  const rows = space.rows;
  const sims = new Map<number, Float32Array>();
  const orders = new Map<number, number[]>();

  function simsOf(row: number): Float32Array {
    let out = sims.get(row);
    if (!out) {
      out = new Float32Array(rows);
      for (let other = 0; other < rows; other += 1) out[other] = cosine(space, row, other);
      sims.set(row, out);
    }
    return out;
  }

  function orderOf(row: number): number[] {
    let out = orders.get(row);
    if (!out) {
      const by = simsOf(row);
      out = Array.from({ length: rows }, (_, k) => k).sort((a, b) => by[b] - by[a]);
      out.shift();
      orders.set(row, out);
    }
    return out;
  }

  const foundLookalikes = new Map<number, number[]>();
  function lookalikesOf(row: number): ArrayLike<number> {
    if (alike) return alike[row];
    let out = foundLookalikes.get(row);
    if (!out) {
      out = [];
      for (let other = 0; other < rows; other += 1) {
        if (other !== row && cosine(space, row, other) > LOOKALIKE) out.push(other);
      }
      foundLookalikes.set(row, out);
    }
    return out;
  }

  function fitOf(row: number, kept: PositiveSignal[]): number {
    const top = [-1, -1, -1];
    for (const { row: p } of kept) {
      const s = simsOf(p)[row];
      if (s > top[2]) {
        top[2] = s;
        top.sort((a, b) => b - a);
      }
    }
    const valid = top.filter(s => s > -1);
    return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : 0;
  }

  const againstBy = new WeakMap<FeedSignals, Float32Array>();
  function againstOf(row: number, signals: FeedSignals): number {
    let out = againstBy.get(signals);
    if (!out) {
      out = new Float32Array(rows);
      for (const { row: n, strong } of signals.negatives) {
        const cut = strong ? LOOKALIKE : SWIPE_LOOKALIKE;
        const list = lookalikesOf(n);
        const candidates = [n];
        for (let i = 0; i < list.length; i += 1) candidates.push(list[i]);
        for (const other of candidates) {
          const s = cosine(space, n, other) - cut;
          if (s > out[other]) out[other] = s;
        }
      }
      againstBy.set(signals, out);
    }
    return out[row] * 2;
  }

  const themesBy = new WeakMap<FeedSignals, { members: number[]; time: number }[]>();
  function themesOf(signals: FeedSignals) {
    let out = themesBy.get(signals);
    if (out) return out;
    out = [];
    const negatives = signals.negatives.filter(n => n.strong).slice(0, MEMORY);
    const crossed = negatives.map(n => n.row);
    const timeOf = new Map(negatives.map(n => [n.row, n.time ?? 0]));
    const seen = new Set<string>();
    for (const row of crossed) {
      const near = simsOf(row);
      const members = crossed.filter(other => other === row || near[other] > LINK).sort((a, b) => a - b);
      const key = members.join(',');
      if (members.length < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push({ members, time: Math.max(...members.map(m => timeOf.get(m) ?? 0)) });
    }
    themesBy.set(signals, out);
    return out;
  }

  function themeOf(row: number, signals: FeedSignals, after = -Infinity): number {
    let most = -1;
    for (const { members, time } of themesOf(signals)) {
      if (time <= after) continue;
      let sum = 0;
      for (const other of members) sum += simsOf(other)[row];
      most = Math.max(most, sum / members.length);
    }
    return most;
  }

  const pushOf = (row: number, signals: FeedSignals) => PUSH * Math.max(0, themeOf(row, signals) - CUT);

  function crowdOf(row: number, screen: number[]): number {
    let most = -1;
    for (const other of screen) most = Math.max(most, cosine(space, row, other));
    return most;
  }

  const ours: number[] = [];
  const theirs: number[] = [];
  paintings.forEach((p, row) => (p.file.startsWith('ts-') ? ours : theirs).push(row));

  // Pick a fresh diverse painting that isn't too close to the current screen or existing narrow saves.
  function pickProbe(
    signals: FeedSignals,
    kept: PositiveSignal[],
    taken: Set<number>,
    screen: number[]
  ): number {
    for (let tries = 0; tries < 60; tries += 1) {
      const useOurs = ours.length > 0 && Math.random() < 0.6;
      const pool = useOurs ? ours : theirs;
      const row = pool[Math.floor(Math.random() * pool.length)];
      if (taken.has(row)) continue;
      if (againstOf(row, signals) > 0 || pushOf(row, signals) > 0) continue;
      if (crowdOf(row, screen) > 0.62) continue;
      // Avoid picking yet another copy of the user's only cluster when probing!
      if (kept.length > 0) {
        let maxSim = -1;
        for (const k of kept) maxSim = Math.max(maxSim, simsOf(k.row)[row]);
        if (maxSim > 0.56) continue;
      }
      return row;
    }
    return -1;
  }

  function pickSeed(
    kept: PositiveSignal[],
    used: Map<number, number>,
    fatigue?: Map<number, number>
  ): PositiveSignal {
    const weights = kept.map(({ row, weight, age }) => {
      const ignored = fatigue?.get(row) ?? 0;
      // Soft session cooldown: scrolling past neighbors without clicking cools this seed
      // down up to 5x without permanently hiding the genre.
      const fatigueFactor = 1 / Math.min(5, 1 + 0.35 * ignored);
      return weight * (1 + FRESH * Math.exp(-age / 5)) * 0.5 ** (used.get(row) ?? 0) * fatigueFactor;
    });
    let left = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let k = 0; k < kept.length; k += 1) {
      left -= weights[k];
      if (left < 0) return kept[k];
    }
    return kept[kept.length - 1];
  }

  function bestNear(
    seed: number,
    [from, to]: [number, number],
    signals: FeedSignals,
    kept: PositiveSignal[],
    taken: Set<number>,
    screen: number[],
    far: boolean,
    swipeScorer?: SwipeScorer | null
  ): number {
    const order = orderOf(seed);
    const near = simsOf(seed);
    const scored: [number, number][] = [];
    const start = far ? from + Math.floor(Math.random() * Math.max(1, to - from - 24)) : from;
    for (let k = start; k < Math.min(to, order.length) && scored.length < 18; k += 1) {
      const row = order[k];
      if (taken.has(row) || near[row] > 0.96) continue;
      const crowd = crowdOf(row, screen);
      if (crowd > TWIN) continue;
      const lean = far ? 0.3 : 0.55;
      const swipeBoost = swipeScorer?.hasModel ? (swipeScorer.scoreRow(row) - 0.5) * 0.45 : 0;
      const value =
        lean * near[row] +
        (1 - lean) * fitOf(row, kept) +
        swipeBoost -
        CROWD_WEIGHT * Math.max(0, crowd - CROWD_START) -
        againstOf(row, signals) -
        pushOf(row, signals);
      scored.push([value, row]);
    }
    if (!scored.length) return -1;
    scored.sort((a, b) => b[0] - a[0]);
    return scored[scored.length > 1 && Math.random() < 0.3 ? 1 : 0][1];
  }

  function cold(signals: FeedSignals, taken: Set<number>, screen: number[], count: number): FeedPick[] {
    const out: FeedPick[] = [];
    for (let tries = 0; out.length < count && tries < count * 50; tries += 1) {
      const pool = (out.length + 1) % 3 === 0 || !ours.some(r => !taken.has(r)) ? theirs : ours;
      const row = pool[Math.floor(Math.random() * pool.length)];
      if (taken.has(row) || crowdOf(row, screen) > 0.65 || Math.random() < pushOf(row, signals)) continue;
      out.push({ row, seedRow: null });
      taken.add(row);
      screen.push(row);
      if (screen.length > SCREEN_WINDOW) screen.shift();
    }
    return out;
  }

  function feed(
    signals: FeedSignals,
    taken: Set<number>,
    screen: number[],
    count: number,
    fatigue?: Map<number, number>,
    swipeScorer?: SwipeScorer | null
  ): FeedPick[] {
    const kept = signals.positives
      .slice(0, MEMORY)
      .map(each => (themeOf(each.row, signals, each.time) > DEEP ? { ...each, weight: each.weight * MUTED } : each));

    if (!kept.length) return cold(signals, taken, screen, count);

    const clusters = countDistinctClusters(
      space,
      kept.map(k => k.row)
    );
    const probeRatio = adaptiveProbeRatio(clusters);
    const probeSlots = new Set<number>();
    const desiredProbes = Math.round(count * probeRatio);
    // Spread probes evenly across the batch (never slot 0 so the wall opens with the user's taste).
    if (desiredProbes > 0) {
      const stride = Math.max(1, Math.floor(count / desiredProbes));
      for (let i = 0; i < desiredProbes; i += 1) {
        const pos = Math.min(count - 1, 1 + i * stride);
        probeSlots.add(pos);
      }
    }

    const used = new Map<number, number>();
    const out: FeedPick[] = [];

    for (let slot = 0; slot < count; slot += 1) {
      if (probeSlots.has(slot)) {
        const probeRow = pickProbe(signals, kept, taken, screen);
        if (probeRow >= 0) {
          out.push({ row: probeRow, seedRow: null });
          taken.add(probeRow);
          screen.push(probeRow);
          if (screen.length > SCREEN_WINDOW) screen.shift();
          continue;
        }
      }

      const far = Math.random() < EXPLORE_FAR;
      const seed = pickSeed(kept, used, fatigue);
      used.set(seed.row, (used.get(seed.row) ?? 0) + 1);
      const row = bestNear(seed.row, far ? FAR : [0, NEAR], signals, kept, taken, screen, far, swipeScorer);
      if (row < 0) continue;
      out.push({ row, seedRow: seed.row });
      taken.add(row);
      screen.push(row);
      if (screen.length > SCREEN_WINDOW) screen.shift();
    }

    // Backfill if neighbors ran dry.
    while (out.length < count) {
      const probeRow = pickProbe(signals, [], taken, screen);
      if (probeRow < 0) break;
      out.push({ row: probeRow, seedRow: null });
      taken.add(probeRow);
      screen.push(probeRow);
      if (screen.length > SCREEN_WINDOW) screen.shift();
    }

    return out;
  }

  function spread(order: number[], taken: Set<number>, screen: number[], count: number, at = { k: 0 }): number[] {
    const out: number[] = [];
    for (; at.k < order.length && out.length < count; at.k += 1) {
      const row = order[at.k];
      if (taken.has(row) || crowdOf(row, screen) > TWIN) continue;
      out.push(row);
      taken.add(row);
      screen.push(row);
      if (screen.length > SCREEN_WINDOW) screen.shift();
    }
    return out;
  }

  function stream(order: number[]) {
    const at = { k: 0 };
    return (taken: Set<number>, screen: number[], count: number) => spread(order, taken, screen, count, at);
  }

  function similar(seed: number, signals: FeedSignals) {
    const near = simsOf(seed);
    const kept = signals.positives.slice(0, MEMORY);
    const head = orderOf(seed)
      .slice(0, 400)
      .filter(row => near[row] <= 0.97)
      .map(row => [near[row] + (kept.length ? 0.1 * fitOf(row, kept) : 0) - againstOf(row, signals), row] as [number, number])
      .sort((a, b) => b[0] - a[0])
      .map(([, row]) => row);
    return stream([...head, ...orderOf(seed).slice(400)]);
  }

  function ideas(members: number[]) {
    const kept = members.slice(0, MEMORY);
    const place = new Float32Array(rows).fill(rows);
    const close = new Float32Array(rows);
    for (const row of kept) {
      orderOf(row).forEach((other, k) => {
        if (k < place[other]) place[other] = k;
      });
      const by = simsOf(row);
      for (let other = 0; other < rows; other += 1) close[other] += by[other] / kept.length;
    }
    const value = Array.from(place, (k, other) => close[other] - Math.log(1 + k));
    const order = Array.from({ length: rows }, (_, k) => k).sort((a, b) => value[b] - value[a]);
    return stream(order);
  }

  function similarToGroup(members: number[], exclude: Set<number>, count: number): number[] {
    if (!members.length) return [];
    const next = ideas(members);
    const taken = new Set([...exclude, ...members]);
    return next(taken, [], count);
  }

  return { feed, similar, ideas, similarToGroup };
}
