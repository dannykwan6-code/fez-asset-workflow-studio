import { describe,it,expect } from 'vitest';
import { validateModel, isPowerOfTwo } from '../src/validation';
import { THRESHOLDS } from '../src/config';
import type { ModelStats } from '../src/types';
import { blankEntry } from '../src/types';
import { appendVersion, suggestPairing, exportManifest, parseManifest, mergeLibrary, filterLibrary, suggestName } from '../src/library';
import { resizedDims, runBatch } from '../src/prepare';
import { sha256Hex, isValidSha256 } from '../src/sha';

const SHA_A='a'.repeat(64), SHA_B='b'.repeat(64);
function stats(p:Partial<ModelStats>={}):ModelStats{
  return {fileName:'m.glb',format:'GLB',fileSizeBytes:1000,valid:true,parseError:null,
    dimensions:{x:1,y:2,z:1},center:{x:0,y:1,z:0},meshCount:1,vertexCount:24,triangleCount:12,
    meshes:[{name:'m',vertices:24,triangles:12,hasNormals:true,hasUVs:true,degenerateTriangles:0}],
    materials:[{name:'mat',type:'MeshStandardMaterial',hasMap:true}],
    textures:[{name:'t',width:256,height:256}],boneCount:3,boneNames:['hips','spine','head'],
    animations:[{name:'idle',duration:1,tracks:2}],missingExternalRefs:[],...p};
}
const check=(s:ModelStats,id:string)=>validateModel(s).checks.find(c=>c.id===id)!.status;

describe('validation boundaries (both sides)',()=>{
  it('healthy model passes all',()=>{ const r=validateModel(stats()); expect(r.overall).toBe('PASS'); expect(r.fail).toBe(0); });
  it('invalid file FAILs and short-circuits',()=>{ expect(validateModel(stats({valid:false,parseError:'bad magic'})).overall).toBe('FAIL'); });
  it('triangles: at warn=PASS, warn+1=WARNING, at fail=WARNING, fail+1=FAIL',()=>{
    expect(check(stats({triangleCount:THRESHOLDS.trianglesWarn}),'polygons')).toBe('PASS');
    expect(check(stats({triangleCount:THRESHOLDS.trianglesWarn+1}),'polygons')).toBe('WARNING');
    expect(check(stats({triangleCount:THRESHOLDS.trianglesFail}),'polygons')).toBe('WARNING');
    expect(check(stats({triangleCount:THRESHOLDS.trianglesFail+1}),'polygons')).toBe('FAIL'); });
  it('texture dims: 2048 PASS, 2049..4096 WARNING, 4097 FAIL, NPOT WARNING',()=>{
    const t=(w:number,h=w)=>stats({textures:[{name:'t',width:w,height:h}]});
    expect(check(t(2048),'texture-dims')).toBe('PASS');
    expect(check(t(4096),'texture-dims')).toBe('WARNING');
    expect(check(t(4097),'texture-dims')).toBe('FAIL');
    expect(check(t(300,180),'texture-dims')).toBe('WARNING');
    expect(isPowerOfTwo(256)).toBe(true); expect(isPowerOfTwo(300)).toBe(false); });
  it('scale: 100 PASS, 101 WARNING, 1000 WARNING, 1001 FAIL, 0 FAIL, tiny WARNING',()=>{
    const d=(x:number)=>stats({dimensions:{x,y:1,z:1}});
    expect(check(d(100),'scale')).toBe('PASS'); expect(check(d(101),'scale')).toBe('WARNING');
    expect(check(d(1000),'scale')).toBe('WARNING'); expect(check(d(1001),'scale')).toBe('FAIL');
    expect(check(stats({dimensions:{x:0,y:0,z:0}}),'scale')).toBe('FAIL');
    expect(check(stats({dimensions:{x:0.001,y:0.001,z:0.001}}),'scale')).toBe('WARNING'); });
  it('file size boundaries',()=>{
    expect(check(stats({fileSizeBytes:THRESHOLDS.fileSizeWarnBytes}),'file-size')).toBe('PASS');
    expect(check(stats({fileSizeBytes:THRESHOLDS.fileSizeWarnBytes+1}),'file-size')).toBe('WARNING');
    expect(check(stats({fileSizeBytes:THRESHOLDS.fileSizeFailBytes+1}),'file-size')).toBe('FAIL'); });
  it('missing texture / external ref FAILs; missing UVs WARNING; empty mesh FAIL',()=>{
    expect(check(stats({missingExternalRefs:['gone.png']}),'missing-textures')).toBe('FAIL');
    expect(check(stats({meshes:[{name:'m',vertices:3,triangles:1,hasNormals:true,hasUVs:false,degenerateTriangles:0}]}),'mesh-integrity')).toBe('WARNING');
    expect(check(stats({meshCount:0,meshes:[]}),'mesh-integrity')).toBe('FAIL'); });
  it('no skeleton/animation: WARNING by default, FAIL when expected',()=>{
    const s=stats({boneCount:0,boneNames:[],animations:[]});
    expect(check(s,'skeleton')).toBe('WARNING');
    expect(validateModel(s,undefined,{expectSkeleton:true}).checks.find(c=>c.id==='skeleton')!.status).toBe('FAIL');
    expect(validateModel(s,undefined,{expectAnimation:true}).checks.find(c=>c.id==='animation')!.status).toBe('FAIL'); });
  it('degenerate ratio boundaries',()=>{
    const s=(degen:number)=>stats({triangleCount:1000,meshes:[{name:'m',vertices:3000,triangles:1000,hasNormals:true,hasUVs:true,degenerateTriangles:degen}]});
    expect(check(s(1),'mesh-integrity')).toBe('PASS');
    expect(check(s(2),'mesh-integrity')).toBe('WARNING');
    expect(check(s(51),'mesh-integrity')).toBe('FAIL'); });
});

