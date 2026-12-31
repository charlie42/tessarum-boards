import fs from 'node:fs';
import path from 'node:path';
import { buildCatalogSearch, type CatalogSearch } from './shared/search.js';
import { styleOf } from './shared/styles.js';

export interface PaintingMeta {
  row: number;
  file: string;
  title: string;
  artist: string;
  date: string;
  museum: string;
  page: string;
  width: number;
  height: number;
}

export interface SimilarHit {
  row: number;
  score: number;
}

export interface CountBucket {
  name: string;
  count: number;
}

export interface CuratedBoard {
  slug: string;
  name: string;
  subtitle: string;
  files: string[];
  covers: string[];
}

export interface PaintingAbout {
  from: string;
  text?: string;
  fact?: string;
  medium?: string;
  size?: string;
  artist?: string;
}

export interface HdMedia {
  hd: string;
  hdWidth: number;
  hdHeight: number;
  wide?: string;
  full: string;
  fullWidth: number;
  fullHeight: number;
}

interface ManifestCopy {
  file: string;
  width: number;
  height: number;
}

interface ManifestVariant {
  file?: string;
  width?: number;
  height?: number;
  copies?: ManifestCopy[];
  crops?: {
    wide?: {
      file?: string;
      copies?: ManifestCopy[];
    };
  };
}

interface ManifestEntry extends ManifestVariant {
  ref: string;
  scan?: ManifestVariant;
}

const TS_REF_RE = /^ts-(vl-\d+)\.jpg$/;

type RawItem = [string, string, string, string, string, string, number?, number?];

interface RawIndex {
  dims: number;
  scale: number;
  items: RawItem[];
}

const CURATED_SPECS: {
  slug: string;
  name: string;
  subtitle: string;
  match: (p: PaintingMeta) => boolean;
}[] = [
  {
    slug: 'northern-romanticism',
    name: 'Northern Romanticism',
    subtitle: 'Caspar David Friedrich, Harald Sohlberg & misty northern skies',
    match: p =>
      /caspar david friedrich|carl gustav carus|johan christian dahl|harald sohlberg|ernst ferdinand oehme|peder balke/i.test(
        p.artist
      )
  },
  {
    slug: 'east-asian-works',
    name: 'East Asian Ink & Woodblocks',
    subtitle: 'Utagawa Hiroshige, Edo screens, and Ming & Qing paintings',
    match: p =>
      /\b(japan|china|ming|qing|edo|kamakura|hiroshige|hokusai|utagawa|suzhou)\b/i.test(`${p.artist} ${p.title}`)
  },
  {
    slug: 'quiet-interiors',
    name: 'Quiet Interiors & Architecture',
    subtitle: 'Vilhelm Hammershøi, Emanuel de Witte & still stone rooms',
    match: p =>
      (/emanuel de witte|carl holsøe|peter ilsted/i.test(p.artist) ||
        /\b(interi[oø]r|drawing room|parlou?r|sitting room|bedroom|pantheon|cathedral|kathedrale|church|kirke|christianshavn|christiansborg|sternenhalle|hall of stars)\b/i.test(
          p.title
        )) &&
      !/\b(landscape with|forest interior|waldinneres|winterlandschaft|dom im winter|tavern|inn|banquet|feast|party|merry|company|brothel|guardroom|prison|cellar|market|shop|factory|theatre|opera|battle|crowd|stable|barn|portrait|tric-trac|nude)\b/i.test(
        p.title
      )
  },
  {
    slug: 'still-life-and-florals',
    name: 'Still Life & Florals',
    subtitle: 'Willem Kalf, Jan van Huysum, Otto Didrik Ottesen & Chardin',
    match: p =>
      /willem kalf|jan van huysum|otto didrik ottesen|abraham van beyeren|william michael harnett|rachel ruysch|chardin|simon verelst/i.test(
        p.artist
      ) ||
      (/\b(still life|bouquet|flowers|blomster|fruit|vase)\b/i.test(p.title) &&
        !/\b(japan|china|ming|qing)\b/i.test(p.artist))
  },
  {
    slug: 'nocturnes-and-moonlight',
    name: 'Nocturnes & Moonlight',
    subtitle: 'Moonlit coasts, night rain, and nocturnal skies',
    match: p =>
      /\b(moonlight|moonlit|maanlicht|mondschein|nocturne|night|natt|vinternatt|twilight|dusk|evening|midnight|candle|sternenhalle|nacht)\b/i.test(
        p.title
      )
  },
  {
    slug: 'storms-at-sea',
    name: 'Seas & Storms',
    subtitle: 'Ivan Aivazovsky, Théodore Gudin & open water',
    match: p =>
      /aivazovsky|gudin|fitz henry lane|van de velde/i.test(p.artist) ||
      /\b(sea|ocean|wave|waves|vagues|ship|segelschiff|coast|kust|harbour|harbor|baltic|marine|vessel|shipwreck|tempest)\b/i.test(
        p.title
      )
  },
  {
    slug: 'winter-light',
    name: 'Winter Light',
    subtitle: 'Snowy landscapes, frost, and winter cathedrals',
    match: p => /\b(winter|winterlandschaft|vinternatt|snow|schnee|neige|frozen|ice|frost)\b/i.test(p.title)
  },
  {
    slug: 'natural-history',
    name: 'Natural History Plates',
    subtitle: 'John James Audubon, Maria Sibylla Merian & Ernst Haeckel',
    match: p => /audubon|merian|haeckel/i.test(p.artist)
  },
  {
    slug: 'luminous-landscapes',
    name: 'Luminous Landscapes',
    subtitle: 'Claude Lorrain, Richard Wilson, Albert Bierstadt & Gustave Courbet',
    match: p =>
      /claude lorrain|richard wilson|jean-victor bertin|albert bierstadt|thomas cole|gustave courbet|frederic edwin church/i.test(
        p.artist
      )
  }
];

