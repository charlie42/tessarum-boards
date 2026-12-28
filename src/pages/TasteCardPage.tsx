import { ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { TasteCardDetails } from '../components/TasteCardDetails';
import { TasteMosaic } from '../components/TasteMosaic';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { extractPalette } from '../lib/tasteCard';
import { topStyles } from '../lib/styles';
import type { SharedTasteCard } from '../lib/types';

export function TasteCardPage() {
  const { code } = useParams();
  const { byFile } = useApp();
  const [card, setCard] = useState<SharedTasteCard | null>(null);
  const [palette, setPalette] = useState<string[]>([]);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let alive = true;
    setNotFound(false);
    setCard(null);
    setPalette([]);
    if (!code) return;
    void api
      .getTasteCard(code)
      .then(data => {
        if (!alive) return;
        setCard(data);
        void extractPalette(data.files.map(f => `/images/swipe-wall/${f}`)).then(colors => {
          if (alive) setPalette(colors);
        });
      })
      .catch(() => {
        if (alive) setNotFound(true);
      });
    return () => {
      alive = false;
    };
  }, [code]);

  if (notFound) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">That taste card could not be found.</p>
        <p style={{ textAlign: 'center' }}>
          <Link className="btn" to="/swipe">
            Take the taste test
          </Link>
        </p>
      </main>
    );
  }

  if (!card) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">Loading taste card...</p>
      </main>
    );
  }

  const works = card.files
    .map(f => byFile.get(f))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const styles = topStyles(works);

  return (
    <main className="main">
      <section className="taste-card" aria-label="Shared Taste Card">
        <p className="taste-card__eyebrow">
          {card.ownerHandle ? (
            <>
              <Link className="text-link" to={`/u/${card.ownerHandle}`}>
                @{card.ownerHandle}
              </Link>
              {' · Taste in painting'}
            </>
          ) : (
            'Taste in painting · Tessarum'
          )}
        </p>

        <TasteMosaic
          paintings={works}
          renderTile={(p, _slotIdx, style) => (
            <Link key={p.file} to={`/p/${encodeURIComponent(p.file)}`} className="taste-card__tile" style={style}>
              <img src={`/images/swipe-wall/${p.file}`} alt={p.title} />
            </Link>
          )}
        />

        <TasteCardDetails palette={palette} artists={card.artists} styles={styles} eraLabel={card.eraLabel} />

        <div className="taste-card__actions">
          <Link className="btn" to="/swipe">
            Take the taste test yourself
            <ArrowRight size={14} />
          </Link>
          <Link className="btn btn--ghost" to="/boards">
            Explore collection
          </Link>
        </div>
      </section>
    </main>
  );
}
