# Changelog

## [0.3.0] - 2026-12-11

- Several commands in one message: the message is cut in code and each part is read with the full message
  around it, then planned in parallel. "then" runs parts in order and stops after a step that still fails.
- Follow-ups: the previous turn's calls are given to the model ("and the kitchen too", "louder", "no, 30").
- Retry once when a tool reports a failure; the report shows "(after 2 tries)".
- A second, tool-specific pass fills empty arguments; a part still missing one, or with a number the model
  could not place, is not run.
- Report: one line per call, plus skipped steps and parts that need more information.
- Eval sets for several commands and follow-ups; turn-flow tests through real Pi with a fake model.

## [0.2.0] - 2026-12-11

- Renamed from pi-intent to pi-instinct: provider `instinct`, command `/instinct`, settings `instinct.json`, env `PI_INSTINCT_*`. Log in again with `/login instinct`.
- README banner and diagrams.

## [0.1.0] - 2026-12-11

- First release: `instinct` provider with `instinct/clairic` and `instinct/clairic-flash` (Cloudflare Workers AI).
- `/login instinct` with a Cloudflare API token or the Wrangler login (refreshed through `wrangler auth token`).
- `/instinct` command to choose the tools the engine may call, per user or per project.
