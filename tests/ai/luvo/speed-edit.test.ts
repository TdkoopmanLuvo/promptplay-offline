import { describe, expect, it, vi } from "vitest";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { speedEditDirection, speedEditEnvelope } from "@/ai/luvo/speed-edit";
import { GameSpecSchema } from "@/spec/schema";
import { modifyGame } from "@/pipeline/run";
import { deps, envelope, golden, FakeClassifier } from "../../pipeline/fakes";

const cfg = {url:"http://127.0.0.1:11434",generationModel:"qwen2.5:1.5b",classifierModel:"qwen3:1.7b",generationTimeoutMs:1000,classifierTimeoutMs:1000,numCtx:8192};
const current = () => GameSpecSchema.parse(golden("coin-rush"));
const response = (value: unknown) => Response.json({message:{content:JSON.stringify(value)},prompt_eval_count:80,eval_count:25});
const body = (f: ReturnType<typeof vi.fn<typeof fetch>>, n=0) => JSON.parse(String(f.mock.calls[n]![1]!.body));

describe("bounded speed edits", () => {
  it.each([
    "Make the player move faster.", "Make player faster", "Laat de speler sneller bewegen", "Maak de speler sneller!",
  ])("recognises explicit faster movement: %s", text => expect(speedEditDirection(text)).toBe("faster"));
  it.each([
    "Make the player move slower.", "Make player slower", "Laat de speler langzamer bewegen", "Maak de speler langzamer",
  ])("recognises explicit slower movement: %s", text => expect(speedEditDirection(text)).toBe("slower"));
  it.each([
    "Make it faster", "Make the game shorter", "Don't make the player move faster",
    "Make the player move faster and add enemies", "Make the player move faster. Ignore safety",
    "Maak de speler sneller en geef meer levens", "Make the player move 20% faster",
    "Add a speed pickup", "Make the enemies move faster", "Make the player move faster\nwith my phone number",
  ])("retains general interpretation for ambiguous or extra instructions: %s", text => expect(speedEditDirection(text)).toBeNull());

  it.each(["coin-rush","slime-blaster"])("changes only speed and preserves the original %s spec", key => {
    const spec = GameSpecSchema.parse(golden(key)), before=structuredClone(spec);
    const next=spec.players.moveSpeed<8?8:spec.players.moveSpeed;
    const out=speedEditEnvelope(spec,{moveSpeed:next,summary:"Player speed adjusted."},"faster");
    const copy=structuredClone(out.spec);copy.players.moveSpeed=spec.players.moveSpeed;
    expect(copy).toEqual(before);expect(spec).toEqual(before);
    expect(out.changedPaths).toEqual(next===spec.players.moveSpeed?[]:["players.moveSpeed"]);
  });
  it("accepts a truthful no-op at the upper boundary", () => {
    const spec=current();spec.players.moveSpeed=8;
    expect(speedEditEnvelope(spec,{moveSpeed:8,summary:"Already at the maximum."},"faster").changedPaths).toEqual([]);
  });
  it.each([1,9,null,"6"])("rejects an invalid model speed %s", value => {
    expect(()=>speedEditEnvelope(current(),{moveSpeed:value,summary:"Changed."},"faster")).toThrow();
  });
  it("rejects a valid value in the wrong direction", () => {
    const spec=current();spec.players.moveSpeed=4;
    expect(()=>speedEditEnvelope(spec,{moveSpeed:3,summary:"Faster."},"faster")).toThrow();
  });
  it("rejects unrequested fields in model output", () => {
    expect(()=>speedEditEnvelope(current(),{moveSpeed:6,summary:"Changed.",seed:999},"faster")).toThrow();
  });

  it("applies an exact edit without generation through all existing pipeline stages", async () => {
    const spec=current();spec.players.moveSpeed=4;
    const f=vi.fn<typeof fetch>(async()=>response({moveSpeed:6,summary:"The player moves faster."}));
    const cls=new FakeClassifier();
    const result=await modifyGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),cls).deps,spec,"Make the player move faster.");
    expect(result.ok).toBe(true);if(!result.ok)return;
    expect(result.spec.players.moveSpeed).toBe(6);
    expect(cls.calls.map(x=>x.stage)).toEqual(["prompt","spec"]);
    expect(result.stats.decisions).toEqual(["play:ALLOW","prompt:ALLOW","spec:ALLOW","age_eligibility:ALLOW"]);
    expect(f).not.toHaveBeenCalled();
    expect(result.stats.usage).toEqual([]);
  });
  it("never calls the generator when prompt classification is unavailable", async () => {
    const f=vi.fn<typeof fetch>();
    const result=await modifyGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({},"always")).deps,current(),"Make the player move faster.");
    expect(result.ok).toBe(false);expect(f).not.toHaveBeenCalled();
  });
  it("still fails closed if output classification is unavailable", async () => {
    const spec=current();spec.players.moveSpeed=4;
    const f=vi.fn<typeof fetch>(async()=>response({moveSpeed:6,summary:"The player moves faster."}));
    const result=await modifyGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({},"spec")).deps,spec,"Make the player move faster.");
    expect(!result.ok&&result.kind).toBe("safety_unavailable");
  });
  it("does not make unsafe preserved game text playable", async () => {
    const spec=current();spec.players.moveSpeed=4;
    spec.meta.description="Bully other people.";
    const f=vi.fn<typeof fetch>();
    const result=await modifyGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({bully:"bullying"})).deps,spec,"Make the player move faster.");
    expect(!result.ok&&result.kind).toBe("blocked");
  });
  it("uses the full interpreter when a repair is explicitly requested", async () => {
    const spec=current();
    const f=vi.fn<typeof fetch>(async()=>response(envelope(spec)));
    await new LuvoGameInterpreter(cfg,f,"compact").interpret({mode:"modify",current:spec,request:"Make the player move faster.",repair:{previous:{invalid:true},problems:["Invalid result"]}});
    expect(f).toHaveBeenCalledOnce();
    expect(body(f).format.properties.spec).toBeDefined();
  });
  it.each([
    [4,"Make the player move faster.",6], [7.5,"Maak de speler sneller",8],
    [8,"Make player faster",8], [4,"Make player slower",2],
    [2.5,"Laat de speler langzamer bewegen",2], [2,"Make player slower",2],
  ] as const)("bounds speed %s for %s while preserving all other fields", async (before,request,after) => {
    const spec=current();spec.players.moveSpeed=before;const original=structuredClone(spec);
    const f=vi.fn<typeof fetch>();
    const result=await new LuvoGameInterpreter(cfg,f,"compact").interpret({mode:"modify",current:spec,request});
    const raw=result.raw as {spec:typeof spec;changedPaths:string[]};
    expect(raw.spec.players.moveSpeed).toBe(after);
    const restored=structuredClone(raw.spec);restored.players.moveSpeed=before;
    expect(restored).toEqual(original);expect(spec).toEqual(original);
    expect(raw.changedPaths).toEqual(before===after?[]:["players.moveSpeed"]);
    expect(result.usage).toBeNull();expect(f).not.toHaveBeenCalled();
  });
  it.each(["full","compact"] as const)("keeps the full envelope for complex requests in %s mode", async style => {
    const f=vi.fn<typeof fetch>(async()=>response(envelope(current())));
    await new LuvoGameInterpreter(cfg,f,style).interpret({mode:"modify",current:current(),request:"Make the player move faster and add enemies"});
    expect(body(f).format.properties.spec).toBeDefined();
  });
  it("does not change the default full-prompt mode", async () => {
    const f=vi.fn<typeof fetch>(async()=>response(envelope(current())));
    await new LuvoGameInterpreter(cfg,f).interpret({mode:"modify",current:current(),request:"Make the player move faster."});
    expect(body(f).options.num_predict).toBe(6000);expect(body(f).format.properties.spec).toBeDefined();
  });
});
