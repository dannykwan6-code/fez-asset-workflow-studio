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

describe('P1 round 2: duplicate-valid must be hash-verified, not size-only',()=>{
  it('same-size corrupt blob: re-import backfills and preserves tags/notes/origin/pairing/history',async ()=>{
    const before=manifestOnlyLibrary('fox-entry');
    // Enrich existing entry: user metadata + provenance + pairing + a prior
    // version in history, all of which backfill must preserve verbatim.
    const entry=before[0];
    entry.tags=['external','fox','reviewed'];
    entry.note='curated note — do not lose';
    entry.origin='external';
    entry.pairingStatus='VERIFIED';
    entry.pairedTextureId='avocado-texture-entry';
    entry.favorite=true;
    const priorVersion={version:0,filename:'Fox-v0.glb',
      originalSha256:'a'.repeat(64),derivativeSha256:null,sizeBytes:123,
      format:'GLB',importedAt:'2026-01-01T00:00:00.000Z',blobKey:'fox-entry@v0',note:'prior import'};
    entry.versions=[priorVersion,...entry.versions];
    const snapshot=JSON.parse(JSON.stringify(entry));
    // Corrupt blob: EXACTLY the correct size, different content.
    const corrupt=new Uint8Array(fileBytes.length).fill(0x58);
    expect(corrupt.length).toBe(fileBytes.length);
    expect(await sha256Hex(corrupt.buffer as ArrayBuffer)).not.toBe(SHA);
    await putBlob('fox-entry',new Blob([corrupt]));
    expect((await getBlob('fox-entry'))!.size).toBe(fileBytes.length); // size check alone would pass

    const r=await persistImportedEntry(before,incomingEntry(),file(),{putBlob,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('backfilled');                 // NOT duplicate-valid
    expect(r.entries).toHaveLength(1);                       // no new entry
    expect(r.entry.id).toBe(snapshot.id);                    // entry ID preserved
    expect(r.entry.versions).toHaveLength(snapshot.versions.length); // no new version
    expect(r.entry.versions[0]).toEqual(snapshot.versions[0]);        // prior version untouched
    expect(r.entry.versions[1]).toEqual(snapshot.versions[1]);        // duplicate version record unchanged
    expect(r.entry.tags).toEqual(snapshot.tags);
    expect(r.entry.note).toBe(snapshot.note);
    expect(r.entry.origin).toBe(snapshot.origin);
    expect(r.entry.pairingStatus).toBe(snapshot.pairingStatus);
    expect(r.entry.pairedTextureId).toBe(snapshot.pairedTextureId);
    expect(r.entry.favorite).toBe(snapshot.favorite);
    expect(r.entry.attribution).toBe(snapshot.attribution);  // provenance preserved
    expect(r.entry.currentVersion).toBe(snapshot.currentVersion);
    const blob=await getBlob('fox-entry');
    expect(blob).not.toBeNull();
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(fileBytes); // byte-exact repair
    expect(await sha256Hex(await blob!.arrayBuffer())).toBe(SHA);         // hash now correct
  });

  it('blob read/hash failure is treated as not-valid and backfilled (put failure still propagates)',async ()=>{
    const before=manifestOnlyLibrary('fox-entry');
    await putBlob('fox-entry',file());
    let reads=0;
    const flakyGet=async (key:string)=>{
      reads++;
      if(reads===1) throw new Error('simulated IndexedDB read failure');
      return getBlob(key);
    };
    const r=await persistImportedEntry(before,incomingEntry(),file(),{putBlob,getBlob:flakyGet});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('backfilled');
    expect(r.entry.versions).toHaveLength(1);
    const blob=await getBlob('fox-entry');
    expect(await sha256Hex(await blob!.arrayBuffer())).toBe(SHA);
  });
});

describe('P1 round 2 adversarial self-review',()=>{
  it('uppercase originalSha256 in existing version still matches (no duplicate entry)',async ()=>{
    const before=manifestOnlyLibrary('fox-entry');
    before[0].versions[0].originalSha256=SHA.toUpperCase(); // legacy/hand-edited storage
    await putBlob('fox-entry',file());
    const putSpy=vi.fn(putBlob);
    const r=await persistImportedEntry(before,incomingEntry(),file(),{putBlob:putSpy,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('duplicate-valid');
    expect(putSpy).not.toHaveBeenCalled();
    expect(r.entries).toHaveLength(1);
  });

  it('blobKey pointing at ANOTHER entry blob: backfill allocates own key, other blob untouched',async ()=>{
    const otherBytes=new TextEncoder().encode('other-entry-blob-content-0123456789abcdef');
    const other=blankEntry({id:'other-entry',name:'Other',category:'weapon'});
    const otherWithVersion=appendVersion(other,{filename:'Other.glb',
      originalSha256:await sha256Hex(otherBytes.buffer as ArrayBuffer),
      sizeBytes:otherBytes.length,format:'GLB'}).entry;
    await putBlob('other-entry',new Blob([otherBytes]));
    const before=[otherWithVersion,...manifestOnlyLibrary('other-entry')]; // hostile/stale key
    const r=await persistImportedEntry(before,incomingEntry(),file(),{putBlob,getBlob});
    expect(r.blobAction).toBe('backfilled');
    expect(r.entry.versions[0].blobKey).not.toBe('other-entry'); // own key allocated
    expect(new Uint8Array(await (await getBlob('other-entry'))!.arrayBuffer())).toEqual(otherBytes);
    expect(await sha256Hex(await (await getBlob(r.entry.versions[0].blobKey))!.arrayBuffer())).toBe(SHA);
    expect(r.entries).toHaveLength(2);
  });

  it('derivative version duplicate: blob verified against derivativeSha256, not original',async ()=>{
    const derivBytes=new TextEncoder().encode('derivative-glb-bytes-prepared-export-9876543210');
    const derivSha=await sha256Hex(derivBytes.buffer as ArrayBuffer);
    const base=blankEntry({id:'deriv-entry',name:'Fox',category:'character'});
    const withDeriv=appendVersion(base,{filename:'Fox-prepared.glb',originalSha256:SHA,
      derivativeSha256:derivSha,sizeBytes:derivBytes.length,format:'GLB'}).entry;
    await putBlob(withDeriv.versions[0].blobKey,new Blob([derivBytes]));
    const incoming=appendVersion(blankEntry({name:'Fox',category:'character'}),
      {filename:'Fox-prepared.glb',originalSha256:SHA,derivativeSha256:derivSha,
       sizeBytes:derivBytes.length,format:'GLB'}).entry;
    const putSpy=vi.fn(putBlob);
    const r=await persistImportedEntry([withDeriv],incoming,new Blob([derivBytes]),{putBlob:putSpy,getBlob});
    expect(r.action).toBe('duplicate');
    expect(r.blobAction).toBe('duplicate-valid'); // derivative bytes intact, not "repaired" with original
    expect(putSpy).not.toHaveBeenCalled();
    expect(r.entry.versions).toHaveLength(1);
  });

  it('current version derivative-bearing, original re-imported: derivative version/blob untouched',async ()=>{
    const derivBytes=new TextEncoder().encode('derivative-only-current-version-bytes-0123456789');
    const derivSha=await sha256Hex(derivBytes.buffer as ArrayBuffer);
    const base=blankEntry({id:'deriv-current',name:'Fox',category:'character'});
    const withDeriv=appendVersion(base,{filename:'Fox-prepared.glb',originalSha256:SHA,
      derivativeSha256:derivSha,sizeBytes:derivBytes.length,format:'GLB'}).entry;
    const derivKey=withDeriv.versions[0].blobKey;
    await putBlob(derivKey,new Blob([derivBytes]));
    const r=await persistImportedEntry([withDeriv],incomingEntry(),file(),{putBlob,getBlob});
    expect(r.entries).toHaveLength(1);
    expect(r.entry.versions).toHaveLength(2); // original appended, derivative preserved
    expect(r.entry.versions[0].derivativeSha256).toBe(derivSha);
    expect(new Uint8Array(await (await getBlob(derivKey))!.arrayBuffer())).toEqual(derivBytes);
    const origVersion=r.entry.versions[1];
    expect(origVersion.derivativeSha256).toBeNull();
    expect(await sha256Hex(await (await getBlob(origVersion.blobKey))!.arrayBuffer())).toBe(SHA);
  });

  it('zero-byte file + getBlob returning undefined: backfills, then hash-valid duplicate',async ()=>{
    const emptySha=await sha256Hex(new ArrayBuffer(0));
    const base=blankEntry({id:'empty-entry',name:'Empty',category:'unknown'});
    const existing=appendVersion(base,{filename:'empty.glb',originalSha256:emptySha,sizeBytes:0,format:'GLB'}).entry;
    const incoming=appendVersion(blankEntry({name:'Empty'}),
      {filename:'empty.glb',originalSha256:emptySha,sizeBytes:0,format:'GLB'}).entry;
    const undefGet=async ()=>undefined as unknown as Blob|null;
    const r=await persistImportedEntry([existing],incoming,new Blob([]),{putBlob,getBlob:undefGet});
    expect(r.blobAction).toBe('backfilled');
    const again=await persistImportedEntry(r.entries,incoming,new Blob([]),{putBlob,getBlob});
    expect(again.blobAction).toBe('duplicate-valid'); // empty blob hash matches empty SHA
  });

  it('second version empty blobKey: backfill targets that version only, v1 blob untouched; idempotent after repair',async ()=>{
    const v1Bytes=new TextEncoder().encode('version-one-original-bytes-0123456789');
    const v1Sha=await sha256Hex(v1Bytes.buffer as ArrayBuffer);
    const base=blankEntry({id:'multi-entry',name:'Fox',category:'character'});
    let e=appendVersion(base,{filename:'Fox-v1.glb',originalSha256:v1Sha,sizeBytes:v1Bytes.length,format:'GLB'}).entry;
    e=appendVersion(e,{filename:'Fox.glb',originalSha256:SHA,sizeBytes:fileBytes.length,format:'GLB'}).entry;
    e.versions[1].blobKey=''; // manifest-only v2
    await putBlob(e.versions[0].blobKey,new Blob([v1Bytes]));
    const r=await persistImportedEntry([e],incomingEntry(),file(),{putBlob,getBlob});
    expect(r.blobAction).toBe('backfilled');
    expect(r.entry.versions).toHaveLength(2);
    expect(r.entry.versions[1].blobKey).toBe('multi-entry@v2');
    expect(new Uint8Array(await (await getBlob(r.entry.versions[0].blobKey))!.arrayBuffer())).toEqual(v1Bytes);
    // Idempotency: corrupt->backfill->re-import is now duplicate-valid, no rewrite.
    const putSpy=vi.fn(putBlob);
    const again=await persistImportedEntry(r.entries,incomingEntry(),file(),{putBlob:putSpy,getBlob});
    expect(again.blobAction).toBe('duplicate-valid');
    expect(putSpy).not.toHaveBeenCalled();
    expect(again.entry.versions).toHaveLength(2);
  });
});

describe('P1 round 2 adversarial: large blob + invalid recorded hash',()=>{
  it('2 MiB same-size corrupt blob (last byte flipped) is hash-detected and repaired',async ()=>{
    const big=new Uint8Array(2*1024*1024);
    for(let i=0;i<big.length;i++) big[i]=i%251;
    const bigSha=await sha256Hex(big.buffer as ArrayBuffer);
    const base=blankEntry({id:'big-entry',name:'Big',category:'environment'});
    const existing=appendVersion(base,{filename:'big.glb',originalSha256:bigSha,sizeBytes:big.length,format:'GLB'}).entry;
    const corrupt=new Uint8Array(big); corrupt[corrupt.length-1]^=0xff;
    await putBlob('big-entry',new Blob([corrupt]));
    const incoming=appendVersion(blankEntry({name:'Big'}),
      {filename:'big.glb',originalSha256:bigSha,sizeBytes:big.length,format:'GLB'}).entry;
    const r=await persistImportedEntry([existing],incoming,new Blob([big]),{putBlob,getBlob});
    expect(r.blobAction).toBe('backfilled');
    expect(await sha256Hex(await (await getBlob('big-entry'))!.arrayBuffer())).toBe(bigSha);
  });

  it('invalid recorded originalSha256 never crashes and never establishes identity (round 3)',async ()=>{
    // Round 3 correction: identical invalid hashes are NOT the same asset.
    // The incoming file must become a NEW entry with its blob stored; the
    // legacy invalid-hash entry and its blob stay untouched. (Previously
    // this test wrongly expected action 'duplicate' + backfill.)
    const base=blankEntry({id:'bad-hash-entry',name:'Bad',category:'unknown'});
    const existing=appendVersion(base,{filename:'bad.glb',originalSha256:'not-a-hash',sizeBytes:fileBytes.length,format:'GLB'}).entry;
    await putBlob('bad-hash-entry',file());
    const incoming=appendVersion(blankEntry({name:'Bad'}),
      {filename:'bad.glb',originalSha256:'not-a-hash',sizeBytes:fileBytes.length,format:'GLB'}).entry;
    const r=await persistImportedEntry([existing],incoming,file(),{putBlob,getBlob});
    expect(r.action).toBe('created');
    expect(r.blobAction).toBe('stored');
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0].id).toBe('bad-hash-entry');
    expect(r.entries[0].versions).toHaveLength(1);
    expect(r.entry.versions).toHaveLength(1);
    const stored=await getBlob(r.entry.versions[0].blobKey);
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(fileBytes);
  });
});
