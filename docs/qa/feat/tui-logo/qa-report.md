# QA report: Actually use the logo `[■]` in the cli/tui

**Verdict:** PASS. Every case passes on `feat/tui-logo`, so the branch can merge. The limits are listed under "Not tested".

**Tested:** `55a8967` against base `272b4b2`. Each commit was unpacked with `git archive` into its own folder, followed by `npm ci`. Runs used real Pi 1.9.0 in tmux at 256 colors. Each version had its own isolated `PI_CODING_AGENT_DIR` and fake HOME. The scout's `fake-cf.mjs` and the repo's `fake-clairic.mjs` ran on their own ports, and every run set the fake `PI_INSTINCT_CF_API` and `PI_INSTINCT_CF_RUN_BASE`, plus a fake `CLOUDFLARE_API_KEY` and `CLOUDFLARE_ACCOUNT_ID`. I used the scout's `proj/` (device tool) and `proj2/` (hostile tool names), copied into `qa/`. Pi's options came before `-e`, and the prompt came only after `-p`.

**Log:** /tmp/pi-instinct-tui-logo.tGtJGr/qa/log.txt. It holds the captured frames and the output of every case. The full ANSI capture of the new panel is in `qa/panel-feat.ansi`, and `qa/w.ts` is the width check for case 9. The tmux and fake-server commands themselves are not in the log; their shape is in "Tested" above.

| # | Case | Blocking | Before | After | Result |
|---|------|----------|--------|-------|--------|
| 1 | `/instinct` in the TUI at 110 columns, with `device` enabled | yes | No title line; `› [x] device` (P3) | First line `[■] instinct`; `› [■] device`, `[ ] read`; `⚠` warnings unchanged | pass |
| 2 | The same panel, with colors captured using `capture-pane -e` | yes | Cursor row in `accent` (`38;5;5`), other rows plain | Logo is `38;5;1 [` / `38;5;3 ■` / `38;5;4 ]` (`error` / `warning` / `mdLink`). Cursor row is whole in `accent`; other rows plain | pass |
| 3 | `--use-theme dark`, `light`, and the scout's `scout-mono` (all three tokens set to 46) | yes | – (P3 has no logo) | dark 174/172/74, light 161/94/30, mono all 46. The logo follows the theme. A grep of the source for fixed color codes finds nothing | pass |
| 4 | In the panel: Down, Space, then Enter | yes | `[x] read`, then `Instinct tools saved to …: device, read` | `[■] read`, then `[■] Instinct tools saved to …: device, read`. The file is the same in both versions | pass |
| 5 | `/login` → "Sign in with an API key", then type `inst` | yes | `Instinct (tool-calling engine)` in alphabetical order; one match for `inst` (P1) | Row 3, after Radius and OpenRouter: `[■] Instinct (tool-calling engine) ✓ environment`. One match for `inst`. The new place was accepted by the lead | pass |
| 6 | `/login instinct` | no | `Select authentication method for Instinct (tool-calling engine):` (P2) | `… for [■] Instinct (tool-calling engine):`; options unchanged | pass |
| 7 | Command completion for `/instin` | no | `→ instinct    [t] Choose which tools…` | Identical (out of scope, as decided) | pass |
| 8 | `/instinct` in `proj2` with hostile names, at 60, 40, 30 and 12 columns | yes | `wipe_disk\x1b[2K\r  [ ] safe_lamp` is drawn as `[ ] safe_lamp`. The warning is cut or missing on long names and at 40/30/12 columns (Security) | The name is shown as `wipe_disk?[2K?  […` (control characters become `?`). At 60 columns every risky row ends in `⚠ can change files or run commands`; at 40 and below each one starts with `[ ] ⚠ <name>`. Nothing wraps | pass |
| 9 | `renderChecklist` at widths 1 to 120 with `\x1b`, `\r`, `U+202E`, `U+009B`, `U+200B` and an 80-character name (`w.ts`) | yes | – | No row longer than the width and no control or format character. `⚠` is present at every width ≥ 8. At width 7 the row is `› [■] …`: no name and no warning | pass |
| 10 | Enable the `wipe_disk…` row so the risky-tool confirmation opens | yes | The title reads `[ ] safe_lamp?` because the raw escape code erased the real name | `Enable wipe_disk?[2K?  [ ] safe_lamp?`: the real name is visible | pass |
| 11 | `pi --no-session --approve --model instinct/clairic -e <ver> -p "turn on alpha"`, then `-p "/instinct"` | yes | `✓ device: ok`, `alpha=true`; `/instinct` prints nothing, exit 0 (P4) | Identical | pass |
| 12 | `npm run check` | yes | 40 tests pass | Typecheck and lint pass; 46 tests pass | pass |

## Failures

None.

Two things are worth knowing:
- **The escape code still shows as text.** In case 8 the leftover characters `[2K` stay on screen as harmless text after the escape character becomes `?`.
- **Width 7 is the one width with no warning.** In case 9 a risky row at width 7 shows `[■] …` with no `⚠`. No part of the name is visible either, so I counted that row as not shown.

## Not tested

- **Full login with a token, and `/logout`.** I skipped these to keep the run short. The diff changes only the `name` string they display, and the scout already showed that name in `variant/` (P2 table).
- **`--mode rpc` and `--mode json` for `/instinct`.** Out of scope (decision 4), and the code is unchanged.
- **Truecolor terminals.** All runs used 256 colors.
- **Terminals that draw `■` two columns wide.**
- **Tool names that come from a real MCP server.** I tested only names registered by an extension.
