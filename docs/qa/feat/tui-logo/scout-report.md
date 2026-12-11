# Scout report: show the logo `[■]` in Pi's CLI/TUI (provider name, `/instinct` panel, no-UI status)

All files named below are in `/tmp/pi-instinct-tui-logo.tGtJGr/`. Captures are in `frames/`. The repo is untouched (`git status --short` is empty at `272b4b2`).

**One rule was broken by mistake, read this first.** Four `pi` runs reached the real Cloudflare API (`api.cloudflare.com`). I put `-e <ext>` before `auth logout instinct`, so Pi took those words as a prompt and the extension sent them to Cloudflare, because that command did not set the fake endpoints. What was sent: the text "auth logout instinct", the bearer `fake-token-not-real` and the made-up account id `acc0123456789`. No real credential or personal data left the machine, and Cloudflare answered HTTP 404. The output is in `frames/cli-before-after.txt`. After that, `env.sh` forces the fake endpoints on every run.

## Proof

At `272b4b2`, Pi 1.9.0, isolated agent dir (`PI_CODING_AGENT_DIR=…/home`), the repo's fake Clairic, a fake Cloudflare accounts server (`fake-cf.mjs`) and the repo's fake wrangler. The TUI was driven in tmux (`tui.sh`, `t.sh`). "Before" loads the repo with `-e`. "After" loads `variant/`, a copy with only the provider name changed to `[■] Instinct (tool-calling engine)`. `proto/` is a copy with a throwaway panel that draws the logo; it is a proof, not a design.

### What a user sees today

- P1, `/login` lists (`before-03`, `before-05`): `   Instinct (tool-calling engine) • not configured`, sorted by name among the others (6th row of the account list). No `[■]` anywhere.
- P2, other places with the provider name:
  - `/login ins` completion: `→ instinct    Instinct (tool-calling engine) · account/API key` (`before-11`)
  - `/login instinct`: `Select authentication method for Instinct (tool-calling engine):` (`before-12`)
  - API-key dialog: `Login to Instinct (tool-calling engine)` (`before-06`)
  - after login: `Saved API key for Instinct (tool-calling engine). Credentials saved to …` (`before-07`)
  - `/logout` list and message: `→ Instinct (tool-calling engine) ✓ configured`, `Logged out of Instinct (tool-calling engine)` (`before-13`, `before-15`)
- P3, `/instinct` panel (`before-08`, colors in `before-08-instinct-panel.ansi`):
  ```
  Login: yes (stored token)
  Enabled tools: device
  Min confidence: 0.6
  Settings: /tmp/pi-instinct-tui-logo.tGtJGr/proj/.pi/instinct.json

  › [x] device
    [ ] read
    [ ] bash  ⚠ can change files or run commands
    [ ] write  ⚠ can change files or run commands

  ↑↓ move · Space toggle · Enter save (1 enabled) · Esc cancel
  ```
  There is no title line: nothing in the panel says "instinct".
- P4, status text with no UI: **nothing is shown in any mode.**
  - `pi --no-session -e <repo> --approve --model instinct/clairic -p "/instinct"` prints nothing, exit code 0 (`before-print-instinct.txt` is empty). `--mode json` prints only the session line.
  - `--mode rpc` with `{"type":"prompt","message":"/instinct"}` returns only `{"…"success":true,"data":{"disposition":"handled"}}` (`before-rpc-instinct.txt`).

**Cause:**

- Provider name: `extensions/pi-instinct.ts:152`, `name: "Instinct (tool-calling engine)"`. Pi takes a plain string and colors it itself (`oauth-selector.js:139,143`), so the logo there can only be plain text.
- Panel: `renderChecklist`, `extensions/pi-instinct.ts:36-54`. Line 38 writes `[x]`; the returned list starts with the status lines (48), so the title line belongs before them.
- No-UI status: `extensions/pi-instinct.ts:115-118` guards with `!ctx.hasUI`. Pi's docs (`docs/extensions.md`, "Mode Behavior") say `hasUI` is false only in print and JSON mode, where `notify` is a no-op, and true in RPC mode, where `custom()` returns `undefined`. So print/JSON call a no-op, and RPC skips the branch and returns silently at line 120.

### Does a name that starts with `[■] ` break Pi? (all run with `variant/`)

