import { CATEGORIES, Category, LibraryEntry, PairingStatus, blankEntry, newId } from './types';
import { isValidSha256 } from './sha';

/* ---------- search / filter ---------- */
export interface LibraryFilter { query:string; category:string; favoritesOnly:boolean }
export function filterLibrary(entries:LibraryEntry[], f:LibraryFilter):LibraryEntry[]{
  const q=f.query.trim().toLowerCase();
  return entries.filter(e=>{
    if(f.category!=='all'&&e.category!==f.category) return false;
    if(f.favoritesOnly&&!e.favorite) return false;
    if(!q) return true;
    const hay=[e.name,e.category,e.note,e.identityStatus,e.pairingStatus,...e.tags,
      ...e.versions.flatMap(v=>[v.filename,v.originalSha256,v.derivativeSha256??''])].join(' ').toLowerCase();
    return q.split(/\s+/).every(tok=>hay.includes(tok));
  });
}

/* ---------- versions: re-import never silently overwrites ---------- */
export function appendVersion(entry:LibraryEntry, file:{filename:string;originalSha256:string;derivativeSha256?:string|null;sizeBytes:number;format:string;note?:string}):
  {entry:LibraryEntry;duplicateOf:number|null}{
  const dup=entry.versions.find(v=>v.originalSha256===file.originalSha256&&
    (v.derivativeSha256??null)===(file.derivativeSha256??null));
  if(dup) return {entry,duplicateOf:dup.version};
  const n=entry.versions.length+1;
  const v={version:n,filename:file.filename,originalSha256:file.originalSha256,
    derivativeSha256:file.derivativeSha256??null,sizeBytes:file.sizeBytes,format:file.format,
    importedAt:new Date().toISOString(),blobKey:n<=1?entry.id:`${entry.id}@v${n}`,note:file.note??''};
  return {entry:{...entry,versions:[...entry.versions,v],currentVersion:n,updatedAt:new Date().toISOString()},duplicateOf:null};
}

/* ---------- pairing: name similarity => CANDIDATE at most, never VERIFIED ---------- */
export function normalizeAssetName(name:string):string{
  return name.toLowerCase().replace(/\.[^.]+$/,'')
    .replace(/^(m_|f_|tex_|texture_|model_)/,'')
    .replace(/(_tex|_texture|_diffuse|_albedo|_d|_col|_color)$/,'').replace(/[^a-z0-9]/g,'');
}
export function namesLookSimilar(a:string,b:string):boolean{
  const na=normalizeAssetName(a),nb=normalizeAssetName(b);
  if(!na||!nb) return false;
  if(na===nb) return true;
  const [s,l]=na.length<=nb.length?[na,nb]:[nb,na];
  return s.length>=4&&l.startsWith(s);
}
export function suggestPairing(entries:LibraryEntry[],model:LibraryEntry):{textureId:string;status:PairingStatus}|null{
  if(model.category==='texture'||model.pairedTextureId) return null;
  const m=entries.find(e=>e.category==='texture'&&e.id!==model.id&&namesLookSimilar(model.name,e.name));
  return m?{textureId:m.id,status:'CANDIDATE'}:null;
}
/** Only an explicit user action may set VERIFIED. */
export function setPairing(entries:LibraryEntry[],modelId:string,textureId:string|null,status:PairingStatus):LibraryEntry[]{
  return entries.map(e=>e.id===modelId?{...e,pairedTextureId:textureId,
    pairingStatus:textureId===null?'UNKNOWN':status,updatedAt:new Date().toISOString()}:e);
}

/* ---------- naming helper ---------- */
export function suggestName(raw:string,category:Category):string{
  const base=raw.replace(/\.[^.]+$/,'').trim().replace(/[\s_]+/g,'-').replace(/[^A-Za-z0-9\-]/g,'').replace(/-+/g,'-').replace(/^-|-$/g,'');
  const prefix:Record<string,string>={character:'char',weapon:'wpn',armor:'arm',accessory:'acc',texture:'tex',animation:'anim',effect:'fx',environment:'env',unknown:'asset'};
  const b=base||'unnamed';
  return b.toLowerCase().startsWith(prefix[category]+'-')?b:`${prefix[category]}-${b}`;
}

