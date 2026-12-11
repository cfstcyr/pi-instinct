# Changelog

## [Unreleased]

- The logo `[■]` now shows in Pi: the provider is `[■] Instinct (tool-calling engine)` in `/login`, the `/instinct`
  panel opens with a `[■] instinct` title in the theme's colors and marks enabled tools with `[■]`, and the save
  message starts with `[■]`.
- The model now sees the project's own AGENTS.md / CLAUDE.md files (files of the project: the git repo around the
  folder Pi runs in, never the home folder or Pi's agent folder) before every request, so a repo can describe
  rooms, devices and playlists. Turn off with `"contextFiles": false` or `PI_INSTINCT_CONTEXT_FILES=0`.
- Development: strict TypeScript check (`npm run typecheck`) and Biome (`npm run lint`); `npm run check` runs both
  and the tests.
- Code split into modules (`src/planner.ts`, `src/stream.ts`, `src/turn.ts`, `src/plan.ts`, `src/test-hooks.ts`),
  with real types instead of `any`. No change in behaviour.
- An invalid `PI_INSTINCT_TIMEOUT_MS` falls back to 10000 instead of breaking every request.
- A damaged plan in the transcript is ignored (treated as no plan) instead of failing the turn.

## [0.4.0] - 2026-12-11

- Acts on tool results: after tools run, the request and every call with its result go back to the model,
  which picks the next action or stops. Not a separate mode; plain commands end after one extra check.
- Read tools (`readOnlyHint`) run first for conditions and lookups ("if the light is on…", "whatever is
  playing"); the action then follows the result, one call per matching place.
- A read that answers a question ("is the kitchen on?") is shown in the report.
- Conditional evals run through real Pi against a simulated house (`test/eval-live.mjs`).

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
