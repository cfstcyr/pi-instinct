<p align="center">
  <img src="assets/banner.svg" alt="instinct: Pi as a tool-calling engine. &quot;lights off in the bedroom&quot; becomes lights(room: bedroom, on: false)" width="100%">
</p>

<p align="center">
  <a href="https://pi.dev"><img alt="Pi package" src="https://img.shields.io/badge/pi-package-f77f00"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="Accuracy 46/46" src="https://img.shields.io/badge/eval-46%2F46-3a8f6c">
  <img alt="Decision 0.4 s" src="https://img.shields.io/badge/decision-~0.4s-6b5bd2">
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
  <img src="assets/how-it-works.svg" alt="How instinct works: 1. you say a request; 2. Clairic fills one typed field per tool argument plus a tool field, each with a confidence; 3. Pi runs the chosen tool; 4. a one-line report comes back, with no second model call." width="100%">
</p>

<p align="center">
  <img src="assets/compare.svg" alt="A chat model thinks, calls the tool, then writes a reply. instinct decides in 0.4 s, calls the tool and returns a fixed report." width="100%">
</p>

## Install

```sh
pi install git:github.com/cfstcyr/pi-instinct
```

## Set up

1. **Log in:** `/login`, then choose **Instinct**. There are two ways:
   - **Sign in with an account → Use your Wrangler login.** This reuses `wrangler login`. Pi refreshes the
     token on its own through `wrangler auth token`.
   - **Sign in with an API key → Cloudflare API token.** Create a token with the **Workers AI** template at
     <https://dash.cloudflare.com/profile/api-tokens>.

   If you have several Cloudflare accounts, Pi asks which one to use. You can also skip `/login` and set
   `CLOUDFLARE_API_KEY` (or `CLOUDFLARE_API_TOKEN`) and `CLOUDFLARE_ACCOUNT_ID`, like Pi's built-in
   Cloudflare providers.
2. **Pick the model:** `/model instinct/clairic`.
3. **Choose the tools** the engine may call: `/instinct`. It lists the active tools whose arguments it can fill
   and saves your choice.

## Models

| Model | Backend | Accuracy on 46 test requests | Decision time | Cost |
|---|---|---|---|---|
| `instinct/clairic` | Cloudflare Clairic, 27B | 46/46 | ~0.46 s | $0.24 / M input tokens |
| `instinct/clairic-flash` | Cloudflare Clairic Flash, 9B | 41/46 | ~0.37 s | $0.10 / M input tokens |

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

## Write tools that work well

- Use **enums** for every closed choice (rooms, devices, actions). Free text is where mistakes happen.
- Put **example phrasings** in the tool description, in the languages you use, for example
  `Examples: "volume to 20", "a bit quieter", "next song"`. In testing, this one change took Clairic Flash
  from 22/26 to 26/26 on the first test set.
- Say what the tool is **not** for when two tools are close (for example "Not for volume" on a music
  routine).
- Arguments of other types (arrays, objects) are skipped. A tool that requires one cannot be chosen.

## Settings

`/instinct` writes `~/.pi/agent/instinct.json`, or `<project>/.pi/instinct.json` when that file exists, so each
project can have its own tools.

```json
{ "tools": ["lights", "speaker", "routine"], "minConfidence": 0.6, "languages": "French or English" }
```

| Setting | Environment variable | Default | Meaning |
|---|---|---|---|
| `tools` | `PI_INSTINCT_TOOLS` (comma list) | none | Tools the engine may call |
| `minConfidence` | `PI_INSTINCT_MIN_CONFIDENCE` | `0.6` | Below this, it asks instead of acting |
| `languages` | `PI_INSTINCT_LANGUAGES` | `French or English` | Named in the request; this improved accuracy in tests |
| | `PI_INSTINCT_DRY_RUN=1` | off | Print the decided call instead of running it |
| | `PI_INSTINCT_DEBUG=1` | off | Add the model's raw answers to the reply |

## Limits

- One tool per message. "Lights off and pause the music" runs only one of them.
- No conversation: questions get "No tool matches". Switch models with `/model` to chat.
- Only text input. Each request includes every enabled tool's fields, so keep the list short. With three
  tools, a request is about 1,400 tokens.
- The engine runs tools without a model reviewing the call. `/instinct` asks for confirmation before it enables
  `bash`, `write`, `edit`, or any tool marked destructive.

## Tests

```sh
npm test                                 # offline: engine, both login methods, settings (18 tests)
node test/eval.mjs clairic holdout       # live accuracy, dry run, needs a project with the tools
test/live.sh ~/my-project                # real devices, every change undone; log in test/proof/
```

`test/eval/cases.json` (26 requests) was used to tune tool descriptions; `holdout.json` (20 new phrasings)
was never tuned on.

## License

MIT
