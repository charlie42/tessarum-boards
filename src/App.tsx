import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Header } from './components/Header';
import { AppProvider, useApp } from './context/AppContext';
import { AboutPage } from './pages/AboutPage';
import { ApiDocsPage } from './pages/ApiDocsPage';
import { BoardPage } from './pages/BoardPage';
import { ExplorePage } from './pages/ExplorePage';
import { PaintingPage } from './pages/PaintingPage';
import { ProfilePage } from './pages/ProfilePage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SavedPage } from './pages/SavedPage';
import { SwipePage } from './pages/SwipePage';
import { TasteCardPage } from './pages/TasteCardPage';

function AppRoutes() {
  const { ready, error } = useApp();

  if (error) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">{error}</p>
      </main>
    );
  }

  if (!ready) {
    return (
      <main className="main main--narrow">
        <p className="empty-note">Loading museum collection...</p>
      </main>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/boards" replace />} />
      <Route path="/boards" element={<ExplorePage />} />
      <Route path="/boards/swipe" element={<SwipePage />} />
      <Route path="/swipe" element={<SwipePage />} />
      <Route path="/boards/saved" element={<SavedPage />} />
      <Route path="/boards/board/:id" element={<BoardPage kind="own" />} />
      <Route path="/boards/curated/:slug" element={<BoardPage kind="curated" />} />
      <Route path="/boards/about" element={<AboutPage />} />
      <Route path="/boards/docs" element={<ApiDocsPage />} />
      <Route path="/boards/reset-password" element={<ResetPasswordPage />} />
      <Route path="/b/:code" element={<BoardPage kind="shared" />} />
      <Route path="/t/:code" element={<TasteCardPage />} />
      <Route path="/p/:file" element={<PaintingPage />} />
      <Route path="/u/:handle" element={<ProfilePage />} />
      <Route path="*" element={<Navigate to="/boards" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Header />
        <AppRoutes />
      </AppProvider>
    </BrowserRouter>
  );
}
