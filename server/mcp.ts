import express, { type RequestHandler, type Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  publicCors,
  type LicenseFilter,
  type Orientation,
  type PublicCatalogService,
  type SearchFilters,
  type SearchMode
} from './publicApi.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

const MCP_TOOLS = [
  {
    name: 'search_paintings',
    description:
      'Search public-domain museum paintings by visual mood, subject, color, artist, title, or art style. Uses CLIP visual search combined with metadata search. Returns image URLs, dimensions, aspect ratios, licence status, and museum source URLs.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Visual description, subject, mood, artist, title, or style (e.g. "moonlit calm sea", "quiet sunlit interior", "Vermeer", "Danish Golden Age").'
        },
        mode: {
          type: 'string',
          enum: ['hybrid', 'visual', 'text'],
          description: 'Search mode (default: "hybrid").'
        },
        limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Number of results to return (default: 8, max: 30).' },
        orientation: { type: 'string', enum: ['portrait', 'landscape', 'square'], description: 'Filter by image orientation.' },
        minAspect: { type: 'number', description: 'Minimum width/height aspect ratio (e.g. 1.4 for wide UI hero banners, 3 for panoramas).' },
        maxAspect: { type: 'number', description: 'Maximum width/height aspect ratio.' },
        minWidth: { type: 'integer', description: 'Minimum preview width in pixels.' },
        minHeight: { type: 'integer', description: 'Minimum preview height in pixels.' },
        style: { type: 'string', description: 'Filter by art school or style (call list_collections to see valid styles).' },
        museum: { type: 'string', description: 'Filter by museum name substring (e.g. "rijksmuseum", "cleveland", "smk").' },
        artist: { type: 'string', description: 'Filter by artist name substring.' },
        medium: { type: 'string', description: 'Filter by medium/technique substring (e.g. "oil", "ink", "tempera", "panel").' },
        license: {
          type: 'string',
          enum: ['all', 'public-domain', 'cc0'],
          description: 'Filter by rights status ("cc0" restricts to explicit CC0 open-access museums).'
        },
        yearFrom: { type: 'integer', description: 'Minimum creation year.' },
        yearTo: { type: 'integer', description: 'Maximum creation year.' },
        hasAbout: { type: 'boolean', description: 'Only return paintings that have museum curator notes and facts.' },
        hasHd: { type: 'boolean', description: 'Only return curated Tessarum paintings with 1920px HD, 1920x1080 wide crop, and 4K full URLs.' },
        minScore: { type: 'number', description: 'Minimum CLIP cosine similarity cutoff for visual/hybrid queries (e.g. 0.23).' },
        includeAbout: { type: 'boolean', description: 'Include museum curator notes, medium, size, and artist biography in results.' }
      }
    }
  },
  {
    name: 'get_painting',
    description:
      'Get full metadata, museum curator notes (description, fun fact, medium, dimensions, artist biography), licence details, image URLs, and visually similar paintings for a specific painting ID.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Painting ID (filename from search_paintings, e.g. "cle-2020-113.jpg").' },
        similarLimit: { type: 'integer', minimum: 0, maximum: 20, description: 'Number of visually similar paintings to include (default: 6).' }
      }
    }
  },
  {
    name: 'find_similar_paintings',
    description: 'Find paintings visually similar to a given painting ID, with optional orientation, licence, and same-artist filters.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Reference painting ID.' },
        limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Number of similar paintings to return (default: 8).' },
        excludeSameArtist: { type: 'boolean', description: 'Exclude other paintings by the same artist.' },
        orientation: { type: 'string', enum: ['portrait', 'landscape', 'square'] },
        license: { type: 'string', enum: ['all', 'public-domain', 'cc0'] },
        includeAbout: { type: 'boolean' }
      }
    }
  },
  {
    name: 'random_paintings',
    description:
      'Get random museum paintings matching optional filters (style, era, orientation, licence, or hasAbout=true). Ideal for generating art flashcards or varied UI placeholders.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Number of paintings to return (default: 6).' },
        seed: { type: 'string', description: 'Optional seed string for reproducible picks.' },
        orientation: { type: 'string', enum: ['portrait', 'landscape', 'square'] },
        style: { type: 'string' },
        museum: { type: 'string' },
        license: { type: 'string', enum: ['all', 'public-domain', 'cc0'] },
        yearFrom: { type: 'integer' },
        yearTo: { type: 'integer' },
        hasAbout: { type: 'boolean', description: 'Only pick paintings with museum curator notes/facts.' },
        includeAbout: { type: 'boolean', description: 'Include curator notes in each returned painting.' }
      }
    }
  },
  {
    name: 'list_collections',
    description: 'List catalog statistics, licence counts, curated board slugs, available art styles, and included museums.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {}
    }
  }
];

