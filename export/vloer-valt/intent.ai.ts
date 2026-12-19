/**
 * Intent check for PromptPlay's local AI (18 Dec 2026): does the game do what the idea asks?
 * 16 Dutch ideas, each with a few hard expectations (goal, mechanics, players) plus a language check.
 * One attempt each through the normal pipeline (local AI + safety check + playtest). Nothing leaves this machine.
 *   PROMPTPLAY_AI_PROVIDER=ollama PROMPTPLAY_LOCAL_AI_ONLY=true PROMPTPLAY_OLLAMA_GENERATION_MODEL=ministral-3:8b \
 *   PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL=luvo-core:0.1 PROMPTPLAY_OLLAMA_CLASSIFIER_NUM_GPU=22 \
 *   VV_FILE=intent.ai.ts VV_TAG=baseline npx vitest run --config export/vloer-valt/vitest.design.config.ts
 * Writes export/vloer-valt/compare/intent-<tag>.json. VV_CASES=1,4 runs a subset.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { test } from "vitest";
import { createGame } from "@/pipeline/run";
import { pipelineDeps, modelInfo } from "@/server/deps";
import type { GameSpec } from "@/spec/schema";

type Check = [label: string, ok: (s: GameSpec) => boolean];
const win = (s: GameSpec) => s.winCondition;
const pickup = (s: GameSpec, k: string) => s.pickups.some((p) => p.kind === k);
const hazard = (s: GameSpec, k: string) => s.hazards.some((h) => h.kind === k) || s.events.some((e) => e.action.kind === "hazard.spawn" && e.action.hazard === k);
const collect: Check = ["doel: meeste punten met pickups", (s) => win(s).type === "most_points" && (win(s) as { source?: string }).source === "pickups" && pickup(s, "coin")];
const humans = (s: GameSpec) => s.players.controllers.filter((c) => c === "human").length;

export const CASES: { idea: string; checks: Check[] }[] = [
  { idea: "Een kat die vallende pizza's vangt in de keuken, 45 seconden", checks: [collect, ["geen gevaar dat de pizza's voorstelt als enige inhoud", (s) => pickup(s, "coin")], ["45 seconden", (s) => "seconds" in win(s) && (win(s) as { seconds: number }).seconds === 45]] },
  { idea: "Verzamel zoveel mogelijk sterren in 60 seconden", checks: [collect, ["60 seconden", (s) => (win(s) as { seconds?: number }).seconds === 60]] },
  { idea: "Ontwijk vallende stenen en blijf 45 seconden in leven", checks: [["doel: overleven", (s) => win(s).type === "survive"], ["vallende blokken", (s) => hazard(s, "falling_block")]] },
  { idea: "Robots achtervolgen me en ik kan ze wegschieten", checks: [["schieten aan", (s) => s.players.attack !== null], ["achtervolgende vijanden", (s) => s.enemies.some((e) => e.behavior === "chase")]] },
  { idea: "Met z'n tweeën op één toetsenbord, wie het langst blijft staan wint", checks: [["2 mensen", (s) => humans(s) === 2], ["laatste over", (s) => win(s).type === "last_alive"]] },
  { idea: "Ontsnap uit een doolhof voordat de tijd op is", checks: [["doel: ontsnappen", (s) => win(s).type === "reach_exit"]] },
  { idea: "De vloer verdwijnt steeds meer en wie valt is af", checks: [["vloer stort in", (s) => s.events.some((e) => e.action.kind === "floor.collapse" || e.action.kind === "arena.shrink")]] },
  { idea: "Een ijsbaan waar je sneeuwballen moet ontwijken", checks: [["ijsthema", (s) => s.arena.theme === "ice"], ["iets om te ontwijken", (s) => s.hazards.length > 0 || s.enemies.length > 0]] },
  { idea: "Pak snoepjes, de rode snoepjes zijn extra veel waard", checks: [collect, ["rode munt", (s) => pickup(s, "red_coin")], ["snoepthema", (s) => s.arena.theme === "candy"]] },
  { idea: "Monsters die elke 15 seconden sneller worden", checks: [["vijanden", (s) => s.enemies.length > 0], ["sneller elke 15 s", (s) => s.events.some((e) => "every" in e.trigger && e.trigger.every === 15 && e.action.kind === "modify" && e.action.target === "enemy.speed")]] },
  { idea: "Een lava-arena met een draaiende laserbalk", checks: [["lavathema", (s) => s.arena.theme === "lava"], ["draaiende balk", (s) => hazard(s, "sweeper")]] },
  { idea: "Een makkelijk spelletje voor mijn broertje van 6", checks: [["3 levens", (s) => s.players.lives === 3], ["geen achtervolgers", (s) => !s.enemies.some((e) => e.behavior === "chase")]] },
  { idea: "Pak de snelheidsboosts en ontwijk de stuiterende ballen", checks: [["snelheidsboost", (s) => pickup(s, "speed")], ["stuiterende ballen", (s) => hazard(s, "roamer")]] },
  { idea: "Schiet slijmpjes weg, wie de meeste verslaat wint", checks: [["schieten aan", (s) => s.players.attack !== null], ["punten door verslaan", (s) => win(s).type === "most_points" && (win(s) as { source?: string }).source === "defeats"]] },
  { idea: "Een bos waar de vloer elke 20 seconden verandert", checks: [["bosthema", (s) => s.arena.theme === "forest"], ["vloer husselt elke 20 s", (s) => s.events.some((e) => "every" in e.trigger && e.trigger.every === 20 && e.action.kind === "floor.reshuffle")]] },
  { idea: "Vang de appels die uit de boom vallen", checks: [collect] },
];

const ENGLISH = /\b(survive|surviving|collect|coins?|dodge|players?|enemies|score|points|catch|jump|lives)\b/i;

test("intentiecheck", async () => {
  const tag = process.env.VV_TAG ?? "model";
  const dir = new URL("./compare/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const only = (process.env.VV_CASES ?? "").split(",").map(Number).filter(Boolean);
  const rows: unknown[] = [];
  let passed = 0, total = 0;
  for (const [i, c] of CASES.entries()) {
    if (only.length && !only.includes(i + 1)) continue;
    const t0 = Date.now();
    // VV_BARE=1: the model on its own (one try, no repairs, no intent alignment); the safety check and playtest stay on.
    const base = pipelineDeps(undefined, "intent-check");
    const deps = process.env.VV_BARE === "1" ? { ...base, maxRepairs: 0, alignIntent: false } : base;
    const r = (await createGame(deps, c.idea)) as unknown as { spec?: GameSpec; summary?: string } & Record<string, unknown>;
    const secs = Math.round((Date.now() - t0) / 100) / 10;
    const s = r.spec;
    const results = s ? c.checks.map(([label, ok]) => ({ label, ok: safe(() => ok(s)) })) : c.checks.map(([label]) => ({ label, ok: false }));
    const text = s ? `${s.meta.title} ${s.meta.description} ${r.summary ?? ""}` : "";
    const dutch = Boolean(s) && !ENGLISH.test(text);
    results.push({ label: "tekst helemaal Nederlands", ok: dutch });
    for (const x of results) { total++; if (x.ok) passed++; }
    rows.push({ n: i + 1, idea: c.idea, made: Boolean(s), seconds: secs, title: s?.meta.title, description: s?.meta.description, results, win: s?.winCondition, pickups: s?.pickups.map((p) => p.kind), hazards: s?.hazards.map((h) => h.kind), enemies: s?.enemies.length, attack: Boolean(s?.players.attack), theme: s?.arena.theme, outcome: s ? undefined : r });
    console.log(`[${tag}] ${i + 1} ${s ? "gemaakt" : "NIET gemaakt"} ${secs}s ${results.map((x) => (x.ok ? "✓" : "✗") + " " + x.label).join(" | ")}`);
  }
  console.log(`[${tag}] SCORE ${passed}/${total}`);
  writeFileSync(new URL(`intent-${tag}.json`, dir), JSON.stringify({ model: modelInfo(), bare: process.env.VV_BARE === "1", passed, total, rows }, null, 2) + "\n");
}, 7_200_000);

function safe(f: () => boolean): boolean {
  try { return f(); } catch { return false; }
}
