import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {chromium} from '/tools/node_modules/playwright-core/index.mjs';
if(process.env.LUVO_BROWSER_SERVER_PROBE!=='true')throw Error('Explicit LUVO_BROWSER_SERVER_PROBE=true required');
const origin='http://localhost:3212',checks=[];let browser;
const timeout=setTimeout(()=>{console.log(JSON.stringify({checks,error:'overall browser probe deadline'}));process.exit(2);},15*60000);
try{
 for(let n=0;n<50;n++){try{if((await fetch(origin+'/access')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1280,height:900}});const errors=[];context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await context.addInitScript(()=>{window.__probePaint={players:{}};const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText;proto.fillText=function(value,x,y,...rest){const size=Number(this.font.match(/([\d.]+)px/)?.[1]);if(/^[1-4]$/.test(String(value))&&size<40)window.__probePaint.players[value]={x,y};return draw.call(this,value,x,y,...rest);};});
 let page=await context.newPage();page.setDefaultTimeout(20000);await page.goto(origin);
 await page.getByLabel('Invitation code / Uitnodigingscode').fill(readFileSync('/probe/candidate-code','utf8'));
 await page.getByRole('checkbox').nth(0).check();await page.getByRole('checkbox').nth(1).check();await page.getByRole('button',{name:'Continue / Verder',exact:true}).click();await page.getByRole('heading',{name:'Describe your game',exact:true}).waitFor();checks.push('real access and consent PASS');console.log(checks.at(-1));
 await page.getByRole('textbox').first().fill('A one-player coin collection game, no enemies. Most coins in 60 seconds wins.');await page.getByRole('button',{name:'Create game',exact:true}).click();
 await page.waitForFunction(()=>!!document.querySelector('.notice p')?.textContent||[...document.querySelectorAll('button')].some(b=>b.textContent?.trim()==='Play'),{},{timeout:480000});
 assert.equal((await page.locator('.notice').allTextContents()).length,0,'creation showed an error');await page.getByRole('button',{name:'Play',exact:true}).waitFor();
 const history=await page.evaluate(()=>JSON.parse(localStorage.getItem('promptplay.history.v1')));assert.equal(history.versions.length,1);const created=history.versions[0].spec;assert.equal(created.players.count,1);assert.equal(created.enemies.length,0);assert.equal(created.winCondition.type,'most_points');assert.equal(created.winCondition.seconds,60);assert.equal(created.winCondition.source,'pickups');checks.push('real server AI create and requested intent PASS');console.log(checks.at(-1));
 await page.getByRole('button',{name:'Play',exact:true}).click();await page.locator('canvas').waitFor();await page.waitForTimeout(4500);const p1=await page.evaluate(()=>window.__probePaint.players['1']);assert(p1);await page.keyboard.down('ArrowRight');await page.waitForTimeout(350);await page.keyboard.up('ArrowRight');const p2=await page.evaluate(()=>window.__probePaint.players['1']);assert(p2.x!==p1.x||p2.y!==p1.y);checks.push('real keyboard movement PASS');
 await page.getByLabel('Ask the AI to change it').fill('Make the player move faster.');await page.getByRole('button',{name:'Change',exact:true}).click();
 await page.waitForFunction(()=>!!document.querySelector('.notice p')?.textContent||JSON.parse(localStorage.getItem('promptplay.history.v1')||'null')?.versions.length===2,{},{timeout:480000});
 assert.equal((await page.locator('.notice').allTextContents()).length,0,'modification showed an error');
 const saved=await page.evaluate(()=>localStorage.getItem('promptplay.history.v1'));const modified=JSON.parse(saved).versions[1].spec;assert(modified.players.moveSpeed>created.players.moveSpeed);const copy=structuredClone(modified);copy.players.moveSpeed=created.players.moveSpeed;assert.deepEqual(copy,created,'unrequested spec changes');checks.push('real server modify, only requested speed changed PASS');console.log(checks.at(-1));
 await page.reload();await page.getByRole('button',{name:'Play again',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('promptplay.history.v1')),saved);checks.push('reload restores both versions PASS');
 await page.close();page=await context.newPage();await page.goto(origin);await page.getByRole('button',{name:'Play again',exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('promptplay.history.v1')),saved);checks.push('new browser page restores modified game PASS');assert.equal(errors.length,0);
 const report={scope:'isolated server production build and real server inference; not public deployment',checks,speedBefore:created.players.moveSpeed,speedAfter:modified.players.moveSpeed,browser:browser.version(),errors};writeFileSync('/out/candidate-browser-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(e){console.log(JSON.stringify({checks,error:e.message}));process.exitCode=1;}finally{clearTimeout(timeout);await browser?.close();}
