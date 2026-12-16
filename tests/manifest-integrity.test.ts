import { describe,it,expect } from 'vitest';
import { blankEntry } from '../src/types';
import type { LibraryEntry } from '../src/types';
import { appendVersion, exportManifest, parseManifest, mergeLibrary, upsertImportedEntry } from '../src/library';

const SHA_A='a'.repeat(64), SHA_B='b'.repeat(64), SHA_C='c'.repeat(64), SHA_D='d'.repeat(64);
function entryWith(name:string,versions:{filename:string;originalSha256:string;derivativeSha256?:string;sizeBytes:number;format:string}[],
  p:Partial<LibraryEntry>={}):LibraryEntry{
  let e=blankEntry({name,...p});
  for(const v of versions) e=appendVersion(e,v).entry;
  return e;
}
const validStats=()=>({fileName:'m.glb',format:'GLB',fileSizeBytes:100,valid:true,parseError:null,
  dimensions:{x:1,y:2,z:1},center:{x:0,y:1,z:0},meshCount:1,vertexCount:24,triangleCount:12,
  meshes:[{name:'m',vertices:24,triangles:12,hasNormals:true,hasUVs:true,degenerateTriangles:0}],
  materials:[{name:'mat',type:'MeshStandardMaterial',hasMap:true}],
  textures:[{name:'t',width:256,height:256}],boneCount:0,boneNames:[],animations:[],missingExternalRefs:[]});

describe('A. safe manifest parsing (malformed nested data never crashes)',()=>{
  it('muse10.versions:[null] is skipped with a per-entry error, entry kept',()=>{
    const r=parseManifest({entries:[{name:'x',muse10:{versions:[null]}}]});
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].versions).toEqual([]);
    expect(r.errors.join(' ')).toMatch(/entries\[0\].*versions\[0\]/);
  });
  it('wrong-type versions container and version fields are rejected per version',()=>{
    const notArray=parseManifest({entries:[{name:'x',muse10:{versions:'nope'}}]});
    expect(notArray.entries).toHaveLength(1);
    expect(notArray.errors.join(' ')).toMatch(/versions.*array/);
    const badFields=parseManifest({entries:[{name:'x',muse10:{versions:[
      {version:1,filename:'x.glb',originalSha256:SHA_A,sizeBytes:'big',format:'GLB'},
      {version:2,filename:'x.glb',originalSha256:'not-a-hash',sizeBytes:1,format:'GLB'},
      {version:3,filename:'x.glb',originalSha256:SHA_B,derivativeSha256:42,sizeBytes:1,format:'GLB'},
      {version:4,filename:'x.glb',originalSha256:SHA_C,sizeBytes:-5,format:'GLB'},
    ]}}]});
    expect(badFields.entries[0].versions).toEqual([]);
    expect(badFields.errors.length).toBeGreaterThanOrEqual(4);
  });
  it('malformed stats/validation are dropped with errors; export afterwards does not crash',()=>{
    const r=parseManifest({entries:[{name:'x',originalSha256:SHA_A,muse10:{
      stats:{...validStats(),dimensions:'huge'},
      validation:{checks:[{id:'a',label:'A',status:'MAYBE',detail:'d'}],pass:0,warning:0,fail:0,overall:'PASS'},
    }}]});
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].stats).toBeNull();
    expect(r.entries[0].validation).toBeNull();
    expect(r.errors.join(' ')).toMatch(/stats/);
    expect(r.errors.join(' ')).toMatch(/validation/);
    expect(()=>exportManifest(r.entries)).not.toThrow();
  });
  it('valid nested stats/validation survive (positive control)',()=>{
    const r=parseManifest({entries:[{name:'x',originalSha256:SHA_A,muse10:{
      stats:validStats(),
      validation:{checks:[{id:'a',label:'A',status:'PASS',detail:'d'}],pass:1,warning:0,fail:0,overall:'PASS'},
    }}]});
    expect(r.errors).toEqual([]);
    expect(r.entries[0].stats?.triangleCount).toBe(12);
    expect(r.entries[0].validation?.overall).toBe('PASS');
  });
  it('malformed entries are skipped while good entries still import',()=>{
    const r=parseManifest({entries:[null,42,'str',{type:'weapon'},
      {name:'good',originalSha256:SHA_A,tags:'rare',muse10:'nope',favorite:'yes'}]});
    expect(r.ok).toBe(true);
    expect(r.entries.map(e=>e.name)).toEqual(['good']);
    expect(r.errors.length).toBeGreaterThanOrEqual(6); // 4 skipped + tags + muse10 (+favorite)
    expect(r.entries[0].tags).toEqual([]);
    expect(r.entries[0].favorite).toBe(false);
  });
  it('muse10 as array / unexpected nested objects do not crash',()=>{
    const r=parseManifest({entries:[{name:'x',muse10:[1,2,3]},
      {name:'y',muse10:{category:{nested:true},origin:['external'],attribution:7,versions:{0:{}}}}]});
    expect(r.entries).toHaveLength(2);
    expect(r.entries[1].category).toBe('unknown');
    expect(r.entries[1].attribution).toBeUndefined();
    expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });
  it('duplicate versions inside one manifest entry are deduped deterministically',()=>{
    const v={version:1,filename:'x.glb',originalSha256:SHA_A,sizeBytes:1,format:'GLB'};
    const r=parseManifest({entries:[{name:'x',muse10:{versions:[v,{...v,version:2}]}}]});
    expect(r.entries[0].versions).toHaveLength(1);
    expect(r.entries[0].currentVersion).toBe(1);
  });
  it('unknown muse10 extension fields survive parse→export round-trip',()=>{
    const r=parseManifest({entries:[{name:'x',originalSha256:SHA_A,
      muse10:{category:'weapon',futureField:{nested:[1,2]},anotherNote:'keep me'}}]});
    expect(r.errors).toEqual([]);
    const out=exportManifest(r.entries) as any;
    expect(out.entries[0].muse10.futureField).toEqual({nested:[1,2]});
    expect(out.entries[0].muse10.anotherNote).toBe('keep me');
    expect(out.entries[0].muse10.category).toBe('weapon');
  });
});

