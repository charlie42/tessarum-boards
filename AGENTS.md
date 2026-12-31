# Project Guidelines

## Writing & Copy
- **No em dashes (`—`).** Never use em dashes (`—`, U+2014) in UI copy, docs, README, API responses, metadata, or prose. Use commas, colons, periods, parentheses, or `·` instead.

## Verification & Deploy
- Run `yarn verify` before committing (`typecheck`, `test`, and production `build`).
- Deploy to production with `./scripts/deploy.sh` (see `DEPLOYMENT.md`).
- Never use `git add -A`; stage files explicitly by path.
