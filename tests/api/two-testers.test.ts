import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlphaStore } from "@/server/alpha/store";
import { UsageLimiter, DENY_MESSAGES, type LimitConfig } from "@/server/alpha/limits";
import { runGameRequest } from "@/ui/api";

const state=vi.hoisted(()=>({acquire:vi.fn(),setup:vi.fn(),run:vi.fn(),record:vi.fn()}));
vi.mock("@/server/alpha/guard",()=>({requireTester:(r:Request)=>({ok:true,tid:r.headers.get("x-synthetic-tester")??"a"}),youthCloudAiBlocked:()=>false}));
vi.mock("@/server/alpha/config",()=>({alphaConfig:()=>({gateEnabled:true})}));
vi.mock("@/server/alpha/limits",async original=>({...await original<typeof import("@/server/alpha/limits")>(),usageLimiter:()=>({acquire:state.acquire})}));
vi.mock("@/server/deps",()=>({pipelineDeps:state.setup}));
vi.mock("@/pipeline/dev-metrics",()=>({devMetrics:{record:state.record}}));
vi.mock("@/pipeline/run",()=>({PROMPT_LIMITS:{create:600,modify:300},createGame:state.run,modifyGame:state.run}));
import { POST } from "../../app/api/game/route";

const cfg:LimitConfig={aiEnabled:true,testerConcurrent:1,testerPerWindow:100,windowMs:600000,testerPerDay:100,globalConcurrent:1,globalPerDay:20,dailyBudgetUsd:0,reservationUsd:0};
const result={ok:false,kind:"ai_unavailable",message:"Synthetic failure",stats:{mode:"create",outcome:"ai_unavailable",latencyMs:1,repairs:0,usage:[],aiCalls:0}};
const body=(action="create")=>action==="create"?{action,prompt:"Synthetic coin game"}:{action,spec:{},request:"Move faster"};
const call=(tid:string,action="create")=>POST(new Request("http://localhost/api/game",{method:"POST",headers:{"x-synthetic-tester":tid},body:JSON.stringify(body(action))}));
const decode=async(r:Response)=>JSON.parse((await r.text()).trim().split("\n").at(-1)!);
let store:AlphaStore, limiter:UsageLimiter, now:number;
beforeEach(()=>{
  vi.resetAllMocks();store=new AlphaStore(":memory:");now=Date.UTC(2026,10,2,12);
  limiter=new UsageLimiter(()=>store,()=>cfg,()=>now);
  state.acquire.mockImplementation(tid=>limiter.acquire(tid));
  state.setup.mockImplementation((progress)=>{progress("generating",1);return {};});
  state.run.mockResolvedValue(result);
});
afterEach(()=>{vi.unstubAllGlobals();store.close();});
describe("two synthetic testers on the single-slot alpha",()=>{
  it.each(["create","modify"])("rejects a second %s without queuing, charging quota or invoking AI",async action=>{
    let finish!:(r:typeof result)=>void;
    state.run.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const first=await call("a");
    const denied=await call("b",action);
    expect(denied.status).toBe(200); // the app protocol is NDJSON, not HTTP 429
    expect(await decode(denied)).toMatchObject({type:"result",result:{ok:false,kind:"rate_limited",message:DENY_MESSAGES.global_concurrent}});
    expect(state.run).toHaveBeenCalledOnce();
    expect(store.db.prepare("SELECT count FROM usage_daily WHERE tid='b'").get()).toBeUndefined();
    finish(result);await first.text();
    const retry=await call("b",action);await retry.text();
    expect(state.run).toHaveBeenCalledTimes(2);
  });
  it("keeps a disconnected first request in the slot until it fails",async()=>{
    let fail!:(e:Error)=>void;
    state.run.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject;}));
    const first=await call("a");await first.body!.cancel();
    expect((await decode(await call("b"))).result.kind).toBe("rate_limited");
    fail(new Error("Synthetic model failure"));
    await vi.waitFor(()=>expect(state.record).toHaveBeenCalledOnce());
    await (await call("b")).text();
    expect(state.run).toHaveBeenCalledTimes(2);
  });
  it("releases the only slot when dependency setup itself throws",async()=>{
    state.setup.mockImplementationOnce(()=>{throw new Error("Synthetic setup failure");});
    expect((await decode(await call("a"))).result.kind).toBe("ai_unavailable");
    await (await call("b")).text();
    expect(state.run).toHaveBeenCalledOnce();
    expect(state.record).toHaveBeenCalledTimes(2);
  });
  it("counts accepted failures toward the twenty-request global day and resets at UTC midnight",()=>{
    for(let i=0;i<20;i++){const r=limiter.acquire(i%2?"a":"b");expect(r.ok).toBe(true);if(r.ok)r.lease.finish(result.stats);}
    expect(limiter.acquire("a")).toMatchObject({ok:false,reason:"global_day"});
    now=Date.UTC(2026,10,3);
    const next=limiter.acquire("b");expect(next.ok).toBe(true);if(next.ok)next.lease.release();
  });
  it("shows the exact busy message through the real client parser and permits a manual retry",async()=>{
    const active=limiter.acquire("a");expect(active.ok).toBe(true);
    vi.stubGlobal("fetch",vi.fn<typeof fetch>(async()=>call("b","modify")));
    const progress=vi.fn();
    const out=await runGameRequest({action:"create",prompt:"Synthetic"},progress);
    expect(out).toEqual({ok:false,kind:"rate_limited",message:DENY_MESSAGES.global_concurrent});
    expect(progress).not.toHaveBeenCalled();expect(state.run).not.toHaveBeenCalled();
    if(active.ok)active.lease.release();
    expect(await runGameRequest({action:"create",prompt:"Synthetic"},progress)).toMatchObject({ok:false,kind:"ai_unavailable"});
  });
  it("treats a true HTTP 429 separately from the normal application denial",async()=>{
    const f=vi.fn<typeof fetch>(async()=>new Response("proxy details",{status:429}));vi.stubGlobal("fetch",f);
    const out=await runGameRequest({action:"create",prompt:"Synthetic"},vi.fn());
    expect(out).toMatchObject({ok:false,kind:"rate_limited"});
    expect(JSON.stringify(out)).not.toContain("proxy details");expect(f).toHaveBeenCalledOnce();
  });
});
