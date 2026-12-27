#!/usr/bin/env tsx
/**
 * Generates a small self-contained sample dataset in ./images so anyone cloning
 * the repository can run `yarn dev` immediately without the full museum archive.
 *
 * Usage:
 *   yarn sample-data [--out <dir>] [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { buildFixtureData } from '../tests/fixture.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv: string[]): { outDir: string; force: boolean } {
  let outDir = process.env.IMAGES_DIR || './images';
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force' || arg === '-f') {
      force = true;
    } else if (arg === '--out') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        console.error('Error: --out requires a directory path.\nUsage: yarn sample-data [--out <dir>] [--force]');
        process.exit(1);
      }
      outDir = next;
      i += 1;
    } else if (arg.startsWith('--out=')) {
      const val = arg.slice('--out='.length);
      if (!val) {
        console.error('Error: --out requires a directory path.\nUsage: yarn sample-data [--out <dir>] [--force]');
        process.exit(1);
      }
      outDir = val;
    } else {
      console.error(`Unknown argument: ${arg}\nUsage: yarn sample-data [--out <dir>] [--force]`);
      process.exit(1);
    }
  }
  return { outDir, force };
}

function hasExistingFiles(dir: string): boolean {
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).some(name => !name.startsWith('.'));
}

const { outDir, force } = parseArgs(process.argv.slice(2));
const imagesDir = path.resolve(ROOT, outDir);
const swipeDir = path.join(imagesDir, 'swipe');
const wallDir = path.join(imagesDir, 'swipe-wall');

if (!force && (hasExistingFiles(swipeDir) || hasExistingFiles(wallDir))) {
  console.error(
    `Refusing to overwrite existing painting data in ${imagesDir}. Pass --force to overwrite, or --out <dir> for a different folder.`
  );
  process.exit(1);
}

fs.mkdirSync(swipeDir, { recursive: true });
fs.mkdirSync(wallDir, { recursive: true });

const { index, embeds } = buildFixtureData();
fs.writeFileSync(path.join(swipeDir, 'index.json'), JSON.stringify(index));
fs.writeFileSync(path.join(swipeDir, 'embeds.bin'), embeds);
fs.writeFileSync(
  path.join(swipeDir, 'lives.json'),
  JSON.stringify({
    'Vilhelm Hammershøi': '1864-1916',
    'Caspar David Friedrich': '1774-1840',
    'Christen Købke': '1810-1848',
    'Rembrandt van Rijn': '1606-1669',
    'Johannes Vermeer': '1632-1675'
  })
);
fs.writeFileSync(path.join(swipeDir, 'about.json'), JSON.stringify({}));

const palettes = [
  ['#3f352e', '#6f5c4a'],
  ['#253240', '#4d647a'],
  ['#4e4234', '#8b7961'],
  ['#2d3b32', '#5b7263'],
  ['#3a2f3d', '#6e5b73'],
  ['#423a2c', '#7c6f52']
];

let created = 0;
for (let i = 0; i < index.items.length; i += 1) {
  const [file, title, artist, , , , w = 800, h = 1000] = index.items[i];
  const [c1, c2] = palettes[i % palettes.length];
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#g)"/>
    <rect x="44" y="44" width="${w - 88}" height="${h - 88}" fill="none" stroke="rgba(237,234,227,0.18)" stroke-width="2"/>
    <text x="${w / 2}" y="${h / 2 - 14}" text-anchor="middle" fill="rgba(237,234,227,0.85)" font-family="sans-serif" font-size="26">${title.replace(/[<>&"]/g, '').slice(0, 34)}</text>
    <text x="${w / 2}" y="${h / 2 + 24}" text-anchor="middle" fill="rgba(237,234,227,0.55)" font-family="sans-serif" font-size="18">${artist.replace(/[<>&"]/g, '').slice(0, 34)}</text>
  </svg>`;
  const full = await sharp(Buffer.from(svg)).resize(600).jpeg({ quality: 82 }).toBuffer();
  const thumb = await sharp(full).resize(420).jpeg({ quality: 80 }).toBuffer();
  fs.writeFileSync(path.join(swipeDir, file), full);
  fs.writeFileSync(path.join(wallDir, file), thumb);
  created += 1;
}

console.log(`Generated ${created} sample paintings in ${imagesDir}.`);