describe('B. re-import / version semantics',()=>{
  it('re-importing the exact same file creates no duplicate entry or version',()=>{
    const first=entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'}]);
    const again=entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'}]);
    const r=upsertImportedEntry([first],again);
    expect(r.action).toBe('duplicate');
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].id).toBe(first.id);
    expect(r.entries[0].versions).toHaveLength(1);
  });
  it('same filename, different SHA stays a separate entry (no silent merge)',()=>{
    const first=entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'}]);
    const other=entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_B,sizeBytes:12,format:'GLB'}]);
    const r=upsertImportedEntry([first],other);
    expect(r.action).toBe('created');
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0].versions.map(v=>v.originalSha256)).toEqual([SHA_A]);
    expect(r.entries[1].versions.map(v=>v.originalSha256)).toEqual([SHA_B]);
  });
  it('original file arriving after a derivative-only record appends to the existing entry',()=>{
    const existing=entryWith('sword',[{filename:'sword-prepared.glb',originalSha256:SHA_A,derivativeSha256:SHA_B,sizeBytes:8,format:'GLB'}],
      {attribution:'Original author',favorite:true,tags:['rare']});
    const incoming=entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'}]);
    const r=upsertImportedEntry([existing],incoming);
    expect(r.action).toBe('version-appended');
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].versions).toHaveLength(2);
    expect(r.entries[0].currentVersion).toBe(2);
    expect(r.entries[0].attribution).toBe('Original author'); // provenance preserved
    expect(r.entries[0].favorite).toBe(true);
    expect(r.entries[0].tags).toContain('rare');
  });
  it('manifest merge: same name + different SHA does not merge unrelated assets',()=>{
    const current=[entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'}])];
    const incoming=[entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_B,sizeBytes:12,format:'GLB'}])];
    const merged=mergeLibrary(current,incoming);
    expect(merged).toHaveLength(2);
    expect(merged[0].versions.map(v=>v.originalSha256)).toEqual([SHA_A]);
  });
  it('manifest merge: same original SHA (different id/name) merges history, no duplicates on repeat',()=>{
    const current=[entryWith('sword',[{filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'}],
      {attribution:'Original author',favorite:true})];
    const incoming=[entryWith('sword-renamed',[
      {filename:'sword.glb',originalSha256:SHA_A,sizeBytes:10,format:'GLB'},
      {filename:'sword-prepared.glb',originalSha256:SHA_A,derivativeSha256:SHA_B,sizeBytes:8,format:'GLB'}])];
    const merged=mergeLibrary(current,incoming);
    expect(merged).toHaveLength(1);
    expect(merged[0].versions).toHaveLength(2);
    expect(merged[0].attribution).toBe('Original author');
    expect(merged[0].favorite).toBe(true);
    const again=mergeLibrary(merged,incoming);
    expect(again).toHaveLength(1);
    expect(again[0].versions).toHaveLength(2); // exact repeat: no duplicate versions
  });
});

