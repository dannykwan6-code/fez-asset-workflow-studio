import { describe,it,expect } from 'vitest';
import { existsSync } from 'node:fs';
import { blankEntry } from '../src/types';
import { appendVersion, exportManifest } from '../src/library';
import { validateModel } from '../src/validation';
/**
 * Parser-level compatibility with the REAL MUSE-06 code (read-only import).
 * The true UI round-trip is proven separately by scripts/verify.mjs driving
 * MUSE-06's actual import UI. Skipped only if the sibling project is absent
 * (e.g. this zip unpacked standalone).
 */
const M06='../../fez-asset-browser/src/catalog.ts';
const present=existsSync(new URL(M06,import.meta.url));
describe.skipIf(!present)('MUSE-06 parser compatibility (real sibling code, read-only)',()=>{
  it('MUSE-06 parseCatalogOrManifest accepts MUSE-10 package, fields preserved',async()=>{
    const m06=await import(/* @vite-ignore */ M06);
    let model=blankEntry({name:'External Fox',category:'character',origin:'external',attribution:'Fox CC0/CC-BY'});
    model=appendVersion(model,{filename:'Fox.glb',originalSha256:'a'.repeat(64),sizeBytes:162852,format:'GLB'}).entry;
    let tex=blankEntry({name:'Avocado_baseColor',category:'texture',origin:'external'});
    tex=appendVersion(tex,{filename:'Avocado_baseColor.png',originalSha256:'b'.repeat(64),sizeBytes:99,format:'PNG'}).entry;
    model.pairedTextureId=tex.id; model.pairingStatus='CANDIDATE';
    const pkg=JSON.parse(JSON.stringify(exportManifest([model,tex])));
    const result=m06.parseCatalogOrManifest(pkg);
    expect(result.ok).toBe(true); expect(result.errors).toEqual([]);
    const fox=result.entries.find((e:any)=>e.name==='External Fox');
    expect(fox.type).toBe('character');
    expect(fox.originalSha256).toBe('a'.repeat(64));
    expect(fox.pairingStatus).toBe('CANDIDATE'); // not upgraded
    expect(fox.pairedTextureId).toBeTruthy();
    expect(fox.note).toContain('Attribution: Fox');
    expect(fox.tags).toContain('origin:external');
  });
  it('negative control: corrupted package produces MUSE-06 errors',async()=>{
    const m06=await import(/* @vite-ignore */ M06);
    const result=m06.parseCatalogOrManifest({entries:[{name:'x',type:'armor',originalSha256:'nope'}]});
    expect(result.errors.length).toBeGreaterThanOrEqual(2);
  });
});
