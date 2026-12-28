import { Link } from 'react-router-dom';

interface TasteCardDetailsProps {
  palette: string[];
  artists: string[];
  styles: string[];
  eraLabel: string | null;
}

export function TasteCardDetails({ palette, artists, styles, eraLabel }: TasteCardDetailsProps) {
  return (
    <div className="taste-card__details">
      <div>
        <h2 className="taste-card__label">Color palette</h2>
        <div className="taste-card__palette">
          {palette.map((hex, idx) => (
            <span key={`${hex}-${idx}`} style={{ background: hex }} title={hex} />
          ))}
        </div>
      </div>

      {(artists.length > 0 || styles.length > 0 || eraLabel) && (
        <div className="taste-card__facts">
          {artists.length > 0 && (
            <div>
              <h2 className="taste-card__label">Artists</h2>
              <ul className="taste-card__list">
                {artists.map(artist => (
                  <li key={artist}>
                    <Link to={`/boards?q=${encodeURIComponent(artist)}`}>{artist}</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {styles.length > 0 && (
            <div>
              <h2 className="taste-card__label">Schools &amp; styles</h2>
              <ul className="taste-card__list">
                {styles.map(style => (
                  <li key={style}>
                    <Link to={`/boards?style=${encodeURIComponent(style)}`}>{style}</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {eraLabel && (
            <div>
              <h2 className="taste-card__label">Era</h2>
              <ul className="taste-card__list">
                <li>{eraLabel}</li>
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
