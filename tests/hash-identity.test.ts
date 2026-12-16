import 'fake-indexeddb/auto';
import { describe,it,expect } from 'vitest';
import { blankEntry } from '../src/types';
import type { LibraryEntry } from '../src/types';
import { appendVersion, upsertImportedEntry, mergeLibrary } from '../src/library';
import { persistImportedEntry } from '../src/importer';
import { putBlob, getBlob } from '../src/storage';
import { sha256Hex } from '../src/sha';

/* P1 round 3 (ChatGPT review of PR #2): invalid SHA-256 must never
 * establish asset identity. sameHash("not-a-hash","not-a-hash") and
 * sameHash("","") used to return true, so malformed originalSha256
 * values could merge unrelated entries. Required rule:
 *  - original SHA identity: BOTH values must be valid SHA-256, compared
 *    case-insensitively only after validation. Invalid/empty/null/
 *    missing never match.
 *  - optional derivative SHA: both absent (null/undefined) may match;
 *    if either is present (empty string counts as present), both must
 *    be valid SHA-256 and match case-insensitively. */

const VALID_A='a'.repeat(64);
const VALID_B='b'.repeat(64);
const entryWith=(id:string,originalSha256:unknown,derivativeSha256:unknown=null):LibraryEntry=>{
  const e=blankEntry({id,name:id,category:'unknown'});
  return appendVersion(e,{filename:`${id}.glb`,
    originalSha256:originalSha256 as string,
    derivativeSha256:derivativeSha256 as string|null,
    sizeBytes:10,format:'GLB'}).entry;
};

describe('P1 round 3: invalid original SHA never establishes identity (upsert)',()=>{
  it.each([
    ['identical invalid strings','not-a-hash','not-a-hash'],
    ['empty strings','',''],
    ['missing (undefined) hashes',undefined,undefined],
    ['null hashes',null,null],
    ['whitespace-padded valid hash',` ${VALID_A} `,` ${VALID_A} `],
    ['63-char hex','a'.repeat(63),'a'.repeat(63)],
    ['65-char hex','a'.repeat(65),'a'.repeat(65)],
    ['64-char non-hex','g'.repeat(64),'g'.repeat(64)],
    ['invalid vs valid','not-a-hash',VALID_A],
  ])('%s do not merge entries',(_label,existingHash,incomingHash)=>{
    const existing=entryWith('existing-entry',existingHash);
    existing.attribution='existing provenance';
    const incoming=entryWith('incoming-entry',incomingHash);
    const r=upsertImportedEntry([existing],incoming);
    expect(r.action).toBe('created');            // NOT duplicate / version-appended
    expect(r.entries).toHaveLength(2);           // unrelated entries stay separate
    expect(r.entries[0].id).toBe('existing-entry');
    expect(r.entries[0].attribution).toBe('existing provenance'); // untouched
    expect(r.entries[0].versions).toHaveLength(1);
    expect(r.entry.id).toBe('incoming-entry');
  });

  it('valid uppercase/lowercase original SHA still matches (duplicate, no new entry/version)',()=>{
    const existing=entryWith('case-entry',VALID_A.toUpperCase());
    const incoming=entryWith('other-id',VALID_A);
    const r=upsertImportedEntry([existing],incoming);
    expect(r.action).toBe('duplicate');
    expect(r.entries).toHaveLength(1);
    expect(r.entry.id).toBe('case-entry');
    expect(r.entry.versions).toHaveLength(1);
  });
});

