import { useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { layoutTasteWall } from '../lib/tasteWall';
import type { Painting } from '../lib/types';

const PHONE_QUERY = '(max-width: 720px)';

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

interface TasteMosaicProps {
  paintings: Painting[];
  renderTile: (painting: Painting, slotIdx: number, style: CSSProperties) => ReactNode;
}

// Hangs the Taste Card paintings uncropped, as one solid block.
export function TasteMosaic({ paintings, renderTile }: TasteMosaicProps) {
  const isPhone = useSyncExternalStore(subscribe, () => window.matchMedia(PHONE_QUERY).matches);
  const wall = useMemo(() => {
    const aspects = paintings.map(p => (p.width > 0 && p.height > 0 ? p.width / p.height : 0.8));
    return isPhone
      ? layoutTasteWall(aspects, 0.8, 0.024)
      : layoutTasteWall(aspects, 1.3, 0.014, { evenness: 0.35 });
  }, [paintings, isPhone]);

  return (
    <div className="taste-card__mosaic" style={{ aspectRatio: wall.aspect }}>
      {paintings.map((p, i) => {
        const { x, y, w, h } = wall.tiles[i];
        return renderTile(p, i, {
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          width: `${w * 100}%`,
          height: `${h * 100}%`
        });
      })}
    </div>
  );
}
