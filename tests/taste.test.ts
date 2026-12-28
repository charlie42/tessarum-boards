import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adaptiveProbeRatio,
  buildSwipeScorer,
  cosine,
  countDistinctClusters,
  createTasteEngine,
  decodeFeatures,
  decodeLookalikes
} from '../src/lib/taste';
import { countNearMisses, layoutTasteWall } from '../src/lib/tasteWall';
import { buildTasteProfile, extractCardArtists, swapTasteCardTile } from '../src/lib/tasteCard';
import { styleOf, topStyles } from '../src/lib/styles';
import type { Painting, RawIndex } from '../src/lib/types';
import { buildFixtureData } from './fixture';

function loadSpace() {
  const envDir = process.env.TEST_IMAGES_DIR;
  if (envDir && fs.existsSync(path.join(envDir, 'swipe', 'index.json'))) {
    const swipeDir = path.join(envDir, 'swipe');
    const index = JSON.parse(fs.readFileSync(path.join(swipeDir, 'index.json'), 'utf8')) as RawIndex;
    const embBuf = fs.readFileSync(path.join(swipeDir, 'embeds.bin'));
    const embArrayBuf = embBuf.buffer.slice(embBuf.byteOffset, embBuf.byteOffset + embBuf.byteLength);
    const nearPath = path.join(swipeDir, 'near.bin');
    const nearBuf = fs.existsSync(nearPath) ? fs.readFileSync(nearPath) : null;
    const nearArrayBuf = nearBuf
      ? nearBuf.buffer.slice(nearBuf.byteOffset, nearBuf.byteOffset + nearBuf.byteLength)
      : null;

    const paintings: Painting[] = index.items.map((item, row) => ({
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

    const space = decodeFeatures(index, embArrayBuf);
    const alike = decodeLookalikes(space, embArrayBuf, nearArrayBuf);
    return { paintings, space, alike };
  }

  const { index, paintings, embeds } = buildFixtureData();
  const embArrayBuf = new Uint8Array(embeds).buffer;
  const space = decodeFeatures(index, embArrayBuf);
  const alike = decodeLookalikes(space, embArrayBuf, null);
  return { paintings, space, alike };
}

describe('Explore diversity (two-flowers trap fix)', () => {
  const { paintings, space, alike } = loadSpace();
  const engine = createTasteEngine(space, paintings, alike);

  it('keeps feed diverse when a user only saved 2 similar flower paintings', () => {
    const flowerRows = paintings
      .filter(p => /still life with flowers|flowers in a/i.test(p.title))
      .map(p => p.row);
    expect(flowerRows.length).toBeGreaterThan(10);

    const first = flowerRows[0];
    const second = flowerRows.find(r => r !== first && cosine(space, first, r) > 0.65)!;
    expect(second).toBeDefined();

    const clusters = countDistinctClusters(space, [first, second]);
    expect(clusters).toBe(1);
    expect(adaptiveProbeRatio(clusters)).toBe(0.5);

    const taken = new Set<number>([first, second]);
    const screen: number[] = [];
    const picks = engine.feed(
      {
        positives: [
          { row: first, weight: 1.4, time: 100, age: 1 },
          { row: second, weight: 1.4, time: 200, age: 0 }
        ],
        negatives: []
      },
      taken,
      screen,
      24
    );

    expect(picks.length).toBe(24);
    const flowerLike = picks.filter(
      p => Math.max(cosine(space, p.row, first), cosine(space, p.row, second)) > 0.56
    );
    const nonFlower = picks.length - flowerLike.length;
    expect(nonFlower).toBeGreaterThanOrEqual(9);
    expect(flowerLike.length).toBeGreaterThanOrEqual(6);
  });

  it('cools down ignored seeds via session impression fatigue without permanently banning them', () => {
    const flowers = paintings.find(p => /still life with flowers/i.test(p.title))!;
    const seascape = paintings.find(p => /storm|rough sea/i.test(p.title))!;
    const interior = paintings.find(p => /hammershøi/i.test(p.artist))!;

    const fatigue = new Map<number, number>([[flowers.row, 20]]);
    let flowerPicked = 0;
    let otherPicked = 0;
    for (let trial = 0; trial < 4; trial += 1) {
      const picks = engine.feed(
        {
          positives: [
            { row: flowers.row, weight: 1.4, time: 100, age: 2 },
            { row: seascape.row, weight: 1.4, time: 100, age: 2 },
            { row: interior.row, weight: 1.4, time: 100, age: 2 }
          ],
          negatives: []
        },
        new Set([flowers.row, seascape.row, interior.row]),
        [],
        20,
        fatigue
      );
      for (const p of picks) {
        if (p.seedRow === flowers.row) flowerPicked += 1;
        else if (p.seedRow !== null) otherPicked += 1;
      }
    }
    expect(otherPicked).toBeGreaterThan(flowerPicked * 2);
  });
});

describe('Swipe scorer (unlocks cleanly at 10 likes even with 0 passes)', () => {
  const { paintings, space } = loadSpace();

  it('produces strong ranked matches and a Taste Profile with 10 likes and 0 left swipes', () => {
    const friedrichRows = paintings
      .filter(p => /Caspar David Friedrich/i.test(p.artist))
      .slice(0, 10)
      .map(p => p.row);
    expect(friedrichRows.length).toBe(10);

    const scorer = buildSwipeScorer(space, paintings, friedrichRows, []);
    expect(scorer.hasModel).toBe(true);

    const exclude = new Set(friedrichRows);
    const matches = scorer.rankedMatches(exclude, 40);
    expect(matches.length).toBe(40);
    expect(matches.every(r => !exclude.has(r))).toBe(true);

    const profile = buildTasteProfile(paintings, space, scorer, friedrichRows);
    expect(profile.paintings.length).toBe(6);
    expect(profile.paintings.every(p => friedrichRows.includes(p.row))).toBe(true);
    expect(profile.swapCandidates.length).toBe(10);
    expect(profile.likedArtists).toContain('Caspar David Friedrich');
    expect(profile.styles).toEqual(['Romanticism']);
  });

  it('prioritizes the latest round for initial tiles and cycles latest spares before earlier likes without duplicates', () => {
    const round1 = paintings
      .filter(p => /still life with flowers|flowers in a/i.test(p.title))
      .slice(0, 10)
      .map(p => p.row);
    const round1Set = new Set(round1);
    const round2 = paintings
      .filter(p => /Caspar David Friedrich/i.test(p.artist) && !round1Set.has(p.row))
      .slice(0, 10)
      .map(p => p.row);

    expect(round1.length).toBe(10);
    expect(round2.length).toBe(10);

    const allLikes = [...round1, ...round2];
    const scorer = buildSwipeScorer(space, paintings, allLikes, []);
    const profile = buildTasteProfile(paintings, space, scorer, allLikes, 10);

    const round2Set = new Set(round2);
    expect(profile.paintings.length).toBe(6);
    expect(profile.paintings.every(p => round2Set.has(p.row))).toBe(true);
    expect(profile.swapCandidates.length).toBe(20);

    // Swap slot 0 through all 14 spare paintings: first 4 must come from round 2, next 10 from round 1, then wrap back.
    const originalFile = profile.paintings[0].file;
    let current = profile.paintings;
    const seenInSlot0: number[] = [];

    for (let click = 0; click < 14; click += 1) {
      current = swapTasteCardTile(current, profile.swapCandidates, 0);
      expect(new Set(current.map(p => p.file)).size).toBe(6);
      seenInSlot0.push(current[0].row);
    }

    expect(seenInSlot0.slice(0, 4).every(r => round2Set.has(r))).toBe(true);
    expect(seenInSlot0.slice(4, 14).every(r => round1Set.has(r))).toBe(true);

    // Next click wraps back to the original painting in slot 0.
    current = swapTasteCardTile(current, profile.swapCandidates, 0);
    expect(current[0].file).toBe(originalFile);

    // Swapping multiple different slots never produces duplicates and updates card artists.
    let multi = profile.paintings;
    multi = swapTasteCardTile(multi, profile.swapCandidates, 0);
    multi = swapTasteCardTile(multi, profile.swapCandidates, 2);
    multi = swapTasteCardTile(multi, profile.swapCandidates, 5);
    expect(new Set(multi.map(p => p.file)).size).toBe(6);

    // Swap slot 0 into round 1 and verify extractCardArtists reflects the displayed paintings.
    let customized = profile.paintings;
    for (let i = 0; i < 5; i += 1) {
      customized = swapTasteCardTile(customized, profile.swapCandidates, 0);
    }
    expect(round1Set.has(customized[0].row)).toBe(true);
    const updatedArtists = extractCardArtists(customized, profile.swapCandidates);
    expect(updatedArtists.length).toBeGreaterThan(0);
    expect(updatedArtists).toContain('Caspar David Friedrich');

    // No-op when there are no spare candidates.
    const small = profile.paintings;
    expect(swapTasteCardTile(small, small, 0)).toBe(small);
  });
});

describe('Schools & styles', () => {
  const style = (artist: string, date = '') => styleOf({ artist, date });

  it('labels artists across spelling variants, workshops, and joint credits', () => {
    expect(style('Christen Købke')).toBe('Danish Golden Age');
    expect(style('Rembrandt van Rijn, workshop and Rembrandt van Rijn')).toBe('Dutch Golden Age');
    expect(style('Studio of Sir Peter Paul Rubens')).toBe('Flemish Baroque');
    expect(style('El Greco (Domenikos Theotokopoulos)')).toBe('Mannerism');
    expect(style('Unknown (Korea, Joseon dynasty (1392−1910) or Japanese colonial period)')).toBe('Korean Painting');
  });

  it('labels joint credits only when every painter belongs to the same school', () => {
    expect(style('Jan van der Heyden and Adriaen van de Velde')).toBe('Dutch Golden Age');
    expect(style('Joos de Momper (II) and Jan Brueghel (I)')).toBe('Flemish Baroque');
    expect(style('Caspar Netscher and Anthony van Dyck')).toBeNull();
    expect(style('Henry Bone, Titian')).toBeNull();
    expect(style('Unknown artist and Guido Reni')).toBeNull();
  });

  it('leaves unknown artists unlabeled unless the museum dates a Dutch work to the 1600s', () => {
    expect(style('Unknown artist', '1650')).toBeNull();
    expect(style('Somebody Unlisted')).toBeNull();
    expect(style('Imitator of Vincent van Gogh')).toBeNull();
    expect(style('Unknown artist, Northern Netherlands', '1650–1699')).toBe('Dutch Golden Age');
    expect(style('Unknown artist, Northern Netherlands', '1650 − 1699')).toBe('Dutch Golden Age');
    expect(style('Unknown artist, Northern Netherlands', '1650 - 1699')).toBe('Dutch Golden Age');
    expect(style('Unknown artist, Northern Netherlands', '1750–1800')).toBeNull();
  });

  it('keeps labels to the years a movement covers', () => {
    expect(style('André Derain', '1906')).toBe('Fauvism');
    expect(style('André Derain', '1923-1927')).toBeNull();
    expect(style('Henri Matisse')).toBeNull();
    expect(style('Frans Hals', '1800–1878')).toBeNull();
    expect(style('Frans Hals')).toBe('Dutch Golden Age');
    expect(style('George Inness', 'c. 1856')).toBeNull();
    expect(style('George Inness', '1891')).toBe('Tonalism');
  });

  it('does not mix up namesakes, prints, or works the museum calls an imitation', () => {
    expect(style('Frans van Mieris (I)', '1660')).toBe('Dutch Golden Age');
    expect(style('Frans van Mieris (II)', '1715')).toBeNull();
    expect(style('Unknown (China, Ming dynasty (1368–1644))')).toBe('Chinese Woodblock Prints');
    expect(style('Rembrandt van Rijn and Workshop (Probably Govaert Flinck)')).toBe('Dutch Golden Age');
    expect(styleOf({ file: 'cle-1916-1036.jpg', artist: 'Joseph Mallord William Turner', date: 'after 1846' })).toBeNull();
  });

  it('sorts Indian works into the schools the museum names', () => {
    const work = (id: string, artist: string, date = '') => styleOf({ file: `cle-${id}.jpg`, artist, date });
    expect(work('0', 'Northern India')).toBe('Pahari Painting');
    expect(work('0', 'Northwestern India')).toBe('Rajput Painting');
    expect(work('2013-312', 'Northern India', 'c. 1620s')).toBe('Mughal Painting');
    expect(work('2013-291', 'India', 'c. 1720–1730')).toBe('Deccan Painting');
    expect(work('0', 'Eastern India', 'c. 1890')).toBe('Kalighat Painting');
    expect(work('0', 'Eastern India', '1900s')).toBe('Madhubani Painting');
    expect(work('0', 'India')).toBe('Indian Painting');
  });

  it('ranks the most common styles first', () => {
    const works = ['Claude Monet', 'Christen Købke', 'Wilhelm Bendz', 'Nobody'].map(artist => ({ artist, date: '' }));
    expect(topStyles(works)).toEqual(['Danish Golden Age', 'Impressionism']);
  });
});

describe('Taste Card mosaic', () => {
  it('keeps every painting in its own proportions, inside the box, without overlaps', () => {
    for (const aspects of [[1.3, 1.2, 0.76, 1.4, 1.36, 1.1], [4.2, 0.35, 1, 0.7, 2.4, 0.5], [0.7]]) {
      for (const target of [0.8, 1.25]) {
        const { aspect, tiles } = layoutTasteWall(aspects, target, 0.014);
        expect(tiles).toHaveLength(aspects.length);
        tiles.forEach((t, i) => {
          expect(Math.abs(((t.w / t.h) * aspect) / aspects[i] - 1)).toBeLessThan(0.01);
          expect(Math.min(t.x, t.y)).toBeGreaterThanOrEqual(0);
          expect(Math.max(t.x + t.w, t.y + t.h)).toBeLessThanOrEqual(1 + 1e-9);
          for (const o of tiles.slice(i + 1)) {
            const apart = t.x + t.w < o.x || o.x + o.w < t.x || t.y + t.h < o.y || o.y + o.h < t.y;
            expect(apart).toBe(true);
          }
        });
      }
    }
  });

  it('avoids gaps that nearly line up', () => {
    // Two portraits over two landscapes used to leave seams a few pixels apart.
    const { aspect, tiles } = layoutTasteWall([0.81, 0.8, 1.4, 1.25, 0.76, 0.78], 1.4, 0.014);
    const square = tiles.map(t => ({ ...t, y: t.y / aspect, h: t.h / aspect }));
    expect(countNearMisses(square, 0.014)).toBe(0);
  });
});
