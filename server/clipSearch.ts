import fs from 'node:fs';
import path from 'node:path';
import { AutoTokenizer, env, type PreTrainedTokenizer } from '@huggingface/transformers';
import * as ort from 'onnxruntime-node';

const DIMS = 512;
const MAX_CACHE = 400;
const CACHE_TOP_ROWS = 400;
const MAX_CONCURRENT = 2;
const TOKENIZER_ID = 'laion/CLIP-ViT-B-16-laion2B-s34B-b88K';

export interface ClipHit {
  row: number;
  score: number;
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s ? -Infinity : Infinity;
  return (s ? -1 : 1) * 2 ** (e - 15) * (1 + f / 1024);
}

export interface ClipSearchOptions {
  embedsPath: string;
  fallbackEmbedsPath?: string;
  modelPath: string;
  cacheDir?: string;
  getExpectedRows: () => number;
}

export class ClipVisualSearch {
  private embeds: Float32Array | null = null;
  private loadedPath = '';
  private embedsMtime = 0;
  private rows = 0;
  private sessionPromise: Promise<ort.InferenceSession> | null = null;
  private tokenizerPromise: Promise<PreTrainedTokenizer> | null = null;
  private vecCache = new Map<string, Float32Array>();
  private vecInFlight = new Map<string, Promise<Float32Array>>();
  private cache = new Map<string, ClipHit[]>();
  private inFlight = new Map<string, Promise<ClipHit[]>>();
  private active = 0;
  private waitQueue: (() => void)[] = [];

  constructor(private readonly options: ClipSearchOptions) {
    if (options.cacheDir) {
      fs.mkdirSync(options.cacheDir, { recursive: true });
      env.cacheDir = options.cacheDir;
    }
  }

