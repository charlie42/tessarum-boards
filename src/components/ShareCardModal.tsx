import { Check, Copy, Download, Link2, Share2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { renderTasteCardPng, type TasteCardFormat, type TasteProfile } from '../lib/tasteCard';

interface ShareCardModalProps {
  profile: TasteProfile;
  palette: string[];
  onClose: () => void;
}

export function ShareCardModal({ profile, palette, onClose }: ShareCardModalProps) {
  const [format, setFormat] = useState<TasteCardFormat>('story');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [copiedImg, setCopiedImg] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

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

    void renderTasteCardPng(profile, palette, format).then(rendered => {
      if (!alive) return;
      setBlob(rendered);
      url = URL.createObjectURL(rendered);
      setPreviewUrl(url);
      try {
        const name = format === 'story' ? 'tessarum-taste-story.png' : 'tessarum-taste-card.png';
        const testFile = new File([rendered], name, { type: 'image/png' });
        setCanNativeShare(Boolean(navigator.canShare?.({ files: [testFile] })));
      } catch {
        setCanNativeShare(false);
      }
    });

    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [profile, palette, format]);

  useEffect(() => {
    let alive = true;
    void api
      .createTasteCard(
        profile.paintings.map(p => p.file),
        profile.likedArtists,
        profile.eraLabel
      )
      .then(card => {
        if (alive) setShareUrl(`${window.location.origin}/t/${card.code}`);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [profile]);

  const fileName = format === 'story' ? 'tessarum-taste-story.png' : 'tessarum-taste-card.png';

  function handleDownload() {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    api.sendNote('card/download');
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2500);
  }

  async function handleCopyImage() {
    if (!blob) return;
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        api.sendNote('card/copy-image');
        setCopiedImg(true);
        setTimeout(() => setCopiedImg(false), 2500);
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
    try {
      await navigator.share({
        title: 'My taste in painting, Tessarum',
        text: 'My taste in painting, via Tessarum',
        url: shareUrl ?? `${window.location.origin}/swipe`,
        files: [file]
      });
      api.sendNote('card/share');
    } catch {
      // User cancelled share sheet
    }
  }

  async function handleCopyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      api.sendNote('card/copy-link');
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Fallback: input field is selectable
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Share taste card" onClick={onClose}>
      <div className="modal modal--share" onClick={e => e.stopPropagation()}>
        <div className="modal__head">
          <h2 className="modal__title">Share your taste card</h2>
          <button className="header__icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="share-modal__grid">
          <div className="share-modal__preview">
            {previewUrl ? (
              <img src={previewUrl} alt="Preview of your shareable taste card" />
            ) : (
              <p className="muted" style={{ padding: 24, textAlign: 'center' }}>
                Preparing card...
              </p>
            )}
          </div>

          <div className="share-modal__actions">
            <div>
              <p className="taste-card__label" style={{ marginBottom: 10 }}>
                Post as an image
              </p>
              <div className="strip-pills" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className={`pill${format === 'story' ? ' is-active' : ''}`}
                  onClick={() => setFormat('story')}
                >
                  Story (9:16)
                </button>
                <button
                  type="button"
                  className={`pill${format === 'post' ? ' is-active' : ''}`}
                  onClick={() => setFormat('post')}
                >
                  Post (4:5)
                </button>
              </div>
              <p className="muted" style={{ margin: '0 0 12px', fontSize: 13.5 }}>
                {format === 'story'
                  ? '1080×1920 full-screen PNG for Instagram Stories and WhatsApp.'
                  : '1080×1350 portrait PNG for Instagram Feed, X, Tumblr, and Reddit.'}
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
                  {downloaded ? 'Saved to device' : 'Download image'}
                </button>
                <button
                  className="btn btn--ghost"
                  type="button"
                  disabled={!blob}
                  onClick={() => void handleCopyImage()}
                >
                  {copiedImg ? <Check size={14} /> : <Copy size={14} />}
                  {copiedImg ? 'Image copied (paste anywhere)' : 'Copy image'}
                </button>
              </div>
            </div>

            <div className="share-modal__divider">
              <p className="taste-card__label" style={{ marginBottom: 8 }}>
                Or send a link
              </p>
              <p className="muted" style={{ margin: '0 0 10px', fontSize: 13.5 }}>
                Friends can click your paintings and take the taste test.
              </p>
              {shareUrl ? (
                <div className="share-panel__row" style={{ margin: 0 }}>
                  <input
                    className="field share-panel__input"
                    readOnly
                    value={shareUrl}
                    onFocus={e => e.currentTarget.select()}
                  />
                  <button className="btn btn--ghost btn--sm" type="button" onClick={() => void handleCopyLink()}>
                    {copiedLink ? <Check size={13} /> : <Link2 size={13} />}
                    {copiedLink ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Creating link...
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