const STAT_TTL_MS = 1000;

export class PaintingPool {
  private indexStamp = -1;
  private indexCheckedAt = 0;
  private aboutStamp = -1;
  private aboutCheckedAt = 0;
  private aliasesStamp = -1;
  private aliasesCheckedAt = 0;
  private aliasToCanonical = new Map<string, string>();
  private canonicalToAliases = new Map<string, string[]>();
  private manifestStamp = -1;
  private manifestCheckedAt = 0;
  private hdByRef = new Map<string, HdMedia>();
  private embedsStamp = -1;
  private embedsCheckedAt = 0;
  private embedDims = 0;
  private embedScale = 0;
  private embeds: Float32Array | null = null;
  private byFile = new Map<string, PaintingMeta>();
  private list: PaintingMeta[] = [];
  private aboutWorks: Record<string, PaintingAbout> = {};
  private curated: CuratedBoard[] = [];
  private sample: PaintingMeta[] = [];
  private catalogSearch: CatalogSearch | null = null;
  private stylesSummary: CountBucket[] | null = null;
  private museumsSummary: CountBucket[] | null = null;

  constructor(private readonly swipeDir: string) {}

  private refreshIndex() {
    const now = Date.now();
    if (this.indexCheckedAt > 0 && now - this.indexCheckedAt < STAT_TTL_MS) return;
    this.indexCheckedAt = now;
    const file = path.join(this.swipeDir, 'index.json');
    try {
      const stamp = fs.statSync(file).mtimeMs;
      if (stamp === this.indexStamp) return;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as RawIndex;
      const map = new Map<string, PaintingMeta>();
      const list: PaintingMeta[] = [];
      for (let row = 0; row < raw.items.length; row += 1) {
        const item = raw.items[row];
        const meta: PaintingMeta = {
          row,
          file: item[0],
          title: item[1] || '',
          artist: item[2] || '',
          date: item[3] || '',
          museum: item[4] || '',
          page: item[5] || '',
          width: item[6] || 800,
          height: item[7] || 1000
        };
        map.set(meta.file, meta);
        list.push(meta);
      }
      this.byFile = map;
      this.list = list;
      this.embedDims = Number(raw.dims) || 0;
      this.embedScale = Number(raw.scale) || 0;
      this.embeds = null;
      this.embedsStamp = -1;
      this.embedsCheckedAt = 0;
      this.catalogSearch = null;
      this.stylesSummary = null;
      this.museumsSummary = null;
      this.curated = this.buildCurated(list);
      this.sample = this.buildSample(list, 24);
      this.indexStamp = stamp;
    } catch {
      this.byFile = new Map();
      this.list = [];
      this.embedDims = 0;
      this.embedScale = 0;
      this.embeds = null;
      this.embedsStamp = -1;
      this.embedsCheckedAt = 0;
      this.catalogSearch = null;
      this.stylesSummary = null;
      this.museumsSummary = null;
      this.curated = [];
      this.sample = [];
      this.indexStamp = -1;
    }
  }

