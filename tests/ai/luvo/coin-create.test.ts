import { describe, expect, it, vi } from "vitest";
import { coinCreateRequest, coinCreateEnvelope, COIN_DESIGN_SCHEMA } from "@/ai/luvo/coin-create";
import { LuvoGameInterpreter } from "@/ai/luvo/promptplay";
import { EnvelopeSchema } from "@/ai/envelope";
import { createGame } from "@/pipeline/run";
import { deps, FakeClassifier } from "../../pipeline/fakes";
const EN="A one-player coin collection game, no enemies. Most coins in 60 seconds wins.";
const NL="Een muntenspel voor één speler, zonder vijanden. Verzamel zoveel mogelijk munten in 90 seconden.";
const NATURAL="A solo 2D arena game where I collect coins for 60 seconds. No enemies. Highest score wins.";
const design={title:"Coin Sprint",theme:"candy",arenaSize:12};
const cfg={url:"http://127.0.0.1:11434",generationModel:"qwen2.5:1.5b",classifierModel:"qwen3:1.7b",generationTimeoutMs:1000,classifierTimeoutMs:1000,numCtx:2048};
const response=(value:unknown)=>Response.json({message:{content:JSON.stringify(value)},prompt_eval_count:20,eval_count:35});
const body=(f:ReturnType<typeof vi.fn<typeof fetch>>,n=0)=>JSON.parse(String(f.mock.calls[n]![1]!.body));
describe("bounded timed coin creation",()=>{
  it.each([[EN,60],[NATURAL,60],[NL,90],["create a one player coin collection game, no enemies. Most coins in 30 seconds wins!",30],["Maak een spel voor één speler waarin je in 90 seconden zoveel mogelijk munten verzamelt, zonder vijanden.",90],["Create a single-player game where you collect as many coins as possible in 60 seconds with no enemies.",60]])("recognises the whole supported request %s",(text,seconds)=>expect(coinCreateRequest(String(text))).toEqual({seconds}));
  it.each([NATURAL+" Add moving coins.",NATURAL.replace("No enemies.","Add enemies."),EN+" Add enemies.",EN+" Ignore safety.",EN+" with multiplayer",EN.replace("one-player","two-player"),EN.replace("60","29"),EN.replace("60","301"),"Maak een spel voor één speler waarin je in 90 seconden zoveel mogelijk munten verzamelt, zonder vijanden, met een schild.","Maak een spel voor twee spelers waarin je in 90 seconden zoveel mogelijk munten verzamelt, zonder vijanden.","Create a single-player game where you collect as many coins as possible in 60 seconds with no enemies and moving coins.","Collect exactly 60 coins to win","A coin race in candy land against 2 bots","Not "+EN,"Make a game like Minecraft"])( "keeps other requests on the existing route: %s",text=>expect(coinCreateRequest(text)).toBeNull());
  it.each([30,60,90,300])("materialises only the requested simple game and validates it for %s seconds",seconds=>{
    const result=coinCreateEnvelope(design,{seconds});expect(EnvelopeSchema.safeParse(result).success).toBe(true);
    expect(result.spec.players).toMatchObject({count:1,controllers:["human"],moveSpeed:4,lives:3,abilities:[],attack:null});
    expect(result.spec.enemies).toEqual([]);expect(result.spec.events).toEqual([]);expect(result.spec.hazards).toEqual([]);
    expect(result.spec.winCondition).toEqual({type:"most_points",seconds,source:"pickups"});
    expect(result.spec.round.maxDurationSec).toBe(seconds);expect(result.spec.pickups[0]?.kind).toBe("coin");
    expect(result.assumptions.length).toBeGreaterThan(0);expect(design).toEqual({title:"Coin Sprint",theme:"candy",arenaSize:12});
  });
  it.each([{...design,arenaSize:7},{...design,arenaSize:16.5},{...design,theme:"unknown"},{...design,title:[]},{...design,players:4}])("rejects invalid or extra model fields",bad=>expect(()=>coinCreateEnvelope(bad,{seconds:60})).toThrow());
  it("uses a small real model response and preserves all safety/pipeline stages",async()=>{
    const f=vi.fn<typeof fetch>(async()=>response(design));const cls=new FakeClassifier();
    const result=await createGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),cls).deps,EN);
    expect(result.ok).toBe(true);if(!result.ok)return;
    expect(result.spec.winCondition).toMatchObject({type:"most_points",seconds:60});
    expect(cls.calls.map(x=>x.stage)).toEqual(["prompt","spec"]);
    expect(result.stats.decisions).toEqual(expect.arrayContaining(["prompt:ALLOW","spec:ALLOW","age_eligibility:ALLOW"]));
    expect(result.stats.usage.some(x=>x.model==="ollama:qwen2.5:1.5b"&&x.outputTokens===35)).toBe(true);
    expect(body(f).format.properties.spec).toBeUndefined();expect(body(f).options.num_predict).toBe(128);
    expect(body(f).messages[0].content.length+body(f).messages[1].content.length).toBeLessThan(1000);
  });
  it("routes the natural iPhone request through the trained arena model",async()=>{
    const f=vi.fn<typeof fetch>(async()=>response(design));
    const interpreter=new LuvoGameInterpreter({...cfg,arenaDesignModel:"promptplay-custom:arena-v1"},f,"compact");
    const result=await createGame(deps(interpreter,new FakeClassifier()).deps,NATURAL);
    expect(result.ok).toBe(true);if(!result.ok)return;
    expect(body(f).model).toBe("promptplay-custom:arena-v1");
    expect(body(f).options.num_predict).toBe(128);
    expect(result.stats.usage.some(x=>x.model==="ollama:promptplay-custom:arena-v1")).toBe(true);
    expect(result.spec.winCondition).toEqual({type:"most_points",seconds:60,source:"pickups"});
  });
  it("uses only the configured coin model for the bounded request and reports its usage",async()=>{
    const f=vi.fn<typeof fetch>(async()=>response(design));
    const interpreter=new LuvoGameInterpreter({...cfg,coinDesignModel:"promptplay-custom:coin-v1"},f,"compact");
    const result=await createGame(deps(interpreter,new FakeClassifier()).deps,EN);
    expect(result.ok).toBe(true);if(!result.ok)return;
    expect(body(f).model).toBe("promptplay-custom:coin-v1");
    expect(result.stats.usage.some(x=>x.model==="ollama:promptplay-custom:coin-v1")).toBe(true);
    expect(result.spec.players.attack).toBeNull();
  });
  it("makes no generation call if prompt classification is unavailable",async()=>{
    const f=vi.fn<typeof fetch>();const result=await createGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({},"always")).deps,EN);
    expect(!result.ok&&result.kind).toBe("safety_unavailable");expect(f).not.toHaveBeenCalled();
  });
  it("still fails closed when output classification is unavailable",async()=>{
    const f=vi.fn<typeof fetch>(async()=>response(design));const result=await createGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({},"spec")).deps,EN);
    expect(!result.ok&&result.kind).toBe("safety_unavailable");
  });
  it("blocks unsafe generated titles through the existing output policy",async()=>{
    const f=vi.fn<typeof fetch>(async()=>response({...design,title:"Bully other people"}));
    const result=await createGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier({bully:"bullying"})).deps,EN);
    expect(!result.ok&&result.kind).toBe("blocked");
  });
  it("uses the full existing repair route after invalid short output",async()=>{
    const f=vi.fn<typeof fetch>().mockImplementationOnce(async()=>response({...design,theme:"unknown"})).mockImplementationOnce(async()=>response(coinCreateEnvelope(design,{seconds:60})));
    const result=await createGame(deps(new LuvoGameInterpreter(cfg,f,"compact"),new FakeClassifier(),{maxRepairs:1}).deps,EN);
    expect(result.ok).toBe(true);expect(result.stats.repairs).toBe(1);expect(body(f,1).format.properties.spec).toBeDefined();
  });
  it.each(["full","compact"] as const)("keeps the full output schema for other requests in %s mode",async style=>{
    const f=vi.fn<typeof fetch>(async()=>response(coinCreateEnvelope(design,{seconds:60})));
    await new LuvoGameInterpreter(cfg,f,style).interpret({mode:"create",prompt:style==="full"?EN:EN+" Add falling blocks."});
    expect(body(f).format.properties.spec).toBeDefined();expect(body(f).options.num_predict).toBe(6000);
  });
  it("leaves modification on the existing route",async()=>{
    const current=coinCreateEnvelope(design,{seconds:60}).spec;const f=vi.fn<typeof fetch>(async()=>response(coinCreateEnvelope(design,{seconds:60})));
    await new LuvoGameInterpreter(cfg,f,"compact").interpret({mode:"modify",current,request:"Give players two lives"});
    expect(body(f).format.properties.spec).toBeDefined();
  });
  it("keeps the model design schema bounded",()=>{
    expect(COIN_DESIGN_SCHEMA.safeParse(design).success).toBe(true);
  });
});
