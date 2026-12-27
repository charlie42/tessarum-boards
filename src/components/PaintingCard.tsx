import { Check, ChevronDown, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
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

  function handleActionClick(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    interactedRef.current = true;

    if (mode === 'idea' && targetBoardId && !onTarget) {
      void addToBoard(targetBoardId, painting.file);
      return;
    }

    if (!isSaved) {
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
      className={`pin${loaded ? ' is-loaded' : ''}${menuRect ? ' is-menu-open' : ''}`}
    >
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
          <button
            type="button"
            className={`pin__action${savedLook ? ' is-saved' : ''}`}
            onClick={handleActionClick}
            aria-expanded={Boolean(menuRect)}
          >
            {mode === 'idea' && !onTarget && <Plus size={12} />}
            {savedLook && <Check size={12} />}
            <span className="pin__action-label">{buttonLabel}</span>
            {showChevron && <ChevronDown size={12} />}
          </button>
        </div>

        <div className="pin__overlay-bottom">
          <a
            className="pin__source-badge"
            href={museumHref(painting.page)}
            target="_blank"
            rel="noopener noreferrer"
            title={whereIs(painting.museum, painting.page)}
            onClick={() => {
              interactedRef.current = true;
            }}
          >
            {shortSource(painting.museum, painting.page)} ↗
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
              {corner === 'less' ? <X size={14} /> : <Minus size={14} />}
            </button>
          )}
        </div>
      </div>

      <figcaption className="pin__caption" title={[painting.title, byline].filter(Boolean).join(', ')}>
        <span className="pin__title">{painting.title}</span>
        <span className="pin__meta">{byline || '\u00a0'}</span>
      </figcaption>

      {menuRect && <BoardMenu file={painting.file} anchorRect={menuRect} onClose={() => setMenuRect(null)} />}
    </figure>
  );
}
