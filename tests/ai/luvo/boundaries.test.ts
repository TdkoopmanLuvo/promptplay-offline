import {it,expect,vi} from 'vitest';
import {z} from 'zod';
import {LuvoClient} from '@/ai/luvo/core';
const cfg={url:'http://127.0.0.1:11434',model:'test',timeoutMs:1000,maxOutputTokens:200,numCtx:4096};
const request={system:'Extract',user:'Synthetic data',schema:z.object({answer:z.string()})};
it('rejects external endpoints before sending user data',()=>{
 const f=vi.fn(); expect(()=>new LuvoClient({...cfg,url:'https://example.com'},f)).toThrow();expect(f).not.toHaveBeenCalled();
});
it('rejects oversized bodies before parsing model output',async()=>{
 const c=new LuvoClient(cfg,vi.fn(async()=>new Response('x'.repeat(262145))));
 await expect(c.execute(request)).rejects.toMatchObject({kind:'schema_validation_error'});
});
it('bounds a stalled response body',async()=>{
 const c=new LuvoClient({...cfg,timeoutMs:30},vi.fn(async()=>new Response(new ReadableStream({start(){}}))));
 await expect(c.execute(request)).rejects.toMatchObject({kind:'timeout'});
});
it('does not leak invalid generated content in validation errors',async()=>{
 const c=new LuvoClient(cfg,vi.fn(async()=>Response.json({message:{content:JSON.stringify({answer:{sensitive:'private-fixture'}})}})));
 await expect(c.execute(request)).rejects.not.toThrow('private-fixture');
});
it('preserves enum and null constraints with installed schema version',async()=>{
 const f=vi.fn<typeof fetch>(async()=>Response.json({message:{content:'{"status":"ok","due":null}'}}));
 const c=new LuvoClient(cfg,f);
 await expect(c.execute({...request,schema:z.object({status:z.enum(['ok','error']),due:z.string().nullable()})})).resolves.toMatchObject({data:{status:'ok',due:null}});
 const body=JSON.parse(f.mock.calls[0]![1]!.body as string);expect(body.format.properties.status.enum).toEqual(['ok','error']);expect(JSON.stringify(body.format.properties.due)).toContain('null');
});
