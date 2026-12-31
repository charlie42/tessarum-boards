import type {
  BoardRecord,
  CuratedBoardDetail,
  CuratedBoardSummary,
  PaintingAbout,
  PublicBoardSummary,
  PublicProfileView,
  SharedBoardView,
  SharedTasteCard,
  UserAccount,
  UserState
} from './types';

const API = '/boards/api';

export type NoteEvent =
  | 'card/download'
  | 'card/copy-image'
  | 'card/copy-link'
  | 'card/share'
  | 'poster/download'
  | 'poster/copy-image'
  | 'poster/share'
  | 'out/wallpaper'
  | 'out/museum'
  | 'out/pinterest';

function sendBeaconNote(event: NoteEvent): void {
  const url = `${API}/note/${event}`;
  try {
    if (navigator.sendBeacon?.(url)) return;
  } catch {
    // Fall back to keepalive fetch
  }
  void fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers
    }
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new Error(err?.error || err?.message || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  getConfig: () =>
    json<{
      googleEnabled: boolean;
      totalPaintings: number;
      visualSearch: boolean;
      passwordResetEnabled?: boolean;
    }>(`${API}/config`),
  visualSearch: (q: string, limit = 120, signal?: AbortSignal) =>
    json<{ available: boolean; rows: number[]; files?: string[] }>(
      `${API}/search/visual?q=${encodeURIComponent(q)}&limit=${limit}`,
      { signal }
    ),
  getState: () => json<{ state: UserState; user: UserAccount | null }>(`${API}/state`),

  savePainting: (file: string) =>
    json<{ ok: true }>(`${API}/saves`, { method: 'POST', body: JSON.stringify({ file }) }),
  unsavePainting: (file: string) =>
    json<void>(`${API}/saves/${encodeURIComponent(file)}`, { method: 'DELETE' }),

  createBoard: (name: string, file?: string) =>
    json<{ board: BoardRecord }>(`${API}/boards`, { method: 'POST', body: JSON.stringify({ name, file }) }),
  renameBoard: (id: string, name: string) =>
    json<{ ok: true }>(`${API}/boards/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  deleteBoard: (id: string) => json<void>(`${API}/boards/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addToBoard: (boardId: string, file: string) =>
    json<{ ok: true }>(`${API}/boards/${encodeURIComponent(boardId)}/items`, {
      method: 'PUT',
      body: JSON.stringify({ file })
    }),
  removeFromBoard: (boardId: string, file: string) =>
    json<void>(`${API}/boards/${encodeURIComponent(boardId)}/items/${encodeURIComponent(file)}`, {
      method: 'DELETE'
    }),

  setBoardSharing: (boardId: string, opts: { shared?: boolean; isPublic?: boolean }) =>
    json<{ shareCode: string | null; isPublic: boolean }>(`${API}/boards/${encodeURIComponent(boardId)}/share`, {
      method: 'PATCH',
      body: JSON.stringify(opts)
    }),

  setLikesSharing: (enabled: boolean) =>
    json<{ shareLikes: boolean; likesShareCode: string | null }>(`${API}/me/likes-share`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled })
    }),

  setProfile: (handle: string, displayName?: string) =>
    json<{ handle: string }>(`${API}/me/profile`, {
      method: 'PATCH',
      body: JSON.stringify({ handle, displayName })
    }),

  hidePainting: (file: string) =>
    json<{ ok: true }>(`${API}/hide`, { method: 'POST', body: JSON.stringify({ file }) }),
  unhidePainting: (file: string) =>
    json<void>(`${API}/hide/${encodeURIComponent(file)}`, { method: 'DELETE' }),

  markOpened: (file: string) =>
    json<void>(`${API}/open`, { method: 'POST', body: JSON.stringify({ file }) }).catch(() => {}),
  sendNote: sendBeaconNote,

  recordSwipe: (file: string, liked: boolean) =>
    json<{ ok: true }>(`${API}/swipe`, { method: 'POST', body: JSON.stringify({ file, liked }) }),
  undoSwipe: (file: string) =>
    json<void>(`${API}/swipe/${encodeURIComponent(file)}`, { method: 'DELETE' }),
  resetSwipes: () => json<void>(`${API}/swipe`, { method: 'DELETE' }),

  getSharedBoard: (code: string) => json<SharedBoardView>(`${API}/shared/${encodeURIComponent(code)}`),
  getCuratedList: () =>
    json<{ curated: CuratedBoardSummary[]; featured: PublicBoardSummary[] }>(`${API}/curated`),
  getCuratedBoard: (slug: string) => json<CuratedBoardDetail>(`${API}/curated/${encodeURIComponent(slug)}`),
  getProfile: (handle: string) => json<PublicProfileView>(`${API}/profile/${encodeURIComponent(handle)}`),
  createTasteCard: (files: string[], artists: string[], eraLabel: string | null) =>
    json<SharedTasteCard>(`${API}/taste-cards`, {
      method: 'POST',
      body: JSON.stringify({ files, artists, eraLabel })
    }),
  getTasteCard: (code: string) => json<SharedTasteCard>(`${API}/taste-cards/${encodeURIComponent(code)}`),
  getAbout: (file: string) => json<PaintingAbout>(`${API}/about/${encodeURIComponent(file)}`).catch(() => null),

  // Better Auth client endpoints
  signUpEmail: (email: string, password: string, name: string) =>
    json(`${API}/auth/sign-up/email`, {
      method: 'POST',
      body: JSON.stringify({ email, password, name })
    }),
  signInEmail: (email: string, password: string) =>
    json(`${API}/auth/sign-in/email`, {
      method: 'POST',
      body: JSON.stringify({ email, password })
    }),
  // Always succeeds for a valid address, whether or not an account exists for it.
  requestPasswordReset: (email: string, redirectTo: string) =>
    json<{ status: boolean }>(`${API}/auth/request-password-reset`, {
      method: 'POST',
      body: JSON.stringify({ email, redirectTo })
    }),
  resetPassword: (token: string, newPassword: string) =>
    json<{ status: boolean }>(`${API}/auth/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword, token })
    }),
  signInGoogle: async () => {
    const res = await json<{ url?: string }>(`${API}/auth/sign-in/social`, {
      method: 'POST',
      body: JSON.stringify({ provider: 'google', callbackURL: '/boards/saved' })
    });
    if (res.url) window.location.href = res.url;
  },
  signOut: () => json(`${API}/auth/sign-out`, { method: 'POST', body: JSON.stringify({}) })
};
