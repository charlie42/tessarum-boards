import { LogOut, User } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext';

export function Header() {
  const { pathname } = useLocation();
  const { user, state, openAuthModal, signOut } = useApp();
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);

  const isExplore = pathname === '/boards' || pathname.startsWith('/boards/curated');
  const isSwipe = pathname === '/boards/swipe' || pathname === '/swipe';
  const isSaved = pathname === '/boards/saved' || pathname.startsWith('/boards/board/');
  const isDocs = pathname === '/boards/docs';
  const isAbout = pathname === '/boards/about';

  return (
    <header className="header">
      <Link className="header__mark" to="/boards">
        Tessarum Boards
      </Link>

      <nav className="header__nav" aria-label="Main">
        <Link to="/boards" className={isExplore ? 'is-active' : undefined}>
          Explore
        </Link>
        <Link to="/swipe" className={isSwipe ? 'is-active' : undefined}>
          Taste test
        </Link>
        <Link to="/boards/saved" className={isSaved ? 'is-active' : undefined}>
          My boards
        </Link>
        <Link to="/boards/about" className={isAbout ? 'is-active' : undefined}>
          About
        </Link>
        <Link to="/boards/docs" className={isDocs ? 'is-active' : undefined}>
          API
        </Link>
      </nav>

      <div className="header__right">
        {user ? (
          <>
            <Link
              className="header__user"
              to={state?.handle ? `/u/${state.handle}` : '/boards/saved'}
              title={user.email}
            >
              <User size={13} />
              <span>{state?.handle ? `@${state.handle}` : user.name || 'Account'}</span>
            </Link>
            <button
              className="header__icon-btn"
              type="button"
              disabled={signingOut}
              onClick={async () => {
                if (signingOutRef.current) return;
                signingOutRef.current = true;
                setSigningOut(true);
                try {
                  await signOut();
                } finally {
                  signingOutRef.current = false;
                  setSigningOut(false);
                }
              }}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={14} />
            </button>
          </>
        ) : (
          <button className="header__user" type="button" onClick={openAuthModal}>
            Sign in
          </button>
        )}
      </div>
    </header>
  );
}
