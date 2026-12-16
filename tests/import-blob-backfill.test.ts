import 'fake-indexeddb/auto';
import { describe,it,expect,beforeAll,vi } from 'vitest';
import { blankEntry } from '../src/types';
import type { LibraryEntry } from '../src/types';
import { appendVersion, parseManifest, mergeLibrary } from '../src/library';
import { persistImportedEntry } from '../src/importer';
import { putBlob, getBlob, saveLibrary, loadLibrary } from '../src/storage';
import { sha256Hex } from '../src/sha';

/* P1 regression (ChatGPT review of PR #2): an asset first imported via
 * manifest has metadata + original SHA but NO IndexedDB blob (blobKey may
 * be empty). Re-importing the same original file was judged "duplicate"
 * and putBlob() was skipped, so the actual file was never saved and could
 * never be previewed. These tests drive the real import persistence core
 * (persistImportedEntry, used by main.ts importFile) against the real
 * storage.ts IndexedDB implementation (fake-indexeddb in Node). */

const fileBytes=new TextEncoder().encode('glTF-binary-fixture-bytes-for-fox-model-0123456789');
let SHA='';
beforeAll(async ()=>{
  SHA=await sha256Hex(fileBytes.buffer as ArrayBuffer);
  const map=new Map<string,string>();
  (globalThis as any).localStorage={
    getItem:(k:string)=>map.get(k)??null,
    setItem:(k:string,v:string)=>{map.set(k,v);},
    removeItem:(k:string)=>{map.delete(k);},
  };
});
const file=()=>new Blob([fileBytes],{type:'model/gltf-binary'});
const incomingEntry=():LibraryEntry=>{
  const e=blankEntry({name:'Fox',category:'character'});
  return appendVersion(e,{filename:'Fox.glb',originalSha256:SHA,sizeBytes:fileBytes.length,format:'GLB'}).entry;
};
/** Entry as it exists after manifest-only import: same SHA, no blob. */
function manifestOnlyLibrary(blobKey:string):LibraryEntry[]{
  const manifest={entries:[{id:'fox-entry',name:'Fox',type:'character',originalFilename:'Fox.glb',
    originalSha256:SHA,sizeBytes:fileBytes.length,format:'GLB',
    muse10:{category:'character',origin:'external',attribution:'Fox CC0/CC-BY attribution',
      versions:[{version:1,filename:'Fox.glb',originalSha256:SHA,derivativeSha256:null,
        sizeBytes:fileBytes.length,format:'GLB',blobKey,note:'imported from manifest'}],
      currentVersion:1}}]};
  const parsed=parseManifest(manifest);
  expect(parsed.errors).toEqual([]);
  return mergeLibrary([],parsed.entries);
}

describe('P1 duplicate re-import blob backfill (upsert + IndexedDB)',()=>{
  it('manifest-only entry, empty blobKey: re-import backfills blob, allocates blobKey, no new version/entry',async ()=>{
    const before=manifestOnlyLibrary('');
    expect(before).toHaveLength(1);
    expect(before[0].versions[0].blobKey).toBe('');
    const r=await persistImportedEntry(before,incomingEntry(),file(),{putBlob,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('backfilled');
    expect(r.entries).toHaveLength(1);
    expect(r.entry.id).toBe('fox-entry');                    // entry ID preserved
    expect(r.entry.versions).toHaveLength(1);                // no new version
    expect(r.entry.attribution).toBe('Fox CC0/CC-BY attribution'); // provenance preserved
    const key=r.entry.versions[0].blobKey;
    expect(key).not.toBe('');                                // blobKey allocated
    const blob=await getBlob(key);
    expect(blob).not.toBeNull();
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(fileBytes); // exact bytes
    // Simulated reload: metadata from localStorage, blob from IndexedDB.
    saveLibrary(r.entries);
    const reloaded=loadLibrary()!;
    expect(reloaded[0].id).toBe('fox-entry');
    const reloadedBlob=await getBlob(reloaded[0].versions[0].blobKey);
    expect(reloadedBlob).not.toBeNull();
    expect(await sha256Hex(await reloadedBlob!.arrayBuffer())).toBe(SHA); // retrievable + intact
  });

  it('manifest-only entry, dangling blobKey: backfills onto the existing key, no new version',async ()=>{
    const before=manifestOnlyLibrary('fox-entry'); // key recorded, blob absent in this DB state
    // Ensure absence (previous test may have written this key in same DB):
    const { deleteBlob }=await import('../src/storage');
    await deleteBlob('fox-entry');
    expect(await getBlob('fox-entry')).toBeNull();
    const r=await persistImportedEntry(before,incomingEntry(),file(),{putBlob,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('backfilled');
    expect(r.entry.versions).toHaveLength(1);
    expect(r.entry.versions[0].blobKey).toBe('fox-entry');
    const blob=await getBlob('fox-entry');
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(fileBytes);
  });

  it('same SHA with valid existing blob: duplicate, no new version, no rewrite',async ()=>{
    const first=await persistImportedEntry([],incomingEntry(),file(),{putBlob,getBlob});
    expect(first.action).toBe('created');
    expect(first.blobAction).toBe('stored');
    const putSpy=vi.fn(putBlob);
    const again=await persistImportedEntry(first.entries,incomingEntry(),file(),{putBlob:putSpy,getBlob});
    expect(again.action).toBe('duplicate');
    expect(again.blobAction).toBe('duplicate-valid');
    expect(putSpy).not.toHaveBeenCalled();                   // no duplicate write
    expect(again.entries).toHaveLength(1);
    expect(again.entry.id).toBe(first.entry.id);
    expect(again.entry.versions).toHaveLength(1);
    const blob=await getBlob(again.entry.versions[0].blobKey);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(fileBytes);
  });

  it('same SHA but stored blob is corrupt/wrong size: backfill overwrites, no new version',async ()=>{
    const first=await persistImportedEntry([],incomingEntry(),file(),{putBlob,getBlob});
    const key=first.entry.versions[0].blobKey;
    await putBlob(key,new Blob(['x'])); // corrupt the stored blob
    const r=await persistImportedEntry(first.entries,incomingEntry(),file(),{putBlob,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('backfilled');
    expect(r.entry.versions).toHaveLength(1);
    const blob=await getBlob(key);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(fileBytes);
  });
});
