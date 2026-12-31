#!/usr/bin/env bash
# Deploy Tessarum Boards to production. See DEPLOYMENT.md for host details.
#
# Syncs only explicit repo source/config paths with `--delete` so server-only
# `.env`, `docker-compose.override.yml`, `data/`, and `log/` are never touched.
set -euo pipefail

HOST=${DEPLOY_HOST:-oninfrared@187.126.16.71}
DIR=${DEPLOY_DIR:-/opt/apps/tessarum-boards}
HERE=$(cd "$(dirname "$0")/.." && pwd)

cd "$HERE"

echo "==> yarn verify"
yarn verify

echo "==> rsync code"
rsync -a --delete --info=stats1 \
  Dockerfile docker-compose.yml docker-entrypoint.sh .dockerignore \
  package.json yarn.lock tsconfig.json tsconfig.server.json vite.config.ts \
  index.html README.md DEPLOYMENT.md LICENSE .env.example server.json \
  public scripts server src tests \
  "$HOST:$DIR/"

echo "==> rebuild container"
ssh "$HOST" "mkdir -p $DIR/data/hf-cache $DIR/log && cd $DIR && docker compose --project-directory $DIR up -d --build"

echo "==> wait for healthy"
for i in $(seq 1 20); do
  status=$(ssh "$HOST" "docker inspect --format '{{.State.Health.Status}}' tessarum-boards 2>/dev/null || echo starting")
  if [ "$status" = "healthy" ]; then
    break
  fi
  sleep 2
done
ssh "$HOST" "docker ps --filter name=tessarum-boards --format '{{.Names}} {{.Status}}'"

echo "==> live smoke checks"
for path in \
  /boards/api/health \
  /boards/docs \
  /boards/api/llms.txt \
  /boards/api/v1/openapi.json \
  /boards/api/mcp.json \
  '/boards/api/v1/search?q=moonlit+sea&limit=1'; do
  printf '%-45s %s\n' "$path" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://tessarum.com$path")"
done
