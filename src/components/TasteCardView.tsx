import { ArrowRight, ArrowUpRight, RefreshCw, Share2, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  extractCardArtists,
  extractPalette,
  swapTasteCardTile,
  type TasteProfile
} from '../lib/tasteCard';
import { topStyles } from '../lib/styles';
import type { Painting } from '../lib/types';
import { ShareCardModal } from './ShareCardModal';

const SLOTS_STORAGE_KEY = 'tessarum:taste-card-slots';

interface TasteCardViewProps {
  profile: TasteProfile;
  nextRoundNumber: number;
  roundSize: number;
  onRateMore: () => void;
  onStartOver: () => Promise<boolean>;
}

function readStoredSlots(profileKey: string, candidates: Painting[], expectedLen: number): string[] | null {
  try {
    const raw = window.sessionStorage.getItem(SLOTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { key?: unknown; files?: unknown };
    if (parsed.key !== profileKey || !Array.isArray(parsed.files) || parsed.files.length !== expectedLen) {
      return null;
    }
    const valid = new Set(candidates.map(p => p.file));
    const unique = new Set<string>();
    const files: string[] = [];
    for (const f of parsed.files) {
      if (typeof f !== 'string' || !valid.has(f) || unique.has(f)) return null;
      unique.add(f);
      files.push(f);
    }
    return files;
  } catch {
    return null;
  }
}

function writeStoredSlots(profileKey: string, files: string[] | null) {
  try {
    if (!files) window.sessionStorage.removeItem(SLOTS_STORAGE_KEY);
    else window.sessionStorage.setItem(SLOTS_STORAGE_KEY, JSON.stringify({ key: profileKey, files }));
  } catch {
    // Ignore storage errors in private browsing
  }
}

export function TasteCardView({
  profile,
  nextRoundNumber,
  roundSize,
  onRateMore,
  onStartOver
}: TasteCardViewProps) {
  const defaultFiles = useMemo(() => profile.paintings.map(p => p.file), [profile.paintings]);
  const profileKey = useMemo(
    () => `${profile.totalLikes}:${defaultFiles.join(',')}`,
    [profile.totalLikes, defaultFiles]
  );

  const [customFiles, setCustomFiles] = useState<string[] | null>(() =>
    readStoredSlots(profileKey, profile.swapCandidates, profile.paintings.length)
  );
  const [palette, setPalette] = useState<string[]>([]);
  const [shareOpen, setShareOpen] = useState(false);

  // Sync custom slots when the user completes another round or resets swipes.
  useEffect(() => {
    setCustomFiles(readStoredSlots(profileKey, profile.swapCandidates, profile.paintings.length));
  }, [profileKey, profile.swapCandidates, profile.paintings.length]);

  const candidateByFile = useMemo(
    () => new Map(profile.swapCandidates.map(p => [p.file, p])),
    [profile.swapCandidates]
  );

  const displayedPaintings = useMemo(() => {
    if (!customFiles) return profile.paintings;
    const resolved = customFiles
      .map(f => candidateByFile.get(f))
      .filter((p): p is Painting => Boolean(p));
    return resolved.length === profile.paintings.length ? resolved : profile.paintings;
  }, [customFiles, candidateByFile, profile.paintings]);

  const isCustomized = useMemo(() => {
    if (!customFiles || customFiles.length !== defaultFiles.length) return false;
    return customFiles.some((f, idx) => f !== defaultFiles[idx]);
  }, [customFiles, defaultFiles]);

  const activeProfile = useMemo<TasteProfile>(() => {
    if (!isCustomized) return profile;
    return {
      ...profile,
      paintings: displayedPaintings,
      likedArtists: extractCardArtists(displayedPaintings, profile.swapCandidates),
      styles: topStyles(displayedPaintings)
    };
  }, [isCustomized, profile, displayedPaintings]);

  const canSwap = profile.swapCandidates.length > profile.paintings.length;
  const activeFileKey = useMemo(
    () => displayedPaintings.map(p => p.file).join('|'),
    [displayedPaintings]
  );

  useEffect(() => {
    let alive = true;
    const urls = displayedPaintings.map(p => `/images/swipe-wall/${p.file}`);
    void extractPalette(urls).then(colors => {
      if (alive) setPalette(colors);
    });
    return () => {
      alive = false;
    };
  }, [activeFileKey, displayedPaintings]);

  // Preload the next few unused swap candidates so clicking a tile swaps immediately.
  useEffect(() => {
    if (!canSwap) return;
    const shown = new Set(displayedPaintings.map(p => p.file));
    let preloaded = 0;
    for (const candidate of profile.swapCandidates) {
      if (shown.has(candidate.file)) continue;
      const img = new Image();
      img.src = `/images/swipe-wall/${candidate.file}`;
      preloaded += 1;
      if (preloaded >= 8) break;
    }
  }, [canSwap, activeFileKey, displayedPaintings, profile.swapCandidates]);

  function handleSwap(slotIdx: number) {
    if (!canSwap) return;
    const next = swapTasteCardTile(displayedPaintings, profile.swapCandidates, slotIdx);
    const nextFiles = next.map(p => p.file);
    const matchesDefault =
      nextFiles.length === defaultFiles.length && nextFiles.every((f, i) => f === defaultFiles[i]);
    if (matchesDefault) {
      setCustomFiles(null);
      writeStoredSlots(profileKey, null);
    } else {
      setCustomFiles(nextFiles);
      writeStoredSlots(profileKey, nextFiles);
    }
  }

  function handleResetTiles() {
    setCustomFiles(null);
    writeStoredSlots(profileKey, null);
  }

  async function handleStartOverClick() {
    const ok = await onStartOver();
    if (ok) writeStoredSlots(profileKey, null);
  }

  return (
    <section className="taste-card" aria-label="Your Taste Card">
      <p className="taste-card__eyebrow">
        My taste in painting · Explore wall tuned to your {activeProfile.totalLikes} likes
      </p>

      {canSwap && (
        <div className="taste-card__hint-row">
          <span>Select any painting to swap it with another you liked.</span>
          {isCustomized && (
            <button className="text-link" type="button" onClick={handleResetTiles}>
              Reset tiles
            </button>
          )}
        </div>
      )}

      <div className="taste-card__grid">
        {displayedPaintings.slice(0, 6).map((p, slotIdx) =>
          canSwap ? (
            <div key={slotIdx} className="taste-card__tile taste-card__tile--swappable">
              <button
                type="button"
                className="taste-card__swap-btn"
                onClick={() => handleSwap(slotIdx)}
                title={`${p.title}${p.artist ? `, ${p.artist}` : ''} · Click to swap`}
                aria-label={`Swap ${p.title} for another liked painting`}
              >
                <img
                  key={p.file}
                  className="taste-card__img"
                  src={`/images/swipe-wall/${p.file}`}
                  alt={p.title}
                />
                <span className="taste-card__tile-foot" aria-hidden="true">
                  <span className="taste-card__tile-title">{p.title}</span>
                  <RefreshCw size={13} className="taste-card__tile-icon" />
                </span>
              </button>
              <Link
                to={`/p/${encodeURIComponent(p.file)}`}
                className="taste-card__open"
                title={`Open ${p.title}`}
                aria-label={`Open ${p.title}`}
              >
                <ArrowUpRight size={13} />
              </Link>
            </div>
          ) : (
            <Link key={p.file} to={`/p/${encodeURIComponent(p.file)}`} className="taste-card__tile">
              <img src={`/images/swipe-wall/${p.file}`} alt={p.title} loading="lazy" />
            </Link>
          )
        )}
      </div>

      {palette.length > 0 && (
        <>
          <p className="taste-card__label">Color palette</p>
          <div className="taste-card__palette">
            {palette.map((hex, idx) => (
              <span key={`${hex}-${idx}`} style={{ background: hex }} title={hex} />
            ))}
          </div>
        </>
      )}

      {activeProfile.likedArtists.length > 0 && (
        <>
          <p className="taste-card__label">Artists</p>
          <p className="taste-card__artists">
            {activeProfile.likedArtists.map(artist => (
              <Link key={artist} to={`/boards?q=${encodeURIComponent(artist)}`}>
                {artist}
              </Link>
            ))}
          </p>
        </>
      )}

      {activeProfile.styles.length > 0 && (
        <>
          <p className="taste-card__label">Schools &amp; styles</p>
          <p className="taste-card__artists">
            {activeProfile.styles.map(style => (
              <Link key={style} to={`/boards?style=${encodeURIComponent(style)}`}>
                {style}
              </Link>
            ))}
          </p>
        </>
      )}

      {activeProfile.eraLabel && <p className="taste-card__meta">{activeProfile.eraLabel}</p>}

      <div className="taste-card__actions">
        <button className="btn" type="button" onClick={onRateMore}>
          <Sparkles size={14} />
          Round {nextRoundNumber}: Refine ({roundSize} more)
        </button>
        <button className="btn btn--ghost" type="button" onClick={() => setShareOpen(true)}>
          <Share2 size={14} />
          Share card
        </button>
        <Link className="btn btn--ghost" to="/boards">
          Open tailored Explore wall
          <ArrowRight size={14} />
        </Link>
        <button className="text-link" type="button" onClick={handleStartOverClick}>
          Start over
        </button>
      </div>

      {shareOpen && <ShareCardModal profile={activeProfile} palette={palette} onClose={() => setShareOpen(false)} />}
    </section>
  );
}
