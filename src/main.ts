import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { CATEGORIES, Category, LibraryEntry, HistoryEntry, ModelStats, blankEntry } from './types';
import { validateModel } from './validation';
import { inspectScene, invalidStats, boneTree, BoneNode } from './inspect';
import { filterLibrary, appendVersion, suggestPairing, setPairing, suggestName, exportManifest, parseManifest, mergeLibrary } from './library';
import { sha256Hex } from './sha';
import { saveLibrary, loadLibrary, saveHistory, loadHistory, putBlob, getBlob, deleteBlob } from './storage';
import { persistImportedEntry } from './importer';
import { SAMPLES } from './samples';
import { convertTexture, runBatch, TexFormat } from './prepare';

const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const esc=(s:string)=>s.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));
let entries:LibraryEntry[]=loadLibrary()??[];
let history:HistoryEntry[]=loadHistory();
let selectedId:string|null=null;
let currentRoot:THREE.Object3D|null=null;
let currentClips:THREE.AnimationClip[]=[];
let mixer:THREE.AnimationMixer|null=null;
let action:THREE.AnimationAction|null=null;
let bboxHelper:THREE.Box3Helper|null=null;
let skeletonHelper:THREE.SkeletonHelper|null=null;

function status(msg:string){ $('status-bar').textContent=msg; }
function logHistory(actionName:string,detail:string){
  history.push({at:new Date().toISOString(),action:actionName,detail});
  saveHistory(history); renderHistory();
}
function persist(){ saveLibrary(entries); }
const selected=()=>entries.find(e=>e.id===selectedId)??null;
function download(blob:Blob,name:string){
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name;
  a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}

/* ---------------- three viewer ---------------- */
const viewport=$('viewport');
const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
viewport.appendChild(renderer.domElement);
const scene=new THREE.Scene(); scene.background=new THREE.Color(0x1a2027);
const camera=new THREE.PerspectiveCamera(45,1,0.01,5000); camera.position.set(3.2,2.2,4.2);
const controls=new OrbitControls(camera,renderer.domElement);
controls.enableDamping=true;
scene.add(new THREE.HemisphereLight(0xffffff,0x33404d,1.1));
const sun=new THREE.DirectionalLight(0xffffff,2.2); sun.position.set(4,7,3); scene.add(sun);
scene.add(new THREE.GridHelper(10,10,0x3a4653,0x2c3641));
function resize(){
  const w=viewport.clientWidth||640,h=viewport.clientHeight||420;
  renderer.setSize(w,h); camera.aspect=w/h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport); resize();
const clock=new THREE.Clock();
renderer.setAnimationLoop(()=>{
  const dt=clock.getDelta();
  if(mixer&&action&&!action.paused){ mixer.update(dt); syncScrub(); }
  controls.update(); renderer.render(scene,camera);
});
function frameModel(){
  if(!currentRoot) return;
  const box=new THREE.Box3().setFromObject(currentRoot);
  if(box.isEmpty()) return;
  const size=box.getSize(new THREE.Vector3()), center=box.getCenter(new THREE.Vector3());
  const r=Math.max(size.x,size.y,size.z,0.1);
  controls.target.copy(center);
  camera.position.set(center.x+r*1.4,center.y+r*0.9,center.z+r*1.7);
  camera.near=r/1000; camera.far=r*100+100; camera.updateProjectionMatrix();
}
function showRoot(root:THREE.Object3D,clips:THREE.AnimationClip[]){
  if(currentRoot) scene.remove(currentRoot);
  if(bboxHelper){scene.remove(bboxHelper);bboxHelper=null;}
  if(skeletonHelper){scene.remove(skeletonHelper);skeletonHelper=null;}
  currentRoot=root; currentClips=clips; scene.add(root);
  const box=new THREE.Box3().setFromObject(root);
  if(!box.isEmpty()){ bboxHelper=new THREE.Box3Helper(box,0xffb020); bboxHelper.visible=$<HTMLInputElement>('toggle-bbox').checked; scene.add(bboxHelper); }
  skeletonHelper=new THREE.SkeletonHelper(root);
  skeletonHelper.visible=$<HTMLInputElement>('toggle-skeleton').checked; scene.add(skeletonHelper);
  mixer=clips.length?new THREE.AnimationMixer(root):null; action=null;
  const sel=$<HTMLSelectElement>('anim-select');
  sel.innerHTML=clips.length?clips.map((c,i)=>`<option value="${i}">${esc(c.name)} (${c.duration.toFixed(2)}s)</option>`).join('')
    :'<option value="-1">no clips</option>';
  applyWireframe(); frameModel(); renderInspect();
}
function applyWireframe(){
  const on=$<HTMLInputElement>('toggle-wire').checked;
  currentRoot?.traverse(o=>{ const m=o as THREE.Mesh;
    if(m.isMesh){ const mats=Array.isArray(m.material)?m.material:[m.material];
      mats.forEach(x=>{ if(x&&(x as THREE.MeshStandardMaterial).wireframe!==undefined)
        (x as THREE.MeshStandardMaterial).wireframe=on; }); }});
}
function currentClip(){ const i=Number($<HTMLSelectElement>('anim-select').value); return currentClips[i]??null; }
function ensureAction(){
  const clip=currentClip(); if(!clip||!mixer) return null;
  if(!action||action.getClip()!==clip){ mixer.stopAllAction(); action=mixer.clipAction(clip); action.play(); }
  return action;
}
function syncScrub(){
  const clip=currentClip(); if(!clip||!action) return;
  const t=action.time%clip.duration;
  $<HTMLInputElement>('anim-scrub').value=String(Math.round(t/clip.duration*1000));
  $('anim-time').textContent=`${t.toFixed(2)}s / ${clip.duration.toFixed(2)}s`;
}

