#!/usr/bin/env tsx
/**
 * Manage featured boards shown on Explore -> Curated boards.
 *
 * Usage:
 *   yarn feature list                 List public boards and their featured state
 *   yarn feature add <shareCode>      Feature a public board on Explore
 *   yarn feature remove <shareCode>   Remove a board from Featured
 */
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardsRepo, openDatabase } from '../server/db.js';
import { PaintingPool } from '../server/pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const imagesDir = path.resolve(ROOT, process.env.IMAGES_DIR ?? './images');
const dataDir = path.resolve(ROOT, process.env.DATA_DIR ?? './data');
const dbPath = path.join(dataDir, 'boards.sqlite');

const pool = new PaintingPool(path.join(imagesDir, 'swipe'));
const db = openDatabase(dbPath);
const repo = new BoardsRepo(db, file => pool.has(file));

const [cmd = 'list', code] = process.argv.slice(2);

if (cmd === 'list') {
  const rows = repo.listPublicBoardCandidates(100);
  if (!rows.length) {
    console.log('No public boards yet.');
  } else {
    for (const row of rows) {
      const mark = row.featured ? '[FEATURED]' : '[        ]';
      const who = row.ownerHandle ? `@${row.ownerHandle}` : row.ownerName || 'anonymous';
      console.log(`${mark} ${row.shareCode}  ${String(row.count).padStart(3)} works  ${who.padEnd(20)}  ${row.name}`);
    }
  }
} else if (cmd === 'add' && code) {
  const res = repo.setBoardFeatured(code, true);
  if (!res.ok) {
    console.error(res.error);
    process.exitCode = 1;
  } else {
    console.log(`Featured "${res.name}" (/b/${res.shareCode}).`);
  }
} else if (cmd === 'remove' && code) {
  const res = repo.setBoardFeatured(code, false);
  if (!res.ok) {
    console.error(res.error);
    process.exitCode = 1;
  } else {
    console.log(`Removed "${res.name}" (/b/${res.shareCode}) from Featured.`);
  }
} else {
  console.error('Usage: yarn feature [list | add <shareCode> | remove <shareCode>]');
  process.exitCode = 1;
}

db.close();
