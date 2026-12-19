# Scorecard: small local models, with and without luvo-core

16 short game ideas (in Dutch, written for children's game prompts), run fully offline on a MacBook Air M4 with 16 GB
memory, 19 December 2026. Each idea has 2–4 checks on what the game must do (goal, timer, theme, number of players,
hazards, shooting) plus "all text is Dutch". 47 checks in total.

![scorecard](scorecard/scorecard.png)

| Generator model | Model alone (1 try) | Model + luvo-core | Games made (alone → luvo-core) | Median time per game (luvo-core) |
|---|---|---|---|---|
| Ministral 3B (`ministral-3:3b`) | 20/47 | **44/47** | 10/16 → 15/16 | 27 s |
| Ministral 8B (`ministral-3:8b`) | 35/47 | **44/47** | 13/16 → 15/16 | 82 s |

- **Model alone:** one generation, schema and safety checks and the bot playtest on, no repairs, no intent alignment.
- **Model + luvo-core:** the full PromptPlay pipeline: plan and intent alignment (`src/pipeline/align-intent.ts`),
  structural and semantic validation, repair loop, bot playtests, honest "not in this game" reporting.
- The remaining failure in both luvo-core runs is the same idea ("Schiet slijmpjes weg…", shoot the slimes), stopped by
  the safety check on purpose. It is counted as a failure.
- The check model (luvo-core) is Qwen2.5 7B (Apache-2.0) with Luvo's instructions (`scripts/offline/luvo-core.Modelfile`).
  The gain comes from the code around the models, not from extra training.

Reproduce: `VV_FILE=intent.ai.ts VV_TAG=<tag> [VV_BARE=1] npx vitest run --config export/vloer-valt/vitest.design.config.ts`
with the offline environment of `scripts/offline/promptplay-offline.command`. Raw results: `docs/scorecard/*.json`.

Limits: one test set written by us, one machine, one run per setting. Treat the numbers as an indication, not a benchmark.
