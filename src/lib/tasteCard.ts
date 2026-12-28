import { drawPainting, drawRule, loadImage, loadPainting, setLetterSpacing, wrapTitle } from './boardPoster';
import { cosine, SWIPE_TARGET_YES, type FeatureSpace, type SwipeScorer } from './taste';
import { topStyles } from './styles';
import { layoutTasteWall, MAX_TRIM } from './tasteWall';
import type { Painting } from './types';

export interface TasteProfile {
  paintings: Painting[]; // 6 of the user's own liked paintings (latest round first, sharp & spread out)
  swapCandidates: Painting[]; // Ordered swap cycle: initial 6, remaining latest-round likes by fit, then earlier likes by fit
  likedArtists: string[]; // Named artists from the card's paintings (fallback to all likes if none)
  styles: string[]; // Schools & styles of the card's paintings, e.g. "Danish Golden Age"
  eraLabel: string | null; // e.g. "Mostly 19th century", only shown when genuine
  totalLikes: number;
}

const ANONYMOUS_RE =
  /^(unknown|anonymous|unidentified|school of|workshop|follower of|imitator of|circle of|studio of|style of|tradition of|after |copy after|[a-z]+ india$|india|china|american )/i;

function extractYear(dateStr: string): number | null {
  const m = /\b(1[3-9]\d{2}|20[0-2]\d)\b/.exec(dateStr);
  if (m) return Number(m[1]);
  const cent = /\b(1[4-9])th\s+century\b/i.exec(dateStr);
  if (cent) return Number(cent[1]) * 100 - 50;
  return null;
}

function pickSpreadRows(
  rows: number[],
  space: FeatureSpace,
  scorer: SwipeScorer,
  limit: number,
  alreadyChosen: number[]
): number[] {
  const scored = rows.map((row, idx) => {
    const recency = rows.length > 1 ? idx / (rows.length - 1) : 1;
    return { row, score: scorer.scoreRow(row) + 0.08 * recency };
  });
  scored.sort((a, b) => b.score - a.score);

  const chosen = [...alreadyChosen];
  const added: number[] = [];
  const used = new Set<number>(alreadyChosen);

  while (chosen.length < limit) {
    let bestRow = -1;
    let bestVal = -Infinity;
    for (const item of scored) {
      if (used.has(item.row)) continue;
      let maxSim = 0;
      for (const prev of chosen) {
        maxSim = Math.max(maxSim, cosine(space, item.row, prev));
      }
      const val = item.score - 0.35 * maxSim;
      if (val > bestVal) {
        bestVal = val;
        bestRow = item.row;
      }
    }
    if (bestRow < 0) break;
    used.add(bestRow);
    chosen.push(bestRow);
    added.push(bestRow);
  }

  return added;
}

function computeEraLabel(paintings: Painting[], rows: number[]): string | null {
  const centuries = new Map<number, number>();
  let dated = 0;
  for (const row of rows) {
    const p = paintings[row];
    if (!p) continue;
    const year = extractYear(p.date);
    if (!year) continue;
    const century = Math.floor((year - 1) / 100) + 1;
    centuries.set(century, (centuries.get(century) ?? 0) + 1);
    dated += 1;
  }

  if (dated < 5) return null;
  const ranked = [...centuries.entries()].sort((a, b) => b[1] - a[1]);
  const [topCent, topCount] = ranked[0];
  if (topCount / dated >= 0.5) {
    return `Mostly ${topCent}th century`;
  }
  if (ranked.length >= 2 && (topCount + ranked[1][1]) / dated >= 0.75) {
    const pair = [topCent, ranked[1][0]].sort((a, b) => a - b);
    return `${pair[0]}th & ${pair[1]}th century`;
  }
  return null;
}