/* ---------------- loading files ---------------- */
async function parseModelFile(file:File|Blob,name:string):Promise<{root:THREE.Object3D;clips:THREE.AnimationClip[];stats:ModelStats}>{
  const buf=await file.arrayBuffer();
  const ext=name.split('.').pop()?.toLowerCase()??'';
  const missing:string[]=[];
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(url=>{ if(!/^(data:|blob:)/.test(url)) missing.push(url.split('/').pop()??url); return url; });
  const loader=new GLTFLoader(manager);
  try{
    const gltf=await loader.parseAsync(buf,'');
    const stats=inspectScene(gltf.scene,{fileName:name,format:ext.toUpperCase(),fileSizeBytes:buf.byteLength,
      animations:gltf.animations,missingExternalRefs:[...new Set(missing)]});
    return {root:gltf.scene,clips:gltf.animations,stats};
  }catch(err){
    const msg=err instanceof Error?err.message:String(err);
    return {root:new THREE.Group(),clips:[],stats:invalidStats(name,ext.toUpperCase(),buf.byteLength,msg)};
  }
}
async function importFile(file:File,opts:{category?:Category;sample?:boolean}={}):Promise<LibraryEntry>{
  const ext=file.name.split('.').pop()?.toLowerCase()??'';
  const buf=await file.arrayBuffer();
  const originalSha=await sha256Hex(buf);
  let entry=blankEntry({name:file.name.replace(/\.[^.]+$/,''),category:opts.category??'unknown',sample:!!opts.sample,
    tags:opts.sample?['sample','SAMPLE_NOT_FEZ']:[]});
  let root:THREE.Object3D|null=null, clips:THREE.AnimationClip[]=[];
  if(ext==='glb'||ext==='gltf'){
    const parsed=await parseModelFile(file,file.name);
    root=parsed.root; clips=parsed.clips; entry.stats=parsed.stats;
    entry.validation=validateModel(parsed.stats,undefined,
      {expectSkeleton:entry.category==='character',expectAnimation:entry.category==='character'||entry.category==='animation'});
  } else if(['png','jpg','jpeg','webp'].includes(ext)){
    entry.category='texture';
    const bmp=await createImageBitmap(file);
    entry.stats={fileName:file.name,format:ext.toUpperCase(),fileSizeBytes:file.size,valid:true,parseError:null,
      dimensions:{x:bmp.width,y:bmp.height,z:0},center:{x:0,y:0,z:0},meshCount:0,vertexCount:0,triangleCount:0,
      meshes:[],materials:[],textures:[{name:file.name,width:bmp.width,height:bmp.height,embedded:false}],
      boneCount:0,boneNames:[],animations:[],missingExternalRefs:[]};
    // Texture-only validation: reuse checks but skeleton/animation are not applicable warnings.
    entry.validation=validateModel(entry.stats);
    entry.validation.checks=entry.validation.checks.filter(ch=>!['skeleton','animation','mesh-integrity','materials','polygons'].includes(ch.id));
    const v=entry.validation;
    v.pass=v.checks.filter(x=>x.status==='PASS').length; v.warning=v.checks.filter(x=>x.status==='WARNING').length;
    v.fail=v.checks.filter(x=>x.status==='FAIL').length; v.overall=v.fail?'FAIL':v.warning?'WARNING':'PASS';
    const tex=new THREE.TextureLoader().load(URL.createObjectURL(file));
    tex.colorSpace=THREE.SRGBColorSpace;
    const plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2*bmp.height/Math.max(1,bmp.width)),
      new THREE.MeshBasicMaterial({name:'texture-preview',map:tex,side:THREE.DoubleSide}));
    plane.name='texture-preview'; plane.position.y=1;
    root=new THREE.Group(); root.add(plane);
  } else if(ext==='json'){
    const result=parseManifest(JSON.parse(new TextDecoder().decode(buf)));
    if(!result.ok) throw new Error(`manifest import failed: ${result.errors.join('; ')}`);
    entries=mergeLibrary(entries,result.entries); persist(); renderAll();
    logHistory('manifest-import',`${file.name}: ${result.entries.length} entries${result.errors.length?`, warnings: ${result.errors.join('; ')}`:''}`);
    status(`Imported manifest ${file.name}: ${result.entries.length} entries. ${result.errors.join(' ')}`);
    return result.entries[0];
  } else throw new Error(`unsupported file type .${ext} (GLB/glTF/PNG/JPG/WebP/JSON manifest only)`);
  const appended=appendVersion(entry,{filename:file.name,originalSha256:originalSha,sizeBytes:file.size,format:ext.toUpperCase()});
  entry=appended.entry;
  // Re-import identity is the original SHA-256 (MUSE-10A): an exact repeat
  // reuses the existing entry/version instead of creating a duplicate.
  // Duplicate with a valid stored blob writes nothing; duplicate whose
  // blob is missing (manifest-only entry) backfills the file onto the
  // existing version so it becomes previewable (PR #2 review P1).
  const upserted=await persistImportedEntry(entries,entry,file,{putBlob,getBlob});
  entries=upserted.entries; entry=upserted.entry; selectedId=entry.id;
  persist();
  if(root) showRoot(root,clips);
  logHistory('import',`${file.name} sha256=${originalSha.slice(0,12)}… ${upserted.action}/${upserted.blobAction} validation=${entry.validation?.overall??'n/a'}`);
  renderAll();
  status(upserted.blobAction==='backfilled'
    ?`Already in library: ${file.name} (original SHA-256 ${originalSha.slice(0,16)}…) — local file was missing and has been restored to the existing version; no duplicate version created.`
    :upserted.action==='duplicate'
    ?`Already in library: ${file.name} (original SHA-256 ${originalSha.slice(0,16)}…) — no duplicate version created.`
    :`Loaded ${file.name} — validation ${entry.validation?.overall??'n/a'} (original SHA-256 ${originalSha.slice(0,16)}…)`);
  return entry;
}
async function loadEntry(entry:LibraryEntry){
  selectedId=entry.id;
  const cur=entry.versions.find(v=>v.version===entry.currentVersion)??entry.versions[entry.versions.length-1];
  if(cur){
    const blob=await getBlob(cur.blobKey);
    if(blob&&(cur.format==='GLB'||cur.format==='GLTF')){
      const parsed=await parseModelFile(blob,cur.filename);
      entry.stats=parsed.stats;
      entry.validation=validateModel(parsed.stats,undefined,{expectSkeleton:entry.category==='character'});
      showRoot(parsed.root,parsed.clips);
    } else if(blob&&['PNG','JPG','JPEG','WEBP'].includes(cur.format)){
      const bmp=await createImageBitmap(blob);
      const tex=new THREE.TextureLoader().load(URL.createObjectURL(blob)); tex.colorSpace=THREE.SRGBColorSpace;
      const plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2*bmp.height/Math.max(1,bmp.width)),
        new THREE.MeshBasicMaterial({name:'texture-preview',map:tex,side:THREE.DoubleSide}));
      plane.position.y=1; const g=new THREE.Group(); g.add(plane); showRoot(g,[]);
    } else status(`Entry "${entry.name}" has metadata but no local file blob (manifest import) — re-attach the file to preview.`);
  }
  $('current-label').textContent=entry.name+(entry.sample?' · SAMPLE_NOT_FEZ':'');
  persist(); renderAll();
}
async function loadSample(kind:string){
  const def=SAMPLES.find(s=>s.kind===kind)!;
  const {root,animations}=def.build();
  const glb=await exportGLB(root,animations);
  const file=new File([glb],`sample-${kind}.glb`,{type:'model/gltf-binary'});
  const entry=await importFile(file,{category:def.category as Category,sample:true});
  entry.name=def.label; entry.note=kind==='flawed'
    ?'Deliberately flawed procedural sample: scale ×600, 300×180 non-power-of-two texture, missing UVs, no skeleton/animation. Use it to see WARNING/FAIL.'
    :'Procedural sample generated by MUSE-10. Not a FEZ asset.';
  if(kind==='flawed') entry.tags=[...entry.tags,'flawed-demo'];
  persist(); renderAll();
  return entry;
}
function exportGLB(root:THREE.Object3D,clips:THREE.AnimationClip[]):Promise<Blob>{
  return new Promise((res,rej)=>{
    new GLTFExporter().parse(root,result=>{
      if(result instanceof ArrayBuffer) res(new Blob([result],{type:'model/gltf-binary'}));
      else res(new Blob([JSON.stringify(result)],{type:'model/gltf+json'}));
    },err=>rej(err),{binary:true,animations:clips,embedImages:true});
  });
}