/* ---------- manifest export: MUSE-06-compatible core + muse10 extension ----------
   MUSE-06 (fez-asset-browser) import format, inspected 2026-12-16:
   root {entries:[...]}; entry fields it actually reads: name, type
   (character|weapon|texture|unknown ONLY), source, identityStatus,
   tags, pairedTexture (name), pairingStatus, originalSha256,
   derivativeSha256 (or legacy sha256=derivative), derivedFrom,
   conversionTool, conversionVersion, originalFilename, note, id,
   favorite, versions[], currentVersion, sizeBytes, format,
   pairedTextureId, width, height, partCount, vertexCount,
   triangleCount, sample, sampleKind, createdAt, updatedAt.
   Unknown fields are DROPPED by its normalizeEntry. Therefore:
   - categories armor/accessory/animation/effect/environment map to
     type 'unknown' + tag 'muse10-category:<cat>' (documented gap);
   - dimensions/skeleton/animation/materials/validation have no native
     MUSE-06 fields: summarized into `note` + tags for MUSE-06, and
     carried losslessly in the `muse10` extension block (ignored by
     MUSE-06, read back by MUSE-10). */
export const M06_TYPE:Record<Category,string>={character:'character',weapon:'weapon',texture:'texture',
  armor:'unknown',accessory:'unknown',animation:'unknown',effect:'unknown',environment:'unknown',unknown:'unknown'};

export function statsSummary(e:LibraryEntry):string{
  const s=e.stats; if(!s) return '';
  const parts=[`dims ${s.dimensions.x.toFixed(2)}x${s.dimensions.y.toFixed(2)}x${s.dimensions.z.toFixed(2)}`,
    `${s.triangleCount} tris`,`${s.meshCount} meshes`,
    `materials: ${s.materials.map(m=>m.name).join('/')||'none'}`,
    `textures: ${s.textures.map(t=>`${t.name} ${t.width}x${t.height}`).join('/')||'none'}`,
    `bones: ${s.boneCount}`,`animations: ${s.animations.map(a=>a.name).join('/')||'none'}`];
  if(e.validation) parts.push(`validation ${e.validation.overall} (P${e.validation.pass}/W${e.validation.warning}/F${e.validation.fail})`);
  return `[MUSE-10] ${parts.join('; ')}`;
}

export function exportManifest(entries:LibraryEntry[]){
  const byId=new Map(entries.map(e=>[e.id,e]));
  return {
    format:'fez-asset-browser-catalog', version:1, exportedAt:new Date().toISOString(),
    note:'Exported by MUSE-10 Asset Workflow Studio. Core fields import directly into MUSE-06 Asset Browser. '+
      'originalSha256 = original imported file; derivativeSha256 = processed file; never conflated. '+
      'Pairing VERIFIED only if a human verified it. The muse10 block is a MUSE-10 extension ignored by MUSE-06.',
    muse10:{tool:'MUSE-10 Asset Workflow Studio',version:'0.1.0'},
    entries:entries.map(e=>{
      const cur=e.versions.find(v=>v.version===e.currentVersion)??e.versions[e.versions.length-1];
      const paired=e.pairedTextureId?byId.get(e.pairedTextureId):undefined;
      return {
        id:e.id, name:e.name, type:M06_TYPE[e.category],
        source:'MUSE-10 Asset Workflow Studio export',
        identityStatus:e.identityStatus, favorite:e.favorite,
        tags:[...new Set([...e.tags,`muse10-category:${e.category}`,`origin:${e.origin}`])],
        originalFilename:cur?.filename??null,
        originalSha256:cur?.originalSha256??null,
        derivativeSha256:cur?.derivativeSha256??null,
        derivedFrom:cur?.derivativeSha256?(cur?.filename??null):null,
        conversionTool:cur?.derivativeSha256?'MUSE-10 (GLTFExporter / canvas)':null,
        conversionVersion:cur?.derivativeSha256?'0.1.0':null,
        pairedTexture:paired?paired.name:null, pairedTextureId:e.pairedTextureId,
        pairingStatus:e.pairingStatus,
        // MUSE-06 version records require a derivativeSha256 and its attach
        // flow dedupes by that hash: exporting an original-only version with
        // derivative=original would block attaching the actual file (proven
        // in UI round-trip). So MUSE-06 core carries derivative versions
        // only (renumbered); full history stays in the muse10 block.
        versions:e.versions.filter(v=>v.derivativeSha256).map((v,i)=>({version:i+1,filename:v.filename,
          derivativeSha256:v.derivativeSha256,sizeBytes:v.sizeBytes,format:v.format,
          importedAt:v.importedAt,blobKey:v.blobKey,partCount:e.stats?.meshCount??null,
          vertexCount:e.stats?.vertexCount??null,triangleCount:e.stats?.triangleCount??null,
          width:e.stats?.textures[0]?.width??null,height:e.stats?.textures[0]?.height??null,dxtFormat:null})),
        currentVersion:e.versions.filter(v=>v.derivativeSha256).length, sizeBytes:cur?.sizeBytes??null, format:cur?.format??null,
        width:e.stats?.textures[0]?.width??null, height:e.stats?.textures[0]?.height??null,
        partCount:e.stats?.meshCount??null, vertexCount:e.stats?.vertexCount??null,
        triangleCount:e.stats?.triangleCount??null,
        sample:e.sample, sampleKind:null,
        note:[e.note,e.attribution?`Attribution: ${e.attribution}`:'',statsSummary(e)].filter(Boolean).join('\n'),
        createdAt:e.createdAt, updatedAt:e.updatedAt,
        muse10:{category:e.category,origin:e.origin,attribution:e.attribution??null,stats:e.stats,validation:e.validation,
          versions:e.versions,pairedTextureId:e.pairedTextureId},
      };
    }),
  };
}