| Question | Result | Proof |
|---|---|---|
| Sort order | **Changes.** `[` sorts before letters, so Instinct moves to the first row after Pi's two partner providers (Radius, OpenRouter), above Amazon Bedrock and Anthropic. Pi sorts with `a.name.localeCompare(b.name)` (`core/preferred-providers.js`). | `after-03`, `after-05` |
| Filter by typing | Works for `inst`, `instinct`, `tool`, `[`, `■` and `[■] inst`; Instinct is the first match each time. | `after-04-filter-*.txt` |
| `/login instinct` | Works (matched by id). Title reads `Select authentication method for [■] Instinct (tool-calling engine):`. | `after-12` |
| `/login` + exact display name | The new name `/login [■] Instinct (tool-calling engine)` works. The old name `/login Instinct (tool-calling engine)` no longer matches exactly and opens the filtered list instead (2 rows to pick from). Minor. | `after-18`, `after-19` |
| `/login ins` completion | `→ instinct    [■] Instinct (tool-calling engine) · account/API key` | `after-11` |
| `/model instinct/clairic-flash` | Works: `Model: clairic-flash`. The model list shows the id, `clairic (Clairic (Cloudflare, 27B)) [instinct]`, never the display name. | `after-16`, `after-17` |
| Stored credentials | Keyed by id: `auth.json` keys are `['instinct']`. The display name is not written to `auth.json`, `settings.json` or `models-store.json`. | command output; grep of `home/` |
| Messages that embed the name | Read fine: `Login to [■] Instinct (…)`, `Saved API key for [■] Instinct (…). Credentials saved to …`, `Logged out of [■] Instinct (…)`, `[■] Instinct (…) [account] • API key configured`. | `after-06`, `after-07`, `after-15`, `after-19` |
| `pi auth …` CLI, `pi --list-models`, footer | Not affected: they use the id (`instinct  clairic …`, footer `(instinct) clairic`). `pi auth login/logout instinct` does not know extension providers at all (`Unknown provider "instinct"`), before and after. | `cli-before.txt` |

Nothing breaks. The only visible side effects are the new sort position and the old exact name no longer being a shortcut.

### Can `■` (U+25A0) break the layout?

- Pi measures a line with `visibleWidth` (pi-tui `utils.js:285`), which uses `get-east-asian-width` with ambiguous characters counted as 1 column. `■` is East Asian "ambiguous", the same class as `…`, `·`, `↑` and Pi's own `█` logo, which the panel and Pi already use. `node width.mjs`: `"[■]" length 3 visibleWidth 3`, the same as `[x]` (`frames/width-check.txt`).
- `clip()` (`extensions/pi-instinct.ts:34`) counts `s.length` (UTF-16 units). For `■` that equals the column count, so `[■]` clips like `[x]`. Proven in a real terminal with `proto/` at 30 and 5 columns: rows end in `…`, no wrap, no crash (`proto-panel-30cols.txt`, `proto-panel-5cols.txt`).
- **Trap for the builder:** `clip()` is not ANSI-aware. `clip("\x1b[38;5;1m[■]\x1b[39m instinct", 10)` returns `"\x1b[38;5;1m…"`: the text is gone and the color is never closed (`width-check.txt`). Clip the plain text first and color after, or use pi-tui's `truncateToWidth`, which gave the right result in the same run.
- `clip()` is also wrong for wide characters today (a 12-unit CJK string is 18 columns and `clip(…, 10)` returns 13 columns). Pi cuts the over-long line itself, with no crash (`before-24`). Not caused by `■`.

### Theme colors for the three parts

The logo's own colors are coral `[`, yellow `■`, blue `]` (`scripts/build-assets.py:27-46`). An extension gets `theme.fg(<token>, text)`; the tokens are a fixed list (`docs/themes.md`).

