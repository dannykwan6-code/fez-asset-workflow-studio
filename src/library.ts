import { CATEGORIES, Category, LibraryEntry, ModelStats, PairingStatus, ValidationReport, blankEntry, newId } from './types';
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
/** Hash identity (MUSE-10A round 3): an INVALID SHA-256 must never
 *  establish identity — identical malformed strings ("not-a-hash", "")
 *  are not the same asset. Two comparators, by field kind:
 *  - sameOriginalHash (required identity): BOTH values must be valid
 *    SHA-256; compared case-insensitively only after validation
 *    (manifest parsing normalizes to lowercase, but legacy/hand-edited
 *    stored records may carry uppercase). Invalid/empty/null/missing
 *    never match.
 *  - sameDerivativeHash (optional): both absent (null/undefined) may
 *    match; if either is present — empty string counts as present —
 *    both must be valid SHA-256 and match case-insensitively. Invalid
 *    derivative hashes never establish version equality. */
export const sameOriginalHash=(a:string|null|undefined,b:string|null|undefined)=>
  isValidSha256(a)&&isValidSha256(b)&&a.toLowerCase()===b.toLowerCase();
export const sameDerivativeHash=(a:string|null|undefined,b:string|null|undefined)=>
  (a==null&&b==null)||(isValidSha256(a)&&isValidSha256(b)&&a.toLowerCase()===b.toLowerCase());
/** Allocated blobKey must not collide with a key another version of this
 *  entry already records (stale/manifest-supplied keys included), or the
 *  new blob would overwrite that version's file. */
function uniqueBlobKey(entry:LibraryEntry,n:number):string{
  const used=new Set(entry.versions.map(v=>v.blobKey).filter(Boolean));
  let key=n<=1?entry.id:`${entry.id}@v${n}`;
  for(let i=2;used.has(key);i++) key=`${n<=1?entry.id:`${entry.id}@v${n}`}#${i}`;
  return key;
}
export function appendVersion(entry:LibraryEntry, file:{filename:string;originalSha256:string;derivativeSha256?:string|null;sizeBytes:number;format:string;note?:string}):
  {entry:LibraryEntry;duplicateOf:number|null}{
  const dup=entry.versions.find(v=>sameOriginalHash(v.originalSha256,file.originalSha256)&&
    sameDerivativeHash(v.derivativeSha256,file.derivativeSha256));
  if(dup) return {entry,duplicateOf:dup.version};
  const n=entry.versions.length+1;
  const v={version:n,filename:file.filename,originalSha256:file.originalSha256,
    derivativeSha256:file.derivativeSha256??null,sizeBytes:file.sizeBytes,format:file.format,
    importedAt:new Date().toISOString(),blobKey:uniqueBlobKey(entry,n),note:file.note??''};
  return {entry:{...entry,versions:[...entry.versions,v],currentVersion:n,updatedAt:new Date().toISOString()},duplicateOf:null};
}

/* ---------- re-import semantics (MUSE-10A, documented rule) ----------
   Identity of an asset is its ORIGINAL SHA-256, never its filename:
   - incoming file whose original SHA matches any version of an existing
     entry => that entry is reused. If the exact (original, derivative)
     pair already exists it is a duplicate: no new entry, no new version.
     Otherwise the version is appended to the existing entry.
   - same filename with a different original SHA => a separate entry;
     unrelated assets are never silently merged or overwritten.
   - an invalid/empty/missing original SHA never establishes identity:
     identical malformed hashes do NOT match, so such an incoming asset
     becomes a separate entry (no crash, provenance preserved).
   - on a match, existing user metadata wins (name, category unless
     'unknown', tags unioned, favorite, pairing, attribution, origin);
     incoming attribution only fills a blank. Stats/validation refresh
     from the newly parsed file when present. */
export interface UpsertResult { entries:LibraryEntry[]; entry:LibraryEntry;
  action:'created'|'duplicate'|'version-appended' }
