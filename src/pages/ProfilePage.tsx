import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import type { PublicProfileView } from '../lib/types';

export function ProfilePage() {
  const { handle } = useParams();
  const [profile, setProfile] = useState<PublicProfileView | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let alive = true;
    setNotFound(false);
    setProfile(null);
    if (!handle) return;
    void api
      .getProfile(handle)
      .then(data => {
        if (alive) setProfile(data);
      })
      .catch(() => {
        if (alive) setNotFound(true);
      });
    return () => {
      alive = false;
    };
  }, [handle]);

  if (notFound) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">No curator profile found for @{handle}.</p>
        <p style={{ textAlign: 'center' }}>
          <Link className="btn btn--ghost" to="/boards">
            Back to Explore
          </Link>
        </p>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">Loading profile...</p>
      </main>
    );
  }

  return (
    <main className="main">
      <header className="board-header">
        <p className="board-header__eyebrow">Curator profile</p>
        <h1 className="board-header__title">{profile.displayName || `@${profile.handle}`}</h1>
        <p className="board-header__sub">
          @{profile.handle} · {profile.boards.length} public {profile.boards.length === 1 ? 'board' : 'boards'}
        </p>
      </header>

      {profile.boards.length === 0 && !profile.likes ? (
        <p className="empty-note">No public boards yet.</p>
      ) : (
        <div className="board-grid">
          {profile.likes && (
            <Link className="board-card" to={`/b/${profile.likes.shareCode}`}>
              <span className="board-card__collage">
                {[0, 1, 2].map(idx => (
                  <span className="board-card__cell" key={idx}>
                    {profile.likes?.covers[idx] && (
                      <img src={`/images/swipe-wall/${profile.likes.covers[idx]}`} alt="" loading="lazy" />
                    )}
                  </span>
                ))}
              </span>
              <span className="board-card__title">Saved paintings</span>
              <span className="board-card__sub">{profile.likes.count} paintings</span>
            </Link>
          )}
          {profile.boards.map(board => (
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
                {board.count} {board.count === 1 ? 'painting' : 'paintings'}
              </span>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
