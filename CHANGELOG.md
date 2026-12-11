# Changelog

## [0.2.0] - 2026-12-11

- Renamed from pi-intent to pi-instinct: provider `instinct`, command `/instinct`, settings `instinct.json`, env `PI_INSTINCT_*`. Log in again with `/login instinct`.
- README banner and diagrams.

## [0.1.0] - 2026-12-11

- First release: `instinct` provider with `instinct/clairic` and `instinct/clairic-flash` (Cloudflare Workers AI).
- `/login instinct` with a Cloudflare API token or the Wrangler login (refreshed through `wrangler auth token`).
- `/instinct` command to choose the tools the engine may call, per user or per project.
