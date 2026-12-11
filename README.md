<p align="center">
  <img src="assets/banner.svg" alt="instinct: Pi, without the chat. &quot;lights off in the bedroom&quot; becomes lights(room: bedroom, on: false)" width="100%">
</p>

<p align="center">
  <a href="https://pi.dev"><img alt="Pi package" src="https://img.shields.io/badge/pi-package-F29A8D?style=flat-square&labelColor=161d27"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-c3c5c8?style=flat-square&labelColor=161d27"></a>
  <img alt="Single commands 46/46" src="https://img.shields.io/badge/single-46%2F46-387c9f?style=flat-square&labelColor=161d27"> <img alt="Several commands 29/30" src="https://img.shields.io/badge/multi-29%2F30-387c9f?style=flat-square&labelColor=161d27">
  <img alt="Decision 0.4 s" src="https://img.shields.io/badge/decision-~0.4s-F1BE58?style=flat-square&labelColor=161d27">
</p>

**instinct** is a [Pi](https://pi.dev) provider that turns Pi into a **tool-calling engine**. There is no
chat model: an extraction model (Cloudflare Clairic) reads the request, picks one tool and fills its typed
arguments. Pi runs the tool, and the turn ends with a one-line report.

```
> turn the living room speaker down to 20
  speaker speaker="living-room" action="volume" level=20
  ✓ speaker: ok
```

It acts on instinct: fast (about 0.4 s per decision), cheap (about $0.0003 per command) and predictable.
That suits commands with a fixed set of choices, like lights, speakers, scenes and routines.

<p align="center">
  <img src="assets/how-it-works.svg" alt="Figure 1, how instinct works: 1. you say a request; 2. Clairic fills one typed field per tool argument plus a tool field, each with a confidence; 3. Pi runs the chosen tool; 4. a one-line report comes back, with no second model call. In every figure, coral is the request, blue the decision, yellow the tool call and green the report." width="100%">
</p>

<p align="center">
  <img src="assets/compare.svg" alt="Figure 2: a chat model thinks, calls the tool, then writes a reply. instinct decides in 0.4 s, calls the tool and returns a fixed report." width="100%">
</p>

## Install

```sh
pi install git:github.com/cfstcyr/pi-instinct
```

## Set up

1. **Log in:** `/login`, then choose **[■] Instinct (tool-calling engine)**. There are two ways:
   - **Sign in with an account → Use your Wrangler login.** This reuses `wrangler login`. Pi refreshes the
     token on its own through `wrangler auth token`.
   - **Sign in with an API key → Cloudflare API token.** Create a token with the **Workers AI** template at
     <https://dash.cloudflare.com/profile/api-tokens>.

   If you have several Cloudflare accounts, Pi asks which one to use. You can also skip `/login` and set
   `CLOUDFLARE_API_KEY` (or `CLOUDFLARE_API_TOKEN`) and `CLOUDFLARE_ACCOUNT_ID`, like Pi's built-in
   Cloudflare providers.
2. **Pick the model:** `/model instinct/clairic`.
3. **Choose the tools** the engine may call: `/instinct`. Under the `[■] instinct` title it lists the active tools
   whose arguments it can fill (`[■]` enabled, `[ ]` disabled) and saves your choice.
4. **Describe your home (optional)** in an `AGENTS.md` (or `CLAUDE.md`) at the root of the project. The
   model reads it before every request, so it can map your own names to the tools' values. Write short facts,
   not instructions: what each name means, in the words you say. Use the exact enum values of your tools.

   ```markdown
   # Home

   - Rooms: "the den" or "living room" = `salon`, "the bunker" = `cuisine`, "the kid's room" = `chambre`.
   - The reading lamp is in the `salon`.
   - Playlists: "Grandma's mix" = routine `soiree-lac-emeraude`; "something calm" = routine `jazz-doux`.
   - "Bedtime" means: lights off everywhere, then the `chambre` speaker at 5.
   ```

   Only the project's own files are sent to Cloudflare, never `~/AGENTS.md` or `~/.pi/agent/AGENTS.md`. Keep the
   file small (up to 12,000 characters are sent), and leave secrets out of it. It can't add choices: a name
   that isn't an enum value of a tool still can't be picked.

## Models

| Model                    | Backend                      | Single commands (46) | Several commands (30, held out) | Decision time | Cost                   |
| ------------------------ | ---------------------------- | -------------------- | ------------------------------- | ------------- | ---------------------- |
| `instinct/clairic`       | Cloudflare Clairic, 27B      | 46/46                | 29/30                           | ~0.5–0.8 s    | $0.24 / M input tokens |
| `instinct/clairic-flash` | Cloudflare Clairic Flash, 9B | 44/46                | 25/30                           | ~0.4–0.6 s    | $0.10 / M input tokens |

Use `instinct/clairic`. The provider is named `instinct` and not after its model, so other extraction backends
can be added later as `instinct/<model>`.

## How it works

1. Each tool argument becomes one typed extraction field: string enums become `enum`, booleans become
   `boolean`, numbers and integers become `number` (keeping their bounds), and strings become `text`. One
   more field, `tool`, chooses a tool name or `none`.
2. A single request to the model answers every field, each with a confidence.
3. If the chosen tool is confident enough and its required arguments are filled, Pi receives the tool call.
   Your permission rules and `tool_call` handlers apply as usual. Otherwise the engine says what was missing
   and does nothing.
4. After the tool runs, the engine replies with `✓`/`✗` and a short summary, without a second model call.
   It marks a result failed when it has `isError`, `{"ok": false}`, or a `report` item whose `status` is not
   `confirmed`.

## Several commands, follow-ups and retries

<p align="center">
  <img src="assets/multi.svg" alt="Figure 3: one message with three commands is split into parts; each part is read with the full message around it, and all parts run in parallel. Then the engine retries a failed call once, and reports one line per call." width="100%">
</p>

```
> turn off the living room, set the bedroom lights to 20% and play the sleep music
  lights room="living-room" on=false
  lights room="bedroom" on=true brightness=20
  routine name="sleep"
  ✓ lights: ok
  ✓ lights: ok
  ✓ routine: ok
> and the kitchen too
  lights room="kitchen" on=true brightness=20
  ✓ lights: ok
```

- **Several commands in one message.** The message is cut on `,` `;` `:` `and` `then` (and their French
  equivalents). Each part is read with the full message around it, so a verb, place or number said once
  applies to every part: "turn on the bedroom and the living room" gives two calls. Parts that are not
  commands ("thanks", "what's the weather") are dropped. The parts are planned in parallel.
- **Order.** Parts joined by "then" run one after the other. If a step still fails after its retry, the
  later steps are skipped and listed as skipped. Other parts run together.
- **Follow-ups.** The calls of the previous turn are given to the model, so "and the kitchen too",
  "louder", "no, 30" reuse the previous tool and arguments and change only what you said.
- **Retry once.** A call whose tool reports a failure (`{"ok": false}` or an unconfirmed item) runs once
  more. A thrown error or a rejected argument is not retried.
- **Act on results.** After tools run, the model sees the request and every call with its result, and
  picks the next action or stops. Tools marked read-only (`readOnlyHint`, as MCP tools declare) run first for
  conditions and lookups: "if the kitchen is off, turn it on" reads the kitchen, then acts only if it is
  off; "pause whatever is playing" reads every room, then pauses each one that plays. A read that answers a
  question ("is the kitchen on?") is shown in the report. At most 6 rounds per message.
- **Never guess.** A part whose required argument is still empty, or that states a number the model could
  not place, is not run. The report says what is missing.

Why this works better than asking the model to split the message: in testing, every prompt that asked
Clairic for a list of commands lost parts (best 11/16). Splitting in code and showing the full message
around each part got 16/16, and a second, tool-specific pass recovers empty arguments.

## Write tools that work well

- Use **enums** for every closed choice (rooms, devices, actions). Free text is where mistakes happen.
- Put **example phrasings** in the tool description, in the languages you use, for example
  `Examples: "volume to 20", "a bit quieter", "next song"`. In testing, this one change took Clairic Flash
  from 22/26 to 26/26 on the first test set.
- Say how to read **numbers** when two tools take them, for example "A number without % on a speaker is a
  volume" and "Brightness is always a percent".
- Say what the tool is **not** for when two tools are close (for example "Not for volume" on a music
  routine).
- Describe your **setup in AGENTS.md** (or CLAUDE.md): rooms, device nicknames, playlists, habits. Only the files of
  the project are sent: the git repo around the folder Pi runs in (or that folder when there is no repo), never
  the home folder or Pi's agent folder (e.g. `~/AGENTS.md`, `~/.pi/agent/AGENTS.md`). Instinct puts their text before every request, so a repo can hold the whole
  house and the model picks from it. Keep them short: every request carries them (cut at 12,000
  characters, innermost file kept first, the cut is marked). The enum values in the tool schema still decide what can be sent.
- Arguments of other types (arrays, objects) are skipped. A tool that requires one cannot be chosen.

## Settings

`/instinct` writes `~/.pi/agent/instinct.json`, or `<project>/.pi/instinct.json` when that file exists, so each
project can have its own tools.

```json
{ "tools": ["lights", "speaker", "routine"], "minConfidence": 0.6, "languages": "French or English" }
```

| Setting         | Environment variable             | Default             | Meaning                                                                                         |
| --------------- | -------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| `tools`         | `PI_INSTINCT_TOOLS` (comma list) | none                | Tools the engine may call                                                                       |
| `minConfidence` | `PI_INSTINCT_MIN_CONFIDENCE`     | `0.6`               | Below this, it asks instead of acting                                                           |
| `languages`     | `PI_INSTINCT_LANGUAGES`          | `French or English` | Named in the request; this improved accuracy in tests                                           |
| `contextFiles`  | `PI_INSTINCT_CONTEXT_FILES`      | `true`              | Give the model the project's own AGENTS.md / CLAUDE.md text. `false` or `0` turns it off        |
|                 | `PI_INSTINCT_DRY_RUN=1`          | off                 | Print the planned calls instead of running them                                                 |
|                 | `PI_INSTINCT_TIMEOUT_MS`         | `10000`             | Per-request timeout; a request that times out is sent once more. Not a positive number: `10000` |
|                 | `PI_INSTINCT_DEBUG=1`            | off                 | Add the model's raw answers to the reply                                                        |

## Limits

- Conditions need a read-only tool that reports the state they depend on.
- Results are cut to 1,500 characters and passed as data; a result that reads like an instruction can still
  sway the model's choice, though it can only pick from your enums.
- No conversation: questions get "No tool matches". Switch models with `/model` to chat.
- Only text input. Each part sends every enabled tool's fields, so keep the list short. With three tools,
  a part is about 1,400 tokens.
- The engine runs tools without a model reviewing the call. `/instinct` asks for confirmation before it enables
  `bash`, `write`, `edit`, or any tool marked destructive.

## Development

```sh
npm ci              # dev tools: TypeScript, Biome, Pi types
npm run typecheck   # strict tsc, no emit (Node runs the .ts files directly)
npm run lint        # biome check: format and lint
npm run check       # typecheck + lint + test
```

Test hooks, read once in `src/test-hooks.ts`: `PI_INSTINCT_CF_API` and `PI_INSTINCT_CF_RUN_BASE` point the
Cloudflare API and model requests at local servers; `PI_INSTINCT_PREVIOUS` (JSON list of `{name, args}`) stands
in for the previous turn in evals. `PI_INSTINCT_DUMP=<file>` appends each request payload to a file.

## Tests

```sh
npm test                                 # offline: engine, login, settings, and turn flow through real Pi with a fake model (46 tests)
node test/eval-live.mjs clairic conditional-holdout  # conditions, through real Pi against a simulated house
node test/eval.mjs clairic multi-holdout # live accuracy, dry run, needs a project with the tools
test/live.sh ~/my-project                # real devices, every change undone; log in test/proof/
```

Sets in `test/eval/`: `cases`, `multi` and `followup` were used for tuning; `holdout`, `multi-holdout` and
`followup-holdout` were written afterwards and never tuned on. Latest results are in `test/proof/`.

## Images

`uv run scripts/build-assets.py` rebuilds every file in `assets/`. The text in them is drawn as outlines,
because GitHub blocks fonts inside README images. Edit the wording in the script, not in the SVG files.

## License

MIT
