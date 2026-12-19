import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { LuvoClient } from "@/ai/luvo/core";

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
const cfg={url:"http://127.0.0.1:11434",model:"synthetic",timeoutMs:50,maxOutputTokens:256,numCtx:2048};
const req={system:"JSON",user:"Synthetic",schema:z.object({ok:z.boolean()})};
describe("one inference deadline",()=>{
  it("subtracts header latency from the remaining response-body time",async()=>{
    vi.useFakeTimers();
    let now=0;
    vi.spyOn(performance,"now").mockImplementation(()=>now);
    const cancel=vi.fn();
    const f=vi.fn<typeof fetch>(async()=>{
      now=40;
      return new Response(new ReadableStream({cancel}));
    });
    const result=new LuvoClient(cfg,f).execute(req);
    const rejection=expect(result).rejects.toMatchObject({kind:"timeout"});
    await vi.advanceTimersByTimeAsync(11);
    await rejection;
    expect(cancel).toHaveBeenCalledOnce();
    expect(f).toHaveBeenCalledOnce();
  });
  it("does not start another body wait once headers exhaust the deadline",async()=>{
    let now=0;
    vi.spyOn(performance,"now").mockImplementation(()=>now);
    const cancel=vi.fn();
    const f=vi.fn<typeof fetch>(async()=>{
      now=51;
      return new Response(new ReadableStream({cancel}));
    });
    await expect(new LuvoClient(cfg,f).execute(req)).rejects.toMatchObject({kind:"timeout"});
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("accepts a complete response that arrives within the remaining budget",async()=>{
    let now=0;
    vi.spyOn(performance,"now").mockImplementation(()=>now);
    const f=vi.fn<typeof fetch>(async()=>{
      now=40;
      return Response.json({message:{content:'{"ok":true}'},done_reason:"stop"});
    });
    expect((await new LuvoClient(cfg,f).execute(req)).data).toEqual({ok:true});
  });
});