// Extracts up to 4 named artists from the displayed paintings (or fallback pool if all are anonymous).
export function extractCardArtists(
  displayed: Painting[],
  fallback: Painting[] = [],
  scorer?: SwipeScorer
): string[] {
  const collect = (list: Painting[]) => {
    const stats = new Map<string, { count: number; scoreSum: number; firstIdx: number }>();
    list.forEach((p, idx) => {
      const artist = p.artist?.trim();
      if (!artist || ANONYMOUS_RE.test(artist)) return;
      const prev = stats.get(artist) ?? { count: 0, scoreSum: 0, firstIdx: idx };
      prev.count += 1;
      prev.scoreSum += scorer ? scorer.scoreRow(p.row) : 0;
      stats.set(artist, prev);
    });
    return [...stats.entries()]
      .sort((a, b) => {
        if (b[1].count !== a[1].count) return b[1].count - a[1].count;
        if (scorer) {
          const diff = b[1].scoreSum / b[1].count - a[1].scoreSum / a[1].count;
          if (Math.abs(diff) > 1e-6) return diff;
        }
        return a[1].firstIdx - b[1].firstIdx;
      })
      .slice(0, 4)
      .map(([name]) => name);
  };

  const primary = collect(displayed);
  return primary.length > 0 ? primary : collect(fallback);
}

// Swaps one slot on the Taste Card for the next unused liked painting in candidate priority order.
// Guarantees no duplicate tiles across slots and wraps cleanly back to earlier choices.
export function swapTasteCardTile(
  current: Painting[],
  candidates: Painting[],
  slotIndex: number
): Painting[] {
  if (slotIndex < 0 || slotIndex >= current.length) return current;
  if (candidates.length <= current.length) return current;

  const target = current[slotIndex];
  const otherFiles = new Set<string>();
  for (let i = 0; i < current.length; i += 1) {
    if (i !== slotIndex) otherFiles.add(current[i].file);
  }

  const currentPos = candidates.findIndex(p => p.file === target.file);
  const start = currentPos >= 0 ? currentPos : -1;

  for (let step = 1; step <= candidates.length; step += 1) {
    const candidate = candidates[(start + step) % candidates.length];
    if (candidate.file === target.file) continue;
    if (otherFiles.has(candidate.file)) continue;
    const next = current.slice();
    next[slotIndex] = candidate;
    return next;
  }

  return current;
}

export function buildTasteProfile(
  paintings: Painting[],
  space: FeatureSpace,
  scorer: SwipeScorer,
  likedRows: number[],
  roundSize = SWIPE_TARGET_YES
): TasteProfile {
  // Deduplicate while keeping the most recent chronological position of each liked painting.
  const uniqueRows: number[] = [];
  const seen = new Set<number>();
  for (let i = likedRows.length - 1; i >= 0; i -= 1) {
    const r = likedRows[i];
    if (!paintings[r] || seen.has(r)) continue;
    seen.add(r);
    uniqueRows.push(r);
  }
  uniqueRows.reverse();

  // Prioritize the latest round's likes for the initial 6 tiles so warm-up likes drop off
  // naturally after refining, while keeping earlier likes in the swap cycle.
  const latestStart = Math.max(0, uniqueRows.length - Math.max(1, roundSize));
  const latestRows = uniqueRows.slice(latestStart);
  const earlierRows = uniqueRows.slice(0, latestStart);

  const chosenRows = pickSpreadRows(latestRows, space, scorer, 6, []);
  if (chosenRows.length < 6 && earlierRows.length > 0) {
    chosenRows.push(...pickSpreadRows(earlierRows, space, scorer, 6, chosenRows));
  }

  const chosenSet = new Set(chosenRows);
  const remainingLatest = latestRows
    .filter(r => !chosenSet.has(r))
    .sort((a, b) => scorer.scoreRow(b) - scorer.scoreRow(a));
  const remainingEarlier = earlierRows
    .filter(r => !chosenSet.has(r))
    .sort((a, b) => scorer.scoreRow(b) - scorer.scoreRow(a));

  const featured = chosenRows.map(r => paintings[r]).filter(Boolean);
  const swapCandidates = [...chosenRows, ...remainingLatest, ...remainingEarlier]
    .map(r => paintings[r])
    .filter(Boolean);

  const likedArtists = extractCardArtists(featured, swapCandidates, scorer);
  const eraLabel = computeEraLabel(paintings, latestRows) ?? computeEraLabel(paintings, uniqueRows);

  return {
    paintings: featured,
    swapCandidates,
    likedArtists,
    styles: topStyles(featured),
    eraLabel,
    totalLikes: uniqueRows.length
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map(v => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

// Extracts 5 distinct museum pigment swatches from the user's liked paintings.
export async function extractPalette(urls: string[]): Promise<string[]> {
  const samples: [number, number, number][] = [];
  const canvas = document.createElement('canvas');
  canvas.width = 24;
  canvas.height = 24;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  for (const url of urls.slice(0, 6)) {
    try {
      const img = await loadImage(url);
      ctx.drawImage(img, 0, 0, 24, 24);
      const { data } = ctx.getImageData(2, 2, 20, 20);
      for (let i = 0; i < data.length; i += 16) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luma < 18 || luma > 242) continue;
        samples.push([r, g, b]);
      }
    } catch {
      // Ignore single image failure
    }
  }

  if (samples.length < 5) return ['#4b4f54', '#7a7568', '#9c8c72', '#5b6b73', '#2f353b'];

  const k = 5;
  const step = Math.max(1, Math.floor(samples.length / k));
  const centroids: [number, number, number][] = Array.from({ length: k }, (_, i) => [
    ...samples[Math.min(samples.length - 1, i * step)]
  ]);

  for (let iter = 0; iter < 8; iter += 1) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (const [r, g, b] of samples) {
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < k; c += 1) {
        const dr = r - centroids[c][0];
        const dg = g - centroids[c][1];
        const db = b - centroids[c][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
        }
      }
      sums[best][0] += r;
      sums[best][1] += g;
      sums[best][2] += b;
      sums[best][3] += 1;
    }
    for (let c = 0; c < k; c += 1) {
      if (sums[c][3] > 0) {
        centroids[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
      }
    }
  }

  centroids.sort((a, b) => 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2] - (0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2]));
  return centroids.map(([r, g, b]) => rgbToHex(r, g, b));
}

