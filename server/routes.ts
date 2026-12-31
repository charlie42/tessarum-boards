import path from 'node:path';
import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { AppAuth } from './auth.js';
import type { ClipVisualSearch } from './clipSearch.js';
import type { BoardsRepo } from './db.js';
import { renderBoardOg, renderPaintingOg, renderSiteOg, renderTasteCardOg } from './og.js';
import type { PaintingPool } from './pool.js';

const GUEST_COOKIE = 'tb_guest';
const LEGACY_GUEST_COOKIE = 'boards';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_OG_CONCURRENT = 3;

interface Actor {
  ownerId: string;
  isGuest: boolean;
  user: { id: string; email: string; name: string } | null;
}

export interface ApiDeps {
  repo: BoardsRepo;
  pool: PaintingPool;
  auth: AppAuth;
  clipSearch: ClipVisualSearch;
  swipeDir: string;
  wallDir: string;
  disableRateLimit?: boolean;
}

const noop: RequestHandler = (_req, _res, next) => next();

function makeLimiter(disabled: boolean | undefined, windowMs: number, limit: number): RequestHandler {
  if (disabled) return noop;
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a moment and try again.' }
  });
}

export function createApiRouter({
  repo,
  pool,
  auth,
  clipSearch,
  swipeDir,
  wallDir,
  disableRateLimit
}: ApiDeps): Router {
  const router = express.Router();
  const ogCache = new Map<string, { stamp: number; buf: Buffer }>();
  const ogInFlight = new Map<string, Promise<Buffer>>();
  const MAX_OG_CACHE = 80;
  let activeOg = 0;
  const ogQueue: (() => void)[] = [];

  const visualSearchLimiter = makeLimiter(disableRateLimit, 60_000, 60);
  const ogLimiter = makeLimiter(disableRateLimit, 60_000, 60);
  const writeLimiter = makeLimiter(disableRateLimit, 60_000, 180);
  const swipeLimiter = makeLimiter(disableRateLimit, 60_000, 360);
  const tasteCardLimiter = makeLimiter(disableRateLimit, 15 * 60_000, 30);

  function cacheOg(key: string, stamp: number, buf: Buffer) {
    if (ogCache.size >= MAX_OG_CACHE) {
      const oldest = ogCache.keys().next().value;
      if (oldest) ogCache.delete(oldest);
    }
    ogCache.set(key, { stamp, buf });
  }

  async function renderOgOnce(key: string, stamp: number, render: () => Promise<Buffer>): Promise<Buffer> {
    const hit = ogCache.get(key);
    if (hit && hit.stamp === stamp) return hit.buf;

    const flightKey = `${key}@${stamp}`;
    let pending = ogInFlight.get(flightKey);
    if (!pending) {
      pending = (async () => {
        if (activeOg >= MAX_OG_CONCURRENT) {
          await new Promise<void>(resolve => ogQueue.push(resolve));
        }
        activeOg += 1;
        try {
          const buf = await render();
          cacheOg(key, stamp, buf);
          return buf;
        } finally {
          activeOg -= 1;
          const next = ogQueue.shift();
          if (next) next();
        }
      })().finally(() => {
        ogInFlight.delete(flightKey);
      });
      ogInFlight.set(flightKey, pending);
    }
    return pending;
  }

  async function resolveActor(req: Request, res: Response, createGuest = true): Promise<Actor | null> {
    const session = await auth.getSession(req);
    const rawGuest = typeof req.cookies?.[GUEST_COOKIE] === 'string' ? req.cookies[GUEST_COOKIE] : '';
    const rawLegacy = typeof req.cookies?.[LEGACY_GUEST_COOKIE] === 'string' ? req.cookies[LEGACY_GUEST_COOKIE] : '';
    const guestId = UUID_RE.test(rawGuest) ? rawGuest : null;
    const legacyGuestId = UUID_RE.test(rawLegacy) ? rawLegacy : null;

    if (session?.user) {
      const userOwnerId = `user:${session.user.id}`;
      if (guestId) {
        repo.mergeGuestIntoUser(`guest:${guestId}`, userOwnerId, session.user.name);
        res.clearCookie(GUEST_COOKIE, { path: '/' });
      }
      if (legacyGuestId && legacyGuestId !== guestId) {
        repo.mergeGuestIntoUser(`guest:${legacyGuestId}`, userOwnerId, session.user.name);
      }
      if (legacyGuestId) {
        res.clearCookie(LEGACY_GUEST_COOKIE, { path: '/boards' });
        res.clearCookie(LEGACY_GUEST_COOKIE, { path: '/' });
      }
      return {
        ownerId: userOwnerId,
        isGuest: false,
        user: {
          id: session.user.id,
          email: session.user.email,
          name: session.user.name
        }
      };
    }

    if (guestId) {
      return { ownerId: `guest:${guestId}`, isGuest: true, user: null };
    }
    if (legacyGuestId) {
      // Promote legacy Upscaler `boards` cookie to `tb_guest` so existing visitors keep their boards.
      res.cookie(GUEST_COOKIE, legacyGuestId, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.protocol === 'https',
        path: '/',
        maxAge: ONE_YEAR_MS
      });
      return { ownerId: `guest:${legacyGuestId}`, isGuest: true, user: null };
    }
    if (!createGuest) return null;

    const fresh = repo.newGuestId();
    res.cookie(GUEST_COOKIE, fresh, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.protocol === 'https',
      path: '/',
      maxAge: ONE_YEAR_MS
    });
    return { ownerId: `guest:${fresh}`, isGuest: true, user: null };
  }

  // Rate-limit mutating requests across the API. Swiping and single-swipe undo
  // get a higher bucket so fast keyboard swipers (←/→) don't trip the general write cap.
  router.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const isSwipeAction =
      (req.method === 'POST' && /^\/swipe\/?$/i.test(req.path)) ||
      (req.method === 'DELETE' && /^\/swipe\/[^/]+\/?$/i.test(req.path));
    if (isSwipeAction) return swipeLimiter(req, res, next);
    return writeLimiter(req, res, next);
  });

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      paintings: pool.count(),
      googleEnabled: auth.googleEnabled,
      passwordResetEnabled: auth.passwordResetEnabled,
      visualSearch: clipSearch.available
    });
  });

  router.get('/config', (_req, res) => {
    res.json({
      googleEnabled: auth.googleEnabled,
      passwordResetEnabled: auth.passwordResetEnabled,
      totalPaintings: pool.count(),
      visualSearch: clipSearch.available
    });
  });

  // Lightweight interaction beacons compatible with Upscaler's journal rollup/board.
  router.post('/note/hand', (_req, res) => {
    res.status(204).end();
  });

  const NOTE_EVENTS = new Set([
    'card/download',
    'card/copy-image',
    'card/copy-link',
    'card/share',
    'poster/download',
    'poster/copy-image',
    'poster/share',
    'out/wallpaper',
    'out/museum',
    'out/pinterest'
  ]);

  router.post('/note/:group/:action', (req, res) => {
    const key = `${req.params.group}/${req.params.action}`;
    if (!NOTE_EVENTS.has(key)) return res.status(404).end();
    res.status(204).end();
  });

  router.get('/search/visual', visualSearchLimiter, async (req, res, next) => {
    try {
      const q = String(req.query.q ?? '').trim();
      const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 120));
      if (!q || !clipSearch.available) {
        return res.json({ available: clipSearch.available, rows: [], files: [] });
      }
      const rows = await clipSearch.search(q, limit);
      const files = rows.map(r => pool.getByRow(r)?.file).filter((f): f is string => Boolean(f));
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ available: true, rows, files });
    } catch (error) {
      next(error);
    }
  });

  router.get('/state', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(500).json({ error: 'Could not initialize session.' });
      const state = repo.getState(actor.ownerId, actor.isGuest, actor.user?.name);
      res.json({ state, user: actor.user });
    } catch (error) {
      next(error);
    }
  });

  router.post('/saves', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const file = String(req.body?.file ?? '');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(401).json({ error: 'No session.' });
      if (!repo.savePainting(actor.ownerId, file)) {
        return res.status(404).json({ error: 'Painting not found.' });
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/saves/:file', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (actor) repo.unsavePainting(actor.ownerId, req.params.file);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post('/boards', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(401).json({ error: 'No session.' });
      const name = String(req.body?.name ?? '');
      const file = typeof req.body?.file === 'string' ? req.body.file : undefined;
      const board = repo.createBoard(actor.ownerId, name, file);
      res.status(201).json({ board });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/boards/:id', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (!actor) return res.status(404).json({ error: 'Board not found.' });
      const ok = repo.renameBoard(actor.ownerId, req.params.id, String(req.body?.name ?? ''));
      if (!ok) return res.status(404).json({ error: 'Board not found.' });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/boards/:id', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (!actor || !repo.deleteBoard(actor.ownerId, req.params.id)) {
        return res.status(404).json({ error: 'Board not found.' });
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.put('/boards/:id/items', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      const file = String(req.body?.file ?? '');
      if (!actor || !repo.addToBoard(actor.ownerId, req.params.id, file)) {
        return res.status(404).json({ error: 'Board or painting not found.' });
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/boards/:id/items/:file', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (!actor || !repo.removeFromBoard(actor.ownerId, req.params.id, req.params.file)) {
        return res.status(404).json({ error: 'Board not found.' });
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.patch('/boards/:id/share', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (!actor) return res.status(404).json({ error: 'Board not found.' });
      const shared = typeof req.body?.shared === 'boolean' ? req.body.shared : undefined;
      const isPublic = typeof req.body?.isPublic === 'boolean' ? req.body.isPublic : undefined;
      if (isPublic === true && actor.isGuest) {
        return res.status(401).json({ error: 'Sign in to publish a board on your profile.' });
      }
      const updated = repo.setBoardSharing(actor.ownerId, req.params.id, { shared, isPublic });
      if (!updated) return res.status(404).json({ error: 'Board not found.' });
      res.json(updated);
    } catch (error) {
      next(error);
    }
  });

  router.patch('/me/likes-share', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(401).json({ error: 'No session.' });
      const result = repo.setLikesSharing(actor.ownerId, req.body?.enabled === true);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.patch('/me/profile', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (!actor || actor.isGuest) {
        return res.status(401).json({ error: 'Sign in to claim a public profile username.' });
      }
      const handle = String(req.body?.handle ?? '');
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 60) : actor.user?.name;
      const outcome = repo.setProfile(actor.ownerId, handle, displayName);
      if (!outcome.ok) return res.status(400).json({ error: outcome.error });
      res.json({ handle: outcome.handle });
    } catch (error) {
      next(error);
    }
  });

  router.post('/hide', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(401).json({ error: 'No session.' });
      if (!repo.hidePainting(actor.ownerId, String(req.body?.file ?? ''))) {
        return res.status(404).json({ error: 'Painting not found.' });
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/hide/:file', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (actor) repo.unhidePainting(actor.ownerId, req.params.file);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post('/open', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (actor) repo.markOpened(actor.ownerId, String(req.body?.file ?? ''));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post('/swipe', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(401).json({ error: 'No session.' });
      const file = String(req.body?.file ?? '');
      const liked = req.body?.liked === true;
      if (!repo.recordSwipe(actor.ownerId, file, liked)) {
        return res.status(404).json({ error: 'Painting not found.' });
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/swipe/:file', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (actor) repo.undoSwipe(actor.ownerId, req.params.file);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.delete('/swipe', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, false);
      if (actor) repo.resetSwipes(actor.ownerId);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.get('/shared/:code', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const board = repo.getSharedBoard(req.params.code);
    if (!board) return res.status(404).json({ error: 'This board is no longer shared.' });
    res.json(board);
  });

  router.get('/curated', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      curated: pool.curatedBoards().map(({ slug, name, subtitle, files, covers }) => ({
        slug,
        name,
        subtitle,
        count: files.length,
        covers
      })),
      featured: repo.listFeaturedBoards(24)
    });
  });

  router.get('/curated/:slug', (req, res) => {
    const board = pool.getCurated(req.params.slug);
    if (!board) return res.status(404).json({ error: 'Curated board not found.' });
    res.json(board);
  });

  router.get('/profile/:handle', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const profile = repo.getPublicProfile(req.params.handle);
    if (!profile) return res.status(404).json({ error: 'Profile not found.' });
    res.json(profile);
  });

  router.post('/taste-cards', tasteCardLimiter, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const actor = await resolveActor(req, res, true);
      if (!actor) return res.status(401).json({ error: 'No session.' });
      const files = Array.isArray(req.body?.files) ? (req.body.files as string[]) : [];
      const artists = Array.isArray(req.body?.artists) ? (req.body.artists as string[]) : [];
      const eraLabel = typeof req.body?.eraLabel === 'string' ? req.body.eraLabel : null;
      const card = repo.createTasteCard(actor.ownerId, files, artists, eraLabel);
      if (!card) return res.status(400).json({ error: 'Need at least one painting for a taste card.' });
      res.status(201).json(card);
    } catch (error) {
      next(error);
    }
  });

  router.get('/taste-cards/:code', (req, res) => {
    const card = repo.getTasteCard(req.params.code);
    if (!card) return res.status(404).json({ error: 'Taste card not found.' });
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(card);
  });

  // Curated SFW museum masterpieces for each site OG card when running on the full Tessarum archive;
  // falls back automatically to curated boards and pool samples on self-hosted or synthetic archives.
  const PREFERRED_SITE_OG: Record<string, string[]> = {
    boards: ['ts-vl-0263.jpg', 'ts-vl-0036.jpg', 'ts-vl-0178.jpg', 'ts-vl-0226.jpg'],
    swipe: ['ts-vl-0262.jpg', 'ts-vl-0256.jpg', 'ts-vl-0091.jpg', 'ts-vl-0025.jpg'],
    about: ['ts-vl-0495.jpg', 'ts-vl-0043.jpg', 'ts-vl-0037.jpg', 'ts-vl-0065.jpg'],
    api: ['ts-vl-0256.jpg', 'ts-vl-0036.jpg', 'ts-vl-0495.jpg', 'ts-vl-0178.jpg']
  };

  function pickSiteOgFiles(kind: string, offset: number): string[] {
    const preferred = (PREFERRED_SITE_OG[kind] ?? []).filter(f => pool.has(f));
    if (preferred.length >= 4) return preferred;

    const boards = pool.curatedBoards();
    const out: string[] = [...preferred];
    const seen = new Set<string>(preferred);
    if (boards.length > 0) {
      for (let round = 0; round < 3 && out.length < 12; round += 1) {
        for (let i = 0; i < boards.length && out.length < 12; i += 1) {
          const board = boards[(i + offset) % boards.length];
          const candidate = board.files[round + offset] ?? board.files[round];
          if (candidate && !seen.has(candidate)) {
            seen.add(candidate);
            out.push(candidate);
          }
        }
      }
    }
    if (out.length < 12) {
      for (const file of pool.sampleFiles(24)) {
        if (!seen.has(file)) {
          seen.add(file);
          out.push(file);
          if (out.length >= 12) break;
        }
      }
    }
    return out;
  }

  router.get('/og/site/:kind.jpg', ogLimiter, async (req, res, next) => {
    try {
      const kind = req.params.kind;
      const count = pool.count();
      const approx = count >= 1000 ? `${(Math.floor(count / 1000) * 1000).toLocaleString('en-US')}+` : `${count}`;
      const spec =
        kind === 'boards'
          ? {
              offset: 0,
              eyebrow: 'Tessarum Boards',
              title: 'Public-domain museum paintings',
              subtitle: `${approx} works from open museum collections. No ads, no AI.`
            }
          : kind === 'swipe'
            ? {
                offset: 3,
                eyebrow: 'Taste Test',
                title: 'Find your taste in painting',
                subtitle: 'Swipe 10 museum paintings you love to map your eye and tune your wall.'
              }
            : kind === 'about'
              ? {
                  offset: 6,
                  eyebrow: 'About',
                  title: 'Visual discovery for museum art',
                  subtitle: `${approx} public-domain paintings from seven open archives.`
                }
              : kind === 'api'
                ? {
                    offset: 9,
                    eyebrow: 'Public API & MCP',
                    title: 'Visual art search for LLMs',
                    subtitle: `Free CLIP + text search over ${approx} public-domain paintings. No API key.`
                  }
                : null;
      if (!spec) return res.status(404).end();
      const files = pickSiteOgFiles(kind, spec.offset);
      const buf = await renderOgOnce(`s:${kind}`, count, () =>
        renderSiteOg(wallDir, files, spec.title, spec.subtitle, spec.eyebrow)
      );
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.type('image/jpeg').send(buf);
    } catch (error) {
      next(error);
    }
  });

  router.get('/og/taste/:code.jpg', ogLimiter, async (req, res, next) => {
    try {
      const card = repo.getTasteCard(req.params.code);
      if (!card) return res.status(404).end();
      const title = card.ownerHandle ? `@${card.ownerHandle} · Taste in painting` : 'Taste in painting';
      const subtitle =
        card.artists.slice(0, 3).join(' · ') || card.eraLabel || 'Public-domain museum paintings';
      const buf = await renderOgOnce(`t:${card.code}`, 1, () =>
        renderTasteCardOg(wallDir, card.files, title, subtitle, card.eraLabel)
      );
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.type('image/jpeg').send(buf);
    } catch (error) {
      next(error);
    }
  });

  router.get('/about/:file', (req, res) => {
    const about = pool.getAbout(req.params.file);
    if (!about) return res.status(404).json({ error: 'Not found.' });
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(about);
  });

  router.get('/og/board/:code.jpg', ogLimiter, async (req, res, next) => {
    try {
      const board = repo.getSharedBoard(req.params.code);
      if (!board) return res.status(404).end();
      const subtitle = `${board.files.length} ${board.files.length === 1 ? 'painting' : 'paintings'}${board.ownerHandle ? ` · @${board.ownerHandle}` : ''}`;
      const buf = await renderOgOnce(`b:${board.shareCode}`, board.updatedAt, () =>
        renderBoardOg(wallDir, board.files, board.name, subtitle)
      );
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.type('image/jpeg').send(buf);
    } catch (error) {
      next(error);
    }
  });

  router.get('/og/curated/:slug.jpg', ogLimiter, async (req, res, next) => {
    try {
      const board = pool.getCurated(req.params.slug);
      if (!board) return res.status(404).end();
      const buf = await renderOgOnce(`c:${board.slug}`, 1, () =>
        renderBoardOg(wallDir, board.files, board.name, board.subtitle)
      );
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.type('image/jpeg').send(buf);
    } catch (error) {
      next(error);
    }
  });

  router.get('/og/painting/:file', ogLimiter, async (req, res, next) => {
    try {
      const painting = pool.get(req.params.file);
      if (!painting) return res.status(404).end();
      const subtitle = [painting.artist, painting.date, painting.museum].filter(Boolean).join(' · ');
      const buf = await renderOgOnce(`p:${painting.file}`, 1, () =>
        renderPaintingOg(path.join(swipeDir, painting.file), painting.title, subtitle)
      );
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.type('image/jpeg').send(buf);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
