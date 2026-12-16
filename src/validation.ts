import { THRESHOLDS, Thresholds } from './config';
import type { ModelStats, ValidationCheck, ValidationReport, CheckStatus } from './types';

export const isPowerOfTwo=(n:number)=>n>0&&(n&(n-1))===0;
const c=(id:string,label:string,status:CheckStatus,detail:string):ValidationCheck=>({id,label,status,detail});

/** Pure validation over ModelStats — fully unit-testable, boundary-tested. */
export function validateModel(s:ModelStats, t:Thresholds=THRESHOLDS, opts:{expectSkeleton?:boolean;expectAnimation?:boolean}={}):ValidationReport{
  const checks:ValidationCheck[]=[];
  checks.push(s.valid
    ? c('file-validity','File validity','PASS',`${s.format} parsed OK (${s.fileSizeBytes.toLocaleString()} bytes)`)
    : c('file-validity','File validity','FAIL',s.parseError??'File could not be parsed'));
  if(!s.valid) return finish(checks);

  const missing=[...s.missingExternalRefs, ...s.textures.filter(x=>x.missing).map(x=>x.name)];
  checks.push(missing.length
    ? c('missing-textures','Missing textures / external refs','FAIL',`Missing: ${[...new Set(missing)].join(', ')}`)
    : c('missing-textures','Missing textures / external refs','PASS', s.textures.length?`${s.textures.length} texture(s), none missing`:'No textures referenced'));

  const badMat=s.materials.filter(m=>/shader|raw/i.test(m.type));
  checks.push(s.materials.length===0
    ? c('materials','Material compatibility','WARNING','No materials found — model will render with defaults')
    : badMat.length
      ? c('materials','Material compatibility','WARNING',`Custom shader material(s) may not export cleanly: ${badMat.map(m=>m.name).join(', ')}`)
      : c('materials','Material compatibility','PASS',`${s.materials.length} material(s): ${[...new Set(s.materials.map(m=>m.type))].join(', ')}`));

  const empty=s.meshes.filter(m=>m.vertices===0||m.triangles===0);
  const noNormals=s.meshes.filter(m=>m.triangles>0&&!m.hasNormals);
  const noUVs=s.meshes.filter(m=>m.triangles>0&&!m.hasUVs);
  const degen=s.meshes.reduce((a,m)=>a+m.degenerateTriangles,0);
  const ratio=s.triangleCount?degen/s.triangleCount:0;
  if(s.meshCount===0||empty.length===s.meshCount)
    checks.push(c('mesh-integrity','Mesh integrity','FAIL','No non-empty mesh geometry'));
  else if(ratio>t.degenerateFailRatio)
    checks.push(c('mesh-integrity','Mesh integrity','FAIL',`${degen} degenerate triangles (${(ratio*100).toFixed(1)}% > ${(t.degenerateFailRatio*100)}% fail threshold)`));
  else if(empty.length||noNormals.length||noUVs.length||ratio>t.degenerateWarnRatio)
    checks.push(c('mesh-integrity','Mesh integrity','WARNING',[
      empty.length?`${empty.length} empty mesh(es)`:null,
      noNormals.length?`${noNormals.length} mesh(es) missing normals`:null,
      noUVs.length?`${noUVs.length} mesh(es) missing UVs`:null,
      ratio>t.degenerateWarnRatio?`${degen} degenerate triangles`:null].filter(Boolean).join('; ')));
  else checks.push(c('mesh-integrity','Mesh integrity','PASS',`${s.meshCount} mesh(es), normals + UVs present, no degenerate triangles`));

  const maxDim=Math.max(s.dimensions.x,s.dimensions.y,s.dimensions.z);
  if(maxDim<=0) checks.push(c('scale','Scale & orientation','FAIL','Bounding box has zero size'));
  else if(maxDim>t.dimensionFail) checks.push(c('scale','Scale & orientation','FAIL',`Largest dimension ${maxDim.toFixed(2)} > ${t.dimensionFail} (fail) — likely unit error (cm vs m?)`));
  else if(maxDim>t.dimensionWarn) checks.push(c('scale','Scale & orientation','WARNING',`Largest dimension ${maxDim.toFixed(2)} > ${t.dimensionWarn} (warn)`));
  else if(maxDim<t.dimensionTinyWarn) checks.push(c('scale','Scale & orientation','WARNING',`Largest dimension ${maxDim} < ${t.dimensionTinyWarn} — suspiciously tiny`));
  else if(s.upAxisSuspect) checks.push(c('scale','Scale & orientation','WARNING','Depth >> height — possible Z-up model in a Y-up pipeline'));
  else checks.push(c('scale','Scale & orientation','PASS',`Dimensions ${s.dimensions.x.toFixed(2)} × ${s.dimensions.y.toFixed(2)} × ${s.dimensions.z.toFixed(2)}`));

  checks.push(s.triangleCount>t.trianglesFail
    ? c('polygons','Polygon count','FAIL',`${s.triangleCount.toLocaleString()} triangles > ${t.trianglesFail.toLocaleString()} (fail)`)
    : s.triangleCount>t.trianglesWarn
      ? c('polygons','Polygon count','WARNING',`${s.triangleCount.toLocaleString()} triangles > ${t.trianglesWarn.toLocaleString()} (warn)`)
      : c('polygons','Polygon count','PASS',`${s.triangleCount.toLocaleString()} triangles, ${s.vertexCount.toLocaleString()} vertices`));

  if(!s.textures.length) checks.push(c('texture-dims','Texture dimensions','PASS','No textures to check'));
  else{
    const oversize=s.textures.filter(x=>Math.max(x.width,x.height)>t.textureDimFail);
    const big=s.textures.filter(x=>Math.max(x.width,x.height)>t.textureDimWarn);
    const npot=s.textures.filter(x=>x.width>0&&(!isPowerOfTwo(x.width)||!isPowerOfTwo(x.height)));
    checks.push(oversize.length
      ? c('texture-dims','Texture dimensions','FAIL',oversize.map(x=>`${x.name} ${x.width}×${x.height}`).join(', ')+` exceeds ${t.textureDimFail}`)
      : (big.length||npot.length)
        ? c('texture-dims','Texture dimensions','WARNING',[...big.map(x=>`${x.name} ${x.width}×${x.height} > ${t.textureDimWarn}`),...npot.map(x=>`${x.name} ${x.width}×${x.height} non-power-of-two`)].join('; '))
        : c('texture-dims','Texture dimensions','PASS',s.textures.map(x=>`${x.name} ${x.width}×${x.height}`).join(', ')));
  }

  checks.push(s.boneCount>0
    ? c('skeleton','Skeleton availability','PASS',`${s.boneCount} bone(s)`)
    : c('skeleton','Skeleton availability',opts.expectSkeleton?'FAIL':'WARNING','No skeleton / bones found'));
  checks.push(s.animations.length
    ? c('animation','Animation availability','PASS',s.animations.map(a=>`${a.name} (${a.duration.toFixed(2)}s)`).join(', '))
    : c('animation','Animation availability',opts.expectAnimation?'FAIL':'WARNING','No animation clips found'));

  checks.push(s.fileSizeBytes>t.fileSizeFailBytes
    ? c('file-size','File size / performance','FAIL',`${(s.fileSizeBytes/1048576).toFixed(1)} MB > ${t.fileSizeFailBytes/1048576} MB (fail)`)
    : s.fileSizeBytes>t.fileSizeWarnBytes
      ? c('file-size','File size / performance','WARNING',`${(s.fileSizeBytes/1048576).toFixed(1)} MB > ${t.fileSizeWarnBytes/1048576} MB (warn)`)
      : c('file-size','File size / performance','PASS',`${(s.fileSizeBytes/1024).toFixed(1)} KB`));
  return finish(checks);
}
function finish(checks:ValidationCheck[]):ValidationReport{
  const pass=checks.filter(x=>x.status==='PASS').length;
  const warning=checks.filter(x=>x.status==='WARNING').length;
  const fail=checks.filter(x=>x.status==='FAIL').length;
  return {checks,pass,warning,fail,overall:fail?'FAIL':warning?'WARNING':'PASS'};
}
