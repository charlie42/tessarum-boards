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

// Count by code point so a cut never lands inside an emoji or other surrogate pair.
const truncate = (s: string, max: number) => {
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : s;
};

// DejaVu Sans Mono comes from fonts-dejavu-core in the Docker image.
const FONT = 'DejaVu Sans Mono, ui-monospace, Menlo, monospace';
const CHAR_W = 0.602; // Advance width of one DejaVu Sans Mono character, in em
const INK = '#edeae3';
const MUTED = '#a5a29b';
const HAIRLINE = 'rgba(237,234,227,0.14)';
const SIDE = 48;
const FOOTER_H = 128;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TextStyle {
  size: number;
  fill?: string;
  spacing?: number;
  anchor?: 'start' | 'middle' | 'end';
}

const fitChars = (width: number, size: number, spacing = 0) => Math.floor(width / (size * CHAR_W + spacing));

const textEl = (x: number, y: number, value: string, { size, fill = INK, spacing = 0, anchor = 'start' }: TextStyle) =>
  `<text x="${x}" y="${y}" fill="${fill}" font-family="${FONT}" font-size="${size}" letter-spacing="${spacing}" text-anchor="${anchor}">${escapeXml(value)}</text>`;

const ruleEl = (x1: number, x2: number, y: number) =>
  `<line x1="${x1}" y1="${y + 0.5}" x2="${x2}" y2="${y + 0.5}" stroke="${HAIRLINE}" stroke-width="1"/>`;

// A hairline drawn `offset` px outside the box, or on its inner edge when offset is 0.
const frameEl = ({ x, y, w, h }: Box, offset = 0) =>
  `<rect x="${x - offset + 0.5}" y="${y - offset + 0.5}" width="${w + offset * 2 - 1}" height="${h + offset * 2 - 1}" fill="none" stroke="${HAIRLINE}" stroke-width="1"/>`;

function wrapText(value: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || Array.from(candidate).length <= maxChars) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines.map(l => truncate(l, maxChars));
  const kept = lines.slice(0, maxLines - 1);
  kept.push(lines.slice(maxLines - 1).join(' '));
  return kept.map(l => truncate(l, maxChars));
}

interface Work {
  path: string;
  aspect: number;
}

// Reads the first `limit` usable paintings, skipping files that are missing or unreadable.
async function loadWorks(wallDir: string, files: string[], limit: number): Promise<Work[]> {
  const works: Work[] = [];
  for (const file of files) {
    if (works.length >= limit) break;
    const full = path.join(wallDir, file);
    if (!fs.existsSync(full)) continue;
    try {
      const { width, height } = await sharp(full).metadata();
      if (width && height) works.push({ path: full, aspect: width / height });
    } catch {
      // Skip an unreadable image and keep composing with the rest
    }
  }
  return works;
}

async function hang(work: Work, box: Box): Promise<sharp.OverlayOptions> {
  const input = await sharp(work.path).resize(box.w, box.h, { fit: 'cover', position: 'attention' }).toBuffer();
  return { input, left: box.x, top: box.y };
}

// One row across `area`, each painting as wide as its own proportions ask for, so crops stay light.
function stripBoxes(works: Work[], area: Box, gap: number): Box[] {
  const aspects = works.map(w => Math.max(0.35, Math.min(2.8, w.aspect)));
  const total = aspects.reduce((sum, a) => sum + a, 0);
  const usable = area.w - gap * (works.length - 1);
  let x = area.x;
  return aspects.map((aspect, i) => {
    const remainingSlots = aspects.length - 1 - i;
    const maxAllowed = area.x + area.w - x - remainingSlots * (gap + 1);
    const rawW = i === aspects.length - 1 ? area.x + area.w - x : Math.round((usable * aspect) / total);
    const w = Math.max(1, Math.min(maxAllowed, rawW));
    const box = { x, y: area.y, w, h: area.h };
    x += w + gap;
    return box;
  });
}

