# promptplay — Architecture (v0.1)

> `promptplay` is an internal codename.

## Core principle

**The AI is the game developer, but it never writes game code.** It writes a
structured **GameSpec** (JSON). A fixed, deterministic engine compiles that spec
into a playable game.

Consequences:

- Generation is a structured-output problem, not a code-generation problem.
- Every generated game can be validated (structurally, semantically, for safety,
  and by automated playtest) **before** anyone plays it.
- A change request is "edit the spec", so modifying a game is cheap and safe.
- The platform's expressiveness grows by adding vocabulary to the mechanic
  catalog plus the engine system that implements it — never by executing
  arbitrary generated code.

The loop v0.1 must prove:

```
Prompt → AI interpretation → GameSpec → playable game → change request → updated game
```

## System overview

```
┌──────────────── Browser ─────────────────┐       ┌────────────── Server (route handlers) ──────────────┐
│ Prompt / change box ─────────────────────────POST─▶ Pipeline (orchestration only)                       │
│                                          │       │   Prompt safety (cheap, before any generation)      │
│ Spec history (v1, v2, … undo)  ◀───────────────────  AI interpreter (structured output)                 │
│ Change log (human-readable spec diff)    │       │   Structural validation (Zod)                       │
│                                          │       │   SafetyManifest derivation (mechanic catalog)      │
│ Engine (pure TS, deterministic)          │       │   GameSpec safety (policy engine)                   │
│   createWorld(spec) / step(world, input) │       │   Semantic validation                               │
│ Canvas renderer (reads world only)       │       │   Headless playtest (bots)                          │
│ Keyboard input → InputFrame              │       │   Age eligibility                                   │
└──────────────────────────────────────────┘       └─────────────────────────────────────────────────────┘
```

Full safety pipeline: see [SAFETY.md](./SAFETY.md).

### Key decisions

1. **Pure, deterministic engine.** `src/engine` has no DOM, React, network or
   clock access. Fixed 60 Hz timestep, integer tick counter, seeded RNG
   streams. Same spec + seed + inputs ⇒ identical game. This enables headless
   playtests on the server now, and an authoritative multiplayer server later
   without rewriting the simulation.
2. **Spec blocks map to reusable engine systems.** `events[]` → event
   scheduler, `hazards[]` → hazard system, `winCondition` → win system, etc.
3. **Mechanic catalog is the single source of vocabulary.** Every mechanic the
   spec can express is registered in `src/mechanics/catalog.ts` with fixed
   safety metadata. The spec schema is checked against the catalog, so a
   mechanic cannot exist without metadata. The catalog is pure data and imports
   nothing.
4. **Change requests return a whole new spec plus `changedPaths`** (not JSON
   Patch). The server diffs old vs new and rejects edits outside the declared
   paths (prevents silent drift).
5. **Honesty is a schema field.** Out-of-scope requests go into
   `unsupported[]` with any substitution, and are shown to the user.

## Stack

| Concern | Choice |
|---|---|
| App | Next.js 16 (App Router) + TypeScript |
| Schema | Zod 4 (single source for types, runtime validation, LLM JSON Schema) |
| AI | Provider-independent `GameInterpreter` / `SafetyClassifier` interfaces; current implementation: Google Gemini API (`@google/genai`, Interactions API, JSON-Schema structured output), server-side only, models configured by environment |
| Rendering | Canvas 2D, custom renderer |
| Tests | Vitest; live-model eval suites reported separately |
| Persistence | None in v0.1 (in-memory + browser storage for spec history) |

## Game type (v0.1): top-down tile-arena survival

One constrained genre: a 2D top-down tile arena. Covers obstacle games,
floor-is-lava games, dodge games and last-one-standing survival.

### GameSpec (v0.1)

Authoritative definition: `src/spec/schema.ts`.

```
GameSpec {
  specVersion: "0.1"
  seed
  meta:    { title (≤40 chars), description (≤200 chars) }   // plain text only
  arena:   { width 8–24, height 8–24, initialFloor, theme }
  players: { count 1–4, controllers (human|bot)[], moveSpeed 2–8, lives 1–3, abilities (dash|jump)[] }
  events:  TimedEvent[] (≤6)    // { trigger: {every}|{at}, warningSec 0–5, action }
  hazards: HazardDef[]  (≤3)    // sweeper | falling_block | roamer
  pickups: PickupDef[]  (≤3)    // coin | speed | shield
  winCondition: last_alive | survive{seconds} | most_points{seconds, source}
  round:   { maxDurationSec 30–300, countdownSec 0–5 }
}

Action = floor.reshuffle | floor.collapse | floor.restore | arena.shrink
       | hazard.spawn | players.speed | modify

Trigger = {every} | {at} | {scoreReaches} | {everyPoints} | {playersLeft} | {onLifeLost}
```

