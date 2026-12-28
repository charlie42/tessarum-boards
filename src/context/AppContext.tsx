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
  id: number;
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
  passwordResetEnabled: boolean;
  modalOpen: boolean;
  fatigueRef: React.MutableRefObject<Map<number, number>>;
  exploreCacheRef: React.MutableRefObject<ExploreWallCache | null>;
  buildSignals: () => FeedSignals;
  boardsContaining: (file: string) => BoardRecord[];
  savePainting: (file: string) => Promise<void>;
  unsavePainting: (file: string) => Promise<void>;
  createBoard: (name: string, file?: string) => Promise<BoardRecord | null>;
  renameBoard: (id: string, name: string) => Promise<void>;
  deleteBoard: (id: string) => Promise<boolean>;
  toggleOnBoard: (boardId: string, file: string) => Promise<void>;
  addToBoard: (boardId: string, file: string) => Promise<void>;
  removeFromBoard: (boardId: string, file: string, withUndo?: boolean) => Promise<void>;
  setBoardSharing: (boardId: string, opts: { shared?: boolean; isPublic?: boolean }) => Promise<void>;
  setLikesSharing: (enabled: boolean) => Promise<void>;
  setProfile: (handle: string, displayName?: string) => Promise<void>;
  hidePainting: (file: string, onRestore?: () => void) => Promise<void>;
  markOpened: (file: string) => void;
  recordSwipe: (file: string, liked: boolean) => Promise<boolean>;
  undoSwipe: (file: string) => Promise<boolean>;
  resetSwipes: () => Promise<boolean>;
  refreshState: () => Promise<void>;
  signOut: () => Promise<void>;
  showToast: (message: string, onUndo?: () => void) => void;
  openLightbox: (item: LightboxItem) => void;
  openAuthModal: () => void;
  openPasswordReset: () => void;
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
  const [passwordResetEnabled, setPasswordResetEnabled] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [lightbox, setLightbox] = useState<LightboxItem | null>(null);
  const [authModal, setAuthModal] = useState<AuthMode | null>(null);
  const fatigueRef = useRef<Map<number, number>>(new Map());
  const exploreCacheRef = useRef<ExploreWallCache | null>(null);
  const stateRef = useRef<UserState | null>(state);
  stateRef.current = state;
  const sessionGenRef = useRef(0);

  const showToast = useCallback((message: string, onUndo?: () => void) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, undoLabel: onUndo ? 'Undo' : undefined, onUndo });
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const refreshState = useCallback(async () => {
    const res = await api.getState();
    sessionGenRef.current += 1;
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
          api
            .getConfig()
            .catch(() => ({ googleEnabled: false, totalPaintings: 0, passwordResetEnabled: false }))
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
        setPasswordResetEnabled(Boolean(cfgRes.passwordResetEnabled));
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

  // Lightweight one-shot human-interaction beacon (no data, no cookies) so server log rollups
  // can confirm real visits alongside Upscaler's journal-board.
  useEffect(() => {
    const AWAY_MS = 30 * 60 * 1000;
    const EVENTS: (keyof WindowEventMap)[] = ['pointermove', 'pointerdown', 'wheel', 'touchstart', 'keydown'];
    let hiddenAt = 0;

    const sendHand = () => {
      try {
        if (navigator.sendBeacon?.('/boards/api/note/hand')) return;
      } catch {
        // Fall back to keepalive fetch
      }
      void fetch('/boards/api/note/hand', { method: 'POST', keepalive: true }).catch(() => {});
    };

    const onInteract = (event: Event) => {
      if (!event.isTrusted) return;
      for (const name of EVENTS) window.removeEventListener(name, onInteract, true);
      sendHand();
    };

    const arm = () => {
      for (const name of EVENTS) window.addEventListener(name, onInteract, { capture: true, passive: true });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) arm();
    };

    arm();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      for (const name of EVENTS) window.removeEventListener(name, onInteract, true);
      document.removeEventListener('visibilitychange', onVisibility);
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

  const savePainting = useCallback(
    async (file: string) => {
      const gen = sessionGenRef.current;
      const prevSaved = stateRef.current?.saved[file];
      const prevHidden = stateRef.current?.hidden[file];
      const now = Date.now();
      setState(prev => {
        if (!prev) return prev;
        const hidden = { ...prev.hidden };
        delete hidden[file];
        return { ...prev, saved: { ...prev.saved, [file]: now }, hidden };
      });
      try {
        await api.savePainting(file);
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        setState(prev => {
          if (!prev) return prev;
          const saved = { ...prev.saved };
          if (saved[file] === now) {
            if (prevSaved !== undefined) saved[file] = prevSaved;
            else delete saved[file];
          }
          const hidden = { ...prev.hidden };
          if (prevHidden !== undefined && hidden[file] === undefined && !saved[file]) {
            hidden[file] = prevHidden;
          }
          return { ...prev, saved, hidden };
        });
        showToast(err instanceof Error ? err.message : 'Could not save right now.');
      }
    },
    [showToast]
  );

  const unsavePainting = useCallback(
    async (file: string) => {
      const gen = sessionGenRef.current;
      const cur = stateRef.current;
      const prevSaved = cur?.saved[file];
      const prevBoardEntries = (cur?.boards ?? [])
        .filter(b => b.files[file] !== undefined)
        .map(b => [b.id, b.files[file]] as const);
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
      try {
        await api.unsavePainting(file);
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        const boardMap = new Map(prevBoardEntries);
        setState(prev => {
          if (!prev) return prev;
          const saved =
            prevSaved !== undefined && prev.saved[file] === undefined
              ? { ...prev.saved, [file]: prevSaved }
              : prev.saved;
          const boards = prev.boards.map(b => {
            const addedAt = boardMap.get(b.id);
            if (addedAt === undefined || b.files[file] !== undefined) return b;
            return { ...b, files: { ...b.files, [file]: addedAt } };
          });
          return { ...prev, saved, boards };
        });
        showToast(err instanceof Error ? err.message : 'Could not remove saved painting right now.');
      }
    },
    [showToast]
  );

  const createBoard = useCallback(async (name: string, file?: string) => {
    const gen = sessionGenRef.current;
    try {
      const { board } = await api.createBoard(name, file);
      if (sessionGenRef.current !== gen) return board;
      setState(prev => {
        if (!prev) return prev;
        const saved = file ? { ...prev.saved, [file]: prev.saved[file] ?? Date.now() } : prev.saved;
        return { ...prev, saved, boards: [board, ...prev.boards] };
      });
      return board;
    } catch (err) {
      if (sessionGenRef.current === gen) {
        showToast(err instanceof Error ? err.message : 'Could not create board.');
      }
      return null;
    }
  }, [showToast]);

  const renameBoard = useCallback(
    async (id: string, name: string) => {
      const trimmed = name.trim().slice(0, 60);
      if (!trimmed) return;
      const gen = sessionGenRef.current;
      const prevName = stateRef.current?.boards.find(b => b.id === id)?.name;
      setState(prev =>
        prev ? { ...prev, boards: prev.boards.map(b => (b.id === id ? { ...b, name: trimmed } : b)) } : prev
      );
      try {
        await api.renameBoard(id, trimmed);
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        if (prevName !== undefined) {
          setState(prev =>
            prev
              ? {
                  ...prev,
                  boards: prev.boards.map(b => (b.id === id && b.name === trimmed ? { ...b, name: prevName } : b))
                }
              : prev
          );
        }
        showToast(err instanceof Error ? err.message : 'Could not rename board right now.');
      }
    },
    [showToast]
  );

  const deleteBoard = useCallback(
    async (id: string) => {
      const gen = sessionGenRef.current;
      try {
        await api.deleteBoard(id);
        if (sessionGenRef.current === gen) {
          setState(prev => (prev ? { ...prev, boards: prev.boards.filter(b => b.id !== id) } : prev));
        }
        return true;
      } catch (err) {
        if (sessionGenRef.current === gen) {
          showToast(err instanceof Error ? err.message : 'Could not delete board right now.');
        }
        return false;
      }
    },
    [showToast]
  );

  const addToBoard = useCallback(
    async (boardId: string, file: string) => {
      const gen = sessionGenRef.current;
      const cur = stateRef.current;
      const prevSaved = cur?.saved[file];
      const prevHidden = cur?.hidden[file];
      const prevBoard = cur?.boards.find(b => b.id === boardId);
      const prevAddedAt = prevBoard?.files[file];
      const prevUpdatedAt = prevBoard?.updatedAt;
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
      try {
        await api.addToBoard(boardId, file);
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        setState(prev => {
          if (!prev) return prev;
          const boards = prev.boards.map(b => {
            if (b.id !== boardId) return b;
            const files = { ...b.files };
            if (files[file] === now) {
              if (prevAddedAt !== undefined) files[file] = prevAddedAt;
              else delete files[file];
            }
            const updatedAt = b.updatedAt === now && prevUpdatedAt !== undefined ? prevUpdatedAt : b.updatedAt;
            return { ...b, files, updatedAt };
          });
          const saved = { ...prev.saved };
          const stillOnAnyBoard = boards.some(b => b.files[file] !== undefined);
          if (prevSaved === undefined && saved[file] === now && !stillOnAnyBoard) {
            delete saved[file];
          }
          const hidden = { ...prev.hidden };
          if (prevHidden !== undefined && hidden[file] === undefined && !saved[file]) {
            hidden[file] = prevHidden;
          }
          return { ...prev, hidden, saved, boards };
        });
        showToast(err instanceof Error ? err.message : 'Could not add to board right now.');
      }
    },
    [showToast]
  );

  const removeFromBoard = useCallback(
    async (boardId: string, file: string, withUndo = false) => {
      const gen = sessionGenRef.current;
      const board = stateRef.current?.boards.find(b => b.id === boardId);
      const boardName = board?.name ?? 'board';
      const prevAddedAt = board?.files[file];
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
      try {
        await api.removeFromBoard(boardId, file);
        if (withUndo && sessionGenRef.current === gen) {
          showToast(`Removed from ${boardName}.`, () => {
            void addToBoard(boardId, file);
          });
        }
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        if (prevAddedAt !== undefined) {
          setState(prev => {
            if (!prev) return prev;
            return {
              ...prev,
              boards: prev.boards.map(b =>
                b.id === boardId && b.files[file] === undefined
                  ? { ...b, files: { ...b.files, [file]: prevAddedAt } }
                  : b
              )
            };
          });
        }
        showToast(err instanceof Error ? err.message : 'Could not remove from board right now.');
      }
    },
    [showToast, addToBoard]
  );

  const toggleOnBoard = useCallback(
    async (boardId: string, file: string) => {
      const has = Boolean(stateRef.current?.boards.find(b => b.id === boardId)?.files[file]);
      if (has) await removeFromBoard(boardId, file, false);
      else await addToBoard(boardId, file);
    },
    [addToBoard, removeFromBoard]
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

  const setLikesSharing = useCallback(
    async (enabled: boolean) => {
      try {
        const updated = await api.setLikesSharing(enabled);
        setState(prev =>
          prev ? { ...prev, shareLikes: updated.shareLikes, likesShareCode: updated.likesShareCode } : prev
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update sharing right now.');
      }
    },
    [showToast]
  );

  const setProfile = useCallback(async (handle: string, displayName?: string) => {
    const res = await api.setProfile(handle, displayName);
    setState(prev =>
      prev ? { ...prev, handle: res.handle, displayName: displayName ?? prev.displayName } : prev
    );
  }, []);

  const hidePainting = useCallback(
    async (file: string, onRestore?: () => void) => {
      const gen = sessionGenRef.current;
      const cur = stateRef.current;
      const prevSaved = cur?.saved[file];
      const prevHidden = cur?.hidden[file];
      const prevBoardEntries = (cur?.boards ?? [])
        .filter(b => b.files[file] !== undefined)
        .map(b => [b.id, b.files[file]] as const);
      const now = Date.now();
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
        return { ...prev, saved, boards, hidden: { ...prev.hidden, [file]: now } };
      });
      try {
        await api.hidePainting(file);
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        const boardMap = new Map(prevBoardEntries);
        setState(prev => {
          if (!prev) return prev;
          const hidden = { ...prev.hidden };
          if (hidden[file] === now) {
            if (prevHidden !== undefined) hidden[file] = prevHidden;
            else delete hidden[file];
          }
          const saved =
            prevSaved !== undefined && prev.saved[file] === undefined
              ? { ...prev.saved, [file]: prevSaved }
              : prev.saved;
          const boards = prev.boards.map(b => {
            const addedAt = boardMap.get(b.id);
            if (addedAt === undefined || b.files[file] !== undefined) return b;
            return { ...b, files: { ...b.files, [file]: addedAt } };
          });
          return { ...prev, hidden, saved, boards };
        });
        onRestore?.();
        showToast(err instanceof Error ? err.message : 'Could not hide painting right now.');
        return;
      }
      if (sessionGenRef.current !== gen) return;
      showToast("Hidden. You'll see less like it.", () => {
        void (async () => {
          try {
            await api.unhidePainting(file);
            if (prevSaved !== undefined) await api.savePainting(file);
            for (const [bid] of prevBoardEntries) await api.addToBoard(bid, file);
            if (sessionGenRef.current !== gen) return;
            const boardMap = new Map(prevBoardEntries);
            setState(prev => {
              if (!prev) return prev;
              const hidden = { ...prev.hidden };
              delete hidden[file];
              const saved = prevSaved !== undefined ? { ...prev.saved, [file]: prevSaved } : prev.saved;
              const boards = prev.boards.map(b => {
                const addedAt = boardMap.get(b.id);
                return addedAt !== undefined ? { ...b, files: { ...b.files, [file]: addedAt } } : b;
              });
              return { ...prev, hidden, saved, boards };
            });
            onRestore?.();
          } catch {
            if (sessionGenRef.current !== gen) return;
            await refreshState().catch(() => {});
            showToast('Could not undo hide right now.');
          }
        })();
      });
    },
    [refreshState, showToast]
  );

  const markOpened = useCallback((file: string) => {
    setState(prev => (prev ? { ...prev, opened: { ...prev.opened, [file]: Date.now() } } : prev));
    void api.markOpened(file);
  }, []);

  const recordSwipe = useCallback(
    async (file: string, liked: boolean) => {
      const gen = sessionGenRef.current;
      const cur = stateRef.current;
      const prevYes = cur?.swipeYes.includes(file) ?? false;
      const prevNo = cur?.swipeNo.includes(file) ?? false;
      setState(prev => {
        if (!prev) return prev;
        const yes = prev.swipeYes.filter(f => f !== file);
        const no = prev.swipeNo.filter(f => f !== file);
        if (liked) yes.push(file);
        else no.push(file);
        return { ...prev, swipeYes: yes, swipeNo: no };
      });
      try {
        await api.recordSwipe(file, liked);
        return true;
      } catch (err) {
        if (sessionGenRef.current !== gen) return false;
        setState(prev => {
          if (!prev) return prev;
          const matchesThisSwipe = liked ? prev.swipeYes.includes(file) : prev.swipeNo.includes(file);
          if (!matchesThisSwipe) return prev;
          const yes = prev.swipeYes.filter(f => f !== file);
          const no = prev.swipeNo.filter(f => f !== file);
          if (prevYes) yes.push(file);
          else if (prevNo) no.push(file);
          return { ...prev, swipeYes: yes, swipeNo: no };
        });
        showToast(err instanceof Error ? err.message : 'Could not save swipe right now.');
        return false;
      }
    },
    [showToast]
  );

  const undoSwipe = useCallback(
    async (file: string) => {
      const gen = sessionGenRef.current;
      const cur = stateRef.current;
      const prevYes = cur?.swipeYes.includes(file) ?? false;
      const prevNo = cur?.swipeNo.includes(file) ?? false;
      setState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          swipeYes: prev.swipeYes.filter(f => f !== file),
          swipeNo: prev.swipeNo.filter(f => f !== file)
        };
      });
      try {
        await api.undoSwipe(file);
        return true;
      } catch (err) {
        if (sessionGenRef.current !== gen) return false;
        setState(prev => {
          if (!prev) return prev;
          if (prev.swipeYes.includes(file) || prev.swipeNo.includes(file)) return prev;
          const yes = prevYes ? [...prev.swipeYes, file] : prev.swipeYes;
          const no = prevNo ? [...prev.swipeNo, file] : prev.swipeNo;
          return { ...prev, swipeYes: yes, swipeNo: no };
        });
        showToast(err instanceof Error ? err.message : 'Could not undo swipe right now.');
        return false;
      }
    },
    [showToast]
  );

  const resetSwipes = useCallback(async () => {
    const gen = sessionGenRef.current;
    try {
      await api.resetSwipes();
      if (sessionGenRef.current === gen) {
        setState(prev => (prev ? { ...prev, swipeYes: [], swipeNo: [] } : prev));
      }
      return true;
    } catch (err) {
      if (sessionGenRef.current === gen) {
        showToast(err instanceof Error ? err.message : 'Could not reset swipes right now.');
      }
      return false;
    }
  }, [showToast]);

  const signOut = useCallback(async () => {
    try {
      await api.signOut();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not sign out right now.');
      return;
    }
    sessionGenRef.current += 1;
    exploreCacheRef.current = null;
    try {
      const res = await api.getState();
      setState(res.state);
      setUser(res.user);
      if (res.user) {
        showToast('Could not sign out. Please try again.');
        return;
      }
      showToast('Signed out.');
    } catch {
      setUser(null);
      setState(prev =>
        prev
          ? {
              ownerId: '',
              isGuest: true,
              handle: null,
              displayName: null,
              shareLikes: false,
              likesShareCode: null,
              saved: {},
              hidden: {},
              opened: {},
              swipeYes: [],
              swipeNo: [],
              boards: []
            }
          : prev
      );
      showToast('Signed out. Reload to finish refreshing.');
    }
  }, [showToast]);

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
        passwordResetEnabled,
        modalOpen: Boolean(lightbox || authModal),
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
        openAuthModal: () => setAuthModal('signin'),
        openPasswordReset: () => setAuthModal('forgot')
      }}
    >
      {children}
      {toast && (
        <div key={toast.id} className="toast" role="status">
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
      {authModal && <AuthModalPortal initialMode={authModal} onClose={() => setAuthModal(null)} />}
    </AppContext.Provider>
  );
}

// Inline thin wrappers so AppProvider doesn't circularly import page components.
import { AuthModal, type AuthMode } from '../components/AuthModal';
import { Lightbox } from '../components/Lightbox';

function LightboxPortal({ item, onClose }: { item: LightboxItem; onClose: () => void }) {
  return <Lightbox item={item} onClose={onClose} />;
}

function AuthModalPortal({ initialMode, onClose }: { initialMode: AuthMode; onClose: () => void }) {
  return <AuthModal initialMode={initialMode} onClose={onClose} />;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
