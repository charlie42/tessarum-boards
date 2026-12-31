import express, { type RequestHandler, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { ClipVisualSearch } from './clipSearch.js';
import type { CountBucket, PaintingAbout, PaintingMeta, PaintingPool } from './pool.js';
import { findStyle, styleOf } from './shared/styles.js';
import { foldText } from './shared/text.js';

export type Orientation = 'portrait' | 'landscape' | 'square';
export type SearchMode = 'hybrid' | 'visual' | 'text';
export type LicenseFilter = 'all' | 'public-domain' | 'cc0';
export type MatchSource = 'visual' | 'text' | 'hybrid' | 'artist' | 'style' | 'filter' | 'similar';

export interface PaintingLicense {
  status: 'public-domain' | 'cc-by';
  code: string;
  attributionRequired: boolean;
  note: string;
}

export interface PublicPainting {
  id: string;
  title: string;
  artist: string;
  date: string;
  year: number | null;
  museum: string;
  style: string | null;
  medium: string | null;
  width: number;
  height: number;
  aspectRatio: number;
  orientation: Orientation;
  license: PaintingLicense;
  urls: {
    image: string;
    thumb: string;
    page: string;
    source: string | null;
    hd?: string;
    wide?: string;
    full?: string;
  };
  score?: number;
  match?: MatchSource;
  about?: PaintingAbout | null;
}

export interface SearchFilters {
  orientation?: Orientation;
  minAspect?: number;
  maxAspect?: number;
  minWidth?: number;
  minHeight?: number;
  style?: string;
  museum?: string;
  artist?: string;
  medium?: string;
  license?: LicenseFilter;
  yearFrom?: number;
  yearTo?: number;
  hasAbout?: boolean;
  hasHd?: boolean;
}

export interface PublicSearchParams extends SearchFilters {
  q?: string;
  mode?: SearchMode;
  minScore?: number;
  limit?: number;
  offset?: number;
  includeAbout?: boolean;
}

export interface PublicSearchResponse {
  query: string;
  modeRequested: SearchMode;
  modeUsed: SearchMode | 'filter';
  visualAvailable: boolean;
  filters: Record<string, string | number | boolean>;
  matchedArtists: { name: string; count: number }[];
  matchedStyle: string | null;
  count: number;
  offset: number;
  limit: number;
  total: number;
  results: PublicPainting[];
}

export interface PublicPaintingDetail {
  painting: PublicPainting;
  similar: PublicPainting[];
}

export interface PublicCollectionsSummary {
  totalPaintings: number;
  visualSearchAvailable: boolean;
  licenses: {
    cc0: number;
    publicDomain: number;
    ccBy: number;
  };
  curatedBoards: {
    slug: string;
    name: string;
    subtitle: string;
    count: number;
    url: string;
  }[];
  styles: CountBucket[];
  museums: CountBucket[];
}

const CC_BY_RE = /\bCC[\s-]*BY(?:[\s-]*SA)?(?:\s*(\d+(?:\.\d+)?))?\b/i;
const YEAR_RE = /(?<!\d)(1\d{3}|20\d{2})(?!\d)/;

const CC0_HOSTS: Record<string, string> = {
  'clevelandart.org': 'Cleveland Museum of Art Open Access (CC0)',
  'open.smk.dk': 'SMK (National Gallery of Denmark) Open Data (CC0)',
  'www.nga.gov': 'National Gallery of Art Open Access (CC0)',
  'hdl.handle.net': 'Rijksmuseum Open Data (CC0)'
};

const PDM_HOSTS: Record<string, string> = {
  'www.webumenia.sk': 'Slovak National Gallery / Web umenia (Public Domain Mark)',
  'www.europeana.eu': 'Mauritshuis via Europeana (Public Domain Mark)'
};

export function inferLicense(meta: Pick<PaintingMeta, 'museum' | 'page'>): PaintingLicense {
  const ccMatch = CC_BY_RE.exec(meta.museum);
  if (ccMatch) {
    const raw = ccMatch[0].toUpperCase().replace(/\s+/g, '-');
    const code = raw.startsWith('CC-') ? raw : raw.replace(/^CC/, 'CC-');
    return {
      status: 'cc-by',
      code,
      attributionRequired: true,
      note: 'Creative Commons Attribution licence noted in credit; verify exact terms on source URL.'
    };
  }

  const trimmedPage = meta.page.trim();
  if (/^https?:\/\//i.test(trimmedPage)) {
    try {
      const host = new URL(trimmedPage).host.toLowerCase();
      if (CC0_HOSTS[host]) {
        return {
          status: 'public-domain',
          code: 'CC0-1.0',
          attributionRequired: false,
          note: `${CC0_HOSTS[host]}. Verify on source URL if needed.`
        };
      }
      if (PDM_HOSTS[host]) {
        return {
          status: 'public-domain',
          code: 'PDM-1.0',
          attributionRequired: false,
          note: `${PDM_HOSTS[host]}. Verify on source URL if needed.`
        };
      }
    } catch {
      // Fall through to general public-domain note.
    }
  }

  return {
    status: 'public-domain',
    code: 'PD-verify',
    attributionRequired: false,
    note: 'Public-domain museum artwork; verify specific reproduction rights on source URL.'
  };
}

export function parseYear(date: string): number | null {
  const match = YEAR_RE.exec(date);
  return match ? Number(match[1]) : null;
}

export function orientationOf(width: number, height: number): Orientation {
  const ratio = width / Math.max(1, height);
  if (ratio < 0.9) return 'portrait';
  if (ratio > 1.11) return 'landscape';
  return 'square';
}

function resolveSourceUrl(page: string, origin: string): string | null {
  const trimmed = page.trim();
  if (!trimmed) return null;
  if (/^\/(?![/\\])/.test(trimmed)) return `${origin}${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function seededRandom(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodePath(relPath: string): string {
  return relPath
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/');
}

export class PublicCatalogService {
  constructor(
    private readonly pool: PaintingPool,
    private readonly clipSearch: ClipVisualSearch,
    private readonly siteOrigin: string
  ) {}

  get origin(): string {
    return this.siteOrigin;
  }

  get visualAvailable(): boolean {
    return this.clipSearch.available;
  }

  count(): number {
    return this.pool.count();
  }

  serialize(
    meta: PaintingMeta,
    opts: { includeAbout?: boolean; score?: number; match?: MatchSource } = {}
  ): PublicPainting {
    const ratio = Number((meta.width / Math.max(1, meta.height)).toFixed(3));
    const encoded = encodeURIComponent(meta.file);
    const about = this.pool.getAbout(meta.file);
    const hdMedia = this.pool.getHdMedia(meta.file);
    const painting: PublicPainting = {
      id: meta.file,
      title: meta.title,
      artist: meta.artist,
      date: meta.date,
      year: parseYear(meta.date),
      museum: meta.museum,
      style: styleOf(meta),
      medium: about?.medium ?? null,
      width: meta.width,
      height: meta.height,
      aspectRatio: ratio,
      orientation: orientationOf(meta.width, meta.height),
      license: inferLicense(meta),
      urls: {
        image: `${this.siteOrigin}/images/swipe/${encoded}`,
        thumb: `${this.siteOrigin}/images/swipe-wall/${encoded}`,
        page: `${this.siteOrigin}/p/${encoded}`,
        source: resolveSourceUrl(meta.page, this.siteOrigin),
        ...(hdMedia
          ? {
              hd: `${this.siteOrigin}/images/${encodePath(hdMedia.hd)}`,
              ...(hdMedia.wide ? { wide: `${this.siteOrigin}/images/${encodePath(hdMedia.wide)}` } : {}),
              full: `${this.siteOrigin}/images/${encodePath(hdMedia.full)}`
            }
          : {})
      }
    };
    if (typeof opts.score === 'number' && Number.isFinite(opts.score)) {
      painting.score = Number(opts.score.toFixed(4));
    }
    if (opts.match) {
      painting.match = opts.match;
    }
    if (opts.includeAbout) {
      painting.about = about;
    }
    return painting;
  }

  private matchesFilters(meta: PaintingMeta, filters: SearchFilters): boolean {
    const ratio = meta.width / Math.max(1, meta.height);
    if (filters.orientation && orientationOf(meta.width, meta.height) !== filters.orientation) {
      return false;
    }
    if (typeof filters.minAspect === 'number' && ratio < filters.minAspect) {
      return false;
    }
    if (typeof filters.maxAspect === 'number' && ratio > filters.maxAspect) {
      return false;
    }
    if (typeof filters.minWidth === 'number' && meta.width < filters.minWidth) {
      return false;
    }
    if (typeof filters.minHeight === 'number' && meta.height < filters.minHeight) {
      return false;
    }
    if (filters.style) {
      const targetStyle = findStyle(filters.style) ?? filters.style;
      const pStyle = styleOf(meta);
      if (!pStyle || foldText(pStyle) !== foldText(targetStyle)) {
        return false;
      }
    }
    if (filters.museum) {
      const want = foldText(filters.museum);
      if (want && !foldText(meta.museum).includes(want)) return false;
    }
    if (filters.artist) {
      const want = foldText(filters.artist);
      if (want && !foldText(meta.artist).includes(want)) return false;
    }
    if (filters.medium) {
      const want = foldText(filters.medium);
      const med = this.pool.getAbout(meta.file)?.medium ?? '';
      if (want && !foldText(med).includes(want)) return false;
    }
    if (filters.license && filters.license !== 'all') {
      const lic = inferLicense(meta);
      if (filters.license === 'cc0' && lic.code !== 'CC0-1.0') return false;
      if (filters.license === 'public-domain' && lic.status !== 'public-domain') return false;
    }
    if (typeof filters.yearFrom === 'number' || typeof filters.yearTo === 'number') {
      const yr = parseYear(meta.date);
      if (yr === null) return false;
      if (typeof filters.yearFrom === 'number' && yr < filters.yearFrom) return false;
      if (typeof filters.yearTo === 'number' && yr > filters.yearTo) return false;
    }
    if (filters.hasAbout && !this.pool.hasAbout(meta.file)) {
      return false;
    }
    if (filters.hasHd && !this.pool.hasHd(meta.file)) {
      return false;
    }
    return true;
  }

  private activeFilterSummary(filters: SearchFilters, minScore?: number): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    if (filters.orientation) out.orientation = filters.orientation;
    if (typeof filters.minAspect === 'number') out.minAspect = filters.minAspect;
    if (typeof filters.maxAspect === 'number') out.maxAspect = filters.maxAspect;
    if (typeof filters.minWidth === 'number') out.minWidth = filters.minWidth;
    if (typeof filters.minHeight === 'number') out.minHeight = filters.minHeight;
    if (filters.style) out.style = findStyle(filters.style) ?? filters.style;
    if (filters.museum) out.museum = filters.museum;
    if (filters.artist) out.artist = filters.artist;
    if (filters.medium) out.medium = filters.medium;
    if (filters.license && filters.license !== 'all') out.license = filters.license;
    if (typeof filters.yearFrom === 'number') out.yearFrom = filters.yearFrom;
    if (typeof filters.yearTo === 'number') out.yearTo = filters.yearTo;
    if (filters.hasAbout) out.hasAbout = true;
    if (filters.hasHd) out.hasHd = true;
    if (typeof minScore === 'number') out.minScore = minScore;
    return out;
  }

  async search(params: PublicSearchParams): Promise<PublicSearchResponse> {
    const q = (params.q ?? '').trim().slice(0, 160);
    const modeRequested: SearchMode = params.mode ?? 'hybrid';
    const minScore = typeof params.minScore === 'number' && Number.isFinite(params.minScore) ? params.minScore : undefined;
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 12)));
    const offset = Math.max(0, Math.min(500, Math.floor(params.offset ?? 0)));
    const includeAbout = Boolean(params.includeAbout);
    const filters: SearchFilters = {
      orientation: params.orientation,
      minAspect: params.minAspect,
      maxAspect: params.maxAspect,
      minWidth: params.minWidth,
      minHeight: params.minHeight,
      style: params.style,
      museum: params.museum,
      artist: params.artist,
      medium: params.medium,
      license: params.license,
      yearFrom: params.yearFrom,
      yearTo: params.yearTo,
      hasAbout: params.hasAbout,
      hasHd: params.hasHd
    };
    const filterSummary = this.activeFilterSummary(filters, minScore);
    const hasFilter = Object.keys(this.activeFilterSummary(filters)).length > 0;

    if (!q) {
      const matched = this.pool.all().filter(p => this.matchesFilters(p, filters));
      const slice = matched.slice(offset, offset + limit);
      return {
        query: '',
        modeRequested,
        modeUsed: 'filter',
        visualAvailable: this.clipSearch.available,
        filters: filterSummary,
        matchedArtists: [],
        matchedStyle: null,
        count: slice.length,
        offset,
        limit,
        total: matched.length,
        results: slice.map(p => this.serialize(p, { includeAbout, match: 'filter' }))
      };
    }

    const catalogSearch = this.pool.getCatalogSearch();
    const textLimit = Math.max(400, this.pool.count());
    const textResult = modeRequested === 'visual' ? null : catalogSearch.search(q, textLimit);
    const matchedArtists = (textResult?.artists ?? []).slice(0, 5).map(a => ({ name: a.name, count: a.count }));
    const matchedStyle = textResult?.style ?? null;

    type Candidate = { meta: PaintingMeta; score?: number; match: MatchSource };
    const candidates: Candidate[] = [];
    const seen = new Set<number>();

    const pushRow = (row: number, match: MatchSource, score?: number) => {
      if (seen.has(row)) return;
      const meta = this.pool.getByRow(row);
      if (!meta || !this.matchesFilters(meta, filters)) return;
      seen.add(row);
      candidates.push({ meta, score, match });
    };

    const scoreClip = async () => {
      if (!this.clipSearch.available) return [];
      const hits = hasFilter
        ? await this.clipSearch.searchScoredRows(
            q,
            this.pool.all().filter(p => this.matchesFilters(p, filters)).map(p => p.row),
            400
          )
        : await this.clipSearch.searchScored(q, 400);
      return minScore !== undefined ? hits.filter(h => h.score >= minScore) : hits;
    };

    let modeUsed: SearchMode = modeRequested;

    if (modeRequested === 'visual') {
      const hits = await scoreClip();
      for (const hit of hits) pushRow(hit.row, 'visual', hit.score);
    } else if (modeRequested === 'text' || !this.clipSearch.available) {
      modeUsed = 'text';
      if (textResult?.style) {
        for (const row of textResult.styleRows) pushRow(row, 'style');
      }
      if (textResult) {
        const matchKind: MatchSource = textResult.isArtistQuery ? 'artist' : 'text';
        for (const row of textResult.rows) pushRow(row, matchKind);
      }
    } else {
      // Hybrid mode with CLIP available.
      const strongStructured = Boolean(textResult && (textResult.isArtistQuery || textResult.style));
      if (strongStructured && textResult) {
        if (textResult.style) {
          for (const row of textResult.styleRows) pushRow(row, 'style');
        }
        const matchKind: MatchSource = textResult.isArtistQuery ? 'artist' : 'text';
        for (const row of textResult.rows) pushRow(row, matchKind);
        // Fall back to CLIP visual search only when structured matching yields zero results after filters,
        // keeping `total` invariant across pagination pages.
        if (candidates.length === 0) {
          const hits = await scoreClip();
          for (const hit of hits) pushRow(hit.row, 'visual', hit.score);
        }
      } else {
        const clipHits = await scoreClip();
        const textSet = new Set<number>(textResult?.rows ?? []);
        // Boost paintings that match both CLIP visual similarity and text metadata.
        const rankedVisual = clipHits
          .map(hit => ({
            row: hit.row,
            score: hit.score,
            rankScore: hit.score + (textSet.has(hit.row) ? 0.035 : 0),
            match: (textSet.has(hit.row) ? 'hybrid' : 'visual') as MatchSource
          }))
          .sort((a, b) => b.rankScore - a.rankScore);

        for (const item of rankedVisual) {
          pushRow(item.row, item.match, item.score);
        }
        if (textResult && minScore === undefined) {
          for (const row of textResult.rows) pushRow(row, 'text');
        }
      }
    }

    const page = candidates.slice(offset, offset + limit);
    return {
      query: q,
      modeRequested,
      modeUsed,
      visualAvailable: this.clipSearch.available,
      filters: filterSummary,
      matchedArtists,
      matchedStyle,
      count: page.length,
      offset,
      limit,
      total: candidates.length,
      results: page.map(c => this.serialize(c.meta, { includeAbout, score: c.score, match: c.match }))
    };
  }

  getPainting(
    id: string,
    opts: { similarLimit?: number; includeAbout?: boolean } = {}
  ): PublicPaintingDetail | null {
    const meta = this.pool.get(id);
    if (!meta) return null;
    const similarLimit = Math.max(0, Math.min(30, Math.floor(opts.similarLimit ?? 8)));
    const includeAbout = opts.includeAbout !== false;
    const similarHits = similarLimit > 0 ? this.pool.similarRows(meta.row, similarLimit) : [];
    const similar: PublicPainting[] = [];
    for (const hit of similarHits) {
      const m = this.pool.getByRow(hit.row);
      if (m) similar.push(this.serialize(m, { score: hit.score, match: 'similar' }));
    }
    return {
      painting: this.serialize(meta, { includeAbout }),
      similar
    };
  }

  similarPaintings(
    id: string,
    opts: { limit?: number; filters?: SearchFilters; excludeSameArtist?: boolean; includeAbout?: boolean } = {}
  ): { painting: PublicPainting; results: PublicPainting[] } | null {
    const meta = this.pool.get(id);
    if (!meta) return null;
    const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 12)));
    const filters = opts.filters ?? {};
    const includeAbout = Boolean(opts.includeAbout);
    const excludeArtist = opts.excludeSameArtist ? foldText(meta.artist) : '';
    const raw = this.pool.similarRows(meta.row, 400);
    const results: PublicPainting[] = [];
    for (const hit of raw) {
      const m = this.pool.getByRow(hit.row);
      if (!m) continue;
      if (excludeArtist && foldText(m.artist) === excludeArtist) continue;
      if (!this.matchesFilters(m, filters)) continue;
      results.push(this.serialize(m, { includeAbout, score: hit.score, match: 'similar' }));
      if (results.length >= limit) break;
    }
    return {
      painting: this.serialize(meta, { includeAbout: false }),
      results
    };
  }

  randomPaintings(opts: {
    limit?: number;
    filters?: SearchFilters;
    includeAbout?: boolean;
    seed?: string;
  } = {}): { totalEligible: number; count: number; results: PublicPainting[] } {
    const limit = Math.max(1, Math.min(50, Math.floor(opts.limit ?? 10)));
    const filters = opts.filters ?? {};
    const includeAbout = Boolean(opts.includeAbout);
    const eligible = this.pool.all().filter(p => this.matchesFilters(p, filters));
    const rand = opts.seed ? seededRandom(opts.seed) : Math.random;
    const copy = eligible.slice();
    const take = Math.min(limit, copy.length);
    // Partial Fisher-Yates shuffle for O(limit) selection.
    for (let i = 0; i < take; i += 1) {
      const j = i + Math.floor(rand() * (copy.length - i));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    const picked = copy.slice(0, take);
    return {
      totalEligible: eligible.length,
      count: picked.length,
      results: picked.map(p => this.serialize(p, { includeAbout }))
    };
  }

  getCollections(): PublicCollectionsSummary {
    let cc0 = 0;
    let publicDomain = 0;
    let ccBy = 0;
    for (const p of this.pool.all()) {
      const lic = inferLicense(p);
      if (lic.status === 'cc-by') {
        ccBy += 1;
      } else {
        publicDomain += 1;
        if (lic.code === 'CC0-1.0') cc0 += 1;
      }
    }
    return {
      totalPaintings: this.pool.count(),
      visualSearchAvailable: this.clipSearch.available,
      licenses: { cc0, publicDomain, ccBy },
      curatedBoards: this.pool.curatedBoards().map(b => ({
        slug: b.slug,
        name: b.name,
        subtitle: b.subtitle,
        count: b.files.length,
        url: `${this.siteOrigin}/boards/curated/${encodeURIComponent(b.slug)}`
      })),
      styles: this.pool.listStyles(),
      museums: this.pool.listMuseums(30)
    };
  }

  getCuratedBoard(slug: string, includeAbout = false) {
    const board = this.pool.getCurated(slug);
    if (!board) return null;
    const paintings = this.pool.getMany(board.files).map(p => this.serialize(p, { includeAbout }));
    return {
      slug: board.slug,
      name: board.name,
      subtitle: board.subtitle,
      count: paintings.length,
      url: `${this.siteOrigin}/boards/curated/${encodeURIComponent(board.slug)}`,
      paintings
    };
  }
}

export function publicCors(): RequestHandler {
  return (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

function parseOptionalNumber(raw: unknown, name: string): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric parameter "${name}".`);
  return n;
}

