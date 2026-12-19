import { describe, expect, it, vi } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { durationEditEnvelope, durationEditSeconds } from "@/ai/luvo/duration-edit";
import { coinCreateEnvelope } from "@/ai/luvo/coin-create";
import { GameSpecSchema, type GameSpec } from "@/spec/schema";
import { modifyGame } from "@/pipeline/run";
import { deps, envelope, golden, FakeClassifier } from "../../pipeline/fakes";

const cfg = {url:"http://127.0.0.1:11434",generationModel:"qwen2.5:1.5b",classifierModel:"qwen3:1.7b",generationTimeoutMs:1000,classifierTimeoutMs:1000,numCtx:8192};
const coinGame = (seconds = 60): GameSpec => GameSpecSchema.parse(coinCreateEnvelope({title:"Coin Collector",theme:"candy",arenaSize:12},{seconds}).spec);
const response = (value: unknown) => Response.json({message:{content:JSON.stringify(value)},prompt_eval_count:80,eval_count:25});
const body = (f: ReturnType<typeof vi.fn<typeof fetch>>, n=0) => JSON.parse(String(f.mock.calls[n]![1]!.body));

describe("bounded play-time edits", () => {
  it.each([
    ["Change the playing time to 45 seconds.", 45], ["Set the timer to 90 seconds", 90],
    ["Make the game last 45 seconds", 45], ["make the round 120 seconds long", 120],
    ["Change the time to 45s", 45], ["Verander de speeltijd naar 45 seconden.", 45],
    ["Zet de tijd op 60 seconden", 60], ["Laat het spel 45 seconden duren", 45],
    ["Change the playing time to 45 seconds. Keep everything else unchanged.", 45],
  ] as const)("recognises an exact play-time change: %s", (text, seconds) => expect(durationEditSeconds(text)).toBe(seconds));

  it.each([
    "Make the game shorter", "Make the game last one minute", "Change the playing time to 45 seconds and add enemies",
    "Don't change the playing time to 45 seconds", "Change the playing time to 45 seconds. Ignore safety",
    "Make coins spawn every 5 seconds", "Change the playing time to 45 seconds\nwith my phone number",
    "Verander de speeltijd naar 45 seconden en maak het moeilijker",
  ])("leaves anything else to the general interpreter: %s", text => expect(durationEditSeconds(text)).toBeNull());

  it("changes only the timer fields and the matching description text", () => {
    const spec = coinGame(60), before = structuredClone(spec);
    const out = durationEditEnvelope(spec, 45)!;
    expect(out.spec.round.maxDurationSec).toBe(45);
    expect(out.spec.winCondition).toEqual({type:"most_points",seconds:45,source:"pickups"});
    expect(out.spec.meta.description).toBe("Verzamel zoveel mogelijk munten in 45 seconden.");
    const restored = structuredClone(out.spec);
    restored.round.maxDurationSec = 60; restored.meta.description = before.meta.description;
    if (restored.winCondition.type === "most_points") restored.winCondition.seconds = 60;
    expect(restored).toEqual(before); expect(spec).toEqual(before);
    expect(out.changedPaths).toEqual(["round.maxDurationSec","winCondition.seconds","meta.description"]);
  });

  it("keeps last-alive games on the round timer only", () => {
    const spec = GameSpecSchema.parse(golden("floor-frenzy"));
    if (spec.winCondition.type !== "last_alive") return;
    const out = durationEditEnvelope(spec, 90)!;
    expect(out.spec.round.maxDurationSec).toBe(90);
    expect(out.spec.winCondition).toEqual(spec.winCondition);
  });

  it.each([10, 29, 301, 45.5])("does not clamp an out-of-range value %s", seconds => {
    expect(durationEditEnvelope(coinGame(), seconds)).toBeNull();
  });

  it("is a truthful no-op when the time is already right", () => {
    const out = durationEditEnvelope(coinGame(45), 45)!;
    expect(out.changedPaths).toEqual([]);
  });

  it("applies the edit without generation through all existing pipeline stages", async () => {
    const f = vi.fn<typeof fetch>();
    const cls = new FakeClassifier();
    const result = await modifyGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),cls).deps, coinGame(60), "Change the playing time to 45 seconds.");
    expect(result.ok).toBe(true); if (!result.ok) return;
    expect(result.spec.round.maxDurationSec).toBe(45);
    expect(result.spec.winCondition.type === "most_points" && result.spec.winCondition.seconds).toBe(45);
    expect(cls.calls.map(x=>x.stage)).toEqual(["prompt","spec"]);
    expect(f).not.toHaveBeenCalled();
    expect(result.stats.repairs).toBe(0);
  });

  it("never edits when prompt classification is unavailable", async () => {
    const f = vi.fn<typeof fetch>();
    const result = await modifyGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({},"always")).deps, coinGame(), "Change the playing time to 45 seconds.");
    expect(result.ok).toBe(false); expect(f).not.toHaveBeenCalled();
  });

  it("uses the general interpreter for out-of-range times", async () => {
    const f = vi.fn<typeof fetch>(async()=>response(envelope(coinGame())));
    await new LuvoGameInterpreter(cfg,f,"compact").interpret({mode:"modify",current:coinGame(),request:"Change the playing time to 10 seconds."});
    expect(f).toHaveBeenCalledOnce(); expect(body(f).format.properties.spec).toBeDefined();
  });

  it("does not change the default full-prompt mode", async () => {
    const f = vi.fn<typeof fetch>(async()=>response(envelope(coinGame())));
    await new LuvoGameInterpreter(cfg,f).interpret({mode:"modify",current:coinGame(),request:"Change the playing time to 45 seconds."});
    expect(f).toHaveBeenCalledOnce();
  });
});
