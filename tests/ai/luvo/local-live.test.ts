import { describe, it, expect } from 'vitest';
import { LuvoClient } from '@/ai/luvo/core';
import { createLuvoOSRequest } from '@/ai/luvo/profiles';
import { OllamaClassifier } from '@/ai/ollama';
import { LuvoGameInterpreter } from '@/ai/luvo/promptplay';
import { createGame, modifyGame } from '@/pipeline/run';
import { deps } from '../../pipeline/fakes';
const live=process.env.LUVO_LOCAL_LIVE==='true';
describe.skipIf(!live)('real local Luvo Core acceptance',()=>{
 it('extracts two source tasks through shared code',async()=>{
 const c=new LuvoClient({url:'http://127.0.0.1:11434',model:'luvo-core:0.1',timeoutMs:90000,maxOutputTokens:1500,numCtx:8192});
 const r=await c.execute(createLuvoOSRequest('Tom moet de offerte controleren. Nora moet de verhuisdatum bevestigen. Er zijn geen deadlines genoemd.'));
 expect(r.data.tasks).toHaveLength(2);expect(r.data.tasks.every(t=>t.dueDate===null)).toBe(true);expect(r.data.tasks.every(t=>t.missingInfo.length>0)).toBe(true);
 console.log(JSON.stringify({case:'business',tasks:r.data.tasks,usage:r.usage}));
 },120000);
 it('creates and modifies an engine-validated game through existing safety pipeline',async()=>{
 const cfg={url:'http://127.0.0.1:11434',generationModel:process.env.LUVO_GAME_MODEL || 'luvo-core:0.1',classifierModel:'qwen2.5:7b',generationTimeoutMs:180000,classifierTimeoutMs:60000,numCtx:16384};
 const {deps:d}=deps(new LuvoGameInterpreter(cfg),new OllamaClassifier(cfg));
 const created=await createGame(d,'A simple game where one player collects ten coins, with no enemies.');
 console.log(JSON.stringify({case:"create-diagnostics",ok:created.ok,kind:!created.ok?created.kind:null,stats:created.stats}));expect(created.ok).toBe(true);if(!created.ok)throw Error(created.kind);
 const modified=await modifyGame(d,created.spec,'Make the player move faster.');
 expect(modified.ok).toBe(true);if(!modified.ok)throw Error(modified.kind);
 expect(modified.spec.players.moveSpeed).toBeGreaterThan(created.spec.players.moveSpeed);
 console.log(JSON.stringify({case:'game',before:created.spec.players.moveSpeed,after:modified.spec.players.moveSpeed,changes:modified.changes}));
 },480000);
});
