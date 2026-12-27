import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { Painting, RawIndex, RawIndexItem } from '../src/lib/types';

// Deterministic PRNG (Mulberry32) so tests never flake.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIMS = 128;
const SCALE = 0.25;

interface ClusterDef {
  id: number;
  items: { title: string; artist: string; date: string; museum: string }[];
}

function buildSyntheticItems(): { items: RawIndexItem[]; clusters: number[] } {
  const specs: ClusterDef[] = [
    {
      // Cluster 0: Flower still lifes (14 paintings, visually tight)
      id: 0,
      items: Array.from({ length: 14 }, (_, i) => ({
        title: i % 2 === 0 ? `Still Life with Flowers in a Glass Vase ${i + 1}` : `Flowers in a Terracotta Vase ${i + 1}`,
        artist: i % 3 === 0 ? 'Rachel Ruysch' : i % 3 === 1 ? 'Jan Davidsz. de Heem' : 'Ambrosius Bosschaert',
        date: String(1660 + i * 3),
        museum: 'Rijksmuseum'
      }))
    },
    {
      // Cluster 1: Northern Romanticism / Friedrich (14 paintings)
      id: 1,
      items: [
        ...Array.from({ length: 10 }, (_, i) => ({
          title: i % 2 === 0 ? `Moonlight over the Baltic Coast ${i + 1}` : `Misty Mountain Ridge ${i + 1}`,
          artist: 'Caspar David Friedrich',
          date: String(1815 + i * 2),
          museum: i % 2 === 0 ? 'National Gallery of Art' : 'Rijksmuseum'
        })),
        { title: 'Moonlight Landscape in the Alps', artist: 'Carl Gustav Carus', date: '1828', museum: 'National Gallery of Art' },
        { title: 'Moonlight over Bergen Harbour', artist: 'Johan Christian Dahl', date: '1832', museum: 'SMK' },
        { title: 'Moonlight on a Quiet Fjord', artist: 'Johan Christian Dahl', date: '1836', museum: 'SMK' },
        { title: 'Moonlight through Birch Trees', artist: 'Ladislav Mednyánszky', date: '1892', museum: 'Slovak National Gallery' }
      ]
    },
    {
      // Cluster 2: Quiet Danish interiors (14 paintings)
      id: 2,
      items: [
        ...Array.from({ length: 8 }, (_, i) => ({
          title: `Interior in Strandgade with Sunlight ${i + 1}`,
          artist: 'Vilhelm Hammershøi',
          date: String(1898 + i),
          museum: 'SMK'
        })),
        { title: 'Morning View of Frederiksborg Castle', artist: 'Christen Købke', date: '1835', museum: 'SMK' },
        { title: 'The North Gate of the Citadel', artist: 'Christen Købke', date: '1834', museum: 'SMK' },
        { title: 'A View through Three Arches', artist: 'C.W. Eckersberg', date: '1816', museum: 'SMK' },
        { title: 'Marine off Kronborg', artist: 'C.W. Eckersberg', date: '1830', museum: 'SMK' },
        { title: 'Interior with a Woman Reading', artist: 'Carl Holsøe', date: '1902', museum: 'SMK' },
        { title: 'Interior with Sunlit Window', artist: 'Peter Ilsted', date: '1908', museum: 'SMK' }
      ]
    },
    {
      // Cluster 3: Storms & Dutch seascapes (14 paintings)
      id: 3,
      items: [
        ...Array.from({ length: 6 }, (_, i) => ({
          title: `Storm at Sea with Sailing Vessels ${i + 1}`,
          artist: i % 2 === 0 ? 'Jacob van Ruisdael' : 'Willem van de Velde',
          date: String(1655 + i * 4),
          museum: 'Rijksmuseum'
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          title: `Rough Sea under Dark Clouds ${i + 1}`,
          artist: 'J.M.W. Turner',
          date: String(1830 + i * 3),
          museum: 'National Gallery of Art'
        })),
        { title: 'Tempest off the Coast', artist: 'Salomon van Ruysdael', date: '1650', museum: 'Rijksmuseum' },
        { title: 'Moonlight over Rough Sea', artist: 'Aert van der Neer', date: '1658', museum: 'Rijksmuseum' },
        { title: 'Moonlight on the Amstel', artist: 'George Hendrik Breitner', date: '1890', museum: 'Rijksmuseum' },
        { title: 'Evening Canal in Amsterdam', artist: 'George Hendrik Breitner', date: '1893', museum: 'Rijksmuseum' }
      ]
    },
    {
      // Cluster 4: Dutch Golden Age portraits & genre (36 paintings at Rijksmuseum)
      id: 4,
      items: [
        ...Array.from({ length: 12 }, (_, i) => ({
          title: `Portrait of a Scholar in Shadow ${i + 1}`,
          artist: 'Rembrandt van Rijn',
          date: String(1635 + i * 2),
          museum: 'Rijksmuseum'
        })),
        ...Array.from({ length: 8 }, (_, i) => ({
          title: `Woman by a Window in Blue ${i + 1}`,
          artist: 'Johannes Vermeer',
          date: String(1660 + i),
          museum: 'Rijksmuseum'
        })),
        ...Array.from({ length: 16 }, (_, i) => ({
          title: i < 4 ? `Winter Moonlight on the Ice ${i + 1}` : `Dutch Winter River with Skaters ${i + 1}`,
          artist: i % 2 === 0 ? 'Hendrick Avercamp' : 'Jan Steen',
          date: String(1620 + i * 2),
          museum: 'Rijksmuseum'
        }))
      ]
    },
    {
      // Cluster 5: Impressionism, American & landscapes (28 paintings)
      id: 5,
      items: [
        ...Array.from({ length: 7 }, (_, i) => ({
          title: `Water Lilies at Dusk ${i + 1}`,
          artist: 'Claude Monet',
          date: String(1899 + i),
          museum: 'Cleveland Museum of Art'
        })),
        ...Array.from({ length: 7 }, (_, i) => ({
          title: `Garden Path in Summer Light ${i + 1}`,
          artist: 'Pierre-Auguste Renoir',
          date: String(1876 + i),
          museum: 'National Gallery of Art'
        })),
        ...Array.from({ length: 7 }, (_, i) => ({
          title: `Sierra Nevada Valley at Sunset ${i + 1}`,
          artist: 'Albert Bierstadt',
          date: String(1865 + i),
          museum: 'National Gallery of Art'
        })),
        ...Array.from({ length: 7 }, (_, i) => ({
          title: `Plains Camp along the River ${i + 1}`,
          artist: 'George Catlin',
          date: String(1832 + i),
          museum: 'National Gallery of Art'
        }))
      ]
    }
  ];

  const items: RawIndexItem[] = [];
  const clusters: number[] = [];
  let n = 0;
  for (const cluster of specs) {
    for (const item of cluster.items) {
      n += 1;
      const file = `fx-${String(n).padStart(4, '0')}.jpg`;
      const w = n % 3 === 0 ? 1000 : 800;
      const h = n % 3 === 0 ? 750 : 1040;
      items.push([
        file,
        item.title,
        item.artist,
        item.date,
        item.museum,
        `https://example.org/works/${n}`,
        w,
        h
      ]);
      clusters.push(cluster.id);
    }
  }
  return { items, clusters };
}

