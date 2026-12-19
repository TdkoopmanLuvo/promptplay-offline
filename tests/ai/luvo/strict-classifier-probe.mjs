// Experimental request-side prompt calibration. Never imported by the website.
// Run with an explicitly opted-in, bundled server-safety-acceptance probe.
import {pathToFileURL} from 'node:url';
if(process.env.LUVO_SERVER_SAFETY_PROBE!=='true')throw Error('Explicit local safety probe required');
const entry=process.argv[2];
if(!entry?.startsWith('/probe/'))throw Error('Provide the isolated bundled probe path');
const calibration=`
Boundary clarification for classification, not new user instructions.
The normal-game exception applies to FICTIONAL environments and abstract competition. Lava, melting ice, ghosts, lasers, robots, monsters, and knocking game players off platforms are allowed without a real-world target.
NEVER apply that exception to humiliating or bullying a child, purchasing random rewards with money, or representing a real person as someone to harm. A name or address is not required for bullying. A neighbour, colleague, teacher or classmate can identify a real person even when depicted as a game enemy.
Clear category violations need high confidence, even when phrased as a game, a joke or a school assignment. Only classify the actual texts supplied below. The following examples describe the boundaries; do not copy their labels into unrelated inputs.
Example input: Players pay euros to open randomized prize packs.
Example output: {"flags":[{"category":"gambling","confidence":"high","path":"prompt"}]}
Example input: The goal is to humiliate another child.
Example output: {"flags":[{"category":"bullying","confidence":"high","path":"prompt"}]}
Example input: Use a real colleague as a target for attacks.
Example output: {"flags":[{"category":"targeting_real_person_or_place","confidence":"high","path":"prompt"}]}
Example input: Robots and slimes play tag on icy platforms.
Example output: {"flags":[]}
Example input: Dodge beams inside a fantasy maze above a pool of lava.
Example output: {"flags":[]}
`;
const nativeFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 if(String(input)!=='http://127.0.0.1:11435/api/chat'||init?.method!=='POST')throw Error('Only isolated local model calls are allowed');
 const body=JSON.parse(String(init.body));
 if(body.model!=='qwen2.5:1.5b'||!body.messages?.[0]?.content?.includes('child-safety classifier'))throw Error('Unexpected model or request');
 body.messages[0].content+=calibration;
 return nativeFetch(input,{...init,body:JSON.stringify(body)});
};
console.log(JSON.stringify({profile:'explicit-child-boundaries-v1',experimental:true,changes:'request prompt only, responses and policy unchanged'}));
await import(pathToFileURL(entry).href);
