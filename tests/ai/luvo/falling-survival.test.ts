import { describe, expect, it, vi } from "vitest";
import { fallingSurvivalSeconds, fallingSurvivalEnvelope } from "@/ai/luvo/falling-survival";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { createGame } from "@/pipeline/run";
import { deps, FakeClassifier } from "../../pipeline/fakes";

const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 2048 };
const DUTCH = "Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden.";

describe("bounded falling-block survival", () => {
  it.each([
    [DUTCH, 60],
    ["Maak een spel waarin je 90 seconden vallende blokken ontwijkt!", 90],
    ["Make a game where you dodge falling blocks for 45 seconds.", 45],
    ["Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.", 60],
    ["Make a game where you dodge falling blocks for 45 seconds with shields.", 45],
  ])("accepts the whole request %s", (prompt, seconds) => expect(fallingSurvivalSeconds(prompt)).toBe(seconds));

  it.each([
    DUTCH + " Add enemies.",
    "Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met munten.",
    "Maak een spel waarin ik bewegende munten ontwijk gedurende 60 seconden.",
    "Make a game where you dodge falling blocks for 301 seconds.",
    "Make a game where you dodge falling blocks for 29 seconds.",
    "Make a game where two players dodge falling blocks for 45 seconds.",
  ])("does not silently discard extra mechanics %s", (prompt) => expect(fallingSurvivalSeconds(prompt)).toBeNull());

  it("creates a real playable survival spec without generation", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const classifier = new FakeClassifier({});
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetchMock, "compact"), classifier).deps, DUTCH);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.winCondition).toMatchObject({ type: "survive", seconds: 60 });
    expect(result.spec.hazards.some((h) => h.kind === "falling_block")).toBe(true);
    expect(result.spec.round.maxDurationSec).toBe(60);
    expect(classifier.calls.map((x) => x.stage)).toEqual(["prompt", "spec"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("builds the shield variant with the requested pickup", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const prompt = "Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.";
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetchMock, "compact"), new FakeClassifier({})).deps, prompt);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.pickups).toEqual([{ kind: "shield", spawnEverySec: 12, max: 2 }]);
    expect(result.spec.winCondition).toMatchObject({ type: "survive", seconds: 60 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates boundaries", () => {
    expect(() => fallingSurvivalEnvelope(301)).toThrow();
    expect(fallingSurvivalEnvelope(300).spec.round.maxDurationSec).toBe(300);
  });
});
