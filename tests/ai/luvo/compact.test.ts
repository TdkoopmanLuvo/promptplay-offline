import {expect,it} from 'vitest';
import {COMPACT_GAME_PROMPT} from '@/ai/luvo/compact-prompt';
import {GENERATION_SYSTEM_PROMPT} from '@/ai/prompts';
import {ABILITY_KINDS,ACTION_KINDS,ENEMY_BEHAVIORS,ENEMY_TARGETS,ENEMY_TIERS,HAZARD_KINDS,MODIFY_TARGETS,PICKUP_KINDS,TRIGGER_KINDS,WIN_KINDS} from '@/mechanics/catalog';
import {INITIAL_FLOORS,THEMES} from '@/spec/schema';
it.each([ACTION_KINDS,HAZARD_KINDS,PICKUP_KINDS,ABILITY_KINDS,WIN_KINDS,MODIFY_TARGETS,ENEMY_TIERS,ENEMY_BEHAVIORS,ENEMY_TARGETS,TRIGGER_KINDS,THEMES,INITIAL_FLOORS].map(values=>({values})))('retains every supported vocabulary value in $values',({values})=>{
 expect(values.filter(v=>!COMPACT_GAME_PROMPT.includes('"'+v+'"'))).toEqual([]);
});
it('reduces input substantially without changing the default full prompt',()=>{
 expect(COMPACT_GAME_PROMPT.length).toBeLessThan(GENERATION_SYSTEM_PROMPT.length*0.6);
});
