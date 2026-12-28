import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ExternalLink, ZoomIn } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BoardMenu } from '../components/BoardMenu';
import { MasonryWall, type WallEntry } from '../components/MasonryWall';
import { PaintingCard } from '../components/PaintingCard';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import {
  formatByline,
  formatWhen,
  museumHref,
  whereIs,
  type PaintingAbout
} from '../lib/types';

function safeDecode(value: string | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function PaintingPage() {
  const { file: rawFile } = useParams();
  const file = safeDecode(rawFile);
  const navigate = useNavigate();

  const {
    paintings,
    byFile,
    lives,
    taste,
    state,
    buildSignals,
    boardsContaining,
    savePainting,
    markOpened,
    openLightbox
  } = useApp();

  const painting = byFile.get(file) ?? null;
  const [about, setAbout] = useState<PaintingAbout | null>(null);
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null);
  const [similarEntries, setSimilarEntries] = useState<WallEntry[]>([]);

  const nextSimilarRef = useRef<((taken: Set<number>, screen: number[], count: number) => number[]) | null>(null);
  const takenRef = useRef<Set<number>>(new Set());
  const screenRef = useRef<number[]>([]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    setAbout(null);
    setSimilarEntries([]);
    if (!painting) return;
    markOpened(painting.file);
    let alive = true;
    void api.getAbout(painting.file).then(info => {
      if (alive) setAbout(info);
    });
    return () => {
      alive = false;
    };
  }, [painting?.file]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMoreSimilar = useCallback(() => {
    if (!nextSimilarRef.current) return;
    const rows = nextSimilarRef.current(takenRef.current, screenRef.current, 16);
    if (!rows.length) return;
    setSimilarEntries(prev => [
      ...prev,
      ...rows.map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting))
    ]);
  }, [paintings]);

  useEffect(() => {
    if (!painting || !taste || !state) return;
    const signals = buildSignals();
    nextSimilarRef.current = taste.similar(painting.row, signals);
    const hidden = new Set<number>([painting.row]);
    for (const p of paintings) if (state.hidden[p.file]) hidden.add(p.row);
    takenRef.current = hidden;
    screenRef.current = [painting.row];
    setSimilarEntries([]);
    loadMoreSimilar();
  }, [painting?.row, taste]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!painting) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">That painting could not be found.</p>
        <p style={{ textAlign: 'center' }}>
          <Link className="btn btn--ghost" to="/boards">
            Back to Explore
          </Link>
        </p>
      </main>
    );
  }

  const isSaved = Boolean(state?.saved[painting.file]);
  const onBoards = boardsContaining(painting.file);
  const at = formatWhen(painting.artist, painting.date, lives);
  const byline = formatByline(painting.artist, at);
  const isTessarum = painting.page.startsWith('/');

  const actionLabel = !isSaved
    ? 'Save'
    : onBoards.length === 0
      ? 'Saved'
      : onBoards.length === 1
        ? onBoards[0].name
        : `${onBoards.length} boards`;

  const pinterestUrl =
    'https://www.pinterest.com/pin/create/button/' +
    `?url=${encodeURIComponent(`${window.location.origin}/p/${encodeURIComponent(painting.file)}`)}` +
    `&media=${encodeURIComponent(`${window.location.origin}/images/swipe/${painting.file}`)}` +
    `&description=${encodeURIComponent([painting.title, byline].filter(Boolean).join(', '))}`;

  return (
    <main className="main">
      <p className="back-row">
        <button
          className="text-link"
          type="button"
          onClick={() => {
            const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
            if (idx > 0) navigate(-1);
            else navigate('/boards');
          }}
        >
          <ArrowLeft size={14} /> Back
        </button>
      </p>

      <article className="painting-view">
        <div
          className="painting-view__frame"
          onClick={() =>
            openLightbox({
              file: painting.file,
              title: painting.title,
              subtitle: byline
            })
          }
        >
          <img
            className="painting-view__img"
            src={`/images/swipe/${painting.file}`}
            alt={painting.title}
            width={painting.width}
            height={painting.height}
          />
          <span className="painting-view__zoom-hint">
            <ZoomIn size={12} /> Zoom
          </span>
        </div>

        <div>
          <h1 className="painting-view__title">{painting.title}</h1>
          <p className="painting-view__artist">
            {painting.artist ? (
              <>
                <Link className="inline-link" to={`/boards?q=${encodeURIComponent(painting.artist)}`}>
                  {painting.artist}
                </Link>
                {at ? `${at.startsWith('(') ? ' ' : ', '}${at}` : ''}
              </>
            ) : (
              at
            )}
          </p>

          <div className="painting-view__actions">
            <button
              type="button"
              className={`btn${isSaved ? ' btn--ghost' : ''}`}
              onClick={e => {
                if (!isSaved) void savePainting(painting.file);
                else setMenuRect(e.currentTarget.getBoundingClientRect());
              }}
            >
              {isSaved && <Check size={14} />}
              <span>{actionLabel}</span>
              {isSaved && <ChevronDown size={14} />}
            </button>

            <a
              className="btn btn--ghost"
              href={museumHref(painting.page)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => api.sendNote(isTessarum ? 'out/wallpaper' : 'out/museum')}
            >
              {isTessarum ? 'Get 4K wallpaper' : 'Visit museum'}
              <ExternalLink size={13} />
            </a>
          </div>

          {!isTessarum && <p className="painting-view__where">{whereIs(painting.museum, painting.page)}</p>}

          <p style={{ margin: '0 0 8px' }}>
            <a
              className="text-link"
              href={pinterestUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => api.sendNote('out/pinterest')}
            >
              Save to Pinterest <ArrowUpRight size={13} />
            </a>
          </p>

          {about && (
            <details className="painting-about">
              <summary>
                <span>About this painting</span>
                <span>+</span>
              </summary>
              <div className="painting-about__body">
                {about.text?.split('\n\n').map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
                {about.fact && (
                  <>
                    <p className="taste-card__label" style={{ marginTop: 14 }}>
                      Did you know
                    </p>
                    {about.fact.split('\n\n').map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </>
                )}
                {(about.medium || about.size) && (
                  <dl className="painting-about__facts">
                    {about.medium && (
                      <>
                        <dt>Medium</dt>
                        <dd>{about.medium}</dd>
                      </>
                    )}
                    {about.size && (
                      <>
                        <dt>Size</dt>
                        <dd>{about.size}</dd>
                      </>
                    )}
                  </dl>
                )}
                {about.artist && (
                  <>
                    <p className="taste-card__label" style={{ marginTop: 14 }}>
                      About the artist
                    </p>
                    {about.artist.split('\n\n').map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </>
                )}
                <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
                  From the {about.from}&apos;s open data.
                </p>
              </div>
            </details>
          )}
        </div>
      </article>

      {menuRect && <BoardMenu file={painting.file} anchorRect={menuRect} onClose={() => setMenuRect(null)} />}

      <h2 className="section-heading">More like this</h2>
      <MasonryWall
        entries={similarEntries}
        hasMore={true}
        onLoadMore={loadMoreSimilar}
        renderCard={entry => <PaintingCard painting={entry.painting} />}
      />
    </main>
  );
}