  private buildCurated(list: PaintingMeta[]): CuratedBoard[] {
    const buildFrom = (source: PaintingMeta[]) =>
      CURATED_SPECS.map(spec => {
        const matched = source.filter(spec.match).slice(0, 36).map(p => p.file);
        return {
          slug: spec.slug,
          name: spec.name,
          subtitle: spec.subtitle,
          files: matched,
          covers: matched.slice(0, 3)
        };
      }).filter(board => board.files.length >= 6);

    // Strictly use hand-picked Tessarum collection works (`ts-*`) when they yield boards;
    // fall back to full list only for synthetic/sample datasets without enough `ts-*` works.
    const tessarumWorks = list.filter(p => p.file.startsWith('ts-'));
    const fromTessarum = tessarumWorks.length > 0 ? buildFrom(tessarumWorks) : [];
    return fromTessarum.length > 0 ? fromTessarum : buildFrom(list);
  }

  private buildSample(list: PaintingMeta[], limit: number): PaintingMeta[] {
    const preferred = list.filter(p => p.file.startsWith('ts-') && p.title && p.artist);
    const source = preferred.length >= limit ? preferred : list.filter(p => p.title);
    const seenArtists = new Set<string>();
    const out: PaintingMeta[] = [];
    for (const p of source) {
      const key = p.artist.trim().toLowerCase();
      if (key && seenArtists.has(key)) continue;
      if (key) seenArtists.add(key);
      out.push(p);
      if (out.length >= limit) return out;
    }
    for (const p of source) {
      if (out.length >= limit) break;
      if (!out.includes(p)) out.push(p);
    }
    return out;
  }

  private refreshAliases() {
    const now = Date.now();
    if (this.aliasesCheckedAt > 0 && now - this.aliasesCheckedAt < STAT_TTL_MS) return;
    this.aliasesCheckedAt = now;
    const aliasesPath = path.join(this.swipeDir, 'aliases.json');
    try {
      const stamp = fs.statSync(aliasesPath).mtimeMs;
      if (stamp === this.aliasesStamp) return;
      const raw = JSON.parse(fs.readFileSync(aliasesPath, 'utf8')) as Record<string, string>;
      const toCanonical = new Map<string, string>();
      const toAliases = new Map<string, string[]>();
      for (const [oldFile, winner] of Object.entries(raw)) {
        if (typeof oldFile !== 'string' || typeof winner !== 'string' || oldFile === winner) continue;
        toCanonical.set(oldFile, winner);
        const list = toAliases.get(winner) ?? [];
        list.push(oldFile);
        toAliases.set(winner, list);
      }
      this.aliasToCanonical = toCanonical;
      this.canonicalToAliases = toAliases;
      this.aliasesStamp = stamp;
    } catch {
      this.aliasToCanonical = new Map();
      this.canonicalToAliases = new Map();
      this.aliasesStamp = -1;
    }
  }

  resolveFile(file: string): string {
    this.refreshIndex();
    if (this.byFile.has(file)) return file;
    this.refreshAliases();
    let cur = file;
    for (let hop = 0; hop < 5; hop += 1) {
      const next = this.aliasToCanonical.get(cur);
      if (!next || next === cur) break;
      cur = next;
      if (this.byFile.has(cur)) return cur;
    }
    return file;
  }

  aliasesOf(file: string): readonly string[] {
    this.refreshAliases();
    return this.canonicalToAliases.get(file) ?? [];
  }

