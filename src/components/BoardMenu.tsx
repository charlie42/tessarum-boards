import { Check, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../context/AppContext';

interface BoardMenuProps {
  file: string;
  anchorRect: DOMRect;
  onClose: () => void;
}

export function BoardMenu({ file, anchorRect, onClose }: BoardMenuProps) {
  const { state, toggleOnBoard, createBoard, unsavePainting } = useApp();
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [newName, setNewName] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);
  const width = Math.min(310, Math.max(240, window.innerWidth - 20));
  const [pos, setPos] = useState<{ top: number; left: number }>(() => ({
    left: Math.max(10, Math.min(anchorRect.right - width, window.innerWidth - width - 10)),
    top: Math.max(10, Math.min(anchorRect.bottom + 6, window.innerHeight - 280))
  }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    const pad = 10;
    const left = Math.max(pad, Math.min(anchorRect.right - w, window.innerWidth - w - pad));
    const spaceBelow = window.innerHeight - anchorRect.bottom - pad;
    const spaceAbove = anchorRect.top - pad;
    let top: number;
    if (spaceBelow >= h + 6) {
      top = anchorRect.bottom + 6;
    } else if (spaceAbove >= h + 6) {
      top = anchorRect.top - h - 6;
    } else {
      top = Math.max(pad, window.innerHeight - h - pad);
    }
    setPos({ top, left });
  }, [anchorRect, creating, filter, state?.boards.length]);

  if (!state) return null;

  const boards = state.boards.filter(b => b.name.toLowerCase().includes(filter.trim().toLowerCase()));

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const created = await createBoard(trimmed, file);
      if (created) {
        setNewName('');
        setCreating(false);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return createPortal(
    <>
      <div className="popover-backdrop" onClick={onClose} />
      <div
        ref={menuRef}
        className="board-menu"
        style={{ top: pos.top, left: pos.left, width }}
        role="dialog"
        aria-label="Organize into boards"
        onClick={e => e.stopPropagation()}
      >
        <p className="board-menu__head">Boards</p>

        {state.boards.length > 6 && (
          <input
            className="field"
            style={{ padding: '8px 10px', fontSize: 14, marginBottom: 10 }}
            type="search"
            placeholder="Filter boards..."
            value={filter}
            onChange={e => setFilter(e.target.value)}
          />
        )}

        <div className="board-menu__rows">
          {boards.length === 0 ? (
            <p className="muted" style={{ margin: '4px 6px', fontSize: 14 }}>
              {state.boards.length === 0 ? 'No boards yet.' : 'No matching boards.'}
            </p>
          ) : (
            boards.map(board => {
              const on = Boolean(board.files[file]);
              const coverFile = Object.entries(board.files).sort((a, b) => b[1] - a[1])[0]?.[0];
              return (
                <button
                  key={board.id}
                  type="button"
                  className={`board-menu__row${on ? ' is-on' : ''}`}
                  onClick={() => void toggleOnBoard(board.id, file)}
                >
                  <span className="board-menu__cover">
                    {coverFile && <img src={`/images/swipe-wall/${coverFile}`} alt="" loading="lazy" />}
                  </span>
                  <span className="board-menu__name">{board.name}</span>
                  <span className="board-menu__check">{on && <Check size={11} strokeWidth={2.6} />}</span>
                </button>
              );
            })
          )}
        </div>

        {creating ? (
          <form className="board-menu__new" onSubmit={onCreate}>
            <input
              className="field"
              type="text"
              maxLength={60}
              placeholder="Board name"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              autoFocus
            />
            <button className="btn btn--sm" type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create'}
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="text-link"
            style={{ marginBottom: 10 }}
            onClick={() => {
              setNewName(filter.trim());
              setCreating(true);
            }}
          >
            <Plus size={13} />
            New board
          </button>
        )}

        <div className="board-menu__foot">
          <button
            type="button"
            className="text-link"
            onClick={() => {
              void unsavePainting(file);
              onClose();
            }}
          >
            Remove from saved
          </button>
          <button type="button" className="text-link" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