export function upsertImportedEntry(entries:LibraryEntry[],incoming:LibraryEntry):UpsertResult{
  const incVersion=incoming.versions[incoming.versions.length-1];
  const idx=incVersion?entries.findIndex(e=>e.versions.some(v=>sameOriginalHash(v.originalSha256,incVersion.originalSha256))):-1;
  if(idx<0) return {entries:[...entries,incoming],entry:incoming,action:'created'};
  const existing=entries[idx];
  const appended=incVersion?appendVersion(existing,{filename:incVersion.filename,
    originalSha256:incVersion.originalSha256,derivativeSha256:incVersion.derivativeSha256,
    sizeBytes:incVersion.sizeBytes,format:incVersion.format,note:incVersion.note})
    :{entry:existing,duplicateOf:null};
  const merged:LibraryEntry={...appended.entry,
    category:existing.category!=='unknown'?existing.category:incoming.category,
    tags:[...new Set([...existing.tags,...incoming.tags])],
    attribution:existing.attribution??incoming.attribution,
    stats:incoming.stats??existing.stats,
    validation:incoming.validation??existing.validation,
    updatedAt:new Date().toISOString()};
  const next=entries.map((e,i)=>i===idx?merged:e);
  return {entries:next,entry:merged,
    action:appended.duplicateOf!==null?'duplicate':'version-appended'};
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
     MUSE-06, read back by MUSE-10).

   MUSE-06 current-version rule (MUSE-10A): MUSE-06 version records
   require a derivativeSha256 and its attach flow dedupes by that hash,
   so the MUSE-06 core carries DERIVATIVE versions only, renumbered
   1..N in version order. `currentVersion` represents the
   highest-numbered derivative-bearing version (renumbered index N),
   and originalFilename / originalSha256 / derivativeSha256 /
   derivedFrom / sizeBytes / format are ALL derived from that same
   selected version record — never mixed with a later original-only
   version. With no derivative version, currentVersion is 0, versions
   is [], and the top-level fields describe the entry's current
   original version. The complete original+derivative history and the
   entry's own currentVersion live in the muse10 extension. */
export const M06_TYPE:Record<Category,string>={character:'character',weapon:'weapon',texture:'texture',
  armor:'unknown',accessory:'unknown',animation:'unknown',effect:'unknown',environment:'unknown',unknown:'unknown'};

export function statsSummary(e:LibraryEntry):string{
  const s=e.stats; if(!s||!s.dimensions||!Array.isArray(s.materials)||!Array.isArray(s.textures)||!Array.isArray(s.animations)) return '';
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
      const derivatives=e.versions.filter(v=>v.derivativeSha256);
      const selected=derivatives[derivatives.length-1]
        ??e.versions.find(v=>v.version===e.currentVersion)??e.versions[e.versions.length-1];
      const paired=e.pairedTextureId?byId.get(e.pairedTextureId):undefined;
      return {
        id:e.id, name:e.name, type:M06_TYPE[e.category],
        source:'MUSE-10 Asset Workflow Studio export',
        identityStatus:e.identityStatus, favorite:e.favorite,
        tags:[...new Set([...e.tags,`muse10-category:${e.category}`,`origin:${e.origin}`])],
        originalFilename:selected?.filename??null,
        originalSha256:selected?.originalSha256??null,
        derivativeSha256:selected?.derivativeSha256??null,
        derivedFrom:selected?.derivativeSha256?(selected?.filename??null):null,
        conversionTool:selected?.derivativeSha256?'MUSE-10 (GLTFExporter / canvas)':null,
        conversionVersion:selected?.derivativeSha256?'0.1.0':null,
        pairedTexture:paired?paired.name:null, pairedTextureId:e.pairedTextureId,
        pairingStatus:e.pairingStatus,
        versions:derivatives.map((v,i)=>({version:i+1,filename:v.filename,
          derivativeSha256:v.derivativeSha256,sizeBytes:v.sizeBytes,format:v.format,
          importedAt:v.importedAt,blobKey:v.blobKey,partCount:e.stats?.meshCount??null,
          vertexCount:e.stats?.vertexCount??null,triangleCount:e.stats?.triangleCount??null,
          width:e.stats?.textures[0]?.width??null,height:e.stats?.textures[0]?.height??null,dxtFormat:null})),
        currentVersion:derivatives.length, sizeBytes:selected?.sizeBytes??null, format:selected?.format??null,
        width:e.stats?.textures[0]?.width??null, height:e.stats?.textures[0]?.height??null,
        partCount:e.stats?.meshCount??null, vertexCount:e.stats?.vertexCount??null,
        triangleCount:e.stats?.triangleCount??null,
        sample:e.sample, sampleKind:null,
        note:[e.note,e.attribution?`Attribution: ${e.attribution}`:'',statsSummary(e)].filter(Boolean).join('\n'),
        createdAt:e.createdAt, updatedAt:e.updatedAt,
        muse10:{...(e.extension??{}),category:e.category,origin:e.origin,attribution:e.attribution??null,
          stats:e.stats,validation:e.validation,versions:e.versions,currentVersion:e.currentVersion,
          pairedTextureId:e.pairedTextureId},
      };
    }),
  };
}

