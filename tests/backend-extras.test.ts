import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '../server/auth.js';
import { BoardsRepo, openDatabase } from '../server/db.js';
import { importLegacyBoards } from '../server/import-legacy-boards.js';
import { COLUMNS, countryOf, createJournal, formatsOf, maskPath, refOf } from '../server/journal.js';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tmpDirs.length) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function waitForLogLines(logDir: string, expectedCount: number): Promise<string[]> {
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(logDir, `${day}.tsv`);
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) {
      const lines = fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean);
      if (lines.length >= expectedCount) return lines;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const lines = fs.existsSync(file)
    ? fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
    : [];
  return lines;
}

function parseTsvLine(line: string): Record<(typeof COLUMNS)[number], string> {
  const parts = line.split('\t');
  expect(parts.length).toBe(15);
  const record = {} as Record<(typeof COLUMNS)[number], string>;
  COLUMNS.forEach((col, idx) => {
    record[col] = parts[idx];
  });
  return record;
}

describe('Task 1: Upscaler-compatible TSV journal and owner cookie', () => {
  it('masks private paths, referers, and parses Accept formats accurately', () => {
    expect(maskPath('/b/SecretBoardCode123?foo=1')).toBe('/b/:code');
    expect(maskPath('/t/TasteCode123456')).toBe('/t/:code');
    expect(maskPath('/boards/board/abc123def456')).toBe('/boards/board/:id');
    expect(maskPath('/boards/api/shared/SecretCode123456')).toBe('/boards/api/shared/:code');
    expect(maskPath('/boards/api/taste-cards/TasteCode123456')).toBe('/boards/api/taste-cards/:code');
    expect(maskPath('/boards/api/boards/abc123def456/items')).toBe('/boards/api/boards/:id/items');
    expect(maskPath('/boards/api/og/board/SecretCode123456.jpg')).toBe('/boards/api/og/board/:code');
    expect(maskPath('/boards/api/og/taste/TasteCode123456.jpg')).toBe('/boards/api/og/taste/:code');

    expect(refOf('https://tessarum.com/boards?source=reddit')).toBe('tessarum.com/boards');
    expect(refOf('https://tessarum.com/b/SecretCode123456?x=1')).toBe('tessarum.com/b/:code');
    expect(refOf('https://reddit.com/r/Art?utm_source=share')).toBe('reddit.com/r/Art');
    expect(refOf('')).toBe('-');
    expect(refOf('not-a-url')).toBe('-');

    expect(formatsOf('image/avif,image/webp,image/apng,*/*;q=0.8')).toBe('avif,webp');
    expect(formatsOf('image/jxl, image/heic, image/webp, image/avif')).toBe('jxl,heic,webp,avif');
    expect(formatsOf('text/html,application/xhtml+xml')).toBe('-');
    expect(formatsOf(undefined)).toBe('-');
  });

  it('writes 15-column TSV rows with kind, owner cookie, source, bot, formats, and wire bytes', async () => {
    const logDir = makeTmpDir('tb-journal-');
    const app = express();
    app.use(createJournal(logDir));

    app.get('/boards', (_req, res) => {
      res.type('text/html').send('<html><body>Boards</body></html>');
    });
    app.get('/b/:code', (_req, res) => {
      res.type('text/html').send('<html><body>Shared board</body></html>');
    });
    app.get('/boards/api/state', (_req, res) => {
      res.json({ ok: true });
    });
    app.get('/boards/api/og/board/:code.jpg', (_req, res) => {
      res.type('image/jpeg').send(Buffer.from('jpeg-bytes-here'));
    });
    app.get('/images/swipe/sample.jpg', (_req, res) => {
      res.type('image/jpeg').send(Buffer.from('img-bytes'));
    });
    app.get('/assets/app.js', (_req, res) => {
      res.type('application/javascript').send('console.log(1);');
    });
    app.use((_req, res) => {
      res.status(404).end();
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Page request with ?source=me sets me=1 cookie and logs source=me.
      const r1 = await fetch(`${base}/boards?source=me`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          'Sec-Fetch-Dest': 'document',
          Referer: 'https://reddit.com/r/Art?utm=123'
        }
      });
      expect(r1.status).toBe(200);
      const setCookies1 = r1.headers.getSetCookie?.() ?? [];
      const meCookie = setCookies1.find(c => c.startsWith('me=1'));
      expect(meCookie).toBeTruthy();
      expect(meCookie).toMatch(/HttpOnly/i);
      expect(meCookie).toMatch(/SameSite=Lax/i);
      expect(meCookie).toMatch(/Path=\//i);
      expect(meCookie).toMatch(/Max-Age=31536000/i);

      // 2. Subsequent request with Cookie: me=1 does NOT re-set cookie and overrides ?source=reddit with me.
      const r2 = await fetch(`${base}/b/SecretShareCode12345?source=reddit`, {
        headers: {
          Cookie: 'me=1',
          'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36',
          Referer: 'https://tessarum.com/b/OtherSecretCode999?x=2'
        }
      });
      expect(r2.status).toBe(200);
      expect(r2.headers.getSetCookie?.() ?? []).toEqual([]);

      // 3. Visitor with ?source=reddit on API endpoint + ClaudeBot UA.
      const r3 = await fetch(`${base}/boards/api/state?source=reddit`, {
        headers: {
          'User-Agent': 'ClaudeBot/1.0 (+https://anthropic.com)',
          'Sec-Fetch-Dest': 'empty'
        }
      });
      expect(r3.status).toBe(200);

      // 4. OG image request with AVIF/WebP Accept + preview bot.
      const r4 = await fetch(`${base}/boards/api/og/board/SecretShareCode12345.jpg`, {
        headers: {
          'User-Agent': 'facebookexternalhit/1.1',
          Accept: 'image/avif,image/webp,image/apng,*/*;q=0.8',
          'Sec-Fetch-Dest': 'image'
        }
      });
      expect(r4.status).toBe(200);

      // 5. Image request with Googlebot UA (must resolve quickly without hanging on DNS).
      const r5 = await fetch(`${base}/images/swipe/sample.jpg?source=INVALID!SOURCE`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
          Accept: 'image/webp,*/*'
        }
      });
      expect(r5.status).toBe(200);

      // 6. JS asset with empty UA -> kind=asset, bot=noua.
      const r6 = await fetch(`${base}/assets/app.js`, {
        headers: { 'User-Agent': '' }
      });
      expect(r6.status).toBe(200);

      // 7. 404 miss.
      const r7 = await fetch(`${base}/does-not-exist`, {
        headers: { 'User-Agent': 'curl/8.5.0' }
      });
      expect(r7.status).toBe(404);

      const lines = await waitForLogLines(logDir, 7);
      expect(lines.length).toBe(7);

      const rows = lines.map(parseTsvLine);

      // Row 1: page, ?source=me
      expect(rows[0].kind).toBe('page');
      expect(rows[0].status).toBe('200');
      expect(Number(rows[0].bytes)).toBeGreaterThan(0);
      expect(rows[0].dest).toBe('document');
      expect(rows[0].path).toBe('/boards');
      expect(rows[0].ref).toBe('reddit.com/r/Art');
      expect(rows[0].lang).toBe('en-US');
      expect(rows[0].bot).toBe('-');
      expect(rows[0].formats).toBe('-');
      expect(rows[0].country).toBe('-');
      expect(rows[0].source).toBe('me');

      // Row 2: masked path and referer, owner cookie overrides ?source=reddit
      expect(rows[1].kind).toBe('page');
      expect(rows[1].path).toBe('/b/:code');
      expect(rows[1].ref).toBe('tessarum.com/b/:code');
      expect(rows[1].dest).toBe('none');
      expect(rows[1].source).toBe('me');

      // Row 3: api, claudebot, source=reddit
      expect(rows[2].kind).toBe('api');
      expect(rows[2].path).toBe('/boards/api/state');
      expect(rows[2].bot).toBe('claudebot');
      expect(rows[2].source).toBe('reddit');

      // Row 4: og image, masked path, preview bot, avif,webp
      expect(rows[3].kind).toBe('image');
      expect(rows[3].path).toBe('/boards/api/og/board/:code');
      expect(rows[3].bot).toBe('preview');
      expect(rows[3].formats).toBe('avif,webp');
      expect(Number(rows[3].bytes)).toBe(Buffer.byteLength('jpeg-bytes-here'));

      // Row 5: /images/ -> image, googlebot on loopback -> googlebot:nodns, invalid source -> -
      expect(rows[4].kind).toBe('image');
      expect(rows[4].bot).toBe('googlebot:nodns');
      expect(rows[4].formats).toBe('webp');
      expect(rows[4].source).toBe('-');

      // Row 6: asset, empty UA -> noua
      expect(rows[5].kind).toBe('asset');
      expect(rows[5].bot).toBe('noua');
      expect(rows[5].ua).toBe('-');

      // Row 7: 404 -> miss, curl -> bot
      expect(rows[6].kind).toBe('miss');
      expect(rows[6].status).toBe('404');
      expect(rows[6].bot).toBe('bot');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('logs country from geoip-country and visual search query q without leaking other params', async () => {
    expect(countryOf('8.8.8.8')).toBe('US');
    expect(countryOf('::ffff:8.8.8.8')).toBe('US');
    expect(countryOf('127.0.0.1')).toBe('-');
    expect(countryOf('192.168.1.10')).toBe('-');
    expect(countryOf('')).toBe('-');

    const logDir = makeTmpDir('tb-journal-geo-');
    const app = express();
    app.set('trust proxy', 1);
    app.use(createJournal(logDir));
    app.get('/boards/api/search/visual', (_req, res) => res.json({ available: true, rows: [] }));
    app.get('/boards/api/state', (_req, res) => res.json({ ok: true }));

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${base}/boards/api/search/visual?q=${encodeURIComponent('dark floral\t\n')}&limit=120`, {
        headers: { 'X-Forwarded-For': '8.8.8.8', 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' }
      });
      await fetch(`${base}/boards/api/search/visual?q=%20%20&limit=120`, {
        headers: { 'X-Forwarded-For': '8.8.8.8', 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' }
      });
      await fetch(`${base}/boards/api/state?secret=should-not-log`, {
        headers: { 'X-Forwarded-For': '8.8.8.8', 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' }
      });
      // Non-BMP emoji straddling index 99..100 must not slice a lone surrogate and throw URIError (HTTP 500).
      const emojiBoundaryQuery = `${'a'.repeat(99)}🎨tail`;
      const emojiRes = await fetch(
        `${base}/boards/api/search/visual?q=${encodeURIComponent(emojiBoundaryQuery)}&limit=120`,
        {
          headers: { 'X-Forwarded-For': '8.8.8.8', 'User-Agent': 'Mozilla/5.0 Chrome/130.0.0.0' }
        }
      );
      expect(emojiRes.status).toBe(200);

      const lines = await waitForLogLines(logDir, 4);
      expect(lines.length).toBe(4);
      const rows = lines.map(parseTsvLine);

      expect(rows[0].country).toBe('US');
      expect(rows[0].path).toBe('/boards/api/search/visual?q=dark%20floral');
      expect(rows[1].country).toBe('US');
      expect(rows[1].path).toBe('/boards/api/search/visual');
      expect(rows[2].country).toBe('US');
      expect(rows[2].path).toBe('/boards/api/state');
      expect(rows[3].country).toBe('US');
      expect(rows[3].path).toBe(`/boards/api/search/visual?q=${encodeURIComponent(`${'a'.repeat(99)}🎨`)}`);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

describe('Task 4: Idempotent legacy Upscaler boards importer', () => {
  const knownFiles = new Set(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg']);
  const isKnownFile = (file: string) => knownFiles.has(file);

  const uuid1 = '11111111-2222-3333-4444-555555555555';
  const uuid2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  function writeLegacyFixture(dir: string) {
    fs.mkdirSync(path.join(dir, 'shared'), { recursive: true });

    // User 1: has local board id "b1" with share code, root "All saves" share code, unknown file, hidden & opened.
    fs.writeFileSync(
      path.join(dir, `${uuid1}.json`),
      JSON.stringify({
        saved: { 'p1.jpg': 1700000001000, 'p2.jpg': 1700000002000, 'unknown-gone.jpg': 1700000003000 },
        hidden: { 'p3.jpg': 1700000004000, 'p1.jpg': 1700000005000 },
        opened: { 'p4.jpg': 1700000006000 },
        boards: [
          {
            id: 'b1',
            name: 'Nocturnes',
            share: 'BoardShareCode_1',
            files: { 'p1.jpg': 1700000001500, 'p2.jpg': 1700000002500, 'unknown-gone.jpg': 1700000003500 }
          },
          {
            id: 'b2',
            name: 'Mismatched Share',
            share: 'WrongOwnerCode_9',
            files: { 'p2.jpg': 1700000002600 }
          }
        ],
        share: 'AllSavesCode_001',
        version: 4
      })
    );

    // User 2: ALSO has local board id "b1" (must NOT collide on boards.id PRIMARY KEY!).
    fs.writeFileSync(
      path.join(dir, `${uuid2}.json`),
      JSON.stringify({
        saved: { 'p5.jpg': 1700000010000 },
        hidden: {},
        opened: {},
        boards: [
          {
            id: 'b1',
            name: 'Winter Light',
            share: 'BoardShareCode_2',
            files: { 'p5.jpg': 1700000010500 }
          }
        ],
        version: 2
      })
    );

    // Non-UUID JSON file should be ignored completely.
    fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify({ saved: { 'p1.jpg': 1 } }));

    // Shared link verification files.
    fs.writeFileSync(
      path.join(dir, 'shared', 'BoardShareCode_1.json'),
      JSON.stringify({ owner: uuid1, board: 'b1' })
    );
    fs.writeFileSync(
      path.join(dir, 'shared', 'AllSavesCode_001.json'),
      JSON.stringify({ owner: uuid1, board: 'all' })
    );
    fs.writeFileSync(
      path.join(dir, 'shared', 'BoardShareCode_2.json'),
      JSON.stringify({ owner: uuid2, board: 'b1' })
    );
    // Mismatched link pointing to uuid2 instead of uuid1 should NOT be attached to uuid1's board b2.
    fs.writeFileSync(
      path.join(dir, 'shared', 'WrongOwnerCode_9.json'),
      JSON.stringify({ owner: uuid2, board: 'other' })
    );
  }

  it('supports dry-run, avoids board ID collisions across users, preserves shares, filters unknown files, and is idempotent', () => {
    const legacyDir = makeTmpDir('tb-legacy-');
    writeLegacyFixture(legacyDir);

    const db = openDatabase(':memory:');
    try {
      // Dry-run first: reports counts without writing to SQLite.
      const dry = importLegacyBoards({ legacyDir, db, isKnownFile, dryRun: true });
      expect(dry.dryRun).toBe(true);
      expect(dry.usersScanned).toBe(2);
      expect(dry.usersImported).toBe(2);
      expect(dry.boardsImported).toBe(3);
      expect(dry.boardItemsImported).toBe(4);
      expect(dry.savedImported).toBe(3);
      expect(dry.hiddenImported).toBe(1); // p1.jpg skipped because it is in saved
      expect(dry.openedImported).toBe(1);
      expect(dry.boardSharesImported).toBe(2);
      expect(dry.likesSharesImported).toBe(1);
      expect(dry.unknownFilesSkipped).toBe(2);

      const countAfterDry = (db.prepare(`SELECT COUNT(*) AS n FROM boards`).get() as { n: number }).n;
      expect(countAfterDry).toBe(0);

      // Real import.
      const run1 = importLegacyBoards({ legacyDir, db, isKnownFile });
      expect(run1.usersScanned).toBe(2);
      expect(run1.usersImported).toBe(2);
      expect(run1.usersSkipped).toBe(0);
      expect(run1.boardsImported).toBe(3);
      expect(run1.boardItemsImported).toBe(4);
      expect(run1.savedImported).toBe(3);
      expect(run1.hiddenImported).toBe(1);
      expect(run1.openedImported).toBe(1);
      expect(run1.boardSharesImported).toBe(2);
      expect(run1.likesSharesImported).toBe(1);
      expect(run1.unknownFilesSkipped).toBe(2);
      expect(run1.errors).toEqual([]);

      // Verify state through BoardsRepo.
      const repo = new BoardsRepo(db, isKnownFile);
      const u1 = repo.getState(`guest:${uuid1}`, true);
      expect(Object.keys(u1.saved).sort()).toEqual(['p1.jpg', 'p2.jpg']);
      expect(Object.keys(u1.hidden)).toEqual(['p3.jpg']);
      expect(Object.keys(u1.opened)).toEqual(['p4.jpg']);
      expect(u1.shareLikes).toBe(true);
      expect(u1.likesShareCode).toBe('AllSavesCode_001');
      expect(u1.boards.length).toBe(2);
      const u1b1 = u1.boards.find(b => b.name === 'Nocturnes');
      const u1b2 = u1.boards.find(b => b.name === 'Mismatched Share');
      expect(u1b1?.shareCode).toBe('BoardShareCode_1');
      expect(Object.keys(u1b1?.files ?? {}).sort()).toEqual(['p1.jpg', 'p2.jpg']);
      expect(u1b2?.shareCode).toBeNull();

      const u2 = repo.getState(`guest:${uuid2}`, true);
      expect(Object.keys(u2.saved)).toEqual(['p5.jpg']);
      expect(u2.boards.length).toBe(1);
      expect(u2.boards[0].name).toBe('Winter Light');
      expect(u2.boards[0].shareCode).toBe('BoardShareCode_2');
      expect(u2.boards[0].id).not.toBe(u1b1?.id);

      // Verify shared board lookups work for both board shares and root All Saves share.
      const sharedB1 = repo.getSharedBoard('BoardShareCode_1');
      expect(sharedB1?.name).toBe('Nocturnes');
      expect(sharedB1?.files).toEqual(['p2.jpg', 'p1.jpg']);

      const sharedB2 = repo.getSharedBoard('BoardShareCode_2');
      expect(sharedB2?.name).toBe('Winter Light');
      expect(sharedB2?.files).toEqual(['p5.jpg']);

      const sharedLikes = repo.getSharedBoard('AllSavesCode_001');
      expect(sharedLikes?.isLikes).toBe(true);
      expect(sharedLikes?.files).toEqual(['p2.jpg', 'p1.jpg']);

      // Modify a board name in SQLite to ensure a second run does NOT clobber newer data.
      repo.renameBoard(`guest:${uuid1}`, u1b1!.id, 'Renamed After Migration');

      // Second run must be 100% idempotent.
      const run2 = importLegacyBoards({ legacyDir, db, isKnownFile });
      expect(run2.usersScanned).toBe(2);
      expect(run2.usersImported).toBe(0);
      expect(run2.usersSkipped).toBe(2);
      expect(run2.boardsImported).toBe(0);
      expect(run2.boardItemsImported).toBe(0);
      expect(run2.savedImported).toBe(0);
      expect(run2.hiddenImported).toBe(0);
      expect(run2.openedImported).toBe(0);
      expect(run2.boardSharesImported).toBe(0);
      expect(run2.likesSharesImported).toBe(0);

      const u1After = repo.getState(`guest:${uuid1}`, true);
      expect(u1After.boards.find(b => b.id === u1b1!.id)?.name).toBe('Renamed After Migration');

      // Revoked shares (absent from shared/ directory) must NOT be resurrected.
      const revokedUuid = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
      fs.writeFileSync(
        path.join(legacyDir, `${revokedUuid}.json`),
        JSON.stringify({
          saved: { 'p1.jpg': 1700000020000 },
          boards: [{ id: 'b9', name: 'Revoked Board', share: 'RevokedShareCode1', files: { 'p1.jpg': 1700000020000 } }],
          share: 'RevokedLikesCode1'
        })
      );
      const runRevoked = importLegacyBoards({ legacyDir, db, isKnownFile });
      expect(runRevoked.boardSharesImported).toBe(0);
      expect(runRevoked.likesSharesImported).toBe(0);
      expect(repo.getSharedBoard('RevokedShareCode1')).toBeNull();
      expect(repo.getSharedBoard('RevokedLikesCode1')).toBeNull();

      // After a migrated guest signs in (mergeGuestIntoUser moves boards to user:*),
      // re-running the importer must NOT duplicate the board under guest:<uuid>.
      repo.mergeGuestIntoUser(`guest:${uuid2}`, 'user:signed-in-1', 'Signed User');
      const runAfterMerge = importLegacyBoards({ legacyDir, db, isKnownFile });
      expect(runAfterMerge.boardsImported).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe('Task 2: Password reset via Resend in auth.ts', () => {
  async function mountAuthApp(options: { resendApiKey?: string; emailFrom?: string }) {
    const db = openDatabase(':memory:');
    const app = express();
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const baseURL = `http://127.0.0.1:${port}`;

    const appAuth = createAuth({
      db,
      baseURL,
      basePath: '/boards/api/auth',
      secret: 'test-secret-must-be-at-least-32-chars',
      resendApiKey: options.resendApiKey,
      emailFrom: options.emailFrom
    });
    await appAuth.migrate();

    const handler = toNodeHandler(appAuth.auth);
    app.all('/boards/api/auth/*', (req, res, next) => {
      Promise.resolve(handler(req, res)).catch(next);
    });

    return {
      appAuth,
      baseURL,
      close: async () => {
        await new Promise<void>(resolve => server.close(() => resolve()));
        db.close();
      }
    };
  }

  it('disables password reset when resendApiKey is omitted or blank', async () => {
    const { appAuth, baseURL, close } = await mountAuthApp({ resendApiKey: '   ' });
    try {
      expect(appAuth.passwordResetEnabled).toBe(false);

      const res = await fetch(`${baseURL}/boards/api/auth/request-password-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@example.com', redirectTo: `${baseURL}/boards/reset` })
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe('RESET_PASSWORD_DISABLED');
    } finally {
      await close();
    }
  });

  it('sends a Resend plain-text email on password reset and completes password reset flow', async () => {
    const { appAuth, baseURL, close } = await mountAuthApp({
      resendApiKey: 're_test_secret_key_123',
      emailFrom: 'Tessarum <reset@tessarum.com>'
    });
    const realFetch = globalThis.fetch;
    const resendCalls: { url: string; init?: RequestInit }[] = [];

    try {
      expect(appAuth.passwordResetEnabled).toBe(true);

      // Sign up a user first.
      const signUpRes = await realFetch(`${baseURL}/boards/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'painter@example.com',
          password: 'old-password-123',
          name: 'Ada'
        })
      });
      expect(signUpRes.status).toBe(200);

      // Intercept only calls to Resend API.
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'https://api.resend.com/emails') {
          resendCalls.push({ url, init });
          return new Response(JSON.stringify({ id: 'email_123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return realFetch(input, init);
      });

      const reqResetRes = await realFetch(`${baseURL}/boards/api/auth/request-password-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'painter@example.com',
          redirectTo: `${baseURL}/boards/reset-password`
        })
      });
      expect(reqResetRes.status).toBe(200);
      expect(resendCalls.length).toBe(1);

      const call = resendCalls[0];
      const headers = new Headers(call.init?.headers);
      expect(headers.get('authorization')).toBe('Bearer re_test_secret_key_123');
      expect(headers.get('content-type')).toBe('application/json');
      expect(call.init?.signal).toBeTruthy();

      const payload = JSON.parse(String(call.init?.body)) as {
        from: string;
        to: string[];
        subject: string;
        text: string;
      };
      expect(payload.from).toBe('Tessarum <reset@tessarum.com>');
      expect(payload.to).toEqual(['painter@example.com']);
      expect(payload.subject).toBe('Reset your Tessarum Boards password');
      expect(payload.text).not.toContain('\u2014');

      // Extract token from the emailed reset URL and complete the reset.
      const urlMatch = payload.text.match(/https?:\/\/[^\s]+/);
      expect(urlMatch).toBeTruthy();
      const emailedUrl = new URL(urlMatch![0]);
      const tokenMatch = emailedUrl.pathname.match(/\/reset-password\/([^/]+)$/);
      expect(tokenMatch).toBeTruthy();
      const token = tokenMatch![1];

      const resetRes = await realFetch(`${baseURL}/boards/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          newPassword: 'brand-new-password-456'
        })
      });
      expect(resetRes.status).toBe(200);

      // Sign in with the new password succeeds.
      const signInRes = await realFetch(`${baseURL}/boards/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'painter@example.com',
          password: 'brand-new-password-456'
        })
      });
      expect(signInRes.status).toBe(200);

      // Verify Resend error does not cause unhandled rejection or leak secret.
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'https://api.resend.com/emails') {
          return new Response('rate limited', { status: 429 });
        }
        return realFetch(input, init);
      });

      const failedDeliveryRes = await realFetch(`${baseURL}/boards/api/auth/request-password-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'painter@example.com',
          redirectTo: `${baseURL}/boards/reset-password`
        })
      });
      expect(failedDeliveryRes.status).toBe(200);
      expect(errSpy).toHaveBeenCalled();
      const logged = errSpy.mock.calls.map(c => c.join(' ')).join('\n');
      expect(logged).toContain('429');
      expect(logged).not.toContain('re_test_secret_key_123');
    } finally {
      await close();
    }
  });
});
