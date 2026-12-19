import assert from 'node:assert/strict';
import {randomBytes,createHmac} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
assert(process.env.LUVO_BROWSER_MODULE, 'Set LUVO_BROWSER_MODULE to an isolated Playwright module');
const {chromium}=await import(pathToFileURL(process.env.LUVO_BROWSER_MODULE).href);
const port=process.env.LUVO_BROWSER_PORT||'3210';
assert(/^\d+$/.test(port));
const origin='http://localhost:'+port, dir=await mkdtemp(join(tmpdir(),'luvo-ui-'));
const code=randomBytes(16).toString('hex').toUpperCase(), pepper=randomBytes(32).toString('hex');
const env={...process.env};for(const key of Object.keys(env))if(/^(PROMPTPLAY_|GEMINI_|GOOGLE_|OLLAMA_)/.test(key))delete env[key];
Object.assign(env,{NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',PROMPTPLAY_AI_PROVIDER:'ollama',OLLAMA_URL:'http://127.0.0.1:11434',PROMPTPLAY_OLLAMA_GENERATION_MODEL:'llama3.2:3b',PROMPTPLAY_OLLAMA_CLASSIFIER_MODEL:'qwen2.5:7b',PROMPTPLAY_AI_ENABLED:'true',PROMPTPLAY_DAILY_AI_BUDGET_USD:'0',PROMPTPLAY_SESSION_SECRET:randomBytes(32).toString('hex'),PROMPTPLAY_INVITE_PEPPER:pepper,PROMPTPLAY_INVITES:'browser-qa:'+createHmac('sha256',pepper).update(code).digest('hex'),PROMPTPLAY_DATA_DIR:dir});
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',port],{env,stdio:['ignore','ignore','pipe']});let logs='';server.stderr.on('data',d=>logs+=d);let browser, page;
const checks=[];
const scope=process.env.LUVO_BROWSER_SKIP_MODIFY==='true'?'create, play, persistence only; modification intentionally skipped':'create, play, modify, persistence';
try{
 for(let n=0;n<50;n++){try{if((await fetch(origin+'/access')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 browser=await chromium.launch({headless:true,...(process.env.LUVO_BROWSER_EXECUTABLE?{executablePath:process.env.LUVO_BROWSER_EXECUTABLE}:{})});
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 await context.addInitScript(()=>{const state={players:{},countdown:null};window.__browserPaint=state;const proto=CanvasRenderingContext2D.prototype, text=proto.fillText;proto.fillText=function(value,x,y,...rest){const size=Number(this.font.match(/([\d.]+)px/)?.[1]);if(/^[1-4]$/.test(String(value))){if(size<40)state.players[value]={x,y};else state.countdown=String(value);}return text.call(this,value,x,y,...rest);};});
 page=await context.newPage();page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.getByLabel('Invitation code / Uitnodigingscode').fill(code);await page.getByRole('checkbox').nth(0).check();await page.getByRole('checkbox').nth(1).check();await page.getByRole('button',{name:'Continue / Verder',exact:true}).click();await page.getByRole('heading',{name:'Describe your game',exact:true}).waitFor();checks.push('real consent form and access PASS');
 await page.getByRole('textbox').first().fill('A simple game where one player collects ten coins, with no enemies.');await page.getByRole('button',{name:'Create game',exact:true}).click();
 await page.getByRole('button',{name:'Play',exact:true}).waitFor({timeout:300000});checks.push('real browser prompt to shared local AI to game PASS');console.log(checks.at(-1));
 const history=await page.evaluate(()=>JSON.parse(localStorage.getItem('promptplay.history.v1')));
 assert(history.versions.length===1);const before=history.versions[0].spec.players.moveSpeed;
 await page.getByRole('button',{name:'Play',exact:true}).click();await page.locator('canvas').waitFor();
 await page.waitForTimeout(4500);const p1=await page.evaluate(()=>window.__browserPaint.players['1']);assert(p1,'player rendered');
 await page.keyboard.down('ArrowRight');await page.waitForTimeout(350);await page.keyboard.up('ArrowRight');
 const p2=await page.evaluate(()=>window.__browserPaint.players['1']);assert(p2.x!==p1.x||p2.y!==p1.y);checks.push('browser keyboard movement PASS');
 const firstSaved=await page.evaluate(()=>localStorage.getItem('promptplay.history.v1'));
 await page.reload();await page.getByRole('button',{name:'Play',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('promptplay.history.v1')),firstSaved);checks.push('reload preserves created game PASS');
 await page.close();page=await context.newPage();await page.goto(origin);await page.getByRole('button',{name:'Play',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('promptplay.history.v1')),firstSaved);checks.push('new page restores created game PASS');
 let after=before;
 if(process.env.LUVO_BROWSER_SKIP_MODIFY!=='true'){
 await page.getByLabel('Ask the AI to change it').fill('Make the player move faster.');await page.getByRole('button',{name:'Change',exact:true}).click();
 await page.waitForFunction(()=>{const h=JSON.parse(localStorage.getItem('promptplay.history.v1')||'null');return h?.versions.length===2||!!document.querySelector('.notice p')?.textContent;},{},{timeout:300000});
 const notice=await page.locator('.notice').allTextContents();assert.equal(notice.length,0,notice.join(' '));
 const saved=await page.evaluate(()=>localStorage.getItem('promptplay.history.v1'));after=JSON.parse(saved).versions[1].spec.players.moveSpeed;assert(after>before);checks.push('real browser modify speed '+before+' to '+after+' PASS');
 await page.reload();await page.getByRole('button',{name:'Play again',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('promptplay.history.v1')),saved);checks.push('reload preserves modified game PASS');
 await page.close();page=await context.newPage();await page.goto(origin);await page.getByRole('button',{name:'Play again',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('promptplay.history.v1')),saved);checks.push('new page restores modified game PASS');
 }
 const reopened=page;
 await reopened.screenshot({path:join(dir,'reopened.png'),fullPage:true});
 assert.equal(errors.length,0);await writeFile(join(dir,'report.json'),JSON.stringify({checks,before,after,scope,environment:'isolated production build, real local AI, not live deployment',errors},null,2));console.log(JSON.stringify({checks,before,after,scope,evidence:dir}));
} catch(e){console.log(JSON.stringify({checks,error:e.message,uiError:await page?.locator('.notice').allTextContents().catch(()=>[]),serverError:logs.slice(-600)}));process.exitCode=1;}
finally{await browser?.close();server.kill('SIGTERM');}

