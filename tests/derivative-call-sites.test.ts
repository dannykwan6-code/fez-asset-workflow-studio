import 'fake-indexeddb/auto';
import { describe,it,expect,beforeAll,vi } from 'vitest';
import { blankEntry } from '../src/types';
import type { AssetVersion, LibraryEntry } from '../src/types';
import { mergeLibrary } from '../src/library';
import { persistImportedEntry } from '../src/importer';
import { putBlob, getBlob } from '../src/storage';
import { sha256Hex } from '../src/sha';

/* Round 4 review (PR #2): code direction approved by inspection, but the
 * derivative comparator behaviour was not yet PROVEN at every call site.
 * This suite adds the targeted evidence:
 *  1. mergeLibrary version-union derivative cases (absent/absent dedupes;
 *     invalid / empty / one-sided derivative appends a distinct version).
 *  2. persistImportedEntry exact-duplicate branch (sameOriginalHash +
 *     sameDerivativeHash locating the version whose blob is checked):
 *     valid original + absent derivative exact repeat selects the correct
 *     version/blob with NO rewrite; derivative mismatch is never mistaken
 *     for that duplicate.
 *  3. Multi-version case where the exact matching version is NOT the last
 *     version: persist lookup must target the matching historical version,
 *     not fall back to the latest record. */

const VALID_A='a'.repeat(64);
const VALID_B='b'.repeat(64);
const VALID_C='c'.repeat(64);
const VALID_D='d'.repeat(64);

const version=(p:Partial<AssetVersion>&{originalSha256:string}):AssetVersion=>({
  version:1,filename:'asset.glb',derivativeSha256:null,sizeBytes:10,format:'GLB',
  importedAt:'2026-01-01T00:00:00.000Z',blobKey:'',note:'',...p});
const entry=(id:string,versions:AssetVersion[],extra:Partial<LibraryEntry>={}):LibraryEntry=>
  blankEntry({id,name:id,category:'character',versions,
    currentVersion:versions.length?versions[versions.length-1].version:0,...extra});

/* ---------- 1. mergeLibrary version-union derivative cases ---------- */
describe('round 4: mergeLibrary version-union derivative comparator',()=>{
  const mergePair=(existingDeriv:unknown,incomingDeriv:unknown)=>{
    const existing=entry('union-existing',
      [version({originalSha256:VALID_A,derivativeSha256:existingDeriv as string|null,
        blobKey:'union-existing-key',note:'existing version record'})],
      {attribution:'existing provenance',tags:['curated']});
    const incoming=entry('union-incoming',
      [version({originalSha256:VALID_A,derivativeSha256:incomingDeriv as string|null,
        blobKey:'union-incoming-key',note:'incoming version record'})],
      {attribution:'incoming provenance',tags:['imported']});
    return mergeLibrary([existing],[incoming]);
  };

  it('both derivative hashes absent (null vs undefined): deduplicates, existing record survives',()=>{
    const merged=mergePair(null,undefined);
    expect(merged).toHaveLength(1);                    // identity by valid original SHA
    expect(merged[0].id).toBe('union-existing');
    expect(merged[0].versions).toHaveLength(1);        // exact version union: no duplicate appended
    expect(merged[0].versions[0].note).toBe('existing version record');
    expect(merged[0].versions[0].blobKey).toBe('union-existing-key');
    expect(merged[0].versions[0].derivativeSha256).toBeNull();
    expect(merged[0].currentVersion).toBe(1);          // unchanged: nothing appended
    expect(merged[0].attribution).toBe('existing provenance'); // provenance preserved
    expect(merged[0].tags).toEqual(['curated','imported']);
  });

  it.each([
    ['identical invalid derivative hashes','not-a-hash','not-a-hash'],
    ['identical empty-string derivative hashes','',''],
    ['one-sided derivative: absent vs present valid',null,VALID_B],
    ['one-sided derivative: present valid vs absent',VALID_B,null],
    ['invalid vs absent derivative','not-a-hash',null],
  ])('%s: appends a distinct version, history preserved',(_label,exDeriv,incDeriv)=>{
    const merged=mergePair(exDeriv,incDeriv);
    expect(merged).toHaveLength(1);                    // same asset by original SHA
    expect(merged[0].id).toBe('union-existing');
    expect(merged[0].versions).toHaveLength(2);        // NOT deduped as exact duplicate
    expect(merged[0].versions[0].note).toBe('existing version record');
    expect(merged[0].versions[0].derivativeSha256).toBe(exDeriv);
    expect(merged[0].versions[1].note).toBe('incoming version record');
    expect(merged[0].versions[1].version).toBe(2);     // renumbered on append
    expect(merged[0].versions[1].derivativeSha256).toBe(incDeriv);
    expect(merged[0].currentVersion).toBe(2);
    expect(merged[0].attribution).toBe('existing provenance');
  });
});