function parseOptionalBool(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const v = String(raw).trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no') return false;
  return undefined;
}

function parseFiltersFromQuery(query: Record<string, unknown>): SearchFilters {
  const filters: SearchFilters = {};
  if (typeof query.orientation === 'string' && query.orientation.trim()) {
    const v = query.orientation.trim().toLowerCase();
    if (v !== 'portrait' && v !== 'landscape' && v !== 'square') {
      throw new Error('Parameter "orientation" must be one of: portrait, landscape, square.');
    }
    filters.orientation = v;
  }
  const minAspect = parseOptionalNumber(query.minAspect, 'minAspect');
  const maxAspect = parseOptionalNumber(query.maxAspect, 'maxAspect');
  const minWidth = parseOptionalNumber(query.minWidth, 'minWidth');
  const minHeight = parseOptionalNumber(query.minHeight, 'minHeight');
  if (minAspect !== undefined) filters.minAspect = minAspect;
  if (maxAspect !== undefined) filters.maxAspect = maxAspect;
  if (minWidth !== undefined) filters.minWidth = Math.floor(minWidth);
  if (minHeight !== undefined) filters.minHeight = Math.floor(minHeight);

  if (typeof query.style === 'string' && query.style.trim()) filters.style = query.style.trim();
  if (typeof query.museum === 'string' && query.museum.trim()) filters.museum = query.museum.trim();
  if (typeof query.artist === 'string' && query.artist.trim()) filters.artist = query.artist.trim();
  if (typeof query.medium === 'string' && query.medium.trim()) filters.medium = query.medium.trim();

  if (typeof query.license === 'string' && query.license.trim()) {
    const v = query.license.trim().toLowerCase();
    if (v !== 'all' && v !== 'public-domain' && v !== 'cc0') {
      throw new Error('Parameter "license" must be one of: all, public-domain, cc0.');
    }
    filters.license = v;
  }
  const yearFrom = parseOptionalNumber(query.yearFrom, 'yearFrom');
  const yearTo = parseOptionalNumber(query.yearTo, 'yearTo');
  if (yearFrom !== undefined) filters.yearFrom = Math.floor(yearFrom);
  if (yearTo !== undefined) filters.yearTo = Math.floor(yearTo);

  const hasAbout = parseOptionalBool(query.hasAbout);
  if (hasAbout !== undefined) filters.hasAbout = hasAbout;
  const hasHd = parseOptionalBool(query.hasHd);
  if (hasHd !== undefined) filters.hasHd = hasHd;
  return filters;
}

