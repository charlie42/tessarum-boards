import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { HttpError } from './httpError.js';

export interface BoardRecord {
  id: string;
  name: string;
  shareCode: string | null;
  isPublic: boolean;
  files: Record<string, number>;
  createdAt: number;
  updatedAt: number;
}

export interface UserState {
  ownerId: string;
  isGuest: boolean;
  handle: string | null;
  displayName: string | null;
  shareLikes: boolean;
  likesShareCode: string | null;
  saved: Record<string, number>;
  hidden: Record<string, number>;
  opened: Record<string, number>;
  swipeYes: string[];
  swipeNo: string[];
  boards: BoardRecord[];
}

export interface SharedBoardView {
  name: string;
  shareCode: string;
  ownerHandle: string | null;
  ownerName: string | null;
  isLikes: boolean;
  files: string[];
  updatedAt: number;
}

export interface PublicBoardSummary {
  name: string;
  shareCode: string;
  ownerHandle: string | null;
  ownerName: string | null;
  count: number;
  covers: string[];
  updatedAt: number;
}

export interface PublicProfileView {
  handle: string;
  displayName: string | null;
  boards: PublicBoardSummary[];
  likes: {
    shareCode: string;
    count: number;
    covers: string[];
  } | null;
}

export interface SharedTasteCard {
  code: string;
  files: string[];
  artists: string[];
  eraLabel: string | null;
  ownerHandle: string | null;
  createdAt: number;
}

export interface PublicBoardCandidate extends PublicBoardSummary {
  id: string;
  featured: boolean;
  featuredAt: number | null;
}

const LIMITS = {
  saved: 6000,
  hidden: 6000,
  opened: 30,
  boards: 200,
  boardName: 60,
  tasteCards: 100
};

const HANDLE_RE = /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/;
const SHARE_CODE_RE = /^[A-Za-z0-9_-]{10,24}$/;

const newCode = () => randomBytes(9).toString('base64url');
const newBoardId = () => randomBytes(6).toString('hex');

export function openDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner_prefs (
      owner_id TEXT PRIMARY KEY,
      handle TEXT UNIQUE,
      display_name TEXT,
      share_likes INTEGER NOT NULL DEFAULT 0,
      likes_share_code TEXT UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_items (
      owner_id TEXT NOT NULL,
      file TEXT NOT NULL,
      saved_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, file)
    );
    CREATE INDEX IF NOT EXISTS idx_saved_owner_time ON saved_items (owner_id, saved_at DESC);

    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      share_code TEXT UNIQUE,
      is_public INTEGER NOT NULL DEFAULT 0,
      featured INTEGER NOT NULL DEFAULT 0,
      featured_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_boards_owner ON boards (owner_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_boards_public ON boards (is_public, updated_at DESC);

    CREATE TABLE IF NOT EXISTS board_items (
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      file TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      PRIMARY KEY (board_id, file)
    );
    CREATE INDEX IF NOT EXISTS idx_board_items_time ON board_items (board_id, added_at DESC);

    CREATE TABLE IF NOT EXISTS hidden_items (
      owner_id TEXT NOT NULL,
      file TEXT NOT NULL,
      hidden_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, file)
    );

    CREATE TABLE IF NOT EXISTS opened_items (
      owner_id TEXT NOT NULL,
      file TEXT NOT NULL,
      opened_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, file)
    );

    CREATE TABLE IF NOT EXISTS swipe_marks (
      owner_id TEXT NOT NULL,
      file TEXT NOT NULL,
      liked INTEGER NOT NULL,
      marked_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, file)
    );
    CREATE INDEX IF NOT EXISTS idx_swipe_owner_time ON swipe_marks (owner_id, marked_at ASC);

    CREATE TABLE IF NOT EXISTS taste_cards (
      code TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      files TEXT NOT NULL,
      artists TEXT NOT NULL,
      era_label TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_taste_cards_owner ON taste_cards (owner_id, created_at DESC);
  `);

  // Safe migration for existing databases created before featured columns existed.
  const cols = new Set(
    (db.prepare(`PRAGMA table_info(boards)`).all() as { name: string }[]).map(c => c.name)
  );
  if (!cols.has('featured')) {
    db.exec(`ALTER TABLE boards ADD COLUMN featured INTEGER NOT NULL DEFAULT 0`);
  }
  if (!cols.has('featured_at')) {
    db.exec(`ALTER TABLE boards ADD COLUMN featured_at INTEGER`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_boards_featured ON boards (featured, featured_at DESC)`);

  return db;
}

export class BoardsRepo {
  constructor(
    public readonly db: Database.Database,
    private readonly isKnownFile: (file: string) => boolean,
    private readonly resolveFile: (file: string) => string = file => file,
    private readonly getAliases: (file: string) => readonly string[] = () => []
  ) {}

