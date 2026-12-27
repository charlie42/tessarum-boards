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
    slug: 'quiet-interiors',
    name: 'Quiet Interiors',
    subtitle: 'Vilhelm Hammershøi, Carl Holsøe, Peter Ilsted & sunlit rooms',
    match: p =>
      /\b(interi[oø]r|drawing room|living room|parlou?r|sitting room|bedroom|bedchamber|attic room|reading room|dining room|music room|dagligstuen|stue|boereninterieur|binnenhuis)\b/i.test(
        p.title
      ) &&
      !/\b(church|cathedral|chapel|capella|kerk|saint peter|st\.?\s*peter|basilica|pantheon|colosseum|synagogue|temple|mosque|abbey|cloister|crypt|forest|wood|barn|stable|tavern|inn|banquet|feast|party|merry|company|brothel|guardroom|prison|cellar|market|shop|factory|theatre|opera|palace hall|throne|coronation|battle|crowd|view from|portrait|tric-trac|nude)\b/i.test(
        p.title
      )
  },
  {
    slug: 'northern-romanticism',
    name: 'Northern Romanticism',
    subtitle: 'Caspar David Friedrich, Carl Gustav Carus & Johan Christian Dahl',
    match: p => /caspar david friedrich|carl gustav carus|johan christian dahl/i.test(p.artist)
  },
  {
    slug: 'nocturnes-and-moonlight',
    name: 'Nocturnes & Moonlight',
    subtitle: 'Night skies, moonlit coasts, and candlelit scenes',
    match: p => /\b(moonlight|moonlit|nocturne|night|twilight|dusk|evening sky)\b/i.test(p.title)
  },
  {
    slug: 'storms-at-sea',
    name: 'Storms at Sea',
    subtitle: 'Sailing ships, rough waters, and Dutch marine painting',
    match: p => /\b(storm|tempest|rough sea|shipwreck|gale|squall|sea with|waves)\b/i.test(p.title)
  },
  {
    slug: 'winter-light',
    name: 'Winter Light',
    subtitle: 'Snowy villages, frozen rivers, and skaters',
    match: p => /\b(winter|snow|frozen|ice|skater|skating)\b/i.test(p.title)
  },
  {
    slug: 'danish-golden-age',
    name: 'Danish Golden Age',
    subtitle: 'Christen Købke, C.W. Eckersberg & SMK Copenhagen',
    match: p => /christen købke|eckersberg|constantin hansen|jørgen roed|martin rørbye/i.test(p.artist)
  }
];

export class PaintingPool {
  private indexStamp = -1;
  private aboutStamp = -1;
  private byFile = new Map<string, PaintingMeta>();
  private list: PaintingMeta[] = [];
  private aboutWorks: Record<string, PaintingAbout> = {};
  private curated: CuratedBoard[] = [];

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
      this.indexStamp = stamp;
    } catch {
      this.byFile = new Map();
      this.list = [];
      this.curated = [];
      this.indexStamp = -1;
    }
  }

  private buildCurated(list: PaintingMeta[]): CuratedBoard[] {
    return CURATED_SPECS.map(spec => {
      const matched = list.filter(spec.match).slice(0, 36).map(p => p.file);
      return {
        slug: spec.slug,
        name: spec.name,
        subtitle: spec.subtitle,
        files: matched,
        covers: matched.slice(0, 3)
      };
    }).filter(board => board.files.length >= 6);
  }

  has(file: string): boolean {
    this.refreshIndex();
    return this.byFile.has(file);
  }

  get(file: string): PaintingMeta | null {
    this.refreshIndex();
    return this.byFile.get(file) ?? null;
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
