import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { buildCatalogSearch, type CatalogSearch } from '../lib/search';
import {
  createTasteEngine,
  decodeFeatures,
  decodeLookalikes,
  type FeatureSpace,
  type FeedSignals,
  type TasteEngine
} from '../lib/taste';
import type { BoardRecord, Painting, RawIndex, UserAccount, UserState } from '../lib/types';

interface ToastState {
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

interface LightboxItem {
  file: string;
  title: string;
  subtitle?: string;
}

export interface ExploreWallCache {
  entries: { painting: Painting; seedRow?: number | null }[];
  taken: number[];
  screen: number[];
  scrollY: number;
}

interface AppContextValue {
  ready: boolean;
  error: string | null;
  paintings: Painting[];
  byFile: Map<string, Painting>;
  lives: Record<string, string>;
  space: FeatureSpace | null;
  search: CatalogSearch | null;
  taste: TasteEngine | null;
  state: UserState | null;
  user: UserAccount | null;
  googleEnabled: boolean;
  modalOpen: boolean;
  fatigueRef: React.MutableRefObject<Map<number, number>>;
  exploreCacheRef: React.MutableRefObject<ExploreWallCache | null>;
  buildSignals: () => FeedSignals;
  boardsContaining: (file: string) => BoardRecord[];
  savePainting: (file: string) => Promise<void>;
  unsavePainting: (file: string) => Promise<void>;
  createBoard: (name: string, file?: string) => Promise<BoardRecord | null>;
  renameBoard: (id: string, name: string) => Promise<void>;
  deleteBoard: (id: string) => Promise<void>;
  toggleOnBoard: (boardId: string, file: string) => Promise<void>;
  addToBoard: (boardId: string, file: string) => Promise<void>;
  removeFromBoard: (boardId: string, file: string, withUndo?: boolean) => Promise<void>;
  setBoardSharing: (boardId: string, opts: { shared?: boolean; isPublic?: boolean }) => Promise<void>;
  setLikesSharing: (enabled: boolean) => Promise<void>;
  setProfile: (handle: string, displayName?: string) => Promise<void>;
  hidePainting: (file: string, onRestore?: () => void) => Promise<void>;
  markOpened: (file: string) => void;
  recordSwipe: (file: string, liked: boolean) => Promise<void>;
  undoSwipe: (file: string) => Promise<void>;
  resetSwipes: () => Promise<void>;
  refreshState: () => Promise<void>;
  signOut: () => Promise<void>;
  showToast: (message: string, onUndo?: () => void) => void;
  openLightbox: (item: LightboxItem) => void;
  openAuthModal: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const WEIGHT = { saved: 1.4, swipe: 0.85, opened: 0.35 };

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paintings, setPaintings] = useState<Painting[]>([]);
  const [lives, setLives] = useState<Record<string, string>>({});
  const [space, setSpace] = useState<FeatureSpace | null>(null);
  const [alike, setAlike] = useState<Uint16Array[] | null>(null);
  const [state, setState] = useState<UserState | null>(null);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [googleEnabled, setGoogleEnabled] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [lightbox, setLightbox] = useState<LightboxItem | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const fatigueRef = useRef<Map<number, number>>(new Map());
  const exploreCacheRef = useRef<ExploreWallCache | null>(null);