export type TasteCardFormat = 'story' | 'post';

// Renders a museum-catalog style Taste Card PNG:
// - 'story': 1080x1920 (9:16) full-screen for Instagram Stories, with top/bottom safe zones
// - 'post':  1080x1350 (4:5) portrait for Instagram Feed, X, Tumblr, and Reddit
export async function renderTasteCardPng(
  profile: TasteProfile,
  palette: string[],
  format: TasteCardFormat = 'story'
): Promise<Blob> {
  const isStory = format === 'story';
  const W = 1080;
  const H = isStory ? 1920 : 1350;
  const pad = 64;
  const innerW = W - pad * 2;
  const font = (weight: number, size: number) => `${weight} ${size}px "Sometype Mono", ui-monospace, monospace`;

  const names = [...profile.likedArtists, ...profile.styles, profile.eraLabel ?? ''].join(' ');
  const [images] = await Promise.all([
    Promise.all(profile.paintings.slice(0, 6).map(p => loadPainting(p.file))),
    // Ask for the exact faces and glyphs first: `ready` alone does not start a font download.
    Promise.all([
      document.fonts.load(font(500, 22), `${names} TESSARUM`),
      document.fonts.load(font(400, 20), 'tessarum.com/swipe')
    ])
      .then(() => document.fonts.ready)
      .catch(() => undefined) // Proceed with the fallback font
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#232326';
  ctx.fillRect(0, 0, W, H);

  const drawLabel = (text: string, x: number, y: number) => {
    ctx.fillStyle = '#a5a29b';
    ctx.font = font(500, isStory ? 17 : 15);
    setLetterSpacing(ctx, '3px');
    ctx.fillText(text, x, y);
    setLetterSpacing(ctx, '0px');
  };

  const topY = isStory ? 264 : 108;
  ctx.fillStyle = '#a5a29b';
  ctx.font = font(500, isStory ? 20 : 18);
  setLetterSpacing(ctx, '3px');
  ctx.fillText('MY TASTE IN PAINTING', pad, isStory ? 224 : 74);
  setLetterSpacing(ctx, '0px');

  // Artists, styles, and era hang in columns above the footer rule. Everything over them is
  // placed from the bottom up, so the paintings get all the height that is left.
  const ruleY = isStory ? 1668 : H - 94;
  const footY = isStory ? 1716 : H - 50;
  const factFont = font(500, isStory ? 22 : 20);
  const lineH = isStory ? 34 : 31;
  const colGap = 32;
  ctx.font = factFont;
  const eraW = profile.eraLabel ? Math.ceil(ctx.measureText(profile.eraLabel).width) : 0;
  const listsW = innerW - (eraW ? eraW + colGap : 0);
  const lists = [
    { label: 'ARTISTS', items: profile.likedArtists, share: 0.53 },
    { label: 'SCHOOLS & STYLES', items: profile.styles, share: 0.47 }
  ].filter(list => list.items.length > 0);
  // A long name runs onto a second, indented line, so it does not read as two names.
  const indent = ctx.measureText('  ').width;
  const wrap = (width: number) => (item: string) =>
    wrapTitle(ctx, item, width - indent, 2).map((line, i) => (i === 0 ? line : `  ${line}`));
  const columns = lists.map(({ label, items, share }) => {
    const width = lists.length > 1 ? (listsW - colGap) * share : listsW;
    return { label, width, lines: items.flatMap(wrap(width)) };
  });
  if (profile.eraLabel) columns.push({ label: 'ERA', width: eraW, lines: [profile.eraLabel] });

  let y = ruleY - 46;
  if (columns.length > 0) {
    const firstLineY = y - (Math.max(...columns.map(c => c.lines.length)) - 1) * lineH;
    const labelY = firstLineY - 38;
    let x = pad;
    for (const { label, width, lines } of columns) {
      drawLabel(label, x, labelY);
      ctx.fillStyle = '#edeae3';
      ctx.font = factFont;
      lines.forEach((line, i) => ctx.fillText(line, x, firstLineY + i * lineH));
      x += width + colGap;
    }
    y = labelY - 52;
  }

  const barH = 18;
  const barY = y - barH;
  const swatches = palette.length ? palette : ['#393b3f', '#605c52', '#897d69', '#5e6b70', '#a99e8a'];
  swatches.forEach((hex, idx) => {
    const left = pad + Math.round((idx * innerW) / swatches.length);
    const right = pad + Math.round(((idx + 1) * innerW) / swatches.length);
    ctx.fillStyle = hex;
    ctx.fillRect(left, barY, right - left, barH);
  });
  const paletteLabelY = barY - 18;
  drawLabel('COLOR PALETTE', pad, paletteLabelY);

  // Hang the paintings across the full width. They keep their own shape, bar a trim of a few
  // percent when that fills the space exactly.
  const hung = images.filter((img): img is HTMLImageElement => Boolean(img?.naturalWidth && img.naturalHeight));
  const spaceH = paletteLabelY - 50 - topY;
  const wall = layoutTasteWall(
    hung.map(img => img.naturalWidth / img.naturalHeight),
    innerW / spaceH,
    14 / innerW,
    { fixedSpace: true }
  );
  const wallH = Math.min(spaceH, (innerW / wall.aspect) * MAX_TRIM);
  const wallW = Math.min(innerW, wallH * wall.aspect * MAX_TRIM);
  const wallX = pad + (innerW - wallW) / 2;
  const wallY = topY + (spaceH - wallH) / 2;
  hung.forEach((img, i) => {
    const t = wall.tiles[i];
    const x = Math.round(wallX + t.x * wallW);
    const top = Math.round(wallY + t.y * wallH);
    const w = Math.round(wallX + (t.x + t.w) * wallW) - x;
    const h = Math.round(wallY + (t.y + t.h) * wallH) - top;
    drawPainting(ctx, img, { x, y: top, w, h }, 0);
  });

  drawRule(ctx, pad, W - pad, ruleY);

  ctx.fillStyle = '#edeae3';
  ctx.font = font(500, isStory ? 20 : 18);
  setLetterSpacing(ctx, '3px');
  ctx.fillText('TESSARUM', pad, footY);

  ctx.fillStyle = '#a5a29b';
  ctx.textAlign = 'right';
  ctx.font = font(400, isStory ? 20 : 18);
  setLetterSpacing(ctx, '0.5px');
  ctx.fillText('tessarum.com/swipe', W - pad, footY);
  setLetterSpacing(ctx, '0px');

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not export image.'))), 'image/png');
  });
}
