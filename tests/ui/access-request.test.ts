import { afterEach, expect, it, vi } from "vitest";
import { ACCESS_REQUEST_TIMEOUT_MS, requestAccess } from "@/ui/access-request";
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const input = { code: "SYNTHETIC-CODE", adult: true, privacy: true };

it("only accepts an explicit successful access response and sends consent in the body", async () => {
  const fetch = vi.fn(async () => Response.json({ ok: true }));vi.stubGlobal("fetch", fetch);
  await expect(requestAccess(input)).resolves.toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledOnce();
  const [url, options] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/access");expect(JSON.parse(String(options.body))).toEqual(input);
});
it.each([{...input,adult:false},{...input,privacy:false}])("does not send a code without both confirmations", async args => {
  const fetch=vi.fn();vi.stubGlobal("fetch",fetch);
  await expect(requestAccess(args)).resolves.toEqual({ok:false,error:"consent_required"});expect(fetch).not.toHaveBeenCalled();
});
it("rejects blank codes locally", async () => {
  const fetch=vi.fn();vi.stubGlobal("fetch",fetch);
  await expect(requestAccess({...input,code:"  "})).resolves.toEqual({ok:false,error:"invalid_code"});expect(fetch).not.toHaveBeenCalled();
});
it.each([[401,"invalid_code"],[400,"consent_required"],[429,"too_many_attempts"]] as const)("preserves the known access error for HTTP %s",async(status,error)=>{
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json({error},{status})));
  await expect(requestAccess(input)).resolves.toEqual({ok:false,error});
});
it.each([new Response("proxy HTML"),Response.json({ok:"true"}),Response.json({error:"internal transport detail"},{status:503}),Response.json(null)])("rejects malformed or unexpected responses without exposing details",async response=>{
  vi.stubGlobal("fetch",vi.fn(async()=>response));
  await expect(requestAccess(input)).resolves.toEqual({ok:false,error:"network"});
});
it("recovers from a network failure",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>{throw new Error("internal transport detail");}));
  await expect(requestAccess(input)).resolves.toEqual({ok:false,error:"network"});
});
it("bounds stalled headers without automatically retrying or retaining a deadline timer",async()=>{
  vi.useFakeTimers();const fetch=vi.fn((_url:string,_init:RequestInit)=>new Promise<Response>(()=>{}));vi.stubGlobal("fetch",fetch);
  const pending=requestAccess(input);await vi.advanceTimersByTimeAsync(ACCESS_REQUEST_TIMEOUT_MS);
  await expect(pending).resolves.toEqual({ok:false,error:"timeout"});expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
});
it("uses one deadline for delayed headers and a stalled response body",async()=>{
  vi.useFakeTimers();let finish:()=>void=()=>{};
  vi.stubGlobal("fetch",vi.fn(()=>new Promise<Response>(resolve=>{setTimeout(()=>resolve(new Response(new ReadableStream({start(c){finish=()=>{c.enqueue(new TextEncoder().encode('{"ok":true}'));c.close();};}}))),20000);})));
  const pending=requestAccess(input);await vi.advanceTimersByTimeAsync(ACCESS_REQUEST_TIMEOUT_MS);
  await expect(pending).resolves.toEqual({ok:false,error:"timeout"});finish();await vi.advanceTimersByTimeAsync(1);
});
it("does not turn a timed-out request into success when a late response arrives",async()=>{
  vi.useFakeTimers();let finish:(response:Response)=>void=()=>{};
  vi.stubGlobal("fetch",vi.fn(()=>new Promise<Response>(resolve=>{finish=resolve;})));
  const pending=requestAccess(input);await vi.advanceTimersByTimeAsync(ACCESS_REQUEST_TIMEOUT_MS);
  await expect(pending).resolves.toEqual({ok:false,error:"timeout"});finish(Response.json({ok:true}));await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toEqual({ok:false,error:"timeout"});
});
it("clears the timer after a normal success",async()=>{
  vi.useFakeTimers();vi.stubGlobal("fetch",vi.fn(async()=>Response.json({ok:true})));
  await expect(requestAccess(input)).resolves.toEqual({ok:true});expect(vi.getTimerCount()).toBe(0);
});