describe('P1 round 3: derivative SHA version equality',()=>{
  it('two absent derivative hashes still match (exact duplicate)',()=>{
    const existing=entryWith('deriv-absent',VALID_A,null);
    const incoming=entryWith('deriv-absent-2',VALID_A,undefined);
    const r=upsertImportedEntry([existing],incoming);
    expect(r.action).toBe('duplicate');
    expect(r.entry.versions).toHaveLength(1);
  });

  it.each([
    ['identical invalid derivative hashes','not-a-hash','not-a-hash'],
    ['empty-string derivative hashes','',''],
    ['invalid vs valid derivative','not-a-hash',VALID_B],
    ['present vs absent derivative',VALID_B,null],
    ['absent vs present derivative',null,VALID_B],
  ])('%s do not establish a version match (version appended to same entry)',(_label,exDeriv,incDeriv)=>{
    const existing=entryWith('deriv-entry',VALID_A,exDeriv);
    const incoming=entryWith('deriv-entry-2',VALID_A,incDeriv);
    const r=upsertImportedEntry([existing],incoming);
    expect(r.entries).toHaveLength(1);           // original identity still matches
    expect(r.action).toBe('version-appended');   // but NOT an exact-version duplicate
    expect(r.entry.versions).toHaveLength(2);
  });

  it('valid derivative hashes match case-insensitively (exact duplicate)',()=>{
    const existing=entryWith('deriv-case',VALID_A,VALID_B.toUpperCase());
    const incoming=entryWith('deriv-case-2',VALID_A,VALID_B);
    const r=upsertImportedEntry([existing],incoming);
    expect(r.action).toBe('duplicate');
    expect(r.entry.versions).toHaveLength(1);
  });

  it('appendVersion: identical invalid original hashes are not a duplicate version',()=>{
    const existing=entryWith('append-entry','not-a-hash');
    const r=appendVersion(existing,{filename:'again.glb',originalSha256:'not-a-hash',
      sizeBytes:10,format:'GLB'});
    expect(r.duplicateOf).toBeNull();
    expect(r.entry.versions).toHaveLength(2);
  });
});

describe('P1 round 3: manifest merge identity',()=>{
  it('identical invalid original hashes, different ids: merge keeps entries separate',()=>{
    const existing=entryWith('merge-existing','not-a-hash');
    const incoming=entryWith('merge-incoming','not-a-hash');
    const merged=mergeLibrary([existing],[incoming]);
    expect(merged).toHaveLength(2);
    expect(merged.map(e=>e.id)).toEqual(['merge-existing','merge-incoming']);
  });

  it('empty original hashes, different ids: merge keeps entries separate',()=>{
    const merged=mergeLibrary([entryWith('merge-a','')],[entryWith('merge-b','')]);
    expect(merged).toHaveLength(2);
  });

  it('valid SHA case-insensitive merge still unions into one entry, no duplicate version',()=>{
    const existing=entryWith('merge-case',VALID_A.toUpperCase());
    const incoming=entryWith('merge-case-2',VALID_A);
    const merged=mergeLibrary([existing],[incoming]);
    expect(merged).toHaveLength(1);
    expect(merged[0].versions).toHaveLength(1);
  });

  it('same id + identical invalid hash: merges by ID only, invalid version not deduped by hash',()=>{
    // Identity here is the shared entry id (documented merge rule), never
    // the invalid hash; version equality is not established by it either.
    const existing=entryWith('same-id','not-a-hash');
    const incoming=entryWith('same-id','not-a-hash');
    const merged=mergeLibrary([existing],[incoming]);
    expect(merged).toHaveLength(1);
    expect(merged[0].versions).toHaveLength(2);
  });

  it('same id but conflicting VALID original SHAs: still separate entries (id reused)',()=>{
    const existing=entryWith('conflict-id',VALID_A);
    const incoming=entryWith('conflict-id',VALID_B);
    const merged=mergeLibrary([existing],[incoming]);
    expect(merged).toHaveLength(2);
  });
});

describe('P1 round 3: persist path — invalid hash cannot reach duplicate/backfill',()=>{
  it('existing + incoming both invalid originalSha256: new entry created, blob stored, existing untouched',async ()=>{
    const bytes=new TextEncoder().encode('round3-invalid-hash-fixture-bytes-0123456789');
    const realSha=await sha256Hex(bytes.buffer as ArrayBuffer);
    const existing=entryWith('bad-hash-existing','not-a-hash');
    existing.attribution='legacy provenance';
    await putBlob('bad-hash-existing',new Blob(['legacy-blob']));
    const incoming=entryWith('bad-hash-incoming','not-a-hash');
    const r=await persistImportedEntry([existing],incoming,new Blob([bytes]),{putBlob,getBlob});
    expect(r.action).toBe('created');            // NOT duplicate
    expect(r.blobAction).toBe('stored');         // NOT backfilled onto legacy entry
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0].id).toBe('bad-hash-existing');
    expect(r.entries[0].attribution).toBe('legacy provenance');
    expect(r.entries[0].versions).toHaveLength(1);
    expect(new TextDecoder().decode(await (await getBlob('bad-hash-existing'))!.arrayBuffer()))
      .toBe('legacy-blob');                      // legacy blob not overwritten
    const stored=await getBlob(r.entry.versions[0].blobKey);
    expect(await sha256Hex(await stored!.arrayBuffer())).toBe(realSha); // file actually saved
  });
});