/* ---------- manifest import (own format + MUSE-06 catalog/manifest) ----------
   Deep runtime validation (MUSE-10A): external JSON is never trusted via
   TypeScript casts. Every nested field the importer consumes is checked;
   a malformed entry is skipped, a malformed nested field/version is
   dropped, and each problem is reported as an actionable per-entry error
   (`entries[i] "name": field reason`). Good entries in the same file
   still import. Unknown muse10 extension fields are preserved. */
export interface ImportResult { ok:boolean; errors:string[]; entries:LibraryEntry[] }

type Rec=Record<string,unknown>;
const isRecord=(v:unknown):v is Rec=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const isFiniteNum=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const isNonNegNum=(v:unknown):v is number=>isFiniteNum(v)&&v>=0;
const isNonNegInt=(v:unknown):v is number=>isNonNegNum(v)&&Number.isInteger(v);
const isStr=(v:unknown):v is string=>typeof v==='string';
const KNOWN_EXT_KEYS=new Set(['category','origin','attribution','stats','validation','versions','currentVersion','pairedTextureId']);

function validateStats(raw:unknown,err:(m:string)=>void):ModelStats|null{
  if(raw===undefined||raw===null) return null;
  if(!isRecord(raw)){err('muse10.stats is not an object (dropped)');return null;}
  const bad=(f:string)=>{err(`muse10.stats.${f} is malformed (stats dropped)`);return null;};
  if(!isStr(raw.fileName)) return bad('fileName');
  if(!isStr(raw.format)) return bad('format');
  if(!isNonNegNum(raw.fileSizeBytes)) return bad('fileSizeBytes');
  if(typeof raw.valid!=='boolean') return bad('valid');
  if(raw.parseError!==undefined&&raw.parseError!==null&&!isStr(raw.parseError)) return bad('parseError');
  const vec=(v:unknown)=>isRecord(v)&&isFiniteNum(v.x)&&isFiniteNum(v.y)&&isFiniteNum(v.z)
    ?{x:v.x,y:v.y,z:v.z}:null;
  const dimensions=vec(raw.dimensions); if(!dimensions) return bad('dimensions');
  const center=vec(raw.center); if(!center) return bad('center');
  for(const f of ['meshCount','vertexCount','triangleCount','boneCount'] as const)
    if(!isNonNegInt(raw[f])) return bad(f);
  if(!Array.isArray(raw.meshes)||!raw.meshes.every(m=>isRecord(m)&&isStr(m.name)
    &&isNonNegInt(m.vertices)&&isNonNegInt(m.triangles)&&typeof m.hasNormals==='boolean'
    &&typeof m.hasUVs==='boolean'&&isNonNegInt(m.degenerateTriangles)
    &&(m.skinned===undefined||typeof m.skinned==='boolean'))) return bad('meshes');
  if(!Array.isArray(raw.materials)||!raw.materials.every(m=>isRecord(m)&&isStr(m.name)
    &&isStr(m.type)&&typeof m.hasMap==='boolean'
    &&(m.transparent===undefined||typeof m.transparent==='boolean')
    &&(m.side===undefined||isStr(m.side)))) return bad('materials');
  if(!Array.isArray(raw.textures)||!raw.textures.every(t=>isRecord(t)&&isStr(t.name)
    &&isNonNegNum(t.width)&&isNonNegNum(t.height)
    &&(t.format===undefined||isStr(t.format))
    &&(t.embedded===undefined||typeof t.embedded==='boolean')
    &&(t.missing===undefined||typeof t.missing==='boolean'))) return bad('textures');
  if(!Array.isArray(raw.boneNames)||!raw.boneNames.every(isStr)) return bad('boneNames');
  if(!Array.isArray(raw.animations)||!raw.animations.every(a=>isRecord(a)&&isStr(a.name)
    &&isNonNegNum(a.duration)&&isNonNegInt(a.tracks))) return bad('animations');
  if(!Array.isArray(raw.missingExternalRefs)||!raw.missingExternalRefs.every(isStr)) return bad('missingExternalRefs');
  if(raw.upAxisSuspect!==undefined&&typeof raw.upAxisSuspect!=='boolean') return bad('upAxisSuspect');
  return {fileName:raw.fileName,format:raw.format,fileSizeBytes:raw.fileSizeBytes,valid:raw.valid,
    parseError:(raw.parseError as string|null|undefined)??null,dimensions,center,
    meshCount:raw.meshCount as number,vertexCount:raw.vertexCount as number,
    triangleCount:raw.triangleCount as number,
    meshes:(raw.meshes as Rec[]).map(m=>({name:m.name as string,vertices:m.vertices as number,
      triangles:m.triangles as number,hasNormals:m.hasNormals as boolean,hasUVs:m.hasUVs as boolean,
      degenerateTriangles:m.degenerateTriangles as number,
      ...(m.skinned!==undefined?{skinned:m.skinned as boolean}:{})})),
    materials:(raw.materials as Rec[]).map(m=>({name:m.name as string,type:m.type as string,
      hasMap:m.hasMap as boolean,
      ...(m.transparent!==undefined?{transparent:m.transparent as boolean}:{}),
      ...(m.side!==undefined?{side:m.side as string}:{})})),
    textures:(raw.textures as Rec[]).map(t=>({name:t.name as string,width:t.width as number,
      height:t.height as number,
      ...(t.format!==undefined?{format:t.format as string}:{}),
      ...(t.embedded!==undefined?{embedded:t.embedded as boolean}:{}),
      ...(t.missing!==undefined?{missing:t.missing as boolean}:{})})),
    boneCount:raw.boneCount as number,boneNames:[...(raw.boneNames as string[])],
    animations:(raw.animations as Rec[]).map(a=>({name:a.name as string,
      duration:a.duration as number,tracks:a.tracks as number})),
    missingExternalRefs:[...(raw.missingExternalRefs as string[])],
    ...(raw.upAxisSuspect!==undefined?{upAxisSuspect:raw.upAxisSuspect as boolean}:{})};
}