### Runtime modifiers (Milestone 4)

`modify` is the generic, declarative way to change the game while it is
played: `{ kind: "modify", target, subject?, op, value }`.

- `target` is a finite allowlist (`hazard.speed`, `player.moveSpeed`,
  `pickup.spawnEverySec`, `pickup.max`), each a catalog mechanic with safety
  metadata (so the manifest, policy and kill switch cover it).
- `op` is `add` | `multiply` | `set`, with per-op value ranges (Zod).
- The engine keeps runtime parameters (`world.runtime`), initialised from the
  spec, and clamps every change to `RUNTIME_LIMITS`, so repeated escalation
  stays bounded. Existing hazards are rescaled immediately; new spawns use the
  current value. No randomness: modifiers are fully deterministic.
- State triggers read existing deterministic state: highest score, players
  still in, total lives lost. They schedule the effect after `warningSec`.
- Backward compatible: initial runtime values equal the spec values, and
  frozen simulation fingerprints (`tests/engine/regression.test.ts`) prove
  existing specs simulate bit-for-bit as before. `specVersion` stays `0.1`
  (the change is additive).

AI response envelope (not stored in the game):
`{ spec, summary, assumptions[], unsupported[{request, substitution}], changedPaths?, declined? }`.

### What v0.1 can generate

- 2D top-down tile arena, 8×8 to 24×24, five colour themes.
- 1–4 players: humans on one shared keyboard; bots fill remaining slots.
- Timed / recurring events with warnings: floor reshuffle, collapse, restore,
  arena shrink, hazard spawns, speed changes.
- 3 hazards, 3 pickups, 3 win conditions; lives, speed, dash, jump.
- Natural-language changes to any of the above, with a diff and undo.
- Honest reporting of anything it could not do.

### What v0.1 cannot generate

- Online / networked multiplayer.
- 3D, gravity/platforming, real physics.
- Custom art, sprites, audio (themes are palettes + primitive shapes).
- Arbitrary game logic or scripting; mechanics outside the catalog
  (shooting, building, inventories, dialogue, levels/progression).
- Other genres.
- Accounts, saving, sharing, publishing, chat, voice, purchases, user media.
- Live mutation mid-round (a change restarts the round).

## Folder structure

```
app/                      Next.js routes (UI + route handlers); no game or safety logic
src/
  mechanics/              catalog: every mechanic id + safety metadata (pure data)
  spec/                   Zod GameSpec, semantic validation, diff, migrations, golden examples
  engine/                 pure TS simulation: world, step, rng, systems/, bots, playtest
  render/                 canvas renderer, keyboard input
  ui/                     React components (render decisions, never make them)
  safety/                 policy engine (Milestone 2) — see SAFETY.md
  ai/                     AI interpreter + prompt-safety classifier (Milestone 3)
  pipeline/               orchestration of the stages (Milestone 3)
  boundaries/             interfaces for future accounts, communication, commerce,
                          publishing, abuse controls — "disabled" implementations only
tests/
docs/
```

### Module boundaries (enforced by `tests/boundaries.test.ts`)

| Module | May import |
|---|---|
| `mechanics` | nothing |
| `spec` | `mechanics` |
| `engine` | `engine`, `spec`, `mechanics` — no DOM, React, `render`, `ui`, `safety`, `ai` |
| `safety` | `safety`, `mechanics`, `spec` (types) — no `engine`, `ai`, `ui`, React |
| `boundaries` | `safety` (types) |
| `render` | `engine`, `spec` |
| `ui` | anything except server-only modules |

## Milestones

1. GameSpec → mechanic catalog → deterministic engine → hand-authored playable game → tests.
2. Safety policy types → manifest derivation → deterministic evaluator → text scanners → safety tests.
3. Prompt → prompt safety → AI interpretation → GameSpec → validation → safety → playable game.
4. Natural-language modification → new GameSpec → full safety pipeline → validated diff → updated game.