export function buildFixtureData(): {
  index: RawIndex;
  paintings: Painting[];
  embeds: Buffer;
  near: Buffer;
} {
  const { items, clusters } = buildSyntheticItems();
  const rand = mulberry32(20261227);
  const clusterCount = 6;
  const blockSize = Math.floor(DIMS / clusterCount);

  // Tight clusters for 0 (flowers) and 1 (Friedrich) plus diverse random directions
  // across the rest of the catalog so diversity/crowding tests behave like a real collection.
  const embeds = Buffer.alloc(items.length * DIMS);
  const vec = new Float32Array(DIMS);
  const clusterAnchors: Float32Array[] = Array.from({ length: clusterCount }, (_, cid) => {
    const a = new Float32Array(DIMS);
    const start = cid * blockSize;
    for (let d = 0; d < blockSize; d += 1) a[start + d] = 1;
    return a;
  });

  for (let r = 0; r < items.length; r += 1) {
    const cid = clusters[r];
    const anchor = clusterAnchors[cid];
    // Flowers (0), Friedrich (1), Interiors (2), Seascapes (3) share tighter similarity for
    // seed/taste tests; broader groups (4, 5) span many distinct visual styles across all 128 dims.
    const anchorWeight = cid <= 1 ? 0.85 : cid <= 3 ? 0.55 : 0.12;
    const noiseWeight = cid <= 1 ? 0.35 : cid <= 3 ? 0.85 : 1.0;
    for (let d = 0; d < DIMS; d += 1) {
      vec[d] = anchor[d] * anchorWeight + (rand() * 2 - 1) * noiseWeight;
    }
    let norm = 0;
    for (let d = 0; d < DIMS; d += 1) norm += vec[d] * vec[d];
    norm = Math.sqrt(norm) || 1;
    const off = r * DIMS;
    for (let d = 0; d < DIMS; d += 1) {
      const q = Math.max(-127, Math.min(127, Math.round((vec[d] / norm) / SCALE * 127)));
      embeds.writeInt8(q, off + d);
    }
  }

  // Empty near.bin header (0 edges) -> decodeLookalikes safely builds lookalikes directly or leaves empty.
  const near = Buffer.alloc(4);
  near.writeUInt32LE(0, 0);

  const index: RawIndex = { dims: DIMS, scale: SCALE, items };
  const paintings: Painting[] = items.map((item, row) => ({
    row,
    file: item[0],
    title: item[1],
    artist: item[2],
    date: item[3],
    museum: item[4],
    page: item[5],
    width: item[6] || 800,
    height: item[7] || 1000
  }));

  return { index, paintings, embeds, near };
}

