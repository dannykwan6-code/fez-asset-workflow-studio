// Generates procedural sample GLBs by driving the built app's exporter hook.
// Usage: npm run build && node scripts/generate-samples.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os'; import { join } from 'node:path';
const root=new URL('..',import.meta.url).pathname;
const server=spawn('npx',['vite','preview','--port','4180','--host','127.0.0.1','--strictPort'],{cwd:root,stdio:'ignore',detached:true});
try{
  for(let i=0;i<60;i++){ try{ if((await fetch('http://127.0.0.1:4180')).ok) break; }catch{} await new Promise(r=>setTimeout(r,500)); }
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??join(homedir(),'.cache/ms-playwright/chromium-1254/chrome-linux64/chrome'),
    args:['--use-angle=swiftshader','--no-sandbox','--disable-background-timer-throttling']});
  const page=await browser.newPage();
  page.on('pageerror',e=>{throw e;});
  await page.goto('http://127.0.0.1:4180',{waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.__assetWorkflow);
  mkdirSync(join(root,'samples/procedural'),{recursive:true});
  mkdirSync(join(root,'public/samples/procedural'),{recursive:true});
  for(const kind of ['character','weapon','environment','flawed']){
    const bytes=await page.evaluate(k=>window.__assetWorkflow.sampleGLB(k),kind);
    const buf=Buffer.from(bytes);
    writeFileSync(join(root,`samples/procedural/sample-${kind}.glb`),buf);
    writeFileSync(join(root,`public/samples/procedural/sample-${kind}.glb`),buf);
    console.log(`sample-${kind}.glb ${buf.length} bytes magic=${buf.subarray(0,4).toString()}`);
  }
  await browser.close();
} finally { try{process.kill(-server.pid,'SIGTERM')}catch{}; }