/* ---------- manifest import (own format + MUSE-06 catalog/manifest) ---------- */
export interface ImportResult { ok:boolean; errors:string[]; entries:LibraryEntry[] }
export function parseManifest(data:unknown):ImportResult{
  const errors:string[]=[];
  if(typeof data!=='object'||data===null) return {ok:false,errors:['root is not a JSON object'],entries:[]};
  const root=data as Record<string,unknown>;
  if(!Array.isArray(root.entries)) return {ok:false,errors:['missing "entries" array'],entries:[]};
  const entries:LibraryEntry[]=[]; const rawList=root.entries as unknown[];
  rawList.forEach((raw,i)=>{
    if(typeof raw!=='object'||raw===null){errors.push(`entries[${i}]: not an object`);return;}
    const r=raw as Record<string,unknown>;
    if(typeof r.name!=='string'||!r.name.trim()){errors.push(`entries[${i}]: missing non-empty "name"`);return;}
    const ext=(typeof r.muse10==='object'&&r.muse10!==null)?r.muse10 as Record<string,unknown>:null;
    const tags=Array.isArray(r.tags)?r.tags.filter((t):t is string=>typeof t==='string'):[];
    const catTag=tags.find(t=>t.startsWith('muse10-category:'))?.slice('muse10-category:'.length);
    const category:Category=(ext&&typeof ext.category==='string'&&(CATEGORIES as readonly string[]).includes(ext.category))
      ? ext.category as Category
      : (catTag&&(CATEGORIES as readonly string[]).includes(catTag)) ? catTag as Category
      : (typeof r.type==='string'&&(CATEGORIES as readonly string[]).includes(r.type)) ? r.type as Category : 'unknown';
    const hash=(f:string):string|null=>{
      const v=r[f]; if(v===undefined||v===null) return null;
      if(isValidSha256(v)) return (v as string).toLowerCase();
      errors.push(`entries[${i}] "${r.name}": ${f} is not 64 hex chars (dropped)`); return null;
    };
    const originalSha256=hash('originalSha256');
    const derivativeSha256=hash('derivativeSha256')??hash('sha256');
    let pairingStatus:PairingStatus='UNKNOWN';
    if(r.pairingStatus!==undefined){
      if(r.pairingStatus==='VERIFIED'||r.pairingStatus==='CANDIDATE'||r.pairingStatus==='UNKNOWN') pairingStatus=r.pairingStatus;
      else errors.push(`entries[${i}] "${r.name}": invalid pairingStatus (kept UNKNOWN)`);
    }
    // Versions: prefer lossless muse10 block; else reconstruct from core.
    let versions:LibraryEntry['versions']=[];
    if(ext&&Array.isArray(ext.versions)){
      versions=(ext.versions as Record<string,unknown>[]).filter(v=>isValidSha256(v.originalSha256)).map((v,j)=>({
        version:typeof v.version==='number'?v.version:j+1, filename:String(v.filename??r.name),
        originalSha256:(v.originalSha256 as string).toLowerCase(),
        derivativeSha256:isValidSha256(v.derivativeSha256)?(v.derivativeSha256 as string).toLowerCase():null,
        sizeBytes:typeof v.sizeBytes==='number'?v.sizeBytes:0, format:String(v.format??'GLB'),
        importedAt:String(v.importedAt??new Date().toISOString()), blobKey:String(v.blobKey??''),
        note:String(v.note??'')}));
    } else if(originalSha256||derivativeSha256){
      versions=[{version:1,filename:String(r.originalFilename??r.name),
        originalSha256:originalSha256??derivativeSha256!, derivativeSha256:originalSha256?derivativeSha256:null,
        sizeBytes:typeof r.sizeBytes==='number'?r.sizeBytes:0, format:String(r.format??'GLB'),
        importedAt:new Date().toISOString(), blobKey:'', note:'imported from manifest (no file blob)'}];
    }
    entries.push(blankEntry({
      id:typeof r.id==='string'&&r.id?r.id:newId(), name:r.name, category,
      tags:tags.filter(t=>!t.startsWith('muse10-category:')),
      favorite:r.favorite===true,
      identityStatus:(r.identityStatus==='CANDIDATE'||r.identityStatus==='CONFIRMED')?r.identityStatus:'UNKNOWN',
      pairingStatus, pairedTextureId:typeof r.pairedTextureId==='string'?r.pairedTextureId:null,
      versions, currentVersion:versions.length?versions[versions.length-1].version:0,
      stats:(ext?.stats as LibraryEntry['stats'])??null,
      validation:(ext?.validation as LibraryEntry['validation'])??null,
      note:typeof r.note==='string'?r.note.replace(/^\[MUSE-10\].*$/m,'').trim():'',
      sample:r.sample===true,
      origin:(ext?.origin==='external'||ext?.origin==='procedural'||ext?.origin==='user')?ext.origin:(tags.includes('origin:external')?'external':r.sample===true?'procedural':'user'),
      attribution:typeof ext?.attribution==='string'?ext.attribution:undefined,
    }));
  });
  // Resolve pairedTexture by name (manifest style). Declared pairing is a
  // claim: CANDIDATE unless an explicit status was supplied — never auto-VERIFIED.
  rawList.forEach((raw,i)=>{
    if(typeof raw!=='object'||raw===null) return;
    const r=raw as Record<string,unknown>;
    if(typeof r.pairedTexture!=='string'||!r.pairedTexture) return;
    const self=entries.find(e=>e.name===r.name);
    const target=entries.find(e=>e.id===r.pairedTexture||e.name===r.pairedTexture);
    if(self&&target){ self.pairedTextureId=target.id;
      if(r.pairingStatus===undefined&&self.pairingStatus==='UNKNOWN') self.pairingStatus='CANDIDATE'; }
    else if(self) errors.push(`entries[${i}] "${self.name}": pairedTexture "${r.pairedTexture}" not found`);
  });
  const seen=new Set<string>();
  for(const e of entries){ if(seen.has(e.id)) e.id=newId(); seen.add(e.id); }
  return {ok:entries.length>0,errors,entries};
}

/** Merge imported into current by id, then name+originalSha. No silent overwrite of versions. */
export function mergeLibrary(current:LibraryEntry[],incoming:LibraryEntry[]):LibraryEntry[]{
  const result=current.map(e=>({...e,tags:[...e.tags],versions:e.versions.map(v=>({...v}))}));
  for(const inc of incoming){
    const idx=result.findIndex(e=>e.id===inc.id);
    const byName=idx>=0?idx:result.findIndex(e=>e.name===inc.name);
    if(byName>=0){
      const ex=result[byName];
      const mergedVersions=[...ex.versions];
      for(const v of inc.versions)
        if(!mergedVersions.some(x=>x.originalSha256===v.originalSha256&&(x.derivativeSha256??null)===(v.derivativeSha256??null)))
          mergedVersions.push({...v,version:mergedVersions.length+1});
      result[byName]={...inc,id:ex.id,versions:mergedVersions,
        currentVersion:mergedVersions.length?mergedVersions[mergedVersions.length-1].version:0,
        favorite:ex.favorite||inc.favorite};
    } else result.push({...inc,tags:[...inc.tags],versions:inc.versions.map(v=>({...v}))});
  }
  return result;
}