export function buildOpenApiSpec(service: PublicCatalogService): Record<string, unknown> {
  const origin = service.origin;
  const count = service.count();
  const countLabel = count ? count.toLocaleString('en-US') : '11,000+';
  return {
    openapi: '3.1.0',
    info: {
      title: 'Tessarum Boards Public Art Search API',
      version: '1.0.0',
      description: `Free, unauthenticated visual (CLIP) and text search API over ${countLabel} public-domain museum paintings from the Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK, Slovak National Gallery, Mauritshuis, and Wikimedia Commons. Designed for LLMs, flashcards, and UI prototyping.`
    },
    servers: [{ url: `${origin}/boards/api/v1` }],
    paths: {
      '/search': {
        get: {
          operationId: 'searchPaintings',
          summary: 'Search paintings by visual mood/subject (CLIP), artist, title, or art style',
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Visual mood, subject, artist, title, or style (e.g. "moonlit calm sea", "Vermeer", "Danish Golden Age"). Optional when filtering.' },
            { name: 'mode', in: 'query', schema: { type: 'string', enum: ['hybrid', 'visual', 'text'], default: 'hybrid' }, description: 'Search mode. "hybrid" combines CLIP visual similarity with artist/title/style matching.' },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 12 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, maximum: 500, default: 0 } },
            { name: 'minScore', in: 'query', schema: { type: 'number' }, description: 'Minimum CLIP cosine similarity cutoff for visual/hybrid queries (e.g. 0.23).' },
            { name: 'orientation', in: 'query', schema: { type: 'string', enum: ['portrait', 'landscape', 'square'] } },
            { name: 'minAspect', in: 'query', schema: { type: 'number' }, description: 'Minimum width/height ratio (e.g. 1.4 for wide banners, 3 for panoramas).' },
            { name: 'maxAspect', in: 'query', schema: { type: 'number' }, description: 'Maximum width/height ratio.' },
            { name: 'minWidth', in: 'query', schema: { type: 'integer' }, description: 'Minimum image preview width in pixels.' },
            { name: 'minHeight', in: 'query', schema: { type: 'integer' }, description: 'Minimum image preview height in pixels.' },
            { name: 'style', in: 'query', schema: { type: 'string' }, description: 'Art school or style (see /collections).' },
            { name: 'museum', in: 'query', schema: { type: 'string' }, description: 'Museum name substring (e.g. "rijksmuseum", "cleveland", "smk").' },
            { name: 'artist', in: 'query', schema: { type: 'string' }, description: 'Artist name substring.' },
            { name: 'medium', in: 'query', schema: { type: 'string' }, description: 'Medium/technique substring (e.g. "oil", "ink", "tempera", "watercolor", "panel").' },
            { name: 'license', in: 'query', schema: { type: 'string', enum: ['all', 'public-domain', 'cc0'], default: 'all' }, description: 'Filter by rights status ("cc0" restricts to explicit CC0 museum APIs).' },
            { name: 'yearFrom', in: 'query', schema: { type: 'integer' } },
            { name: 'yearTo', in: 'query', schema: { type: 'integer' } },
            { name: 'hasAbout', in: 'query', schema: { type: 'boolean' }, description: 'Only return paintings that include museum curator notes/facts.' },
            { name: 'hasHd', in: 'query', schema: { type: 'boolean' }, description: 'Only return curated Tessarum paintings that include 1920px HD, 1920x1080 wide crop, and 4K full URLs.' },
            { name: 'includeAbout', in: 'query', schema: { type: 'boolean', default: false }, description: 'Include museum notes, medium, size, and artist biography in each result.' }
          ],
          responses: {
            '200': { description: 'Matching artworks with image URLs, dimensions, and licence info.' }
          }
        }
      },
      '/paintings/{id}': {
        get: {
          operationId: 'getPainting',
          summary: 'Get full details, museum notes, and visually similar works for a painting',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Painting filename ID (e.g. "cle-2020-113.jpg").' },
            { name: 'similarLimit', in: 'query', schema: { type: 'integer', minimum: 0, maximum: 30, default: 8 } }
          ],
          responses: {
            '200': { description: 'Painting details with curator notes and visually similar works.' },
            '404': { description: 'Painting not found.' }
          }
        }
      },
      '/paintings/{id}/similar': {
        get: {
          operationId: 'findSimilarPaintings',
          summary: 'Find visually similar paintings by embedding similarity with optional filters',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 12 } },
            { name: 'excludeSameArtist', in: 'query', schema: { type: 'boolean', default: false } },
            { name: 'orientation', in: 'query', schema: { type: 'string', enum: ['portrait', 'landscape', 'square'] } },
            { name: 'license', in: 'query', schema: { type: 'string', enum: ['all', 'public-domain', 'cc0'], default: 'all' } }
          ],
          responses: {
            '200': { description: 'Visually similar paintings.' },
            '404': { description: 'Painting not found.' }
          }
        }
      },
      '/random': {
        get: {
          operationId: 'randomPaintings',
          summary: 'Fetch random paintings matching optional filters (ideal for flashcards and UI placeholders)',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 10 } },
            { name: 'seed', in: 'query', schema: { type: 'string' }, description: 'Optional seed for reproducible random picks.' },
            { name: 'orientation', in: 'query', schema: { type: 'string', enum: ['portrait', 'landscape', 'square'] } },
            { name: 'style', in: 'query', schema: { type: 'string' } },
            { name: 'museum', in: 'query', schema: { type: 'string' } },
            { name: 'license', in: 'query', schema: { type: 'string', enum: ['all', 'public-domain', 'cc0'], default: 'all' } },
            { name: 'yearFrom', in: 'query', schema: { type: 'integer' } },
            { name: 'yearTo', in: 'query', schema: { type: 'integer' } },
            { name: 'hasAbout', in: 'query', schema: { type: 'boolean' } },
            { name: 'includeAbout', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: {
            '200': { description: 'Random sample of matching paintings.' }
          }
        }
      },
      '/collections': {
        get: {
          operationId: 'listCollections',
          summary: 'List total counts, licence breakdown, styles, museums, and curated boards',
          responses: {
            '200': { description: 'Catalog summary.' }
          }
        }
      },
      '/curated/{slug}': {
        get: {
          operationId: 'getCuratedBoard',
          summary: 'Get a themed curated collection of paintings',
          parameters: [
            { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'includeAbout', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: {
            '200': { description: 'Curated board with hydrated painting records.' },
            '404': { description: 'Curated board not found.' }
          }
        }
      }
    }
  };
}

