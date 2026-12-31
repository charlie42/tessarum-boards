// Lists artists in the painting index that have no school or style in server/shared/styles.ts.
// Run it after adding a museum: yarn styles:missing "<museum>"
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { styleOf } from '../src/lib/styles';
import type { RawIndex } from '../src/lib/types';

const filter = process.argv.slice(2).join(' ').toLowerCase();
const indexPath = path.resolve(process.env.IMAGES_DIR ?? './images', 'swipe', 'index.json');
const { items } = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as RawIndex;

const museums = new Map<string, { total: number; missing: Map<string, number> }>();
for (const [file, , artist, date, credit] of items) {
  // Some credits end in the catalogue number: "Cleveland Museum of Art, 1930.197.a".
  const museum = credit.replace(/,\s*[A-Z.\s]*\d.*$/, '');
  if (filter && !museum.toLowerCase().includes(filter)) continue;
  const entry = museums.get(museum) ?? { total: 0, missing: new Map<string, number>() };
  museums.set(museum, entry);
  entry.total += 1;
  if (!styleOf({ artist, date, file })) {
    const name = artist || '(no artist)';
    entry.missing.set(name, (entry.missing.get(name) ?? 0) + 1);
  }
}

if (!museums.size) {
  console.error(`No museum matches "${filter}".`);
  process.exit(1);
}

for (const [museum, { total, missing }] of [...museums].sort((a, b) => b[1].total - a[1].total)) {
  const unlabeled = [...missing.values()].reduce((a, b) => a + b, 0);
  console.log(`${museum}: ${total - unlabeled} of ${total} paintings have a style`);
  if (!filter) continue;
  for (const [artist, count] of [...missing].sort((a, b) => b[1] - a[1])) console.log(`  ${count}  ${artist}`);
}