describe('C. consistent MUSE-06 current-version export',()=>{
  it('original-only: currentVersion 0, top-level fields describe the original',()=>{
    const e=entryWith('fox',[{filename:'Fox.glb',originalSha256:SHA_A,sizeBytes:162852,format:'GLB'}]);
    const m=exportManifest([e]) as any;
    expect(m.entries[0].currentVersion).toBe(0);
    expect(m.entries[0].versions).toEqual([]);
    expect(m.entries[0].originalSha256).toBe(SHA_A);
    expect(m.entries[0].derivativeSha256).toBeNull();
    expect(m.entries[0].sizeBytes).toBe(162852);
    expect(m.entries[0].format).toBe('GLB');
  });
  it('one derivative: every top-level version field comes from that derivative record',()=>{
    const e=entryWith('sword',[
      {filename:'sword.glb',originalSha256:SHA_A,sizeBytes:1000,format:'GLB'},
      {filename:'sword-prepared.glb',originalSha256:SHA_A,derivativeSha256:SHA_B,sizeBytes:800,format:'GLB'}]);
    const m=exportManifest([e]) as any;
    expect(m.entries[0].currentVersion).toBe(1);
    expect(m.entries[0].versions).toHaveLength(1);
    expect(m.entries[0].versions[0].derivativeSha256).toBe(SHA_B);
    expect(m.entries[0].derivativeSha256).toBe(SHA_B);
    expect(m.entries[0].originalSha256).toBe(SHA_A);
    expect(m.entries[0].sizeBytes).toBe(800);
    expect(m.entries[0].format).toBe('GLB');
    expect(m.entries[0].originalFilename).toBe('sword-prepared.glb');
  });
  it('multiple derivatives: selected = highest-numbered derivative version',()=>{
    const e=entryWith('tex',[
      {filename:'t.png',originalSha256:SHA_A,sizeBytes:3000,format:'PNG'},
      {filename:'t-1024.webp',originalSha256:SHA_A,derivativeSha256:SHA_B,sizeBytes:900,format:'WEBP'},
      {filename:'t-512.webp',originalSha256:SHA_A,derivativeSha256:SHA_C,sizeBytes:400,format:'WEBP'}]);
    const m=exportManifest([e]) as any;
    expect(m.entries[0].currentVersion).toBe(2);
    expect(m.entries[0].versions.map((v:any)=>v.derivativeSha256)).toEqual([SHA_B,SHA_C]);
    expect(m.entries[0].derivativeSha256).toBe(SHA_C);
    expect(m.entries[0].sizeBytes).toBe(400);
    expect(m.entries[0].format).toBe('WEBP');
    expect(m.entries[0].muse10.versions).toHaveLength(3); // full history preserved
  });
  it('later re-imported original does not corrupt derivative top-level metadata',()=>{
    const e=entryWith('sword',[
      {filename:'sword.glb',originalSha256:SHA_A,sizeBytes:1000,format:'GLB'},
      {filename:'sword-prepared.glb',originalSha256:SHA_A,derivativeSha256:SHA_B,sizeBytes:800,format:'GLB'},
      {filename:'sword-v2.glb',originalSha256:SHA_D,sizeBytes:2000,format:'GLB'}]); // newer original, no derivative yet
    const m=exportManifest([e]) as any;
    // MUSE-06 currentVersion represents the latest derivative version; ALL
    // top-level version fields must describe that same record.
    expect(m.entries[0].currentVersion).toBe(1);
    expect(m.entries[0].derivativeSha256).toBe(SHA_B);
    expect(m.entries[0].originalSha256).toBe(SHA_A);
    expect(m.entries[0].sizeBytes).toBe(800);
    expect(m.entries[0].originalFilename).toBe('sword-prepared.glb');
    // …while the muse10 extension keeps the complete history incl. SHA_D.
    expect(m.entries[0].muse10.versions.map((v:any)=>v.originalSha256)).toEqual([SHA_A,SHA_A,SHA_D]);
    expect(m.entries[0].muse10.currentVersion).toBe(3);
  });
});

/* PR #2 review A: each malformed nested field in its OWN entry, so an
 * early return on one field can never mask another. Every case asserts
 * the per-entry error names the specific field, the malformed stats /
 * version is dropped, and a good entry in the same file still imports. */
