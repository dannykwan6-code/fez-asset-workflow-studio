/**
 * UI-ONLY end-to-end verification (MUSE-10 + true MUSE-06 round-trip).
 * Every state transition is driven through real UI controls (clicks,
 * file-chooser, form fields, selects, keyboard). Internal hooks are used
 * ONLY to read back assertions, never to perform a transition.
 * Prereq: npm run build (MUSE-10 dist) and MUSE-06 dist exists (read-only).
 * Usage: node scripts/verify.mjs
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os'; import { join, resolve } from 'node:path';

const ROOT=resolve(new URL('..',import.meta.url).pathname);
const M06=resolve(ROOT,'../fez-asset-browser');
const SHOTS=join(ROOT,'screenshots'), EVID=join(ROOT,'evidence');
mkdirSync(SHOTS,{recursive:true}); mkdirSync(EVID,{recursive:true});
const results=[], transitions=[];
const check=(name,pass,detail='')=>{results.push({name,pass,detail});console.log(`${pass?'✓':'✗'} ${name} ${detail}`);};
const ui=t=>{transitions.push(t);console.log(`  UI: ${t}`);};
function serve(cwd,port){
  const s=spawn('npx',['vite','preview','--port',String(port),'--host','127.0.0.1','--strictPort'],
    {cwd,stdio:'ignore',detached:true});
  return s;
}
async function waitUp(port){ for(let i=0;i<80;i++){ try{ if((await fetch(`http://127.0.0.1:${port}`)).ok) return; }catch{} await new Promise(r=>setTimeout(r,500)); } throw new Error(`server ${port} did not start`); }
const servers=[serve(ROOT,4180)];
if(existsSync(join(M06,'dist/index.html'))) servers.push(serve(M06,4178));
const cleanup=()=>servers.forEach(s=>{try{process.kill(-s.pid,'SIGTERM')}catch{}});
process.on('exit',cleanup);

await waitUp(4180);
const browser=await chromium.launch({
  executablePath:process.env.CHROMIUM_PATH??join(homedir(),'.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'),
  args:['--use-angle=swiftshader','--no-sandbox','--disable-background-timer-throttling',
        '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
const errors=[];
const ctx=await browser.newContext({viewport:{width:1600,height:950},acceptDownloads:true});
const page=await ctx.newPage();
page.on('console',m=>{if(m.type()==='error')errors.push(`muse10 console: ${m.text()}`);});
page.on('pageerror',e=>errors.push(`muse10 pageerror: ${e.message}`));
const shot=async n=>{await page.waitForTimeout(700);await page.screenshot({path:join(SHOTS,n)});};
const libText=()=>page.textContent('#library-list');
const waitLib=async txt=>page.waitForFunction(t=>document.querySelector('#library-list')?.textContent?.includes(t),txt,{timeout:20000});

await page.goto('http://127.0.0.1:4180',{waitUntil:'networkidle'});
ui('open MUSE-10 app');
check('app loads, empty library', (await page.textContent('#library-count')).includes('0 / 0'));

// 1. Load REAL external GLB via UI button
ui('click "External GLB — Fox" sample button');
await page.click('[data-external="Fox.glb"]');
await waitLib('Fox'); await page.waitForTimeout(1200);
let inspect=await page.textContent('#tab-inspect');
check('external Fox inspected: bones + animations + origin label',
  /Bones/.test(inspect)&&/external/.test(inspect)&&!/Animations\s*none/.test(inspect), inspect.replace(/\s+/g,' ').slice(0,220));
check('library labels origin=external, category=character',
  (await libText()).includes('external')&&(await libText()).includes('character'));
await shot('01-external-fox-viewer-inspect.png');

// 2. Animation controls via UI
ui('click Play, then Pause, then scrub with keyboard');
await page.click('#anim-play'); await page.waitForTimeout(900);
const t1=await page.textContent('#anim-time');
await page.click('#anim-pause');
await page.focus('#anim-scrub'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
check('animation play advances time; pause+scrub via UI', !t1.startsWith('0.00s'), `time=${t1}`);
ui('toggle skeleton + bounding-box checkboxes');
await page.check('#toggle-skeleton'); await page.uncheck('#toggle-bbox'); await page.check('#toggle-bbox');

// 3. Validation tab
ui('click Validate tab');
await page.click('[data-tab="validate"]');
const val=await page.textContent('#tab-validate');
check('validation checks rendered with PASS/WARNING/FAIL badges',
  val.includes('File validity')&&val.includes('Polygon count')&&val.includes('Skeleton availability'));
await shot('02-validation-fox.png');

// 4. Organize Fox: favorite + tag via Entry form
ui('Entry tab: click Favorite, type tag + click Add');
await page.click('[data-tab="entry"]');
await page.click('#btn-favorite');
await page.fill('#tag-input','roundtrip'); await page.click('#btn-add-tag');
await page.waitForFunction(()=>document.querySelector('#tag-list')?.textContent?.includes('roundtrip'));
check('favorite + tag applied via UI', (await page.textContent('#btn-favorite')).includes('★'));

// 5. Load external PNG texture via UI
ui('click "External PNG texture — Avocado" button');
await page.click('[data-external="Avocado_baseColor.png"]');
await waitLib('Avocado'); await page.waitForTimeout(900);
check('external PNG in library as texture/external',
  (await libText()).includes('texture')&&(await libText()).includes('Avocado'));
await shot('03-external-texture.png');

// 6. Pair Fox <-> texture via UI (manual select = CANDIDATE, then explicit verify)
ui('click Fox library item; Entry tab; select paired texture; click verify-pairing');
await page.locator('.lib-item',{hasText:'Fox'}).first().click(); await page.waitForTimeout(900);
await page.click('[data-tab="entry"]');
const pairValue=await page.evaluate(()=>{const s=document.querySelector('#entry-pairing');
  return [...s.options].find(o=>o.textContent.includes('Avocado'))?.value;});
await page.selectOption('#entry-pairing',pairValue);
await page.waitForFunction(()=>document.querySelector('#entry-pairing-status')?.value==='CANDIDATE');
check('manual pairing starts CANDIDATE (not auto-VERIFIED)', true);
await page.click('#btn-verify-pairing');
await page.waitForFunction(()=>document.querySelector('#entry-pairing-status')?.value==='VERIFIED');
check('explicit user click marks pairing VERIFIED', true);

// 7. Prepare: convert texture via UI (download) 
ui('click texture item; Prepare tab; set max-dim/format; click Convert');
await page.locator('.lib-item',{hasText:'Avocado'}).first().click(); await page.waitForTimeout(700);
await page.click('[data-tab="prepare"]');
await page.selectOption('#tex-max','512'); await page.selectOption('#tex-format','image/webp');
const [texDl]=await Promise.all([page.waitForEvent('download'),page.click('#btn-convert-tex')]);
const texPath=join(EVID,texDl.suggestedFilename()); await texDl.saveAs(texPath);
check('texture converted+downloaded via UI', existsSync(texPath)&&texDl.suggestedFilename().endsWith('.webp'), texDl.suggestedFilename());

// 8. Prepare: export GLB of Fox via UI (new version, original preserved)
ui('click Fox item; Prepare tab; click Export GLB');
await page.locator('.lib-item',{hasText:'Fox'}).first().click(); await page.waitForTimeout(900);
await page.click('[data-tab="prepare"]');
const [glbDl]=await Promise.all([page.waitForEvent('download'),page.click('#btn-export-glb')]);
const glbPath=join(EVID,glbDl.suggestedFilename()); await glbDl.saveAs(glbPath);
const glbMagic=readFileSync(glbPath).subarray(0,4).toString();
check('GLB exported via UI with glTF magic', glbMagic==='glTF', `${glbDl.suggestedFilename()} magic=${glbMagic}`);
await page.click('[data-tab="entry"]');
const versions=await page.textContent('#version-list');
check('version history shows original + derivative SHA separately',
  versions.includes('original SHA-256')&&versions.includes('derivative SHA-256')&&versions.includes('v2'));

// 9. Procedural samples via UI: character (skeleton/clips) + flawed (FAIL)
ui('click procedural character sample; Inspect tab');
await page.click('[data-sample="character"]'); await waitLib('rigged character'); await page.waitForTimeout(900);
await page.click('[data-tab="inspect"]');
inspect=await page.textContent('#tab-inspect');
check('procedural character: skeleton tree + wave/idle clips + SAMPLE label',
  inspect.includes('hips')&&inspect.includes('wave')&&(await libText()).includes('procedural'));
await shot('04-procedural-character.png');
ui('click deliberately-flawed sample; Validate tab');
await page.click('[data-sample="flawed"]'); await waitLib('FLAWED'); await page.waitForTimeout(700);
await page.click('[data-tab="validate"]');
const flawedVal=await page.textContent('#tab-validate');
check('flawed sample shows FAIL (scale) + WARNINGs', flawedVal.includes('FAIL')&&flawedVal.includes('WARNING'),
  flawedVal.replace(/\s+/g,' ').slice(0,200));
await shot('05-flawed-validation-fail.png');

// 10. Batch import via UI file chooser (procedural weapon + environment GLB files)
ui('Prepare tab; click Batch; file-chooser picks weapon+environment GLBs');
await page.click('[data-tab="prepare"]');
const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.click('#btn-batch')]);
await chooser.setFiles([join(ROOT,'samples/procedural/sample-weapon.glb'),join(ROOT,'samples/procedural/sample-environment.glb')]);
await page.waitForFunction(()=>document.querySelector('#status-bar')?.textContent?.includes('Batch done'),null,{timeout:20000});
check('batch import+validate via UI 2/2', (await page.textContent('#status-bar')).includes('2/2'));

// 11. Search/filter library via UI
ui('type "external" in library search');
await page.fill('#search','external'); await page.waitForTimeout(400);
check('search filters to external assets', (await page.textContent('#library-count')).startsWith('2 /'));
await shot('06-library-search-external.png');
await page.fill('#search','');

// 12. Export package via UI (download) — this exact file goes into MUSE-06
ui('click "Export package (MUSE-06 manifest)"');
const [pkgDl]=await Promise.all([page.waitForEvent('download'),page.click('#btn-export-manifest')]);
const pkgPath=join(EVID,'muse10-asset-package.json'); await pkgDl.saveAs(pkgPath);
const pkg=JSON.parse(readFileSync(pkgPath,'utf8'));
check('package exported via UI', pkg.entries.length>=6&&pkg.format==='fez-asset-browser-catalog',
  `entries=${pkg.entries.length}`);

// 13. REAL reload persistence (UI-visible)
ui('reload page; search "roundtrip" tag');
await page.reload({waitUntil:'networkidle'}); await page.waitForTimeout(800);
await page.fill('#search','roundtrip'); await page.waitForTimeout(400);
check('library + tag survive REAL reload', (await libText()).includes('Fox'));
await page.fill('#search','');
check('zero console/page errors in MUSE-10', errors.length===0, errors.join(' | '));

/* ---------- TRUE MUSE-06 ROUND-TRIP (real app, read-only, UI import) ---------- */
let m06Ok=false;
if(existsSync(join(M06,'dist/index.html'))){
  await waitUp(4178);
  const ctx2=await browser.newContext({viewport:{width:1600,height:950},acceptDownloads:true});
  const p2=await ctx2.newPage();
  p2.on('console',m=>{if(m.type()==='error')errors.push(`muse06 console: ${m.text()}`);});
  p2.on('pageerror',e=>errors.push(`muse06 pageerror: ${e.message}`));
  await p2.goto('http://127.0.0.1:4178',{waitUntil:'networkidle'});
  await p2.waitForTimeout(1000);
  ui('MUSE-06: click 匯入檔案 button; file-chooser picks muse10-asset-package.json');
  const [fc]=await Promise.all([p2.waitForEvent('filechooser'),p2.click('#btn-import')]);
  await fc.setFiles(pkgPath);
  await p2.waitForFunction(()=>document.body.textContent.includes('External GLB — Fox'),null,{timeout:20000});
  check('MUSE-06 UI imported package: Fox entry visible', true);
  ui('MUSE-06: search "Fox"; click Fox catalog card');
  await p2.fill('#search','Fox'); await p2.waitForTimeout(600);
  await p2.locator('#catalog-list >> text=External GLB — Fox').first().click();
  await p2.waitForTimeout(800);
  let insp=await p2.textContent('#inspector-panel');
  const noteVal=await p2.inputValue('#insp-note');
  check('MUSE-06 inspector: category 角色(character) + original SHA + origin tag + attribution',
    insp.includes('角色')&&insp.includes('d97044e7')&&insp.includes('origin:external')&&noteVal.includes('PixelMannen'),
    insp.replace(/\s+/g,' ').slice(0,300));
  check('MUSE-06 inspector: pairing VERIFIED + [MUSE-10] summary in note',
    insp.includes('VERIFIED')&&noteVal.includes('[MUSE-10]'));
  await p2.screenshot({path:join(SHOTS,'07-muse06-imported-fox-metadata.png')});
  ui('MUSE-06: click 附加檔案 (attach); file-chooser picks Fox.glb');
  const [fc2]=await Promise.all([p2.waitForEvent('filechooser'),p2.click('#btn-attach')]);
  await fc2.setFiles(join(ROOT,'samples/external/Fox.glb'));
  await p2.waitForTimeout(2500);
  insp=await p2.textContent('#inspector-panel');
  const stage=await p2.textContent('#stage-panel');
  check('MUSE-06 model preview after attaching Fox.glb (file attached, not awaiting)',
    !stage.includes('等待檔案匯入')&&!insp.includes('未附加')&&insp.includes('576'),
    (stage||'').replace(/\s+/g,' ').slice(0,200));
  await p2.screenshot({path:join(SHOTS,'08-muse06-fox-model-preview.png')});
  ui('MUSE-06: search Avocado; click texture card; attach PNG');
  await p2.fill('#search','Avocado'); await p2.waitForTimeout(600);
  await p2.locator('#catalog-list >> text=Avocado').first().click();
  await p2.waitForTimeout(700);
  const [fc3]=await Promise.all([p2.waitForEvent('filechooser'),p2.click('#btn-attach')]);
  await fc3.setFiles(join(ROOT,'samples/external/Avocado_baseColor.png'));
  await p2.waitForTimeout(2500);
  insp=await p2.textContent('#inspector-panel');
  check('MUSE-06 texture entry: type texture + dimensions/hash visible',
    insp.includes('貼圖')&&insp.includes('2048')&&!insp.includes('未附加'),
    insp.replace(/\s+/g,' ').slice(0,260));
  await p2.screenshot({path:join(SHOTS,'09-muse06-texture-preview.png')});
  m06Ok=results.filter(r=>r.name.startsWith('MUSE-06')).every(r=>r.pass);
  await ctx2.close();
} else check('MUSE-06 dist present for round-trip', false, 'dist missing');