  const showToast = useCallback((message: string, onUndo?: () => void) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ message, undoLabel: onUndo ? 'Undo' : undefined, onUndo });
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const refreshState = useCallback(async () => {
    const res = await api.getState();
    setState(res.state);
    setUser(res.user);
  }, []);

  useEffect(() => {
    let alive = true;
    async function boot() {
      try {
        const fetchPair = async (cache: RequestCache) => {
          const [idxRes, embRes] = await Promise.all([
            fetch('/swipe/data/index.json', { cache }),
            fetch('/swipe/data/embeds.bin', { cache })
          ]);
          if (!idxRes.ok || !embRes.ok) throw new Error('Could not load painting catalogue.');
          return [await idxRes.json() as RawIndex, await embRes.arrayBuffer()] as const;
        };

        const [pair0, nearRes, livesRes, stateRes, cfgRes] = await Promise.all([
          fetchPair('default'),
          fetch('/swipe/data/near.bin').then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
          fetch('/swipe/data/lives.json').then(r => (r.ok ? r.json() : {})).catch(() => ({})),
          api.getState(),
          api.getConfig().catch(() => ({ googleEnabled: false, totalPaintings: 0 }))
        ]);

        let [index, bytes] = pair0;
        let nearBytes = nearRes;
        if (bytes.byteLength !== index.items.length * index.dims) {
          [index, bytes] = await fetchPair('reload');
          nearBytes = await fetch('/swipe/data/near.bin', { cache: 'reload' })
            .then(r => (r.ok ? r.arrayBuffer() : null))
            .catch(() => null);
        }

        if (!alive) return;
        const list: Painting[] = index.items.map((item, row) => ({
          row,
          file: item[0],
          title: item[1] || '',
          artist: item[2] || '',
          date: item[3] || '',
          museum: item[4] || '',
          page: item[5] || '',
          width: item[6] || 800,
          height: item[7] || 1000
        }));

        const decoded = decodeFeatures(index, bytes);
        const lookalikes = decodeLookalikes(decoded, bytes, nearBytes);

        setPaintings(list);
        setLives(livesRes as Record<string, string>);
        setSpace(decoded);
        setAlike(lookalikes);
        setState(stateRes.state);
        setUser(stateRes.user);
        setGoogleEnabled(cfgRes.googleEnabled);
        setReady(true);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Failed to load paintings.');
      }
    }
    void boot();
    return () => {
      alive = false;
    };
  }, []);

  const byFile = useMemo(() => new Map(paintings.map(p => [p.file, p])), [paintings]);
  const search = useMemo(() => (paintings.length ? buildCatalogSearch(paintings) : null), [paintings]);
  const taste = useMemo(
    () => (space && paintings.length ? createTasteEngine(space, paintings, alike) : null),
    [space, paintings, alike]
  );

  const buildSignals = useCallback((): FeedSignals => {
    if (!state) return { positives: [], negatives: [] };
    const by = new Map<number, { row: number; weight: number; time: number }>();
    const addPos = (file: string, weight: number, time: number) => {
      const p = byFile.get(file);
      if (!p || state.hidden[file]) return;
      const prev = by.get(p.row);
      by.set(p.row, {
        row: p.row,
        weight: Math.max(weight, prev?.weight ?? 0),
        time: Math.max(time, prev?.time ?? 0)
      });
    };

    state.swipeYes.forEach((file, idx) => addPos(file, WEIGHT.swipe, idx + 1));
    const swipeThreshold = state.swipeYes.length + 1;
    for (const [file, time] of Object.entries(state.opened)) addPos(file, WEIGHT.opened, time);
    for (const [file, time] of Object.entries(state.saved)) addPos(file, WEIGHT.saved, time);

    let fresh = 0;
    const positives = [...by.values()]
      .sort((a, b) => b.time - a.time)
      .map(entry => ({
        ...entry,
        age: entry.time > swipeThreshold ? fresh++ : Infinity
      }));

    const negatives = [
      ...Object.entries(state.hidden)
        .sort((a, b) => b[1] - a[1])
        .map(([file, time]) => ({ row: byFile.get(file)?.row, strong: true, time }))
        .filter((x): x is { row: number; strong: boolean; time: number } => x.row !== undefined),
      ...state.swipeNo
        .map(file => byFile.get(file)?.row)
        .filter((row): row is number => row !== undefined && !by.has(row))
        .map(row => ({ row, strong: false }))
    ];

    return { positives, negatives };
  }, [state, byFile]);

  const boardsContaining = useCallback(
    (file: string) => (state ? state.boards.filter(b => Boolean(b.files[file])) : []),
    [state]
  );

  const savePainting = useCallback(async (file: string) => {
    const now = Date.now();
    setState(prev => {
      if (!prev) return prev;
      const hidden = { ...prev.hidden };
      delete hidden[file];
      return { ...prev, saved: { ...prev.saved, [file]: now }, hidden };
    });
    try {
      await api.savePainting(file);
    } catch {
      showToast('Could not save right now.');
    }
  }, [showToast]);

  const unsavePainting = useCallback(async (file: string) => {
    setState(prev => {
      if (!prev) return prev;
      const saved = { ...prev.saved };
      delete saved[file];
      const boards = prev.boards.map(b => {
        if (!b.files[file]) return b;
        const files = { ...b.files };
        delete files[file];
        return { ...b, files };
      });
      return { ...prev, saved, boards };
    });
    await api.unsavePainting(file).catch(() => {});
  }, []);

  const createBoard = useCallback(async (name: string, file?: string) => {
    try {
      const { board } = await api.createBoard(name, file);
      setState(prev => {
        if (!prev) return prev;
        const saved = file ? { ...prev.saved, [file]: prev.saved[file] ?? Date.now() } : prev.saved;
        return { ...prev, saved, boards: [board, ...prev.boards] };
      });
      return board;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create board.');
      return null;
    }
  }, [showToast]);

  const renameBoard = useCallback(async (id: string, name: string) => {
    setState(prev =>
      prev ? { ...prev, boards: prev.boards.map(b => (b.id === id ? { ...b, name } : b)) } : prev
    );
    await api.renameBoard(id, name).catch(() => {});
  }, []);

  const deleteBoard = useCallback(async (id: string) => {
    setState(prev => (prev ? { ...prev, boards: prev.boards.filter(b => b.id !== id) } : prev));
    await api.deleteBoard(id).catch(() => {});
  }, []);

  const addToBoard = useCallback(async (boardId: string, file: string) => {
    const now = Date.now();
    setState(prev => {
      if (!prev) return prev;
      const hidden = { ...prev.hidden };
      delete hidden[file];
      return {
        ...prev,
        hidden,
        saved: { ...prev.saved, [file]: prev.saved[file] ?? now },
        boards: prev.boards.map(b =>
          b.id === boardId ? { ...b, files: { ...b.files, [file]: now }, updatedAt: now } : b
        )
      };
    });
    await api.addToBoard(boardId, file).catch(() => {});
  }, []);

  const removeFromBoard = useCallback(
    async (boardId: string, file: string, withUndo = false) => {
      const boardName = state?.boards.find(b => b.id === boardId)?.name ?? 'board';
      setState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          boards: prev.boards.map(b => {
            if (b.id !== boardId) return b;
            const files = { ...b.files };
            delete files[file];
            return { ...b, files };
          })
        };
      });
      await api.removeFromBoard(boardId, file).catch(() => {});
      if (withUndo) {
        showToast(`Removed from ${boardName}.`, () => {
          void addToBoard(boardId, file);
        });
      }
    },
    [state, showToast, addToBoard]
  );

  const toggleOnBoard = useCallback(
    async (boardId: string, file: string) => {
      const has = Boolean(state?.boards.find(b => b.id === boardId)?.files[file]);
      if (has) await removeFromBoard(boardId, file, false);
      else await addToBoard(boardId, file);
    },
    [state, addToBoard, removeFromBoard]
  );

  const setBoardSharing = useCallback(
    async (boardId: string, opts: { shared?: boolean; isPublic?: boolean }) => {
      try {
        const updated = await api.setBoardSharing(boardId, opts);
        setState(prev =>
          prev
            ? {
                ...prev,
                boards: prev.boards.map(b =>
                  b.id === boardId ? { ...b, shareCode: updated.shareCode, isPublic: updated.isPublic } : b
                )
              }
            : prev
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update board sharing.');
      }
    },
    [showToast]
  );

  const setLikesSharing = useCallback(async (enabled: boolean) => {
    const updated = await api.setLikesSharing(enabled);
    setState(prev =>
      prev ? { ...prev, shareLikes: updated.shareLikes, likesShareCode: updated.likesShareCode } : prev
    );
  }, []);

  const setProfile = useCallback(async (handle: string, displayName?: string) => {
    const res = await api.setProfile(handle, displayName);
    setState(prev =>
      prev ? { ...prev, handle: res.handle, displayName: displayName ?? prev.displayName } : prev
    );
  }, []);

  const hidePainting = useCallback(
    async (file: string, onRestore?: () => void) => {
      const prevSaved = state?.saved[file];
      const prevBoardIds = state?.boards.filter(b => b.files[file]).map(b => b.id) ?? [];
      setState(prev => {
        if (!prev) return prev;
        const saved = { ...prev.saved };
        delete saved[file];
        const boards = prev.boards.map(b => {
          if (!b.files[file]) return b;
          const files = { ...b.files };
          delete files[file];
          return { ...b, files };
        });
        return { ...prev, saved, boards, hidden: { ...prev.hidden, [file]: Date.now() } };
      });
      await api.hidePainting(file).catch(() => {});
      showToast("Hidden. You'll see less like it.", () => {
        void api.unhidePainting(file);
        setState(prev => {
          if (!prev) return prev;
          const hidden = { ...prev.hidden };
          delete hidden[file];
          const saved = prevSaved ? { ...prev.saved, [file]: prevSaved } : prev.saved;
          const boards = prev.boards.map(b =>
            prevBoardIds.includes(b.id) ? { ...b, files: { ...b.files, [file]: Date.now() } } : b
          );
          return { ...prev, hidden, saved, boards };
        });
        if (prevSaved) void api.savePainting(file);
        for (const bid of prevBoardIds) void api.addToBoard(bid, file);
        onRestore?.();
      });
    },
    [state, showToast]
  );

  const markOpened = useCallback((file: string) => {
    setState(prev => (prev ? { ...prev, opened: { ...prev.opened, [file]: Date.now() } } : prev));
    void api.markOpened(file);
  }, []);

  const recordSwipe = useCallback(async (file: string, liked: boolean) => {
    setState(prev => {
      if (!prev) return prev;
      const yes = prev.swipeYes.filter(f => f !== file);
      const no = prev.swipeNo.filter(f => f !== file);
      if (liked) yes.push(file);
      else no.push(file);
      return { ...prev, swipeYes: yes, swipeNo: no };
    });
    await api.recordSwipe(file, liked).catch(() => {});
  }, []);

  const undoSwipe = useCallback(async (file: string) => {
    setState(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        swipeYes: prev.swipeYes.filter(f => f !== file),
        swipeNo: prev.swipeNo.filter(f => f !== file)
      };
    });
    await api.undoSwipe(file).catch(() => {});
  }, []);

  const resetSwipes = useCallback(async () => {
    setState(prev => (prev ? { ...prev, swipeYes: [], swipeNo: [] } : prev));
    await api.resetSwipes().catch(() => {});
  }, []);

  const signOut = useCallback(async () => {
    await api.signOut().catch(() => {});
    await refreshState();
    showToast('Signed out.');
  }, [refreshState, showToast]);

  return (
    <AppContext.Provider
      value={{
        ready,
        error,
        paintings,
        byFile,
        lives,
        space,
        search,
        taste,
        state,
        user,
        googleEnabled,
        modalOpen: Boolean(lightbox || authModalOpen),
        fatigueRef,
        exploreCacheRef,
        buildSignals,
        boardsContaining,
        savePainting,
        unsavePainting,
        createBoard,
        renameBoard,
        deleteBoard,
        toggleOnBoard,
        addToBoard,
        removeFromBoard,
        setBoardSharing,
        setLikesSharing,
        setProfile,
        hidePainting,
        markOpened,
        recordSwipe,
        undoSwipe,
        resetSwipes,
        refreshState,
        signOut,
        showToast,
        openLightbox: setLightbox,
        openAuthModal: () => setAuthModalOpen(true)
      }}
    >
      {children}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.onUndo && (
            <button
              className="text-link"
              type="button"
              onClick={() => {
                toast.onUndo?.();
                setToast(null);
              }}
            >
              {toast.undoLabel ?? 'Undo'}
            </button>
          )}
        </div>
      )}
      {lightbox && <LightboxPortal item={lightbox} onClose={() => setLightbox(null)} />}
      {authModalOpen && <AuthModalPortal onClose={() => setAuthModalOpen(false)} />}
    </AppContext.Provider>
  );
}

// Inline thin wrappers so AppProvider doesn't circularly import page components.
import { AuthModal } from '../components/AuthModal';
import { Lightbox } from '../components/Lightbox';

function LightboxPortal({ item, onClose }: { item: LightboxItem; onClose: () => void }) {
  return <Lightbox item={item} onClose={onClose} />;
}

function AuthModalPortal({ onClose }: { onClose: () => void }) {
  return <AuthModal onClose={onClose} />;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
