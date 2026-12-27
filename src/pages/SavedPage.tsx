import { Check, Copy, Globe, Lock, Share2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MasonryWall, type WallEntry } from '../components/MasonryWall';
import { PaintingCard } from '../components/PaintingCard';
import { useApp } from '../context/AppContext';

export function SavedPage() {
  const navigate = useNavigate();
  const {
    byFile,
    state,
    user,
    createBoard,
    setLikesSharing,
    setProfile,
    openAuthModal,
    showToast
  } = useApp();

  const [newBoardName, setNewBoardName] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const creatingBoardRef = useRef(false);
  const [filter, setFilter] = useState<'all' | 'unorganized'>('all');
  const [handleInput, setHandleInput] = useState(state?.handle ?? '');
  const [handleError, setHandleError] = useState<string | null>(null);
  const [copiedLikes, setCopiedLikes] = useState(false);

  useEffect(() => {
    setHandleInput(state?.handle ?? '');
  }, [state?.handle]);

  const savedEntries = useMemo<WallEntry[]>(() => {
    if (!state) return [];
    const onAnyBoard = new Set<string>();
    for (const b of state.boards) {
      for (const f of Object.keys(b.files)) onAnyBoard.add(f);
    }
    return Object.entries(state.saved)
      .sort((a, b) => b[1] - a[1])
      .filter(([file]) => filter === 'all' || !onAnyBoard.has(file))
      .map(([file]) => byFile.get(file))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map(painting => ({ painting }));
  }, [state, byFile, filter]);

  const unorganizedCount = useMemo(() => {
    if (!state) return 0;
    const onAnyBoard = new Set<string>();
    for (const b of state.boards) {
      for (const f of Object.keys(b.files)) onAnyBoard.add(f);
    }
    return Object.keys(state.saved).filter(f => !onAnyBoard.has(f)).length;
  }, [state]);

  if (!state) return null;

  const totalSaved = Object.keys(state.saved).length;

  async function handleCreateBoard(e: React.FormEvent) {
    e.preventDefault();
    if (creatingBoardRef.current) return;
    const name = newBoardName.trim();
    if (!name) return;
    creatingBoardRef.current = true;
    setCreatingBoard(true);
    try {
      const created = await createBoard(name);
      if (created) {
        setNewBoardName('');
        navigate(`/boards/board/${created.id}`);
      }
    } finally {
      creatingBoardRef.current = false;
      setCreatingBoard(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setHandleError(null);
    try {
      await setProfile(handleInput, user?.name);
      showToast('Public profile updated.');
    } catch (err) {
      setHandleError(err instanceof Error ? err.message : 'Could not update username.');
    }
  }

  const likesShareUrl =
    state.shareLikes && state.likesShareCode ? `${window.location.origin}/b/${state.likesShareCode}` : null;

  return (
    <main className="main">
      {!user ? (
        <div className="account-bar">
          <span>
            Saved on this device. Sign in to sync your boards across devices and claim a public curator profile.
          </span>
          <button className="btn btn--sm" type="button" onClick={openAuthModal}>
            Sign in / Create account
          </button>
        </div>
      ) : (
        <div className="account-bar">
          <div>
            <strong>{user.name || user.email}</strong>
            {state.handle ? (
              <>
                {' · '}
                <Link className="text-link" to={`/u/${state.handle}`}>
                  /u/{state.handle}
                </Link>
              </>
            ) : (
              <span className="muted"> · Choose a username for your public profile</span>
            )}
            {handleError && <p className="modal__error" style={{ marginTop: 6 }}>{handleError}</p>}
          </div>
          <form className="account-bar__form" onSubmit={handleSaveProfile}>
            <input
              className="field"
              style={{ width: 210, padding: '8px 12px', fontSize: 14 }}
              placeholder="username"
              value={handleInput}
              onChange={e => setHandleInput(e.target.value)}
            />
            <button className="btn btn--ghost btn--sm" type="submit">
              {state.handle ? 'Update' : 'Claim profile'}
            </button>
          </form>
        </div>
      )}

      <p className="section-heading" style={{ marginTop: 0, borderTop: 0, paddingTop: 0 }}>
        Your boards ({state.boards.length})
      </p>

      <div className="board-grid">
        {state.boards.map(board => {
          const files = Object.entries(board.files)
            .sort((a, b) => b[1] - a[1])
            .map(([f]) => f);
          return (
            <Link key={board.id} className="board-card" to={`/boards/board/${board.id}`}>
              <span className="board-card__collage">
                {[0, 1, 2].map(idx => (
                  <span className="board-card__cell" key={idx}>
                    {files[idx] && <img src={`/images/swipe-wall/${files[idx]}`} alt="" loading="lazy" />}
                  </span>
                ))}
              </span>
              <span className="board-card__title">
                <span>{board.name}</span>
                {board.isPublic ? (
                  <span title="Public board" style={{ display: 'inline-flex' }}>
                    <Globe size={12} className="muted" />
                  </span>
                ) : board.shareCode ? (
                  <span title="Shared by link" style={{ display: 'inline-flex' }}>
                    <Share2 size={12} className="muted" />
                  </span>
                ) : (
                  <span title="Private" style={{ display: 'inline-flex' }}>
                    <Lock size={11} className="muted" />
                  </span>
                )}
              </span>
              <span className="board-card__sub">
                {files.length} {files.length === 1 ? 'painting' : 'paintings'}
              </span>
            </Link>
          );
        })}

        <form className="board-card board-card--new" onSubmit={handleCreateBoard}>
          <label className="board-card__sub" htmlFor="new-board-input" style={{ textTransform: 'uppercase', letterSpacing: '0.1em' }}>
            New board
          </label>
          <input
            id="new-board-input"
            className="field"
            type="text"
            maxLength={60}
            placeholder="e.g. Quiet interiors"
            value={newBoardName}
            onChange={e => setNewBoardName(e.target.value)}
          />
          <button
            className="btn btn--ghost btn--sm"
            type="submit"
            disabled={creatingBoard || !newBoardName.trim()}
            style={{ alignSelf: 'flex-start' }}
          >
            {creatingBoard ? 'Creating...' : 'Create'}
          </button>
        </form>
      </div>

      <h2 className="section-heading">Saved paintings</h2>

      <div className="explore-strip">
        <div className="explore-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            className={`explore-tab${filter === 'all' ? ' is-active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All saved ({totalSaved})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'unorganized'}
            className={`explore-tab${filter === 'unorganized' ? ' is-active' : ''}`}
            onClick={() => setFilter('unorganized')}
          >
            Not on a board ({unorganizedCount})
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="text-link"
            onClick={() => void setLikesSharing(!state.shareLikes)}
          >
            <Share2 size={13} />
            {state.shareLikes ? 'Stop sharing saved paintings' : 'Share saved paintings'}
          </button>
          {likesShareUrl && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={async () => {
                await navigator.clipboard.writeText(likesShareUrl).catch(() => {});
                setCopiedLikes(true);
                setTimeout(() => setCopiedLikes(false), 2000);
              }}
            >
              {copiedLikes ? <Check size={12} /> : <Copy size={12} />}
              {copiedLikes ? 'Copied' : 'Copy link'}
            </button>
          )}
        </div>
      </div>

      {savedEntries.length === 0 ? (
        <p className="empty-note">
          {totalSaved === 0 ? (
            <>
              Nothing saved yet. Browse <Link className="text-link" to="/boards">Explore</Link> or take the{' '}
              <Link className="text-link" to="/boards/swipe">Taste test</Link>.
            </>
          ) : (
            'Every saved painting is already organized into a board.'
          )}
        </p>
      ) : (
        <MasonryWall
          entries={savedEntries}
          renderCard={entry => <PaintingCard painting={entry.painting} />}
        />
      )}
    </main>
  );
}