/* ---------- standalone file:// ---------- */
if(existsSync(join(ROOT,'fez-asset-workflow-studio-standalone.html'))){
  const ctx3=await browser.newContext({viewport:{width:1400,height:900}});
  const p3=await ctx3.newPage();
  const errs3=[]; p3.on('pageerror',e=>errs3.push(e.message));
  p3.on('console',m=>{if(m.type()==='error')errs3.push(m.text());});
  await p3.goto('file://'+join(ROOT,'fez-asset-workflow-studio-standalone.html'));
  await p3.waitForTimeout(1200);
  ui('standalone file:// : click procedural weapon sample');
  await p3.click('[data-sample="weapon"]');
  await p3.waitForFunction(()=>document.querySelector('#library-list')?.textContent?.includes('sword'),null,{timeout:15000});
  await p3.screenshot({path:join(SHOTS,'10-standalone-file.png')});
  check('standalone single-file works offline via file:// (procedural sample)', errs3.length===0, errs3.join(' | '));
  await ctx3.close();
}

await browser.close(); cleanup();
const failed=results.filter(r=>!r.pass);
writeFileSync(join(ROOT,'verify-results.json'),JSON.stringify({
  at:new Date().toISOString(),total:results.length,passed:results.length-failed.length,
  failed:failed.length,results,uiTransitions:transitions,consoleErrors:errors,muse06RoundTrip:m06Ok},null,2));
console.log(`\nVERIFY ${results.length-failed.length}/${results.length} passed; UI transitions driven: ${transitions.length}; console errors: ${errors.length}`);
if(failed.length||errors.length) process.exit(1);
