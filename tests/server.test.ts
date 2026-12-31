import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BoardsRepo } from '../server/db.js';
import { API_BASE, createApp } from '../server/index.js';
import { maskPath } from '../server/journal.js';
import { injectMeta } from '../server/og.js';
import { createTempImagesFixture } from './fixture.js';

let baseUrl = '';
let closeServer: () => Promise<void>;
let cleanupFixture: (() => void) | null = null;
let sampleFiles: string[] = [];
let appRepo: BoardsRepo;
let usingFullDataset = false;

// Tiny cookie jar helper for testing HTTP flows.
class CookieClient {
  private cookies = new Map<string, string>();

  async fetch(urlPath: string, init?: RequestInit) {
    const cookieHeader = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...init,
      redirect: 'manual',
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        ...init?.headers
      }
    });
    const setCookies = res.headers.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (!val || /Max-Age=0/i.test(raw)) this.cookies.delete(name);
      else this.cookies.set(name, val);
    }
    return res;
  }
}

beforeAll(async () => {
  let imagesDir = process.env.TEST_IMAGES_DIR;
  if (imagesDir && fs.existsSync(path.join(imagesDir, 'swipe', 'index.json'))) {
    usingFullDataset = true;
  } else {
    const fx = await createTempImagesFixture();
    imagesDir = fx.imagesDir;
    sampleFiles = fx.sampleFiles;
    cleanupFixture = fx.cleanup;
  }

  const { app, repo, close } = await createApp({
    imagesDir,
    dataDir: usingFullDataset ? undefined : imagesDir,
    dbPath: ':memory:',
    siteOrigin: 'http://127.0.0.1',
    authSecret: 'test-secret-must-be-32-characters-long',
    disableJournal: true,
    disableRateLimit: true
  });
  appRepo = repo;

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  if (usingFullDataset) {
    const idxRes = await fetch(`${baseUrl}/swipe/data/index.json`);
    const idx = (await idxRes.json()) as { items: [string, ...unknown[]][] };
    sampleFiles = idx.items.slice(0, 12).map(r => r[0]);
  }

  closeServer = async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    close();
    cleanupFixture?.();
  };
});

afterAll(async () => {
  await closeServer();
});

