import type { LibraryEntry, AssetVersion } from './types';
import { upsertImportedEntry, UpsertResult, sameOriginalHash, sameDerivativeHash } from './library';
import { sha256Hex, isValidSha256 } from './sha';

/** Blob persistence for file import (MUSE-10A, incl. PR #2 review P1s).
 *  Extracted from main.ts importFile so the upsert + IndexedDB path is
 *  regression-testable without the DOM/Three.js viewer.
 *
 *  Duplicate rule (same original SHA-256, exact version already recorded):
 *  - existing version has a HASH-VERIFIED valid blob (blobKey set, blob
 *    present, and SHA-256 of its bytes equals the hash of the file that
 *    version's blobKey stores — derivativeSha256 for a derivative-bearing
 *    version, originalSha256 otherwise; size alone never proves
 *    integrity, hash comparison is case-insensitive) => no new version,
 *    NO rewrite;
 *  - blob missing, size-mismatched, hash-mismatched (same-size corruption
 *    included), or unreadable/unhashable (e.g. entry came from a manifest
 *    import, which carries metadata only) => the file is backfilled onto
 *    the EXISTING version record, allocating a blobKey first if it is
 *    empty. Entry ID, version history and provenance are preserved, no
 *    new version. A read/hash failure is treated as "not proven valid"
 *    and repaired by backfill; a failure of the backfill WRITE itself
 *    still propagates to the caller.
 *  - a recorded blobKey that another entry/version also claims (stale or
 *    hostile manifest) is never overwritten: backfill/store allocates a
 *    fresh key owned by this version instead, leaving the other blob
 *    untouched. */
export interface BlobStore {
  putBlob:(key:string,blob:Blob)=>Promise<unknown>;
  getBlob:(key:string)=>Promise<Blob|null>;
}
export interface PersistImportResult {
  entries:LibraryEntry[]; entry:LibraryEntry;
  action:UpsertResult['action'];
  blobAction:'stored'|'duplicate-valid'|'backfilled';
}

/** Same allocation scheme as appendVersion: v1 => entry id, else id@vN. */
const allocateBlobKey=(entryId:string,version:number)=>version<=1?entryId:`${entryId}@v${version}`;

/** Keys claimed by every version except `except` (identity comparison). */
function claimedKeys(entries:LibraryEntry[],except:AssetVersion):Set<string>{
  const used=new Set<string>();
  for(const e of entries) for(const v of e.versions)
    if(v!==except&&v.blobKey) used.add(v.blobKey);
  return used;
}
/** A key this version may safely write: its recorded key if unclaimed by
 *  others, else a freshly allocated unique key. */
function ownBlobKey(entries:LibraryEntry[],entry:LibraryEntry,version:AssetVersion):string{
  const claimed=claimedKeys(entries,version);
  if(version.blobKey&&!claimed.has(version.blobKey)) return version.blobKey;
  const base=allocateBlobKey(entry.id,version.version);
  let key=base;
  for(let i=2;claimed.has(key);i++) key=`${base}#${i}`;
  return key;
}
function withBlobKey(entries:LibraryEntry[],entry:LibraryEntry,version:AssetVersion,blobKey:string){
  const updated:LibraryEntry={...entry,updatedAt:new Date().toISOString(),
    versions:entry.versions.map(v=>v===version?{...v,blobKey}:v)};
  return {entries:entries.map(e=>e.id===entry.id?updated:e),entry:updated};
}

export async function persistImportedEntry(
  entries:LibraryEntry[], incoming:LibraryEntry, file:Blob, store:BlobStore,
):Promise<PersistImportResult>{
  const upserted=upsertImportedEntry(entries,incoming);
  const entry=upserted.entry;
  if(upserted.action!=='duplicate'){
    const version=entry.versions[entry.versions.length-1];
    const blobKey=ownBlobKey(upserted.entries,entry,version);
    await store.putBlob(blobKey,file);
    if(blobKey===version.blobKey)
      return {entries:upserted.entries,entry,action:upserted.action,blobAction:'stored'};
    const fixed=withBlobKey(upserted.entries,entry,version,blobKey);
    return {...fixed,action:upserted.action,blobAction:'stored'};
  }
  // Duplicate: locate the exact existing version this file duplicates
  // (original + derivative pair, hash comparison case-insensitive).
  const inc=incoming.versions[incoming.versions.length-1];
  const version=entry.versions.find(v=>sameOriginalHash(v.originalSha256,inc.originalSha256)
    &&sameDerivativeHash(v.derivativeSha256,inc.derivativeSha256))
    ??entry.versions[entry.versions.length-1];
  // The blob stored under this version's key is the derivative file when
  // the version is derivative-bearing, else the original file.
  const expectedHash=version.derivativeSha256??version.originalSha256;
  // Duplicate-valid requires proof: read the stored bytes and compare
  // their SHA-256 with the expected hash. Any doubt (missing blob, size
  // mismatch, hash mismatch, invalid recorded hash, read/hash error)
  // => backfill.
  let duplicateValid=false;
  if(version.blobKey&&isValidSha256(expectedHash)){
    try{
      const existing=await store.getBlob(version.blobKey);
      if(existing&&existing.size===file.size)
        duplicateValid=(await sha256Hex(await existing.arrayBuffer()))
          ===expectedHash.toLowerCase();
    }catch{ duplicateValid=false; }
  }
  if(duplicateValid)
    return {entries:upserted.entries,entry,action:'duplicate',blobAction:'duplicate-valid'};
  // Backfill onto the existing version record (no new version, identity
  // preserved), never overwriting a key another version claims.
  const blobKey=ownBlobKey(upserted.entries,entry,version);
  await store.putBlob(blobKey,file);
  const fixed=withBlobKey(upserted.entries,entry,version,blobKey);
  return {...fixed,action:'duplicate',blobAction:'backfilled'};
}
