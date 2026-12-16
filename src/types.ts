/** MUSE-10 core types. Pure data — no DOM, no Three.js. */
export const CATEGORIES = ['character','weapon','armor','accessory','texture','animation','effect','environment','unknown'] as const;
export type Category = typeof CATEGORIES[number];
export type PairingStatus = 'VERIFIED'|'CANDIDATE'|'UNKNOWN';
export type IdentityStatus = 'UNKNOWN'|'CANDIDATE'|'CONFIRMED';
export type CheckStatus = 'PASS'|'WARNING'|'FAIL';

export interface TextureInfo { name:string; width:number; height:number; format?:string; embedded?:boolean; missing?:boolean }
export interface MaterialInfo { name:string; type:string; hasMap:boolean; transparent?:boolean; side?:string }
export interface MeshInfo { name:string; vertices:number; triangles:number; hasNormals:boolean; hasUVs:boolean; degenerateTriangles:number; skinned?:boolean }
export interface AnimationInfo { name:string; duration:number; tracks:number }
export interface ModelStats {
  fileName:string; format:string; fileSizeBytes:number; valid:boolean; parseError?:string|null;
  dimensions:{x:number;y:number;z:number}; center:{x:number;y:number;z:number};
  meshCount:number; vertexCount:number; triangleCount:number;
  meshes:MeshInfo[]; materials:MaterialInfo[]; textures:TextureInfo[];
  boneCount:number; boneNames:string[]; animations:AnimationInfo[];
  missingExternalRefs:string[]; upAxisSuspect?:boolean;
}
export interface ValidationCheck { id:string; label:string; status:CheckStatus; detail:string }
export interface ValidationReport { checks:ValidationCheck[]; pass:number; warning:number; fail:number; overall:CheckStatus }

export interface AssetVersion {
  version:number; filename:string;
  /** SHA-256 of the ORIGINAL imported file. Never overwritten by a processed file's hash. */
  originalSha256:string;
  /** SHA-256 of the processed/derivative file for this version, if any. Kept separate. */
  derivativeSha256:string|null;
  sizeBytes:number; format:string; importedAt:string; blobKey:string; note:string;
}
export interface LibraryEntry {
  id:string; name:string; category:Category; tags:string[]; favorite:boolean;
  identityStatus:IdentityStatus; pairingStatus:PairingStatus; pairedTextureId:string|null;
  versions:AssetVersion[]; currentVersion:number;
  stats:ModelStats|null; validation:ValidationReport|null;
  note:string; sample:boolean; origin:'procedural'|'external'|'user'; attribution?:string; createdAt:string; updatedAt:string;
  /** Unknown `muse10` extension fields from an imported manifest, preserved
   *  verbatim and re-exported (never silently discarded). Known fields are
   *  modelled above and always win over same-named extension keys. */
  extension?:Record<string,unknown>;
}
export interface HistoryEntry { at:string; action:string; detail:string }
export function newId(prefix='asset'):string{
  const r = typeof crypto!=='undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0,8) : Math.random().toString(36).slice(2,10);
  return `${prefix}-${Date.now().toString(36)}-${r}`;
}
export function blankEntry(p:Partial<LibraryEntry>&{name:string}):LibraryEntry{
  const now=new Date().toISOString();
  return { id:p.id??newId(), name:p.name, category:p.category??'unknown', tags:p.tags?[...p.tags]:[],
    favorite:p.favorite??false, identityStatus:p.identityStatus??'UNKNOWN',
    pairingStatus:p.pairingStatus??'UNKNOWN', pairedTextureId:p.pairedTextureId??null,
    versions:p.versions?p.versions.map(v=>({...v})):[], currentVersion:p.currentVersion??0,
    stats:p.stats??null, validation:p.validation??null, note:p.note??'', sample:p.sample??false, origin:p.origin??(p.sample?'procedural':'user'), attribution:p.attribution,
    createdAt:p.createdAt??now, updatedAt:p.updatedAt??now,
    ...(p.extension&&Object.keys(p.extension).length?{extension:{...p.extension}}:{}) };
}
