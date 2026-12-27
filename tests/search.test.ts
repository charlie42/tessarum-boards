import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCatalogSearch, foldText } from '../src/lib/search';
import type { Painting, RawIndex } from '../src/lib/types';
import { buildFixtureData } from './fixture';

function loadPaintings(): Painting[] {
  const envDir = process.env.TEST_IMAGES_DIR;
  if (envDir) {
    const indexPath = path.join(envDir, 'swipe', 'index.json');
    if (fs.existsSync(indexPath)) {
      const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as RawIndex;
      return raw.items.map((item, row) => ({
        row,
        file: item[0],
        title: item[1] || '',
        artist: item[2] || '',
        date: item[3] || '',
        museum: item[4] || '',
        page: item[5] || '',
        width: item[6] || 800,
        height: item[7] || 1000
      }));
    }
  }
  return buildFixtureData().paintings;
}

describe('foldText', () => {
  it('folds Nordic, German, and Polish letters plus diacritics', () => {
    expect(foldText('Vilhelm Hammershøi')).toBe('vilhelm hammershoi');
    expect(foldText('Christen Købke')).toBe('christen kobke');
    expect(foldText('Ladislav Mednyánszky')).toBe('ladislav mednyanszky');
    expect(foldText('C.W. Eckersberg')).toBe('cw eckersberg');
    expect(foldText('Albrecht Dürer')).toBe('albrecht durer');
  });
});

describe('MiniSearch fuzzy artist & painting search', () => {
  const paintings = loadPaintings();
  const catalog = buildCatalogSearch(paintings);

  const artistCases: [string, RegExp][] = [
    ['hammershoi', /Vilhelm Hammershøi/i],
    ['hamershoi', /Vilhelm Hammershøi/i],
    ['hammershoy', /Vilhelm Hammershøi/i],
    ['vilhem hammershoi', /Vilhelm Hammershøi/i],
    ['kobke', /Christen Købke/i],
    ['christen kobke', /Christen Købke/i],
    ['friedrich', /Caspar David Friedrich/i],
    ['freidrich', /Caspar David Friedrich/i],
    ['fredrich', /Caspar David Friedrich/i],
    ['casper friedrich', /Caspar David Friedrich/i],
    ['rembrandt', /Rembrandt/i],
    ['rembrant', /Rembrandt/i],
    ['mednyanszky', /Mednyánszky/i],
    ['mednyansky', /Mednyánszky/i],
    ['medniansky', /Mednyánszky/i],
    ['cw eckersberg', /Eckersberg/i],
    ['eckersberg', /Eckersberg/i],
    ['ekersberg', /Eckersberg/i],
    ['renoir', /Renoir/i],
    ['renoer', /Renoir/i],
    ['catlin', /George Catlin/i],
    ['catlen', /George Catlin/i],
    ['dahl', /Johan Christian Dahl/i],
    ['carus', /Carl Gustav Carus/i],
    ['breitner', /Breitner/i],
    ['briitner', /Breitner/i],
    ['hamm', /Vilhelm Hammershøi/i],
    ['ruisdael', /Ruisdael|Ruysdael/i],
    ['ruysdael', /Ruisdael|Ruysdael/i],
    ['vermeer', /Vermeer/i],
    ['vermer', /Vermeer/i],
    ['monet', /Monet/i],
    ['monat', /Monet/i],
    ['turner', /Turner/i],
    ['bierstadt', /Bierstadt/i],
    ['beirstadt', /Bierstadt/i]
  ];

  for (const [query, expected] of artistCases) {
    it(`finds ${expected} for query "${query}"`, () => {
      const result = catalog.search(query);
      expect(result.artists.length).toBeGreaterThan(0);
      expect(result.artists.slice(0, 3).some(a => expected.test(a.name))).toBe(true);
      expect(result.rows.length).toBeGreaterThan(0);
    });
  }

  it('finds paintings by title keyword and museum', () => {
    const moon = catalog.search('moonlight');
    expect(moon.rows.length).toBeGreaterThan(10);
    const rijks = catalog.search('rijksmuseum');
    expect(rijks.rows.length).toBeGreaterThan(50);
  });

  it('returns empty results for gibberish without false positives', () => {
    expect(catalog.search('zzxqjvkpw').rows.length).toBe(0);
    expect(catalog.search('zzxqjvkpw').artists.length).toBe(0);
  });

  it('does not treat visual mood queries like "dark floral" as artist queries or noisy OR matches', () => {
    const res = catalog.search('dark floral');
    expect(res.isArtistQuery).toBe(false);
    expect(res.rows.length).toBe(0);
  });
});