  private activeEmbedsPath(): string | null {
    const expected = this.options.getExpectedRows();
    const candidates = [this.options.embedsPath, this.options.fallbackEmbedsPath].filter(
      (p): p is string => Boolean(p)
    );
    let firstExisting: string | null = null;
    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) continue;
      if (!firstExisting) firstExisting = candidate;
      if (expected <= 0) return candidate;
      try {
        const rows = Math.floor(fs.statSync(candidate).size / (DIMS * 2));
        if (rows === expected) return candidate;
      } catch {
        continue;
      }
    }
    return firstExisting;
  }

  get available(): boolean {
    const embedsPath = this.activeEmbedsPath();
    if (!embedsPath || !fs.existsSync(this.options.modelPath)) return false;
    try {
      const stat = fs.statSync(embedsPath);
      const rows = Math.floor(stat.size / (DIMS * 2));
      const expected = this.options.getExpectedRows();
      return rows > 0 && (expected <= 0 || rows === expected);
    } catch {
      return false;
    }
  }

  private ensureEmbeds(): { embeds: Float32Array; rows: number } {
    const embedsPath = this.activeEmbedsPath();
    if (!embedsPath) throw new Error('embeds512.bin not found');
    const stat = fs.statSync(embedsPath);
    if (this.embeds && embedsPath === this.loadedPath && stat.mtimeMs === this.embedsMtime) {
      return { embeds: this.embeds, rows: this.rows };
    }
    const raw = fs.readFileSync(embedsPath);
    const f16 = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
    const rows = Math.floor(f16.length / DIMS);
    const expected = this.options.getExpectedRows();
    if (expected > 0 && rows !== expected) {
      throw new Error(`embeds512 row mismatch: expected ${expected}, got ${rows}`);
    }
    const floats = new Float32Array(f16.length);
    for (let i = 0; i < f16.length; i += 1) floats[i] = halfToFloat(f16[i]);
    this.rows = rows;
    this.embeds = floats;
    this.loadedPath = embedsPath;
    this.embedsMtime = stat.mtimeMs;
    this.cache.clear();
    this.inFlight.clear();
    return { embeds: floats, rows };
  }

  private getSession(): Promise<ort.InferenceSession> {
    if (!this.sessionPromise) {
      this.sessionPromise = ort.InferenceSession.create(path.resolve(this.options.modelPath), {
        executionProviders: ['cpu']
      }).catch(err => {
        this.sessionPromise = null;
        throw err;
      });
    }
    return this.sessionPromise;
  }

  private getTokenizer(): Promise<PreTrainedTokenizer> {
    if (!this.tokenizerPromise) {
      this.tokenizerPromise = AutoTokenizer.from_pretrained(TOKENIZER_ID).catch(err => {
        this.tokenizerPromise = null;
        throw err;
      });
    }
    return this.tokenizerPromise;
  }

  private async runWithSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= MAX_CONCURRENT) {
      await new Promise<void>(resolve => this.waitQueue.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  isCached(rawQuery: string): boolean {
    const query = rawQuery.trim().slice(0, 160).toLowerCase();
    return query.length > 0 && (this.cache.has(query) || this.vecCache.has(query));
  }

  private async getQueryVector(query: string, cacheKey: string): Promise<Float32Array> {
    const cached = this.vecCache.get(cacheKey);
    if (cached) return cached;

    let pending = this.vecInFlight.get(cacheKey);
    if (!pending) {
      pending = this.runWithSlot(() => this.encodeQuery(query, cacheKey)).finally(() => {
        this.vecInFlight.delete(cacheKey);
      });
      this.vecInFlight.set(cacheKey, pending);
    }
    return pending;
  }

  private async encodeQuery(query: string, cacheKey: string): Promise<Float32Array> {
    const [tokenizer, session] = await Promise.all([this.getTokenizer(), this.getSession()]);

    // Light art-domain prompt blend works reliably across subjects, colors, and moods.
    const prompts = [query, `a painting of ${query}`];
    const encoded = tokenizer(prompts, { padding: 'max_length', max_length: 77, truncation: true });
    const rawIds = encoded.input_ids.data as BigInt64Array | Int32Array | number[];
    const ids = rawIds instanceof BigInt64Array ? rawIds : BigInt64Array.from(rawIds, x => BigInt(x));
    const tensor = new ort.Tensor('int64', ids, [prompts.length, 77]);

    const output = await session.run({ text: tensor });
    const outData = output.text_embeddings.data as Float32Array;

    const vec = new Float32Array(DIMS);
    for (let p = 0; p < prompts.length; p += 1) {
      let norm = 0;
      const offset = p * DIMS;
      for (let d = 0; d < DIMS; d += 1) norm += outData[offset + d] ** 2;
      norm = Math.sqrt(norm) || 1;
      for (let d = 0; d < DIMS; d += 1) vec[d] += outData[offset + d] / norm;
    }
    let vecNorm = 0;
    for (let d = 0; d < DIMS; d += 1) vecNorm += vec[d] ** 2;
    vecNorm = Math.sqrt(vecNorm) || 1;
    for (let d = 0; d < DIMS; d += 1) vec[d] /= vecNorm;

    if (this.vecCache.size >= MAX_CACHE) {
      const oldest = this.vecCache.keys().next().value;
      if (oldest) this.vecCache.delete(oldest);
    }
    this.vecCache.set(cacheKey, vec);
    return vec;
  }

  async searchScoredRows(rawQuery: string, candidateRows: readonly number[], limit = 200): Promise<ClipHit[]> {
    if (!this.available || candidateRows.length === 0) return [];
    const query = rawQuery.trim().slice(0, 160);
    if (!query) return [];

    // Encode query first, then snapshot embeds synchronously so a hot-reload during ONNX
    // inference cannot mix stale embeds with an updated row count.
    const vec = await this.getQueryVector(query, query.toLowerCase());
    const { embeds, rows } = this.ensureEmbeds();
    const scored: ClipHit[] = [];
    for (const row of candidateRows) {
      if (row < 0 || row >= rows) continue;
      let dot = 0;
      const off = row * DIMS;
      for (let d = 0; d < DIMS; d += 1) dot += vec[d] * embeds[off + d];
      scored.push({ row, score: dot });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  async searchScored(rawQuery: string, limit = 120): Promise<ClipHit[]> {
    if (!this.available) return [];
    const query = rawQuery.trim().slice(0, 160);
    if (!query) return [];

    // Ensure hot-reloaded embeds512.bin invalidates cached row hits and in-flight entries before lookup.
    this.ensureEmbeds();

    const cacheKey = query.toLowerCase();
    const cached = this.cache.get(cacheKey);
    if (cached) return cached.slice(0, limit);

    let pending = this.inFlight.get(cacheKey);
    if (!pending) {
      const promise = this.compute(query, cacheKey).finally(() => {
        if (this.inFlight.get(cacheKey) === promise) {
          this.inFlight.delete(cacheKey);
        }
      });
      pending = promise;
      this.inFlight.set(cacheKey, promise);
    }

    const topHits = await pending;
    return topHits.slice(0, limit);
  }

  async search(rawQuery: string, limit = 120): Promise<number[]> {
    const hits = await this.searchScored(rawQuery, limit);
    return hits.map(h => h.row);
  }

  private async compute(query: string, cacheKey: string): Promise<ClipHit[]> {
    // Encode query first, then snapshot embeds and write cache synchronously with no await in between.
    const vec = await this.getQueryVector(query, cacheKey);
    const { embeds, rows } = this.ensureEmbeds();

    const scored: [number, number][] = new Array(rows);
    for (let row = 0; row < rows; row += 1) {
      let dot = 0;
      const off = row * DIMS;
      for (let d = 0; d < DIMS; d += 1) dot += vec[d] * embeds[off + d];
      scored[row] = [dot, row];
    }
    scored.sort((a, b) => b[0] - a[0]);

    const topHits: ClipHit[] = scored.slice(0, CACHE_TOP_ROWS).map(([score, row]) => ({ row, score }));
    if (this.cache.size >= MAX_CACHE) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(cacheKey, topHits);
    return topHits;
  }
}
