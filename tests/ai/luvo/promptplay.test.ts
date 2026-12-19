import {it,expect,vi} from 'vitest';
import {LuvoGameInterpreter} from '@/ai/luvo/promptplay';
import {GENERATION_SYSTEM_PROMPT} from '@/ai/prompts';
import {createGame} from '@/pipeline/run';
import {deps,envelope,golden,FakeClassifier} from '../../pipeline/fakes';
const cfg={url:'http://127.0.0.1:11434',generationModel:'llama3.2:3b',classifierModel:'qwen2.5:7b',generationTimeoutMs:1000,classifierTimeoutMs:1000,numCtx:16384};
it('passes the full game envelope and local token usage to existing pipeline',async()=>{
 const raw=envelope(golden('coin-rush'));
 const f=vi.fn<typeof fetch>(async()=>Response.json({message:{content:JSON.stringify(raw)},prompt_eval_count:20,eval_count:30}));
 const result=await createGame(deps(new LuvoGameInterpreter(cfg,f)).deps,'Collect coins.');
 expect(result.ok).toBe(true);expect(f).toHaveBeenCalledOnce();
 expect(result.stats.usage.some(u=>u.model==='ollama:llama3.2:3b')).toBe(true);
 const b=JSON.parse(f.mock.calls[0]![1]!.body as string);expect(b.format.properties.spec).toBeDefined();expect(b.messages[0].content).toBe(GENERATION_SYSTEM_PROMPT);
});
it('does not generate when the existing classifier is unavailable',async()=>{
 const f=vi.fn<typeof fetch>();
 const result=await createGame(deps(new LuvoGameInterpreter(cfg,f,'compact'),new FakeClassifier({},'always')).deps,'Collect coins.');
 expect(result.ok).toBe(false);if(!result.ok)expect(result.kind).toBe('safety_unavailable');expect(f).not.toHaveBeenCalled();
});
it('maps provider failures into established interpreter errors',async()=>{
 const c=new LuvoGameInterpreter(cfg,vi.fn(async()=>new Response('',{status:503})));
 await expect(c.interpret({mode:'create',prompt:'Collect coins.'})).rejects.toMatchObject({kind:'model_unavailable'});
});
it('leaves invalid game specs for pipeline repair instead of treating a concept summary as playable',async()=>{
 const c=new LuvoGameInterpreter(cfg,vi.fn(async()=>Response.json({message:{content:JSON.stringify(envelope({invalid:true}))}})));
 const out=await c.interpret({mode:'create',prompt:'Collect coins.'});
 expect(out.raw).toMatchObject({spec:{invalid:true}});
});
