# Tessarum Boards

A Pinterest-style board and visual discovery app for 11,000+ public-domain museum paintings (Rijksmuseum, National Gallery of Art, Cleveland Museum of Art, SMK, Slovak National Gallery, Mauritshuis, and Wikimedia Commons). Live at [tessarum.com/boards](https://tessarum.com/boards) · [API & MCP docs](https://tessarum.com/boards/docs).

- Explore wall and quick swipe taste test, ranked locally in the browser with CLIP embeddings
- Fuzzy search (`MiniSearch`) over artists, titles, years, and museums, plus optional CPU ONNX CLIP visual search
- Guest-first boards (`/b/<code>`) with server-rendered OG collages and optional `better-auth` + SQLite sync
- Free, unauthenticated JSON API and Streamable HTTP MCP server

![Tessarum Boards preview](./docs/preview.jpg)

## Public API & MCP

No API key required (CORS `*` enabled):

```bash
# Hybrid visual + text search with orientation and CC0 filters
curl "https://tessarum.com/boards/api/v1/search?q=moonlit+sea&orientation=landscape&license=cc0&limit=5"

# Random paintings with museum notes
curl "https://tessarum.com/boards/api/v1/random?style=Impressionism&hasAbout=true&includeAbout=true&limit=5"
```

- Docs & specs: [`/boards/docs`](https://tessarum.com/boards/docs) · [`llms.txt`](https://tessarum.com/boards/api/llms.txt) · [`openapi.json`](https://tessarum.com/boards/api/v1/openapi.json) · [`skill.md`](https://tessarum.com/boards/api/skill.md)
- MCP (Streamable HTTP): `https://tessarum.com/boards/api/mcp` (`search_paintings`, `get_painting`, `find_similar_paintings`, `random_paintings`, `list_collections`)

## Quickstart

```bash
cp .env.example .env
yarn install
yarn sample-data   # local sample paintings in ./images
yarn dev           # http://127.0.0.1:5173/boards
```

- Point `IMAGES_DIR` in `.env` to a directory with `swipe/` and `swipe-wall/` to use your own archive.
- For visual CLIP search, place OpenCLIP `ViT-B-16` ONNX weights at `data/models/clip-text.onnx` and build `data/embeds512.bin` with `scripts/build-clip-index.py`.
- Run `yarn verify` for typecheck, tests, and build, or `docker compose up -d --build` for Docker (see [DEPLOYMENT.md](./DEPLOYMENT.md) for production setup, plus `yarn feature` and `yarn styles:missing` for curation scripts).

## License

[MIT](./LICENSE)
