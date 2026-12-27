import { useEffect, useMemo, useRef, useState } from 'react';
import type { Painting } from '../lib/types';

export interface WallEntry {
  painting: Painting;
  seedRow?: number | null;
}

interface MasonryWallProps {
  entries: WallEntry[];
  hasMore?: boolean;
  onLoadMore?: () => void;
  renderCard: (entry: WallEntry) => React.ReactNode;
}

function columnCountFor(width: number): number {
  if (width < 700) return 2;
  if (width < 1100) return 3;
  return 4;
}

export function MasonryWall({ entries, hasMore = false, onLoadMore, renderCard }: MasonryWallProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [cols, setCols] = useState(() => (typeof window !== 'undefined' ? columnCountFor(window.innerWidth) : 4));
  const [compact, setCompact] = useState(() => (typeof window !== 'undefined' ? window.innerWidth <= 720 : false));

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setCols(columnCountFor(el.clientWidth));
      setCompact(window.innerWidth <= 720);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!hasMore || !onLoadMore || !sentinelRef.current) return;
    const io = new IntersectionObserver(
      items => {
        if (items.some(i => i.isIntersecting)) onLoadMore();
      },
      { rootMargin: '0px 0px 1400px 0px' }
    );
    io.observe(sentinelRef.current);
    return () => io.disconnect();
  }, [hasMore, onLoadMore, entries.length]);

  const columns = useMemo(() => {
    const buckets: WallEntry[][] = Array.from({ length: cols }, () => []);
    const heights = new Array<number>(cols).fill(0);
    for (const entry of entries) {
      let shortest = 0;
      for (let i = 1; i < cols; i += 1) {
        if (heights[i] < heights[shortest] - 0.01) shortest = i;
      }
      buckets[shortest].push(entry);
      const ratio = entry.painting.width > 0 ? entry.painting.height / entry.painting.width : 1.25;
      heights[shortest] += ratio + (compact ? 0.09 : 0.19);
    }
    return buckets;
  }, [entries, cols, compact]);

  return (
    <div ref={hostRef}>
      <div className="wall">
        {columns.map((col, colIdx) => (
          <div className="wall__col" key={colIdx}>
            {col.map(entry => (
              <div key={entry.painting.file}>{renderCard(entry)}</div>
            ))}
          </div>
        ))}
      </div>
      {hasMore && <div ref={sentinelRef} className="wall__sentinel" />}
    </div>
  );
}
