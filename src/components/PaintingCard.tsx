import { Check, ChevronDown, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { formatByline, formatWhen, museumHref, shortSource, whereIs, type Painting } from '../lib/types';
import { BoardMenu } from './BoardMenu';

interface PaintingCardProps {
  painting: Painting;
  /** 'default' = Save -> Saved/Board checklist; 'idea' = explicit "+ Add" to targetBoardId */
  mode?: 'default' | 'idea';
  targetBoardId?: string;
  corner?: 'less' | 'remove';
  onCorner?: () => void;
  /** Called once if card scrolled completely past viewport with zero interaction (session fatigue). */
  onIgnored?: () => void;
}

export function PaintingCard({
  painting,
  mode = 'default',
  targetBoardId,
  corner,
  onCorner,
  onIgnored
}: PaintingCardProps) {
  const { state, lives, boardsContaining, savePainting, addToBoard } = useApp();
  const [loaded, setLoaded] = useState(false);
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null);
  const [cheerKey, setCheerKey] = useState(0);
  const cardRef = useRef<HTMLElement | null>(null);
  const interactedRef = useRef(false);

  const isSaved = Boolean(state?.saved[painting.file]);
  const onBoards = boardsContaining(painting.file);
  const onTarget = Boolean(targetBoardId && onBoards.some(b => b.id === targetBoardId));

  // Track if card entered viewport and then scrolled completely past without interaction.
  useEffect(() => {
    if (!onIgnored || !cardRef.current) return;
    let sawVisible = false;
    let fired = false;
    const observer = new IntersectionObserver(
      entries => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          sawVisible = true;
        } else if (sawVisible && !fired && !interactedRef.current && entry.boundingClientRect.bottom < 0) {
          fired = true;
          onIgnored();
        }
      },
      { threshold: 0.35 }
    );
    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [onIgnored]);

  const at = formatWhen(painting.artist, painting.date, lives);
  const byline = formatByline(painting.artist, at);

  function triggerCheer() {
    setCheerKey(k => k + 1);
  }

  function handleActionClick(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    interactedRef.current = true;

    if (mode === 'idea' && targetBoardId && !onTarget) {
      triggerCheer();
      void addToBoard(targetBoardId, painting.file);
      return;
    }

    if (!isSaved) {
      triggerCheer();
      void savePainting(painting.file);
      return;
    }

    setMenuRect(e.currentTarget.getBoundingClientRect());
  }

  let buttonLabel = 'Save';
  let showChevron = false;
  let savedLook = false;

  if (mode === 'idea' && targetBoardId) {
    if (onTarget) {
      buttonLabel = 'Added';
      savedLook = true;
      showChevron = true;
    } else {
      buttonLabel = 'Add';
    }
  } else if (isSaved) {
    savedLook = true;
    showChevron = true;
    if (onBoards.length === 0) buttonLabel = 'Saved';
    else if (onBoards.length === 1) buttonLabel = onBoards[0].name;
    else buttonLabel = `${onBoards.length} boards`;
  }

  return (
    <figure
      ref={cardRef}
      className={`pin${loaded ? ' is-loaded' : ''}${menuRect ? ' is-menu-open' : ''}${savedLook ? ' is-saved-card' : ''}`}
    >
      <div className="pin__mat">
        <div className="pin__frame">
          <Link
            className="pin__link"
            to={`/p/${encodeURIComponent(painting.file)}`}
            onClick={() => {
              interactedRef.current = true;
            }}
          >
            <img
              className="pin__img"
              src={`/images/swipe-wall/${painting.file}`}
              alt={painting.title}
              width={painting.width}
              height={painting.height}
              loading="lazy"
              onLoad={() => setLoaded(true)}
              onError={() => setLoaded(true)}
            />
          </Link>

          <div className="pin__overlay-top">
            <div className="pin__action-wrap">
              {cheerKey > 0 && (
                <span key={cheerKey} className="float-mark" aria-hidden="true">
                  <span className="float-mark__body">
                    <svg viewBox="0 0 24 24">
                      <path
                        d="M12 20.5s-7.5-4.7-9.6-9.1C.8 8 2.6 4.5 6.2 4.5c2.1 0 3.7 1.1 5.8 3.2 2.1-2.1 3.7-3.2 5.8-3.2 3.6 0 5.4 3.5 3.8 6.9-2.1 4.4-9.6 9.1-9.6 9.1Z"
                        fill="rgba(237, 234, 227, 0.32)"
                        stroke="rgba(237, 234, 227, 0.92)"
                        strokeWidth="1.4"
                      />
                    </svg>
                  </span>
                </span>
              )}
              <button
                type="button"
                className={`pin__action${savedLook ? ' is-saved' : ''}${cheerKey > 0 && savedLook ? ' is-cheer' : ''}`}
                onClick={handleActionClick}
                aria-expanded={Boolean(menuRect)}
              >
                {mode === 'idea' && !onTarget && <Plus size={12} />}
                {savedLook && <Check size={12} />}
                <span className="pin__action-label">{buttonLabel}</span>
                {showChevron && <ChevronDown size={12} />}
              </button>
            </div>
          </div>

          <div className="pin__overlay-bottom">
            <a
              className="pin__source-badge"
              href={museumHref(painting.page)}
              target="_blank"
              rel="noopener noreferrer"
              title={whereIs(painting.museum, painting.page)}
              onClick={e => {
                e.stopPropagation();
                interactedRef.current = true;
                api.sendNote(painting.page.startsWith('/') ? 'out/wallpaper' : 'out/museum');
              }}
            >
              <span className="pin__source-label">{shortSource(painting.museum, painting.page)}</span>
            </a>
            {corner && onCorner && (
              <button
                type="button"
                className="pin__corner"
                aria-label={corner === 'less' ? 'Less like this' : 'Remove from board'}
                title={corner === 'less' ? 'Less like this' : 'Remove from board'}
                onClick={e => {
                  e.preventDefault();
                  e.stopPropagation();
                  interactedRef.current = true;
                  onCorner();
                }}
              >
                {corner === 'less' ? <X size={13} /> : <Minus size={13} />}
              </button>
            )}
          </div>
        </div>
      </div>

      <figcaption className="pin__caption" title={[painting.title, byline].filter(Boolean).join(', ')}>
        <Link
          className="pin__title"
          to={`/p/${encodeURIComponent(painting.file)}`}
          onClick={() => {
            interactedRef.current = true;
          }}
        >
          {painting.title}
        </Link>
        <span className="pin__meta">{byline || '\u00a0'}</span>
      </figcaption>

      {menuRect && <BoardMenu file={painting.file} anchorRect={menuRect} onClose={() => setMenuRect(null)} />}
    </figure>
  );
}
