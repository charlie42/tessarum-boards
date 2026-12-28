export interface TasteWall {
  aspect: number; // Width / height of the whole wall
  tiles: { x: number; y: number; w: number; h: number }[]; // Input order, as fractions of the wall
}

// How far a wall may be stretched or squeezed to fill a fixed space exactly.
export const MAX_TRIM = 1.06;

// A block of paintings hung side by side or stacked. Gaps have a fixed size, so the width of a
// block follows its height as `width = a * height + b`.
interface Block {
  a: number;
  b: number;
  dir: Dir;
  parts: Block[]; // Empty for a single painting
}
type Dir = 'row' | 'column';

function join(dir: Dir, parts: Block[], gap: number): Block {
  const gaps = gap * (parts.length - 1);
  if (dir === 'row') {
    return { a: parts.reduce((s, p) => s + p.a, 0), b: parts.reduce((s, p) => s + p.b, gaps), dir, parts };
  }
  const a = 1 / parts.reduce((s, p) => s + 1 / p.a, 0);
  return { a, b: a * (parts.reduce((s, p) => s + p.b / p.a, 0) - gaps), dir, parts };
}

// Every way to hang the paintings as rows and columns nested in each other, keeping their order.
function allBlocks(aspects: number[], gap: number): Block[] {
  const part = (parent: Dir, from: number, to: number): Block[] =>
    to - from === 1
      ? [{ a: aspects[from], b: 0, dir: parent, parts: [] }]
      : split(parent === 'row' ? 'column' : 'row', from, to).map(parts =>
          join(parent === 'row' ? 'column' : 'row', parts, gap)
        );
  // All sequences of two or more parts that cover from..to.
  const split = (dir: Dir, from: number, to: number): Block[][] => {
    const out: Block[][] = [];
    for (let mid = from + 1; mid < to; mid += 1) {
      const tails = [...part(dir, mid, to).map(p => [p]), ...split(dir, mid, to)];
      for (const head of part(dir, from, mid)) for (const tail of tails) out.push([head, ...tail]);
    }
    return out;
  };
  return aspects.length === 1 ? part('row', 0, 1) : [...part('row', 0, aspects.length), ...part('column', 0, aspects.length)];
}

function place(block: Block, x: number, y: number, w: number, h: number, gap: number, out: TasteWall['tiles']) {
  if (block.parts.length === 0) {
    out.push({ x, y, w, h });
    return;
  }
  for (const p of block.parts) {
    if (block.dir === 'row') {
      const partW = p.a * h + p.b;
      place(p, x, y, partW, h, gap, out);
      x += partW + gap;
    } else {
      const partH = (w - p.b) / p.a;
      place(p, x, y, w, partH, gap, out);
      y += partH + gap;
    }
  }
}

// Counts gaps that nearly line up across the wall but miss, which looks like a mistake. Edges that
// meet exactly, or are clearly apart, are fine.
export function countNearMisses(tiles: TasteWall['tiles'], gap: number): number {
  const count = (edges: number[]) =>
    edges
      .sort((p, q) => p - q)
      .filter((e, i) => i > 0 && e - edges[i - 1] > gap * 0.1 && e - edges[i - 1] < gap * 3).length;
  return count(tiles.map(t => t.x)) + count(tiles.map(t => t.y));
}

interface WallOptions {
  fixedSpace?: boolean; // The shape matters much more, and walls too tall for the space are a last resort
  evenness?: number; // Lower lets some paintings hang larger than others
}

// Hangs the Taste Card paintings as one solid block without cropping any of them. Picks the
// arrangement closest to `targetAspect`, without tiny paintings or gaps that nearly line up.
// `gap` is a fraction of the wall's width.
export function layoutTasteWall(
  aspects: number[],
  targetAspect: number,
  gap: number,
  { fixedSpace = false, evenness = 0.7 }: WallOptions = {}
): TasteWall {
  let best: TasteWall = { aspect: targetAspect, tiles: [] };
  if (aspects.length === 0) return best;
  let bestCost = Infinity;

  for (const block of allBlocks(aspects, gap)) {
    const height = (1 - block.b) / block.a;
    if (!(height > 0)) continue;
    const tiles: TasteWall['tiles'] = [];
    place(block, 0, 0, 1, height, gap, tiles);
    if (tiles.some(t => t.w <= 0 || t.h <= 0)) continue;

    const logAreas = tiles.map(t => Math.log(t.w * t.h));
    const mean = logAreas.reduce((s, v) => s + v, 0) / tiles.length;
    const spread = Math.sqrt(logAreas.reduce((s, v) => s + (v - mean) ** 2, 0) / tiles.length);
    const off = Math.log(1 / height / targetAspect);
    const tooTall = fixedSpace && off < -Math.log(MAX_TRIM) ? 1 : 0;
    const cost = Math.abs(off) * (fixedSpace ? 4 : 1) + spread * evenness + tooTall + countNearMisses(tiles, gap) * 0.25;
    if (cost < bestCost) {
      bestCost = cost;
      best = { aspect: 1 / height, tiles: tiles.map(t => ({ x: t.x, y: t.y / height, w: t.w, h: t.h / height })) };
    }
  }
  return best;
}
