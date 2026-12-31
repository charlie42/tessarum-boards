import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';

export function AboutPage() {
  const { paintings } = useApp();

  return (
    <main className="main main--narrow prose">
      <h1>About Tessarum Boards</h1>
      <p>
        Tessarum Boards is a free Pinterest-style visual discovery and mood-board tool for{' '}
        {paintings.length ? paintings.length.toLocaleString() : 'over 11,000'} public-domain museum paintings. No ads
        and no AI-generated images, only real paintings from open museum collections. If you usually search museum
        websites one by one to find public-domain art, you can browse several collections on one wall, search by mood
        or artist, and save what you find to boards.
      </p>

      <h2>Who is it for?</h2>
      <p>
        It is built for finding a visual direction even when you do not know the artist or exact painting you are
        looking for. That includes designers (mood boards, book covers, album art, posters, packaging, editorial
        layouts), writers and content creators (YouTube thumbnails, video essays, Substack and blog headers, playlist
        covers), and artists looking for composition, lighting, or color references. You can also use a board to pick
        paintings to print and frame, plan a gallery wall, or display on a Frame TV.
      </p>

      <h2>How visual discovery works</h2>
      <p>
        Every painting is represented by a compact visual embedding from CLIP, comparing light, color, composition, and
        subject rather than titles or tags. You can search visually by mood or scene, or search by artist and title. As
        you save works on <Link to="/boards">Explore</Link> or rate paintings in the{' '}
        <Link to="/swipe">Taste test</Link>, recommendations adapt locally in your browser.
      </p>
      <p>
        Opening any painting shows visually similar works beneath it, along with museum notes and a direct link to the
        source archive where you can check the licence and download the full-resolution image. Under each board,
        &ldquo;More ideas for this board&rdquo; suggests paintings matched to the works already inside it.
      </p>

      <h2>Collections included</h2>
      <p>
        Paintings are drawn from open public-domain releases by the Rijksmuseum, the National Gallery of Art in
        Washington, the Cleveland Museum of Art, SMK (the National Gallery of Denmark), the Slovak National Gallery, the
        Mauritshuis, and Wikimedia Commons, alongside works from the{' '}
        <a href="https://tessarum.com/" target="_blank" rel="noopener noreferrer">
          Tessarum museum phone wallpaper collection
        </a>
        .
      </p>

      <h2>Accounts &amp; privacy</h2>
      <p>
        You can browse, swipe, and save boards immediately without creating an account. Each board has a read-only
        share link you can send to anyone. Sign in with Google or an email and password whenever you want your boards
        synced across devices or to claim a public curator profile. We run no third-party analytics or ad trackers.
      </p>

      <h2>Free API &amp; MCP for LLMs</h2>
      <p>
        You can search the collection programmatically without an API key via the{' '}
        <Link to="/boards/docs">public API &amp; MCP docs</Link> (hybrid CLIP visual + text search, aspect-ratio and CC0
        licence filters, museum notes, and visual similarity), read the{' '}
        <a href="/boards/api/llms.txt">llms.txt guide</a> or <a href="/boards/api/v1/openapi.json">OpenAPI spec</a>, or
        point an MCP client at <code>/boards/api/mcp</code>.
      </p>

      <h2>Open source &amp; contact</h2>
      <p>
        Tessarum Boards is open source under the MIT licence. You can read the code or run your own copy from{' '}
        <a href="https://github.com/charlie42/tessarum-boards" target="_blank" rel="noopener noreferrer">
          the GitHub repository
        </a>
        .
      </p>
      <p>
        If something looks wrong,{' '}
        <a href="https://github.com/charlie42/tessarum-boards/issues" target="_blank" rel="noopener noreferrer">
          report a bug
        </a>{' '}
        on GitHub or write to <a href="mailto:hello@tessarum.com">hello@tessarum.com</a>.
      </p>
    </main>
  );
}
