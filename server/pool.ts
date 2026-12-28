import fs from 'node:fs';
import path from 'node:path';

export interface PaintingMeta {
  file: string;
  title: string;
  artist: string;
  date: string;
  museum: string;
  page: string;
  width: number;
  height: number;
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

export class PaintingPool {
  private indexStamp = -1;
  private aboutStamp = -1;
  private byFile = new Map<string, PaintingMeta>();
  private list: PaintingMeta[] = [];
  private aboutWorks: Record<string, PaintingAbout> = {};
  private curated: CuratedBoard[] = [];
  private sample: PaintingMeta[] = [];

  constructor(private readonly swipeDir: string) {}

  private refreshIndex() {
    const file = path.join(this.swipeDir, 'index.json');
    try {
      const stamp = fs.statSync(file).mtimeMs;
      if (stamp === this.indexStamp) return;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as RawIndex;
      const map = new Map<string, PaintingMeta>();
      const list: PaintingMeta[] = [];
      for (const item of raw.items) {
        const meta: PaintingMeta = {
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
      this.curated = this.buildCurated(list);
      this.sample = this.buildSample(list, 24);
      this.indexStamp = stamp;
    } catch {
      this.byFile = new Map();
      this.list = [];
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

  has(file: string): boolean {
    this.refreshIndex();
    return this.byFile.has(file);
  }

  get(file: string): PaintingMeta | null {
    this.refreshIndex();
    return this.byFile.get(file) ?? null;
  }

  getMany(files: string[]): PaintingMeta[] {
    this.refreshIndex();
    const out: PaintingMeta[] = [];
    for (const f of files) {
      const p = this.byFile.get(f);
      if (p) out.push(p);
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

  getAbout(file: string): PaintingAbout | null {
    const aboutPath = path.join(this.swipeDir, 'about.json');
    try {
      const stamp = fs.statSync(aboutPath).mtimeMs;
      if (stamp !== this.aboutStamp) {
        this.aboutWorks = JSON.parse(fs.readFileSync(aboutPath, 'utf8')) as Record<string, PaintingAbout>;
        this.aboutStamp = stamp;
      }
    } catch {
      this.aboutWorks = {};
      this.aboutStamp = -1;
    }
    return Object.hasOwn(this.aboutWorks, file) ? this.aboutWorks[file] : null;
  }
}
