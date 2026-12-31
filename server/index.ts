import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toNodeHandler } from 'better-auth/node';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import { createAuth } from './auth.js';
import { ClipVisualSearch } from './clipSearch.js';
import { BoardsRepo, openDatabase, type PublicProfileView } from './db.js';
import { HttpError } from './httpError.js';
import { createJournal } from './journal.js';
import { createMcpRouter } from './mcp.js';
import { injectMeta, type PageMeta } from './og.js';
import { PaintingPool, type CuratedBoard, type PaintingAbout, type PaintingMeta } from './pool.js';
import {
  buildLlmsTxt,
  buildMcpManifest,
  buildSkillMd,
  createPublicApiRouter,
  PublicCatalogService,
  publicCors
} from './publicApi.js';
import { createApiRouter } from './routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const API_BASE = '/boards/api';
const DEV_FALLBACK_SECRET = 'dev-local-secret-change-in-production-32b';

export interface ServerOptions {
  imagesDir?: string;
  dataDir?: string;
  logDir?: string;
  dbPath?: string;
  siteOrigin?: string;
  authSecret?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  resendApiKey?: string;
  emailFrom?: string;
  trustProxy?: string;
  disableJournal?: boolean;
  disableRateLimit?: boolean;
}

function parseTrustProxy(value: string): boolean | number | string {
  const v = value.trim();
  if (!v || /^(false|no|off)$/i.test(v)) return false;
  if (/^\d+$/.test(v)) return Number(v);
  if (/^(true|yes|on)$/i.test(v)) return 1;
  return v;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const escapeHtml = (value: string): string =>
  value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const isInternalPath = (value: string): boolean => /^\/(?![/\\])/.test(value);

function safeHref(page: string, origin: string): string | null {
  const trimmed = page.trim();
  if (!trimmed) return null;
  if (isInternalPath(trimmed)) return `${origin}${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

const pluralPaintings = (n: number): string => `${n} ${n === 1 ? 'painting' : 'paintings'}`;

function paintingListItem(p: PaintingMeta): string {
  const byline = [p.artist, p.date, p.museum].filter(Boolean).join(' · ');
  const href = `/p/${encodeURIComponent(p.file)}`;
  const title = escapeHtml(p.title || p.file);
  return `<li><a href="${href}">${title}</a>${byline ? ` · ${escapeHtml(byline)}` : ''}</li>`;
}

const IMAGE_EXT = /\.(jpe?g|png|webp|avif)$/i;
const SWIPE_DATA_FILES = new Set(['index.json', 'embeds.bin', 'lives.json', 'near.bin']);
const AN_HOUR = 3600;

export async function createApp(options: ServerOptions = {}): Promise<{
  app: Express;
  repo: BoardsRepo;
  pool: PaintingPool;
  close: () => void;
}> {
  const isProduction = process.env.NODE_ENV === 'production';
  const imagesDir = path.resolve(ROOT, options.imagesDir ?? process.env.IMAGES_DIR ?? './images');
  const dataDir = path.resolve(ROOT, options.dataDir ?? process.env.DATA_DIR ?? './data');
  const logDir = path.resolve(ROOT, options.logDir ?? process.env.LOG_DIR ?? './log');
  const dbPath = options.dbPath ?? path.join(dataDir, 'boards.sqlite');
  const siteOrigin = (options.siteOrigin ?? process.env.SITE_ORIGIN ?? 'http://127.0.0.1:3100').replace(/\/$/, '');

  const configuredSecret = (options.authSecret ?? process.env.BETTER_AUTH_SECRET ?? '').trim();
  if (isProduction) {
    if (!configuredSecret || configuredSecret.length < 32 || configuredSecret.startsWith('change-me-')) {
      throw new Error('BETTER_AUTH_SECRET must be set to a random string of at least 32 characters in production.');
    }
  }
  const authSecret = configuredSecret || DEV_FALLBACK_SECRET;

  const swipeDir = path.join(imagesDir, 'swipe');
  const wallDir = path.join(imagesDir, 'swipe-wall');

  const pool = new PaintingPool(swipeDir);
  const explicitEmbedsPath = process.env.CLIP_EMBEDS_PATH ? path.resolve(ROOT, process.env.CLIP_EMBEDS_PATH) : null;
  const clipSearch = new ClipVisualSearch({
    embedsPath: explicitEmbedsPath ?? path.join(swipeDir, 'embeds512.bin'),
    fallbackEmbedsPath: explicitEmbedsPath ? undefined : path.join(dataDir, 'embeds512.bin'),
    modelPath: path.resolve(ROOT, process.env.CLIP_MODEL_PATH ?? path.join(dataDir, 'models', 'clip-text.onnx')),
    cacheDir: path.resolve(ROOT, process.env.HF_CACHE_DIR ?? path.join(dataDir, 'hf-cache')),
    getExpectedRows: () => pool.count()
  });
  const db = openDatabase(dbPath);
  const repo = new BoardsRepo(
    db,
    file => pool.has(file),
    file => pool.resolveFile(file),
    file => pool.aliasesOf(file)
  );
  const auth = createAuth({
    db,
    baseURL: siteOrigin,
    basePath: `${API_BASE}/auth`,
    secret: authSecret,
    isProduction,
    googleClientId: options.googleClientId ?? process.env.GOOGLE_CLIENT_ID,
    googleClientSecret: options.googleClientSecret ?? process.env.GOOGLE_CLIENT_SECRET,
    resendApiKey: options.resendApiKey ?? process.env.RESEND_API_KEY,
    emailFrom: options.emailFrom ?? process.env.EMAIL_FROM
  });
  await auth.migrate();

  const app = express();
  app.set('trust proxy', parseTrustProxy(options.trustProxy ?? process.env.TRUST_PROXY ?? ''));

  if (!options.disableJournal) {
    app.use(createJournal(logDir));
  }

  app.use(compression() as unknown as express.RequestHandler);
  app.use(cookieParser());

  // Better Auth MUST be mounted before express.json() so it can read raw bodies cleanly.
  const authLimiter = options.disableRateLimit
    ? (_req: express.Request, _res: express.Response, next: express.NextFunction) => next()
    : rateLimit({
        windowMs: 15 * 60_000,
        limit: 40,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { error: 'Too many authentication attempts. Please try again later.' }
      });

  const authHandler = toNodeHandler(auth.auth);
  app.all(`${API_BASE}/auth/*`, authLimiter, (req, res, next) => {
    Promise.resolve(authHandler(req, res)).catch(next);
  });

  // Mount MCP before app-level express.json() so malformed JSON returns a JSON-RPC -32700 Parse error with CORS headers.
  const publicCatalog = new PublicCatalogService(pool, clipSearch, siteOrigin);
  app.use(`${API_BASE}/mcp`, createMcpRouter({ service: publicCatalog, disableRateLimit: options.disableRateLimit }));

  app.use(express.json({ limit: '64kb' }));

  const cors = publicCors();
  const serveLlmsTxt: express.RequestHandler = (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('text/markdown; charset=utf-8').send(buildLlmsTxt(publicCatalog));
  };
  const serveSkillMd: express.RequestHandler = (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('text/markdown; charset=utf-8').send(buildSkillMd(publicCatalog));
  };
  const serveMcpManifest: express.RequestHandler = (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(buildMcpManifest(publicCatalog));
  };
  app.use(`${API_BASE}/v1`, createPublicApiRouter({ service: publicCatalog, disableRateLimit: options.disableRateLimit }));
  const llmsPaths = [`${API_BASE}/llms.txt`, '/boards/llms.txt', '/llms.txt'];
  const mcpManifestPaths = [`${API_BASE}/mcp.json`, '/boards/.well-known/mcp.json', '/.well-known/mcp.json'];
  const apiRootPaths = [API_BASE, `${API_BASE}/`];
  app.options([...llmsPaths, `${API_BASE}/skill.md`, ...mcpManifestPaths, ...apiRootPaths], cors);
  app.get(llmsPaths, cors, serveLlmsTxt);
  app.get(`${API_BASE}/skill.md`, cors, serveSkillMd);
  app.get(mcpManifestPaths, cors, serveMcpManifest);
  app.get(`${API_BASE}/docs`, (_req, res) => res.redirect(302, '/boards/docs'));
  app.get(apiRootPaths, cors, (req, res) => {
    res.setHeader('Vary', 'Accept');
    if (req.accepts(['json', 'html']) === 'html') {
      return res.redirect(302, '/boards/docs');
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      name: 'Tessarum Boards Public API',
      version: '1.0.0',
      docs: `${siteOrigin}/boards/docs`,
      llmsTxt: `${siteOrigin}/boards/api/llms.txt`,
      openApi: `${siteOrigin}/boards/api/v1/openapi.json`,
      skillMd: `${siteOrigin}/boards/api/skill.md`,
      mcp: `${siteOrigin}/boards/api/mcp`,
      mcpManifest: `${siteOrigin}/boards/api/mcp.json`,
      v1: `${siteOrigin}/boards/api/v1`
    });
  });

  app.use(
    API_BASE,
    createApiRouter({
      repo,
      pool,
      auth,
      clipSearch,
      swipeDir,
      wallDir,
      disableRateLimit: options.disableRateLimit
    })
  );

  // Serve museum painting thumbnails and data files.
  app.get('/swipe/data/:file', (req, res, next) => {
    if (!SWIPE_DATA_FILES.has(req.params.file)) return res.status(404).end();
    const target = path.join(swipeDir, req.params.file);
    if (!fs.existsSync(target)) return res.status(404).end();
    res.setHeader('Cache-Control', `public, max-age=${AN_HOUR}`);
    res.setHeader('X-Robots-Tag', 'noindex');
    res.sendFile(target, err => {
      if (!err) return;
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        res.removeHeader('Cache-Control');
        if (!res.headersSent) res.status(404).end();
        return;
      }
      next(err);
    });
  });

  const serveImages = (dir: string) => [
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!IMAGE_EXT.test(req.path)) return res.status(404).end();
      next();
    },
    express.static(dir, {
      fallthrough: true,
      maxAge: AN_HOUR * 1000,
      setHeaders: res => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('X-Robots-Tag', 'noindex');
      }
    }),
    (_req: express.Request, res: express.Response) => res.status(404).end()
  ];
  app.use('/images/swipe', ...serveImages(swipeDir));
  app.use('/images/swipe-wall', ...serveImages(wallDir));

  // Built SPA assets (in production; in dev Vite serves frontend on :5173).
  const distDir = path.join(ROOT, 'dist');
  const distHtmlPath = path.join(distDir, 'index.html');
  const devHtmlPath = path.join(ROOT, 'index.html');

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
  }

  function readTemplate(): string {
    if (fs.existsSync(distHtmlPath)) return fs.readFileSync(distHtmlPath, 'utf8');
    return fs.readFileSync(devHtmlPath, 'utf8');
  }

  function renderAboutHtml(count: number): string {
    const countLabel = count ? count.toLocaleString('en-US') : 'over 11,000';
    return `<main class="main main--narrow prose">
<h1>About Tessarum Boards</h1>
<p>Tessarum Boards is a free Pinterest-style visual discovery and mood-board tool for ${countLabel} public-domain museum paintings. No ads and no AI-generated images, only real paintings from open museum collections. If you usually search museum websites one by one to find public-domain art, you can browse several collections on one wall, search by mood or artist, and save what you find to boards.</p>
<h2>Who is it for?</h2>
<p>It is built for finding a visual direction even when you do not know the artist or exact painting you are looking for. That includes designers (mood boards, book covers, album art, posters, packaging, editorial layouts), writers and content creators (YouTube thumbnails, video essays, Substack and blog headers, playlist covers), and artists looking for composition, lighting, or color references. You can also use a board to pick paintings to print and frame, plan a gallery wall, or display on a Frame TV.</p>
<h2>How visual discovery works</h2>
<p>Every painting is represented by a compact visual embedding from CLIP, comparing light, color, composition, and subject rather than titles or tags. You can search visually by mood or scene, or search by artist and title. As you save works on <a href="/boards">Explore</a> or rate paintings in the <a href="/swipe">Taste test</a>, recommendations adapt locally in your browser.</p>
<p>Opening any painting shows visually similar works beneath it, along with museum notes and a direct link to the source archive where you can check the licence and download the full-resolution image. Under each board, &ldquo;More ideas for this board&rdquo; suggests paintings matched to the works already inside it.</p>
<h2>Collections included</h2>
<p>Paintings are drawn from open public-domain releases by the Rijksmuseum, the National Gallery of Art in Washington, the Cleveland Museum of Art, SMK (the National Gallery of Denmark), the Slovak National Gallery, the Mauritshuis, and Wikimedia Commons, alongside works from the <a href="https://tessarum.com/">Tessarum museum phone wallpaper collection</a>.</p>
<h2>Accounts &amp; privacy</h2>
<p>You can browse, swipe, and save boards immediately without creating an account. Each board has a read-only share link you can send to anyone. Sign in with Google or an email and password whenever you want your boards synced across devices or to claim a public curator profile. We run no third-party analytics or ad trackers.</p>
<h2>Free API &amp; MCP for LLMs</h2>
<p>You can search the collection programmatically without an API key via the <a href="/boards/docs">public API &amp; MCP docs</a> (visual CLIP + text search, aspect-ratio and CC0 licence filters, museum curator notes, and visual similarity), read the <a href="/boards/api/llms.txt">llms.txt guide</a> or <a href="/boards/api/v1/openapi.json">OpenAPI spec</a>, or connect an MCP client directly to <code>${escapeHtml(siteOrigin)}/boards/api/mcp</code>.</p>
<h2>Open source &amp; contact</h2>
<p>Tessarum Boards is open source under the MIT licence. You can read the code or run your own copy from <a href="https://github.com/charlie42/tessarum-boards" target="_blank" rel="noopener noreferrer">the GitHub repository</a>.</p>
<p>If something looks wrong, <a href="https://github.com/charlie42/tessarum-boards/issues" target="_blank" rel="noopener noreferrer">report a bug</a> on GitHub or write to <a href="mailto:hello@tessarum.com">hello@tessarum.com</a>.</p>
</main>`;
  }

  function renderApiDocsHtml(count: number): string {
    const countLabel = count ? count.toLocaleString('en-US') : 'over 11,000';
    const v1 = `${siteOrigin}/boards/api/v1`;
    const mcp = `${siteOrigin}/boards/api/mcp`;
    return `<main class="main main--narrow prose api-docs">
<h1>Free API for Public-Domain Paintings: Semantic Search, No Key Needed</h1>
<p>A free, no-API-key JSON API and MCP server for semantic visual (CLIP) and text search across ${countLabel} public-domain museum paintings. Filter by mood, subject, width, aspect ratio (e.g. panoramas), medium/technique, artist, style, year, and CC0 licence. Built for LLM agents, flashcards, and UI design.</p>
<p><a href="/boards/api/llms.txt">llms.txt</a> · <a href="/boards/api/v1/openapi.json">OpenAPI 3.1</a> · <a href="/boards/api/skill.md">Agent Skill (SKILL.md)</a> · <a href="/boards/api/mcp.json">mcp.json</a> · <a href="/boards/api/v1/collections">Collections JSON</a></p>
<h2>Quickstart</h2>
<pre><code>curl "${escapeHtml(v1)}/search?q=moonlit+calm+sea&amp;orientation=landscape&amp;license=cc0&amp;limit=5"</code></pre>
<pre><code>curl "${escapeHtml(v1)}/random?style=Impressionism&amp;hasAbout=true&amp;includeAbout=true&amp;limit=5"</code></pre>
<h2>MCP endpoint</h2>
<p>Connect any Streamable HTTP MCP client directly to <code>${escapeHtml(mcp)}</code> (no API key). Tools: <code>search_paintings</code>, <code>get_painting</code>, <code>find_similar_paintings</code>, <code>random_paintings</code>, <code>list_collections</code>.</p>
<pre><code>claude mcp add --transport http tessarum ${escapeHtml(mcp)}</code></pre>
<h2>Endpoints</h2>
<ul>
<li><code>GET /boards/api/v1/search</code>: hybrid CLIP semantic + text search (<code>q</code>, <code>mode</code>, <code>minScore</code>, <code>limit</code>, <code>offset</code>, <code>orientation</code>, <code>minAspect</code>, <code>maxAspect</code>, <code>minWidth</code>, <code>minHeight</code>, <code>style</code>, <code>museum</code>, <code>artist</code>, <code>medium</code>, <code>license</code>, <code>yearFrom</code>, <code>yearTo</code>, <code>hasAbout</code>, <code>hasHd</code>, <code>includeAbout</code>).</li>
<li><code>GET /boards/api/v1/paintings/:id</code>: full metadata, museum curator notes (<code>about</code>), licence status, image URLs, and visually similar paintings.</li>
<li><code>GET /boards/api/v1/paintings/:id/similar</code>: visually similar paintings with optional <code>excludeSameArtist=true</code>, <code>orientation</code>, and <code>license</code> filters.</li>
<li><code>GET /boards/api/v1/random</code>: filtered random paintings with optional <code>seed</code>.</li>
<li><code>GET /boards/api/v1/collections</code> and <code>GET /boards/api/v1/curated/:slug</code>: styles, museums, licence breakdown, and hydrated curated boards.</li>
<li><code>POST /boards/api/mcp</code>: stateless Streamable HTTP MCP server.</li>
</ul>
<h2>Licences &amp; CORS</h2>
<p>Use <code>license=cc0</code> for explicit CC0 open-access museums (Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK). CORS (<code>*</code>) is enabled on all <code>/boards/api/v1/*</code>, <code>/boards/api/mcp</code>, and preview image endpoints. Rate limits: 60 search/MCP requests/min and 120 metadata requests/min per IP.</p>
</main>`;
  }

  function apiDocsJsonLd(count: number, fullUrl: string): Record<string, unknown> {
    const countLabel = count ? count.toLocaleString('en-US') : 'over 11,000';
    return {
      '@context': 'https://schema.org',
      '@type': 'WebAPI',
      name: 'Tessarum Boards Public Art Search API & MCP',
      url: fullUrl,
      documentation: `${siteOrigin}/boards/api/llms.txt`,
      isAccessibleForFree: true,
      description: `Free, unauthenticated REST JSON API and Streamable HTTP MCP server for CLIP visual and text search across ${countLabel} public-domain museum paintings with orientation, aspect ratio, CC0 licence, and museum note filters.`,
      provider: {
        '@type': 'Organization',
        name: 'Tessarum',
        url: siteOrigin
      }
    };
  }

  function renderSwipeHtml(count: number): string {
    const countLabel = count ? count.toLocaleString('en-US') : 'over 11,000';
    const countAll = count ? `all ${count.toLocaleString('en-US')}` : 'over 11,000';
    return `<main class="main">
<section class="swipe-about prose">
<h1>Discover your taste in art</h1>
<p>Swipe through ${countLabel} public-domain museum paintings one at a time, choosing Like or Pass. After 10 likes, Tessarum ranks ${countAll} museum paintings visually to show the ones closest to your taste, builds a shareable art taste card with your color palette, artists, and styles, and tunes your Explore wall. You can run additional 10-like rounds to refine your matches further.</p>
<h2>How the art taste test works</h2>
<p>Instead of matching by titles, eras, or tags, the taste test compares the paintings themselves using visual embeddings from CLIP, picking up on light, color, mood, brushwork, and composition.</p>
<p>The paintings are public-domain works from open museum collections including the Rijksmuseum, SMK (the National Gallery of Denmark), the National Gallery of Art in Washington, the Cleveland Museum of Art, the Slovak National Gallery, the Mauritshuis, and Wikimedia Commons. Paintings link to their source museum page.</p>
<p>Matching runs locally in your browser. It is completely free, with no ads, no AI-generated images, and no account or sign-up required. You can also browse and gather paintings into mood boards on <a href="/boards">Tessarum Boards</a>.</p>
</section>
</main>`;
  }

  function swipeJsonLd(count: number): Record<string, unknown> {
    const countLabel = count ? count.toLocaleString('en-US') : 'over 11,000';
    return {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Tessarum Art Taste Test',
      alternateName: 'Tessarum Match',
      url: `${siteOrigin}/swipe`,
      applicationCategory: 'EntertainmentApplication',
      operatingSystem: 'Any',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      description: `A free art taste test for ${countLabel} public-domain museum paintings from seven open museum collections. Swipe right or left on paintings; after 10 likes, a browser-side taste model using CLIP visual embeddings ranks the paintings closest to your taste, generates a shareable art taste card, and personalizes your mood-board wall. No ads, no AI-generated images, no sign-up required.`
    };
  }

  function appJsonLd(): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Tessarum Boards',
      url: `${siteOrigin}/boards`,
      applicationCategory: 'DesignApplication',
      operatingSystem: 'Any',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      description:
        'A free Pinterest-style visual discovery and mood-board tool for over 11,000 public-domain museum paintings with no ads and no AI-generated images. Useful for designers (mood boards, book covers, album art, posters, packaging, editorial layouts), writers and content creators (YouTube thumbnails, video essays, Substack and blog headers, playlist covers), artists seeking composition, lighting, or color references, and planning prints, gallery walls, or Frame TV displays.',
      audience: {
        '@type': 'Audience',
        audienceType: 'Designers, writers, content creators, artists, and art lovers'
      }
    };
  }

  function renderExploreHtml(): string {
    const count = pool.count();
    const countLabel = count ? count.toLocaleString('en-US') : 'over 11,000';
    const curated = pool.curatedBoards();
    const featured = repo.listFeaturedBoards(12);
    const sample = pool.samplePaintings(24);

    const curatedSection = curated.length
      ? `<h2>Curated boards</h2>
<ul>
${curated
  .map(
    b =>
      `<li><a href="/boards/curated/${encodeURIComponent(b.slug)}">${escapeHtml(b.name)}</a> (${pluralPaintings(b.files.length)}): ${escapeHtml(b.subtitle)}</li>`
  )
  .join('\n')}
</ul>`
      : '';

    const featuredSection = featured.length
      ? `<h2>Featured boards</h2>
<ul>
${featured
  .map(
    b =>
      `<li><a href="/b/${encodeURIComponent(b.shareCode)}">${escapeHtml(b.name)}</a> (${pluralPaintings(b.count)}${b.ownerHandle ? ` by @${escapeHtml(b.ownerHandle)}` : ''})</li>`
  )
  .join('\n')}
</ul>`
      : '';

    const sampleSection = sample.length
      ? `<h2>Selected paintings</h2>
<ul>
${sample.map(paintingListItem).join('\n')}
</ul>`
      : '';

    return `<noscript><main class="main main--narrow prose">
<h1>Tessarum Boards</h1>
<p>A free Pinterest-style visual discovery and mood-board tool for ${countLabel} public-domain museum paintings. No ads and no AI-generated images. Search by mood, subject, or artist, organize paintings into shareable boards, or try the <a href="/swipe">1-minute art taste test</a>.</p>
<p>Read <a href="/boards/about">About Tessarum Boards</a>, use the <a href="/boards/docs">free public art search API &amp; MCP</a>, or browse <a href="https://tessarum.com/">Tessarum museum phone wallpapers</a>.</p>
${curatedSection}
${featuredSection}
${sampleSection}
</main></noscript>`;
  }

  function renderCuratedBoardHtml(board: CuratedBoard): string {
    const paintings = pool.getMany(board.files);
    const listHtml = paintings.length ? `<ul>\n${paintings.map(paintingListItem).join('\n')}\n</ul>` : '';
    return `<noscript><main class="main main--narrow prose">
<h1>${escapeHtml(board.name)}</h1>
<p>${escapeHtml(board.subtitle)}</p>
<p>${pluralPaintings(paintings.length)} curated on <a href="/boards">Tessarum Boards</a>. Free to browse and save, with no ads and no AI-generated images. Take the <a href="/swipe">art taste test</a> to personalize your wall.</p>
${listHtml}
</main></noscript>`;
  }

  function curatedBoardJsonLd(board: CuratedBoard, fullUrl: string): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${board.name}, Tessarum Boards`,
      description: board.subtitle,
      url: fullUrl,
      isPartOf: { '@type': 'WebApplication', name: 'Tessarum Boards', url: `${siteOrigin}/boards` },
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: board.files.length
      }
    };
  }

  function renderPaintingHtml(p: PaintingMeta, about: PaintingAbout | null): string {
    const byline = [p.artist, p.date, p.museum].filter(Boolean).join(' · ');
    const trimmedPage = p.page.trim();
    const srcHref = safeHref(trimmedPage, siteOrigin);
    const isTessarum = isInternalPath(trimmedPage);
    const aboutParts: string[] = [];
    if (about?.text) {
      for (const para of about.text.split('\n\n').filter(Boolean)) {
        aboutParts.push(`<p>${escapeHtml(para)}</p>`);
      }
    }
    if (about?.fact) {
      aboutParts.push('<h2>Did you know</h2>');
      for (const para of about.fact.split('\n\n').filter(Boolean)) {
        aboutParts.push(`<p>${escapeHtml(para)}</p>`);
      }
    }
    const facts: string[] = [];
    if (about?.medium) facts.push(`<dt>Medium</dt><dd>${escapeHtml(about.medium)}</dd>`);
    if (about?.size) facts.push(`<dt>Size</dt><dd>${escapeHtml(about.size)}</dd>`);
    if (facts.length) aboutParts.push(`<dl>${facts.join('')}</dl>`);
    if (about?.artist) {
      aboutParts.push('<h2>About the artist</h2>');
      for (const para of about.artist.split('\n\n').filter(Boolean)) {
        aboutParts.push(`<p>${escapeHtml(para)}</p>`);
      }
    }
    if (about?.from) {
      aboutParts.push(`<p>From the ${escapeHtml(about.from)}'s open data.</p>`);
    }

    return `<noscript><main class="main main--narrow prose">
<h1>${escapeHtml(p.title || p.file)}</h1>
${byline ? `<p>${escapeHtml(byline)}</p>` : ''}
<p>${srcHref ? `<a href="${escapeHtml(srcHref)}">${isTessarum ? 'Get 4K wallpaper on Tessarum' : 'View on source museum archive'}</a> · ` : ''}<a href="/boards">Explore Tessarum Boards</a> · <a href="/swipe">Art taste test</a></p>
${aboutParts.join('\n')}
</main></noscript>`;
  }

  function paintingJsonLd(p: PaintingMeta, about: PaintingAbout | null, fullUrl: string): Record<string, unknown> {
    const ld: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'VisualArtwork',
      name: p.title || p.file,
      url: fullUrl,
      image: `${siteOrigin}${API_BASE}/og/painting/${encodeURIComponent(p.file)}`
    };
    if (p.artist) ld.creator = { '@type': 'Person', name: p.artist };
    if (p.date) ld.dateCreated = p.date;
    if (about?.medium) ld.artMedium = about.medium;
    return ld;
  }

  function renderProfileHtml(profile: PublicProfileView): string {
    const name = profile.displayName || `@${profile.handle}`;
    const boardsHtml = profile.boards.length
      ? `<h2>Public boards</h2>
<ul>
${profile.boards
  .map(b => `<li><a href="/b/${encodeURIComponent(b.shareCode)}">${escapeHtml(b.name)}</a> (${pluralPaintings(b.count)})</li>`)
  .join('\n')}
</ul>`
      : '';
    const likesHtml = profile.likes
      ? `<p><a href="/b/${encodeURIComponent(profile.likes.shareCode)}">Saved paintings (${profile.likes.count})</a></p>`
      : '';
    return `<noscript><main class="main main--narrow prose">
<h1>${escapeHtml(name)}</h1>
<p>Public curator profile (@${escapeHtml(profile.handle)}) on <a href="/boards">Tessarum Boards</a>.</p>
${boardsHtml}
${likesHtml}
</main></noscript>`;
  }

  function normalizePath(p: string): string {
    return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
  }

  function metaForRequest(req: express.Request): PageMeta {
    const baseDesc =
      'A free Pinterest-style visual discovery and mood-board tool for over 11,000 public-domain museum paintings for designers, creators, and art lovers. No ads, no AI-generated images.';
    const cleanPath = normalizePath(req.path);
    // Use normalized pathname only so query params (?token=..., ?source=...) never leak into canonical or og:url.
    const fullUrl = `${siteOrigin}${cleanPath}`;

    const boardMatch = /^\/b\/([A-Za-z0-9_-]+)$/.exec(cleanPath);
    if (boardMatch) {
      const board = repo.getSharedBoard(boardMatch[1]);
      if (board) {
        const count = `${board.files.length} ${board.files.length === 1 ? 'painting' : 'paintings'}`;
        return {
          title: `${board.name}, Tessarum Boards`,
          description: `${count} curated from open museum collections on Tessarum Boards.`,
          url: fullUrl,
          image: `${siteOrigin}${API_BASE}/og/board/${encodeURIComponent(board.shareCode)}.jpg`
        };
      }
    }

    const curatedMatch = /^\/boards\/curated\/([a-z0-9-]+)$/.exec(cleanPath);
    if (curatedMatch) {
      const board = pool.getCurated(curatedMatch[1]);
      if (board) {
        return {
          title: `${board.name}, Tessarum Boards`,
          description: board.subtitle,
          url: fullUrl,
          image: `${siteOrigin}${API_BASE}/og/curated/${encodeURIComponent(board.slug)}.jpg`,
          jsonLd: curatedBoardJsonLd(board, fullUrl),
          rootHtml: renderCuratedBoardHtml(board)
        };
      }
    }

    const paintingMatch = /^\/p\/([^/]+)$/.exec(cleanPath);
    if (paintingMatch) {
      const file = safeDecode(paintingMatch[1]);
      const p = pool.get(file);
      if (p) {
        const about = pool.getAbout(p.file);
        return {
          title: `${p.title}${p.artist ? `, ${p.artist}` : ''} · Tessarum Boards`,
          description: [p.artist, p.date, p.museum].filter(Boolean).join(' · ') || baseDesc,
          url: fullUrl,
          image: `${siteOrigin}${API_BASE}/og/painting/${encodeURIComponent(p.file)}`,
          jsonLd: paintingJsonLd(p, about, fullUrl),
          rootHtml: renderPaintingHtml(p, about)
        };
      }
    }

    const tasteMatch = /^\/t\/([A-Za-z0-9_-]+)$/.exec(cleanPath);
    if (tasteMatch) {
      const card = repo.getTasteCard(tasteMatch[1]);
      if (card) {
        const who = card.ownerHandle ? `@${card.ownerHandle}'s taste in painting` : 'Taste in painting';
        return {
          title: `${who}, Tessarum`,
          description: card.artists.length
            ? `${card.artists.join(' · ')}. Take the painting taste test on Tessarum.`
            : 'Public-domain museum paintings taste profile on Tessarum.',
          url: fullUrl,
          image: `${siteOrigin}${API_BASE}/og/taste/${encodeURIComponent(card.code)}.jpg`
        };
      }
    }

    const profileMatch = /^\/u\/([a-z0-9_-]+)$/i.exec(cleanPath);
    if (profileMatch) {
      const profile = repo.getPublicProfile(profileMatch[1]);
      if (profile) {
        const name = profile.displayName || `@${profile.handle}`;
        const boardLabel = `${profile.boards.length} public museum painting ${profile.boards.length === 1 ? 'board' : 'boards'}`;
        const desc =
          profile.boards.length > 0
            ? `${boardLabel} by ${name}.`
            : profile.likes
              ? `${profile.likes.count} saved museum paintings by ${name}.`
              : `Museum painting curator profile for ${name}.`;
        const profileImage = profile.boards[0]
          ? `${siteOrigin}${API_BASE}/og/board/${encodeURIComponent(profile.boards[0].shareCode)}.jpg`
          : profile.likes
            ? `${siteOrigin}${API_BASE}/og/board/${encodeURIComponent(profile.likes.shareCode)}.jpg`
            : `${siteOrigin}${API_BASE}/og/site/boards.jpg`;
        return {
          title: `${name}, Tessarum Boards`,
          description: desc,
          url: fullUrl,
          image: profileImage,
          rootHtml: renderProfileHtml(profile)
        };
      }
    }

    if (cleanPath === '/swipe' || cleanPath === '/boards/swipe') {
      const count = pool.count();
      const approx =
        count >= 1000
          ? `${(Math.floor(count / 1000) * 1000).toLocaleString('en-US')}+`
          : count > 0
            ? count.toLocaleString('en-US')
            : 'over 11,000';
      return {
        title: 'Discover Your Taste in Art, Taste Test · Tessarum Boards',
        description: `Swipe through ${approx} public-domain museum paintings. After 10 likes, get your art taste card and see the paintings closest to your taste. Free, no sign-up.`,
        url: `${siteOrigin}/swipe`,
        image: `${siteOrigin}${API_BASE}/og/site/swipe.jpg`,
        jsonLd: swipeJsonLd(count),
        rootHtml: renderSwipeHtml(count)
      };
    }

    if (cleanPath === '/boards/about') {
      return {
        title: 'About, Tessarum Boards',
        description: baseDesc,
        url: fullUrl,
        image: `${siteOrigin}${API_BASE}/og/site/about.jpg`,
        jsonLd: appJsonLd(),
        rootHtml: renderAboutHtml(pool.count())
      };
    }

    if (cleanPath === '/boards/docs') {
      const count = pool.count();
      const approx =
        count >= 1000
          ? `${(Math.floor(count / 1000) * 1000).toLocaleString('en-US')}+`
          : count > 0
            ? count.toLocaleString('en-US')
            : 'over 11,000';
      return {
        title: 'Free API for Public-Domain Paintings: Semantic Search, No Key Needed · Tessarum Boards',
        description: `Free, no-API-key JSON API and MCP server for semantic visual (CLIP) and text search over ${approx} public-domain museum paintings. Filter by width, aspect ratio, medium/technique, year, and CC0 licence.`,
        url: fullUrl,
        image: `${siteOrigin}${API_BASE}/og/site/api.jpg`,
        jsonLd: apiDocsJsonLd(count, fullUrl),
        rootHtml: renderApiDocsHtml(count)
      };
    }

    if (cleanPath === '/boards/reset-password') {
      return {
        title: 'Reset password, Tessarum Boards',
        description: 'Choose a new password for your Tessarum Boards account.',
        url: fullUrl
      };
    }

    return {
      title: 'Tessarum Boards, public-domain museum paintings',
      description: baseDesc,
      url: fullUrl,
      image: `${siteOrigin}${API_BASE}/og/site/boards.jpg`,
      jsonLd: appJsonLd(),
      ...(cleanPath === '/boards' ? { rootHtml: renderExploreHtml() } : {})
    };
  }

  // Legacy query-param redirects (/boards?s=..., /boards?p=..., /boards?view=boards)
  app.get('/boards', (req, res, next) => {
    const s = typeof req.query.s === 'string' ? req.query.s : '';
    const p = typeof req.query.p === 'string' ? req.query.p : '';
    if (s) return res.redirect(302, `/b/${encodeURIComponent(s)}`);
    if (p) return res.redirect(302, `/p/${encodeURIComponent(p)}`);
    if (req.query.view === 'boards') return res.redirect(302, '/boards/saved');
    next();
  });

  app.get('/', (_req, res) => res.redirect(302, '/boards'));

  // SPA entry routes
  app.get(['/boards', '/boards/*', '/swipe', '/b/:code', '/t/:code', '/p/:file', '/u/:handle'], (req, res) => {
    const cleanPath = normalizePath(req.path);
    const html = injectMeta(readTemplate(), metaForRequest(req));
    res.setHeader('Cache-Control', cleanPath === '/boards/reset-password' ? 'no-store' : 'no-cache');
    if (
      cleanPath === '/boards' ||
      cleanPath === '/boards/about' ||
      cleanPath === '/boards/docs' ||
      cleanPath === '/swipe'
    ) {
      res.setHeader(
        'Link',
        '</boards/api/llms.txt>; rel="describedby"; type="text/markdown", </boards/api/v1/openapi.json>; rel="service-desc"; type="application/openapi+json"'
      );
    }
    if (
      cleanPath.startsWith('/b/') ||
      cleanPath.startsWith('/t/') ||
      cleanPath.startsWith('/boards/board/') ||
      cleanPath === '/boards/saved' ||
      cleanPath === '/boards/reset-password'
    ) {
      res.setHeader('X-Robots-Tag', 'noindex');
    }
    res.type('html').send(html);
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    const status = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
    if (status === 400 || status === 413) {
      return res.status(status).json({ error: status === 413 ? 'Request too large.' : 'Invalid request body.' });
    }
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT' || status === 404) {
      res.removeHeader('Cache-Control');
      return res.status(404).end();
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return {
    app,
    repo,
    pool,
    close: () => db.close()
  };
}

// Start server when executed directly.
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3100);
  const { app } = await createApp();
  app.listen(port, host, () => {
    console.log(`Tessarum Boards listening on http://${host}:${port}/boards`);
  });
}