export function buildSkillMd(service: PublicCatalogService): string {
  const origin = service.origin;
  const count = service.count();
  const countLabel = count ? count.toLocaleString('en-US') : '11,000+';
  return `---
name: tessarum-art-search
description: Search ${countLabel} public-domain museum paintings by visual mood, subject, color, artist, style, aspect ratio, or CC0 licence via the free Tessarum Boards API. Use when finding authentic public-domain art for UI backgrounds, editorial layouts, presentations, or flashcards.
---

# Tessarum Boards Public Art Search

Use this free, no-API-key endpoint whenever you need real public-domain museum paintings (Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK, Slovak National Gallery, Mauritshuis, Wikimedia Commons). No AI-generated images.

## Endpoints

Base URL: \`${origin}/boards/api/v1\`

1. **Hybrid visual (CLIP) + text search**
   \`GET ${origin}/boards/api/v1/search?q=<query>&limit=10\`
   - Describe scenes, moods, lighting, or colors (e.g. \`q=moonlit+calm+sea\`, \`q=quiet+sunlit+interior\`, \`q=dark+floral+still+life\`), or search by artist/style.
   - Useful filters:
     - \`orientation=portrait|landscape|square\` (or \`minAspect=1.4\` for wide banners)
     - \`license=cc0\` (restrict to explicit CC0 museum open-access programs) or \`license=public-domain\`
     - \`style=<style>\`, \`museum=<museum>\`, \`yearFrom=<year>\`, \`yearTo=<year>\`
     - \`hasAbout=true&includeAbout=true\` (include museum curator notes, medium, size, and fun facts, ideal for flashcards)
2. **Painting details + curator notes + visually similar works**
   \`GET ${origin}/boards/api/v1/paintings/<id>?similarLimit=8\`
3. **Visually similar works (with filters)**
   \`GET ${origin}/boards/api/v1/paintings/<id>/similar?excludeSameArtist=true&orientation=landscape&limit=8\`
4. **Random filtered paintings (flashcards / placeholders)**
   \`GET ${origin}/boards/api/v1/random?style=Impressionism&hasAbout=true&includeAbout=true&limit=10\`
5. **Available styles, museums, licence counts, and curated boards**
   \`GET ${origin}/boards/api/v1/collections\`

## Using Results

- Every item returns \`urls.thumb\` (640px), \`urls.image\` (1200px), \`urls.page\` (Tessarum page), and \`urls.source\` (original museum archive page for full-resolution downloads and rights verification).
- Always check \`license.code\` (\`CC0-1.0\`, \`PDM-1.0\`, \`PD-verify\`, or \`CC-BY-*\`) and link \`urls.source\` when attributing.
- For production sites, download the chosen image rather than hotlinking.
`;
}