export async function createTempImagesFixture(): Promise<{
  imagesDir: string;
  sampleFiles: string[];
  cleanup: () => void;
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessarum-boards-test-'));
  const swipeDir = path.join(dir, 'swipe');
  const wallDir = path.join(dir, 'swipe-wall');
  fs.mkdirSync(swipeDir, { recursive: true });
  fs.mkdirSync(wallDir, { recursive: true });

  const { index, embeds } = buildFixtureData();
  fs.writeFileSync(path.join(swipeDir, 'index.json'), JSON.stringify(index));
  fs.writeFileSync(path.join(swipeDir, 'embeds.bin'), embeds);
  fs.writeFileSync(path.join(swipeDir, 'lives.json'), JSON.stringify({ 'Vilhelm Hammershøi': '1864-1916' }));
  fs.writeFileSync(
    path.join(swipeDir, 'about.json'),
    JSON.stringify({
      [index.items[0][0]]: {
        from: 'Rijksmuseum',
        text: 'A classic Dutch floral still life.',
        medium: 'Oil on canvas'
      }
    })
  );

  // Create real tiny JPEG images for the first 12 files so Sharp OG rendering works cleanly.
  const colors = [
    { r: 78, g: 64, b: 56 },
    { r: 44, g: 58, b: 74 },
    { r: 96, g: 76, b: 54 },
    { r: 52, g: 68, b: 58 }
  ];
  const sampleFiles = index.items.slice(0, 12).map(r => r[0]);
  await Promise.all(
    sampleFiles.map(async (file, i) => {
      const buf = await sharp({
        create: { width: 120, height: 150, channels: 3, background: colors[i % colors.length] }
      })
        .jpeg({ quality: 80 })
        .toBuffer();
      fs.writeFileSync(path.join(swipeDir, file), buf);
      fs.writeFileSync(path.join(wallDir, file), buf);
    })
  );

  return {
    imagesDir: dir,
    sampleFiles,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}