  has(file: string): boolean {
    const canonical = this.resolveFile(file);
    return this.byFile.has(canonical);
  }

  get(file: string): PaintingMeta | null {
    const canonical = this.resolveFile(file);
    return this.byFile.get(canonical) ?? null;
  }

  getByRow(row: number): PaintingMeta | null {
    this.refreshIndex();
    return row >= 0 && row < this.list.length ? this.list[row] : null;
  }

  all(): readonly PaintingMeta[] {
    this.refreshIndex();
    return this.list;
  }

  getCatalogSearch(): CatalogSearch {
    this.refreshIndex();
    if (!this.catalogSearch) {
      this.catalogSearch = buildCatalogSearch(this.list);
    }
    return this.catalogSearch;
  }

  listStyles(): CountBucket[] {
    this.refreshIndex();
    if (!this.stylesSummary) {
      const counts = new Map<string, number>();
      for (const p of this.list) {
        const style = styleOf(p);
        if (style) counts.set(style, (counts.get(style) ?? 0) + 1);
      }
      this.stylesSummary = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count }));
    }
    return this.stylesSummary;
  }

  listMuseums(limit = 30): CountBucket[] {
    this.refreshIndex();
    if (!this.museumsSummary) {
      const counts = new Map<string, number>();
      for (const p of this.list) {
        if (!p.museum) continue;
        // Strip accession/catalogue suffixes like "Cleveland Museum of Art, 1930.197.a"
        const base = p.museum.replace(/,\s*[A-Z.\s]*\d.*$/, '').trim();
        if (!base) continue;
        counts.set(base, (counts.get(base) ?? 0) + 1);
      }
      this.museumsSummary = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count }));
    }
    return this.museumsSummary.slice(0, limit);
  }

  private ensureEmbeds(): Float32Array | null {
    this.refreshIndex();
    if (this.embedDims <= 0 || this.embedScale <= 0 || this.list.length === 0) return null;
    const now = Date.now();
    if (this.embedsCheckedAt > 0 && now - this.embedsCheckedAt < STAT_TTL_MS) return this.embeds;
    this.embedsCheckedAt = now;
    const embedsPath = path.join(this.swipeDir, 'embeds.bin');
    try {
      const stat = fs.statSync(embedsPath);
      if (this.embeds && stat.mtimeMs === this.embedsStamp) return this.embeds;
      const expectedBytes = this.list.length * this.embedDims;
      if (stat.size !== expectedBytes) {
        this.embeds = null;
        this.embedsStamp = -1;
        return null;
      }
      const raw = fs.readFileSync(embedsPath);
      if (raw.byteLength !== expectedBytes) {
        this.embeds = null;
        this.embedsStamp = -1;
        return null;
      }
      const i8 = new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      const floats = new Float32Array(i8.length);
      const unit = this.embedScale / 127;
      for (let i = 0; i < i8.length; i += 1) floats[i] = i8[i] * unit;
      this.embeds = floats;
      this.embedsStamp = stat.mtimeMs;
      return floats;
    } catch {
      this.embeds = null;
      this.embedsStamp = -1;
      return null;
    }
  }

  similarRows(row: number, limit = 12): SimilarHit[] {
    const embeds = this.ensureEmbeds();
    if (!embeds || row < 0 || row >= this.list.length) return [];
    const dims = this.embedDims;
    const total = this.list.length;
    const targetOff = row * dims;
    const scored: SimilarHit[] = [];
    for (let r = 0; r < total; r += 1) {
      if (r === row) continue;
      let dot = 0;
      const off = r * dims;
      for (let d = 0; d < dims; d += 1) dot += embeds[targetOff + d] * embeds[off + d];
      scored.push({ row: r, score: dot });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  getMany(files: string[]): PaintingMeta[] {
    this.refreshIndex();
    const out: PaintingMeta[] = [];
    const seen = new Set<string>();
    for (const f of files) {
      const p = this.get(f);
      if (p && !seen.has(p.file)) {
        seen.add(p.file);
        out.push(p);
      }
    }
    return out;
  }

  count(): number {
    this.refreshIndex();
    return this.list.length;
  }

  curatedBoards(): CuratedBoard[] {
    this.refreshIndex();
    return this.curated;
  }

  getCurated(slug: string): CuratedBoard | null {
    this.refreshIndex();
    return this.curated.find(b => b.slug === slug) ?? null;
  }

  sampleFiles(limit = 12): string[] {
    this.refreshIndex();
    return this.list.slice(0, limit).map(p => p.file);
  }

  samplePaintings(limit = 24): PaintingMeta[] {
    this.refreshIndex();
    return this.sample.slice(0, limit);
  }

  private refreshAbout() {
    const now = Date.now();
    if (this.aboutCheckedAt > 0 && now - this.aboutCheckedAt < STAT_TTL_MS) return;
    this.aboutCheckedAt = now;
    const aboutPath = path.join(this.swipeDir, 'about.json');
    try {
      const stamp = fs.statSync(aboutPath).mtimeMs;
      if (stamp === this.aboutStamp) return;
      this.aboutWorks = JSON.parse(fs.readFileSync(aboutPath, 'utf8')) as Record<string, PaintingAbout>;
      this.aboutStamp = stamp;
    } catch {
      this.aboutWorks = {};
      this.aboutStamp = -1;
    }
  }

  hasAbout(file: string): boolean {
    return this.getAbout(file) !== null;
  }

  getAbout(file: string): PaintingAbout | null {
    this.refreshAbout();
    const canonical = this.resolveFile(file);
    if (Object.hasOwn(this.aboutWorks, canonical)) return this.aboutWorks[canonical];
    if (file !== canonical && Object.hasOwn(this.aboutWorks, file)) return this.aboutWorks[file];
    for (const alias of this.aliasesOf(canonical)) {
      if (Object.hasOwn(this.aboutWorks, alias)) return this.aboutWorks[alias];
    }
    return null;
  }

  private refreshManifest() {
    const now = Date.now();
    if (this.manifestCheckedAt > 0 && now - this.manifestCheckedAt < STAT_TTL_MS) return;
    this.manifestCheckedAt = now;
    const manifestPath = path.join(path.dirname(this.swipeDir), 'manifest', 'museum.json');
    try {
      const stamp = fs.statSync(manifestPath).mtimeMs;
      if (stamp === this.manifestStamp) return;
      const entries = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ManifestEntry[];
      const map = new Map<string, HdMedia>();
      for (const entry of entries) {
        if (!entry?.ref) continue;
        // Original non-dimmed scan lives in `entry.scan` for dimmed works, or directly on `entry`.
        const scan = entry.scan ?? entry;
        if (!scan.file) continue;
        const copies = Array.isArray(scan.copies) ? scan.copies : [];
        const plateHd =
          copies.find(c => Math.max(c.width, c.height) >= 1800) ??
          (copies.length ? copies[copies.length - 1] : null);
        const wideCopies = Array.isArray(scan.crops?.wide?.copies) ? scan.crops.wide.copies : [];
        const wide1920 =
          wideCopies.find(c => c.width === 1920) ??
          wideCopies.find(c => c.width >= 1800) ??
          null;
        map.set(entry.ref, {
          hd: plateHd?.file ?? scan.file,
          hdWidth: plateHd?.width ?? scan.width ?? 1920,
          hdHeight: plateHd?.height ?? scan.height ?? 1080,
          ...(wide1920?.file ? { wide: wide1920.file } : {}),
          full: scan.file,
          fullWidth: scan.width ?? plateHd?.width ?? 1920,
          fullHeight: scan.height ?? plateHd?.height ?? 1080
        });
      }
      this.hdByRef = map;
      this.manifestStamp = stamp;
    } catch {
      this.hdByRef = new Map();
      this.manifestStamp = -1;
    }
  }

  getHdMedia(file: string): HdMedia | null {
    const match = TS_REF_RE.exec(file);
    if (!match) return null;
    this.refreshManifest();
    return this.hdByRef.get(match[1]) ?? null;
  }

  hasHd(file: string): boolean {
    return this.getHdMedia(file) !== null;
  }
}