describe('Server API, boards flow, featured boards, guest->user merge, and security', () => {
  it('supports guest saving, copying across boards, link-only sharing, sign-up merge, and featured boards', async () => {
    const guest = new CookieClient();
    const s0 = await guest.fetch(`${API_BASE}/state`);
    expect(s0.status).toBe(200);
    const data0 = (await s0.json()) as { state: { isGuest: boolean } };
    expect(data0.state.isGuest).toBe(true);

    // Save 4 paintings and hide 1 other painting (then save it too on another account to verify disjoint merge).
    for (const file of sampleFiles.slice(0, 4)) {
      const r = await guest.fetch(`${API_BASE}/saves`, { method: 'POST', body: JSON.stringify({ file }) });
      expect(r.status).toBe(200);
    }

    // Create Board A with 3 paintings (minimum for featured) and Board B with painting 0.
    const bA = (await (
      await guest.fetch(`${API_BASE}/boards`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Stormy Seas', file: sampleFiles[0] })
      })
    ).json()) as { board: { id: string } };
    await guest.fetch(`${API_BASE}/boards/${bA.board.id}/items`, {
      method: 'PUT',
      body: JSON.stringify({ file: sampleFiles[1] })
    });
    await guest.fetch(`${API_BASE}/boards/${bA.board.id}/items`, {
      method: 'PUT',
      body: JSON.stringify({ file: sampleFiles[2] })
    });
    await guest.fetch(`${API_BASE}/boards/${bA.board.id}/items`, {
      method: 'PUT',
      body: JSON.stringify({ file: sampleFiles[3] })
    });

    const bB = (await (
      await guest.fetch(`${API_BASE}/boards`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Night Light', file: sampleFiles[0] })
      })
    ).json()) as { board: { id: string } };

    // Remove painting 0 from Board A; it must remain on Board B and in saved.
    await guest.fetch(`${API_BASE}/boards/${bA.board.id}/items/${encodeURIComponent(sampleFiles[0])}`, {
      method: 'DELETE'
    });

    const s1 = (await (await guest.fetch(`${API_BASE}/state`)).json()) as {
      state: { saved: Record<string, number>; boards: { id: string; files: Record<string, number> }[] };
    };
    expect(s1.state.saved[sampleFiles[0]]).toBeTruthy();
    expect(s1.state.boards.find(b => b.id === bA.board.id)?.files[sampleFiles[0]]).toBeUndefined();
    expect(s1.state.boards.find(b => b.id === bB.board.id)?.files[sampleFiles[0]]).toBeTruthy();

    // Guests cannot publish a board to public profiles (401), only private share-by-link.
    const guestPublicAttempt = await guest.fetch(`${API_BASE}/boards/${bA.board.id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ shared: true, isPublic: true })
    });
    expect(guestPublicAttempt.status).toBe(401);

    const shareRes = (await (
      await guest.fetch(`${API_BASE}/boards/${bA.board.id}/share`, {
        method: 'PATCH',
        body: JSON.stringify({ shared: true })
      })
    ).json()) as { shareCode: string; isPublic: boolean };
    expect(shareRes.shareCode).toBeTruthy();
    expect(shareRes.isPublic).toBe(false);

    const sharedRes = await fetch(`${baseUrl}${API_BASE}/shared/${shareRes.shareCode}`);
    expect(sharedRes.status).toBe(200);
    const shared = (await sharedRes.json()) as { name: string; files: string[] };
    expect(shared.name).toBe('Stormy Seas');
    expect(shared.files.length).toBe(3);

    const htmlRes = await fetch(`${baseUrl}/b/${shareRes.shareCode}`);
    expect(htmlRes.headers.get('x-robots-tag')).toBe('noindex');
    const html = await htmlRes.text();
    expect(html).toContain('Stormy Seas, Tessarum Boards');
    expect(html).toContain(`${API_BASE}/og/board/${shareRes.shareCode}.jpg`);

    const ogRes = await fetch(`${baseUrl}${API_BASE}/og/board/${shareRes.shareCode}.jpg`);
    expect(ogRes.status).toBe(200);
    const ogBuf = Buffer.from(await ogRes.arrayBuffer());
    const meta = await sharp(ogBuf).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(630);
    expect(meta.format).toBe('jpeg');

    // Guest enables shared likes and creates a taste card before signing up.
    const likesShare = (await (
      await guest.fetch(`${API_BASE}/me/likes-share`, { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
    ).json()) as { shareLikes: boolean; likesShareCode: string };
    expect(likesShare.shareLikes).toBe(true);

    const guestCardRes = await guest.fetch(`${API_BASE}/taste-cards`, {
      method: 'POST',
      body: JSON.stringify({
        files: sampleFiles.slice(0, 6),
        artists: ['Caspar David Friedrich'],
        eraLabel: 'Mostly 19th century'
      })
    });
    expect(guestCardRes.status).toBe(201);
    const guestCard = (await guestCardRes.json()) as { code: string };

    // Record swipe & sign up with Better Auth -> saves, boards, swipes, shared likes & taste cards all merge!
    await guest.fetch(`${API_BASE}/swipe`, {
      method: 'POST',
      body: JSON.stringify({ file: sampleFiles[4], liked: true })
    });

    const signUp = await guest.fetch(`${API_BASE}/auth/sign-up/email`, {
      method: 'POST',
      body: JSON.stringify({
        email: 'curator@example.com',
        password: 'museum-password-123',
        name: 'Clara'
      })
    });
    expect(signUp.status).toBe(200);

    const merged = (await (await guest.fetch(`${API_BASE}/state`)).json()) as {
      state: {
        isGuest: boolean;
        shareLikes: boolean;
        likesShareCode: string | null;
        boards: { id: string }[];
        swipeYes: string[];
        saved: Record<string, number>;
      };
      user: { email: string } | null;
    };
    expect(merged.state.isGuest).toBe(false);
    expect(merged.user?.email).toBe('curator@example.com');
    expect(merged.state.boards.length).toBe(2);
    expect(merged.state.swipeYes).toContain(sampleFiles[4]);
    expect(merged.state.saved[sampleFiles[0]]).toBeTruthy();
    // Guest's shared likes link survived sign-up!
    expect(merged.state.shareLikes).toBe(true);
    expect(merged.state.likesShareCode).toBe(likesShare.likesShareCode);
    expect((await fetch(`${baseUrl}${API_BASE}/shared/${likesShare.likesShareCode}`)).status).toBe(200);

    // Claim a public profile handle and publish Board A publicly.
    const handleRes = await guest.fetch(`${API_BASE}/me/profile`, {
      method: 'PATCH',
      body: JSON.stringify({ handle: 'clara_art' })
    });
    expect(handleRes.status).toBe(200);

    // Guest taste card migrated to signed-in user and now reflects @clara_art!
    const migratedCard = (await (await fetch(`${baseUrl}${API_BASE}/taste-cards/${guestCard.code}`)).json()) as {
      ownerHandle: string | null;
    };
    expect(migratedCard.ownerHandle).toBe('clara_art');

    const pubShare = await guest.fetch(`${API_BASE}/boards/${bA.board.id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ shared: true, isPublic: true })
    });
    expect(pubShare.status).toBe(200);

    // Appears on user's profile, but NOT on Explore Featured until explicitly featured.
    const profRes = await fetch(`${baseUrl}${API_BASE}/profile/clara_art`);
    expect(profRes.status).toBe(200);
    const prof = (await profRes.json()) as { handle: string; boards: { name: string }[] };
    expect(prof.boards.some(b => b.name === 'Stormy Seas')).toBe(true);

    const curatedBefore = (await (await fetch(`${baseUrl}${API_BASE}/curated`)).json()) as {
      featured: { shareCode: string }[];
    };
    expect(curatedBefore.featured.some(b => b.shareCode === shareRes.shareCode)).toBe(false);

    // Curator features the board -> now appears in Featured.
    const featRes = appRepo.setBoardFeatured(shareRes.shareCode, true);
    expect(featRes.ok).toBe(true);

    const curatedAfter = (await (await fetch(`${baseUrl}${API_BASE}/curated`)).json()) as {
      featured: { shareCode: string; ownerHandle: string | null }[];
    };
    expect(curatedAfter.featured.some(b => b.shareCode === shareRes.shareCode && b.ownerHandle === 'clara_art')).toBe(
      true
    );

    // Turning off public removes it from Featured automatically.
    await guest.fetch(`${API_BASE}/boards/${bA.board.id}/share`, {
      method: 'PATCH',
      body: JSON.stringify({ shared: true, isPublic: false })
    });
    const curatedRemoved = (await (await fetch(`${baseUrl}${API_BASE}/curated`)).json()) as {
      featured: { shareCode: string }[];
    };
    expect(curatedRemoved.featured.some(b => b.shareCode === shareRes.shareCode)).toBe(false);
  });

  it('prevents injectMeta $ expansion and strips control chars in OG SVGs', async () => {
    const template =
      '<html><head><title>X</title><meta name="description" content="D" /><meta property="og:title" content="T" /><meta property="og:description" content="D" /><!--OG_EXTRA--></head></html>';
    const hostile = "$`$'$&\" onclick=\"alert(1)\x00\x07";
    const out = injectMeta(template, {
      title: hostile,
      description: hostile,
      url: 'https://example.com/b/test',
      image: 'https://example.com/boards/api/og/board/test.jpg'
    });
    expect(out.length).toBeLessThan(1000);
    expect(out).not.toContain('onclick="alert(1)"');
    expect(out).not.toContain('\x00');
    expect(out).toContain('$`$&#39;$&amp;&quot;');

    // Board with control chars still renders a valid OG JPEG instead of crashing librsvg.
    const guest = new CookieClient();
    const b = (await (
      await guest.fetch(`${API_BASE}/boards`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Bad\x00\x07Title & <tag>', file: sampleFiles[0] })
      })
    ).json()) as { board: { id: string } };
    const shared = (await (
      await guest.fetch(`${API_BASE}/boards/${b.board.id}/share`, {
        method: 'PATCH',
        body: JSON.stringify({ shared: true })
      })
    ).json()) as { shareCode: string };
    const ogRes = await fetch(`${baseUrl}${API_BASE}/og/board/${shared.shareCode}.jpg`);
    expect(ogRes.status).toBe(200);
  });

  it('returns clean 404 for missing files and 400 for malformed JSON without caching errors', async () => {
    const missingImg = await fetch(`${baseUrl}/images/swipe/does-not-exist.jpg`);
    expect(missingImg.status).toBe(404);
    expect(missingImg.headers.get('cache-control')).toBeNull();

    const missingData = await fetch(`${baseUrl}/swipe/data/near.bin`);
    if (!usingFullDataset) {
      expect(missingData.status).toBe(404);
      expect(missingData.headers.get('cache-control')).toBeNull();
    }

    const badJson = await fetch(`${baseUrl}${API_BASE}/saves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json'
    });
    expect(badJson.status).toBe(400);
  });

  it('masks private codes and strips query strings in journal paths', () => {
    expect(maskPath('/b/AbCdEf123456?ref=ig')).toBe('/b/:code');
    expect(maskPath('/t/XyZ987654321')).toBe('/t/:code');
    expect(maskPath('/boards/board/deadbeef1234')).toBe('/boards/board/:id');
    expect(maskPath('/boards/api/boards/deadbeef1234/share')).toBe('/boards/api/boards/:id/share');
    expect(maskPath('/boards/api/og/board/AbCdEf123456.jpg')).toBe('/boards/api/og/board/:code');
    expect(maskPath('/boards/api/auth/reset-password/super-secret-token-12345?callbackURL=/boards/reset-password')).toBe(
      '/boards/api/auth/reset-password/:token'
    );
    expect(maskPath('/boards/api/search/visual?q=dark+floral')).toBe('/boards/api/search/visual');
  });

  it('deduplicates identical taste cards and serves OG preview', async () => {
    const guest = new CookieClient();
    const payload = {
      files: sampleFiles.slice(0, 6),
      artists: ['Caspar David Friedrich', 'Vilhelm Hammershøi'],
      eraLabel: 'Mostly 19th century'
    };
    const r1 = await guest.fetch(`${API_BASE}/taste-cards`, { method: 'POST', body: JSON.stringify(payload) });
    expect(r1.status).toBe(201);
    const c1 = (await r1.json()) as { code: string };

    const r2 = await guest.fetch(`${API_BASE}/taste-cards`, { method: 'POST', body: JSON.stringify(payload) });
    expect(r2.status).toBe(201);
    const c2 = (await r2.json()) as { code: string };
    expect(c2.code).toBe(c1.code);

    const htmlRes = await fetch(`${baseUrl}/t/${c1.code}`);
    expect(htmlRes.headers.get('x-robots-tag')).toBe('noindex');
    expect(await htmlRes.text()).toContain(`${API_BASE}/og/taste/${c1.code}.jpg`);

    const ogRes = await fetch(`${baseUrl}${API_BASE}/og/taste/${c1.code}.jpg`);
    expect(ogRes.status).toBe(200);
    const meta = await sharp(Buffer.from(await ogRes.arrayBuffer())).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(630);
  });

  it('refuses to start in production without a strong BETTER_AUTH_SECRET', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.BETTER_AUTH_SECRET;
    process.env.NODE_ENV = 'production';
    process.env.BETTER_AUTH_SECRET = 'change-me-in-production-use-32-chars-minimum';
    try {
      await expect(createApp({ dbPath: ':memory:', disableJournal: true })).rejects.toThrow(/BETTER_AUTH_SECRET/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
      else process.env.BETTER_AUTH_SECRET = prevSecret;
    }
  });

  it('serves About prose and structured metadata without JS for crawlers and agents', async () => {
    const aboutRes = await fetch(`${baseUrl}/boards/about`);
    expect(aboutRes.status).toBe(200);
    const aboutHtml = await aboutRes.text();
    expect(aboutHtml).toContain('Who is it for?');
    expect(aboutHtml).toContain('book covers, album art, posters');
    expect(aboutHtml).toContain('Frame TV');
    expect(aboutHtml).toContain('Open source &amp; contact');
    expect(aboutHtml).toContain('github.com/charlie42/tessarum-boards');
    expect(aboutHtml).toContain('application/ld+json');
    expect(aboutHtml).toContain(`${API_BASE}/og/site/about.jpg`);
    expect(aboutHtml).toContain('name="twitter:image"');

    const homeRes = await fetch(`${baseUrl}/boards`);
    expect(homeRes.status).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain('application/ld+json');
    expect(homeHtml).toContain('DesignApplication');
    expect(homeHtml).toContain(`${API_BASE}/og/site/boards.jpg`);

    const swipeRes = await fetch(`${baseUrl}/boards/swipe`);
    expect(swipeRes.status).toBe(200);
    const swipeHtml = await swipeRes.text();
    expect(swipeHtml).toContain('Discover Your Taste in Art');
    expect(swipeHtml).toContain('Free, no sign-up');
    expect(swipeHtml).toContain('rel="canonical" href="http://127.0.0.1/swipe"');
    expect(swipeHtml).toContain('application/ld+json');
    expect(swipeHtml).toContain('Tessarum Art Taste Test');
    expect(swipeHtml).toContain('Rijksmuseum');
    expect(swipeHtml).toContain('no account or sign-up required');
    expect(swipeHtml).toContain(`${API_BASE}/og/site/swipe.jpg`);

    const rootSwipeRes = await fetch(`${baseUrl}/swipe`);
    expect(rootSwipeRes.status).toBe(200);
    expect(await rootSwipeRes.text()).toContain('Discover your taste in art');

    for (const trailing of ['/swipe/', '/boards/swipe/']) {
      const trailingRes = await fetch(`${baseUrl}${trailing}`);
      expect(trailingRes.status).toBe(200);
      const trailingHtml = await trailingRes.text();
      expect(trailingHtml).toContain('Discover your taste in art');
      expect(trailingHtml).toContain('rel="canonical" href="http://127.0.0.1/swipe"');
      expect(trailingHtml).toContain('Tessarum Art Taste Test');
    }

    for (const kind of ['boards', 'swipe', 'about']) {
      const ogRes = await fetch(`${baseUrl}${API_BASE}/og/site/${kind}.jpg`);
      expect(ogRes.status).toBe(200);
      const meta = await sharp(Buffer.from(await ogRes.arrayBuffer())).metadata();
      expect(meta.width).toBe(1200);
      expect(meta.height).toBe(630);
      expect(meta.format).toBe('jpeg');
    }

    const badSiteOg = await fetch(`${baseUrl}${API_BASE}/og/site/unknown.jpg`);
    expect(badSiteOg.status).toBe(404);

    const resetRes = await fetch(`${baseUrl}/boards/reset-password?token=secret-reset-token-999`);
    expect(resetRes.status).toBe(200);
    expect(resetRes.headers.get('x-robots-tag')).toBe('noindex');
    expect(resetRes.headers.get('cache-control')).toBe('no-store');
    const resetHtml = await resetRes.text();
    expect(resetHtml).not.toContain('secret-reset-token-999');

    const handRes = await fetch(`${baseUrl}${API_BASE}/note/hand`, { method: 'POST' });
    expect(handRes.status).toBe(204);

    // Crawlable <noscript> HTML inside #root on /boards, /boards/curated/*, and /p/* (no flash for JS users, and none on /boards/saved).
    expect(homeHtml).toContain('<div id="root"><noscript><main');
    expect(homeHtml).toContain('<h1>Tessarum Boards</h1>');
    expect(homeHtml).toContain('<h2>Selected paintings</h2>');
    expect(homeHtml).toContain(`/p/${encodeURIComponent(sampleFiles[0])}`);

    const savedRes = await fetch(`${baseUrl}/boards/saved`);
    expect(savedRes.status).toBe(200);
    expect(savedRes.headers.get('x-robots-tag')).toBe('noindex');
    expect(await savedRes.text()).toContain('<div id="root"></div>');

    const curatedList = (await (await fetch(`${baseUrl}${API_BASE}/curated`)).json()) as {
      curated: { slug: string; name: string }[];
    };
    if (curatedList.curated.length > 0) {
      const firstBoard = curatedList.curated[0];
      expect(homeHtml).toContain(`/boards/curated/${encodeURIComponent(firstBoard.slug)}`);
      const curRes = await fetch(`${baseUrl}/boards/curated/${encodeURIComponent(firstBoard.slug)}`);
      expect(curRes.status).toBe(200);
      const curHtml = await curRes.text();
      expect(curHtml).toContain(`<h1>${firstBoard.name.replaceAll('&', '&amp;')}</h1>`);
      expect(curHtml).toContain('CollectionPage');
      expect(curHtml).toContain('/p/');
    }

    const pRes = await fetch(`${baseUrl}/p/${encodeURIComponent(sampleFiles[0])}`);
    expect(pRes.status).toBe(200);
    const pHtml = await pRes.text();
    expect(pHtml).toContain('VisualArtwork');
    expect(pHtml).toContain('<h1>');
    expect(pHtml).toContain('Explore Tessarum Boards');

    // Allowlisted share & outbound click beacons return 204; arbitrary note paths return 404.
    for (const ev of [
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
    ]) {
      const r = await fetch(`${baseUrl}${API_BASE}/note/${ev}`, { method: 'POST' });
      expect(r.status).toBe(204);
    }
    const badNote = await fetch(`${baseUrl}${API_BASE}/note/evil/payload`, { method: 'POST' });
    expect(badNote.status).toBe(404);
  });

  it('promotes legacy Upscaler boards cookie to tb_guest and exposes passwordResetEnabled config', async () => {
    const cfg = (await (await fetch(`${baseUrl}${API_BASE}/config`)).json()) as {
      googleEnabled: boolean;
      passwordResetEnabled: boolean;
    };
    expect(cfg.passwordResetEnabled).toBe(false);

    const legacyUuid = '11111111-2222-4333-8444-555555555555';
    appRepo.savePainting(`guest:${legacyUuid}`, sampleFiles[0]);
    const res = await fetch(`${baseUrl}${API_BASE}/state`, {
      headers: { Cookie: `boards=${legacyUuid}` }
    });
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie?.() ?? [];
    expect(setCookies.some(c => c.startsWith(`tb_guest=${legacyUuid}`))).toBe(true);
    const body = (await res.json()) as { state: { ownerId: string; saved: Record<string, number> } };
    expect(body.state.ownerId).toBe(`guest:${legacyUuid}`);
    expect(body.state.saved[sampleFiles[0]]).toBeTruthy();
  });

  it('renders a clean OG card for empty boards and profile fallback when only likes are shared', async () => {
    const guest = new CookieClient();
    await guest.fetch(`${API_BASE}/saves`, { method: 'POST', body: JSON.stringify({ file: sampleFiles[0] }) });
    const emptyBoard = (await (
      await guest.fetch(`${API_BASE}/boards`, { method: 'POST', body: JSON.stringify({ name: 'Empty Room' }) })
    ).json()) as { board: { id: string } };
    const shared = (await (
      await guest.fetch(`${API_BASE}/boards/${emptyBoard.board.id}/share`, {
        method: 'PATCH',
        body: JSON.stringify({ shared: true })
      })
    ).json()) as { shareCode: string };

    const emptyOg = await fetch(`${baseUrl}${API_BASE}/og/board/${shared.shareCode}.jpg`);
    expect(emptyOg.status).toBe(200);
    const emptyMeta = await sharp(Buffer.from(await emptyOg.arrayBuffer())).metadata();
    expect(emptyMeta.width).toBe(1200);
    expect(emptyMeta.height).toBe(630);

    // Sign up, claim handle, share likes only (no public boards) -> /u/:handle uses likes share OG image.
    const likes = (await (
      await guest.fetch(`${API_BASE}/me/likes-share`, { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
    ).json()) as { likesShareCode: string };
    await guest.fetch(`${API_BASE}/auth/sign-up/email`, {
      method: 'POST',
      body: JSON.stringify({ email: 'likesonly@example.com', password: 'museum-password-123', name: 'Nora' })
    });
    await guest.fetch(`${API_BASE}/me/profile`, {
      method: 'PATCH',
      body: JSON.stringify({ handle: 'nora_likes' })
    });
    const profHtml = await (await fetch(`${baseUrl}/u/nora_likes`)).text();
    expect(profHtml).toContain(`${API_BASE}/og/board/${likes.likesShareCode}.jpg`);
    expect(profHtml).toContain('<h1>Nora</h1>');
    expect(profHtml).toContain('Saved paintings (1)');
  });

  it('handles visual search gracefully (and checks floral recall when full CLIP index is loaded)', async () => {
    const res = await fetch(`${baseUrl}${API_BASE}/search/visual?q=dark%20floral&limit=10`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { available: boolean; rows: number[] };
    if (usingFullDataset && body.available) {
      expect(body.rows.length).toBe(10);
      const idxRes = await fetch(`${baseUrl}/swipe/data/index.json`);
      const idx = (await idxRes.json()) as { items: [string, string, string][] };
      const topTitles = body.rows.slice(0, 6).map(r => idx.items[r][1]);
      const floralHits = topTitles.filter(t => /flower|floral|blossom|rose|bouquet|garland|botanical/i.test(t));
      expect(floralHits.length).toBeGreaterThanOrEqual(4);
    } else {
      expect(Array.isArray(body.rows)).toBe(true);
    }
  });

  it('gives swipe and swipe-undo a separate 360/min bucket from the 180/min write limiter', async () => {
    const fx = await createTempImagesFixture();
    const { app, close } = await createApp({
      imagesDir: fx.imagesDir,
      dataDir: fx.imagesDir,
      dbPath: ':memory:',
      siteOrigin: 'http://127.0.0.1',
      authSecret: 'test-secret-must-be-32-characters-long',
      disableJournal: true,
      disableRateLimit: false
    });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => srv.once('listening', resolve));
    const port = (srv.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${port}`;
    try {
      const file = fx.sampleFiles[0];
      const sw = await fetch(`${url}${API_BASE}/swipe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file, liked: true })
      });
      expect(sw.status).toBe(200);
      expect(sw.headers.get('ratelimit')).toContain('limit=360');
      expect(sw.headers.get('ratelimit')).toContain('remaining=359');

      const undo = await fetch(`${url}${API_BASE}/swipe/${encodeURIComponent(file)}`, { method: 'DELETE' });
      expect(undo.status).toBe(204);
      expect(undo.headers.get('ratelimit')).toContain('limit=360');
      expect(undo.headers.get('ratelimit')).toContain('remaining=358');

      // Case variants (Express routes are case-insensitive) must share the same 360/min bucket.
      const upper = await fetch(`${url}${API_BASE}/SWIPE`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file, liked: false })
      });
      expect(upper.status).toBe(200);
      expect(upper.headers.get('ratelimit')).toContain('limit=360');
      expect(upper.headers.get('ratelimit')).toContain('remaining=357');

      // Multi-segment /swipe/a/b, reset, and saves stay on the separate 180/min general write bucket.
      const nested = await fetch(`${url}${API_BASE}/swipe/a/b`, { method: 'DELETE' });
      expect(nested.status).toBe(404);
      expect(nested.headers.get('ratelimit')).toContain('limit=180');
      expect(nested.headers.get('ratelimit')).toContain('remaining=179');

      const reset = await fetch(`${url}${API_BASE}/swipe`, { method: 'DELETE' });
      expect(reset.status).toBe(204);
      expect(reset.headers.get('ratelimit')).toContain('limit=180');
      expect(reset.headers.get('ratelimit')).toContain('remaining=178');

      const save = await fetch(`${url}${API_BASE}/saves`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file })
      });
      expect(save.status).toBe(200);
      expect(save.headers.get('ratelimit')).toContain('limit=180');
      expect(save.headers.get('ratelimit')).toContain('remaining=177');
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
      close();
      fx.cleanup();
    }
  });
});