function compose(art: sharp.OverlayOptions[], svgBody: string): Promise<Buffer> {
  const overlay = Buffer.from(
    `<svg width="${OG_W}" height="${OG_H}" xmlns="http://www.w3.org/2000/svg">${svgBody}</svg>`
  );
  return sharp({
    create: { width: OG_W, height: OG_H, channels: 4, background: BG }
  })
    .composite([...art, { input: overlay, left: 0, top: 0 }])
    .jpeg({ quality: 88, progressive: true, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

function footerSvg(title: string, subtitle: string): string {
  const top = OG_H - FOOTER_H;
  const mark = 'TESSARUM BOARDS';
  const width = OG_W - SIDE * 2;
  const markWidth = mark.length * (16 * CHAR_W + 2);
  return [
    ruleEl(SIDE, OG_W - SIDE, top),
    textEl(SIDE, top + 54, truncate(title, fitChars(width, 30)), { size: 30 }),
    textEl(SIDE, top + 92, truncate(subtitle, fitChars(width - markWidth - 32, 18)), { size: 18, fill: MUTED }),
    textEl(OG_W - SIDE, top + 92, mark, { size: 16, fill: MUTED, spacing: 2, anchor: 'end' })
  ].join('');
}

// Typographic exhibition card for boards and pages that have no paintings to show.
function titleCardSvg(eyebrow: string, title: string, subtitle: string): string {
  const cx = OG_W / 2;
  const lines = wrapText(title, fitChars(920, 46), 2);
  const lineHeight = 60;
  const blockHeight = 52 + lines.length * lineHeight + 66;
  const top = Math.round((OG_H - blockHeight) / 2);
  const ruleY = top + 52 + lines.length * lineHeight + 12;
  return [
    frameEl({ x: SIDE, y: SIDE, w: OG_W - SIDE * 2, h: OG_H - SIDE * 2 }),
    textEl(cx, top + 14, truncate(eyebrow.toUpperCase(), fitChars(920, 16, 3)), {
      size: 16,
      fill: MUTED,
      spacing: 3,
      anchor: 'middle'
    }),
    ...lines.map((line, i) => textEl(cx, top + 52 + 42 + i * lineHeight, line, { size: 46, anchor: 'middle' })),
    ruleEl(cx - 28, cx + 28, ruleY),
    textEl(cx, ruleY + 46, truncate(subtitle, fitChars(980, 19)), { size: 19, fill: MUTED, anchor: 'middle' })
  ].join('');
}

export async function renderBoardOg(
  wallDir: string,
  files: string[],
  title: string,
  subtitle: string
): Promise<Buffer> {
  const works = await loadWorks(wallDir, files, 3);
  if (works.length === 0) return compose([], titleCardSvg('Tessarum Boards', title, subtitle));
  if (works.length === 1) return renderPaintingOg(works[0].path, title, subtitle);

  const boxes = stripBoxes(works, { x: SIDE, y: 36, w: OG_W - SIDE * 2, h: OG_H - FOOTER_H - 60 }, 16);
  const art = await Promise.all(works.map((work, i) => hang(work, boxes[i])));
  return compose(art, boxes.map(b => frameEl(b)).join('') + footerSvg(title, subtitle));
}

export async function renderPaintingOg(
  imagePath: string,
  title: string,
  subtitle: string
): Promise<Buffer> {
  const topPad = 34;
  const artHeight = OG_H - FOOTER_H - topPad * 2;
  const art: sharp.OverlayOptions[] = [];
  let frame = '';

  if (fs.existsSync(imagePath)) {
    const { data, info } = await sharp(imagePath)
      .resize(OG_W - SIDE * 2, artHeight, { fit: 'inside', withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
    const box = {
      x: Math.floor((OG_W - info.width) / 2),
      y: topPad + Math.floor((artHeight - info.height) / 2),
      w: info.width,
      h: info.height
    };
    art.push({ input: data, left: box.x, top: box.y });
    frame = frameEl(box, 8);
  }

  return compose(art, frame + footerSvg(title, subtitle));
}

// Gallery wall for the site's own pages (Explore, Taste Test, About, empty profiles).
// Considers the first 12 usable files and hangs the four whose proportions suit the strip best.
export async function renderSiteOg(
  wallDir: string,
  files: string[],
  title: string,
  subtitle: string,
  eyebrow?: string
): Promise<Buffer> {
  const mark = 'TESSARUM BOARDS';
  const pool = await loadWorks(wallDir, files, 12);
  if (pool.length === 0) return compose([], titleCardSvg(eyebrow || mark, title, subtitle));

  const IDEAL_ASPECT = 0.72;
  const distance = (w: Work) => Math.abs(Math.log(w.aspect / IDEAL_ASPECT));
  const chosen = new Set([...pool].sort((a, b) => distance(a) - distance(b)).slice(0, 4));
  const works = pool.filter(w => chosen.has(w));

  const offset = 8;
  const footerTop = 474;
  const area = { x: SIDE + offset, y: 44, w: OG_W - (SIDE + offset) * 2, h: footerTop - 44 - 36 };
  const boxes = stripBoxes(works, area, 36);
  const art = await Promise.all(works.map((work, i) => hang(work, boxes[i])));

  const width = OG_W - SIDE * 2;
  const lead = (eyebrow || mark).toUpperCase();
  const small = { size: 15, fill: MUTED, spacing: 2.5 };
  const body = [
    ...boxes.map(b => frameEl(b, offset)),
    ruleEl(SIDE, OG_W - SIDE, footerTop),
    textEl(SIDE, footerTop + 38, truncate(lead, fitChars(width - 240, small.size, small.spacing)), small),
    lead === mark ? '' : textEl(OG_W - SIDE, footerTop + 38, mark, { ...small, anchor: 'end' }),
    textEl(SIDE, footerTop + 84, truncate(title, fitChars(width, 34)), { size: 34 }),
    textEl(SIDE, footerTop + 118, truncate(subtitle, fitChars(width, 18)), { size: 18, fill: MUTED })
  ].join('');
  return compose(art, body);
}

const FALLBACK_PALETTE = ['#2f353b', '#4b4f54', '#5b6b73', '#7a7568', '#9c8c72'];

type Rgb = [number, number, number];
const luma = ([r, g, b]: Rgb) => 0.299 * r + 0.587 * g + 0.114 * b;

// Five pigments, dark to light. Same sampling and k-means as extractPalette in src/lib/tasteCard.ts,
// so the link preview shows close to the same colours as the page it opens.
async function extractPigments(works: Work[]): Promise<string[]> {
  const samples: Rgb[] = [];
  for (const work of works) {
    try {
      const { data, info } = await sharp(work.path)
        .resize(24, 24, { fit: 'fill' })
        .extract({ left: 2, top: 2, width: 20, height: 20 })
        .toColourspace('srgb')
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const step = info.channels * 4;
      for (let i = 0; i + info.channels <= data.length; i += step) {
        const rgb: Rgb =
          info.channels >= 3 ? [data[i], data[i + 1], data[i + 2]] : [data[i], data[i], data[i]];
        const l = luma(rgb);
        if (l >= 18 && l <= 242) samples.push(rgb);
      }
    } catch {
      // Skip an unreadable image and sample the rest
    }
  }

  const k = 5;
  if (samples.length < k) return FALLBACK_PALETTE;

  const stride = Math.max(1, Math.floor(samples.length / k));
  const centroids = Array.from({ length: k }, (_, i): Rgb => [...samples[Math.min(samples.length - 1, i * stride)]]);
  for (let iter = 0; iter < 8; iter += 1) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (const rgb of samples) {
      let best = 0;
      let bestDist = Infinity;
      centroids.forEach((c, idx) => {
        const dist = (rgb[0] - c[0]) ** 2 + (rgb[1] - c[1]) ** 2 + (rgb[2] - c[2]) ** 2;
        if (dist < bestDist) {
          bestDist = dist;
          best = idx;
        }
      });
      sums[best][0] += rgb[0];
      sums[best][1] += rgb[1];
      sums[best][2] += rgb[2];
      sums[best][3] += 1;
    }
    sums.forEach(([r, g, b, n], idx) => {
      if (n > 0) centroids[idx] = [r / n, g / n, b / n];
    });
  }

  return centroids
    .sort((a, b) => luma(a) - luma(b))
    .map(rgb => `#${rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`);
}

const TASTE_ROWS: Record<number, number[]> = { 1: [1], 2: [2], 3: [3], 4: [2, 2], 5: [2, 3], 6: [3, 3] };

// Shared Taste Card: up to six paintings on the left, a wall label with their pigments on the right.
export async function renderTasteCardOg(
  wallDir: string,
  files: string[],
  title: string,
  subtitle: string,
  eraLabel?: string | null
): Promise<Buffer> {
  const works = await loadWorks(wallDir, files, 6);
  if (works.length === 0) return compose([], titleCardSvg('Tessarum', title, eraLabel || subtitle));

  const gallery = { x: SIDE, y: SIDE, w: 736, h: OG_H - SIDE * 2 };
  const gap = 12;
  const rows = TASTE_ROWS[works.length];
  const rowH = Math.floor((gallery.h - gap * (rows.length - 1)) / rows.length);
  const boxes = rows.flatMap((count, r) => {
    const w = Math.floor((gallery.w - gap * (count - 1)) / count);
    return Array.from({ length: count }, (_, c) => ({
      x: gallery.x + c * (w + gap),
      y: gallery.y + r * (rowH + gap),
      w,
      h: rowH
    }));
  });
  const [art, palette] = await Promise.all([
    Promise.all(works.map((work, i) => hang(work, boxes[i]))),
    extractPigments(works)
  ]);

  const x = gallery.x + gallery.w + 44;
  const width = OG_W - SIDE - x;
  const bottom = gallery.y + gallery.h;
  const parts = boxes.map(b => frameEl(b));

  // "@handle · Taste in painting" reads as a label line above the title.
  const [first, ...rest] = title.split(' · ');
  const heading = rest.length ? rest.join(' · ') : title;
  let y = gallery.y + 16;
  if (rest.length) {
    parts.push(textEl(x, y, truncate(first, fitChars(width, 18)), { size: 18, fill: MUTED }));
    y += 46;
  } else {
    y += 12;
  }
  for (const line of wrapText(heading, fitChars(width, 30), 3)) {
    parts.push(textEl(x, y, line, { size: 30 }));
    y += 40;
  }

  const swatchW = width / palette.length;
  palette.forEach((hex, i) => {
    const left = Math.round(i * swatchW);
    parts.push(`<rect x="${x + left}" y="${y}" width="${Math.round((i + 1) * swatchW) - left}" height="24" fill="${hex}"/>`);
  });
  y += 70;

  const lineChars = fitChars(width, 19);
  const names = subtitle === eraLabel ? [] : subtitle.split(' · ').slice(0, 4);
  for (const line of names.flatMap(name => wrapText(name, lineChars, 2)).slice(0, 6)) {
    parts.push(textEl(x, y, line, { size: 19 }));
    y += 32;
  }
  if (eraLabel) {
    parts.push(textEl(x, y + (names.length ? 12 : 0), truncate(eraLabel, fitChars(width, 17)), { size: 17, fill: MUTED }));
  }

  parts.push(
    ruleEl(x, x + width, bottom - 40),
    textEl(x, bottom - 2, 'TESSARUM · tessarum.com/swipe', { size: 16, fill: MUTED })
  );
  return compose(art, parts.join(''));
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
          `<meta name="twitter:card" content="summary_large_image" />`,
          `<meta name="twitter:image" content="${escapeAttr(meta.image)}" />`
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
