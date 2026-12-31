import { Check, Copy, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';

function CopyBlock({ label, code, tryHref }: { label?: string; code: string; tryHref?: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  }

  return (
    <div className="api-code">
      {(label || tryHref) && (
        <div className="api-code__bar">
          <span className="api-code__label">{label ?? ''}</span>
          <div className="api-code__actions">
            {tryHref && (
              <a className="api-code__btn" href={tryHref} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={12} />
                <span>Try</span>
              </a>
            )}
            <button className="api-code__btn" type="button" onClick={onCopy}>
              {copied ? <Check size={12} /> : <Copy size={12} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}
      <pre className="api-code__pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function ApiDocsPage() {
  const { paintings } = useApp();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://tessarum.com';
  const countLabel = paintings.length ? paintings.length.toLocaleString('en-US') : 'over 11,000';
  const v1Base = `${origin}/boards/api/v1`;
  const mcpUrl = `${origin}/boards/api/mcp`;

  const sampleId =
    paintings.find(p => p.file === 'cle-2020-113.jpg')?.file ?? paintings[0]?.file ?? 'cle-2020-113.jpg';
  const searchCurl = `curl "${v1Base}/search?q=moonlit+calm+sea&orientation=landscape&license=cc0&limit=5"`;
  const flashcardCurl = `curl "${v1Base}/random?style=Impressionism&hasAbout=true&includeAbout=true&limit=5"`;
  const detailCurl = `curl "${v1Base}/paintings/${encodeURIComponent(sampleId)}?similarLimit=6"`;
  const claudeCodeCmd = `claude mcp add --transport http tessarum ${mcpUrl}`;
  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        tessarum: {
          type: 'http',
          url: mcpUrl
        }
      }
    },
    null,
    2
  );
  const agentPrompt = `When you need public-domain museum paintings (for UIs, editorial art, or flashcards), search Tessarum Boards via ${origin}/boards/api/v1/search?q=<query>&orientation=<portrait|landscape|square>&license=cc0&limit=8 (read ${origin}/boards/api/llms.txt for full parameters).`;

  return (
    <main className="main main--narrow prose api-docs">
      <h1>Free API for Public-Domain Paintings</h1>
      <p>
        Semantic visual (CLIP) and text search over {countLabel} public-domain museum paintings. Free JSON API and MCP
        server, no API key needed. Filter by width, aspect ratio, medium/technique, year, art style, and CC0 licence.
        No ads and no AI-generated images, designed for LLM agents, flashcards, and UI design.
      </p>

      <div className="api-pill-row">
        <a className="api-pill" href="/boards/api/llms.txt" target="_blank" rel="noopener noreferrer">
          llms.txt
        </a>
        <a className="api-pill" href="/boards/api/v1/openapi.json" target="_blank" rel="noopener noreferrer">
          OpenAPI 3.1
        </a>
        <a className="api-pill" href="/boards/api/skill.md" target="_blank" rel="noopener noreferrer">
          Agent Skill (SKILL.md)
        </a>
        <a className="api-pill" href="/boards/api/mcp.json" target="_blank" rel="noopener noreferrer">
          mcp.json
        </a>
        <a className="api-pill" href="/boards/api/v1/collections" target="_blank" rel="noopener noreferrer">
          Live collections JSON
        </a>
      </div>

      <h2>Quickstart</h2>
      <p>
        Default search runs in hybrid mode, combining CLIP visual similarity (describe light, mood, color, or scene)
        with fuzzy artist, title, and art-style matching. Every response includes 640px and 1200px image URLs,
        dimensions, aspect ratio, licence status, and the source museum archive link.
      </p>

      <CopyBlock
        label="Visual + text search (landscape, explicit CC0)"
        code={searchCurl}
        tryHref="/boards/api/v1/search?q=moonlit+calm+sea&orientation=landscape&license=cc0&limit=5"
      />
      <CopyBlock
        label="Random paintings with curator notes (great for flashcards)"
        code={flashcardCurl}
        tryHref="/boards/api/v1/random?style=Impressionism&hasAbout=true&includeAbout=true&limit=5"
      />
      <CopyBlock
        label="Painting details, museum notes, and visually similar works"
        code={detailCurl}
        tryHref={`/boards/api/v1/paintings/${encodeURIComponent(sampleId)}?similarLimit=6`}
      />

      <h2>Connect from Claude, Cursor, or any MCP client</h2>
      <p>
        The server exposes a stateless Streamable HTTP MCP endpoint at <code>{mcpUrl}</code> with five read-only tools:{' '}
        <code>search_paintings</code>, <code>get_painting</code>, <code>find_similar_paintings</code>,{' '}
        <code>random_paintings</code>, and <code>list_collections</code>.
      </p>

      <CopyBlock label="Claude Code" code={claudeCodeCmd} />
      <CopyBlock label="MCP JSON config (Claude Desktop / Cursor / Windsurf)" code={mcpConfigJson} />
      <CopyBlock label="Or paste into any LLM chat / custom instructions (no MCP needed)" code={agentPrompt} />

      <h2>Endpoints</h2>
      <div className="api-table-wrap">
        <table className="api-table">
          <thead>
            <tr>
              <th>Endpoint</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>GET /boards/api/v1/search</code>
              </td>
              <td>
                Hybrid CLIP + text search. Params: <code>q</code>, <code>mode</code> (<code>hybrid</code>|
                <code>visual</code>|<code>text</code>), <code>minScore</code>, <code>limit</code> (1–100),{' '}
                <code>offset</code>, <code>orientation</code> (<code>portrait</code>|<code>landscape</code>|
                <code>square</code>), <code>minAspect</code>, <code>maxAspect</code>, <code>minWidth</code>,{' '}
                <code>minHeight</code>, <code>style</code>, <code>museum</code>, <code>artist</code>,{' '}
                <code>medium</code>, <code>license</code> (<code>all</code>|<code>public-domain</code>|
                <code>cc0</code>), <code>yearFrom</code>, <code>yearTo</code>, <code>hasAbout</code>,{' '}
                <code>hasHd</code>, <code>includeAbout</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>GET /boards/api/v1/paintings/:id</code>
              </td>
              <td>
                Full artwork metadata, museum curator notes (<code>about.text</code>, <code>about.fact</code>,{' '}
                <code>about.medium</code>, <code>about.size</code>, <code>about.artist</code>), and{' '}
                <code>similar</code> visually related paintings (<code>similarLimit</code>).
              </td>
            </tr>
            <tr>
              <td>
                <code>GET /boards/api/v1/paintings/:id/similar</code>
              </td>
              <td>
                Visually similar works by embedding cosine similarity. Supports <code>limit</code>,{' '}
                <code>excludeSameArtist=true</code>, <code>orientation</code>, and <code>license</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>GET /boards/api/v1/random</code>
              </td>
              <td>
                Random paintings matching any filter, plus optional <code>seed</code> for reproducible decks.
              </td>
            </tr>
            <tr>
              <td>
                <code>GET /boards/api/v1/collections</code>
              </td>
              <td>Total painting count, licence breakdown, curated board slugs, styles, and museums.</td>
            </tr>
            <tr>
              <td>
                <code>GET /boards/api/v1/curated/:slug</code>
              </td>
              <td>Hydrated curated collection with full painting metadata and image URLs.</td>
            </tr>
            <tr>
              <td>
                <code>POST /boards/api/mcp</code>
              </td>
              <td>Stateless Streamable HTTP MCP JSON-RPC 2.0 endpoint.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Licences, CORS &amp; polite use</h2>
      <p>
        Use <code>license=cc0</code> to restrict results strictly to explicit CC0 open-access museum programs
        (Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK). Use <code>license=public-domain</code> to
        include Public Domain Mark and Wikimedia public-domain works while excluding the handful of CC BY entries.
        Always check <code>license.code</code> and link <code>urls.source</code> when verifying rights or downloading
        full-resolution originals.
      </p>
      <p>
        CORS (<code>*</code>) is enabled across <code>/boards/api/v1/*</code>, <code>/boards/api/mcp</code>, and preview
        images so browser-based tools, flashcards, and prototypes work directly. Rate limits are 60 search/MCP requests
        per minute and 120 metadata requests per minute per IP. For production websites, please download and host chosen
        images rather than hotlinking.
      </p>
      <p className="muted">
        Want to browse visually instead? Head back to <Link to="/boards">Explore</Link> or read{' '}
        <Link to="/boards/about">About Tessarum Boards</Link>.
      </p>
    </main>
  );
}
