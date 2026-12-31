import MiniSearch from 'minisearch';
import { findStyle, styleOf } from './styles.js';
import { foldText } from './text.js';

export { foldText };

export interface SearchablePainting {
  row: number;
  file?: string;
  title: string;
  artist: string;
  date: string;
  museum: string;
  page?: string;
  width?: number;
  height?: number;
}

export interface ArtistHit {
  name: string;
  count: number;
  rows: number[];
}

export interface SearchResult {
  artists: ArtistHit[];
  rows: number[];
  /** True when the query clearly targets an artist (exact or fuzzy match on an artist name). */
  isArtistQuery: boolean;
  /** Set when the query names a school or style, e.g. "danish golden age". */
  style: string | null;
  /** Sampled painting rows belonging to `style` when matched. */
  styleRows: number[];
}

const ANONYMOUS_RE =
  /^(unknown|anonymous|unidentified|school of|workshop|follower of|imitator of|circle of|studio of|style of|tradition of|after |copy after)/i;

interface ArtistDoc {
  id: string;
  name: string;
  folded: string;
  count: number;
}

interface PaintingDoc {
  id: number;
  artist: string;
  title: string;
  museum: string;
  date: string;
}

function fuzzyLimit(term: string): number | boolean {
  if (term.length >= 7) return 2;
  if (term.length >= 4) return 1;
  return false;
}

export interface CatalogSearch {
  search: (query: string, limit?: number) => SearchResult;
  rowsByArtist: (artistName: string) => number[];
  rowsByStyle: (styleName: string, limit?: number) => number[];
  topArtists: (limit?: number) => ArtistHit[];
}

export function buildCatalogSearch(paintings: SearchablePainting[]): CatalogSearch {
  const byArtist = new Map<string, number[]>();
  for (const p of paintings) {
    if (!p.artist) continue;
    let bucket = byArtist.get(p.artist);
    if (!bucket) {
      bucket = [];
      byArtist.set(p.artist, bucket);
    }
    bucket.push(p.row);
  }

  const byStyle = new Map<string, number[]>();
  for (const p of paintings) {
    const style = styleOf(p);
    if (!style) continue;
    const bucket = byStyle.get(style);
    if (bucket) bucket.push(p.row);
    else byStyle.set(style, [p.row]);
  }

  const artistDocs: ArtistDoc[] = [];
  for (const [name, rows] of byArtist) {
    artistDocs.push({
      id: name,
      name,
      folded: foldText(name),
      count: rows.length
    });
  }

  const processTerm = (term: string) => {
    const folded = foldText(term);
    return folded.length ? folded : null;
  };

  const artistIndex = new MiniSearch<ArtistDoc>({
    fields: ['folded'],
    storeFields: ['name', 'count'],
    processTerm,
    tokenize: text => foldText(text).split(' ').filter(Boolean)
  });
  artistIndex.addAll(artistDocs);

  const paintingIndex = new MiniSearch<PaintingDoc>({
    fields: ['artist', 'title', 'museum', 'date'],
    storeFields: ['id'],
    processTerm,
    tokenize: text => foldText(text).split(' ').filter(Boolean)
  });
  paintingIndex.addAll(
    paintings.map(p => ({
      id: p.row,
      artist: foldText(p.artist),
      title: foldText(p.title),
      museum: foldText(p.museum),
      date: foldText(p.date)
    }))
  );

  function sampleRows(source: number[], limit: number): number[] {
    if (!source.length) return [];
    const step = Math.max(1, source.length / limit);
    return Array.from({ length: Math.min(limit, source.length) }, (_, i) => source[Math.floor(i * step)]);
  }

  function search(rawQuery: string, limit = 160): SearchResult {
    const q = foldText(rawQuery);
    if (!q) return { artists: [], rows: [], isArtistQuery: false, style: null, styleRows: [] };

    const style = findStyle(q);
    const rawStyleRows = style ? byStyle.get(style) : undefined;
    const styleRows = rawStyleRows ? sampleRows(rawStyleRows, limit) : [];

    const terms = q.split(' ');
    const artistHitsRaw = artistIndex.search(q, {
      prefix: true,
      fuzzy: fuzzyLimit,
      combineWith: terms.length > 1 ? 'AND' : 'OR'
    });

    // Require high-confidence matches so visual queries like "dark floral" never
    // match random artist names.
    const artists: ArtistHit[] = artistHitsRaw
      .filter(hit => {
        const name = String(hit.name);
        if (hit.score < 1.2 && !foldText(name).includes(q)) return false;
        return !ANONYMOUS_RE.test(name) || foldText(name).includes(q);
      })
      .map(hit => {
        const name = String(hit.name);
        const folded = foldText(name);
        const exactBoost = folded === q ? 40 : folded.includes(q) ? 15 : 0;
        const count = Number(hit.count) || 1;
        return {
          name,
          count,
          rows: byArtist.get(name) ?? [],
          rank: hit.score + exactBoost + Math.log1p(count) * 1.6
        };
      })
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 8)
      .map(({ name, count, rows }) => ({ name, count, rows }));

    // Strict AND for multi-word painting metadata search: visual phrases like
    // "dark floral" must NOT fall back to fuzzy OR ("mark", "coral").
    const paintingResults = paintingIndex.search(q, {
      boost: { artist: 3.2, title: 2.0, museum: 1.0, date: 0.8 },
      prefix: true,
      fuzzy: terms.length === 1 ? fuzzyLimit : term => (term.length >= 6 ? 1 : false),
      combineWith: 'AND'
    });

    const seen = new Set<number>();
    const rows: number[] = [];

    const topArtist = artists[0];
    const isArtistQuery = Boolean(
      topArtist &&
        (foldText(topArtist.name) === q ||
          foldText(topArtist.name)
            .split(' ')
            .some(part => part === q) ||
          (terms.length <= 2 && topArtist.count >= 2 && artistHitsRaw[0]?.score >= 2.2))
    );

    if (isArtistQuery && topArtist) {
      for (const row of topArtist.rows) {
        if (!seen.has(row)) {
          seen.add(row);
          rows.push(row);
          if (rows.length >= limit) break;
        }
      }
    }

    for (const hit of paintingResults) {
      const row = Number(hit.id);
      if (!seen.has(row)) {
        seen.add(row);
        rows.push(row);
        if (rows.length >= limit) break;
      }
    }

    return {
      artists,
      rows,
      isArtistQuery,
      style: styleRows.length ? style : null,
      styleRows
    };
  }

  function rowsByArtist(artistName: string): number[] {
    return byArtist.get(artistName) ?? [];
  }

  function rowsByStyle(styleName: string, limit = 160): number[] {
    const resolved = findStyle(styleName);
    if (!resolved) return [];
    return sampleRows(byStyle.get(resolved) ?? [], limit);
  }

  function topArtists(limit = 30): ArtistHit[] {
    return [...byArtist.entries()]
      .filter(([name]) => !ANONYMOUS_RE.test(name))
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, limit)
      .map(([name, rows]) => ({ name, count: rows.length, rows }));
  }

  return { search, rowsByArtist, rowsByStyle, topArtists };
}