describe('A2. split malformed nested-field tests (each field genuinely triggers)',()=>{
  const good={name:'good',originalSha256:SHA_B};
  const statsCases:[string,Record<string,unknown>][]=[
    ['fileName',{fileName:42}],['format',{format:null}],['fileSizeBytes',{fileSizeBytes:'big'}],
    ['valid',{valid:'yes'}],['parseError',{parseError:42}],
    ['dimensions',{dimensions:'huge'}],['dimensions',{dimensions:{x:1,y:'2',z:1}}],
    ['center',{center:[0,1,0]}],['meshCount',{meshCount:'1'}],['vertexCount',{vertexCount:-1}],
    ['triangleCount',{triangleCount:1.5}],['boneCount',{boneCount:null}],
    ['meshes',{meshes:[null]}],
    ['meshes',{meshes:[{name:1,vertices:24,triangles:12,hasNormals:true,hasUVs:true,degenerateTriangles:0}]}],
    ['meshes',{meshes:[{name:'m',vertices:'24',triangles:12,hasNormals:true,hasUVs:true,degenerateTriangles:0}]}],
    ['meshes',{meshes:[{name:'m',vertices:24,triangles:12,hasNormals:'yes',hasUVs:true,degenerateTriangles:0}]}],
    ['meshes',{meshes:'none'}],
    ['materials',{materials:[null]}],
    ['materials',{materials:[{name:'mat',type:'MeshStandardMaterial',hasMap:'yes'}]}],
    ['materials',{materials:[{name:'mat',type:7,hasMap:true}]}],
    ['textures',{textures:[null]}],
    ['textures',{textures:[{name:'t',width:'256',height:256}]}],
    ['textures',{textures:[{name:'t',width:256,height:-1}]}],
    ['textures',{textures:[{name:'t',width:256,height:256,embedded:'yes'}]}],
    ['boneNames',{boneNames:[42]}],['boneNames',{boneNames:'root'}],
    ['animations',{animations:[null]}],
    ['animations',{animations:[{name:'idle',duration:'3',tracks:10}]}],
    ['animations',{animations:[{name:'idle',duration:3,tracks:1.5}]}],
    ['missingExternalRefs',{missingExternalRefs:[null]}],
    ['missingExternalRefs',{missingExternalRefs:'tex.png'}],
    ['upAxisSuspect',{upAxisSuspect:'yes'}],
  ];
  it.each(statsCases)('malformed stats.%s (%j) dropped with field-specific error, good entry imports',
    (field,patch)=>{
      const r=parseManifest({entries:[{name:'bad',originalSha256:SHA_A,
        muse10:{stats:{...validStats(),...patch}}},good]});
      expect(r.entries.map(e=>e.name)).toEqual(['bad','good']);
      expect(r.entries[0].stats).toBeNull();
      expect(r.errors.join(' ')).toMatch(new RegExp(`entries\\[0\\] "bad": muse10\\.stats\\.${field}\\b`));
      expect(()=>exportManifest(r.entries)).not.toThrow();
    });

  const versionBase={version:1,filename:'x.glb',originalSha256:SHA_A,derivativeSha256:null,
    sizeBytes:10,format:'GLB',importedAt:'2026-12-16T00:00:00.000Z',blobKey:'x',note:''};
  const versionCases:[string,Record<string,unknown>][]=[
    ['originalSha256',{originalSha256:undefined}],          // required field missing
    ['originalSha256',{originalSha256:null}],
    ['originalSha256',{originalSha256:'xyz'}],
    ['sizeBytes',{sizeBytes:undefined}],                      // required field missing
    ['sizeBytes',{sizeBytes:'10'}],['sizeBytes',{sizeBytes:-1}],
    ['derivativeSha256',{derivativeSha256:42}],
    ['derivativeSha256',{derivativeSha256:'not-a-hash'}],
    ['version',{version:0}],['version',{version:1.5}],['version',{version:'1'}],
    ['filename',{filename:42}],['format',{format:42}],
    ['importedAt',{importedAt:42}],['blobKey',{blobKey:42}],['note',{note:{x:1}}],
  ];
  it.each(versionCases)('malformed/missing version.%s (%j) skipped with field-specific error, good entry imports',
    (field,patch)=>{
      const v:Record<string,unknown>={...versionBase,...patch};
      if(patch[field]===undefined) delete v[field];
      const r=parseManifest({entries:[{name:'bad',muse10:{versions:[v]}},good]});
      expect(r.entries.map(e=>e.name)).toEqual(['bad','good']);
      expect(r.entries[0].versions).toEqual([]);
      expect(r.errors.join(' ')).toMatch(new RegExp(`entries\\[0\\] "bad": muse10\\.versions\\[0\\]\\.${field}\\b`));
    });

  it('one malformed version does not drop a valid sibling version',()=>{
    const r=parseManifest({entries:[{name:'x',muse10:{versions:[
      {...versionBase,meshes:[null]}, // unknown extra field: ignored, version valid
      {...versionBase,version:2,originalSha256:SHA_C,sizeBytes:'big'},
    ]}}]});
    expect(r.entries[0].versions).toHaveLength(1);
    expect(r.entries[0].versions[0].originalSha256).toBe(SHA_A);
    expect(r.errors.join(' ')).toMatch(/versions\[1\]\.sizeBytes/);
  });
});
