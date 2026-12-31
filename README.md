# Tessarum Boards

A Pinterest-style board and visual discovery app for public-domain museum paintings (Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK, Slovak National Gallery, Mauritshuis, and Wikimedia Commons).

No ads, no AI-generated images. The visual taste engine runs locally in the browser on 128-dimensional compressed CLIP embeddings.

## Features

- **Explore wall:** infinite masonry wall tuned to your taste, with adaptive exploration and session diversity so liking two flowers does not turn the whole wall into flowers.
- **Taste test (Swipe):** swipe through paintings in short 10-like rounds (no forced passes) to generate a shareable museum-style Taste Card and tune your Explore wall.
- **Fuzzy and visual search:** fast client-side search (`MiniSearch`) over artists, titles, years, and museums, tolerant of misspellings and Nordic/European diacritics (`Hammershøi`, `Købke`, `Mednyánszky`), plus optional CPU ONNX CLIP visual search for moods and subjects.
- **Simple boards:** one Save button per painting, a board checklist everywhere, shareable boards (`/b/<code>`), public curator profiles (`/u/<handle>`), hand-picked Featured boards on Explore, and server-rendered Open Graph collage previews (`sharp`).
- **Zero-friction start + optional sign-in:** guests save immediately via a server cookie, with optional Google or email/password sign-in (`better-auth` + SQLite) to sync across devices.
- **Privacy-friendly server analytics:** lightweight TSV request logs with no cookies, no IP storage, masked share codes, and no third-party scripts.
- **Public search API & MCP for LLMs:** free, unauthenticated JSON API (`/boards/api/v1/*`), OpenAPI 3.1 spec (`/boards/api/v1/openapi.json`), `/boards/api/llms.txt`, and a stateless Streamable HTTP MCP server (`/boards/api/mcp`) with hybrid CLIP + text search, aspect-ratio & CC0 licence filters, random picks, curator notes, and visual similarity.

## Public API & MCP

No API key required (CORS `*` enabled on `/boards/api/v1/*`, `/boards/api/mcp`, and preview images):

```bash
# Hybrid visual + text search with orientation and CC0 licence filters
curl "http://127.0.0.1:3100/boards/api/v1/search?q=moonlit+sea&orientation=landscape&license=cc0&limit=5"

# Random paintings with museum notes (great for flashcards)
curl "http://127.0.0.1:3100/boards/api/v1/random?style=Impressionism&hasAbout=true&includeAbout=true&limit=5"

# Details + curator notes + visually similar works
curl "http://127.0.0.1:3100/boards/api/v1/paintings/<id>?similarLimit=6"

# Discovery docs & Agent Skill
curl "http://127.0.0.1:3100/boards/api/llms.txt"
curl "http://127.0.0.1:3100/boards/api/v1/openapi.json"
curl "http://127.0.0.1:3100/boards/api/skill.md"
curl "http://127.0.0.1:3100/boards/api/mcp.json"
```

Human-readable API docs live at `/boards/docs`. MCP clients supporting Streamable HTTP can connect directly to `http://127.0.0.1:3100/boards/api/mcp` (tools: `search_paintings`, `get_painting`, `find_similar_paintings`, `random_paintings`, `list_collections`), and [`server.json`](./server.json) is ready for publishing to the official MCP Registry.

## Quickstart

```bash
cp .env.example .env
yarn install
yarn sample-data   # generates a local sample painting set in ./images
yarn dev
```

Open `http://127.0.0.1:5173/boards` (Vite proxies `/boards/api`, `/images`, and `/swipe/data` to Express on `:3100`).

To use your own museum image archive instead of sample data, point `IMAGES_DIR` in `.env` to a directory containing `swipe/` (1200px previews + `index.json`, `embeds.bin`, `lives.json`, optional `near.bin` and `about.json`) and `swipe-wall/` (640px wall thumbnails).

## Optional: CLIP visual search

Text and artist search work out of the box. To enable visual mood/subject search (e.g. "dark floral", "quiet sunlit room"):

1. Download the OpenCLIP `ViT-B-16` (`laion2b_s34b_b88k`) text encoder ONNX file into `./data/models/clip-text.onnx` (for example `text_model_batch.onnx` from `recallapp/CLIP-ViT-B-16-laion2B-s34B-b88K` on Hugging Face).
2. Build `./data/embeds512.bin` aligned with `images/swipe/index.json` using `scripts/build-clip-index.py`.

## Adding a museum

Schools & styles on the Taste Card come from a hand-made artist list in `server/shared/styles.ts`, because museum data has no style field. **After adding a museum to `images/swipe/index.json`, place its new artists in that list:**

```bash
yarn styles:missing                 # label coverage per museum
yarn styles:missing "Rijksmuseum"   # that museum's artists without a style, most paintings first
```

Use only established school and style names, and leave an artist out when sources disagree.

## Managing Featured boards

Public boards appear immediately on their owner's profile (`/u/<handle>`). To feature selected public boards on `Explore -> Curated boards`:

```bash
yarn feature list
yarn feature add <shareCode>
yarn feature remove <shareCode>
```

## Production & Docker

Set a random 32+ character `BETTER_AUTH_SECRET` in `.env` (`openssl rand -hex 32`), plus `SITE_ORIGIN` and `TRUST_PROXY=1` when running behind a reverse proxy.

```bash
docker compose up -d --build
```

All API endpoints live under `/boards/api/*` and Vite build assets under `/boards-assets/*`, so the container can be co-hosted behind Traefik/Nginx on an existing domain without colliding with `/api/*` or `/assets/*`.

## Verification

```bash
yarn verify   # typecheck + unit/API tests + production build
yarn test     # self-contained vitest suite (set TEST_IMAGES_DIR to also run against a full archive)
```

## License

[MIT](./LICENSE)
