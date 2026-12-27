import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const OG_W = 1200;
const OG_H = 630;
const BG = { r: 35, g: 35, b: 38, alpha: 1 }; // #232326

// Strip XML 1.0 illegal control characters (0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F, 0x7F).
const stripControlChars = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

const escapeXml = (s: string) =>
  stripControlChars(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function footerSvg(title: string, subtitle: string): Buffer {
  const safeTitle = escapeXml(truncate(title, 54));
  const safeSub = escapeXml(truncate(subtitle, 74));
  const svg = `<svg width="${OG_W}" height="128" xmlns="http://www.w3.org/2000/svg">
    <rect width="${OG_W}" height="128" fill="#232326"/>
    <line x1="48" y1="0" x2="${OG_W - 48}" y2="0" stroke="rgba(237,234,227,0.16)" stroke-width="1"/>
    <text x="48" y="54" fill="#edeae3" font-family="ui-monospace, Menlo, monospace" font-size="30" font-weight="500">${safeTitle}</text>
    <text x="48" y="92" fill="#8e8b84" font-family="ui-monospace, Menlo, monospace" font-size="18">${safeSub}</text>
    <text x="${OG_W - 48}" y="92" text-anchor="end" fill="#8e8b84" font-family="ui-monospace, Menlo, monospace" font-size="16" letter-spacing="2">TESSARUM BOARDS</text>
  </svg>`;
  return Buffer.from(svg);
}

export async function renderBoardOg(
  wallDir: string,
  files: string[],
  title: string,
  subtitle: string
): Promise<Buffer> {
  const existing = files
    .map(f => path.join(wallDir, f))
    .filter(p => fs.existsSync(p))
    .slice(0, 3);

  const composites: sharp.OverlayOptions[] = [];
  const topPad = 36;
  const sidePad = 48;
  const gap = 16;
  const artHeight = OG_H - 128 - topPad - 24;
  const totalWidth = OG_W - sidePad * 2;

  if (existing.length > 0) {
    const count = existing.length;
    const tileWidth = Math.floor((totalWidth - gap * (count - 1)) / count);
    for (let i = 0; i < count; i += 1) {
      const tile = await sharp(existing[i])
        .resize(tileWidth, artHeight, { fit: 'cover', position: 'attention' })
        .toBuffer();
      composites.push({
        input: tile,
        top: topPad,
        left: sidePad + i * (tileWidth + gap)
      });
    }
  }

  composites.push({
    input: footerSvg(title, subtitle),
    top: OG_H - 128,
    left: 0
  });

  return sharp({
    create: { width: OG_W, height: OG_H, channels: 4, background: BG }
  })
    .composite(composites)
    .jpeg({ quality: 86, progressive: true })
    .toBuffer();
}

export async function renderPaintingOg(
  imagePath: string,
  title: string,
  subtitle: string
): Promise<Buffer> {
  const topPad = 28;
  const artHeight = OG_H - 128 - topPad - 20;
  const maxWidth = OG_W - 96;
  const composites: sharp.OverlayOptions[] = [];

  if (fs.existsSync(imagePath)) {
    const resized = await sharp(imagePath)
      .resize(maxWidth, artHeight, { fit: 'inside', withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
    composites.push({
      input: resized.data,
      top: topPad + Math.floor((artHeight - resized.info.height) / 2),
      left: Math.floor((OG_W - resized.info.width) / 2)
    });
  }

  composites.push({
    input: footerSvg(title, subtitle),
    top: OG_H - 128,
    left: 0
  });

  return sharp({
    create: { width: OG_W, height: OG_H, channels: 4, background: BG }
  })
    .composite(composites)
    .jpeg({ quality: 86, progressive: true })
    .toBuffer();
}

export interface PageMeta {
  title: string;
  description: string;
  url: string;
  image?: string;
  jsonLd?: Record<string, unknown>;
  rootHtml?: string;
}

const escapeAttr = (v: string) =>
  stripControlChars(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export function injectMeta(template: string, meta: PageMeta): string {
  const safeTitle = escapeAttr(meta.title);
  const safeDesc = escapeAttr(meta.description);
  const safeUrl = escapeAttr(meta.url);
  const safeJsonLd = meta.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replaceAll('<', '\\u003c')}</script>`
    : '';
  const extra = [
    `<link rel="canonical" href="${safeUrl}" />`,
    `<meta property="og:url" content="${safeUrl}" />`,
    meta.image
      ? [
          `<meta property="og:image" content="${escapeAttr(meta.image)}" />`,
          `<meta property="og:image:width" content="${OG_W}" />`,
          `<meta property="og:image:height" content="${OG_H}" />`,
          `<meta name="twitter:card" content="summary_large_image" />`
        ].join('\n    ')
      : '',
    safeJsonLd
  ]
    .filter(Boolean)
    .join('\n    ');

  // Always pass replacer functions so '$' sequences in user text never expand.
  let html = template
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"[\s\S]*?\/>/, () => `<meta name="description" content="${safeDesc}" />`)
    .replace(/<meta\s+property="og:title"[\s\S]*?\/>/, () => `<meta property="og:title" content="${safeTitle}" />`)
    .replace(
      /<meta\s+property="og:description"[\s\S]*?\/>/,
      () => `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace('<!--OG_EXTRA-->', () => extra);

  if (meta.rootHtml) {
    html = html.replace('<div id="root"></div>', () => `<div id="root">${meta.rootHtml}</div>`);
  }
  return html;
}