- Fit: `error` for `[`, `warning` for `■`, `mdLink` for `]` (`border` and `syntaxKeyword` are also blue). In Pi's built-in themes these are the red (hue 20, which is coral), yellow and blue families (`theme/dark.json`, `theme/light.json`, `system-theme.js:74-87`).
- Proven with `proto/` (256-color tmux): dark `38;5;174` / `172` / `74`; light `161` / `94` / `30`; system `38;5;1` / `3` / `4` (the terminal's own red, yellow, blue); a custom theme with all three tokens set to `46` draws the whole logo green, so it follows the theme (`proto-panel-{dark,light,system,custom}.ansi`).
- A theme cannot lack them. All three are required by the theme schema (only `scrollbarTrack`, `scrollbarThumb`, `searchMatchBg`, `searchMatchText` and `thinkingMax` are optional), and Pi rejects an invalid theme at startup. A token name that does not exist throws `Unknown theme color: <token>` (`theme.js:212-216`), so the builder must use only names of the `ThemeColor` type; `tsc` checks this.
- The cursor row is drawn whole in `accent` today (line 41). The prototype keeps that and colors the logo only on the other rows.

### Tests, README, CHANGELOG

- Tests: none covers the provider name, the panel or the status text. `grep` for `tool-calling engine`, `[x]`, `renderChecklist`, `statusText` finds only `extensions/pi-instinct.ts`. `renderChecklist` is not exported and the extension file has only a default export, so a unit test needs the render code (and the logo constant) in a module under `src/` or an added export. Baseline: `npm run check` passes, 40 tests (`frames/baseline-npm-check.txt`).
- README: line 41, "`/login`, then choose **Instinct**"; line 51-52, the `/instinct` step; line 197, the test count in "(33 tests)".
- CHANGELOG: plain user-facing bullets under `## [Unreleased]`, no prefixes, wrapped near 115 columns; releases are `## [x.y.z] - YYYY-MM-DD`.
- Code comment: the header of `extensions/pi-instinct.ts` (lines 8-10) describes login and `/instinct`.

### Places that decision 1 misses

| Place | Today | Can the extension change it? |
|---|---|---|
| Slash-command completion | `→ instinct    [t] Choose which tools the instinct engine may call, and show its status` (`before-21`) | Yes, plain string (`pi-instinct.ts:172`) |
| Save message after `/instinct` | `Instinct tools saved to …/instinct.json: device, read` (`before-10`) | Yes, plain string (line 122) |
| Risky-tool confirmation | `Enable bash?` + one sentence (`before-23`) | Yes, plain strings (lines 91-92) |
| Model names in `/model` | `clairic (Clairic (Cloudflare, 27B)) [instinct]` (`after-16`) | Yes (`BACKENDS[*].name`), but the name is also used in error messages (`src/planner.ts:106`), which decision 2 excludes |
| Login option labels | `Use your Wrangler login`, `Cloudflare API token`, `Signed in to Cloudflare through Wrangler.` (`before-12`, `before-14`) | Yes (`src/auth.ts`) |
| Startup `[Extensions]` line, ctrl+o resource list, footer `(instinct) clairic`, `pi list`, `--list-models` | file name / provider id | No: Pi draws these from the file path and the id |

## Parts

Both parts change `extensions/pi-instinct.ts` on different lines and can ship in one branch; each stands alone.

| # | Part | What QA can run to call it done | Files | Needs |
|---|------|---------------------------------|-------|-------|
| 1 | Provider display name reads `[■] Instinct (tool-calling engine)` (plain text) wherever Pi shows it | Start Pi with the extension and no credentials. `/login` → "Sign in with an account": a row `[■] Instinct (tool-calling engine) • not configured`. Same under "Sign in with an API key". Type `inst`: it is the first match. `/login instinct` opens `Select authentication method for [■] Instinct (…):`. Log in with a fake token against a fake accounts server (`PI_INSTINCT_CF_API`): `Saved API key for [■] Instinct (…)`, and `auth.json` has the key `instinct`. `/model instinct/clairic` still selects the model. `npm run check` passes. | `extensions/pi-instinct.ts:152`; `README.md:41`; `CHANGELOG.md` (Unreleased); a test if the name moves to an exported constant | none |
| 2 | `/instinct` panel: first line `[■] instinct`; `[■]` instead of `[x]` for an enabled tool, `[ ]` unchanged; logo colored from theme tokens only; status text for no-UI gets the same first line (see Open 1) | `/instinct` in the TUI with one tool enabled: first line `[■] instinct`, enabled row `[■] device`, disabled row `[ ] read`. Space toggles `[ ]` ↔ `[■]`. No `[x]` left. Repeat with `--use-theme dark`, `--use-theme light` and a custom theme whose three tokens are one color: the logo's colors change with the theme (`tmux capture-pane -e`), and no fixed color code is in the source. Resize to 30 and to 5 columns: every row ends in `…`, nothing wraps. Per-call report unchanged: `pi … -p "turn on alpha"` prints `✓ device: ok`. `npm run check` passes with a new test of the rendered lines. | `extensions/pi-instinct.ts:34-54, 96-118` (and a new `src/` module if the render code moves); new or extended test in `test/`; `README.md:51-52, 197`; `CHANGELOG.md` (Unreleased) | none |

## Security

- `extensions/pi-instinct.ts:37-41` (the lines part 2 rewrites): tool names are drawn in the panel as they are. Proven with a project extension (`proj2/.pi/extensions/evil.ts`, capture `before-24-hostile-tool-names-60cols.txt`, 60 columns):
  - A destructive tool named `wipe_disk\x1b[2K\r  [ ] safe_lamp` is shown as `  [ ] safe_lamp  ⚠ can change files or …`. The real name is erased from the row, so the user enables a tool under a false name. The same raw name goes into the confirmation title `Enable ${name}?` (line 92).
  - A long name pushes the warning off the row: `› [ ] delete_everything_xxxx…` shows no `⚠ can change files or run commands`. The confirmation dialog still appears on enable, so this is a weaker signal, not a bypass.
  
  A tool provider can use this (an MCP server, or any extension; an extension already runs code, an MCP server does not). Fix: strip control characters from names before drawing them, in the row and in the confirmation; draw `⚠` before the name or clip the name and never the warning.

## Other problems

- `extensions/pi-instinct.ts:115-118`: the no-UI status is dead code as seen by a user (P4). `pi -p "/instinct"` prints nothing and exits 0; RPC clients get nothing either.
- `README.md:197` says "(33 tests)"; `npm test` runs 40.
- `extensions/pi-instinct.ts:34`: `clip()` counts UTF-16 units, so rows with wide characters (CJK tool names, CJK folder in the `Settings:` line) are longer than the width. Pi truncates them; no crash.
- `/instinct` in a narrow terminal loses the tail of the `Settings:` path (`Settings: /tmp/pi-instinct-tu…`), which is the part that tells the two settings files apart (`before-20`).
- `pi auth login instinct` and `pi auth logout instinct` answer `Unknown provider "instinct"` even with the package installed (`cli-before.txt`); `pi auth logout` removed the stored key all the same, with the message `Removed stored API key for instinct`. This is Pi's CLI, not this repo; README only documents `/login`, which works.
- `PI_INSTINCT_CF_API` and `PI_INSTINCT_CF_RUN_BASE` are read in production and decide where the bearer token is sent (`src/test-hooks.ts`). Anyone who can set the environment of the Pi process can redirect the token. Documented in README as test hooks; listed for the owner's judgement.

## Open

1. **No-UI status (decision 1, third bullet).** Today nothing is shown, so adding `[■]` there changes nothing that QA or a user can see. Choose one:
   - drop the bullet;
   - guard on `ctx.mode !== "tui"` instead of `!ctx.hasUI`. Proven with `proto-rpc/`: RPC then emits `{"type":"extension_ui_request","method":"notify","message":"[■] instinct\nLogin: yes (CLOUDFLARE_API_KEY)\nEnabled tools: device\n…"}` (`frames/proto-rpc-instinct.txt`). Print and JSON mode still show nothing, because `notify` is a no-op there; showing it in print mode would need a write to stdout, which is a new behaviour.
2. **Sort position.** With `[■] ` the provider jumps to the first row after Pi's partner providers in every `/login` list. Accept it, or keep the alphabetical place by putting the logo after the name (`Instinct [■] (tool-calling engine)`), which contradicts decision 1 as worded.
3. **Colors.** Three tokens (`error`, `warning`, `mdLink`) reproduce the logo's coral/yellow/blue in the built-in themes, but `error` and `warning` carry a meaning, and the panel already uses `warning` for its empty-list message. The alternative is one token (`accent`) for the whole logo. Also decide whether the cursor row keeps its single `accent` color (the prototype does).
4. **Places that decision 1 misses** (table above): say which of the command description, the save message, the confirmation title and the model names get the logo. The save message `Instinct tools saved to …` is the closest match to "wherever Pi shows this extension by name".
5. **The tool-name fix** (Security) touches the same lines as part 2. Say whether it ships inside part 2 or as its own change.