function validateValidation(raw:unknown,err:(m:string)=>void):ValidationReport|null{
  if(raw===undefined||raw===null) return null;
  if(!isRecord(raw)){err('muse10.validation is not an object (dropped)');return null;}
  const statuses=['PASS','WARNING','FAIL'];
  if(!Array.isArray(raw.checks)||!raw.checks.every(c=>isRecord(c)&&isStr(c.id)&&isStr(c.label)
    &&isStr(c.detail)&&statuses.includes(c.status as string))){
    err('muse10.validation.checks is malformed (validation dropped)');return null;}
  const checks=(raw.checks as Rec[]).map(c=>({id:c.id as string,label:c.label as string,
    status:c.status as ValidationReport['overall'],detail:c.detail as string}));
  const pass=checks.filter(c=>c.status==='PASS').length;
  const warning=checks.filter(c=>c.status==='WARNING').length;
  const fail=checks.filter(c=>c.status==='FAIL').length;
  const overall=fail?'FAIL':warning?'WARNING':'PASS';
  if(raw.pass!==pass||raw.warning!==warning||raw.fail!==fail||raw.overall!==overall)
    err('muse10.validation counts/overall inconsistent with checks (recomputed)');
  return {checks,pass,warning,fail,overall};
}

function validateVersions(raw:unknown,fallbackName:string,err:(m:string)=>void):LibraryEntry['versions']{
  if(!Array.isArray(raw)){err('muse10.versions is not an array (versions dropped)');return [];}
  const out:LibraryEntry['versions']=[];
  raw.forEach((v,j)=>{
    const at=`muse10.versions[${j}]`;
    if(!isRecord(v)){err(`${at} is not an object (version skipped)`);return;}
    if(!isValidSha256(v.originalSha256)){err(`${at}.originalSha256 is not 64 hex chars (version skipped)`);return;}
    if(v.derivativeSha256!==undefined&&v.derivativeSha256!==null&&!isValidSha256(v.derivativeSha256)){
      err(`${at}.derivativeSha256 is not 64 hex chars (version skipped)`);return;}
    if(!isNonNegNum(v.sizeBytes)){err(`${at}.sizeBytes is not a non-negative number (version skipped)`);return;}
    if(v.version!==undefined&&!(isNonNegInt(v.version)&&v.version>=1)){
      err(`${at}.version is not a positive integer (version skipped)`);return;}
    for(const f of ['filename','format','importedAt','blobKey','note'] as const)
      if(v[f]!==undefined&&!isStr(v[f])){err(`${at}.${f} is not a string (version skipped)`);return;}
    const rec={version:isNonNegInt(v.version)?v.version:j+1,
      filename:isStr(v.filename)&&v.filename?v.filename:fallbackName,
      originalSha256:(v.originalSha256 as string).toLowerCase(),
      derivativeSha256:isValidSha256(v.derivativeSha256)?(v.derivativeSha256 as string).toLowerCase():null,
      sizeBytes:v.sizeBytes,format:isStr(v.format)&&v.format?v.format:'GLB',
      importedAt:isStr(v.importedAt)?v.importedAt:new Date().toISOString(),
      blobKey:isStr(v.blobKey)?v.blobKey:'',note:isStr(v.note)?v.note:''};
    if(out.some(x=>x.originalSha256===rec.originalSha256&&x.derivativeSha256===rec.derivativeSha256)){
      err(`${at} duplicates an earlier version (same original+derivative SHA, skipped)`);return;}
    out.push(rec);
  });
  // Deterministic numbering: keep manifest order, renumber 1..N.
  return out.map((v,i)=>({...v,version:i+1}));
}

