# Vloer Valt (Floor Falls)

A standalone HTML5 build of a PromptPlay game, for itch.io, CrazyGames and our own site.

- **Levels:** `levels/01–10.json`, made by PromptPlay's own local AI (`luvo-core:0.1` on Ollama, based on Qwen2.5-7B, Apache 2.0) from the briefs in `design.ai.ts`, through the normal pipeline (safety check + playtest). Log: `levels/design-log*.json`.
- **Music:** `levels/NN.music.json`, a bounded plan per level from the same AI (`music.ai.ts`, log in `levels/music-log.json`); the browser's music engine plays it.
- **Privacy:** no account, no network calls, no tracking. Only progress (unlocked level, best points) and the language choice are kept in the player's own localStorage.

## Build

From the repo root:

```
npx vite build --config export/vloer-valt/vite.config.ts      # → export/vloer-valt/dist
npx vite preview --config export/vloer-valt/vite.config.ts     # test on http://localhost:4173
```

Zip the contents of `dist/` (index.html at the top) for itch.io or CrazyGames.

## Designing levels again (local AI only)

```
PROMPTPLAY_AI_PROVIDER=ollama PROMPTPLAY_OLLAMA_GENERATION_MODEL=luvo-core:0.1 PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL=luvo-core:0.1 \
  npx vitest run --config export/vloer-valt/vitest.design.config.ts            # levels (VV_ONLY=3,4 for some)
VV_FILE=music.ai.ts … npx vitest run --config export/vloer-valt/vitest.design.config.ts   # music
```