function extractFilters(args: Record<string, unknown>): SearchFilters {
  const filters: SearchFilters = {};
  if (args.orientation === 'portrait' || args.orientation === 'landscape' || args.orientation === 'square') {
    filters.orientation = args.orientation as Orientation;
  }
  if (typeof args.minAspect === 'number' && Number.isFinite(args.minAspect)) filters.minAspect = args.minAspect;
  if (typeof args.maxAspect === 'number' && Number.isFinite(args.maxAspect)) filters.maxAspect = args.maxAspect;
  if (typeof args.minWidth === 'number' && Number.isFinite(args.minWidth)) filters.minWidth = Math.floor(args.minWidth);
  if (typeof args.minHeight === 'number' && Number.isFinite(args.minHeight)) filters.minHeight = Math.floor(args.minHeight);
  if (typeof args.style === 'string' && args.style.trim()) filters.style = args.style.trim();
  if (typeof args.museum === 'string' && args.museum.trim()) filters.museum = args.museum.trim();
  if (typeof args.artist === 'string' && args.artist.trim()) filters.artist = args.artist.trim();
  if (typeof args.medium === 'string' && args.medium.trim()) filters.medium = args.medium.trim();
  if (args.license === 'all' || args.license === 'public-domain' || args.license === 'cc0') {
    filters.license = args.license as LicenseFilter;
  }
  if (typeof args.yearFrom === 'number' && Number.isFinite(args.yearFrom)) filters.yearFrom = Math.floor(args.yearFrom);
  if (typeof args.yearTo === 'number' && Number.isFinite(args.yearTo)) filters.yearTo = Math.floor(args.yearTo);
  if (typeof args.hasAbout === 'boolean') filters.hasAbout = args.hasAbout;
  if (typeof args.hasHd === 'boolean') filters.hasHd = args.hasHd;
  return filters;
}

async function callTool(
  service: PublicCatalogService,
  name: string,
  args: Record<string, unknown>
): Promise<{ content: { type: 'text'; text: string }[]; structuredContent?: unknown; isError?: boolean }> {
  const ok = (data: unknown) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data
  });
  const err = (message: string) => ({
    content: [{ type: 'text' as const, text: message }],
    isError: true
  });

  if (name === 'search_paintings') {
    const query = typeof args.query === 'string' ? args.query : typeof args.q === 'string' ? args.q : '';
    const mode: SearchMode =
      args.mode === 'visual' || args.mode === 'text' || args.mode === 'hybrid' ? args.mode : 'hybrid';
    const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(30, Math.max(1, args.limit)) : 8;
    const minScore = typeof args.minScore === 'number' && Number.isFinite(args.minScore) ? args.minScore : undefined;
    const includeAbout = args.includeAbout === true;
    const data = await service.search({
      q: query,
      mode,
      minScore,
      limit,
      includeAbout,
      ...extractFilters(args)
    });
    return ok(data);
  }

  if (name === 'get_painting') {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (!id) return err('Missing required parameter "id".');
    const similarLimit =
      typeof args.similarLimit === 'number' && Number.isFinite(args.similarLimit)
        ? Math.min(20, Math.max(0, args.similarLimit))
        : 6;
    const detail = service.getPainting(id, { similarLimit, includeAbout: true });
    if (!detail) return err(`Painting not found: ${id}`);
    return ok(detail);
  }

  if (name === 'find_similar_paintings') {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (!id) return err('Missing required parameter "id".');
    const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(30, Math.max(1, args.limit)) : 8;
    const data = service.similarPaintings(id, {
      limit,
      filters: extractFilters(args),
      excludeSameArtist: args.excludeSameArtist === true,
      includeAbout: args.includeAbout === true
    });
    if (!data) return err(`Painting not found: ${id}`);
    return ok(data);
  }

  if (name === 'random_paintings') {
    const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(30, Math.max(1, args.limit)) : 6;
    const seed = typeof args.seed === 'string' && args.seed.trim() ? args.seed.trim() : undefined;
    const data = service.randomPaintings({
      limit,
      seed,
      filters: extractFilters(args),
      includeAbout: args.includeAbout === true
    });
    return ok(data);
  }

  if (name === 'list_collections') {
    return ok(service.getCollections());
  }

  return err(`Unknown tool: ${name}`);
}