describe('library: versions, pairing, search',()=>{
  it('re-import appends version, retains old SHA, duplicate deduped',()=>{
    let e=blankEntry({name:'sword',category:'weapon'});
    e=appendVersion(e,{filename:'a.glb',originalSha256:SHA_A,sizeBytes:1,format:'GLB'}).entry;
    const dup=appendVersion(e,{filename:'a.glb',originalSha256:SHA_A,sizeBytes:1,format:'GLB'});
    expect(dup.duplicateOf).toBe(1); expect(dup.entry.versions).toHaveLength(1);
    e=appendVersion(e,{filename:'a2.glb',originalSha256:SHA_B,sizeBytes:2,format:'GLB'}).entry;
    expect(e.versions.map(v=>v.originalSha256)).toEqual([SHA_A,SHA_B]);
    expect(e.currentVersion).toBe(2); });
  it('processed version keeps original SHA separate from derivative SHA',()=>{
    let e=blankEntry({name:'x'});
    e=appendVersion(e,{filename:'x.glb',originalSha256:SHA_A,sizeBytes:1,format:'GLB'}).entry;
    e=appendVersion(e,{filename:'x-prepared.glb',originalSha256:SHA_A,derivativeSha256:SHA_B,sizeBytes:2,format:'GLB'}).entry;
    expect(e.versions[1].originalSha256).toBe(SHA_A);
    expect(e.versions[1].derivativeSha256).toBe(SHA_B); });
  it('name-similarity pairing is CANDIDATE, never VERIFIED (negative control)',()=>{
    const model=blankEntry({name:'hero_sword',category:'weapon'});
    const tex=blankEntry({name:'hero_sword_tex',category:'texture'});
    const s=suggestPairing([model,tex],model);
    expect(s?.textureId).toBe(tex.id); expect(s?.status).toBe('CANDIDATE'); });
  it('search/filter/favorite/category',()=>{
    const a=blankEntry({name:'alpha',category:'weapon',favorite:true,tags:['rare']});
    const b=blankEntry({name:'beta',category:'armor'});
    expect(filterLibrary([a,b],{query:'rare',category:'all',favoritesOnly:false})).toEqual([a]);
    expect(filterLibrary([a,b],{query:'',category:'armor',favoritesOnly:false})).toEqual([b]);
    expect(filterLibrary([a,b],{query:'',category:'all',favoritesOnly:true})).toEqual([a]); });
  it('suggestName prefixes by category, idempotent',()=>{
    expect(suggestName('My Sword.glb','weapon')).toBe('wpn-My-Sword');
    expect(suggestName('wpn-My-Sword','weapon')).toBe('wpn-My-Sword'); });
});

