# Production Deployment

Deploy with `./scripts/deploy.sh`. This document captures the production host layout and server-only files that do not live in git.

- **Host:** `ssh oninfrared@187.126.16.71` (Ubuntu 26.04, `srv2185958.hstgr.cloud`)
- **VPN note:** SSH only works **with VPN turned off** (Hostinger drops VPN exit IPs before sshd).
- **Permissions:** `oninfrared` (uid `1001`) is in the `docker` group and owns `/opt/apps/tessarum-boards` and `/opt/traefik-dynamic`, so `deploy.sh` runs without `sudo`.

| Item | Path / Value |
|---|---|
| Public URL | `https://tessarum.com/boards` (API: `https://tessarum.com/boards/api/v1`, MCP: `https://tessarum.com/boards/api/mcp`, Docs: `https://tessarum.com/boards/docs`) |
| App directory | `/opt/apps/tessarum-boards` (synced via `rsync`, not a git checkout) |
| Server-only files | `.env`, `docker-compose.override.yml` (preserved across deploys) |
| Persistent data | `/opt/apps/tessarum-boards/data` (`boards.sqlite`, `embeds512.bin`, `models/clip-text.onnx`, `hf-cache/`) |
| Request logs | `/opt/apps/tessarum-boards/log` (daily TSV logs, uid `1001:1001`) |
| Shared images | `/opt/apps/upscaler/images` (mounted read-only into `/app/images` via `IMAGES_HOST_DIR` in `.env`) |
| Container | `tessarum-boards`, network `web_proxy` (from `docker-compose.override.yml`), port `3100` |
| Traefik route | `/opt/traefik-dynamic/tessarum-boards.yml` |

## Traefik routing

TLS and routing are handled by the shared `traefik` container (`/opt/apps/traefik/docker-compose.yml`) over the external `web_proxy` Docker network.

`/opt/traefik-dynamic/tessarum-boards.yml` forwards these paths on `tessarum.com` to `http://tessarum-boards:3100` (priority 200):

- `/boards` and `/boards/*` (includes `/boards/docs`, `/boards/api/*`, `/boards/llms.txt`, `/boards/.well-known/mcp.json`)
- `/swipe`, `/swipe/data/*`
- `/b/*`, `/t/*`, `/p/*`, `/u/*`
- `/boards-assets/*`, `/boards-favicon.svg`
- `/images/swipe/*`, `/images/swipe-wall/*`

Note: root-level `/llms.txt` and `/.well-known/mcp.json` belong to the main `upscaler` router unless added to Traefik, so external links and MCP configs should use `/boards/api/llms.txt`, `/boards/api/mcp.json`, and `/boards/api/mcp`.

## Server-only `.env` keys

Keep secrets only in `/opt/apps/tessarum-boards/.env` (never commit values):

- `BETTER_AUTH_SECRET`: 32+ char random secret (required in production)
- `SITE_ORIGIN=https://tessarum.com`
- `TRUST_PROXY=1`
- `IMAGES_HOST_DIR=/opt/apps/upscaler/images`
- Optional: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`

## Verification after deploy

`./scripts/deploy.sh` checks container health and live HTTP status codes on:

- `/boards/api/health`
- `/boards/docs`
- `/boards/api/llms.txt`
- `/boards/api/v1/openapi.json`
- `/boards/api/v1/search?q=moonlit+sea&limit=1`
- `/boards/api/mcp.json`