/* ---------------- rendering ---------------- */
function renderLibrary(){
  const list=filterLibrary(entries,{query:$<HTMLInputElement>('search').value,
    category:$<HTMLSelectElement>('filter-category').value,
    favoritesOnly:$<HTMLInputElement>('filter-fav').checked});
  $('library-count').textContent=`${list.length} / ${entries.length} assets`;
  $('library-list').innerHTML=list.map(e=>`<div class="lib-item ${e.id===selectedId?'active':''}" data-id="${e.id}">
    <div>${e.favorite?'★ ':''}${esc(e.name)}</div>
    <div class="meta"><span class="badge">${esc(e.category)}</span><span class="badge">${esc(e.origin)}</span>
    ${e.validation?`<span class="badge ${e.validation.overall}">${e.validation.overall}</span>`:''}
    <span class="badge">v${e.currentVersion}/${e.versions.length}</span>${e.tags.map(t=>`<span class="badge">${esc(t)}</span>`).join('')}</div></div>`).join('')
    ||'<p class="hint">Library empty. Load a sample or open a file.</p>';
  document.querySelectorAll('.lib-item').forEach(el=>el.addEventListener('click',()=>{
    const e=entries.find(x=>x.id===(el as HTMLElement).dataset.id); if(e) void loadEntry(e);
  }));
}
function boneHtml(nodes:BoneNode[]):string{
  if(!nodes.length) return '<p class="hint">No skeleton.</p>';
  return `<ul class="tree">${nodes.map(n=>`<li>🦴 ${esc(n.name)}${n.children.length?boneHtml(n.children):''}</li>`).join('')}</ul>`;
}
function renderInspect(){
  const e=selected(); const s=e?.stats;
  $('current-label').textContent=e?e.name+(e.origin==='procedural'?' · procedural SAMPLE_NOT_FEZ':e.origin==='external'?' · external licensed sample':''):'No model loaded';
  if(!s){ $('info-table').innerHTML='<tr><td>No asset selected.</td></tr>';
    $('mesh-list').innerHTML=$('material-list').innerHTML=$('bone-tree').innerHTML=$('clip-list').innerHTML='';
    $('validation-list').innerHTML='<p class="hint">Load an asset to validate.</p>'; $('validation-overall').textContent=''; return; }
  const rows:[string,string][]=[['File',s.fileName],['Format',s.format],['Size',`${s.fileSizeBytes.toLocaleString()} bytes`],
    ['Origin',e!.origin+(e!.attribution?` — ${e!.attribution}`:'')],
    ['Dimensions',`${s.dimensions.x.toFixed(3)} × ${s.dimensions.y.toFixed(3)} × ${s.dimensions.z.toFixed(3)}`],
    ['Center',`${s.center.x.toFixed(3)}, ${s.center.y.toFixed(3)}, ${s.center.z.toFixed(3)}`],
    ['Meshes',String(s.meshCount)],['Vertices',s.vertexCount.toLocaleString()],['Triangles',s.triangleCount.toLocaleString()],
    ['Bones',String(s.boneCount)],['Animations',s.animations.map(a=>a.name).join(', ')||'none']];
  $('info-table').innerHTML=rows.map(([k,v])=>`<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  $('mesh-list').innerHTML=s.meshes.length?`<table><tr><th>Mesh</th><th>Verts</th><th>Tris</th><th>Normals</th><th>UVs</th></tr>${
    s.meshes.map(m=>`<tr><td>${esc(m.name)}${m.skinned?' (skinned)':''}</td><td>${m.vertices}</td><td>${m.triangles}</td><td>${m.hasNormals?'✓':'✗'}</td><td>${m.hasUVs?'✓':'✗'}</td></tr>`).join('')}</table>`:'<p class="hint">No meshes.</p>';
  $('material-list').innerHTML=
    (s.materials.map(m=>`<div>🎨 ${esc(m.name)} · ${esc(m.type)} · map:${m.hasMap?'yes':'no'} · side:${m.side}</div>`).join('')||'<p class="hint">No materials.</p>')
    +(s.textures.map(t=>`<div>🖼 ${esc(t.name)} · ${t.width}×${t.height}${t.missing?' · MISSING':''}</div>`).join(''));
  $('bone-tree').innerHTML=currentRoot?boneHtml(boneTree(currentRoot)):'<p class="hint">No skeleton.</p>';
  $('clip-list').innerHTML=s.animations.length?s.animations.map(a=>`<div>🎬 ${esc(a.name)} · ${a.duration.toFixed(2)}s · ${a.tracks} tracks</div>`).join(''):'<p class="hint">No animation clips.</p>';
  const v=e!.validation;
  $('validation-overall').innerHTML=v?`<span class="badge ${v.overall}">${v.overall} · PASS ${v.pass} / WARNING ${v.warning} / FAIL ${v.fail}</span>`:'';
  $('validation-list').innerHTML=v?v.checks.map(ch=>`<div class="check-row"><span class="badge ${ch.status}">${ch.status}</span>
    <strong>${esc(ch.label)}</strong><div class="hint">${esc(ch.detail)}</div></div>`).join(''):'';
}
function renderEntry(){
  const e=selected();
  $('entry-empty').hidden=!!e; $('entry-form').hidden=!e;
  if(!e) return;
  $<HTMLInputElement>('entry-name').value=e.name;
  $<HTMLSelectElement>('entry-category').value=e.category;
  $<HTMLSelectElement>('entry-identity').value=e.identityStatus;
  $('btn-favorite').textContent=e.favorite?'★ Favorited':'☆ Favorite';
  const pairSel=$<HTMLSelectElement>('entry-pairing');
  pairSel.innerHTML='<option value="">(none)</option>'+entries.filter(x=>x.category==='texture'&&x.id!==e.id)
    .map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('');
  pairSel.value=e.pairedTextureId??'';
  $<HTMLSelectElement>('entry-pairing-status').value=e.pairingStatus;
  $('tag-list').innerHTML=e.tags.map(t=>`<span class="badge">${esc(t)} <a href="#" data-tag="${esc(t)}" class="tag-del">×</a></span>`).join('')||'<span class="hint">no tags</span>';
  document.querySelectorAll('.tag-del').forEach(a=>a.addEventListener('click',ev=>{
    ev.preventDefault(); e.tags=e.tags.filter(t=>t!==(a as HTMLElement).dataset.tag); persist(); renderAll();
  }));
  $<HTMLTextAreaElement>('entry-note').value=e.note;
  $('version-list').innerHTML=e.versions.map(v=>`<div class="check-row"><strong>v${v.version}</strong> ${esc(v.filename)} · ${v.format} · ${v.sizeBytes.toLocaleString()} B
    <div class="mono">original SHA-256: ${v.originalSha256}</div>
    <div class="mono">derivative SHA-256: ${v.derivativeSha256??'(none — original only)'}</div>
    <div class="hint">${esc(v.importedAt)} ${esc(v.note)}</div></div>`).join('')||'<p class="hint">No file versions (manifest-only entry).</p>';
}
function renderHistory(){
  $('history-list').innerHTML=[...history].reverse().slice(0,30)
    .map(h=>`<div class="hint">${esc(h.at.slice(0,19).replace('T',' '))} · <strong>${esc(h.action)}</strong> · ${esc(h.detail)}</div>`).join('')
    ||'<p class="hint">No processing yet.</p>';
}
function renderAll(){ renderLibrary(); renderInspect(); renderEntry(); renderHistory(); }

/* ---------------- prepare actions ---------------- */
async function exportCurrentGLB(){
  const e=selected(); if(!e||!currentRoot){ status('Load a model first.'); return; }
  const blob=await exportGLB(currentRoot,currentClips);
  const derivSha=await sha256Hex(await blob.arrayBuffer());
  const cur=e.versions.find(v=>v.version===e.currentVersion)??e.versions[e.versions.length-1];
  const name=`${suggestName(e.name,e.category)}-prepared.glb`;
  const appended=appendVersion(e,{filename:name,originalSha256:cur?.originalSha256??derivSha,
    derivativeSha256:derivSha,sizeBytes:blob.size,format:'GLB',note:'GLB export via MUSE-10 (embedded textures); original preserved'});
  const idx=entries.findIndex(x=>x.id===e.id); entries[idx]=appended.entry; selectedId=e.id;
  await putBlob(appended.entry.versions[appended.entry.versions.length-1].blobKey,blob);
  download(blob,name); persist(); renderAll();
  logHistory('glb-export',`${name} derivative sha256=${derivSha.slice(0,12)}… (original ${cur?.originalSha256.slice(0,12)??'?'}… unchanged)`);
  status(`Exported ${name} as new version v${appended.entry.currentVersion}; original file + SHA preserved.`);
}
async function convertSelectedTexture(){
  const e=selected();
  if(!e||e.category!=='texture'){ status('Select a texture entry first (Prepare → texture conversion).'); return; }
  const cur=e.versions[e.versions.length-1];
  const blob=cur?await getBlob(cur.blobKey):null;
  if(!blob){ status('Texture entry has no local file blob.'); return; }
  const maxDim=Number($<HTMLSelectElement>('tex-max').value);
  const format=$<HTMLSelectElement>('tex-format').value as TexFormat;
  const pot=$<HTMLInputElement>('tex-pot').checked;
  const out=await convertTexture(blob,maxDim,format,pot);
  const derivSha=await sha256Hex(await out.blob.arrayBuffer());
  const ext=format==='image/png'?'png':format==='image/jpeg'?'jpg':'webp';
  const name=`${suggestName(e.name,'texture')}-${out.width}x${out.height}.${ext}`;
  const appended=appendVersion(e,{filename:name,originalSha256:cur.originalSha256,derivativeSha256:derivSha,
    sizeBytes:out.blob.size,format:ext.toUpperCase(),note:`resized ${out.origWidth}×${out.origHeight} → ${out.width}×${out.height} ${format}`});
  entries[entries.findIndex(x=>x.id===e.id)]=appended.entry;
  await putBlob(appended.entry.versions[appended.entry.versions.length-1].blobKey,out.blob);
  download(out.blob,name); persist(); renderAll();
  logHistory('texture-convert',`${name} ${out.origWidth}×${out.origHeight}→${out.width}×${out.height}`);
  status(`Converted texture → ${name} (${out.width}×${out.height}), saved as new version; original preserved.`);
}
function exportPackage(){
  if(!entries.length){ status('Library empty — nothing to export.'); return; }
  const manifest=exportManifest(entries);
  download(new Blob([JSON.stringify(manifest,null,2)],{type:'application/json'}),'muse10-asset-package.json');
  logHistory('package-export',`${entries.length} entries → muse10-asset-package.json (MUSE-06 manifest format)`);
  status(`Exported package with ${entries.length} entries. In MUSE-06: 匯入檔案 → choose muse10-asset-package.json, then attach the GLB/PNG files to entries (matched by name/SHA).`);
}

/* ---------------- external licensed samples ---------------- */
export const EXTERNAL_SAMPLES=[
  {file:'Fox.glb',label:'External GLB — Fox (Khronos glTF Sample Assets, CC0 model / CC-BY rig+animation)',category:'character' as Category,
   attribution:'Fox: model © 2014 PixelMannen, CC0 1.0; rigging & animation © 2014 tomkranis, CC BY 4.0; glTF conversion © 2017 AsoboStudio & scurest, CC BY 4.0. Source: https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox'},
  {file:'Avocado_baseColor.png',label:'External PNG texture — Avocado baseColor (Khronos, CC0)',category:'texture' as Category,
   attribution:'Avocado_baseColor.png © 2017 Microsoft, CC0 1.0. Source: https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Avocado'},
];
async function loadExternal(file:string){
  const def=EXTERNAL_SAMPLES.find(x=>x.file===file)!;
  const res=await fetch(`samples/external/${file}`);
  if(!res.ok) throw new Error(`external sample fetch failed (${res.status}) — in the standalone single-file build, open samples/external/${file} via the file picker instead`);
  const blob=await res.blob();
  const entry=await importFile(new File([blob],file),{category:def.category});
  entry.origin='external'; entry.sample=false; entry.name=def.label;
  entry.attribution=def.attribution; entry.note=def.attribution;
  entry.tags=[...new Set([...entry.tags,'external','licensed-sample'])];
  persist(); renderAll(); return entry;
}

/* ---------------- wiring ---------------- */
function init(){
  const catOpts=CATEGORIES.map(c=>`<option value="${c}">${c}</option>`).join('');
  $<HTMLSelectElement>('filter-category').innerHTML='<option value="all">all categories</option>'+catOpts;
  $<HTMLSelectElement>('entry-category').innerHTML=catOpts;
  $('sample-buttons').innerHTML=
    SAMPLES.map(s=>`<button data-sample="${s.kind}">▶ Procedural: ${esc(s.label)}</button>`).join('')
    +EXTERNAL_SAMPLES.map(s=>`<button data-external="${s.file}">▶ ${esc(s.label)}</button>`).join('');
  document.querySelectorAll('[data-sample]').forEach(b=>b.addEventListener('click',()=>
    loadSample((b as HTMLElement).dataset.sample!).catch(err=>status(String(err)))));
  document.querySelectorAll('[data-external]').forEach(b=>b.addEventListener('click',()=>
    loadExternal((b as HTMLElement).dataset.external!).catch(err=>status(String(err)))));
  $('btn-open').addEventListener('click',()=>$('file-picker').click());
  $<HTMLInputElement>('file-picker').addEventListener('change',async ev=>{
    const files=[...(($<HTMLInputElement>('file-picker')).files??[])];
    for(const f of files){ try{ await importFile(f); }catch(err){ status(`Import failed ${f.name}: ${err instanceof Error?err.message:err}`); } }
    (ev.target as HTMLInputElement).value='';
  });
  $('btn-import-manifest').addEventListener('click',()=>$('manifest-picker').click());
  $<HTMLInputElement>('manifest-picker').addEventListener('change',async ()=>{
    const f=$<HTMLInputElement>('manifest-picker').files?.[0]; if(!f) return;
    try{ await importFile(f); }catch(err){ status(String(err)); }
    $<HTMLInputElement>('manifest-picker').value='';
  });
  $('btn-export-manifest').addEventListener('click',exportPackage);
  $('btn-export-glb').addEventListener('click',()=>exportCurrentGLB().catch(err=>status(String(err))));
  $('btn-convert-tex').addEventListener('click',()=>convertSelectedTexture().catch(err=>status(String(err))));
  $('btn-batch').addEventListener('click',()=>$('batch-picker').click());
  $<HTMLInputElement>('batch-picker').addEventListener('change',async ()=>{
    const files=[...($<HTMLInputElement>('batch-picker').files??[])];
    const results=await runBatch(files.map(f=>({name:f.name,run:async()=>{
      const e=await importFile(f); return `${e.validation?.overall??'n/a'}`; }})),
      (done,total,r)=>{ $('batch-results').innerHTML=`<div>Batch ${done}/${total}: ${esc(r.name)} — ${r.ok?'✓ '+esc(String(r.value)):'✗ '+esc(r.error??'')}</div>`+$('batch-results').innerHTML; });
    logHistory('batch',`${results.filter(r=>r.ok).length}/${results.length} ok`);
    status(`Batch done: ${results.filter(r=>r.ok).length}/${results.length} imported+validated.`);
    $<HTMLInputElement>('batch-picker').value='';
  });
  for(const id of ['search','filter-category','filter-fav'])
    $(id).addEventListener('input',renderLibrary);
  document.querySelectorAll('#tabs .tab').forEach(t=>t.addEventListener('click',()=>{
    document.querySelectorAll('#tabs .tab').forEach(x=>x.classList.toggle('active',x===t));
    for(const name of ['inspect','validate','prepare','entry'])
      $(`tab-${name}`).hidden=name!==(t as HTMLElement).dataset.tab;
  }));
  $('toggle-bbox').addEventListener('change',()=>{ if(bboxHelper) bboxHelper.visible=$<HTMLInputElement>('toggle-bbox').checked; });
  $('toggle-skeleton').addEventListener('change',()=>{ if(skeletonHelper) skeletonHelper.visible=$<HTMLInputElement>('toggle-skeleton').checked; });
  $('toggle-wire').addEventListener('change',applyWireframe);
  $('btn-frame').addEventListener('click',frameModel);
  $('anim-play').addEventListener('click',()=>{ const a=ensureAction(); if(a){a.paused=false;a.play();} else status('No animation clip.'); });
  $('anim-pause').addEventListener('click',()=>{ if(action) action.paused=true; });
  $('anim-stop').addEventListener('click',()=>{ if(action){action.stop();action=null;} syncScrub(); });
  $('anim-select').addEventListener('change',()=>{ action=null; const a=ensureAction(); if(a)a.paused=true; syncScrub(); });
  $('anim-scrub').addEventListener('input',()=>{
    const a=ensureAction(); const clip=currentClip(); if(!a||!clip) return;
    a.paused=true; a.time=Number($<HTMLInputElement>('anim-scrub').value)/1000*clip.duration;
    mixer?.update(0); syncScrub();
  });
  // entry form
  $<HTMLInputElement>('entry-name').addEventListener('change',()=>{ const e=selected(); if(e){e.name=$<HTMLInputElement>('entry-name').value;persist();renderAll();} });
  $('btn-suggest-name').addEventListener('click',()=>{ const e=selected(); if(e){e.name=suggestName(e.name,e.category);persist();renderAll();} });
  $<HTMLSelectElement>('entry-category').addEventListener('change',()=>{ const e=selected(); if(e){e.category=$<HTMLSelectElement>('entry-category').value as Category;persist();renderAll();} });
  $<HTMLSelectElement>('entry-identity').addEventListener('change',()=>{ const e=selected(); if(e){e.identityStatus=$<HTMLSelectElement>('entry-identity').value as LibraryEntry['identityStatus'];persist();renderAll();} });
  $('btn-favorite').addEventListener('click',()=>{ const e=selected(); if(e){e.favorite=!e.favorite;persist();renderAll();} });
  $('btn-delete-entry').addEventListener('click',async ()=>{ const e=selected(); if(!e) return;
    for(const v of e.versions) await deleteBlob(v.blobKey).catch(()=>{});
    entries=entries.filter(x=>x.id!==e.id); selectedId=null; persist(); renderAll(); status(`Deleted ${e.name}.`); });
  $<HTMLSelectElement>('entry-pairing').addEventListener('change',()=>{
    const e=selected(); if(!e) return;
    entries=setPairing(entries,e.id,$<HTMLSelectElement>('entry-pairing').value||null,'CANDIDATE');
    persist(); renderAll(); status('Pairing set as CANDIDATE (manual selection is not verification).'); });
  $<HTMLSelectElement>('entry-pairing-status').addEventListener('change',()=>{
    const e=selected(); if(!e) return;
    e.pairingStatus=$<HTMLSelectElement>('entry-pairing-status').value as LibraryEntry['pairingStatus'];
    persist(); renderAll(); });
  $('btn-suggest-pairing').addEventListener('click',()=>{
    const e=selected(); if(!e) return;
    const s=suggestPairing(entries,e);
    if(!s){ status('No name-similar texture found (or already paired).'); return; }
    entries=setPairing(entries,e.id,s.textureId,'CANDIDATE'); persist(); renderAll();
    status('Suggested pairing applied as CANDIDATE only — name similarity is never VERIFIED.'); });
  $('btn-verify-pairing').addEventListener('click',()=>{
    const e=selected(); if(!e||!e.pairedTextureId){ status('Pair a texture first.'); return; }
    entries=setPairing(entries,e.id,e.pairedTextureId,'VERIFIED'); persist(); renderAll();
    status('Pairing marked VERIFIED by explicit user action.'); });
  const addTag=()=>{ const e=selected(); const v=$<HTMLInputElement>('tag-input').value.trim();
    if(e&&v&&!e.tags.includes(v)){ e.tags.push(v); $<HTMLInputElement>('tag-input').value=''; persist(); renderAll(); } };
  $('btn-add-tag').addEventListener('click',addTag);
  $<HTMLInputElement>('tag-input').addEventListener('keydown',ev=>{ if(ev.key==='Enter') addTag(); });
  $<HTMLTextAreaElement>('entry-note').addEventListener('change',()=>{ const e=selected(); if(e){e.note=$<HTMLTextAreaElement>('entry-note').value;persist();} });
  $('btn-reset').addEventListener('click',async ()=>{
    for(const e of entries) for(const v of e.versions) await deleteBlob(v.blobKey).catch(()=>{});
    entries=[]; history=[]; selectedId=null; persist(); saveHistory(history); renderAll(); status('Library cleared.'); });
  // drag & drop
  let dragDepth=0;
  addEventListener('dragenter',e=>{ e.preventDefault(); dragDepth++; $('drop-overlay').hidden=false; });
  addEventListener('dragleave',()=>{ if(--dragDepth<=0) $('drop-overlay').hidden=true; });
  addEventListener('dragover',e=>e.preventDefault());
  addEventListener('drop',async e=>{ e.preventDefault(); dragDepth=0; $('drop-overlay').hidden=true;
    for(const f of [...(e.dataTransfer?.files??[])])
      try{ await importFile(f); }catch(err){ status(`Import failed ${f.name}: ${err instanceof Error?err.message:err}`); } });
  renderAll();
  status(entries.length?`Restored ${entries.length} library entries from local storage.`:'Ready. Load a procedural/external sample or open a GLB/glTF/texture.');
  // Read-only hooks for verification scripts (UI flow itself is driven via controls).
  (window as unknown as Record<string,unknown>).__assetWorkflow={
    getEntries:()=>entries, getHistory:()=>history, getSelected:()=>selected(),
    exportManifest:()=>exportManifest(entries),
    sampleGLB:async(kind:string)=>{ const def=SAMPLES.find(s=>s.kind===kind)!;
      const {root,animations}=def.build(); const blob=await exportGLB(root,animations);
      return [...new Uint8Array(await blob.arrayBuffer())]; },
  };
}
init();
