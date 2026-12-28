import { ArrowLeft, Check, Copy, Download, Share2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BoardPosterModal } from '../components/BoardPosterModal';
import { MasonryWall, type WallEntry } from '../components/MasonryWall';
import { PaintingCard } from '../components/PaintingCard';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import type { CuratedBoardDetail, SharedBoardView } from '../lib/types';

interface BoardPageProps {
  kind: 'own' | 'shared' | 'curated';
}

export function BoardPage({ kind }: BoardPageProps) {
  const params = useParams();
  const navigate = useNavigate();
  const {
    paintings,
    byFile,
    taste,
    state,
    user,
    renameBoard,
    deleteBoard,
    removeFromBoard,
    setBoardSharing,
    openAuthModal
  } = useApp();

  const [sharedData, setSharedData] = useState<SharedBoardView | null>(null);
  const [curatedData, setCuratedData] = useState<CuratedBoardDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteBusyRef = useRef(false);
  const [deleted, setDeleted] = useState(false);

  const [shareOpen, setShareOpen] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);
  const closePoster = useCallback(() => setPosterOpen(false), []);
  const [copied, setCopied] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [ideaEntries, setIdeaEntries] = useState<WallEntry[]>([]);
  const nextIdeasRef = useRef<((taken: Set<number>, screen: number[], count: number) => number[]) | null>(null);
  const takenRef = useRef<Set<number>>(new Set());
  const screenRef = useRef<number[]>([]);

  const ownBoard = kind === 'own' && state ? state.boards.find(b => b.id === params.id) ?? null : null;

  useEffect(() => {
    let alive = true;
    setNotFound(false);
    deleteBusyRef.current = false;
    setDeleteBusy(false);
    setDeleted(false);
    setSharedData(null);
    setCuratedData(null);
    setShareOpen(false);
    setPosterOpen(false);
    setRenaming(false);
    setConfirmDelete(false);
    window.scrollTo({ top: 0 });

    if (kind === 'shared' && params.code) {
      void api
        .getSharedBoard(params.code)
        .then(data => {
          if (alive) setSharedData(data);
        })
        .catch(() => {
          if (alive) setNotFound(true);
        });
    } else if (kind === 'curated' && params.slug) {
      void api
        .getCuratedBoard(params.slug)
        .then(data => {
          if (alive) setCuratedData(data);
        })
        .catch(() => {
          if (alive) setNotFound(true);
        });
    }
    return () => {
      alive = false;
    };
  }, [kind, params.id, params.code, params.slug]);

  const boardFiles = useMemo<string[]>(() => {
    if (kind === 'own' && ownBoard) {
      return Object.entries(ownBoard.files)
        .sort((a, b) => b[1] - a[1])
        .map(([f]) => f);
    }
    if (kind === 'shared' && sharedData) return sharedData.files;
    if (kind === 'curated' && curatedData) return curatedData.files;
    return [];
  }, [kind, ownBoard, sharedData, curatedData]);

  const entries = useMemo<WallEntry[]>(
    () =>
      boardFiles
        .map(f => byFile.get(f))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map(painting => ({ painting })),
    [boardFiles, byFile]
  );

  const posterFiles = useMemo(() => entries.map(e => e.painting.file), [entries]);

  const loadMoreIdeas = useCallback(() => {
    if (!nextIdeasRef.current) return;
    const rows = nextIdeasRef.current(takenRef.current, screenRef.current, 16);
    if (!rows.length) return;
    setIdeaEntries(prev => [
      ...prev,
      ...rows.map(r => ({ painting: paintings[r] })).filter(e => Boolean(e.painting))
    ]);
  }, [paintings]);

  // Seed More Ideas when opening a board (or when remote board data arrives),
  // NOT on every individual "+ Add" click so the ideas grid stays steady and keeps "Added".
  const boardKey =
    kind === 'own'
      ? `own:${params.id ?? ''}:${ownBoard ? '1' : '0'}`
      : kind === 'shared'
        ? `shared:${sharedData?.shareCode ?? ''}`
        : `curated:${curatedData?.slug ?? ''}`;

  useEffect(() => {
    if (!taste || !state) return;
    if (kind === 'shared' && !sharedData) return;
    if (kind === 'curated' && !curatedData) return;
    if (kind === 'own' && !ownBoard) return;

    const memberRows = boardFiles
      .map(f => byFile.get(f)?.row)
      .filter((r): r is number => r !== undefined);
    const seedRows =
      memberRows.length > 0
        ? memberRows
        : Object.keys(state.saved)
            .map(f => byFile.get(f)?.row)
            .filter((r): r is number => r !== undefined);

    if (!seedRows.length) {
      setIdeaEntries([]);
      nextIdeasRef.current = null;
      return;
    }

    nextIdeasRef.current = taste.ideas(seedRows);
    const blocked = new Set<number>(memberRows);
    for (const p of paintings) if (state.hidden[p.file]) blocked.add(p.row);
    takenRef.current = blocked;
    screenRef.current = [];
    setIdeaEntries([]);
    loadMoreIdeas();
  }, [taste, boardKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (deleted) return null;

  if (notFound || (kind === 'own' && state && !ownBoard)) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">This board is not available.</p>
        <p style={{ textAlign: 'center' }}>
          <Link className="btn btn--ghost" to="/boards">
            Back to Explore
          </Link>
        </p>
      </main>
    );
  }

  const title =
    kind === 'own'
      ? ownBoard?.name ?? ''
      : kind === 'shared'
        ? sharedData?.name ?? 'Loading...'
        : curatedData?.name ?? 'Loading...';

  const eyebrow =
    kind === 'shared'
      ? sharedData?.ownerHandle
        ? `Curated by @${sharedData.ownerHandle}`
        : 'Shared board'
      : kind === 'curated'
        ? 'Curated board'
        : null;

  const shareUrl = ownBoard?.shareCode ? `${window.location.origin}/b/${ownBoard.shareCode}` : '';

  const countLabel = `${entries.length} ${entries.length === 1 ? 'painting' : 'paintings'}`;
  const posterHandle = kind === 'own' ? state?.handle : kind === 'shared' ? sharedData?.ownerHandle : null;
  const posterButton = entries.length > 0 && (
    <button className="text-link" type="button" aria-label="Download poster" onClick={() => setPosterOpen(true)}>
      <Download size={13} />
      {kind === 'own' ? (
        <>
          <span className="board-header__poster-long">Download poster</span>
          <span className="board-header__poster-short">Poster</span>
        </>
      ) : (
        'Download poster'
      )}
    </button>
  );

  async function openShare() {
    if (!ownBoard) return;
    if (shareOpen) {
      setShareOpen(false);
      return;
    }
    setShareOpen(true);
    if (!ownBoard.shareCode) {
      await setBoardSharing(ownBoard.id, { shared: true });
    }
  }

  return (
    <main className="main">
      <p className="back-row">
        <Link className="text-link" to={kind === 'own' ? '/boards/saved' : '/boards?tab=boards'}>
          <ArrowLeft size={14} /> {kind === 'own' ? 'My boards' : 'Curated boards'}
        </Link>
      </p>

      <header className="board-header">
        {eyebrow && (
          <p className="board-header__eyebrow">
            {kind === 'shared' && sharedData?.ownerHandle ? (
              <Link className="text-link" to={`/u/${sharedData.ownerHandle}`}>
                {eyebrow}
              </Link>
            ) : (
              eyebrow
            )}
          </p>
        )}

        {renaming && ownBoard ? (
          <form
            onSubmit={e => {
              e.preventDefault();
              if (draftName.trim()) void renameBoard(ownBoard.id, draftName.trim());
              setRenaming(false);
            }}
            style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginBottom: 10 }}
          >
            <input
              className="field"
              style={{ maxWidth: 360, textAlign: 'center', fontSize: 'clamp(16px, 4.5vw, 22px)' }}
              maxLength={60}
              value={draftName}
              onChange={e => setDraftName(e.target.value)}
              autoFocus
            />
            <button className="btn btn--sm" type="submit">
              Save
            </button>
          </form>
        ) : (
          <h1 className="board-header__title">{title}</h1>
        )}

        <p className="board-header__sub">
          {countLabel}
          {kind === 'curated' && curatedData?.subtitle ? ` · ${curatedData.subtitle}` : ''}
        </p>

        {kind === 'own' && ownBoard && (
          <div className="board-header__tools">
            <button className="text-link" type="button" onClick={() => void openShare()}>
              <Share2 size={13} /> {ownBoard.shareCode ? 'Shared' : 'Share'}
            </button>
            {posterButton}
            <button
              className="text-link"
              type="button"
              onClick={() => {
                setDraftName(ownBoard.name);
                setRenaming(true);
              }}
            >
              Rename
            </button>
            <button
              className="text-link"
              type="button"
              disabled={deleteBusy}
              onClick={async () => {
                if (deleteBusyRef.current) return;
                if (!confirmDelete) {
                  setConfirmDelete(true);
                  return;
                }
                deleteBusyRef.current = true;
                setDeleteBusy(true);
                const ok = await deleteBoard(ownBoard.id);
                if (ok) {
                  setDeleted(true);
                  navigate('/boards/saved', { replace: true });
                } else {
                  deleteBusyRef.current = false;
                  setDeleteBusy(false);
                  setConfirmDelete(false);
                }
              }}
            >
              {deleteBusy
                ? 'Deleting...'
                : confirmDelete
                  ? 'Confirm delete (paintings stay saved)'
                  : 'Delete board'}
            </button>
          </div>
        )}
        {kind !== 'own' && posterButton && <div className="board-header__tools">{posterButton}</div>}
      </header>

      {posterOpen && entries.length > 0 && (
        <BoardPosterModal
          title={title}
          subtitle={posterHandle ? `${countLabel} · @${posterHandle}` : countLabel}
          files={posterFiles}
          shareUrl={kind === 'own' ? shareUrl || undefined : window.location.href}
          onClose={closePoster}
        />
      )}

      {kind === 'own' && ownBoard && shareOpen && (
        <div className="share-panel">
          {ownBoard.shareCode ? (
            <>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Read-only link. Anyone with this link can view this board, but cannot change it.
              </p>
              <div className="share-panel__row">
                <input
                  className="field"
                  readOnly
                  value={shareUrl}
                  onFocus={e => e.currentTarget.select()}
                />
                <button
                  className="btn btn--sm"
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(shareUrl).catch(() => {});
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                {user ? (
                  <label className="share-panel__toggle">
                    <input
                      type="checkbox"
                      checked={ownBoard.isPublic}
                      onChange={e => void setBoardSharing(ownBoard.id, { shared: true, isPublic: e.target.checked })}
                    />
                    <span>Show on my public profile (public boards may be featured on Explore)</span>
                  </label>
                ) : (
                  <span className="muted" style={{ fontSize: 13.5 }}>
                    <button className="text-link" type="button" onClick={openAuthModal}>
                      Sign in
                    </button>{' '}
                    to show this board on a public profile.
                  </span>
                )}
                <button
                  className="text-link"
                  type="button"
                  onClick={() => void setBoardSharing(ownBoard.id, { shared: false })}
                >
                  Turn off link
                </button>
              </div>
            </>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Link is turned off.{' '}
              <button
                className="text-link"
                type="button"
                onClick={() => void setBoardSharing(ownBoard.id, { shared: true })}
              >
                Create share link
              </button>
            </p>
          )}
        </div>
      )}

      {entries.length === 0 ? (
        <p className="empty-note">No paintings on this board yet. Add some from below or from Explore.</p>
      ) : (
        <MasonryWall
          entries={entries}
          renderCard={entry => (
            <PaintingCard
              painting={entry.painting}
              corner={kind === 'own' && ownBoard ? 'remove' : undefined}
              onCorner={
                kind === 'own' && ownBoard
                  ? () => void removeFromBoard(ownBoard.id, entry.painting.file, true)
                  : undefined
              }
            />
          )}
        />
      )}

      {ideaEntries.length > 0 && (
        <>
          <h2 className="section-heading">
            {kind === 'own' ? 'More ideas for this board' : 'More paintings like this board'}
          </h2>
          <MasonryWall
            entries={ideaEntries}
            hasMore={true}
            onLoadMore={loadMoreIdeas}
            renderCard={entry => (
              <PaintingCard
                painting={entry.painting}
                mode={kind === 'own' && ownBoard ? 'idea' : 'default'}
                targetBoardId={kind === 'own' && ownBoard ? ownBoard.id : undefined}
              />
            )}
          />
        </>
      )}
    </main>
  );
}
