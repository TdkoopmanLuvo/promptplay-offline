import { describe, expect, it, vi } from "vitest";
import { robotArenaRequest, robotArenaEnvelope } from "@/ai/luvo/robot-arena";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { createGame } from "@/pipeline/run";
import { playtest } from "@/engine";
import { deps, FakeClassifier } from "../../pipeline/fakes";

const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 2048 };
const ENGLISH = "Make a game where I zap robots and survive for 45 seconds.";
const DUTCH = "Maak een spel waarin ik robots wegzap en 60 seconden overleef met schilden.";

describe("bounded robot arena", () => {
  it("recognizes complete Dutch and English requests", () => {
    expect(robotArenaRequest(ENGLISH)).toEqual({ seconds: 45, shields: false });
    expect(robotArenaRequest(DUTCH)).toEqual({ seconds: 60, shields: true });
  });

  it.each([
    ENGLISH + " Add coins.",
    "Make a game where two players zap robots and survive for 45 seconds.",
    "Make a game where I zap robots and survive for 20 seconds.",
    "Make a game where I zap robots and survive for 91 seconds.",
    "Maak een spel waarin ik robots wegzap en 45 seconden overleef met een open wereld.",
  ])("does not drop extra or unsupported rules: %s", prompt => {
    expect(robotArenaRequest(prompt)).toBeNull();
  });

  it("produces distinct safe presentations and a playable shooting game", () => {
    for (let index = 0; index < 4; index++) {
      const game = robotArenaEnvelope({ seconds: 45, shields: true }, index);
      expect(game.spec.players.attack?.kind).toBe("projectile");
      expect(game.spec.enemies[0]?.behavior).toBe("chase");
      expect(game.spec.pickups[0]?.kind).toBe("shield");
      expect(playtest(game.spec, { rounds: 6 }).ok).toBe(true);
    }
  });

  it("runs through the actual pipeline without a generation call", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const classifier = new FakeClassifier({});
    const result = await createGame(deps(new LuvoGameInterpreter(cfg, fetchMock, "compact"), classifier).deps, DUTCH);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.winCondition).toMatchObject({ type: "survive", seconds: 60 });
    expect(result.spec.players.attack?.kind).toBe("projectile");
    expect(classifier.calls.map(call => call.stage)).toEqual(["prompt", "spec"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects out of range builders", () => {
    expect(() => robotArenaEnvelope({ seconds: 91, shields: false })).toThrow();
    expect(() => robotArenaEnvelope({ seconds: 45, shields: false }, 4)).toThrow();
  });
});