describe('manifest export/import round-trip + negative controls',()=>{
  function fixture(){
    let model=blankEntry({name:'External Fox',category:'character',origin:'external',
      attribution:'Fox CC0/CC-BY test',tags:['external'],stats:stats(),validation:validateModel(stats())});
    model=appendVersion(model,{filename:'Fox.glb',originalSha256:SHA_A,sizeBytes:162852,format:'GLB'}).entry;
    let tex=blankEntry({name:'Avocado_baseColor',category:'texture',origin:'external',attribution:'CC0 test'});
    tex=appendVersion(tex,{filename:'Avocado_baseColor.png',originalSha256:SHA_B,sizeBytes:99,format:'PNG'}).entry;
    let armor=blankEntry({name:'plate',category:'armor'});
    armor=appendVersion(armor,{filename:'plate.glb',originalSha256:'c'.repeat(64),sizeBytes:5,format:'GLB'}).entry;
    model.pairedTextureId=tex.id; model.pairingStatus='CANDIDATE';
    return [model,tex,armor];
  }
  it('export carries MUSE-06 core + muse10 extension; armor maps to unknown+tag',()=>{
    const m=exportManifest(fixture()) as any;
    expect(m.format).toBe('fez-asset-browser-catalog');
    expect(m.entries[0].type).toBe('character');
    expect(m.entries[0].originalSha256).toBe(SHA_A);
    expect(m.entries[0].pairedTexture).toBe('Avocado_baseColor');
    expect(m.entries[0].tags).toContain('origin:external');
    expect(m.entries[0].note).toContain('Attribution:');
    expect(m.entries[0].note).toContain('[MUSE-10]');
    expect(m.entries[2].type).toBe('unknown');
    expect(m.entries[2].tags).toContain('muse10-category:armor');
    expect(m.entries[0].muse10.stats.triangleCount).toBe(12); });
  it('round-trip restores category/origin/attribution/versions/pairing',()=>{
    const back=parseManifest(JSON.parse(JSON.stringify(exportManifest(fixture()))));
    expect(back.ok).toBe(true); expect(back.errors).toEqual([]);
    expect(back.entries[0].category).toBe('character');
    expect(back.entries[0].origin).toBe('external');
    expect(back.entries[0].attribution).toContain('CC0');
    expect(back.entries[2].category).toBe('armor');
    expect(back.entries[0].pairingStatus).toBe('CANDIDATE');
    expect(back.entries[0].versions[0].originalSha256).toBe(SHA_A); });
  it('corrupted manifest FAILs / errors (negative controls)',()=>{
    expect(parseManifest(null).ok).toBe(false);
    expect(parseManifest({}).ok).toBe(false);
    expect(parseManifest({entries:[{type:'weapon'}]}).ok).toBe(false);
    const bad=parseManifest({entries:[{name:'x',originalSha256:'not-a-sha',pairingStatus:'VERIFIED!!'}]});
    expect(bad.errors.length).toBeGreaterThanOrEqual(2);
    expect(bad.entries[0].pairingStatus).toBe('UNKNOWN'); // never upgraded
    const dangling=parseManifest({entries:[{name:'m',pairedTexture:'ghost'}]});
    expect(dangling.errors.join(' ')).toContain('not found'); });
  it('declared pairing without status becomes CANDIDATE, not VERIFIED',()=>{
    const r=parseManifest({entries:[{name:'m',pairedTexture:'t'},{name:'t',type:'texture'}]});
    expect(r.entries[0].pairingStatus).toBe('CANDIDATE'); });
  it('MUSE-06 core versions omit original-only (attach must not dedupe-block)',()=>{
    const m=exportManifest(fixture()) as any;
    expect(m.entries[0].versions).toEqual([]); // Fox original-only in fixture
    expect(m.entries[0].currentVersion).toBe(0);
    expect(m.entries[0].muse10.versions).toHaveLength(1); // full history preserved
    expect(m.entries[0].originalSha256).toBe(SHA_A); });
  it('merge does not silently overwrite versions',()=>{
    const a=fixture(); const b=parseManifest(exportManifest(fixture())).entries;
    const merged=mergeLibrary(a,b);
    expect(merged).toHaveLength(3);
    expect(merged[0].versions).toHaveLength(1); });
});

describe('prepare + sha',()=>{
  it('resizedDims boundaries + POT',()=>{
    expect(resizedDims(2048,2048,1024)).toEqual({width:1024,height:1024});
    expect(resizedDims(300,180,1024)).toEqual({width:300,height:180});
    expect(resizedDims(300,180,1024,true)).toEqual({width:256,height:128});
    expect(resizedDims(0,0,1024)).toEqual({width:1,height:1}); });
  it('batch: one failure does not abort queue',async()=>{
    const r=await runBatch([{name:'a',run:async()=>1},{name:'b',run:async()=>{throw new Error('boom');}},{name:'c',run:async()=>3}]);
    expect(r.map(x=>x.ok)).toEqual([true,false,true]); expect(r[1].error).toBe('boom'); });
  it('sha256 known vector + validator',async()=>{
    expect(await sha256Hex(new TextEncoder().encode('abc')))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(isValidSha256(SHA_A)).toBe(true); expect(isValidSha256('xyz')).toBe(false); });
});
