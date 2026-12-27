import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { RequestHandler } from 'express';

// Privacy-friendly server request log: no IP stored, no cookies logged,
// private share/board tokens masked, daily rotating in-memory salt so visits
// cannot be linked across days or restarts.
const SALT = randomBytes(32);
const KEEP_DAYS = 180;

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

const clean = (v: unknown) =>
  String(v ?? '')
    .replace(/[\t\r\n]/g, ' ')
    .trim();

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
  );
}

function maskReferer(rawRef: unknown): string {
  const str = clean(rawRef);
  if (!str) return '';
  try {
    const parsed = new URL(str);
    return `${parsed.origin}${maskPath(parsed.pathname)}`;
  } catch {
    return '';
  }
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
    const start = Date.now();
    // Capture full unstripped URL before sub-routers modify req.path.
    const safePath = maskPath(req.originalUrl || req.url || req.path);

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
      const now = new Date();
      const day = dayOf(now);
      void prune(day);
      const ua = clean(req.headers['user-agent']);
      const ref = maskReferer(req.headers.referer);
      const dest = clean(req.headers['sec-fetch-dest']);
      const lang = clean(req.headers['accept-language']).split(',')[0] ?? '';
      const bytes = wireBytes || Number(res.getHeader('content-length')) || 0;
      const line = [
        now.toISOString(),
        visitHash(req.ip || '', ua, day),
        req.method,
        res.statusCode,
        Date.now() - start,
        bytes,
        dest,
        safePath,
        ref,
        lang,
        ua
      ].join('\t');
      fsp.appendFile(path.join(logDir, `${day}.tsv`), `${line}\n`).catch(() => {});
    });
    next();
  };
}