/* ---------- 2 + 3. persistImportedEntry exact-duplicate branch ---------- */
const fileBytes=new TextEncoder().encode('round4-exact-duplicate-fixture-bytes-0123456789');
let SHA='';
beforeAll(async ()=>{ SHA=await sha256Hex(fileBytes.buffer as ArrayBuffer); });
const file=()=>new Blob([fileBytes],{type:'model/gltf-binary'});
const incomingWith=(derivativeSha256:unknown):LibraryEntry=>
  entry('persist-incoming',[version({originalSha256:SHA,
    derivativeSha256:derivativeSha256 as string|null,
    filename:'Fox.glb',sizeBytes:fileBytes.length,blobKey:'persist-incoming'})],
    {name:'Fox'});

describe('round 4: persistImportedEntry exact-duplicate branch',()=>{
  it('valid original + absent derivative exact repeat: correct version/blob selected, duplicate-valid, NO rewrite',async ()=>{
    const existing=entry('persist-exact',
      [version({originalSha256:SHA,derivativeSha256:null,filename:'Fox.glb',
        sizeBytes:fileBytes.length,blobKey:'persist-exact-key',note:'recorded version'})],
      {name:'Fox',attribution:'exact provenance',tags:['reviewed']});
    await putBlob('persist-exact-key',file());
    const putSpy=vi.fn(putBlob);
    const r=await persistImportedEntry([existing],incomingWith(null),file(),
      {putBlob:putSpy,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('duplicate-valid');
    expect(putSpy).not.toHaveBeenCalled();             // no rewrite of the valid blob
    expect(r.entries).toHaveLength(1);                  // no new entry
    expect(r.entry.id).toBe('persist-exact');
    expect(r.entry.versions).toHaveLength(1);           // no new version
    expect(r.entry.versions[0].blobKey).toBe('persist-exact-key');
    expect(r.entry.versions[0].note).toBe('recorded version');
    expect(r.entry.attribution).toBe('exact provenance');
    const blob=await getBlob('persist-exact-key');
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(fileBytes);
    expect(await sha256Hex(await blob!.arrayBuffer())).toBe(SHA);
  });

  it.each([
    ['identical invalid derivative hashes','not-a-hash','not-a-hash'],
    ['present valid derivative vs absent',null,VALID_B],
    ['empty-string derivative vs absent',null,''],
  ])('%s: not mistaken for the exact duplicate, original version blob untouched',async (_label,exDeriv,incDeriv)=>{
    const key=`persist-mismatch-${String(exDeriv)}-${String(incDeriv)}-key`;
    const existing=entry(`persist-mismatch-${String(exDeriv)}-${String(incDeriv)}`,
      [version({originalSha256:SHA,derivativeSha256:exDeriv as string|null,filename:'Fox.glb',
        sizeBytes:fileBytes.length,blobKey:key,note:'original version'})],
      {name:'Fox',attribution:'mismatch provenance'});
    await putBlob(key,file());
    const r=await persistImportedEntry([existing],incomingWith(incDeriv),file(),{putBlob,getBlob});
    expect(r.action).toBe('version-appended');          // NOT duplicate
    expect(r.blobAction).toBe('stored');                // NOT duplicate-valid/backfilled
    expect(r.entries).toHaveLength(1);                  // same asset by original SHA
    expect(r.entry.versions).toHaveLength(2);           // distinct version appended
    expect(r.entry.versions[0].note).toBe('original version');
    expect(r.entry.versions[0].blobKey).toBe(key);
    expect(r.entry.attribution).toBe('mismatch provenance');
    const originalBlob=await getBlob(key);
    expect(new Uint8Array(await originalBlob!.arrayBuffer())).toEqual(fileBytes); // untouched
    const appended=r.entry.versions[1];
    expect(appended.derivativeSha256).toBe(incDeriv);
    const appendedBlob=await getBlob(appended.blobKey);
    expect(new Uint8Array(await appendedBlob!.arrayBuffer())).toEqual(fileBytes);
  });
});

describe('round 4: multi-version persist lookup targets matching historical version, not latest',()=>{
  const laterBytes=(label:string)=>{
    const b=new Uint8Array(fileBytes.length).fill(0x41);
    b.set(new TextEncoder().encode(label).subarray(0,fileBytes.length));
    return b; // same size as fileBytes: a wrong-target lookup would hash-mismatch and rewrite
  };
  const multiEntry=(id:string,v1BlobKey:string):LibraryEntry=>entry(id,[
    version({version:1,originalSha256:SHA,derivativeSha256:null,filename:'Fox-v1.glb',
      sizeBytes:fileBytes.length,blobKey:v1BlobKey,note:'matching historical version'}),
    version({version:2,originalSha256:VALID_B,derivativeSha256:null,filename:'Fox-v2.glb',
      sizeBytes:fileBytes.length,blobKey:`${id}@v2`,note:'later version 2'}),
    version({version:3,originalSha256:VALID_C,derivativeSha256:VALID_D,filename:'Fox-v3.glb',
      sizeBytes:fileBytes.length,blobKey:`${id}@v3`,note:'latest version 3'}),
  ],{name:'Fox',attribution:'multi provenance',currentVersion:3});

  it('matching v1 blob corrupt, v2/v3 present: backfills v1 only, later versions/blobs untouched',async ()=>{
    const existing=multiEntry('multi-hist','multi-hist@v1');
    const snapshot=JSON.parse(JSON.stringify(existing.versions));
    const corrupt=new Uint8Array(fileBytes.length).fill(0x58); // same size, wrong content
    await putBlob('multi-hist@v1',new Blob([corrupt]));
    await putBlob('multi-hist@v2',new Blob([laterBytes('v2')]));
    await putBlob('multi-hist@v3',new Blob([laterBytes('v3')]));
    const r=await persistImportedEntry([existing],incomingWith(null),file(),{putBlob,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('backfilled');
    expect(r.entries).toHaveLength(1);
    expect(r.entry.versions).toHaveLength(3);           // no new version
    expect(r.entry.currentVersion).toBe(3);             // latest stays current
    expect(r.entry.versions).toEqual(snapshot);         // records (incl. blobKeys) unchanged
    expect(r.entry.attribution).toBe('multi provenance');
    const v1=await getBlob('multi-hist@v1');
    expect(new Uint8Array(await v1!.arrayBuffer())).toEqual(fileBytes); // v1 repaired
    expect(await sha256Hex(await v1!.arrayBuffer())).toBe(SHA);
    expect(new Uint8Array(await (await getBlob('multi-hist@v2'))!.arrayBuffer()))
      .toEqual(laterBytes('v2'));                       // later blobs untouched
    expect(new Uint8Array(await (await getBlob('multi-hist@v3'))!.arrayBuffer()))
      .toEqual(laterBytes('v3'));
  });

  it('matching v1 blob valid, later blobs same-size different content: duplicate-valid, NO rewrite anywhere',async ()=>{
    const existing=multiEntry('multi-valid','multi-valid@v1');
    await putBlob('multi-valid@v1',file());
    await putBlob('multi-valid@v2',new Blob([laterBytes('v2')]));
    await putBlob('multi-valid@v3',new Blob([laterBytes('v3')]));
    const putSpy=vi.fn(putBlob);
    const r=await persistImportedEntry([existing],incomingWith(null),file(),
      {putBlob:putSpy,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('duplicate-valid');       // v1 selected, not latest v3
    expect(putSpy).not.toHaveBeenCalled();              // wrong-target lookup would rewrite
    expect(r.entry.versions).toHaveLength(3);
    expect(r.entry.currentVersion).toBe(3);
    expect(new Uint8Array(await (await getBlob('multi-valid@v1'))!.arrayBuffer())).toEqual(fileBytes);
    expect(new Uint8Array(await (await getBlob('multi-valid@v2'))!.arrayBuffer())).toEqual(laterBytes('v2'));
    expect(new Uint8Array(await (await getBlob('multi-valid@v3'))!.arrayBuffer())).toEqual(laterBytes('v3'));
  });
});
