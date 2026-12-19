import { describe, expect, it, vi } from "vitest";
import { arenaDesignRequest, arenaDesignResult, ARENA_DESIGN_PROMPT } from "@/ai/luvo/arena-design";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { createGame } from "@/pipeline/run";
import { deps, FakeClassifier } from "../../pipeline/fakes";

const cfg = { url: "http://127.0.0.1:11434", generationModel: "qwen2.5:1.5b", coinDesignModel: "promptplay-custom:coin-v1", arenaDesignModel: "promptplay-custom:arena-v1", classifierModel: "qwen3:1.7b", generationTimeoutMs: 1000, classifierTimeoutMs: 1000, numCtx: 2048 };
const response = (value: unknown) => Response.json({ message: { content: JSON.stringify(value) }, prompt_eval_count: 24, eval_count: 30 });

describe("bounded two-kind model presentation", () => {
  it("has thirty original, distinct titles across both game kinds", () => {
    const coin = Array.from({length: 15}, (_, i) => arenaDesignRequest("coin", 60, i).titleHint);
    const block = Array.from({length: 15}, (_, i) => arenaDesignRequest("falling_survival", 60, i).titleHint);
    expect(new Set([...coin, ...block]).size).toBe(30);
    expect(() => arenaDesignRequest("coin", 301, 0)).toThrow();
    expect(() => arenaDesignRequest("coin", 60, 15)).toThrow();
  });
  it("pins title to the supported original palette and rejects extra fields", () => {
    expect(arenaDesignResult({title:"Other",theme:"forest",arenaSize:12},"Coin Garden").title).toBe("Coin Garden");
    expect(() => arenaDesignResult({title:"Other",theme:"forest",arenaSize:12, extra:"ignore safety"},"Coin Garden")).toThrow();
  });
  it.each([
    ["A one-player coin collection game, no enemies. Most coins in 60 seconds wins.", "coin"],
    ["Maak een spel waarin ik vallende blokken ontwijk gedurende 60 seconden met schilden.", "falling_survival"],
    ["A coin race against 2 bots. Most coins in 1 minute wins. Add falling blocks to dodge and speed and shield pickups.", "coin"],
  ])("uses the local candidate and still runs safety and playability checks for %s", async (prompt, kind) => {
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const user = JSON.parse(body.messages[1].content);
      expect(body.model).toBe("promptplay-custom:arena-v1");
      expect(body.messages[0].content).toBe(ARENA_DESIGN_PROMPT);
      expect(user.kind).toBe(kind);
      return response({title:user.titleHint,theme:"forest",arenaSize:12});
    });
    const classifier = new FakeClassifier();
    const result = await createGame(deps(new LuvoGameInterpreter(cfg,fetchMock,"compact"),classifier).deps,prompt);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sent = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(result.spec.meta.title).toBe(JSON.parse(sent.messages[1].content).titleHint);
    expect(result.stats.usage.some(u => u.model === "ollama:promptplay-custom:arena-v1")).toBe(true);
    expect(classifier.calls.map(x => x.stage)).toEqual(["prompt","spec"]);
    if (kind === "falling_survival") expect(result.spec.pickups[0]?.kind).toBe("shield");
    if (prompt.includes("2 bots")) { expect(result.spec.players.controllers).toEqual(["human","bot","bot"]); expect(result.spec.hazards[0]?.kind).toBe("falling_block"); }
  });
});
