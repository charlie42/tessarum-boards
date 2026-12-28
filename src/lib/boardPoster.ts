export type BoardPosterFormat = 'portrait' | 'landscape';

export interface BoardPosterOptions {
  title: string;
  subtitle: string;
  files: string[]; // Board order. The first nine that load are hung on the poster.
  format: BoardPosterFormat;
}

export const BOARD_POSTER_SIZES: Record<BoardPosterFormat, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1350 },
  landscape: { width: 1600, height: 900 }
};

const MAX_PAINTINGS = 9;
const FONT = '"Sometype Mono", ui-monospace, monospace';
const GROUND = '#232326';
const INK = '#edeae3';
const MUTED = '#a5a29b';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Splits the paintings into rows, keeping their order, and finds the split that fills
// width x height with the least cropping and the most even tile sizes. Every tile keeps its own
// proportions to within `maxCrop`. Past that the whole block shrinks and centres in the space,
// so there is never a gap inside the mosaic.
function bestRows(aspects: number[], width: number, height: number, gap: number, maxCrop: number) {
  const n = aspects.length;
  let best: { cost: number; rects: Rect[] } = { cost: Infinity, rects: [] };

  for (let mask = 0; mask < 1 << (n - 1); mask += 1) {
    const rows: number[][] = [[aspects[0]]];
    for (let i = 1; i < n; i += 1) {
      if (mask & (1 << (i - 1))) rows.push([aspects[i]]);
      else rows[rows.length - 1].push(aspects[i]);
    }

    const available = height - gap * (rows.length - 1);
    if (available <= 0) continue;
    const sums = rows.map(row => row.reduce((a, b) => a + b, 0));
    const perWidth = sums.reduce((acc, sum) => acc + 1 / sum, 0);
    const gapLoss = rows.reduce((acc, row, r) => acc + (gap * (row.length - 1)) / sums[r], 0);
    const fullHeight = width * perWidth - gapLoss;
    if (fullHeight <= 0) continue;

    let blockW = width;
    let stretch = Math.min(maxCrop, available / fullHeight);
    if (stretch < 1 / maxCrop) {
      stretch = 1 / maxCrop;
      blockW = (available * maxCrop + gapLoss) / perWidth;
    }

    const rects: Rect[] = [];
    let y = 0;
    let valid = true;
    rows.forEach((row, r) => {
      const naturalH = (blockW - gap * (row.length - 1)) / sums[r];
      if (naturalH <= 0) valid = false;
      let x = 0;
      for (const aspect of row) {
        rects.push({ x, y, w: naturalH * aspect, h: naturalH * stretch });
        x += naturalH * aspect + gap;
      }
      y += naturalH * stretch + gap;
    });
    if (!valid) continue;

    const blockH = y - gap;
    const logAreas = rects.map(t => Math.log(t.w * t.h));
    const mean = logAreas.reduce((a, b) => a + b, 0) / n;
    const spread = Math.sqrt(logAreas.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
    const unused = 1 - (blockW * blockH) / (width * height);
    const cost = Math.abs(Math.log(stretch)) + unused * 2.2 + spread * 0.7;
    if (cost < best.cost) {
      const dx = (width - blockW) / 2;
      const dy = (height - blockH) / 2;
      best = { cost, rects: rects.map(t => ({ ...t, x: t.x + dx, y: t.y + dy })) };
    }
  }
  return best;
}

// Lays out 1 to 9 paintings inside `area`, as rows or as columns, whichever suits their shapes.
export function layoutMosaic(aspects: number[], area: Rect, gap: number): Rect[] {
  if (aspects.length === 0) return [];
  const maxCrop = aspects.length === 1 ? 1 : 1.3;
  const rows = bestRows(aspects, area.w, area.h, gap, maxCrop);
  const cols = bestRows(aspects.map(a => 1 / a), area.h, area.w, gap, maxCrop);
  const rects = rows.cost <= cols.cost ? rows.rects : cols.rects.map(({ x, y, w, h }) => ({ x: y, y: x, w: h, h: w }));

  return rects.map(r => {
    const x = Math.round(area.x + r.x);
    const y = Math.round(area.y + r.y);
    return { x, y, w: Math.round(area.x + r.x + r.w) - x, h: Math.round(area.y + r.y + r.h) - y };
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function loadPainting(file: string): Promise<HTMLImageElement | null> {
  const name = encodeURIComponent(file);
  try {
    return await loadImage(`/images/swipe/${name}`);
  } catch {
    return loadImage(`/images/swipe-wall/${name}`).catch(() => null);
  }
}

// Loads paintings in board order, moving on to later ones if some are missing.
async function loadPaintings(files: string[]): Promise<HTMLImageElement[]> {
  const images: HTMLImageElement[] = [];
  for (let i = 0; i < files.length && images.length < MAX_PAINTINGS; ) {
    const batch = files.slice(i, i + MAX_PAINTINGS - images.length);
    i += batch.length;
    const loaded = await Promise.all(batch.map(loadPainting));
    images.push(...loaded.filter((img): img is HTMLImageElement => Boolean(img?.naturalWidth && img.naturalHeight)));
  }
  return images;
}

export function setLetterSpacing(ctx: CanvasRenderingContext2D, value: string) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = value;
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && ctx.measureText(`${chars.join('').trimEnd()}…`).width > maxWidth) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

export function wrapTitle(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  while (words.length > 0 && lines.length < maxLines - 1) {
    let line = words.shift()!;
    while (words.length > 0 && ctx.measureText(`${line} ${words[0]}`).width <= maxWidth) line += ` ${words.shift()}`;
    lines.push(line);
  }
  if (words.length > 0) lines.push(words.join(' '));
  return lines.map(line => ellipsize(ctx, line, maxWidth));
}

export function drawRule(ctx: CanvasRenderingContext2D, x1: number, x2: number, y: number) {
  ctx.strokeStyle = 'rgba(237, 234, 227, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y + 0.5);
  ctx.lineTo(x2, y + 0.5);
  ctx.stroke();
}

export function drawPainting(ctx: CanvasRenderingContext2D, img: HTMLImageElement, rect: Rect, frameOffset: number) {
  const { x, y, w, h } = rect;
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
  ctx.strokeStyle = 'rgba(237, 234, 227, 0.14)';
  ctx.lineWidth = 1;
  const o = frameOffset;
  ctx.strokeRect(x - o + 0.5, y - o + 0.5, w + o * 2 - 1, h + o * 2 - 1);
}

// Renders a board as a gallery poster PNG:
// - 'portrait':  1080x1350 (4:5) for Instagram, Threads, Pinterest, and Tumblr
// - 'landscape': 1600x900 (16:9) for X, Reddit, and Bluesky
export async function renderBoardPosterPng({ title, subtitle, files, format }: BoardPosterOptions): Promise<Blob> {
  const isPortrait = format === 'portrait';
  const { width: W, height: H } = BOARD_POSTER_SIZES[format];

  const [images] = await Promise.all([
    loadPaintings(files),
    // Ask for the exact faces and glyphs first: `ready` alone does not start a font download.
    Promise.all([
      document.fonts.load(`500 40px ${FONT}`, `${title} TESSARUM`),
      document.fonts.load(`400 20px ${FONT}`, `${subtitle} tessarum.com/boards`)
    ])
      .then(() => document.fonts.ready)
      .catch(() => undefined) // Proceed with the fallback font
  ]);
  if (images.length === 0) throw new Error('Could not load the paintings on this board.');

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not draw the poster in this browser.');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, W, H);

  const pad = isPortrait ? 64 : 56;
  const innerW = W - pad * 2;
  const titleFont = `500 ${isPortrait ? 38 : 34}px ${FONT}`;
  const subFont = `400 ${isPortrait ? 21 : 20}px ${FONT}`;
  const markFont = `500 18px ${FONT}`;
  const linkFont = `400 18px ${FONT}`;
  let artBottom: number;

  ctx.font = titleFont;
  if (isPortrait) {
    // Title block sits under the art, with the same ruled footer as the Taste Card.
    const ruleY = H - 100;
    const lines = wrapTitle(ctx, title, innerW, 2);
    const subY = ruleY - 40;
    const lineH = 50;
    const firstY = subY - 44 - (lines.length - 1) * lineH;
    ctx.fillStyle = INK;
    lines.forEach((line, i) => ctx.fillText(line, pad, firstY + i * lineH));
    ctx.fillStyle = MUTED;
    ctx.font = subFont;
    ctx.fillText(ellipsize(ctx, subtitle, innerW), pad, subY);
    drawRule(ctx, pad, W - pad, ruleY);
    artBottom = firstY - 38 - 34;

    ctx.fillStyle = INK;
    ctx.font = markFont;
    setLetterSpacing(ctx, '3px');
    ctx.fillText('TESSARUM', pad, H - 54);
  } else {
    // Wide format keeps everything in one caption band so the art gets the height.
    const ruleY = H - 142;
    const textW = innerW - 280;
    ctx.fillStyle = INK;
    ctx.fillText(ellipsize(ctx, title, textW), pad, H - 86);
    ctx.fillStyle = MUTED;
    ctx.font = subFont;
    ctx.fillText(ellipsize(ctx, subtitle, textW), pad, H - 50);
    drawRule(ctx, pad, W - pad, ruleY);
    artBottom = ruleY - 32;

    ctx.fillStyle = INK;
    ctx.font = markFont;
    setLetterSpacing(ctx, '3px');
    ctx.textAlign = 'right';
    ctx.fillText('TESSARUM', W - pad + 3, H - 86); // +3 cancels the trailing letter-spacing
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = MUTED;
  ctx.font = linkFont;
  setLetterSpacing(ctx, '0px');
  ctx.fillText('tessarum.com/boards', W - pad, H - (isPortrait ? 54 : 50));

  // A single painting hangs uncropped inside an offset frame, so leave room for that frame.
  const frameOffset = images.length === 1 ? 14 : 0;
  const area = {
    x: pad + frameOffset,
    y: pad + frameOffset,
    w: innerW - frameOffset * 2,
    h: artBottom - pad - frameOffset * 2
  };
  const rects = layoutMosaic(
    images.map(img => img.naturalWidth / img.naturalHeight),
    area,
    14
  );
  images.forEach((img, i) => drawPainting(ctx, img, rects[i], frameOffset));

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not export the poster.'))), 'image/png');
  });
}
