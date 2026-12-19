# PromptPlay Offline

PromptPlay can run entirely on one computer: Ministral 3B (Mistral AI, open weights) designs the game,
luvo-core checks it, the engine builds and bot-tests it. Nothing leaves the machine. How well that works with and
without luvo-core: [SCORECARD.md](SCORECARD.md).

## Install (once)

Needs a Mac with Apple silicon and 16 GB memory, [Ollama](https://ollama.com/download), Node.js 20+ and about 15 GB
free disk. Run `scripts/offline/install.command`: it downloads Ministral 3B and Qwen2.5 7B through Ollama (about 8 GB),
creates `luvo-core:0.1` from `scripts/offline/luvo-core.Modelfile` and builds the app.

## Start

Double-click `scripts/offline/promptplay-offline.command`. It opens `http://127.0.0.1:3200`; switch Wi-Fi off and
make a game. For the larger model: `PROMPTPLAY_GEN_MODEL=ministral-3:8b scripts/offline/promptplay-offline.command`.

## What guarantees "nothing leaves"

- `PROMPTPLAY_OFFLINE=true` makes the server refuse to start unless every AI endpoint is on loopback,
  `PROMPTPLAY_LOCAL_AI_ONLY` is on and no cloud key is set (`src/offline.ts`, `instrumentation.ts`).
- After start, every server-side `fetch` to a non-loopback host fails closed with `OfflineBlockedError`.
- The UI shows an offline badge; `/api/health` reports `offline: true`.
- The decisive check is physical: switch Wi-Fi off and make a game.

## Limits

One game at a time; on an M4 with 16 GB about half a minute with Ministral 3B, 1–2 minutes with 8B. Secrets for this computer live in
`~/.promptplay-offline` (created on first start, never in git); data in `~/.promptplay-offline-data`.