## Hardest technical risks

1. **Schema expressiveness vs reliability** — vocabulary design is the core work.
2. **Valid-but-unplayable specs** — mitigated by headless bot playtests.
3. **Faithful, scoped changes** — `changedPaths` contract + diff enforcement.
4. **Honest out-of-scope handling** — mandatory `unsupported[]`.
5. **Latency** — cheap prompt safety first, cached system prompt, progress UI.
6. **Bot quality** — bots must react to warnings or single-human games prove nothing.
7. **Future networking** — only cheap if determinism + input frames hold now.
8. **Spec evolution** — `specVersion` + migrations from day one.

## AI provider (Milestone 3)

The pipeline depends only on two provider-independent interfaces in
`src/ai/types.ts`: `GameInterpreter` (natural language → GameSpec envelope) and
`SafetyClassifier` (text → classifier signals). The current implementation is
Google Gemini (`src/ai/gemini*.ts`, server-only, `@google/genai` Interactions
API):

- **Models are configuration** (`PROMPTPLAY_GENERATION_MODELS`,
  `PROMPTPLAY_CLASSIFIER_MODELS`): ordered lists of free-tier models. A model
  returning 404 (unavailable), 429 (quota) or 503 (overloaded) is skipped for
  60 s and the next model is used. No SDK-level retries.
- **Structured output** against a JSON Schema derived from the Zod GameSpec.
  Gemini does not document `oneOf`/`const` and live testing showed required
  fields inside object unions are not enforced, so for Gemini the model-facing
  schema flattens object unions (combined discriminator enum, branch fields
  nullable) and the adapter drops nulls. The unchanged Zod schema then
  validates the exact shape server-side.
- `store: false` on every request (no server-side interaction storage for
  later retrieval).
- **Development only:** the Gemini free tier states that content is used to
  improve Google's products. Approved for development testing with the
  developer's own prompts; a child-facing launch requires a data-use review
  (e.g. a paid tier with different terms, or another provider).

### Playtest and beginners (Milestone 6A)

- **Human role in playtests.** The headless playtest drives every player with
  the bot AI but keeps each slot's controller (`createWorld(spec, { botDriven })`),
  so enemies with `target: "human"` chase the human slot exactly as in a real
  game. Real games are unchanged: human slots get no bot state.
- **Beginner check** (`TOO_HARD_FOR_BEGINNERS`). The human slots are also played
  by a *beginner* bot (playtest only): it stands still for 1.5 s after the
  countdown, then decides about every 0.7 s and does not react instantly to
  danger. Over 12 fixed seeds the game fails if a human is out within 5 s in
  more than 15% of rounds, or within 10 s in more than 34%. The verdict feeds
  the normal repair loop; the generation prompt explains how to fix it. No new
  mechanics: only the playtest and the prompt changed.
- **Keyboard.** With a single human, P1 accepts WASD *and* the arrow keys (plus
  Right Shift / Enter / `/`). With two or more humans the bindings stay separate.

### Combat & enemies (Milestone 5)

Declarative and finite, like everything else in the GameSpec:

- `enemies[]` (0–3 tiers: `normal` | `strong` | `elite`): `behavior` (`roam` |
  `chase`), `target` (`nearest_player` | `human`), bounded `speed`, `health`
  and starting `count`. Stronger variants are higher tiers with higher stats.
- `players.attack` (`null` or `{ kind: "projectile", damage, projectileSpeed,
  cooldownSec, rangeTiles }`): humans fire in their facing direction (fire key
  per player); bots aim at the nearest enemy in 8 directions. **Projectiles
  only ever damage enemies — never players** (no player-vs-player combat).
- `enemy.spawn` action (any trigger) spawns a defined tier; enemies are capped
  at 12 at once and spawn ≥3 tiles from players.
- New runtime modifier targets: `enemy.speed`, `enemy.health` (per tier or
  all), `attack.damage`, `attack.cooldownSec`, `attack.projectileSpeed`.
- `most_points` can score by `defeats`.
- Backward compatible: both fields default to empty/`null`; combat systems are
  no-ops and consume no randomness without enemies or an attack (enemies use a
  separate RNG stream). Frozen fingerprints prove existing specs are unchanged.
