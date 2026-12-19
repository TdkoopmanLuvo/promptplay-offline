import { describe, expect, it, vi } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { gameEditFor } from "@/pipeline/game-edits";
import { modifyGame } from "@/pipeline/run";
import { GameSpecSchema, type GameSpec } from "@/spec/schema";
import { deps, FakeClassifier, golden } from "./fakes";

/**
 * Tester journey (3 Dec 2026, preview of the live build): the first change a new tester typed,
 * "Maak het iets moeilijker", went to the whole-game model rewrite and failed after 5½ minutes.
 * Harder and easier are now exact changes made by code, without any model call.
 */
const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", planModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 8192, classifierNumCtx: 2048, classifierThink: false };

function game(over: Partial<GameSpec> = {}): GameSpec {
  return GameSpecSchema.parse({
    ...golden("coin-rush"),
    players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: [], attack: null },
    enemies: [{ tier: "normal", behavior: "roam", target: "nearest_player", speed: 1.5, health: 1, count: 2 }],
    events: [], hazards: [],
    pickups: [{ kind: "coin", spawnEverySec: 2, max: 5 }],
    winCondition: { type: "most_points", seconds: 60, source: "pickups" },
    round: { maxDurationSec: 60, countdownSec: 3 },
    ...over,
  });
}

const modify = (spec: GameSpec, request: string) => {
  const f = vi.fn<typeof fetch>(async () => { throw new Error("no model call expected"); });
  return { f, run: modifyGame(deps(new LuvoGameInterpreter(cfg, f, "compact"), new FakeClassifier({})).deps, spec, request) };
};

describe("harder / easier in a tester's own words", () => {
  it("recognises the common ways to say it", () => {
    for (const r of ["Maak het iets moeilijker", "maak de game moeilijker", "Make it harder", "het mag wel wat uitdagender", "make it more difficult"]) expect(gameEditFor(r)).toBe("harder");
    for (const r of ["Maak het makkelijker", "iets gemakkelijker graag", "Make it easier"]) expect(gameEditFor(r)).toBe("easier");
    expect(gameEditFor("laat de speler harder lopen")).toBeNull();
    expect(gameEditFor("maak het moeilijker en sneller")).toBeNull();
  });

  it("harder: one life less and faster enemies, made by code without a model", async () => {
    const { f, run } = modify(game(), "Maak het iets moeilijker");
    const r = await run;
    expect(r.ok).toBe(true);
    expect(f).not.toHaveBeenCalled();
    if (!r.ok) return;
    expect(r.spec.players.lives).toBe(2);
    expect(r.spec.enemies[0]!.speed).toBeGreaterThan(1.5);
    expect(r.spec.pickups).toEqual(game().pickups);
  });

  it("easier: one life more and slower enemies", async () => {
    const r = await modify(game({ players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 1, abilities: [], attack: null } }), "Maak het makkelijker").run;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.players.lives).toBe(2);
    expect(r.spec.enemies[0]!.speed).toBeLessThan(1.5);
  });

  it("says at once when the game cannot get easier", async () => {
    const r = await modify(game({ enemies: [], players: { count: 1, controllers: ["human"], moveSpeed: 4, lives: 3, abilities: [], attack: null } }), "Maak het makkelijker").run;
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toMatch(/al zo makkelijk/);
  });
});

describe("the error notice says it once", async () => {
  const { errorHelp, SAYS_IT_ALREADY } = await import("@/ui/error-help");
  const { MESSAGES } = await import("@/pipeline/messages");
  it("hides the help line where the server message already says the same", () => {
    expect(SAYS_IT_ALREADY.has("timed_out")).toBe(true);
    expect(MESSAGES.timed_out).toMatch(/te lang/);
    expect(errorHelp("timed_out")!.what).toMatch(/te lang/);
    expect(SAYS_IT_ALREADY.has("not_applied")).toBe(true);
    expect(MESSAGES.not_applied).toMatch(/niet veranderd/);
    expect(SAYS_IT_ALREADY.has("unsupported_request")).toBe(false);
  });
});