  private canonical(file: string): string | null {
    const resolved = this.resolveFile(file);
    return this.isKnownFile(resolved) ? resolved : null;
  }

  private fileVariants(file: string): string[] {
    const resolved = this.resolveFile(file);
    return [...new Set([file, resolved, ...this.getAliases(resolved)])];
  }

  private resolveList(files: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const f of files) {
      const canonical = this.canonical(f);
      if (canonical && !seen.has(canonical)) {
        seen.add(canonical);
        out.push(canonical);
      }
    }
    return out;
  }

  private ensurePrefs(ownerId: string, displayName?: string | null) {
    this.db
      .prepare(
        `INSERT INTO owner_prefs (owner_id, display_name, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(owner_id) DO NOTHING`
      )
      .run(ownerId, displayName ?? null, Date.now());
  }

  getState(ownerId: string, isGuest: boolean, fallbackDisplayName?: string | null): UserState {
    const prefs = this.db
      .prepare(
        `SELECT handle, display_name, share_likes, likes_share_code
         FROM owner_prefs WHERE owner_id = ?`
      )
      .get(ownerId) as
      | {
          handle: string | null;
          display_name: string | null;
          share_likes: number;
          likes_share_code: string | null;
        }
      | undefined;

    const savedRows = this.db
      .prepare(`SELECT file, saved_at FROM saved_items WHERE owner_id = ? ORDER BY saved_at DESC LIMIT ?`)
      .all(ownerId, LIMITS.saved) as { file: string; saved_at: number }[];
    const saved: Record<string, number> = {};
    for (const row of savedRows) {
      const file = this.canonical(row.file);
      if (file) saved[file] = Math.max(saved[file] ?? 0, row.saved_at);
    }

    const hiddenRows = this.db
      .prepare(`SELECT file, hidden_at FROM hidden_items WHERE owner_id = ? ORDER BY hidden_at DESC LIMIT ?`)
      .all(ownerId, LIMITS.hidden) as { file: string; hidden_at: number }[];
    const hidden: Record<string, number> = {};
    for (const row of hiddenRows) {
      const file = this.canonical(row.file);
      if (file) hidden[file] = Math.max(hidden[file] ?? 0, row.hidden_at);
    }

    const openedRows = this.db
      .prepare(`SELECT file, opened_at FROM opened_items WHERE owner_id = ? ORDER BY opened_at DESC LIMIT ?`)
      .all(ownerId, LIMITS.opened) as { file: string; opened_at: number }[];
    const opened: Record<string, number> = {};
    for (const row of openedRows) {
      const file = this.canonical(row.file);
      if (file) opened[file] = Math.max(opened[file] ?? 0, row.opened_at);
    }

    const swipeRows = this.db
      .prepare(`SELECT file, liked FROM swipe_marks WHERE owner_id = ? ORDER BY marked_at ASC`)
      .all(ownerId) as { file: string; liked: number }[];
    const swipeYes: string[] = [];
    const swipeNo: string[] = [];
    const seenSwipes = new Set<string>();
    for (const row of swipeRows) {
      const file = this.canonical(row.file);
      if (!file || seenSwipes.has(file)) continue;
      seenSwipes.add(file);
      if (row.liked) swipeYes.push(file);
      else swipeNo.push(file);
    }

    const boardRows = this.db
      .prepare(
        `SELECT id, name, share_code, is_public, created_at, updated_at
         FROM boards WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?`
      )
      .all(ownerId, LIMITS.boards) as {
      id: string;
      name: string;
      share_code: string | null;
      is_public: number;
      created_at: number;
      updated_at: number;
    }[];

    const getItems = this.db.prepare(
      `SELECT file, added_at FROM board_items WHERE board_id = ? ORDER BY added_at DESC`
    );

    const boards: BoardRecord[] = boardRows.map(b => {
      const files: Record<string, number> = {};
      for (const item of getItems.all(b.id) as { file: string; added_at: number }[]) {
        const file = this.canonical(item.file);
        if (file) files[file] = Math.max(files[file] ?? 0, item.added_at);
      }
      return {
        id: b.id,
        name: b.name,
        shareCode: b.share_code,
        isPublic: b.is_public === 1,
        files,
        createdAt: b.created_at,
        updatedAt: b.updated_at
      };
    });

    return {
      ownerId,
      isGuest,
      handle: prefs?.handle ?? null,
      displayName: prefs?.display_name ?? fallbackDisplayName ?? null,
      shareLikes: prefs?.share_likes === 1,
      likesShareCode: prefs?.likes_share_code ?? null,
      saved,
      hidden,
      opened,
      swipeYes,
      swipeNo,
      boards
    };
  }

  savePainting(ownerId: string, rawFile: string): boolean {
    const file = this.canonical(rawFile);
    if (!file) return false;
    const now = Date.now();
    this.ensurePrefs(ownerId);
    const tx = this.db.transaction(() => {
      const exists = this.db
        .prepare(`SELECT 1 FROM saved_items WHERE owner_id = ? AND file = ?`)
        .get(ownerId, file);
      if (!exists) {
        const count = (
          this.db.prepare(`SELECT COUNT(*) AS n FROM saved_items WHERE owner_id = ?`).get(ownerId) as { n: number }
        ).n;
        if (count >= LIMITS.saved) {
          throw new HttpError(400, 'Saved paintings limit reached.');
        }
      }
      this.db
        .prepare(
          `INSERT INTO saved_items (owner_id, file, saved_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id, file) DO UPDATE SET saved_at = excluded.saved_at`
        )
        .run(ownerId, file, now);
      for (const variant of this.fileVariants(file)) {
        this.db.prepare(`DELETE FROM hidden_items WHERE owner_id = ? AND file = ?`).run(ownerId, variant);
      }
    });
    tx();
    return true;
  }

  unsavePainting(ownerId: string, file: string): void {
    const variants = this.fileVariants(file);
    const tx = this.db.transaction(() => {
      const delSaved = this.db.prepare(`DELETE FROM saved_items WHERE owner_id = ? AND file = ?`);
      const delBoardItem = this.db.prepare(
        `DELETE FROM board_items
         WHERE file = ? AND board_id IN (SELECT id FROM boards WHERE owner_id = ?)`
      );
      for (const variant of variants) {
        delSaved.run(ownerId, variant);
        delBoardItem.run(variant, ownerId);
      }
    });
    tx();
  }

  createBoard(ownerId: string, rawName: string, rawInitialFile?: string): BoardRecord {
    const name = rawName.trim().slice(0, LIMITS.boardName) || 'Untitled';
    const initialFile = rawInitialFile ? this.canonical(rawInitialFile) : null;
    const count = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM boards WHERE owner_id = ?`).get(ownerId) as { n: number }
    ).n;
    if (count >= LIMITS.boards) {
      throw new HttpError(400, 'Board limit reached.');
    }
    this.ensurePrefs(ownerId);
    const id = newBoardId();
    const now = Date.now();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO boards (id, owner_id, name, share_code, is_public, created_at, updated_at)
           VALUES (?, ?, ?, NULL, 0, ?, ?)`
        )
        .run(id, ownerId, name, now, now);
      if (initialFile) {
        this.db
          .prepare(
            `INSERT INTO saved_items (owner_id, file, saved_at)
             VALUES (?, ?, ?)
             ON CONFLICT(owner_id, file) DO NOTHING`
          )
          .run(ownerId, initialFile, now);
        for (const variant of this.fileVariants(initialFile)) {
          this.db.prepare(`DELETE FROM hidden_items WHERE owner_id = ? AND file = ?`).run(ownerId, variant);
        }
        this.db
          .prepare(`INSERT OR IGNORE INTO board_items (board_id, file, added_at) VALUES (?, ?, ?)`)
          .run(id, initialFile, now);
      }
    });
    tx();
    return {
      id,
      name,
      shareCode: null,
      isPublic: false,
      files: initialFile ? { [initialFile]: now } : {},
      createdAt: now,
      updatedAt: now
    };
  }

  renameBoard(ownerId: string, boardId: string, rawName: string): boolean {
    const name = rawName.trim().slice(0, LIMITS.boardName);
    if (!name) return false;
    const info = this.db
      .prepare(`UPDATE boards SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ?`)
      .run(name, Date.now(), boardId, ownerId);
    return info.changes > 0;
  }

  deleteBoard(ownerId: string, boardId: string): boolean {
    const info = this.db.prepare(`DELETE FROM boards WHERE id = ? AND owner_id = ?`).run(boardId, ownerId);
    return info.changes > 0;
  }

  addToBoard(ownerId: string, boardId: string, rawFile: string): boolean {
    const file = this.canonical(rawFile);
    if (!file) return false;
    const owns = this.db.prepare(`SELECT 1 FROM boards WHERE id = ? AND owner_id = ?`).get(boardId, ownerId);
    if (!owns) return false;
    const now = Date.now();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO saved_items (owner_id, file, saved_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id, file) DO NOTHING`
        )
        .run(ownerId, file, now);
      for (const variant of this.fileVariants(file)) {
        this.db.prepare(`DELETE FROM hidden_items WHERE owner_id = ? AND file = ?`).run(ownerId, variant);
      }
      this.db
        .prepare(
          `INSERT INTO board_items (board_id, file, added_at)
           VALUES (?, ?, ?)
           ON CONFLICT(board_id, file) DO UPDATE SET added_at = excluded.added_at`
        )
        .run(boardId, file, now);
      this.db.prepare(`UPDATE boards SET updated_at = ? WHERE id = ?`).run(now, boardId);
    });
    tx();
    return true;
  }

  removeFromBoard(ownerId: string, boardId: string, file: string): boolean {
    const owns = this.db.prepare(`SELECT 1 FROM boards WHERE id = ? AND owner_id = ?`).get(boardId, ownerId);
    if (!owns) return false;
    const del = this.db.prepare(`DELETE FROM board_items WHERE board_id = ? AND file = ?`);
    for (const variant of this.fileVariants(file)) {
      del.run(boardId, variant);
    }
    this.db.prepare(`UPDATE boards SET updated_at = ? WHERE id = ?`).run(Date.now(), boardId);
    return true;
  }

  setBoardSharing(
    ownerId: string,
    boardId: string,
    options: { shared?: boolean; isPublic?: boolean }
  ): { shareCode: string | null; isPublic: boolean } | null {
    const row = this.db
      .prepare(`SELECT share_code, is_public FROM boards WHERE id = ? AND owner_id = ?`)
      .get(boardId, ownerId) as { share_code: string | null; is_public: number } | undefined;
    if (!row) return null;

    let shareCode = row.share_code;
    let isPublic = row.is_public === 1;

    if (options.shared === false) {
      shareCode = null;
      isPublic = false;
    } else if (options.shared === true || options.isPublic === true) {
      if (!shareCode) shareCode = newCode();
      if (options.isPublic !== undefined) isPublic = options.isPublic;
    } else if (options.isPublic === false) {
      isPublic = false;
    }

    const clearFeatured = !isPublic || !shareCode;
    this.db
      .prepare(
        `UPDATE boards
         SET share_code = ?, is_public = ?,
             featured = CASE WHEN ? THEN 0 ELSE featured END,
             featured_at = CASE WHEN ? THEN NULL ELSE featured_at END,
             updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .run(shareCode, isPublic ? 1 : 0, clearFeatured ? 1 : 0, clearFeatured ? 1 : 0, Date.now(), boardId, ownerId);
    return { shareCode, isPublic };
  }

  setLikesSharing(ownerId: string, enabled: boolean): { shareLikes: boolean; likesShareCode: string | null } {
    this.ensurePrefs(ownerId);
    const row = this.db
      .prepare(`SELECT likes_share_code FROM owner_prefs WHERE owner_id = ?`)
      .get(ownerId) as { likes_share_code: string | null } | undefined;
    const code = enabled ? (row?.likes_share_code ?? newCode()) : null;
    this.db
      .prepare(`UPDATE owner_prefs SET share_likes = ?, likes_share_code = ? WHERE owner_id = ?`)
      .run(enabled ? 1 : 0, code, ownerId);
    return { shareLikes: enabled, likesShareCode: code };
  }

  setProfile(ownerId: string, rawHandle: string, displayName?: string | null): { ok: true; handle: string } | { ok: false; error: string } {
    const handle = rawHandle.trim().toLowerCase();
    if (!HANDLE_RE.test(handle)) {
      return {
        ok: false,
        error: 'Username must be 3-30 characters: lowercase letters, numbers, hyphens, or underscores.'
      };
    }
    this.ensurePrefs(ownerId, displayName);
    const taken = this.db
      .prepare(`SELECT owner_id FROM owner_prefs WHERE handle = ? AND owner_id != ?`)
      .get(handle, ownerId);
    if (taken) return { ok: false, error: 'That username is already taken.' };

    this.db
      .prepare(`UPDATE owner_prefs SET handle = ?, display_name = COALESCE(?, display_name) WHERE owner_id = ?`)
      .run(handle, displayName ?? null, ownerId);
    return { ok: true, handle };
  }

  hidePainting(ownerId: string, rawFile: string): boolean {
    const file = this.canonical(rawFile);
    if (!file) return false;
    const now = Date.now();
    this.ensurePrefs(ownerId);
    const variants = this.fileVariants(file);
    const tx = this.db.transaction(() => {
      const exists = this.db
        .prepare(`SELECT 1 FROM hidden_items WHERE owner_id = ? AND file = ?`)
        .get(ownerId, file);
      if (!exists) {
        const count = (
          this.db.prepare(`SELECT COUNT(*) AS n FROM hidden_items WHERE owner_id = ?`).get(ownerId) as { n: number }
        ).n;
        if (count >= LIMITS.hidden) {
          throw new HttpError(400, 'Hidden paintings limit reached.');
        }
      }
      this.db
        .prepare(
          `INSERT INTO hidden_items (owner_id, file, hidden_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id, file) DO UPDATE SET hidden_at = excluded.hidden_at`
        )
        .run(ownerId, file, now);
      const delSaved = this.db.prepare(`DELETE FROM saved_items WHERE owner_id = ? AND file = ?`);
      const delBoardItem = this.db.prepare(
        `DELETE FROM board_items
         WHERE file = ? AND board_id IN (SELECT id FROM boards WHERE owner_id = ?)`
      );
      for (const variant of variants) {
        delSaved.run(ownerId, variant);
        delBoardItem.run(variant, ownerId);
      }
    });
    tx();
    return true;
  }

  unhidePainting(ownerId: string, file: string): void {
    const del = this.db.prepare(`DELETE FROM hidden_items WHERE owner_id = ? AND file = ?`);
    for (const variant of this.fileVariants(file)) {
      del.run(ownerId, variant);
    }
  }

  markOpened(ownerId: string, rawFile: string): void {
    const file = this.canonical(rawFile);
    if (!file) return;
    this.ensurePrefs(ownerId);
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO opened_items (owner_id, file, opened_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id, file) DO UPDATE SET opened_at = excluded.opened_at`
        )
        .run(ownerId, file, Date.now());
      this.db
        .prepare(
          `DELETE FROM opened_items
           WHERE owner_id = ? AND file NOT IN (
             SELECT file FROM opened_items WHERE owner_id = ? ORDER BY opened_at DESC LIMIT ?
           )`
        )
        .run(ownerId, ownerId, LIMITS.opened);
    });
    tx();
  }

  recordSwipe(ownerId: string, rawFile: string, liked: boolean): boolean {
    const file = this.canonical(rawFile);
    if (!file) return false;
    this.ensurePrefs(ownerId);
    this.db
      .prepare(
        `INSERT INTO swipe_marks (owner_id, file, liked, marked_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(owner_id, file) DO UPDATE SET liked = excluded.liked, marked_at = excluded.marked_at`
      )
      .run(ownerId, file, liked ? 1 : 0, Date.now());
    return true;
  }

  undoSwipe(ownerId: string, file: string): void {
    const del = this.db.prepare(`DELETE FROM swipe_marks WHERE owner_id = ? AND file = ?`);
    for (const variant of this.fileVariants(file)) {
      del.run(ownerId, variant);
    }
  }

  resetSwipes(ownerId: string): void {
    this.db.prepare(`DELETE FROM swipe_marks WHERE owner_id = ?`).run(ownerId);
  }

  getSharedBoard(code: string): SharedBoardView | null {
    if (!SHARE_CODE_RE.test(code)) return null;
    const board = this.db
      .prepare(
        `SELECT b.id, b.name, b.share_code, b.updated_at, p.handle, p.display_name
         FROM boards b
         LEFT JOIN owner_prefs p ON p.owner_id = b.owner_id
         WHERE b.share_code = ?`
      )
      .get(code) as
      | {
          id: string;
          name: string;
          share_code: string;
          updated_at: number;
          handle: string | null;
          display_name: string | null;
        }
      | undefined;

    if (board) {
      const files = this.resolveList(
        (
          this.db
            .prepare(`SELECT file FROM board_items WHERE board_id = ? ORDER BY added_at DESC`)
            .all(board.id) as { file: string }[]
        ).map(r => r.file)
      );
      return {
        name: board.name,
        shareCode: board.share_code,
        ownerHandle: board.handle,
        ownerName: board.display_name,
        isLikes: false,
        files,
        updatedAt: board.updated_at
      };
    }

    const likesOwner = this.db
      .prepare(
        `SELECT owner_id, handle, display_name, likes_share_code
         FROM owner_prefs WHERE likes_share_code = ? AND share_likes = 1`
      )
      .get(code) as
      | {
          owner_id: string;
          handle: string | null;
          display_name: string | null;
          likes_share_code: string;
        }
      | undefined;

    if (!likesOwner) return null;
    const rows = this.db
      .prepare(`SELECT file, saved_at FROM saved_items WHERE owner_id = ? ORDER BY saved_at DESC`)
      .all(likesOwner.owner_id) as { file: string; saved_at: number }[];
    const files = this.resolveList(rows.map(r => r.file));
    return {
      name: likesOwner.display_name ? `${likesOwner.display_name}'s Saved Paintings` : 'Saved Paintings',
      shareCode: likesOwner.likes_share_code,
      ownerHandle: likesOwner.handle,
      ownerName: likesOwner.display_name,
      isLikes: true,
      files,
      updatedAt: rows[0]?.saved_at ?? Date.now()
    };
  }

  getPublicProfile(rawHandle: string): PublicProfileView | null {
    const handle = rawHandle.trim().toLowerCase();
    if (!HANDLE_RE.test(handle)) return null;
    const prefs = this.db
      .prepare(
        `SELECT owner_id, handle, display_name, share_likes, likes_share_code
         FROM owner_prefs WHERE handle = ?`
      )
      .get(handle) as
      | {
          owner_id: string;
          handle: string;
          display_name: string | null;
          share_likes: number;
          likes_share_code: string | null;
        }
      | undefined;
    if (!prefs) return null;

    const rows = this.db
      .prepare(
        `SELECT id, name, share_code, updated_at
         FROM boards
         WHERE owner_id = ? AND is_public = 1 AND share_code IS NOT NULL
         ORDER BY updated_at DESC`
      )
      .all(prefs.owner_id) as { id: string; name: string; share_code: string; updated_at: number }[];

    const getItems = this.db.prepare(`SELECT file FROM board_items WHERE board_id = ? ORDER BY added_at DESC`);
    const boards: PublicBoardSummary[] = rows.map(row => {
      const files = this.resolveList((getItems.all(row.id) as { file: string }[]).map(r => r.file));
      return {
        name: row.name,
        shareCode: row.share_code,
        ownerHandle: prefs.handle,
        ownerName: prefs.display_name,
        count: files.length,
        covers: files.slice(0, 3),
        updatedAt: row.updated_at
      };
    });

    let likes: PublicProfileView['likes'] = null;
    if (prefs.share_likes === 1 && prefs.likes_share_code) {
      const savedFiles = this.resolveList(
        (
          this.db
            .prepare(`SELECT file FROM saved_items WHERE owner_id = ? ORDER BY saved_at DESC`)
            .all(prefs.owner_id) as { file: string }[]
        ).map(r => r.file)
      );
      likes = {
        shareCode: prefs.likes_share_code,
        count: savedFiles.length,
        covers: savedFiles.slice(0, 3)
      };
    }

    return {
      handle: prefs.handle,
      displayName: prefs.display_name,
      boards,
      likes
    };
  }

  listFeaturedBoards(limit = 24): PublicBoardSummary[] {
    const rows = this.db
      .prepare(
        `SELECT b.id, b.name, b.share_code, b.updated_at, p.handle, p.display_name
         FROM boards b
         LEFT JOIN owner_prefs p ON p.owner_id = b.owner_id
         WHERE b.featured = 1 AND b.is_public = 1 AND b.share_code IS NOT NULL
         ORDER BY b.featured_at DESC, b.updated_at DESC
         LIMIT ?`
      )
      .all(limit * 2) as {
      id: string;
      name: string;
      share_code: string;
      updated_at: number;
      handle: string | null;
      display_name: string | null;
    }[];

    const getItems = this.db.prepare(`SELECT file FROM board_items WHERE board_id = ? ORDER BY added_at DESC`);
    const out: PublicBoardSummary[] = [];
    for (const row of rows) {
      const files = this.resolveList((getItems.all(row.id) as { file: string }[]).map(r => r.file));
      if (files.length < 3) continue;
      out.push({
        name: row.name,
        shareCode: row.share_code,
        ownerHandle: row.handle,
        ownerName: row.display_name,
        count: files.length,
        covers: files.slice(0, 3),
        updatedAt: row.updated_at
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  listPublicBoardCandidates(limit = 50): PublicBoardCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT b.id, b.name, b.share_code, b.featured, b.featured_at, b.updated_at, p.handle, p.display_name
         FROM boards b
         LEFT JOIN owner_prefs p ON p.owner_id = b.owner_id
         WHERE b.is_public = 1 AND b.share_code IS NOT NULL
         ORDER BY b.featured DESC, b.updated_at DESC
         LIMIT ?`
      )
      .all(limit) as {
      id: string;
      name: string;
      share_code: string;
      featured: number;
      featured_at: number | null;
      updated_at: number;
      handle: string | null;
      display_name: string | null;
    }[];

    const getItems = this.db.prepare(`SELECT file FROM board_items WHERE board_id = ? ORDER BY added_at DESC`);
    return rows.map(row => {
      const files = this.resolveList((getItems.all(row.id) as { file: string }[]).map(r => r.file));
      return {
        id: row.id,
        name: row.name,
        shareCode: row.share_code,
        ownerHandle: row.handle,
        ownerName: row.display_name,
        count: files.length,
        covers: files.slice(0, 3),
        updatedAt: row.updated_at,
        featured: row.featured === 1,
        featuredAt: row.featured_at
      };
    });
  }

  setBoardFeatured(shareCode: string, featured: boolean): { ok: true; name: string; shareCode: string } | { ok: false; error: string } {
    const row = this.db
      .prepare(`SELECT id, name, share_code, is_public FROM boards WHERE share_code = ?`)
      .get(shareCode) as { id: string; name: string; share_code: string; is_public: number } | undefined;
    if (!row) return { ok: false, error: 'Board not found for that share code.' };
    if (featured && row.is_public !== 1) {
      return { ok: false, error: 'Board is not marked public by its owner.' };
    }
    this.db
      .prepare(`UPDATE boards SET featured = ?, featured_at = ? WHERE id = ?`)
      .run(featured ? 1 : 0, featured ? Date.now() : null, row.id);
    return { ok: true, name: row.name, shareCode: row.share_code };
  }

  mergeGuestIntoUser(guestOwnerId: string, userOwnerId: string, displayName?: string | null): boolean {
    if (!guestOwnerId || guestOwnerId === userOwnerId) return false;
    const hasGuestData =
      this.db.prepare(`SELECT 1 FROM saved_items WHERE owner_id = ? LIMIT 1`).get(guestOwnerId) ||
      this.db.prepare(`SELECT 1 FROM boards WHERE owner_id = ? LIMIT 1`).get(guestOwnerId) ||
      this.db.prepare(`SELECT 1 FROM swipe_marks WHERE owner_id = ? LIMIT 1`).get(guestOwnerId) ||
      this.db.prepare(`SELECT 1 FROM hidden_items WHERE owner_id = ? LIMIT 1`).get(guestOwnerId) ||
      this.db.prepare(`SELECT 1 FROM taste_cards WHERE owner_id = ? LIMIT 1`).get(guestOwnerId) ||
      this.db.prepare(`SELECT 1 FROM owner_prefs WHERE owner_id = ? LIMIT 1`).get(guestOwnerId);

    this.ensurePrefs(userOwnerId, displayName);
    if (!hasGuestData) return false;

    const tx = this.db.transaction(() => {
      // Preserve shared likes link created while browsing as a guest if user doesn't have one yet.
      const guestPrefs = this.db
        .prepare(`SELECT share_likes, likes_share_code FROM owner_prefs WHERE owner_id = ?`)
        .get(guestOwnerId) as { share_likes: number; likes_share_code: string | null } | undefined;
      const userPrefs = this.db
        .prepare(`SELECT likes_share_code FROM owner_prefs WHERE owner_id = ?`)
        .get(userOwnerId) as { likes_share_code: string | null } | undefined;

      this.db
        .prepare(
          `INSERT INTO saved_items (owner_id, file, saved_at)
           SELECT ?, file, saved_at FROM saved_items WHERE owner_id = ?
           ON CONFLICT(owner_id, file) DO UPDATE SET saved_at = MAX(saved_at, excluded.saved_at)`
        )
        .run(userOwnerId, guestOwnerId);

      this.db
        .prepare(
          `INSERT INTO hidden_items (owner_id, file, hidden_at)
           SELECT ?, file, hidden_at FROM hidden_items WHERE owner_id = ?
           ON CONFLICT(owner_id, file) DO UPDATE SET hidden_at = MAX(hidden_at, excluded.hidden_at)`
        )
        .run(userOwnerId, guestOwnerId);

      // Keep saved and hidden disjoint: saving always wins.
      this.db
        .prepare(
          `DELETE FROM hidden_items
           WHERE owner_id = ? AND file IN (SELECT file FROM saved_items WHERE owner_id = ?)`
        )
        .run(userOwnerId, userOwnerId);

      this.db
        .prepare(
          `INSERT INTO opened_items (owner_id, file, opened_at)
           SELECT ?, file, opened_at FROM opened_items WHERE owner_id = ?
           ON CONFLICT(owner_id, file) DO UPDATE SET opened_at = MAX(opened_at, excluded.opened_at)`
        )
        .run(userOwnerId, guestOwnerId);

      this.db
        .prepare(
          `INSERT INTO swipe_marks (owner_id, file, liked, marked_at)
           SELECT ?, file, liked, marked_at FROM swipe_marks WHERE owner_id = ?
           ON CONFLICT(owner_id, file) DO UPDATE SET
             liked = CASE WHEN excluded.marked_at > marked_at THEN excluded.liked ELSE liked END,
             marked_at = MAX(marked_at, excluded.marked_at)`
        )
        .run(userOwnerId, guestOwnerId);

      // Respect board limit when transferring guest boards.
      const userBoards = (
        this.db.prepare(`SELECT COUNT(*) AS n FROM boards WHERE owner_id = ?`).get(userOwnerId) as { n: number }
      ).n;
      const room = Math.max(0, LIMITS.boards - userBoards);
      if (room > 0) {
        this.db
          .prepare(
            `UPDATE boards SET owner_id = ?
             WHERE id IN (
               SELECT id FROM boards WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?
             )`
          )
          .run(userOwnerId, guestOwnerId, room);
      }
      this.db.prepare(`DELETE FROM boards WHERE owner_id = ?`).run(guestOwnerId);

      // Migrate guest taste cards so they stay linked to the signed-in user's handle.
      this.db.prepare(`UPDATE taste_cards SET owner_id = ? WHERE owner_id = ?`).run(userOwnerId, guestOwnerId);

      this.db.prepare(`DELETE FROM saved_items WHERE owner_id = ?`).run(guestOwnerId);
      this.db.prepare(`DELETE FROM hidden_items WHERE owner_id = ?`).run(guestOwnerId);
      this.db.prepare(`DELETE FROM opened_items WHERE owner_id = ?`).run(guestOwnerId);
      this.db.prepare(`DELETE FROM swipe_marks WHERE owner_id = ?`).run(guestOwnerId);
      this.db.prepare(`DELETE FROM owner_prefs WHERE owner_id = ?`).run(guestOwnerId);

      if (guestPrefs?.share_likes === 1 && guestPrefs.likes_share_code && !userPrefs?.likes_share_code) {
        this.db
          .prepare(`UPDATE owner_prefs SET share_likes = 1, likes_share_code = ? WHERE owner_id = ?`)
          .run(guestPrefs.likes_share_code, userOwnerId);
      }
    });
    tx();
    return true;
  }

  createTasteCard(
    ownerId: string,
    rawFiles: string[],
    rawArtists: string[],
    eraLabel?: string | null
  ): SharedTasteCard | null {
    const files = this.resolveList(rawFiles.filter((f): f is string => typeof f === 'string')).slice(0, 6);
    if (files.length === 0) return null;
    const artists = rawArtists
      .filter(a => typeof a === 'string')
      .map(a => a.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 4);
    const era = typeof eraLabel === 'string' ? eraLabel.trim().slice(0, 60) || null : null;
    const filesJson = JSON.stringify(files);
    const artistsJson = JSON.stringify(artists);

    this.ensurePrefs(ownerId);
    const prefs = this.db.prepare(`SELECT handle FROM owner_prefs WHERE owner_id = ?`).get(ownerId) as
      | { handle: string | null }
      | undefined;

    // Return existing card if this owner already created the exact same snapshot.
    const existing = this.db
      .prepare(
        `SELECT code, created_at FROM taste_cards
         WHERE owner_id = ? AND files = ? AND artists = ? AND COALESCE(era_label, '') = COALESCE(?, '')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(ownerId, filesJson, artistsJson, era) as { code: string; created_at: number } | undefined;
    if (existing) {
      return {
        code: existing.code,
        files,
        artists,
        eraLabel: era,
        ownerHandle: prefs?.handle ?? null,
        createdAt: existing.created_at
      };
    }

    const cardCount = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM taste_cards WHERE owner_id = ?`).get(ownerId) as { n: number }
    ).n;
    if (cardCount >= LIMITS.tasteCards) {
      throw new HttpError(400, 'Taste card limit reached.');
    }

    const code = newCode();
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO taste_cards (code, owner_id, files, artists, era_label, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(code, ownerId, filesJson, artistsJson, era, now);
    return {
      code,
      files,
      artists,
      eraLabel: era,
      ownerHandle: prefs?.handle ?? null,
      createdAt: now
    };
  }

  getTasteCard(code: string): SharedTasteCard | null {
    if (!SHARE_CODE_RE.test(code)) return null;
    const row = this.db
      .prepare(
        `SELECT t.code, t.files, t.artists, t.era_label, t.created_at, p.handle
         FROM taste_cards t
         LEFT JOIN owner_prefs p ON p.owner_id = t.owner_id
         WHERE t.code = ?`
      )
      .get(code) as
      | {
          code: string;
          files: string;
          artists: string;
          era_label: string | null;
          created_at: number;
          handle: string | null;
        }
      | undefined;
    if (!row) return null;
    try {
      const files = this.resolveList(JSON.parse(row.files) as string[]);
      const artists = JSON.parse(row.artists) as string[];
      if (!files.length) return null;
      return {
        code: row.code,
        files,
        artists,
        eraLabel: row.era_label,
        ownerHandle: row.handle,
        createdAt: row.created_at
      };
    } catch {
      return null;
    }
  }

  newGuestId(): string {
    return randomUUID();
  }
}
