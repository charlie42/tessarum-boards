/// <reference path="./geoip-country.d.ts" />
import { createHash, randomBytes } from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Request, RequestHandler, Response } from 'express';
import geoip from 'geoip-country';

// Privacy-friendly server request log compatible with Upscaler's 15-column TSV
// schema: no IP stored, no visitor cookies, private share/board tokens masked,
// daily rotating in-memory salt so visits cannot be linked across days or restarts.
export const COLUMNS = [
  'time',
  'visit',
  'kind',
  'status',
  'ms',
  'bytes',
  'dest',
  'path',
  'ref',
  'lang',
  'bot',
  'formats',
  'country',
  'source',
  'ua'
] as const;

const SALT = randomBytes(32);
const KEEP_DAYS = 180;
const OWNER_COOKIE = 'me';
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const SOURCE_RE = /^[a-z0-9-]{1,32}$/;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

function visitHash(ip: string, ua: string, day: string): string {
  return createHash('sha256')
    .update(SALT)
    .update(day)
    .update(ip)
    .update(ua)
    .digest('hex')
    .slice(0, 8);
}

const clean = (v: unknown): string =>
  String(v ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .trim();

const field = (v: unknown): string => {
  const text = clean(v);
  return text.length ? text : '-';
};

// Known crawlers and automated clients. Order matters: generic rule is last.
const CRAWLERS: readonly [RegExp, string, RegExp | null][] = [
  [/googlebot|google-inspectiontool|storebot-google|google-extended/i, 'googlebot', /\.google(bot)?\.com$/],
  [/bingbot|adidxbot|msnbot/i, 'bingbot', /\.search\.msn\.com$/],
  [/gptbot|oai-searchbot|chatgpt-user/i, 'gptbot', null],
  [/claudebot|claude-web|anthropic-ai/i, 'claudebot', null],
  [/perplexitybot/i, 'perplexitybot', null],
  [/applebot/i, 'applebot', null],
  [/yandexbot|yandeximages/i, 'yandexbot', null],
  [/duckduckbot/i, 'duckduckbot', null],
  [/baiduspider/i, 'baiduspider', null],
  [/ahrefsbot|semrushbot|mj12bot|dotbot|dataforseobot|petalbot|bytespider|amazonbot/i, 'seobot', null],
  [
    /facebookexternalhit|twitterbot|slackbot|telegrambot|discordbot|whatsapp|pinterestbot|redditbot|networkingextension/i,
    'preview',
    null
  ],
  [/headlesschrome|phantomjs|lighthouse|puppeteer|playwright|selenium/i, 'headless', null],
  [/bot|crawler|spider|scraper|curl|wget|python-requests|node-fetch|httpx|axios|go-http-client/i, 'bot', null]
];

const verdicts = new Map<string, string>();
const dnsInFlight = new Map<string, Promise<string>>();
const VERDICT_LIMIT = 2000;
const DNS_TIMEOUT_MS = 2000;
const MAX_DNS_CONCURRENT = 8;
let activeDns = 0;

function stripIpv6Prefix(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function isLocalOrPrivateIp(ip: string): boolean {
  const bare = stripIpv6Prefix(ip.trim());
  if (!bare || bare === '::1' || bare === 'localhost') return true;
  if (bare.startsWith('127.') || bare.startsWith('10.') || bare.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(bare)) return true;
  if (/^(fc|fd|fe80):/i.test(bare)) return true;
  return false;
}

export function countryOf(ip: string): string {
  if (!ip) return '-';
  const bare = stripIpv6Prefix(ip.trim());
  if (isLocalOrPrivateIp(bare)) return '-';
  try {
    return geoip.lookup(bare)?.country || '-';
  } catch {
    return '-';
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dns timeout')), ms);
    timer.unref();
    promise.then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function confirmCrawler(ip: string, name: string, hostPattern: RegExp): Promise<string> {
  if (!ip) return 'unchecked';
  const bare = stripIpv6Prefix(ip.trim());
  if (isLocalOrPrivateIp(bare)) return 'nodns';
  const key = `${bare} ${name}`;
  const known = verdicts.get(key);
  if (known) return known;
  const existing = dnsInFlight.get(key);
  if (existing) return existing;
  if (activeDns >= MAX_DNS_CONCURRENT) return 'unchecked';

  activeDns += 1;
  const pending = (async () => {
    let verdict = 'fake';
    try {
      const names = await withTimeout(dns.reverse(bare), DNS_TIMEOUT_MS);
      const host = names.find(candidate => hostPattern.test(candidate));
      if (host) {
        const [back, back6] = await withTimeout(
          Promise.all([dns.resolve(host).catch(() => [] as string[]), dns.resolve6(host).catch(() => [] as string[])]),
          DNS_TIMEOUT_MS
        );
        verdict = [...back, ...back6].includes(bare) ? 'ok' : 'fake';
      }
    } catch {
      verdict = 'nodns';
    }
    if (verdicts.size >= VERDICT_LIMIT) verdicts.clear();
    verdicts.set(key, verdict);
    return verdict;
  })().finally(() => {
    activeDns -= 1;
    dnsInFlight.delete(key);
  });

  dnsInFlight.set(key, pending);
  return pending;
}

export function claimedBy(ua: string): string | null {
  const found = CRAWLERS.find(([pattern]) => pattern.test(ua));
  return found && !found[2] ? found[1] : null;
}

async function botOf(ua: string, ip: string): Promise<string> {
  if (!ua) return 'noua';
  for (const [pattern, name, hostPattern] of CRAWLERS) {
    if (!pattern.test(ua)) continue;
    if (!hostPattern) return name;
    return `${name}:${await confirmCrawler(ip, name, hostPattern)}`;
  }
  return '-';
}

const FORMATS = /image\/(avif|webp|jxl|heic)/g;

export function formatsOf(accept: unknown): string {
  const matches = String(accept ?? '').toLowerCase().match(FORMATS) ?? [];
  const unique = [...new Set(matches.map(name => name.slice(6)))];
  return unique.length ? unique.join(',') : '-';
}

export function maskPath(rawPath: string): string {
  const pathname = rawPath.split('?')[0] ?? rawPath;
  return clean(
    pathname
      .replace(/^(\/b)\/[^/]+/, '$1/:code')
      .replace(/^(\/t)\/[^/]+/, '$1/:code')
      .replace(/^(\/boards\/board)\/[^/]+/, '$1/:id')
      .replace(/^(\/boards\/api\/shared)\/[^/]+/, '$1/:code')
      .replace(/^(\/boards\/api\/taste-cards)\/[^/]+/, '$1/:code')
      .replace(/^(\/boards\/api\/boards)\/[^/]+/, '$1/:id')
      .replace(/^(\/boards\/api\/og\/(?:board|taste))\/[^/]+/, '$1/:code')
      .replace(/^(\/boards\/api\/auth\/reset-password)\/[^/]+/, '$1/:token')
  );
}

export function refOf(rawRef: unknown): string {
  const str = clean(rawRef);
  if (!str) return '-';
  try {
    const parsed = new URL(str);
    return `${parsed.host}${maskPath(parsed.pathname)}`;
  } catch {
    return '-';
  }
}

function querySource(req: Request): string | null {
  const value = req.query?.source;
  return typeof value === 'string' ? value : null;
}

function isOwner(req: Request): boolean {
  return (req.get('cookie') || '')
    .split(';')
    .some(pair => pair.trim() === `${OWNER_COOKIE}=1`);
}

function stripTrailingSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
}

function isApiOrDiscoveryPath(pathname: string): boolean {
  const p = stripTrailingSlash(pathname);
  return (
    p === '/boards/api' ||
    p.startsWith('/boards/api/') ||
    p === '/llms.txt' ||
    p === '/boards/llms.txt' ||
    p === '/.well-known/mcp.json' ||
    p === '/boards/.well-known/mcp.json'
  );
}

function isOwnerMarkablePage(req: Request, pathname: string): boolean {
  if (req.method !== 'GET') return false;
  const p = stripTrailingSlash(pathname);
  if (
    isApiOrDiscoveryPath(p) ||
    p.startsWith('/boards-assets/') ||
    p.startsWith('/images/') ||
    p.startsWith('/swipe/data/') ||
    p === '/boards-favicon.svg'
  ) {
    return false;
  }
  return true;
}

function markOwner(req: Request, res: Response, pathname: string): void {
  if (!isOwnerMarkablePage(req, pathname) || querySource(req) !== 'me' || isOwner(req)) return;
  res.cookie(OWNER_COOKIE, '1', {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.protocol === 'https',
    path: '/',
    maxAge: ONE_YEAR_MS
  });
}

function sourceOf(req: Request): string {
  if (isOwner(req)) return 'me';
  const value = querySource(req);
  if (value === 'me') return 'me';
  return value && SOURCE_RE.test(value) ? value : '-';
}

function kindOf(pathname: string, res: Response): string {
  if (res.statusCode === 404) return 'miss';
  if (pathname.startsWith('/images/') || pathname.startsWith('/boards/api/og/')) return 'image';
  if (isApiOrDiscoveryPath(pathname)) return 'api';
  return String(res.getHeader('content-type') || '').includes('text/html') ? 'page' : 'asset';
}

function chunkBytes(chunk: unknown, encoding?: BufferEncoding): number {
  if (!chunk) return 0;
  if (Buffer.isBuffer(chunk)) return chunk.length;
  if (chunk instanceof Uint8Array) return chunk.byteLength;
  if (typeof chunk === 'string') return Buffer.byteLength(chunk, encoding);
  return 0;
}

export function createJournal(logDir: string): RequestHandler {
  fs.mkdirSync(logDir, { recursive: true });
  let lastPruneDay = '';

  async function prune(today: string) {
    if (today === lastPruneDay) return;
    lastPruneDay = today;
    const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    try {
      const entries = await fsp.readdir(logDir);
      for (const name of entries) {
        if (/^\d{4}-\d{2}-\d{2}\.tsv$/.test(name) && name.slice(0, 10) < cutoff) {
          await fsp.rm(path.join(logDir, name), { force: true });
        }
      }
    } catch {
      // Ignore cleanup errors so logging never breaks requests.
    }
  }

  return (req, res, next) => {
    const started = process.hrtime.bigint();
    const time = new Date();
    // Capture full unstripped URL before sub-routers modify req.path.
    const rawPathname = (req.originalUrl || req.url || req.path || '/').split('?')[0] || '/';
    let decodedPathname = rawPathname;
    try {
      decodedPathname = decodeURI(rawPathname);
    } catch {
      // Preserve raw pathname on malformed percent-encoding.
    }
    const safePath = maskPath(decodedPathname);
    let loggedPath = safePath;
    const normalizedSafePath = safePath.replace(/\/+$/, '');
    if (
      (normalizedSafePath === '/boards/api/search/visual' || normalizedSafePath === '/boards/api/v1/search') &&
      typeof req.query?.q === 'string'
    ) {
      const q = Array.from(clean(req.query.q)).slice(0, 100).join('');
      if (q) {
        try {
          loggedPath = `${normalizedSafePath}?q=${encodeURIComponent(q)}`;
        } catch {
          // Never let malformed query encoding fail a request.
        }
      }
    }
    const source = sourceOf(req);
    markOwner(req, res, rawPathname);

    let wireBytes = 0;
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = function (chunk: unknown, encodingOrCb?: unknown, cb?: unknown) {
      const enc = typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : undefined;
      wireBytes += chunkBytes(chunk, enc);
      return origWrite(chunk as never, encodingOrCb as never, cb as never);
    } as typeof res.write;

    res.end = function (chunk?: unknown, encodingOrCb?: unknown, cb?: unknown) {
      if (chunk !== undefined && typeof chunk !== 'function') {
        const enc = typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : undefined;
        wireBytes += chunkBytes(chunk, enc);
      }
      return origEnd(chunk as never, encodingOrCb as never, cb as never);
    } as typeof res.end;

    res.on('finish', () => {
      void (async () => {
        try {
          const day = dayOf(time);
          void prune(day);
          const ua = clean(req.headers['user-agent']);
          const ip = req.ip || '';
          const ref = refOf(req.headers.referer);
          const dest = clean(req.headers['sec-fetch-dest']) || 'none';
          const lang = clean(req.headers['accept-language']).split(',')[0] || '-';
          const bytes = wireBytes || Number(res.getHeader('content-length')) || 0;
          const ms = (Number(process.hrtime.bigint() - started) / 1e6).toFixed(1);
          const bot = await botOf(ua, ip);
          const formats = formatsOf(req.headers.accept);
          const line = [
            time.toISOString().slice(0, 19) + 'Z',
            visitHash(ip, ua, day),
            kindOf(rawPathname, res),
            res.statusCode,
            ms,
            bytes,
            dest,
            loggedPath,
            ref,
            lang,
            bot,
            formats,
            countryOf(ip),
            source,
            ua
          ]
            .map(field)
            .join('\t');
          await fsp.appendFile(path.join(logDir, `${day}.tsv`), `${line}\n`);
        } catch {
          // Never throw unhandled errors from request logging.
        }
      })();
    });
    next();
  };
}
