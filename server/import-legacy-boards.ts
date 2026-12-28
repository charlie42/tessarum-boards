/**
 * Idempotent importer for legacy Upscaler JSON board files into Tessarum Boards SQLite.
 *
 * Usage:
 *   yarn import-legacy --from /path/to/Upscaler/boards [--dry-run]
 *   node dist-server/import-legacy-boards.js --from /path/to/Upscaler/boards [--dry-run]
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { openDatabase } from './db.js';
import { PaintingPool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHARE_CODE_RE = /^[A-Za-z0-9_-]{10,24}$/;
const LEGACY_BOARD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const LIMITS = {
  saved: 6000,
  hidden: 6000,
  opened: 30,
  boards: 200,
  boardName: 60
};

interface LegacyBoard {
  id?: unknown;
  name?: unknown;
  files?: unknown;
  share?: unknown;
}

interface LegacyState {
  saved?: unknown;
  hidden?: unknown;
  opened?: unknown;
  boards?: unknown;
  share?: unknown;
}

interface LegacyShareLink {
  owner?: unknown;
  board?: unknown;
}

export interface ImportLegacyOptions {
  legacyDir: string;
  db: Database.Database;
  isKnownFile: (file: string) => boolean;
  dryRun?: boolean;
}

export interface ImportLegacySummary {
  dryRun: boolean;
  usersScanned: number;
  usersImported: number;
  usersSkipped: number;
  boardsImported: number;
  boardItemsImported: number;
  savedImported: number;
  hiddenImported: number;
  openedImported: number;
  boardSharesImported: number;
  likesSharesImported: number;
  unknownFilesSkipped: number;
  errors: string[];
}

function extractValidTimes(
  raw: unknown,
  limit: number,
  isKnownFile: (file: string) => boolean,
  counters: { unknownFilesSkipped: number }
): [string, number][] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const valid: [string, number][] = [];
  for (const [file, ts] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof ts !== 'number' || !Number.isFinite(ts)) continue;
    if (!isKnownFile(file)) {
      counters.unknownFilesSkipped += 1;
      continue;
    }
    valid.push([file, Math.trunc(ts)]);
  }
  valid.sort((a, b) => b[1] - a[1]);
  return valid.slice(0, limit);
}

function loadSharedLinks(legacyDir: string): Map<string, { owner: string; board: string }> {
  const map = new Map<string, { owner: string; board: string }>();
  const sharedDir = path.join(legacyDir, 'shared');
  if (!fs.existsSync(sharedDir)) return map;
  let entries: string[];
  try {
    entries = fs.readdirSync(sharedDir);
  } catch {
    return map;
  }
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const code = name.slice(0, -5);
    if (!SHARE_CODE_RE.test(code)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(sharedDir, name), 'utf8')) as LegacyShareLink;
      if (
        typeof parsed?.owner === 'string' &&
        UUID_RE.test(parsed.owner) &&
        typeof parsed?.board === 'string' &&
        parsed.board.length > 0
      ) {
        map.set(code, { owner: parsed.owner, board: parsed.board });
      }
    } catch {
      // Ignore unreadable share link files.
    }
  }
  return map;
}

function makeBoardId(
  uuid: string,
  legacyBoardId: string,
  ownerId: string,
  db: Database.Database,
  claimedIds: Map<string, string>
): { id: string; alreadyMigratedToUser: boolean } {
  const shortId = `leg_${uuid.slice(0, 8)}_${legacyBoardId}`;
  const fullId = `leg_${uuid.replace(/-/g, '')}_${legacyBoardId}`;
  const claimedOwner = claimedIds.get(shortId);
  if (claimedOwner && claimedOwner !== ownerId) {
    const existingFull = db.prepare(`SELECT owner_id FROM boards WHERE id = ?`).get(fullId) as
      | { owner_id: string }
      | undefined;
    if (existingFull && existingFull.owner_id.startsWith('user:')) {
      return { id: fullId, alreadyMigratedToUser: true };
    }
    return { id: fullId, alreadyMigratedToUser: false };
  }
  const existing = db.prepare(`SELECT owner_id FROM boards WHERE id = ?`).get(shortId) as
    | { owner_id: string }
    | undefined;
  if (existing && existing.owner_id !== ownerId) {
    // If this deterministic legacy board ID was already merged into a signed-in account,
    // do not re-create a duplicate copy under the orphaned guest ID.
    if (existing.owner_id.startsWith('user:')) {
      return { id: shortId, alreadyMigratedToUser: true };
    }
    return { id: fullId, alreadyMigratedToUser: false };
  }
  return { id: shortId, alreadyMigratedToUser: false };
}

export function importLegacyBoards({
  legacyDir,
  db,
  isKnownFile,
  dryRun = false
}: ImportLegacyOptions): ImportLegacySummary {
  const summary: ImportLegacySummary = {
    dryRun,
    usersScanned: 0,
    usersImported: 0,
    usersSkipped: 0,
    boardsImported: 0,
    boardItemsImported: 0,
    savedImported: 0,
    hiddenImported: 0,
    openedImported: 0,
    boardSharesImported: 0,
    likesSharesImported: 0,
    unknownFilesSkipped: 0,
    errors: []
  };

  const hasSharedDir = fs.existsSync(path.join(legacyDir, 'shared'));
  const sharedLinks = loadSharedLinks(legacyDir);
  const dirEntries = fs.readdirSync(legacyDir).sort();

  // Track share codes and board IDs claimed during this run (essential for dry-run collision checks).
  const runShareCodes = new Set<string>();
  const runBoardIds = new Map<string, string>();

  const hasShareCodeInDb = (code: string): boolean => {
    if (runShareCodes.has(code)) return true;
    const inBoards = db.prepare(`SELECT 1 FROM boards WHERE share_code = ?`).get(code);
    if (inBoards) return true;
    const inPrefs = db.prepare(`SELECT 1 FROM owner_prefs WHERE likes_share_code = ?`).get(code);
    return Boolean(inPrefs);
  };

  const selectPrefs = db.prepare(`SELECT likes_share_code, share_likes FROM owner_prefs WHERE owner_id = ?`);
  const insertPrefs = db.prepare(
    `INSERT INTO owner_prefs (owner_id, display_name, created_at) VALUES (?, NULL, ?) ON CONFLICT(owner_id) DO NOTHING`
  );
  const updateLikesShare = db.prepare(
    `UPDATE owner_prefs SET share_likes = 1, likes_share_code = ? WHERE owner_id = ? AND likes_share_code IS NULL`
  );
  const hasSavedItem = db.prepare(`SELECT 1 FROM saved_items WHERE owner_id = ? AND file = ?`);
  const insertSavedItem = db.prepare(
    `INSERT INTO saved_items (owner_id, file, saved_at) VALUES (?, ?, ?) ON CONFLICT(owner_id, file) DO NOTHING`
  );
  const hasHiddenItem = db.prepare(`SELECT 1 FROM hidden_items WHERE owner_id = ? AND file = ?`);
  const insertHiddenItem = db.prepare(
    `INSERT INTO hidden_items (owner_id, file, hidden_at) VALUES (?, ?, ?) ON CONFLICT(owner_id, file) DO NOTHING`
  );
  const hasOpenedItem = db.prepare(`SELECT 1 FROM opened_items WHERE owner_id = ? AND file = ?`);
  const insertOpenedItem = db.prepare(
    `INSERT INTO opened_items (owner_id, file, opened_at) VALUES (?, ?, ?) ON CONFLICT(owner_id, file) DO NOTHING`
  );
  const selectBoard = db.prepare(`SELECT owner_id, share_code FROM boards WHERE id = ?`);
  const insertBoard = db.prepare(
    `INSERT INTO boards (id, owner_id, name, share_code, is_public, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(id) DO NOTHING`
  );
  const hasBoardItem = db.prepare(`SELECT 1 FROM board_items WHERE board_id = ? AND file = ?`);
  const insertBoardItem = db.prepare(
    `INSERT INTO board_items (board_id, file, added_at) VALUES (?, ?, ?) ON CONFLICT(board_id, file) DO NOTHING`
  );

  for (const name of dirEntries) {
    if (!name.endsWith('.json')) continue;
    const uuid = name.slice(0, -5);
    if (!UUID_RE.test(uuid)) continue;

    summary.usersScanned += 1;
    const fullPath = path.join(legacyDir, name);
    let state: LegacyState;
    let fileMtime: number;
    try {
      fileMtime = Math.trunc(fs.statSync(fullPath).mtimeMs);
      state = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as LegacyState;
    } catch (err) {
      summary.usersSkipped += 1;
      summary.errors.push(`${name}: ${err instanceof Error ? err.message : 'failed to parse JSON'}`);
      continue;
    }

    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      summary.usersSkipped += 1;
      continue;
    }

    const ownerId = `guest:${uuid}`;
    const saved = extractValidTimes(state.saved, LIMITS.saved, isKnownFile, summary);
    const savedSet = new Set(saved.map(([f]) => f));
    const hidden = extractValidTimes(state.hidden, LIMITS.hidden, isKnownFile, summary).filter(
      ([file]) => !savedSet.has(file)
    );
    const opened = extractValidTimes(state.opened, LIMITS.opened, isKnownFile, summary);

    const rawBoards = Array.isArray(state.boards) ? (state.boards as LegacyBoard[]).slice(0, LIMITS.boards) : [];
    const parsedBoards: {
      legacyId: string;
      name: string;
      share: string | null;
      files: [string, number][];
    }[] = [];

    for (const rawBoard of rawBoards) {
      if (!rawBoard || typeof rawBoard !== 'object') continue;
      if (typeof rawBoard.id !== 'string' || !LEGACY_BOARD_ID_RE.test(rawBoard.id)) continue;
      const boardName =
        typeof rawBoard.name === 'string' ? rawBoard.name.trim().slice(0, LIMITS.boardName) || 'Untitled' : 'Untitled';
      const files = extractValidTimes(rawBoard.files, LIMITS.saved, isKnownFile, summary);

      let validShare: string | null = null;
      if (typeof rawBoard.share === 'string' && SHARE_CODE_RE.test(rawBoard.share)) {
        const linked = sharedLinks.get(rawBoard.share);
        // When `shared/` exists (Upscaler's authoritative share index), require a matching entry
        // so revoked or deleted links are never resurrected.
        const shareActive = hasSharedDir
          ? Boolean(linked && linked.owner === uuid && linked.board === rawBoard.id)
          : !linked || (linked.owner === uuid && linked.board === rawBoard.id);
        if (shareActive) {
          validShare = rawBoard.share;
        }
      }

      parsedBoards.push({
        legacyId: rawBoard.id,
        name: boardName,
        share: validShare,
        files
      });
    }

    let validRootShare: string | null = null;
    if (typeof state.share === 'string' && SHARE_CODE_RE.test(state.share)) {
      const linked = sharedLinks.get(state.share);
      const shareActive = hasSharedDir
        ? Boolean(linked && linked.owner === uuid && linked.board === 'all')
        : !linked || (linked.owner === uuid && linked.board === 'all');
      if (shareActive) {
        validRootShare = state.share;
      }
    }

    let minTs = Infinity;
    const considerTs = (ts: number) => {
      if (ts < minTs) minTs = ts;
    };
    for (const [, ts] of saved) considerTs(ts);
    for (const [, ts] of hidden) considerTs(ts);
    for (const [, ts] of opened) considerTs(ts);
    for (const b of parsedBoards) {
      for (const [, ts] of b.files) considerTs(ts);
    }
    const ownerCreatedAt = Number.isFinite(minTs) ? minTs : fileMtime;

    const hasAnything =
      saved.length > 0 || hidden.length > 0 || opened.length > 0 || parsedBoards.length > 0 || validRootShare !== null;
    if (!hasAnything) {
      summary.usersSkipped += 1;
      continue;
    }

    let userAddedSomething = false;

    const applyUser = () => {
      const existingPrefs = selectPrefs.get(ownerId) as
        | { likes_share_code: string | null; share_likes: number }
        | undefined;
      if (!existingPrefs) {
        if (!dryRun) insertPrefs.run(ownerId, ownerCreatedAt);
      }

      if (validRootShare) {
        const alreadySame = existingPrefs?.likes_share_code === validRootShare;
        const alreadyHasDifferent = Boolean(existingPrefs?.likes_share_code && !alreadySame);
        if (!alreadySame && !alreadyHasDifferent && !hasShareCodeInDb(validRootShare)) {
          if (!dryRun) {
            const info = updateLikesShare.run(validRootShare, ownerId);
            if (info.changes > 0) {
              summary.likesSharesImported += 1;
              userAddedSomething = true;
            }
          } else {
            summary.likesSharesImported += 1;
            userAddedSomething = true;
          }
          runShareCodes.add(validRootShare);
        }
      }

      for (const [file, ts] of saved) {
        if (dryRun) {
          if (!hasSavedItem.get(ownerId, file)) {
            summary.savedImported += 1;
            userAddedSomething = true;
          }
        } else {
          const info = insertSavedItem.run(ownerId, file, ts);
          if (info.changes > 0) {
            summary.savedImported += 1;
            userAddedSomething = true;
          }
        }
      }

      for (const [file, ts] of hidden) {
        // Keep saved and hidden disjoint if the owner already saved this file in SQLite.
        if (hasSavedItem.get(ownerId, file)) continue;
        if (dryRun) {
          if (!hasHiddenItem.get(ownerId, file)) {
            summary.hiddenImported += 1;
            userAddedSomething = true;
          }
        } else {
          const info = insertHiddenItem.run(ownerId, file, ts);
          if (info.changes > 0) {
            summary.hiddenImported += 1;
            userAddedSomething = true;
          }
        }
      }

      for (const [file, ts] of opened) {
        if (dryRun) {
          if (!hasOpenedItem.get(ownerId, file)) {
            summary.openedImported += 1;
            userAddedSomething = true;
          }
        } else {
          const info = insertOpenedItem.run(ownerId, file, ts);
          if (info.changes > 0) {
            summary.openedImported += 1;
            userAddedSomething = true;
          }
        }
      }

      for (const board of parsedBoards) {
        const resolved = makeBoardId(uuid, board.legacyId, ownerId, db, runBoardIds);
        if (resolved.alreadyMigratedToUser) continue;
        const boardId = resolved.id;
        const existingBoard = selectBoard.get(boardId) as
          | { owner_id: string; share_code: string | null }
          | undefined;
        let bMin = Infinity;
        let bMax = -Infinity;
        for (const [, ts] of board.files) {
          if (ts < bMin) bMin = ts;
          if (ts > bMax) bMax = ts;
        }
        const createdAt = Number.isFinite(bMin) ? bMin : fileMtime;
        const updatedAt = Number.isFinite(bMax) ? bMax : fileMtime;

        let shareCodeToInsert: string | null = null;
        if (!existingBoard && board.share && !hasShareCodeInDb(board.share)) {
          shareCodeToInsert = board.share;
        }

        if (dryRun) {
          if (!existingBoard && !runBoardIds.has(boardId)) {
            summary.boardsImported += 1;
            userAddedSomething = true;
            if (shareCodeToInsert) {
              summary.boardSharesImported += 1;
              runShareCodes.add(shareCodeToInsert);
            }
          }
          runBoardIds.set(boardId, ownerId);

          for (const [file] of board.files) {
            if (!existingBoard || !hasBoardItem.get(boardId, file)) {
              summary.boardItemsImported += 1;
              userAddedSomething = true;
            }
          }
        } else {
          if (!existingBoard) {
            const info = insertBoard.run(boardId, ownerId, board.name, shareCodeToInsert, createdAt, updatedAt);
            if (info.changes > 0) {
              summary.boardsImported += 1;
              userAddedSomething = true;
              if (shareCodeToInsert) {
                summary.boardSharesImported += 1;
                runShareCodes.add(shareCodeToInsert);
              }
            }
          }
          runBoardIds.set(boardId, ownerId);

          for (const [file, ts] of board.files) {
            const info = insertBoardItem.run(boardId, file, ts);
            if (info.changes > 0) {
              summary.boardItemsImported += 1;
              userAddedSomething = true;
            }
          }
        }
      }
    };

    if (dryRun) {
      applyUser();
    } else {
      db.transaction(applyUser)();
    }

    if (userAddedSomething) {
      summary.usersImported += 1;
    } else {
      summary.usersSkipped += 1;
    }
  }

  return summary;
}

function parseCliArgs(argv: string[]): { from: string | null; dryRun: boolean; dbPath?: string; imagesDir?: string } {
  let from: string | null = null;
  let dryRun = false;
  let dbPath: string | undefined;
  let imagesDir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--from' && argv[i + 1]) {
      from = argv[++i];
    } else if (arg.startsWith('--from=')) {
      from = arg.slice('--from='.length);
    } else if (arg === '--db' && argv[i + 1]) {
      dbPath = argv[++i];
    } else if (arg.startsWith('--db=')) {
      dbPath = arg.slice('--db='.length);
    } else if (arg === '--images' && argv[i + 1]) {
      imagesDir = argv[++i];
    } else if (arg.startsWith('--images=')) {
      imagesDir = arg.slice('--images='.length);
    }
  }

  return { from, dryRun, dbPath, imagesDir };
}

export function runImportLegacyCli(argv: string[] = process.argv.slice(2)): number {
  const args = parseCliArgs(argv);
  if (!args.from) {
    console.error('Usage: import-legacy-boards --from <legacyDir> [--dry-run] [--db <dbPath>] [--images <imagesDir>]');
    return 1;
  }

  const legacyDir = path.resolve(args.from);
  if (!fs.existsSync(legacyDir) || !fs.statSync(legacyDir).isDirectory()) {
    console.error(`Legacy boards directory not found: ${legacyDir}`);
    return 1;
  }

  const imagesDir = args.imagesDir
    ? path.resolve(args.imagesDir)
    : path.resolve(ROOT, process.env.IMAGES_DIR ?? './images');
  const dataDir = path.resolve(ROOT, process.env.DATA_DIR ?? './data');
  const dbPath = args.dbPath ? path.resolve(args.dbPath) : path.join(dataDir, 'boards.sqlite');

  const pool = new PaintingPool(path.join(imagesDir, 'swipe'));
  if (pool.count() === 0) {
    console.error(`No paintings loaded from ${path.join(imagesDir, 'swipe', 'index.json')}. Check IMAGES_DIR.`);
    return 1;
  }

  const db = openDatabase(dbPath);
  try {
    const summary = importLegacyBoards({
      legacyDir,
      db,
      isKnownFile: file => pool.has(file),
      dryRun: args.dryRun
    });

    const prefix = summary.dryRun ? '[dry-run] ' : '';
    console.log(
      `${prefix}Legacy import complete: ` +
        `${summary.usersScanned} users scanned (${summary.usersImported} imported, ${summary.usersSkipped} skipped), ` +
        `${summary.boardsImported} boards (${summary.boardItemsImported} items), ` +
        `${summary.savedImported} saved, ${summary.hiddenImported} hidden, ${summary.openedImported} opened, ` +
        `${summary.boardSharesImported} board shares, ${summary.likesSharesImported} all-saves shares` +
        (summary.unknownFilesSkipped ? `, ${summary.unknownFilesSkipped} unknown files skipped` : '')
    );
    if (summary.errors.length) {
      for (const err of summary.errors) console.error(`  error: ${err}`);
    }
    return 0;
  } finally {
    db.close();
  }
}

const isMain = Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
if (isMain) {
  process.exitCode = runImportLegacyCli(process.argv.slice(2));
}
