import { describe, expect, it, vi } from "vitest";
import { withLang } from "@/i18n/server";
import { langFromCookieHeader, t } from "@/i18n/lang";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import type { GamePlan } from "@/ai/luvo/game-plan";
import { createGame, modifyGame } from "@/pipeline/run";
import { unsupportedRequest } from "@/pipeline/scope";
import { suggestedGame } from "@/pipeline/suggested-game";
import { gameEditFor } from "@/pipeline/game-edits";
import { speedEditDirection } from "@/ai/luvo/speed-edit";
import { durationEditSeconds } from "@/ai/luvo/duration-edit";
import { pickupAddEdit } from "@/pipeline/pickup-rate";
import { describeChanges, goalText } from "@/spec/describe";
import { CHANGE_IDEAS, CHANGE_IDEAS_EN, changeIdeas } from "@/ui/change-ideas";
import { errorHelp, WAITS } from "@/ui/error-help";
import { MESSAGES } from "@/pipeline/messages";
import type { GameSpec } from "@/spec/schema";
import { deps, FakeClassifier } from "../pipeline/fakes";

/**
 * English studio for a tester's retest (3 Dec 2026): the studio was Dutch only since 30 Nov. His session, in
 * English, must contain no Dutch and still take the same exact routes as the Dutch one.
 */
const P1 =
  "One screen game. Items drop from top of screen. There are platforms on which characters can jump on top of, and to where the items will stop dropping too. Some items give points, others give some effects, like more speed, more size. There is water on bottom of screen. If character drops there, it is slow to move and need to get up from there. Bigger the size, slower, but bigger pushes smaller sized one.";
const P2 =
  "Coins appear on screen. Characters are Ice Skaters, therefore accelerating movement system. Some spots of ice are weak spots, and they start cracking. After too many times going over, they will fall through the ice and be eliminated from the competition. One with most coins when time runs out, is the winner. There are 2 minutes to collect coins.";
const CHANGES = [
  "Make enemies (the red star kind cicles) be competitotrs who are also trying to collect coins.",
  "Make Coins move around",
  "Add also red coins, which are worth 5 points each.",
  "make more enemies",
  "Make it harder",
];

/** Common Dutch words that never appear in an English sentence. */
const DUTCH = /\b(?:je|jij|jouw|het|een|niet|munten|spelers?|vijanden|tegels|levens|seconden|nog|wordt|zijn|deze|met|van|naar|toegevoegd|veranderd)\b/iu;
const english = (texts: (string | null | undefined)[]) => {
  for (const x of texts) if (x) expect(x, x).not.toMatch(DUTCH);
};

const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", planModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192, classifierNumCtx: 2048, classifierThink: false };
const response = (value: unknown) => Response.json({ message: { content: JSON.stringify(value) }, prompt_eval_count: 300, eval_count: 40 });
const MODEL_PLAN: GamePlan = { title: "Ice Skaters", theme: "ice", goal: "collect", hazard: "roamer", enemies: "roam", floor: "none", boosts: true };
const interpreter = (f: typeof fetch) => new LuvoGameInterpreter(cfg, f, "compact");

describe("language choice", () => {
  it("cookie first, then the deployment default, Dutch otherwise", () => {
    expect(langFromCookieHeader("a=1; pp_lang=en; b=2")).toBe("en");
    expect(langFromCookieHeader("pp_lang=nl", "en")).toBe("nl");
    expect(langFromCookieHeader("pp_lang=xx", "en")).toBe("en");
    expect(langFromCookieHeader(null)).toBe("nl");
    expect(t("ja", "yes")).toBe("ja");
    expect(withLang("en", () => t("ja", "yes"))).toBe("yes");
  });
});

