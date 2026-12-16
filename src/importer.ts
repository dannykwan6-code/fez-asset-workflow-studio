import type { LibraryEntry } from './types';
import { upsertImportedEntry, UpsertResult } from './library';

/** Blob persistence for file import (MUSE-10A, incl. PR #2 review P1).
 *  Extracted from main.ts importFile so the upsert + IndexedDB path is
 *  regression-testable without the DOM/Three.js viewer.
 *
 *  Duplicate rule (same original SHA-256, exact version already recorded):
 *  - existing version has a valid blob (blobKey set, blob present with the
 *    recorded size) => no new version, NO rewrite;
 *  - blob missing/corrupt (e.g. entry came from a manifest import, which
 *    carries metadata only) => the file is backfilled onto the EXISTING
 *    version record, allocating a blobKey first if it is empty. Entry ID,
 *    version history and provenance are preserved, no new version. */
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

export async function persistImportedEntry(
  entries:LibraryEntry[], incoming:LibraryEntry, file:Blob, store:BlobStore,
):Promise<PersistImportResult>{
  const upserted=upsertImportedEntry(entries,incoming);
  const entry=upserted.entry;
  if(upserted.action!=='duplicate'){
    await store.putBlob(entry.versions[entry.versions.length-1].blobKey,file);
    return {entries:upserted.entries,entry,action:upserted.action,blobAction:'stored'};
  }
  // Duplicate: locate the exact existing version this file duplicates.
  const inc=incoming.versions[incoming.versions.length-1];
  const version=entry.versions.find(v=>v.originalSha256===inc.originalSha256
    &&(v.derivativeSha256??null)===(inc.derivativeSha256??null))
    ??entry.versions[entry.versions.length-1];
  const existing=version.blobKey?await store.getBlob(version.blobKey):null;
  if(existing&&existing.size===file.size)
    return {entries:upserted.entries,entry,action:'duplicate',blobAction:'duplicate-valid'};
  // Backfill: allocate a key if empty, write the file, persist the key on
  // the existing version record (no new version, identity preserved).
  const blobKey=version.blobKey||allocateBlobKey(entry.id,version.version);
  await store.putBlob(blobKey,file);
  const updated:LibraryEntry={...entry,updatedAt:new Date().toISOString(),
    versions:entry.versions.map(v=>v===version?{...v,blobKey}:v)};
  return {entries:upserted.entries.map(e=>e.id===entry.id?updated:e),
    entry:updated,action:'duplicate',blobAction:'backfilled'};
}
