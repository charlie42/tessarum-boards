import { Minus, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface LightboxProps {
  item: {
    file: string;
    title: string;
    subtitle?: string;
  };
  onClose: () => void;
}

export function Lightbox({ item, onClose }: LightboxProps) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') setZoomed(true);
      if (e.key === '-') setZoomed(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={`lightbox${zoomed ? ' is-zoomed' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      onClick={onClose}
    >
      <div className="lightbox__tools" onClick={e => e.stopPropagation()}>
        <button
          className="lightbox__btn"
          type="button"
          aria-label={zoomed ? 'Fit to screen' : 'Zoom in'}
          title={zoomed ? 'Fit to screen' : 'Zoom in'}
          onClick={() => setZoomed(z => !z)}
        >
          {zoomed ? <Minus size={18} /> : <Plus size={18} />}
        </button>
        <button
          className="lightbox__btn"
          type="button"
          aria-label="Close zoom view"
          title="Close (Esc)"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>

      <div className="lightbox__stage" onClick={onClose}>
        <img
          className="lightbox__img"
          src={`/images/swipe/${item.file}`}
          alt={item.title}
          onClick={e => {
            e.stopPropagation();
            setZoomed(z => !z);
          }}
        />
      </div>

      {!zoomed && (
        <p className="lightbox__caption" onClick={e => e.stopPropagation()}>
          {item.title}
          {item.subtitle ? `, ${item.subtitle}` : ''} · Click image to zoom in
        </p>
      )}
    </div>
  );
}