export function parseManifest(data:unknown):ImportResult{
  const errors:string[]=[];
  if(!isRecord(data)) return {ok:false,errors:['root is not a JSON object'],entries:[]};
  if(!Array.isArray(data.entries)) return {ok:false,errors:['missing "entries" array'],entries:[]};
  const entries:LibraryEntry[]=[]; const rawList=data.entries as unknown[];
  rawList.forEach((raw,i)=>{
    if(!isRecord(raw)){errors.push(`entries[${i}]: not an object (entry skipped)`);return;}
    const r=raw;
    if(!isStr(r.name)||!r.name.trim()){errors.push(`entries[${i}]: missing non-empty "name" (entry skipped)`);return;}
    const name=r.name;
    const err=(m:string)=>errors.push(`entries[${i}] "${name}": ${m}`);
    let ext:Rec|null=null;
    if(r.muse10!==undefined&&r.muse10!==null){
      if(isRecord(r.muse10)) ext=r.muse10;
      else err('muse10 is not an object (extension ignored)');
    }
    let tags:string[]=[];
    if(r.tags!==undefined){
      if(Array.isArray(r.tags)){
        tags=r.tags.filter(isStr);
        if(tags.length!==r.tags.length) err('tags contains non-string items (dropped)');
      } else err('tags is not an array (ignored)');
    }
    const catTag=tags.find(t=>t.startsWith('muse10-category:'))?.slice('muse10-category:'.length);
    let category:Category='unknown';
    if(ext&&ext.category!==undefined){
      if(isStr(ext.category)&&(CATEGORIES as readonly string[]).includes(ext.category)) category=ext.category as Category;
      else err(`muse10.category ${JSON.stringify(ext.category)} is not a known category (kept unknown)`);
    } else if(catTag&&(CATEGORIES as readonly string[]).includes(catTag)) category=catTag as Category;
    else if(isStr(r.type)&&(CATEGORIES as readonly string[]).includes(r.type)) category=r.type as Category;
    const hash=(f:string):string|null=>{
      const v=r[f]; if(v===undefined||v===null) return null;
      if(isValidSha256(v)) return v.toLowerCase();
      err(`${f} is not 64 hex chars (dropped)`); return null;
    };
    const originalSha256=hash('originalSha256');
    const derivativeSha256=hash('derivativeSha256')??hash('sha256');
    let pairingStatus:PairingStatus='UNKNOWN';
    if(r.pairingStatus!==undefined){
      if(r.pairingStatus==='VERIFIED'||r.pairingStatus==='CANDIDATE'||r.pairingStatus==='UNKNOWN') pairingStatus=r.pairingStatus;
      else err('invalid pairingStatus (kept UNKNOWN)');
    }
    if(r.favorite!==undefined&&typeof r.favorite!=='boolean') err('favorite is not a boolean (kept false)');
    if(r.sample!==undefined&&typeof r.sample!=='boolean') err('sample is not a boolean (kept false)');
    if(r.identityStatus!==undefined&&!['UNKNOWN','CANDIDATE','CONFIRMED'].includes(r.identityStatus as string))
      err('invalid identityStatus (kept UNKNOWN)');
    if(r.pairedTextureId!==undefined&&r.pairedTextureId!==null&&!isStr(r.pairedTextureId))
      err('pairedTextureId is not a string (dropped)');
    if(r.note!==undefined&&!isStr(r.note)) err('note is not a string (ignored)');
    if(r.versions!==undefined&&!Array.isArray(r.versions))
      err('versions is not an array (core versions ignored)');
    // Versions: prefer lossless muse10 block; else reconstruct from core.
    let versions:LibraryEntry['versions']=[];
    if(ext&&ext.versions!==undefined) versions=validateVersions(ext.versions,name,err);
    else if(originalSha256||derivativeSha256){
      if(r.sizeBytes!==undefined&&!isNonNegNum(r.sizeBytes)) err('sizeBytes is not a non-negative number (kept 0)');
      versions=[{version:1,filename:isStr(r.originalFilename)&&r.originalFilename?r.originalFilename:name,
        originalSha256:originalSha256??derivativeSha256!, derivativeSha256:originalSha256?derivativeSha256:null,
        sizeBytes:isNonNegNum(r.sizeBytes)?r.sizeBytes:0, format:isStr(r.format)&&r.format?r.format:'GLB',
        importedAt:new Date().toISOString(), blobKey:'', note:'imported from manifest (no file blob)'}];
    }
    let currentVersion=versions.length?versions[versions.length-1].version:0;
    if(ext&&ext.currentVersion!==undefined){
      if(isNonNegInt(ext.currentVersion)&&versions.some(v=>v.version===ext.currentVersion))
        currentVersion=ext.currentVersion;
      else if(versions.length) err('muse10.currentVersion does not match any version (kept latest)');
    }
    let origin:LibraryEntry['origin']=tags.includes('origin:external')?'external':r.sample===true?'procedural':'user';
    if(ext&&ext.origin!==undefined){
      if(ext.origin==='external'||ext.origin==='procedural'||ext.origin==='user') origin=ext.origin;
      else err('muse10.origin is invalid (kept inferred origin)');
    }
    if(ext&&ext.attribution!==undefined&&ext.attribution!==null&&!isStr(ext.attribution))
      err('muse10.attribution is not a string (dropped)');
    const extension:Record<string,unknown>={};
    if(ext) for(const [k,v] of Object.entries(ext)) if(!KNOWN_EXT_KEYS.has(k)) extension[k]=v;
    entries.push(blankEntry({
      id:isStr(r.id)&&r.id?r.id:newId(), name, category,
      tags:tags.filter(t=>!t.startsWith('muse10-category:')),
      favorite:r.favorite===true,
      identityStatus:(r.identityStatus==='CANDIDATE'||r.identityStatus==='CONFIRMED')?r.identityStatus:'UNKNOWN',
      pairingStatus, pairedTextureId:isStr(r.pairedTextureId)?r.pairedTextureId:null,
      versions, currentVersion,
      stats:ext?validateStats(ext.stats,err):null,
      validation:ext?validateValidation(ext.validation,err):null,
      note:isStr(r.note)?r.note.replace(/^\[MUSE-10\].*$/m,'').trim():'',
      sample:r.sample===true,
      origin,
      attribution:ext&&isStr(ext.attribution)?ext.attribution:undefined,
      extension,
    }));
  });
  // Resolve pairedTexture by name (manifest style). Declared pairing is a
  // claim: CANDIDATE unless an explicit status was supplied — never auto-VERIFIED.
  rawList.forEach((raw,i)=>{
    if(!isRecord(raw)) return;
    const r=raw;
    if(!isStr(r.pairedTexture)||!r.pairedTexture) return;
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

/** Merge imported manifest entries into the current library (MUSE-10A rule):
 *  identity is a VALID original SHA-256 (any version) or an id whose valid
 *  original-SHA sets do not conflict. Invalid hashes establish neither
 *  identity nor conflict; a shared id alone may still merge (id identity),
 *  but invalid-hash versions are never deduped as exact duplicates. Name alone NEVER matches — same filename with a
 *  different SHA stays a separate entry. On a match, version history is
 *  unioned with exact (original, derivative) duplicates removed, existing
 *  user metadata/provenance wins and incoming fills blanks; currentVersion
 *  moves only when new versions were appended. */
export function mergeLibrary(current:LibraryEntry[],incoming:LibraryEntry[]):LibraryEntry[]{
  const result=current.map(e=>({...e,tags:[...e.tags],versions:e.versions.map(v=>({...v}))}));
  const originalShas=(e:LibraryEntry)=>new Set(e.versions.map(v=>v.originalSha256)
    .filter(isValidSha256).map(h=>h.toLowerCase())); // invalid hashes never establish identity
  const idMap=new Map<string,string>(); // incoming id -> final id
  for(const inc of incoming){
    const incShas=originalShas(inc);
    let idx=result.findIndex(e=>e.versions.some(v=>isValidSha256(v.originalSha256)&&incShas.has(v.originalSha256.toLowerCase())));
    if(idx<0){
      const byId=result.findIndex(e=>e.id===inc.id);
      if(byId>=0){
        const exShas=originalShas(result[byId]);
        const conflict=incShas.size>0&&exShas.size>0&&![...incShas].some(s=>exShas.has(s));
        if(!conflict) idx=byId; // same id, no conflicting identity: same asset
      }
    }
    if(idx>=0){
      const ex=result[idx];
      const mergedVersions=[...ex.versions];
      let appended=false;
      for(const v of inc.versions)
        if(!mergedVersions.some(x=>sameOriginalHash(x.originalSha256,v.originalSha256)&&sameDerivativeHash(x.derivativeSha256,v.derivativeSha256))){
          mergedVersions.push({...v,version:mergedVersions.length+1}); appended=true;
        }
      result[idx]={...ex,
        category:ex.category!=='unknown'?ex.category:inc.category,
        tags:[...new Set([...ex.tags,...inc.tags])],
        favorite:ex.favorite||inc.favorite,
        attribution:ex.attribution??inc.attribution,
        note:ex.note||inc.note,
        pairingStatus:ex.pairedTextureId?ex.pairingStatus:inc.pairingStatus,
        pairedTextureId:ex.pairedTextureId??inc.pairedTextureId,
        stats:inc.stats??ex.stats, validation:inc.validation??ex.validation,
        extension:{...(inc.extension??{}),...(ex.extension??{})},
        versions:mergedVersions,
        currentVersion:appended?mergedVersions[mergedVersions.length-1].version:ex.currentVersion,
        updatedAt:new Date().toISOString()};
      idMap.set(inc.id,ex.id);
    } else {
      const copy={...inc,tags:[...inc.tags],versions:inc.versions.map(v=>({...v}))};
      if(result.some(e=>e.id===copy.id)) copy.id=newId(); // id reused by a different asset
      result.push(copy);
      idMap.set(inc.id,copy.id);
    }
  }
  // Remap pairing references that pointed at incoming ids.
  for(const e of result)
    if(e.pairedTextureId&&idMap.has(e.pairedTextureId)) e.pairedTextureId=idMap.get(e.pairedTextureId)!;
  return result;
}
