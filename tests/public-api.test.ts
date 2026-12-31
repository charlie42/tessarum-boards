import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClipVisualSearch } from '../server/clipSearch.js';
import { BoardsRepo, openDatabase } from '../server/db.js';
import { API_BASE, createApp } from '../server/index.js';
import { PaintingPool } from '../server/pool.js';
import { inferLicense, orientationOf, parseYear, PublicCatalogService } from '../server/publicApi.js';
import { createTempImagesFixture } from './fixture.js';

let baseUrl = '';
let closeServer: () => Promise<void>;
let sampleFiles: string[] = [];
let fixtureImagesDir = '';

beforeAll(async () => {
  const fx = await createTempImagesFixture();
  fixtureImagesDir = fx.imagesDir;
  sampleFiles = fx.sampleFiles;

  const { app, close } = await createApp({
    imagesDir: fx.imagesDir,
    dataDir: fx.imagesDir,
    dbPath: ':memory:',
    siteOrigin: 'https://tessarum.example',
    authSecret: 'test-secret-must-be-32-characters-long',
    disableJournal: true,
    disableRateLimit: true
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  closeServer = async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    close();
    fx.cleanup();
  };
});

afterAll(async () => {
  await closeServer();
});

describe('Public API helpers (license, year, orientation, hybrid CLIP blending)', () => {
  it('classifies CC0, PDM, CC-BY, and PD-verify licences accurately', () => {
    expect(inferLicense({ museum: 'Cleveland Museum of Art', page: 'https://clevelandart.org/art/1920.1' })).toMatchObject({
      status: 'public-domain',
      code: 'CC0-1.0',
      attributionRequired: false
    });
    expect(inferLicense({ museum: 'Rijksmuseum', page: 'https://hdl.handle.net/10934/RM0001.COLLECT.1' })).toMatchObject({
      status: 'public-domain',
      code: 'CC0-1.0',
      attributionRequired: false
    });
    expect(inferLicense({ museum: 'Slovak national gallery', page: 'https://www.webumenia.sk/dielo/SVK:SNG.O_1' })).toMatchObject({
      status: 'public-domain',
      code: 'PDM-1.0',
      attributionRequired: false
    });
    expect(
      inferLicense({
        museum: 'Galerie Neue Meister, Dresden; photo Dguendel, CC BY 4.0',
        page: '/w/oehme-colditz-castle-iphone-wallpaper'
      })
    ).toMatchObject({
      status: 'cc-by',
      code: 'CC-BY-4.0',
      attributionRequired: true
    });
    expect(inferLicense({ museum: 'Wikimedia Commons', page: 'https://commons.wikimedia.org/wiki/File:Test.jpg' })).toMatchObject({
      status: 'public-domain',
      code: 'PD-verify',
      attributionRequired: false
    });
  });

  it('parses creation years (including decades) and orientations', () => {
    expect(parseYear('c. 1660–1665')).toBe(1660);
    expect(parseYear('1660s')).toBe(1660);
    expect(parseYear('c. 1880s')).toBe(1880);
    expect(parseYear('1900s')).toBe(1900);
    expect(parseYear('1902')).toBe(1902);
    expect(parseYear('undated')).toBeNull();
    expect(orientationOf(800, 1040)).toBe('portrait');
    expect(orientationOf(1000, 750)).toBe('landscape');
    expect(orientationOf(900, 900)).toBe('square');
  });

  it('keeps hybrid artist pagination total invariant without injecting unrelated CLIP matches on later pages', async () => {
    const pool = new PaintingPool(`${fixtureImagesDir}/swipe`);
    const all = pool.all();
    const flowerRows = all.filter(p => p.artist === 'Rachel Ruysch').map(p => p.row);
    const fakeClip = {
      available: true,
      isCached: () => false,
      search: async () => flowerRows,
      searchScored: async () => flowerRows.map((row, i) => ({ row, score: 0.3 - i * 0.01 })),
      searchScoredRows: async (_q: string, rows: readonly number[]) =>
        flowerRows.filter(r => rows.includes(r)).map((row, i) => ({ row, score: 0.3 - i * 0.01 }))
    } as unknown as ClipVisualSearch;

    const svc = new PublicCatalogService(pool, fakeClip, 'https://tessarum.example');
    const p1 = await svc.search({ q: 'Vermeer', mode: 'hybrid', limit: 6, offset: 0 });
    const p2 = await svc.search({ q: 'Vermeer', mode: 'hybrid', limit: 6, offset: 6 });
    expect(p1.total).toBe(8);
    expect(p2.total).toBe(8);
    expect(p2.results.length).toBe(2);
    expect(p2.results.every(r => r.artist === 'Johannes Vermeer')).toBe(true);
  });

  it('blends CLIP visual hits with text hits in hybrid mode and boosts overlap', async () => {
    const pool = new PaintingPool(`${fixtureImagesDir}/swipe`);
    const all = pool.all();
    // Pick a Moonlight painting row and two flower rows as mock CLIP hits.
    const moonRow = all.find(p => p.title.includes('Moonlight over the Baltic Coast'))!.row;
    const flowerA = all[0].row;
    const flowerB = all[1].row;

    const fakeClip = {
      available: true,
      isCached: () => false,
      search: async () => [flowerA, moonRow, flowerB],
      searchScored: async () => [
        { row: flowerA, score: 0.31 },
        { row: moonRow, score: 0.295 },
        { row: flowerB, score: 0.28 }
      ],
      searchScoredRows: async (_q: string, rows: readonly number[]) =>
        [
          { row: flowerA, score: 0.31 },
          { row: moonRow, score: 0.295 },
          { row: flowerB, score: 0.28 }
        ].filter(h => rows.includes(h.row))
    } as unknown as ClipVisualSearch;

    const svc = new PublicCatalogService(pool, fakeClip, 'https://tessarum.example');
    const res = await svc.search({ q: 'Moonlight', mode: 'hybrid', limit: 5 });

    expect(res.modeUsed).toBe('hybrid');
    expect(res.visualAvailable).toBe(true);
    // moonRow matched both CLIP (0.295) and text (+0.035 boost = 0.33 > 0.31), so it rises to #1 as hybrid.
    expect(res.results[0].id).toBe(all[moonRow].file);
    expect(res.results[0].match).toBe('hybrid');
    expect(res.results[1].id).toBe(all[flowerA].file);
    expect(res.results[1].match).toBe('visual');

    // minScore filters out visual hits below cutoff
    const cutRes = await svc.search({ q: 'Moonlight', mode: 'visual', minScore: 0.3, limit: 5 });
    expect(cutRes.results.map(r => r.id)).toEqual([all[flowerA].file]);
  });

  it('resolves HD, wide 1920x1080, and 4K full URLs from manifest/museum.json and filters via hasHd=true', async () => {
    const tmpDir = fs.mkdtempSync(path.join(path.dirname(fixtureImagesDir), 'tessarum-hd-test-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'swipe'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'manifest'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'swipe', 'index.json'),
        JSON.stringify({
          dims: 4,
          scale: 1,
          items: [
            ['ts-vl-0040.jpg', 'Harbor of Boston', 'Fitz Henry Lane', '1846', 'Cleveland', '/w/harbor', 1200, 740],
            ['smk-123.jpg', 'Other Sea', 'C.W. Eckersberg', '1830', 'SMK', 'https://open.smk.dk/123', 1200, 800]
          ]
        })
      );
      fs.writeFileSync(
        path.join(tmpDir, 'manifest', 'museum.json'),
        JSON.stringify([
          {
            ref: 'vl-0040',
            file: 'plates/harbor-dim-6225x3840.jpg',
            width: 6225,
            height: 3840,
            scan: {
              file: 'plates/harbor-none-6225x3840.jpg',
              width: 6225,
              height: 3840,
              copies: [{ file: 'plates/harbor-none-1920x1184.jpg', width: 1920, height: 1184 }],
              crops: {
                wide: {
                  copies: [{ file: 'crops/harbor-none-wide-1920x1080.jpg', width: 1920, height: 1080 }]
                }
              }
            }
          }
        ])
      );

      const pool = new PaintingPool(path.join(tmpDir, 'swipe'));
      const fakeClip = {
        available: true,
        isCached: () => false,
        search: async () => [1, 0],
        searchScored: async () => [
          { row: 1, score: 0.35 },
          { row: 0, score: 0.29 }
        ],
        searchScoredRows: async (_q: string, rows: readonly number[]) =>
          rows.map(row => ({ row, score: row === 0 ? 0.29 : 0.35 })).sort((a, b) => b.score - a.score)
      } as unknown as ClipVisualSearch;

      const svc = new PublicCatalogService(pool, fakeClip, 'https://tessarum.example');
      const res = await svc.search({ q: 'landscape', mode: 'visual', hasHd: true, minScore: 0.23, limit: 10 });
      expect(res.results.length).toBe(1);
      expect(res.results[0].id).toBe('ts-vl-0040.jpg');
      expect(res.results[0].urls.hd).toBe('https://tessarum.example/images/plates/harbor-none-1920x1184.jpg');
      expect(res.results[0].urls.wide).toBe('https://tessarum.example/images/crops/harbor-none-wide-1920x1080.jpg');
      expect(res.results[0].urls.full).toBe('https://tessarum.example/images/plates/harbor-none-6225x3840.jpg');

      const other = svc.getPainting('smk-123.jpg');
      expect(other?.painting.urls.hd).toBeUndefined();
      expect(other?.painting.urls.wide).toBeUndefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('resolves superseded museum aliases in PaintingPool, about.json, and BoardsRepo', () => {
    const tmpDir = fs.mkdtempSync('/tmp/tessarum-aliases-test-');
    try {
      const swipeDir = path.join(tmpDir, 'swipe');
      fs.mkdirSync(swipeDir, { recursive: true });
      fs.writeFileSync(
        path.join(swipeDir, 'index.json'),
        JSON.stringify({
          dims: 2,
          scale: 1,
          items: [
            ['ts-vl-0700.jpg', 'Mountain Lake', 'Albert Bierstadt', '1870', 'National Gallery of Art, Washington', '/w/mountain', 1200, 800]
          ]
        })
      );
      fs.writeFileSync(
        path.join(swipeDir, 'aliases.json'),
        JSON.stringify({ 'nga-12206.jpg': 'ts-vl-0700.jpg' })
      );
      fs.writeFileSync(
        path.join(swipeDir, 'about.json'),
        JSON.stringify({
          'nga-12206.jpg': { from: 'National Gallery of Art', medium: 'Oil on canvas', text: 'Museum curator note.' }
        })
      );

      const pool = new PaintingPool(swipeDir);
      expect(pool.resolveFile('nga-12206.jpg')).toBe('ts-vl-0700.jpg');
      expect(pool.has('nga-12206.jpg')).toBe(true);
      expect(pool.get('nga-12206.jpg')?.file).toBe('ts-vl-0700.jpg');
      expect(pool.hasAbout('ts-vl-0700.jpg')).toBe(true);
      expect(pool.getAbout('ts-vl-0700.jpg')?.medium).toBe('Oil on canvas');

      const db = openDatabase(':memory:');
      const repo = new BoardsRepo(
        db,
        f => pool.has(f),
        f => pool.resolveFile(f),
        f => pool.aliasesOf(f)
      );
      // Simulate a legacy saved/board row stored under the old museum filename before sync.
      db.prepare(`INSERT INTO owner_prefs (owner_id, created_at) VALUES (?, ?)`).run('u1', 100);
      db.prepare(`INSERT INTO saved_items (owner_id, file, saved_at) VALUES (?, ?, ?)`).run('u1', 'nga-12206.jpg', 200);
      db.prepare(
        `INSERT INTO boards (id, owner_id, name, share_code, is_public, created_at, updated_at) VALUES (?, ?, ?, NULL, 0, ?, ?)`
      ).run('b1', 'u1', 'Favorites', 100, 100);
      db.prepare(`INSERT INTO board_items (board_id, file, added_at) VALUES (?, ?, ?)`).run('b1', 'nga-12206.jpg', 200);

      const state = repo.getState('u1', false);
      expect(state.saved['ts-vl-0700.jpg']).toBe(200);
      expect(state.boards[0].files['ts-vl-0700.jpg']).toBe(200);

      // Unsaving by canonical filename clears the legacy aliased rows too.
      repo.unsavePainting('u1', 'ts-vl-0700.jpg');
      const afterUnsave = repo.getState('u1', false);
      expect(Object.keys(afterUnsave.saved)).toEqual([]);
      expect(Object.keys(afterUnsave.boards[0].files)).toEqual([]);
      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back to fallbackEmbedsPath when primary embeds512.bin has a stale row count', () => {
    const tmpDir = fs.mkdtempSync('/tmp/tessarum-clip-fallback-');
    try {
      const primary = path.join(tmpDir, 'primary.bin');
      const fallback = path.join(tmpDir, 'fallback.bin');
      const model = path.join(tmpDir, 'model.onnx');
      fs.writeFileSync(model, Buffer.alloc(16));
      fs.writeFileSync(primary, Buffer.alloc(2 * 512 * 2)); // stale: 2 rows
      fs.writeFileSync(fallback, Buffer.alloc(3 * 512 * 2)); // fresh: 3 rows

      const clip = new ClipVisualSearch({
        embedsPath: primary,
        fallbackEmbedsPath: fallback,
        modelPath: model,
        getExpectedRows: () => 3
      });
      expect(clip.available).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Public REST API v1, llms.txt, OpenAPI, and CORS', () => {
  it('exposes discovery index, OpenAPI 3.1 spec, and llms.txt with public CORS', async () => {
    const rootRes = await fetch(`${baseUrl}${API_BASE}/v1`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('access-control-allow-origin')).toBe('*');
    const rootBody = (await rootRes.json()) as { version: string; docs: { mcp: string; openApi: string; llmsTxt: string } };
    expect(rootBody.version).toBe('1.0.0');
    expect(rootBody.docs.mcp).toBe('https://tessarum.example/boards/api/mcp');

    const preflight = await fetch(`${baseUrl}${API_BASE}/v1/search`, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

    const specRes = await fetch(`${baseUrl}${API_BASE}/v1/openapi.json`);
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/search']).toBeTruthy();
    expect(spec.paths['/paintings/{id}']).toBeTruthy();

    for (const llmsPath of [`${API_BASE}/llms.txt`, '/boards/llms.txt', '/llms.txt']) {
      const r = await fetch(`${baseUrl}${llmsPath}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('access-control-allow-origin')).toBe('*');
      const text = await r.text();
      expect(text).toContain('https://tessarum.example/boards/api/v1/search');
      expect(text).toContain('https://tessarum.example/boards/api/mcp');
    }

    // Preview images also expose CORS for canvas/flashcard clients.
    const imgRes = await fetch(`${baseUrl}/images/swipe/${encodeURIComponent(sampleFiles[0])}`);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get('access-control-allow-origin')).toBe('*');

    // Skill markdown & MCP discovery manifests
    const skillRes = await fetch(`${baseUrl}${API_BASE}/skill.md`);
    expect(skillRes.status).toBe(200);
    expect(skillRes.headers.get('access-control-allow-origin')).toBe('*');
    const skillText = await skillRes.text();
    expect(skillText).toContain('name: tessarum-art-search');
    expect(skillText).toContain('https://tessarum.example/boards/api/v1/search');

    for (const mcpPath of [`${API_BASE}/mcp.json`, '/boards/.well-known/mcp.json', '/.well-known/mcp.json']) {
      const mRes = await fetch(`${baseUrl}${mcpPath}`);
      expect(mRes.status).toBe(200);
      const manifest = (await mRes.json()) as { description: string; remotes: { type: string; url: string }[] };
      expect(manifest.description.length).toBeLessThanOrEqual(100);
      expect(manifest.remotes[0]).toEqual({
        type: 'streamable-http',
        url: 'https://tessarum.example/boards/api/mcp'
      });
    }

    // OPTIONS CORS preflight works on discovery endpoints
    for (const optPath of [`${API_BASE}/llms.txt`, `${API_BASE}/skill.md`, `${API_BASE}/mcp.json`, API_BASE]) {
      const optRes = await fetch(`${baseUrl}${optPath}`, { method: 'OPTIONS' });
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get('access-control-allow-origin')).toBe('*');
    }

    // Content negotiation on /boards/api: default Accept: */* and application/json get JSON with Vary: Accept; browsers get 302
    const apiWildcardRes = await fetch(`${baseUrl}${API_BASE}`, {
      headers: { Accept: '*/*' },
      redirect: 'manual'
    });
    expect(apiWildcardRes.status).toBe(200);
    expect(apiWildcardRes.headers.get('vary')).toContain('Accept');
    expect(((await apiWildcardRes.json()) as { docs: string }).docs).toBe('https://tessarum.example/boards/docs');

    const apiJsonRes = await fetch(`${baseUrl}${API_BASE}`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual'
    });
    expect(apiJsonRes.status).toBe(200);
    expect(apiJsonRes.headers.get('vary')).toContain('Accept');

    const apiHtmlRes = await fetch(`${baseUrl}${API_BASE}`, {
      headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      redirect: 'manual'
    });
    expect(apiHtmlRes.status).toBe(302);
    expect(apiHtmlRes.headers.get('vary')).toContain('Accept');
    expect(apiHtmlRes.headers.get('location')).toBe('/boards/docs');

    // Unknown /v1/* paths return JSON 404 (never fall through to SPA 200 HTML)
    const unknownV1 = await fetch(`${baseUrl}${API_BASE}/v1/does-not-exist`);
    expect(unknownV1.status).toBe(404);
    expect(unknownV1.headers.get('content-type')).toContain('application/json');
    expect(((await unknownV1.json()) as { error: string }).error).toBeTruthy();

    const docsRedirect = await fetch(`${baseUrl}${API_BASE}/docs`, { redirect: 'manual' });
    expect(docsRedirect.status).toBe(302);
    expect(docsRedirect.headers.get('location')).toBe('/boards/docs');

    // SSR /boards/docs page with WebAPI JSON-LD, Link headers, and OG image
    const docsPage = await fetch(`${baseUrl}/boards/docs`);
    expect(docsPage.status).toBe(200);
    expect(docsPage.headers.get('link')).toContain('/boards/api/llms.txt');
    expect(docsPage.headers.get('link')).toContain('/boards/api/v1/openapi.json');
    const docsHtml = await docsPage.text();
    expect(docsHtml).toContain('Free API for Public-Domain Paintings');
    expect(docsHtml).toContain('"@type":"WebAPI"');
    expect(docsHtml).toContain('https://tessarum.example/boards/api/og/site/api.jpg');

    const ogApi = await fetch(`${baseUrl}${API_BASE}/og/site/api.jpg`);
    expect(ogApi.status).toBe(200);
    expect(ogApi.headers.get('content-type')).toContain('image/jpeg');
  });

  it('supports artist, style, text, and filter-only search with hydration', async () => {
    // Diacritic-insensitive artist search
    const artistRes = await fetch(`${baseUrl}${API_BASE}/v1/search?q=hammershoi&limit=5`);
    expect(artistRes.status).toBe(200);
    const artistData = (await artistRes.json()) as {
      modeUsed: string;
      matchedArtists: { name: string }[];
      results: { id: string; artist: string; urls: { image: string; thumb: string; page: string; source: string } }[];
    };
    expect(artistData.matchedArtists[0]?.name).toBe('Vilhelm Hammershøi');
    expect(artistData.results.length).toBeGreaterThan(0);
    expect(artistData.results.every(r => r.artist === 'Vilhelm Hammershøi')).toBe(true);
    expect(artistData.results[0].urls.image).toMatch(/^https:\/\/tessarum\.example\/images\/swipe\//);

    // Style search
    const styleRes = await fetch(`${baseUrl}${API_BASE}/v1/search?q=danish+golden+age&limit=5`);
    expect(styleRes.status).toBe(200);
    const styleData = (await styleRes.json()) as { matchedStyle: string | null; results: { style: string | null }[] };
    expect(styleData.matchedStyle).toBe('Danish Golden Age');
    expect(styleData.results.length).toBeGreaterThan(0);
    expect(styleData.results.every(r => r.style === 'Danish Golden Age')).toBe(true);

    // Orientation + year range + museum filtering without a query string
    const filteredRes = await fetch(
      `${baseUrl}${API_BASE}/v1/search?orientation=landscape&museum=rijksmuseum&yearFrom=1620&yearTo=1680&limit=10`
    );
    expect(filteredRes.status).toBe(200);
    const filteredData = (await filteredRes.json()) as {
      modeUsed: string;
      results: { orientation: string; museum: string; year: number | null }[];
    };
    expect(filteredData.modeUsed).toBe('filter');
    expect(filteredData.results.length).toBeGreaterThan(0);
    for (const item of filteredData.results) {
      expect(item.orientation).toBe('landscape');
      expect(item.museum.toLowerCase()).toContain('rijksmuseum');
      expect(item.year).toBeGreaterThanOrEqual(1620);
      expect(item.year).toBeLessThanOrEqual(1680);
    }

    // hasAbout + includeAbout + medium + minWidth filters
    const aboutRes = await fetch(`${baseUrl}${API_BASE}/v1/search?hasAbout=true&includeAbout=true&medium=oil&minWidth=800`);
    expect(aboutRes.status).toBe(200);
    const aboutData = (await aboutRes.json()) as {
      results: { id: string; medium: string | null; width: number; about?: { medium?: string } | null }[];
    };
    expect(aboutData.results.length).toBe(1);
    expect(aboutData.results[0].id).toBe(sampleFiles[0]);
    expect(aboutData.results[0].medium).toBe('Oil on canvas');
    expect(aboutData.results[0].width).toBeGreaterThanOrEqual(800);
    expect(aboutData.results[0].about?.medium).toBe('Oil on canvas');

    const tooWideRes = await fetch(`${baseUrl}${API_BASE}/v1/search?minWidth=5000`);
    expect(tooWideRes.status).toBe(200);
    expect(((await tooWideRes.json()) as { results: unknown[] }).results.length).toBe(0);

    // Invalid parameters return 400
    expect((await fetch(`${baseUrl}${API_BASE}/v1/search?orientation=diagonal`)).status).toBe(400);
    expect((await fetch(`${baseUrl}${API_BASE}/v1/search?mode=magic`)).status).toBe(400);
    expect((await fetch(`${baseUrl}${API_BASE}/v1/search?license=wtf`)).status).toBe(400);
    expect((await fetch(`${baseUrl}${API_BASE}/v1/search?limit=notanumber`)).status).toBe(400);

    // Visual search unavailable must not cache empty results
    const visualUnavailable = await fetch(`${baseUrl}${API_BASE}/v1/search?q=landscape&mode=visual`);
    expect(visualUnavailable.status).toBe(200);
    expect(visualUnavailable.headers.get('cache-control')).toBe('no-store');
  });

  it('serves painting detail, museum notes, visual similarity, random picks, and collections', async () => {
    const detailRes = await fetch(`${baseUrl}${API_BASE}/v1/paintings/${encodeURIComponent(sampleFiles[0])}?similarLimit=5`);
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      painting: { id: string; about?: { text?: string } | null };
      similar: { id: string; score?: number; match?: string }[];
    };
    expect(detail.painting.id).toBe(sampleFiles[0]);
    expect(detail.painting.about?.text).toContain('floral');
    expect(detail.similar.length).toBe(5);
    expect(detail.similar.every(s => s.id !== sampleFiles[0] && s.match === 'similar')).toBe(true);

    // Filtered visual similarity excluding same artist
    const simRes = await fetch(
      `${baseUrl}${API_BASE}/v1/paintings/${encodeURIComponent(sampleFiles[0])}/similar?excludeSameArtist=true&orientation=landscape&limit=4`
    );
    expect(simRes.status).toBe(200);
    const simData = (await simRes.json()) as {
      painting: { artist: string };
      results: { artist: string; orientation: string }[];
    };
    expect(simData.results.length).toBe(4);
    expect(simData.results.every(r => r.artist !== simData.painting.artist && r.orientation === 'landscape')).toBe(true);

    expect((await fetch(`${baseUrl}${API_BASE}/v1/paintings/does-not-exist.jpg`)).status).toBe(404);

    // Seeded random returns deterministic order
    const rand1 = (await (await fetch(`${baseUrl}${API_BASE}/v1/random?limit=5&seed=deck-42&orientation=portrait`)).json()) as {
      results: { id: string; orientation: string }[];
    };
    const rand2 = (await (await fetch(`${baseUrl}${API_BASE}/v1/random?limit=5&seed=deck-42&orientation=portrait`)).json()) as {
      results: { id: string }[];
    };
    expect(rand1.results.length).toBe(5);
    expect(rand1.results.every(r => r.orientation === 'portrait')).toBe(true);
    expect(rand1.results.map(r => r.id)).toEqual(rand2.results.map(r => r.id));

    // Collections + hydrated curated board
    const colRes = await fetch(`${baseUrl}${API_BASE}/v1/collections`);
    expect(colRes.status).toBe(200);
    const col = (await colRes.json()) as {
      totalPaintings: number;
      curatedBoards: { slug: string }[];
      styles: { name: string; count: number }[];
      museums: { name: string; count: number }[];
    };
    expect(col.totalPaintings).toBeGreaterThan(50);
    expect(col.styles.length).toBeGreaterThan(0);
    expect(col.museums.length).toBeGreaterThan(0);
    expect(col.curatedBoards.length).toBeGreaterThan(0);

    const curatedRes = await fetch(`${baseUrl}${API_BASE}/v1/curated/${encodeURIComponent(col.curatedBoards[0].slug)}`);
    expect(curatedRes.status).toBe(200);
    const curated = (await curatedRes.json()) as { paintings: { id: string; urls: { image: string } }[] };
    expect(curated.paintings.length).toBeGreaterThan(0);
    expect(curated.paintings[0].urls.image).toMatch(/^https:\/\/tessarum\.example\/images\/swipe\//);
  });
});

describe('Stateless Streamable HTTP MCP endpoint', () => {
  async function rpc(payload: Record<string, unknown>) {
    return fetch(`${baseUrl}${API_BASE}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  }

  it('handles initialize, notifications, ping, tools/list, and tools/call', async () => {
    // GET is 405 in stateless Streamable HTTP mode
    const getRes = await fetch(`${baseUrl}${API_BASE}/mcp`);
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('allow')).toContain('POST');

    const initRes = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1.0' } }
    });
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get('access-control-allow-origin')).toBe('*');
    const init = (await initRes.json()) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    expect(init.result.protocolVersion).toBe('2025-03-26');
    expect(init.result.serverInfo.name).toBe('tessarum-boards');

    const notifRes = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notifRes.status).toBe(202);

    const pingRes = await rpc({ jsonrpc: '2.0', id: 2, method: 'ping' });
    expect(((await pingRes.json()) as { result: Record<string, unknown> }).result).toEqual({});

    const listRes = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const listBody = (await listRes.json()) as { result: { tools: { name: string }[] } };
    expect(listBody.result.tools.map(t => t.name)).toEqual([
      'search_paintings',
      'get_painting',
      'find_similar_paintings',
      'random_paintings',
      'list_collections'
    ]);

    const searchRes = await rpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'search_paintings', arguments: { query: 'Friedrich', limit: 3 } }
    });
    const searchBody = (await searchRes.json()) as {
      result: { structuredContent: { results: { artist: string }[] }; content: { type: string; text: string }[] };
    };
    expect(searchBody.result.structuredContent.results.length).toBe(3);
    expect(searchBody.result.structuredContent.results[0].artist).toBe('Caspar David Friedrich');

    const detailRes = await rpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'get_painting', arguments: { id: sampleFiles[0], similarLimit: 3 } }
    });
    const detailBody = (await detailRes.json()) as {
      result: { structuredContent: { painting: { id: string }; similar: unknown[] } };
    };
    expect(detailBody.result.structuredContent.painting.id).toBe(sampleFiles[0]);
    expect(detailBody.result.structuredContent.similar.length).toBe(3);

    const simRes = await rpc({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'find_similar_paintings', arguments: { id: sampleFiles[0], limit: 2, excludeSameArtist: true } }
    });
    const simBody = (await simRes.json()) as { result: { structuredContent: { results: unknown[] } } };
    expect(simBody.result.structuredContent.results.length).toBe(2);

    const randRes = await rpc({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'random_paintings', arguments: { limit: 3, seed: 'mcp-seed' } }
    });
    const randBody = (await randRes.json()) as { result: { structuredContent: { results: unknown[] } } };
    expect(randBody.result.structuredContent.results.length).toBe(3);

    const colRes = await rpc({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'list_collections', arguments: {} }
    });
    const colBody = (await colRes.json()) as { result: { structuredContent: { totalPaintings: number } } };
    expect(colBody.result.structuredContent.totalPaintings).toBeGreaterThan(50);

    // Missing painting returns isError: true per MCP spec
    const missingRes = await rpc({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'get_painting', arguments: { id: 'missing.jpg' } }
    });
    const missingBody = (await missingRes.json()) as { result: { isError?: boolean } };
    expect(missingBody.result.isError).toBe(true);

    // Unknown method returns -32601
    const unknownRes = await rpc({ jsonrpc: '2.0', id: 10, method: 'resources/list' });
    const unknownBody = (await unknownRes.json()) as { error: { code: number } };
    expect(unknownBody.error.code).toBe(-32601);

    // Malformed JSON-RPC request returns 400
    const badRes = await rpc({ hello: 'world' });
    expect(badRes.status).toBe(400);

    // Invalid JSON syntax returns JSON-RPC -32700 Parse error with CORS
    const syntaxRes = await fetch(`${baseUrl}${API_BASE}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid json'
    });
    expect(syntaxRes.status).toBe(400);
    expect(syntaxRes.headers.get('access-control-allow-origin')).toBe('*');
    const syntaxBody = (await syntaxRes.json()) as { jsonrpc: string; error: { code: number } };
    expect(syntaxBody.jsonrpc).toBe('2.0');
    expect(syntaxBody.error.code).toBe(-32700);

    // Unknown subpath under /mcp returns JSON-RPC 404 (not SPA HTML)
    const unknownMcp = await fetch(`${baseUrl}${API_BASE}/mcp/sse`);
    expect(unknownMcp.status).toBe(404);
    expect(unknownMcp.headers.get('content-type')).toContain('application/json');
  });
});
