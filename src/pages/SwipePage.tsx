import { ArrowUpRight, Bookmark, Check, RotateCcw, ZoomIn } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MasonryWall, type WallEntry } from '../components/MasonryWall';
import { PaintingCard } from '../components/PaintingCard';
import { TasteCardView } from '../components/TasteCardView';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { buildSwipeScorer, SWIPE_TARGET_YES } from '../lib/taste';
import { buildTasteProfile } from '../lib/tasteCard';
import { formatByline, formatWhen, museumHref, shortSource } from '../lib/types';

const THROW_PX = 86;
const ROUND_SIZE = SWIPE_TARGET_YES; // 10 likes per round

export function SwipePage() {
  const {
    paintings,
    byFile,
    lives,
    space,
    state,
    modalOpen,
    recordSwipe,
    undoSwipe,
    resetSwipes,
    savePainting,
    openLightbox
  } = useApp();

  const initialLikes = state?.swipeYes.length ?? 0;
  const [mode, setMode] = useState<'play' | 'results'>(() => (initialLikes >= ROUND_SIZE ? 'results' : 'play'));
  const [roundStartLikes, setRoundStartLikes] = useState<number>(() =>
    Math.floor(initialLikes / ROUND_SIZE) * ROUND_SIZE
  );
  const [currentRow, setCurrentRow] = useState<number>(-1);
  const [nextRow, setNextRow] = useState<number>(-1);
  const [history, setHistory] = useState<{ file: string; row: number; liked: boolean }[]>([]);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [flyDir, setFlyDir] = useState<-1 | 0 | 1>(0);
  const [shownCount, setShownCount] = useState(36);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const dragAxisRef = useRef<'x' | 'y' | null>(null);
  const didDragRef = useRef(false);
  const flyTimerRef = useRef<number | null>(null);
  const undoBusyRef = useRef(false);
  const resetBusyRef = useRef(false);

  const yesRows = useMemo(
    () => (state?.swipeYes ?? []).map(f => byFile.get(f)?.row).filter((r): r is number => r !== undefined),
    [state?.swipeYes, byFile]
  );
  const noRows = useMemo(
    () => (state?.swipeNo ?? []).map(f => byFile.get(f)?.row).filter((r): r is number => r !== undefined),
    [state?.swipeNo, byFile]
  );

  const scorer = useMemo(() => {
    if (!space || !paintings.length) return null;
    return buildSwipeScorer(space, paintings, yesRows, noRows);
  }, [space, paintings, yesRows, noRows]);

  const excludeSet = useMemo(() => {
    const set = new Set<number>([...yesRows, ...noRows]);
    if (state) {
      for (const f of Object.keys(state.saved)) {
        const r = byFile.get(f)?.row;
        if (r !== undefined) set.add(r);
      }
      for (const f of Object.keys(state.hidden)) {
        const r = byFile.get(f)?.row;
        if (r !== undefined) set.add(r);
      }
    }
    return set;
  }, [yesRows, noRows, state, byFile]);

  const clearFlyTimer = useCallback(() => {
    if (flyTimerRef.current !== null) {
      window.clearTimeout(flyTimerRef.current);
      flyTimerRef.current = null;
    }
  }, []);

  const resetDrag = useCallback(() => {
    startXRef.current = null;
    startYRef.current = null;
    dragAxisRef.current = null;
    didDragRef.current = false;
    setDragging(false);
    setDragX(0);
  }, []);

  useEffect(() => () => clearFlyTimer(), [clearFlyTimer]);

  // Clear any in-progress pointer drag state whenever the active card changes.
  useEffect(() => {
    resetDrag();
  }, [currentRow, resetDrag]);

  // Recover cleanly if user signs out or resets swipes while viewing results.
  useEffect(() => {
    if (mode === 'results' && yesRows.length === 0) {
      setRoundStartLikes(0);
      setCurrentRow(-1);
      setNextRow(-1);
      setHistory([]);
      setMode('play');
    }
  }, [mode, yesRows.length]);

  useEffect(() => {
    if (mode !== 'play' || !scorer) return;
    if (currentRow < 0) {
      const picked = scorer.nextCard(excludeSet);
      setCurrentRow(picked);
      if (picked >= 0) {
        const nextEx = new Set(excludeSet);
        nextEx.add(picked);
        setNextRow(scorer.nextCard(nextEx));
      }
    } else if (nextRow < 0 || nextRow === currentRow || excludeSet.has(nextRow)) {
      const nextEx = new Set(excludeSet);
      nextEx.add(currentRow);
      setNextRow(scorer.nextCard(nextEx));
    }
  }, [mode, scorer, currentRow, nextRow, excludeSet]);

  // Preload the upcoming card so switching cards does not flash the previous painting.
  useEffect(() => {
    if (nextRow < 0) return;
    const p = paintings[nextRow];
    if (!p) return;
    const img = new Image();
    img.src = `/images/swipe/${p.file}`;
  }, [nextRow, paintings]);

  const currentPainting = currentRow >= 0 ? paintings[currentRow] : null;
  const roundGoal = roundStartLikes + ROUND_SIZE;
  const roundNumber = Math.floor(roundStartLikes / ROUND_SIZE) + 1;
  const inRoundLikes = Math.max(0, yesRows.length - roundStartLikes);
  const hasCompletedAnyRound = yesRows.length >= ROUND_SIZE;

  const decide = useCallback(
    (liked: boolean) => {
      if (!currentPainting || !scorer || flyDir !== 0 || undoBusyRef.current || resetBusyRef.current) return;
      const file = currentPainting.file;
      const row = currentPainting.row;
      const nextYesCount = yesRows.length + (liked ? 1 : 0);
      const hitRoundGoal = liked && nextYesCount >= roundGoal;
      const queuedNext = nextRow;

      clearFlyTimer();
      resetDrag();
      setFlyDir(liked ? 1 : -1);
      setHistory(prev => [...prev, { file, row, liked }]);
      void recordSwipe(file, liked).then(ok => {
        if (ok) return;
        setHistory(prev => prev.filter(h => h.file !== file));
        if (hitRoundGoal) {
          clearFlyTimer();
          setFlyDir(0);
          setDragX(0);
          setMode('play');
          setCurrentRow(row);
        }
      });

      flyTimerRef.current = window.setTimeout(() => {
        flyTimerRef.current = null;
        setFlyDir(0);
        setDragX(0);
        const nextExclude = new Set(excludeSet);
        nextExclude.add(row);
        // Auto-finish at the end of EVERY round (Round 1, Round 2, Round 3, ...).
        if (hitRoundGoal) {
          setCurrentRow(-1);
          setNextRow(-1);
          setMode('results');
          window.scrollTo({ top: 0 });
        } else {
          const chosen = queuedNext >= 0 && !nextExclude.has(queuedNext) ? queuedNext : scorer.nextCard(nextExclude);
          setCurrentRow(chosen);
          if (chosen >= 0) {
            nextExclude.add(chosen);
            setNextRow(scorer.nextCard(nextExclude));
          } else {
            setNextRow(-1);
          }
        }
      }, 190);
    },
    [currentPainting, scorer, flyDir, yesRows.length, roundGoal, recordSwipe, excludeSet, nextRow, clearFlyTimer, resetDrag]
  );

  const undo = useCallback(async () => {
    if (undoBusyRef.current || resetBusyRef.current) return;
    const last = history[history.length - 1];
    if (!last) return;
    undoBusyRef.current = true;
    clearFlyTimer();
    setFlyDir(0);
    resetDrag();
    try {
      const ok = await undoSwipe(last.file);
      if (!ok) return;
      setHistory(prev => prev.filter(h => h.file !== last.file));
      setCurrentRow(last.row);
      setMode('play');
    } finally {
      undoBusyRef.current = false;
    }
  }, [history, undoSwipe, clearFlyTimer, resetDrag]);

  useEffect(() => {
    if (mode !== 'play' || modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        decide(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        decide(false);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        void undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, modalOpen, decide, undo]);

  const rankedRows = useMemo(() => {
    if (mode !== 'results' || !scorer) return [];
    return scorer.rankedMatches(excludeSet, 240);
  }, [mode, scorer, excludeSet]);

  const tasteProfile = useMemo(() => {
    if (mode !== 'results' || !scorer || !space || !yesRows.length) return null;
    return buildTasteProfile(paintings, space, scorer, yesRows, ROUND_SIZE);
  }, [mode, scorer, space, paintings, yesRows]);

  const matchEntries = useMemo<WallEntry[]>(
    () => rankedRows.slice(0, shownCount).map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting)),
    [rankedRows, shownCount, paintings]
  );

  async function handleStartOver(): Promise<boolean> {
    if (resetBusyRef.current) return false;
    resetBusyRef.current = true;
    try {
      const ok = await resetSwipes();
      if (!ok) return false;
      clearFlyTimer();
      setFlyDir(0);
      resetDrag();
      setHistory([]);
      setRoundStartLikes(0);
      setCurrentRow(-1);
      setNextRow(-1);
      setShownCount(36);
      setMode('play');
      return true;
    } finally {
      resetBusyRef.current = false;
    }
  }

  function startNextRound() {
    clearFlyTimer();
    setFlyDir(0);
    resetDrag();
    setRoundStartLikes(yesRows.length);
    setCurrentRow(-1);
    setNextRow(-1);
    setMode('play');
    window.scrollTo({ top: 0 });
  }

  const paintingCountLabel = paintings.length ? paintings.length.toLocaleString('en-US') : 'over 11,000';
  const paintingCountAll = paintings.length ? `all ${paintings.length.toLocaleString('en-US')}` : 'over 11,000';

  const aboutSection = (
    <section className="swipe-about prose">
      <h2>How the art taste test works</h2>
      <p>
        Swipe through {paintingCountLabel} public-domain museum paintings one at a time, choosing Like or Pass. After 10
        likes, Tessarum ranks {paintingCountAll} museum paintings visually to show the ones closest to your taste,
        builds a shareable art taste card with your color palette, artists, and styles, and tunes your Explore wall. You
        can run additional 10-like rounds to refine your matches further.
      </p>
      <p>
        Instead of matching by titles, eras, or tags, the taste test compares the paintings themselves using visual
        embeddings from CLIP, picking up on light, color, mood, brushwork, and composition.
      </p>
      <p>
        The paintings are public-domain works from open museum collections including the Rijksmuseum, SMK (the National
        Gallery of Denmark), the National Gallery of Art in Washington, the Cleveland Museum of Art, the Slovak National
        Gallery, the Mauritshuis, and Wikimedia Commons. Paintings link to their source museum page.
      </p>
      <p>
        Matching runs locally in your browser. It is completely free, with no ads, no AI-generated images, and no account
        or sign-up required. You can also browse and gather paintings into mood boards on{' '}
        <Link to="/boards">Tessarum Boards</Link>.
      </p>
    </section>
  );

  if (mode === 'results' && tasteProfile) {
    const completedRounds = Math.max(1, Math.floor(yesRows.length / ROUND_SIZE));
    return (
      <main className="main">
        <h1 className="sr-only">Discover your taste in art</h1>
        <TasteCardView
          profile={tasteProfile}
          nextRoundNumber={completedRounds + 1}
          roundSize={ROUND_SIZE}
          onRateMore={startNextRound}
          onStartOver={handleStartOver}
        />

        <h2 className="section-heading">Suggested for you</h2>
        <MasonryWall
          entries={matchEntries}
          hasMore={shownCount < rankedRows.length}
          onLoadMore={() => setShownCount(c => Math.min(rankedRows.length, c + 30))}
          renderCard={entry => <PaintingCard painting={entry.painting} />}
        />
        {aboutSection}
      </main>
    );
  }

  const pct = Math.min(100, Math.round((inRoundLikes / ROUND_SIZE) * 100));
  const at = currentPainting ? formatWhen(currentPainting.artist, currentPainting.date, lives) : '';
  const byline = currentPainting ? formatByline(currentPainting.artist, at) : '';
  const isSaved = Boolean(currentPainting && state?.saved[currentPainting.file]);

  const roundLabel = roundNumber === 1 ? 'Round 1 · Warm up' : `Round ${roundNumber} · Refine`;
  const roundHint =
    roundNumber > 1
      ? 'Suggestions are warmer now, so be pickier. Finishes at 10 likes.'
      : yesRows.length >= 3
        ? 'Getting warmer: you can be pickier now.'
        : 'Start loose: like anything in the right direction.';

  const cardTransform =
    flyDir !== 0
      ? `translateX(${flyDir * 125}%) rotate(${flyDir * 12}deg)`
      : dragX !== 0
        ? `translateX(${dragX}px) rotate(${dragX / 22}deg)`
        : undefined;

  return (
    <main className="main">
      <h1 className="sr-only">Discover your taste in art</h1>
      <div className="swipe-wrap">
        <div className="swipe-progress">
          <div className="swipe-progress__row">
            <span>
              <strong>{roundLabel}</strong> · {inRoundLikes} of {ROUND_SIZE} likes
            </span>
            <span style={{ display: 'flex', gap: 14 }}>
              {hasCompletedAnyRound && (
                <button className="text-link" type="button" onClick={() => setMode('results')}>
                  Back to card
                </button>
              )}
              {(yesRows.length > 0 || noRows.length > 0) && (
                <button className="text-link" type="button" onClick={() => void handleStartOver()}>
                  Start over
                </button>
              )}
            </span>
          </div>
          <div className="swipe-progress__track">
            <div className="swipe-progress__fill" style={{ width: `${pct}%` }} />
          </div>
          <p className="swipe-hint" style={{ marginTop: 8 }}>
            {roundHint}
          </p>
        </div>

        {currentPainting ? (
          <>
            <div className="swipe-deck">
              <figure
                key={currentPainting.file}
                className={`swipe-card${dragging ? ' is-dragging' : ''}${flyDir !== 0 ? ' is-flying' : ''}`}
                style={{
                  transform: cardTransform,
                  opacity: flyDir !== 0 ? 0 : 1
                }}
                onPointerDown={e => {
                  if ((e.target as HTMLElement).closest('a, button')) return;
                  if (e.button !== 0) return;
                  startXRef.current = e.clientX;
                  startYRef.current = e.clientY;
                  dragAxisRef.current = null;
                  didDragRef.current = false;
                }}
                onPointerMove={e => {
                  if (startXRef.current === null || startYRef.current === null) return;
                  const dx = e.clientX - startXRef.current;
                  const dy = e.clientY - startYRef.current;
                  if (dragAxisRef.current === null) {
                    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
                    if (Math.abs(dy) > Math.abs(dx)) {
                      dragAxisRef.current = 'y';
                      startXRef.current = null;
                      startYRef.current = null;
                      return;
                    }
                    dragAxisRef.current = 'x';
                    didDragRef.current = true;
                    setDragging(true);
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // Ignore capture errors on synthetic pointers
                    }
                  }
                  if (dragAxisRef.current === 'x') {
                    setDragX(dx);
                  }
                }}
                onPointerUp={e => {
                  if (startXRef.current === null) return;
                  const dx = e.clientX - startXRef.current;
                  startXRef.current = null;
                  startYRef.current = null;
                  dragAxisRef.current = null;
                  setDragging(false);
                  if (didDragRef.current && Math.abs(dx) > THROW_PX) {
                    decide(dx > 0);
                  } else {
                    setDragX(0);
                  }
                }}
                onPointerCancel={resetDrag}
                onContextMenu={resetDrag}
              >
                <div
                  className="swipe-card__img-wrap"
                  onClick={() => {
                    if (didDragRef.current) return;
                    openLightbox({
                      file: currentPainting.file,
                      title: currentPainting.title,
                      subtitle: byline
                    });
                  }}
                >
                  <img
                    key={currentPainting.file}
                    className="swipe-card__img"
                    src={`/images/swipe/${currentPainting.file}`}
                    alt={currentPainting.title}
                    draggable={false}
                  />
                  {dragX > THROW_PX / 2 && <span className="swipe-card__stamp swipe-card__stamp--yes">Like</span>}
                  {dragX < -THROW_PX / 2 && <span className="swipe-card__stamp swipe-card__stamp--no">Pass</span>}
                  <span className="painting-view__zoom-hint">
                    <ZoomIn size={12} /> Zoom
                  </span>
                </div>

                <figcaption className="swipe-card__caption">
                  <div style={{ minWidth: 0 }}>
                    <div className="swipe-card__title" title={currentPainting.title}>
                      {currentPainting.title}
                    </div>
                    <div className="swipe-card__who">
                      {byline}
                      {byline ? ' · ' : ''}
                      <a
                        className="inline-link"
                        href={museumHref(currentPainting.page)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => api.sendNote(currentPainting.page.startsWith('/') ? 'out/wallpaper' : 'out/museum')}
                      >
                        {shortSource(currentPainting.museum, currentPainting.page)}
                        <ArrowUpRight size={12} />
                      </a>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm swipe-card__save"
                    title="Save to My boards"
                    onClick={() => void savePainting(currentPainting.file)}
                  >
                    {isSaved ? <Check size={12} /> : <Bookmark size={12} />}
                    {isSaved ? 'Saved' : 'Save'}
                  </button>
                </figcaption>
              </figure>
            </div>

            <div className="swipe-controls">
              <button className="btn btn--ghost" type="button" onClick={() => decide(false)}>
                ← Pass
              </button>
              <button
                className="text-link"
                type="button"
                disabled={history.length === 0}
                onClick={() => void undo()}
                style={{ opacity: history.length === 0 ? 0.35 : 1 }}
              >
                <RotateCcw size={13} /> Undo
              </button>
              <button className="btn" type="button" onClick={() => decide(true)}>
                Like →
              </button>
            </div>

            <p className="swipe-hint swipe-hint--desktop">Keyboard: ← pass, → like, Backspace undo.</p>
          </>
        ) : (
          <p className="empty-note">Loading next painting...</p>
        )}
      </div>

      {aboutSection}
    </main>
  );
}