export function buildMcpManifest(service: PublicCatalogService): Record<string, unknown> {
  const origin = service.origin;
  const count = service.count();
  const approx =
    count >= 1000
      ? `${(Math.floor(count / 1000) * 1000).toLocaleString('en-US')}+`
      : count > 0
        ? count.toLocaleString('en-US')
        : '11,000+';
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    name: 'io.github.charlie42/tessarum-boards',
    title: 'Tessarum Boards: Public-Domain Art Search',
    description: `Free CLIP visual & text search over ${approx} public-domain museum paintings (CC0, ratios, notes).`,
    version: '1.0.0',
    websiteUrl: `${origin}/boards/docs`,
    repository: {
      url: 'https://github.com/charlie42/tessarum-boards',
      source: 'github'
    },
    remotes: [
      {
        type: 'streamable-http',
        url: `${origin}/boards/api/mcp`
      }
    ]
  };
}

export function buildLlmsTxt(service: PublicCatalogService): string {
  const origin = service.origin;
  const count = service.count();
  const countLabel = count ? count.toLocaleString('en-US') : '11,000+';
  const visualStatus = service.visualAvailable
    ? 'CLIP visual search is enabled (describe scenes, lighting, colors, or moods).'
    : 'Text, artist, and art-style search is enabled.';

  return `# Tessarum Boards: Public Art Search API

> Free, no-auth JSON API and MCP server for searching ${countLabel} public-domain museum paintings by visual mood, subject, artist, style, aspect ratio, and licence. Built for LLMs, flashcards, and UI design.

${visualStatus}

## Base URLs

- Human-readable API docs: \`${origin}/boards/docs\`
- REST API v1: \`${origin}/boards/api/v1\`
- OpenAPI 3.1 spec: \`${origin}/boards/api/v1/openapi.json\`
- MCP endpoint (Streamable HTTP, stateless): \`${origin}/boards/api/mcp\`
- MCP discovery manifest: \`${origin}/boards/api/mcp.json\` (also at \`${origin}/boards/.well-known/mcp.json\`)
- Ready-to-use Claude / Agent Skill: \`${origin}/boards/api/skill.md\`

## Quickstart (curl)

\`\`\`bash
# Visual + text hybrid search (landscape, explicit CC0 museum sources)
curl "${origin}/boards/api/v1/search?q=moonlit+calm+sea&orientation=landscape&license=cc0&limit=5"

# Flashcard-ready paintings with museum notes and fun facts
curl "${origin}/boards/api/v1/random?style=Impressionism&hasAbout=true&includeAbout=true&limit=5"

# Full details + visually similar works for a painting
curl "${origin}/boards/api/v1/paintings/<id>?similarLimit=6"

# Browse available styles, museums, and curated boards
curl "${origin}/boards/api/v1/collections"
\`\`\`

## Endpoints

- \`GET ${origin}/boards/api/v1/search\`
  - Query params: \`q\`, \`mode\` (\`hybrid\` | \`visual\` | \`text\`), \`minScore\` (CLIP similarity cutoff, e.g. \`0.23\`), \`limit\` (1–100, default 12), \`offset\`, \`orientation\` (\`portrait\` | \`landscape\` | \`square\`), \`minAspect\`, \`maxAspect\`, \`minWidth\`, \`minHeight\`, \`style\`, \`museum\`, \`artist\`, \`medium\`, \`license\` (\`all\` | \`public-domain\` | \`cc0\`), \`yearFrom\`, \`yearTo\`, \`hasAbout\` (\`true\`), \`hasHd\` (\`true\`, curated 1920px / 1920x1080 / 4K works), \`includeAbout\` (\`true\`).
- \`GET ${origin}/boards/api/v1/paintings/:id\`
  - Returns painting metadata, museum curator notes (\`about.text\`, \`about.fact\`, \`about.medium\`, \`about.size\`, \`about.artist\`), and \`similar\` visually related paintings.
- \`GET ${origin}/boards/api/v1/paintings/:id/similar\`
  - Visually similar paintings by embedding cosine similarity; supports \`limit\`, \`excludeSameArtist=true\`, \`orientation\`, and \`license\`.
- \`GET ${origin}/boards/api/v1/random\`
  - Random paintings matching any filter (\`style\`, \`museum\`, \`orientation\`, \`license\`, \`yearFrom\`, \`yearTo\`, \`hasAbout\`, \`includeAbout\`, \`seed\`).
- \`GET ${origin}/boards/api/v1/collections\`
  - Catalog totals, licence counts, curated board slugs, styles, and museums.
- \`GET ${origin}/boards/api/v1/curated/:slug\`
  - Hydrated curated board with full painting records.

## MCP (Model Context Protocol)

Connect any MCP client supporting Streamable HTTP (no API key required):

- URL: \`${origin}/boards/api/mcp\`
- Tools: \`search_paintings\`, \`get_painting\`, \`find_similar_paintings\`, \`random_paintings\`, \`list_collections\`

## Image URLs, Licences & Polite Use

- Each result includes \`urls.thumb\` (640px), \`urls.image\` (1200px), \`urls.page\` (Tessarum detail page), and \`urls.source\` (original museum archive page for full-resolution downloads and rights verification).
- Use \`license=cc0\` to restrict results to explicit CC0 museum open-access releases (Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK).
- CORS (\`*\`) is enabled on all \`/boards/api/v1/*\` endpoints and preview images. For production websites or high-traffic apps, download or self-host the chosen images rather than hotlinking.
- Rate limits: 60 search requests/min and 120 metadata requests/min per IP (standard \`RateLimit\` headers returned).
`;
}

