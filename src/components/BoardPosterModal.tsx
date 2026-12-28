import { Check, Copy, Download, Share2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { BOARD_POSTER_SIZES, renderBoardPosterPng, type BoardPosterFormat } from '../lib/boardPoster';

interface BoardPosterModalProps {
  title: string;
  subtitle: string;
  files: string[];
  shareUrl?: string;
  onClose: () => void;
}

const FORMATS: Record<BoardPosterFormat, { label: string; hint: string }> = {
  portrait: { label: 'Portrait (4:5)', hint: 'PNG for Instagram, Threads, Pinterest, and Tumblr.' },
  landscape: { label: 'Landscape (16:9)', hint: 'PNG for X, Reddit, and Bluesky.' }
};

function posterFileName(title: string, format: BoardPosterFormat): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `tessarum-${slug || 'board'}-${format}.png`;
}

export function BoardPosterModal({ title, subtitle, files, shareUrl, onClose }: BoardPosterModalProps) {
  const [format, setFormat] = useState<BoardPosterFormat>('portrait');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const fileName = posterFileName(title, format);
  const { width, height } = BOARD_POSTER_SIZES[format];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setBlob(null);
    setPreviewUrl(null);
    setError(null);

    renderBoardPosterPng({ title, subtitle, files, format })
      .then(rendered => {
        if (!alive) return;
        url = URL.createObjectURL(rendered);
        setBlob(rendered);
        setPreviewUrl(url);
        try {
          const testFile = new File([rendered], 'poster.png', { type: 'image/png' });
          setCanNativeShare(Boolean(navigator.canShare?.({ files: [testFile] })));
        } catch {
          setCanNativeShare(false);
        }
      })
      .catch(err => {
        if (alive) setError(err instanceof Error ? err.message : 'Could not prepare the poster.');
      });

    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [title, subtitle, files, format]);

  function handleDownload() {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    api.sendNote('poster/download');
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2500);
  }

  async function handleCopyImage() {
    if (!blob) return;
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        api.sendNote('poster/copy-image');
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
        return;
      } catch {
        // Fall back to download if clipboard blocks images
      }
    }
    handleDownload();
  }

  async function handleNativeShare() {
    if (!blob) return;
    const file = new File([blob], fileName, { type: 'image/png' });
    const withUrl = {
      title: `${title}, Tessarum Boards`,
      ...(shareUrl ? { url: shareUrl } : {}),
      files: [file]
    };
    const payload =
      shareUrl && navigator.canShare && !navigator.canShare(withUrl)
        ? { title: `${title}, Tessarum Boards`, files: [file] }
        : withUrl;
    try {
      await navigator.share(payload);
      api.sendNote('poster/share');
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') return;
      handleDownload();
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Download board poster" onClick={onClose}>
      <div className="modal modal--share" onClick={e => e.stopPropagation()}>
        <div className="modal__head">
          <h2 className="modal__title">Board poster</h2>
          <button className="header__icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="share-modal__grid share-modal__grid--poster">
          <div className="share-modal__preview share-modal__preview--poster">
            {previewUrl ? (
              <img src={previewUrl} alt={`Preview of the ${format} poster for ${title}`} />
            ) : error ? (
              <p className="modal__error" role="alert">
                {error}
              </p>
            ) : (
              <p className="muted">Preparing poster...</p>
            )}
          </div>

          <div className="share-modal__actions">
            <div>
              <p className="taste-card__label" style={{ marginBottom: 10 }}>
                Format
              </p>
              <div className="strip-pills" style={{ marginBottom: 12 }}>
                {(Object.keys(FORMATS) as BoardPosterFormat[]).map(key => (
                  <button
                    key={key}
                    type="button"
                    className={`pill${format === key ? ' is-active' : ''}`}
                    aria-pressed={format === key}
                    onClick={() => setFormat(key)}
                  >
                    {FORMATS[key].label}
                  </button>
                ))}
              </div>
              <p className="muted" style={{ margin: '0 0 16px', fontSize: 13.5 }}>
                {width}×{height} {FORMATS[format].hint}
              </p>
              <div className="modal__stack">
                {canNativeShare && (
                  <button className="btn" type="button" disabled={!blob} onClick={() => void handleNativeShare()}>
                    <Share2 size={14} /> Share to apps...
                  </button>
                )}
                <button
                  className={canNativeShare ? 'btn btn--ghost' : 'btn'}
                  type="button"
                  disabled={!blob}
                  onClick={handleDownload}
                >
                  {downloaded ? <Check size={14} /> : <Download size={14} />}
                  {downloaded ? 'Saved to device' : 'Download PNG'}
                </button>
                <button
                  className="btn btn--ghost"
                  type="button"
                  disabled={!blob}
                  onClick={() => void handleCopyImage()}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Image copied' : 'Copy image'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