export interface McpRouterOptions {
  service: PublicCatalogService;
  disableRateLimit?: boolean;
}

const noop: RequestHandler = (_req, _res, next) => next();

export function createMcpRouter({ service, disableRateLimit }: McpRouterOptions): Router {
  const router = express.Router();
  const limiter = disableRateLimit
    ? noop
    : rateLimit({
        windowMs: 60_000,
        limit: 60,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: 'Too many requests. Please wait a moment and try again.' }
        }
      });

  router.use(publicCors());
  router.use(express.json({ limit: '64kb' }));
  router.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const status = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
    if (status === 400) {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON.' }
      });
      return;
    }
    if (status === 413) {
      res.status(413).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Request too large.' }
      });
      return;
    }
    next(err);
  });

  router.get('/', (_req, res) => {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({
      error: 'Method Not Allowed. Send MCP Streamable HTTP JSON-RPC 2.0 requests via POST.',
      docs: `${service.origin}/boards/api/llms.txt`
    });
  });

  router.delete('/', (_req, res) => {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'Method Not Allowed. This MCP server is stateless.' });
  });

  router.post('/', limiter, async (req, res) => {
    let requestId: string | number | null = null;
    try {
      const body = req.body as JsonRpcRequest | null;
      if (!body || typeof body !== 'object' || Array.isArray(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request.' }
        });
      }

      const { id, method } = body;
      requestId = id ?? null;
      const params = body.params && typeof body.params === 'object' ? body.params : {};
      const isNotification = id === undefined;

      if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
        return res.status(202).end();
      }

      if (method === 'initialize') {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
        res.setHeader('MCP-Protocol-Version', protocolVersion);
        return res.json({
          jsonrpc: '2.0',
          id: id ?? null,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: {
              name: 'tessarum-boards',
              version: '1.0.0'
            },
            instructions:
              'Search public-domain museum paintings by visual mood, subject, artist, style, aspect ratio, or licence. Prefer license="cc0" when strict CC0 rights are needed, and use orientation/minAspect for UI layouts or hasAbout=true for flashcards.'
          }
        });
      }

      if (method === 'ping') {
        if (isNotification) return res.status(202).end();
        return res.json({ jsonrpc: '2.0', id, result: {} });
      }

      if (method === 'tools/list') {
        if (isNotification) return res.status(202).end();
        return res.json({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
      }

      if (method === 'tools/call') {
        if (isNotification) return res.status(202).end();
        const toolName = typeof params.name === 'string' ? params.name : '';
        const toolArgs =
          params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        if (!toolName) {
          return res.json({
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing tool name.' }
          });
        }
        const toolResult = await callTool(service, toolName, toolArgs);
        return res.json({ jsonrpc: '2.0', id, result: toolResult });
      }

      if (isNotification) return res.status(202).end();
      return res.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      });
    } catch (error) {
      console.error(error);
      return res.status(500).json({
        jsonrpc: '2.0',
        id: requestId,
        error: { code: -32603, message: 'Internal error.' }
      });
    }
  });

  // Unsupported methods on `/` return 405; unknown subpaths return JSON-RPC 404 without falling through.
  router.all('/', (_req, res) => {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'Method Not Allowed. Send MCP Streamable HTTP JSON-RPC 2.0 requests via POST.' });
  });

  router.use((_req, res) => {
    res.status(404).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32601, message: 'MCP endpoint not found.' }
    });
  });

  return router;
}