export interface PublicApiRouterOptions {
  service: PublicCatalogService;
  disableRateLimit?: boolean;
}

const noop: RequestHandler = (_req, _res, next) => next();

function makeLimiter(disabled: boolean | undefined, windowMs: number, limit: number): RequestHandler {
  if (disabled) return noop;
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a moment and try again.' }
  });
}

export function createPublicApiRouter({ service, disableRateLimit }: PublicApiRouterOptions): Router {
  const router = express.Router();
  const searchLimiter = makeLimiter(disableRateLimit, 60_000, 60);
  const readLimiter = makeLimiter(disableRateLimit, 60_000, 120);

  router.use(publicCors());

  router.get('/', readLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      name: 'Tessarum Boards Public API',
      version: '1.0.0',
      totalPaintings: service.count(),
      visualSearchAvailable: service.visualAvailable,
      docs: {
        page: `${service.origin}/boards/docs`,
        llmsTxt: `${service.origin}/boards/api/llms.txt`,
        openApi: `${service.origin}/boards/api/v1/openapi.json`,
        skillMd: `${service.origin}/boards/api/skill.md`,
        mcp: `${service.origin}/boards/api/mcp`,
        mcpManifest: `${service.origin}/boards/api/mcp.json`
      },
      endpoints: {
        search: `${service.origin}/boards/api/v1/search?q=moonlit+sea&limit=10`,
        painting: `${service.origin}/boards/api/v1/paintings/{id}`,
        similar: `${service.origin}/boards/api/v1/paintings/{id}/similar`,
        random: `${service.origin}/boards/api/v1/random?limit=10`,
        collections: `${service.origin}/boards/api/v1/collections`,
        curated: `${service.origin}/boards/api/v1/curated/{slug}`
      }
    });
  });

  router.get('/openapi.json', readLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(buildOpenApiSpec(service));
  });

  router.get('/collections', readLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(service.getCollections());
  });

  router.get('/curated', readLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ curated: service.getCollections().curatedBoards });
  });

  router.get('/curated/:slug', readLimiter, (req, res) => {
    const includeAbout = parseOptionalBool(req.query.includeAbout) ?? false;
    const board = service.getCuratedBoard(req.params.slug, includeAbout);
    if (!board) return res.status(404).json({ error: 'Curated board not found.' });
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(board);
  });

  router.get('/search', searchLimiter, async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      let mode: SearchMode = 'hybrid';
      if (typeof req.query.mode === 'string' && req.query.mode.trim()) {
        const rawMode = req.query.mode.trim().toLowerCase();
        if (rawMode !== 'hybrid' && rawMode !== 'visual' && rawMode !== 'text') {
          return res.status(400).json({ error: 'Parameter "mode" must be one of: hybrid, visual, text.' });
        }
        mode = rawMode;
      }
      let filters: SearchFilters;
      let limit: number | undefined;
      let offset: number | undefined;
      let minScore: number | undefined;
      try {
        filters = parseFiltersFromQuery(req.query as Record<string, unknown>);
        limit = parseOptionalNumber(req.query.limit, 'limit');
        offset = parseOptionalNumber(req.query.offset, 'offset');
        minScore = parseOptionalNumber(req.query.minScore, 'minScore');
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }
      const includeAbout = parseOptionalBool(req.query.includeAbout) ?? false;
      const result = await service.search({
        q,
        mode,
        minScore,
        limit,
        offset,
        includeAbout,
        ...filters
      });
      res.setHeader(
        'Cache-Control',
        mode === 'visual' && !result.visualAvailable ? 'no-store' : 'public, max-age=300'
      );
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/random', readLimiter, (req, res) => {
    let filters: SearchFilters;
    let limit: number | undefined;
    try {
      filters = parseFiltersFromQuery(req.query as Record<string, unknown>);
      limit = parseOptionalNumber(req.query.limit, 'limit');
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
    const includeAbout = parseOptionalBool(req.query.includeAbout) ?? false;
    const seed = typeof req.query.seed === 'string' && req.query.seed.trim() ? req.query.seed.trim() : undefined;
    const result = service.randomPaintings({ limit, filters, includeAbout, seed });
    res.setHeader('Cache-Control', seed ? 'public, max-age=300' : 'no-store');
    res.json(result);
  });

  router.get('/paintings/:id/similar', readLimiter, (req, res) => {
    let filters: SearchFilters;
    let limit: number | undefined;
    try {
      filters = parseFiltersFromQuery(req.query as Record<string, unknown>);
      limit = parseOptionalNumber(req.query.limit, 'limit');
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
    const excludeSameArtist = parseOptionalBool(req.query.excludeSameArtist) ?? false;
    const includeAbout = parseOptionalBool(req.query.includeAbout) ?? false;
    const result = service.similarPaintings(req.params.id, {
      limit,
      filters,
      excludeSameArtist,
      includeAbout
    });
    if (!result) return res.status(404).json({ error: 'Painting not found.' });
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(result);
  });

  router.get('/paintings/:id', readLimiter, (req, res) => {
    let similarLimit: number | undefined;
    try {
      similarLimit = parseOptionalNumber(req.query.similarLimit, 'similarLimit');
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
    const includeAbout = parseOptionalBool(req.query.includeAbout) ?? true;
    const detail = service.getPainting(req.params.id, { similarLimit, includeAbout });
    if (!detail) return res.status(404).json({ error: 'Painting not found.' });
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(detail);
  });

  // Never fall through to createApiRouter or the SPA HTML catch-all for unknown /v1/* paths/methods.
  router.use((_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return router;
}