describe("a tester's session in English", () => {
  it("prompt 1 is refused before generation in English, naming every part, with a suggestion that takes the exact route", () => {
    const stop = withLang("en", () => unsupportedRequest(P1, "create"))!;
    expect(stop.message).toMatch(/^PromptPlay can't build this yet: side-view platform games/);
    expect(stop.message).toMatch(/water you swim in/);
    expect(stop.message).toMatch(/growing bigger or pushing each other away/);
    english([stop.message, stop.suggestion]);
    expect(stop.suggestion).toMatch(/^A coin race against 2 bots\. Most coins in 1 minute wins\./);
    expect(suggestedGame(stop.suggestion!)).not.toBeNull();
  });

  it("prompt 2 and his four changes (and 'make it harder') answer in English and keep working", async () => {
    await withLang("en", async () => {
      const f = vi.fn<typeof fetch>(async () => response(MODEL_PLAN));
      const created = await createGame(deps(interpreter(f), new FakeClassifier({})).deps, P2);
      if (!created.ok) throw new Error(created.message);
      expect(created.spec.players.movement).toBe("skate");
      expect(created.spec.meta.description).toMatch(/^Collect the most coins in 120 seconds\. You skate: speed up and glide\. Weak ice cracks/);
      expect(created.assumptions.join(" ")).toMatch(/computer players compete with you/);
      english([created.summary, created.spec.meta.description, ...created.assumptions, goalText(created.spec)]);

      let spec: GameSpec = created.spec;
      for (const text of CHANGES) {
        const g = vi.fn<typeof fetch>(async () => response({ change: "none", seconds: null, theme: null, lives: null }));
        const r = await modifyGame(deps(interpreter(g), new FakeClassifier({})).deps, spec, text);
        if (r.ok) {
          english([r.summary, ...r.changes, ...r.assumptions]);
          spec = r.spec;
        } else {
          expect(r.kind).toBe("not_applied");
          english([r.message]);
        }
      }
      // Moving coins, red coins and the extra competitor are all in the final game.
      expect(spec.pickups.map((p) => `${p.kind}${p.moving ? "/moving" : ""}`)).toEqual(["coin/moving", "red_coin/moving"]);
      expect(spec.players.controllers.filter((c) => c === "bot")).toHaveLength(3);
    });
  }, 60_000);

  it("what changed reads in English", () => {
    withLang("en", () => {
      const before = { ...structuredClone(spec0()) };
      const after = structuredClone(before);
      after.players.lives = 2;
      after.pickups[0]!.moving = true;
      const lines = describeChanges(before, after);
      expect(lines).toContain("Lives: 3 → 2");
      english(lines);
    });
  });
});

describe("the English suggestions take the same exact routes as the Dutch ones", () => {
  it("change ideas", () => {
    expect(withLang("en", () => changeIdeas())).toEqual(CHANGE_IDEAS_EN);
    expect(changeIdeas()).toEqual(CHANGE_IDEAS);
    const [faster, pickups, duration, moving] = CHANGE_IDEAS_EN;
    expect(speedEditDirection(faster)).toBe("faster");
    expect(pickupAddEdit(pickups)).toEqual(["speed", "shield"]);
    expect(durationEditSeconds(duration)).toBe(90);
    expect(gameEditFor(moving)).toBe("moving_coins");
  });

  it("messages, help and waits exist in both languages", () => {
    for (const k of Object.keys(MESSAGES) as (keyof typeof MESSAGES)[]) {
      expect(withLang("en", () => MESSAGES[k])).not.toBe(MESSAGES[k]);
      english([withLang("en", () => MESSAGES[k])]);
    }
    for (const k of ["unsupported_request", "not_applied", "timed_out", "ai_unavailable", "rate_limited"]) english(Object.values(withLang("en", () => ({ ...errorHelp(k)! }))));
    english([withLang("en", () => WAITS.game), withLang("en", () => WAITS.change)]);
  });
});

function spec0(): GameSpec {
  return {
    specVersion: "0.1", seed: 1,
    meta: { title: "Test", description: "Test" },
    arena: { width: 12, height: 12, initialFloor: "solid", theme: "ice" },
    players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: [], attack: null },
    enemies: [], events: [], hazards: [],
    pickups: [{ kind: "coin", spawnEverySec: 2, max: 5 }],
    winCondition: { type: "most_points", seconds: 60, source: "pickups" },
    round: { maxDurationSec: 60, countdownSec: 3 },
  } as GameSpec;
}
