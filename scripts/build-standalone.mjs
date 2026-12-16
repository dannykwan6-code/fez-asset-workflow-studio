import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const r=spawnSync('npx',['vite','build','--config','vite.standalone.config.ts'],{stdio:'inherit'});
if(r.status!==0) process.exit(r.status??1);
let html=readFileSync('dist-standalone/index.html','utf8');
for(const f of readdirSync('dist-standalone/assets')){
  const content=readFileSync(`dist-standalone/assets/${f}`,'utf8');
  if(f.endsWith('.js')) html=html.replace(new RegExp(`<script[^>]*src="[^"]*${f}"[^>]*></script>`),()=>`<script type="module">\n${content.replaceAll('</script>','<\\/script>')}\n</script>`);
  if(f.endsWith('.css')) html=html.replace(new RegExp(`<link[^>]*href="[^"]*${f}"[^>]*>`),()=>`<style>\n${content}\n</style>`);
}
if(html.includes('dist-standalone')||/src="\.\/assets/.test(html)) { console.error('standalone inline failed'); process.exit(1); }
writeFileSync('fez-asset-workflow-studio-standalone.html',html);
console.log(`standalone fez-asset-workflow-studio-standalone.html ${Buffer.byteLength(html)} bytes (external samples not embedded; use file picker for samples/external/*)`);
