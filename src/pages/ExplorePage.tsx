import { ArrowRight, Search, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { MasonryWall, type WallEntry } from '../components/MasonryWall';
import { PaintingCard } from '../components/PaintingCard';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { buildSwipeScorer } from '../lib/taste';
import type { CuratedBoardSummary, PublicBoardSummary } from '../lib/types';

const BATCH = 20;
const INTRO_DISMISSED_KEY = 'tessarum:intro-dismissed';
const WIDE_SEARCH_QUERY = '(min-width: 560px)';

function readWideSearch(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(WIDE_SEARCH_QUERY).matches
    : true;
}

function readIntroDismissed(): boolean {
  try {
    return window.localStorage.getItem(INTRO_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeIntroDismissed() {
  try {
    window.localStorage.setItem(INTRO_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage errors in private browsing
  }
}

export function ExplorePage() {
  const {
    paintings,
    byFile,
    space,
    search,
    taste,
    state,
    fatigueRef,
    exploreCacheRef,
    buildSignals,
    hidePainting
  } = useApp();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const query = params.get('q') ?? '';
  const similarArtist = params.get('similar') ?? '';
  const selectedStyle = params.get('style') ?? '';
  const wantsVisual = params.get('mode') === 'visual';
  const tab = params.get('tab') === 'boards' ? 'boards' : 'wall';

  const [inputValue, setInputValue] = useState(query);
  const [feedEntries, setFeedEntries] = useState<WallEntry[]>(() => exploreCacheRef.current?.entries ?? []);
  const [curated, setCurated] = useState<CuratedBoardSummary[]>([]);
  const [featured, setFeatured] = useState<PublicBoardSummary[]>([]);
  const [curatedLoaded, setCuratedLoaded] = useState(false);

  const [visualRows, setVisualRows] = useState<number[]>([]);
  const [visualFiles, setVisualFiles] = useState<string[]>([]);
  const [visualLoading, setVisualLoading] = useState(false);
  const [visualForQuery, setVisualForQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'auto' | 'visual' | 'text' | 'style'>('auto');
  const [introDismissed, setIntroDismissed] = useState<boolean>(readIntroDismissed);
  const [wideSearch, setWideSearch] = useState<boolean>(readWideSearch);

  const takenRef = useRef<Set<number>>(new Set(exploreCacheRef.current?.taken ?? []));
  const screenRef = useRef<number[]>(exploreCacheRef.current?.screen ? [...exploreCacheRef.current.screen] : []);
  const feedRef = useRef<WallEntry[]>(feedEntries);
  feedRef.current = feedEntries;
  const restoredScrollRef = useRef(false);
  const searchDebounceRef = useRef<number | null>(null);
  const syncSeqRef = useRef(0);
  const minSyncIdRef = useRef(0);

  const cancelPendingSearch = useCallback(() => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
  }, []);

  useEffect(() => cancelPendingSearch, [cancelPendingSearch]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(WIDE_SEARCH_QUERY);
    const onChange = () => setWideSearch(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    setSearchMode(wantsVisual ? 'visual' : 'auto');
    const syncId = (location.state as { searchSyncId?: number } | null)?.searchSyncId;
    if (typeof syncId === 'number' && syncId >= minSyncIdRef.current) {
      return;
    }
    minSyncIdRef.current = ++syncSeqRef.current;
    cancelPendingSearch();
    setInputValue(query);
  }, [query, wantsVisual, location.key, location.state, cancelPendingSearch]);

  // Restore scroll position when returning to a cached Explore wall.
  useEffect(() => {
    if (restoredScrollRef.current) return;
    if (tab === 'wall' && !query && !similarArtist && !selectedStyle && exploreCacheRef.current?.scrollY) {
      restoredScrollRef.current = true;
      const y = exploreCacheRef.current.scrollY;
      requestAnimationFrame(() => window.scrollTo({ top: y }));
    }
  }, [tab, query, similarArtist, selectedStyle, exploreCacheRef]);

  // Persist wall entries & scroll position in memory so Back from a painting returns cleanly.
  useEffect(() => {
    const saveCache = () => {
      if (feedRef.current.length > 0) {
        exploreCacheRef.current = {
          entries: feedRef.current,
          taken: [...takenRef.current],
          screen: [...screenRef.current],
          scrollY: window.scrollY
        };
      }
    };
    const onScroll = () => {
      if (tab === 'wall' && !query && !similarArtist && !selectedStyle && exploreCacheRef.current) {
        exploreCacheRef.current.scrollY = window.scrollY;
      }
    };
    saveCache();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (tab === 'wall' && !query && !similarArtist && !selectedStyle) saveCache();
    };
  }, [feedEntries, tab, query, similarArtist, selectedStyle, exploreCacheRef]);

  // Fetch curated & featured boards once when switching to that tab.
  useEffect(() => {
    if (tab !== 'boards' || curatedLoaded) return;
    let alive = true;
    void api
      .getCuratedList()
      .then(data => {
        if (!alive) return;
        setCurated(data.curated);
        setFeatured(data.featured);
        setCuratedLoaded(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tab, curatedLoaded]);

  const swipeScorer = useMemo(() => {
    if (!space || !state || state.swipeYes.length < 3) return null;
    const yesRows = state.swipeYes.map(f => byFile.get(f)?.row).filter((r): r is number => r !== undefined);
    const noRows = state.swipeNo.map(f => byFile.get(f)?.row).filter((r): r is number => r !== undefined);
    if (yesRows.length < 3) return null;
    return buildSwipeScorer(space, paintings, yesRows, noRows);
  }, [space, state?.swipeYes, state?.swipeNo, byFile, paintings]);

  // Keep latest state/signals in refs so saving a painting does not recreate loadMoreFeed
  // and re-trigger MasonryWall's IntersectionObserver unnecessarily.
  const stateRef = useRef(state);
  stateRef.current = state;
  const buildSignalsRef = useRef(buildSignals);
  buildSignalsRef.current = buildSignals;
  const swipeScorerRef = useRef(swipeScorer);
  swipeScorerRef.current = swipeScorer;

  const loadMoreFeed = useCallback(() => {
    const curState = stateRef.current;
    if (!taste || !curState) return;
    const signals = buildSignalsRef.current();
    const blocked = new Set<number>(takenRef.current);
    for (const p of paintings) {
      if (curState.saved[p.file] || curState.hidden[p.file]) blocked.add(p.row);
    }
    const picks = taste.feed(signals, blocked, screenRef.current, BATCH, fatigueRef.current, swipeScorerRef.current);
    if (!picks.length) return;
    const next: WallEntry[] = [];
    for (const pick of picks) {
      if (takenRef.current.has(pick.row)) continue;
      takenRef.current.add(pick.row);
      const painting = paintings[pick.row];
      if (painting) next.push({ painting, seedRow: pick.seedRow });
    }
    if (next.length) {
      setFeedEntries(prev => [...prev, ...next]);
    }
  }, [taste, paintings, fatigueRef]);

  function refreshWall() {
    takenRef.current.clear();
    screenRef.current = [];
    exploreCacheRef.current = null;
    setFeedEntries([]);
    window.scrollTo({ top: 0 });
  }

  useEffect(() => {
    if (tab === 'wall' && !query && !similarArtist && !selectedStyle && feedEntries.length === 0 && taste && state) {
      loadMoreFeed();
    }
  }, [tab, query, similarArtist, selectedStyle, feedEntries.length, taste, state, loadMoreFeed]);

  const textResult = useMemo(() => {
    if (!search || !query.trim()) return null;
    return search.search(query.trim(), 160);
  }, [search, query]);

  // Debounced CLIP visual search for moods, colors, and scenes ("dark floral", "stormy sea").
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || trimmed.length < 2 || similarArtist || selectedStyle) {
      setVisualRows([]);
      setVisualFiles([]);
      setVisualForQuery('');
      setVisualLoading(false);
      return;
    }
    const controller = new AbortController();
    setVisualLoading(true);
    const timer = window.setTimeout(() => {
      void api
        .visualSearch(trimmed, 120, controller.signal)
        .then(res => {
          setVisualRows(res.rows);
          setVisualFiles(Array.isArray(res.files) ? res.files : []);
          setVisualForQuery(trimmed);
          setVisualLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setVisualLoading(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, similarArtist, selectedStyle]);

  const styleEntries = useMemo<WallEntry[]>(() => {
    if (!selectedStyle || !search) return [];
    const rows = search.rowsByStyle(selectedStyle, 160);
    return rows.map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting));
  }, [selectedStyle, search, paintings]);

  const similarEntries = useMemo<WallEntry[]>(() => {
    if (!similarArtist || !search || !taste || !state) return [];
    const artistRows = search.rowsByArtist(similarArtist);
    if (!artistRows.length) return [];
    const hidden = new Set<number>();
    for (const p of paintings) if (state.hidden[p.file]) hidden.add(p.row);
    const rows = taste.similarToGroup(artistRows, hidden, 90);
    return rows.map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting));
  }, [similarArtist, search, taste, state, paintings]);

  // Decide whether visual CLIP, school/style, or exact artist/title results lead for this query.
  // Multi-word school names ("danish golden age") lead with school/style; single-word terms that
  // double as visual subjects ("gothic", "romanticism") keep CLIP visual first while offering pills.
  const activeSearchKind: 'visual' | 'text' | 'style' = useMemo(() => {
    if (searchMode !== 'auto') return searchMode;
    if (textResult?.isArtistQuery) return 'text';
    const hasStyle = Boolean(textResult?.style && textResult.styleRows.length > 0);
    const isMultiWordStyle = hasStyle && query.trim().includes(' ');
    if (isMultiWordStyle) return 'style';
    if (visualRows.length > 0 && visualForQuery === query.trim()) return 'visual';
    if (hasStyle) return 'style';
    return 'text';
  }, [searchMode, textResult?.isArtistQuery, textResult?.style, textResult?.styleRows.length, visualRows.length, visualForQuery, query]);

  const searchEntries = useMemo<WallEntry[]>(() => {
    if (activeSearchKind === 'visual' && visualForQuery === query.trim()) {
      if (visualFiles.length > 0) {
        return visualFiles
          .map(f => byFile.get(f))
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
          .map(painting => ({ painting }));
      }
      return visualRows.map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting));
    }
    const rows = activeSearchKind === 'style' ? (textResult?.styleRows ?? []) : (textResult?.rows ?? []);
    return rows.map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting));
  }, [activeSearchKind, visualForQuery, query, visualFiles, visualRows, byFile, textResult, paintings]);

  const commitSearchQuery = useCallback(
    (next: string, mode?: 'visual') => {
      cancelPendingSearch();
      const nextUrlQ = next.trim() ? next : '';
      const syncId = ++syncSeqRef.current;
      setParams(
        prev => {
          const curQ = prev.get('q') ?? '';
          const p = new URLSearchParams(prev);
          p.delete('similar');
          p.delete('style');
          if (mode && nextUrlQ) p.set('mode', mode);
          else p.delete('mode');
          if (nextUrlQ) {
            p.set('q', nextUrlQ);
            p.delete('tab');
          } else {
            p.delete('q');
          }
          if (
            (p.get('q') ?? '') === curQ &&
            p.get('similar') === prev.get('similar') &&
            p.get('style') === prev.get('style') &&
            p.get('mode') === prev.get('mode') &&
            p.get('tab') === prev.get('tab')
          ) {
            return prev;
          }
          return p;
        },
        { replace: true, state: { searchSyncId: syncId } }
      );
    },
    [cancelPendingSearch, setParams]
  );

  function handleSearchInput(next: string) {
    setInputValue(next);
    cancelPendingSearch();
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      commitSearchQuery(next);
    }, 120);
  }

  function setSearchQuery(next: string, mode?: 'visual') {
    setInputValue(next);
    commitSearchQuery(next, mode);
  }

  function openSimilarToArtist(artistName: string) {
    cancelPendingSearch();
    minSyncIdRef.current = ++syncSeqRef.current;
    const p = new URLSearchParams();
    p.set('similar', artistName);
    setParams(p);
  }

  function clearSearch() {
    cancelPendingSearch();
    minSyncIdRef.current = ++syncSeqRef.current;
    setInputValue('');
    setParams({}, { replace: true });
  }

  const swipeLikes = state?.swipeYes.length ?? 0;
  const savedCount = state ? Object.keys(state.saved).length : 0;
  const hasInteracted = savedCount > 0 || swipeLikes > 0 || (state?.swipeNo.length ?? 0) > 0;

  // Latch whether the user was already active when Explore mounted so saving a
  // first painting does not unmount the intro and jump the wall under their thumb.
  const initialActiveRef = useRef<boolean | null>(null);
  if (state && initialActiveRef.current === null) {
    initialActiveRef.current = hasInteracted;
  }

  useEffect(() => {
    if (hasInteracted) {
      writeIntroDismissed();
    }
  }, [hasInteracted]);

  const isSearching = Boolean(query.trim() || similarArtist || selectedStyle);
  const showIntro =
    Boolean(state) && !introDismissed && initialActiveRef.current === false && !isSearching && tab === 'wall';
  const hasVisualReady = visualRows.length > 0 && visualForQuery === query.trim();
  const textCount = textResult?.rows.length ?? 0;
  const styleCount = textResult?.styleRows.length ?? 0;
  const approxCount =
    paintings.length >= 1000
      ? `${(Math.floor(paintings.length / 1000) * 1000).toLocaleString()}+`
      : '11,000+';

  function dismissIntro() {
    setIntroDismissed(true);
    writeIntroDismissed();
  }

  return (
    <main className="main main--explore">
      <div className="explore-top">
        {showIntro && (
          <div className="explore-intro">
            <p className="explore-intro__text">
              Explore {approxCount} museum paintings. Search by mood or artist, save works to tune your feed, or start
              with the{' '}
              <Link className="inline-link explore-intro__link" to="/swipe">
                1&#8209;min taste test
              </Link>
              . No account needed.
            </p>
            <button
              className="explore-intro__dismiss"
              type="button"
              aria-label="Dismiss note"
              onClick={dismissIntro}
            >
              <X size={14} />
            </button>
          </div>
        )}

        <div className="search-box">
          <Search className="search-box__icon" size={16} />
          <input
            className="search-box__input"
            type="search"
            placeholder={
              wideSearch ? 'Try "dark floral", "stormy sea", or "Hammershøi"' : 'Try "dark floral" or artist...'
            }
            aria-label="Search paintings and artists"
            value={inputValue}
            onChange={e => handleSearchInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitSearchQuery(inputValue);
              }
            }}
          />
          {(inputValue || similarArtist || selectedStyle) && (
            <button className="search-box__clear" type="button" aria-label="Clear search" onClick={clearSearch}>
              <X size={16} />
            </button>
          )}
        </div>

        {!isSearching ? (
          <div className="explore-bar">
            <div className="explore-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'wall'}
                className={`explore-tab${tab === 'wall' ? ' is-active' : ''}`}
                onClick={() => {
                  cancelPendingSearch();
                  minSyncIdRef.current = ++syncSeqRef.current;
                  setInputValue('');
                  if (tab === 'wall') refreshWall();
                  else setParams({});
                }}
              >
                For you
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'boards'}
                className={`explore-tab${tab === 'boards' ? ' is-active' : ''}`}
                onClick={() => {
                  cancelPendingSearch();
                  minSyncIdRef.current = ++syncSeqRef.current;
                  setInputValue('');
                  setParams({ tab: 'boards' });
                }}
              >
                Curated boards
              </button>
            </div>

            {!showIntro && (
              <div className="explore-bar__right">
                {tab === 'wall' && (
                  <>
                    <span className="explore-bar__note">Adapts as you save</span>
                    <span className="explore-bar__sep" aria-hidden="true">·</span>
                  </>
                )}
                <Link className="explore-taste-link" to="/swipe">
                  {swipeLikes >= 10 ? 'Refine in taste test' : '1-min taste test'} <ArrowRight size={14} />
                </Link>
              </div>
            )}
          </div>
        ) : (
          textResult &&
          textResult.artists.length > 0 && (
            <div className="search-artists">
              {textResult.artists.slice(0, 5).map(artist => (
                <button
                  key={artist.name}
                  type="button"
                  className="pill"
                  onClick={() => setSearchQuery(artist.name)}
                >
                  {artist.name} ({artist.count})
                </button>
              ))}
              <button
                type="button"
                className="pill"
                onClick={() => openSimilarToArtist(textResult.artists[0].name)}
              >
                <Sparkles size={13} />
                More visually like {textResult.artists[0].name}
              </button>
            </div>
          )
        )}
      </div>

      {selectedStyle ? (
        <>
          <div className="search-summary">
            <span>
              {styleEntries.length > 0 ? (
                <>
                  {styleEntries.length}
                  {styleEntries.length >= 160 ? '+' : ''} paintings in <strong>{selectedStyle}</strong>
                </>
              ) : (
                <>No paintings found in <strong>{selectedStyle}</strong>.</>
              )}
            </span>
            <div className="search-summary__actions">
              <button className="text-link" type="button" onClick={() => setSearchQuery(selectedStyle, 'visual')}>
                Search visually
              </button>
              <button className="text-link" type="button" onClick={clearSearch}>
                Back to Explore
              </button>
            </div>
          </div>
          {styleEntries.length > 0 && (
            <MasonryWall
              entries={styleEntries}
              renderCard={entry => <PaintingCard painting={entry.painting} />}
            />
          )}
        </>
      ) : similarArtist ? (
        <>
          <div className="search-summary">
            <span>
              Paintings visually similar to <strong>{similarArtist}</strong> ({similarEntries.length})
            </span>
            <div className="search-summary__actions">
              <button className="text-link" type="button" onClick={() => setSearchQuery(similarArtist)}>
                Show works by {similarArtist}
              </button>
              <button className="text-link" type="button" onClick={clearSearch}>
                Back to Explore
              </button>
            </div>
          </div>
          <MasonryWall
            entries={similarEntries}
            renderCard={entry => <PaintingCard painting={entry.painting} />}
          />
        </>
      ) : query.trim() ? (
        <>
          <div className="search-summary">
            <span>
              {visualLoading && searchEntries.length === 0
                ? `Searching visually for “${query.trim()}”...`
                : searchEntries.length === 0
                  ? `No paintings found for “${query.trim()}”.`
                  : activeSearchKind === 'visual'
                    ? `Visual matches for “${query.trim()}”`
                    : activeSearchKind === 'style' && textResult?.style
                      ? `${searchEntries.length}${searchEntries.length >= 160 ? '+' : ''} paintings in ${textResult.style}`
                      : `${searchEntries.length}${searchEntries.length >= 160 ? '+' : ''} artist & title matches for “${query.trim()}”`}
            </span>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {Number(hasVisualReady) + Number(styleCount > 0) + Number(textCount > 0) > 1 && (
                <>
                  {hasVisualReady && (
                    <button
                      type="button"
                      className={`pill${activeSearchKind === 'visual' ? ' is-active' : ''}`}
                      onClick={() => setSearchMode('visual')}
                    >
                      Visual match
                    </button>
                  )}
                  {styleCount > 0 && textResult?.style && (
                    <button
                      type="button"
                      className={`pill${activeSearchKind === 'style' ? ' is-active' : ''}`}
                      onClick={() => setSearchMode('style')}
                    >
                      School &amp; style ({styleCount})
                    </button>
                  )}
                  {textCount > 0 && (
                    <button
                      type="button"
                      className={`pill${activeSearchKind === 'text' ? ' is-active' : ''}`}
                      onClick={() => setSearchMode('text')}
                    >
                      Title &amp; artist ({textCount})
                    </button>
                  )}
                </>
              )}
              <button className="text-link" type="button" onClick={clearSearch}>
                Clear search
              </button>
            </div>
          </div>
          {searchEntries.length > 0 && (
            <MasonryWall
              entries={searchEntries}
              renderCard={entry => <PaintingCard painting={entry.painting} />}
            />
          )}
        </>
      ) : tab === 'boards' ? (
        <section className="curated-section">
          <div className="board-grid">
            {curated.map(board => (
              <Link key={board.slug} className="board-card" to={`/boards/curated/${board.slug}`}>
                <span className="board-card__collage">
                  {[0, 1, 2].map(idx => (
                    <span className="board-card__cell" key={idx}>
                      {board.covers[idx] && (
                        <img src={`/images/swipe-wall/${board.covers[idx]}`} alt="" loading="lazy" />
                      )}
                    </span>
                  ))}
                </span>
                <span className="board-card__title">{board.name}</span>
                <span className="board-card__sub">
                  {board.count} paintings · {board.subtitle}
                </span>
              </Link>
            ))}
          </div>

          {featured.length > 0 && (
            <>
              <h2 className="section-heading">Featured boards</h2>
              <div className="board-grid">
                {featured.map(board => (
                  <Link key={board.shareCode} className="board-card" to={`/b/${board.shareCode}`}>
                    <span className="board-card__collage">
                      {[0, 1, 2].map(idx => (
                        <span className="board-card__cell" key={idx}>
                          {board.covers[idx] && (
                            <img src={`/images/swipe-wall/${board.covers[idx]}`} alt="" loading="lazy" />
                          )}
                        </span>
                      ))}
                    </span>
                    <span className="board-card__title">{board.name}</span>
                    <span className="board-card__sub">
                      {board.count} paintings{board.ownerHandle ? ` · by @${board.ownerHandle}` : ''}
                    </span>
                  </Link>
                ))}
              </div>
            </>
          )}
        </section>
      ) : (
        <MasonryWall
          entries={feedEntries}
          hasMore={true}
          onLoadMore={loadMoreFeed}
          renderCard={entry => (
            <PaintingCard
              painting={entry.painting}
              corner="less"
              onCorner={() => {
                setFeedEntries(prev => prev.filter(e => e.painting.file !== entry.painting.file));
                void hidePainting(entry.painting.file, () => {
                  setFeedEntries(prev => [entry, ...prev]);
                });
              }}
              onIgnored={
                entry.seedRow != null
                  ? () => {
                      const prev = fatigueRef.current.get(entry.seedRow!) ?? 0;
                      fatigueRef.current.set(entry.seedRow!, prev + 1);
                    }
                  : undefined
              }
            />
          )}
        />
      )}
    </main>
  );
}
