import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { LuvoClient } from "@/ai/luvo/core";

const cfg = { url:"http://127.0.0.1:11434",model:"synthetic-model",timeoutMs:1000,maxOutputTokens:256,numCtx:2048 };
const request = {system:"Return JSON",user:"Fictional input",schema:z.object({ok:z.boolean()})};
describe("shared Luvo response contract", () => {
  it.each([null,[],{message:null},{message:{content:42}},{message:{content:'{"ok":true}'},eval_count:-1},{message:{content:'{"ok":true}'},prompt_eval_count:"12"},{message:{content:'{"ok":true}'},eval_count:1.5}])("rejects malformed provider data with a typed error", async payload => {
    const f=vi.fn<typeof fetch>(async()=>Response.json(payload));
    await expect(new LuvoClient(cfg,f).execute(request)).rejects.toMatchObject({kind:"invalid_json"});
    expect(f).toHaveBeenCalledOnce();
  });
  it("rejects truncated output even when the JSON happens to satisfy the schema", async () => {
    const f=vi.fn<typeof fetch>(async()=>Response.json({message:{content:'{"ok":true}'},done_reason:"length",eval_count:256}));
    await expect(new LuvoClient(cfg,f).execute(request)).rejects.toMatchObject({kind:"invalid_json"});
    expect(f).toHaveBeenCalledOnce();
  });
  it.each([NaN,Infinity,-0.1,1.1])("rejects invalid sampling configuration before inference", async temperature => {
    const f=vi.fn<typeof fetch>();
    await expect(new LuvoClient(cfg,f).execute({...request,temperature})).rejects.toMatchObject({kind:"schema_validation_error"});
    expect(f).not.toHaveBeenCalled();
  });
  it("accepts normal Ollama completion metadata without passing it into product data", async () => {
    const f=vi.fn<typeof fetch>(async()=>Response.json({message:{content:'{"ok":true}'},done:true,done_reason:"stop",total_duration:123,eval_count:9,prompt_eval_count:21}));
    expect(await new LuvoClient(cfg,f).execute(request)).toEqual({data:{ok:true},usage:{inputTokens:21,outputTokens:9}});
  });
  it("keeps different product requests stateless on the same client", async () => {
    const f=vi.fn<typeof fetch>()
      .mockImplementationOnce(async()=>Response.json({message:{content:'{"title":"Fictional task"}'}}))
      .mockImplementationOnce(async()=>Response.json({message:{content:'{"seconds":45}'}}));
    const client=new LuvoClient(cfg,f);
    await client.execute({system:"Task extraction",user:"Fictional task input",schema:z.object({title:z.string()})});
    await client.execute({system:"Round duration",user:"Forty-five seconds",schema:z.object({seconds:z.number()})});
    const second=JSON.parse(String(f.mock.calls[1]![1]!.body));
    expect(second.messages).toEqual([{role:"system",content:"Round duration"},{role:"user",content:"Forty-five seconds"}]);
    expect(JSON.stringify(second)).not.toContain("Fictional task");
  });
});
