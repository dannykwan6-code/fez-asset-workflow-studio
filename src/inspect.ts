import * as THREE from 'three';
import type { ModelStats, MeshInfo, MaterialInfo, TextureInfo } from './types';

/** Traverse a loaded Three.js scene into plain ModelStats. */
export function inspectScene(root:THREE.Object3D, meta:{fileName:string;format:string;fileSizeBytes:number;animations:THREE.AnimationClip[];missingExternalRefs?:string[]}):ModelStats{
  const meshes:MeshInfo[]=[]; const materials=new Map<string,MaterialInfo>();
  const textures=new Map<string,TextureInfo>(); const boneNames:string[]=[];
  let vertexCount=0, triangleCount=0;
  root.updateMatrixWorld(true);
  root.traverse(o=>{
    if((o as THREE.Bone).isBone) boneNames.push(o.name||'(unnamed bone)');
    const mesh=o as THREE.Mesh;
    if(mesh.isMesh){
      const g=mesh.geometry as THREE.BufferGeometry;
      const pos=g.getAttribute('position');
      const verts=pos?pos.count:0;
      const tris=g.index?g.index.count/3:(verts/3);
      // Degenerate triangles: zero-area via repeated indices / coincident verts (sampled cap).
      let degen=0;
      if(g.index&&pos){
        const idx=g.index.array; const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
        const cap=Math.min(idx.length,300000);
        for(let i=0;i<cap;i+=3){
          a.fromBufferAttribute(pos,idx[i]); b.fromBufferAttribute(pos,idx[i+1]); c.fromBufferAttribute(pos,idx[i+2]);
          if(a.equals(b)||b.equals(c)||a.equals(c)) degen++;
        }
        if(idx.length>cap) degen=Math.round(degen*idx.length/cap);
      }
      meshes.push({name:mesh.name||'(unnamed mesh)',vertices:verts,triangles:Math.floor(tris),
        hasNormals:!!g.getAttribute('normal'),hasUVs:!!g.getAttribute('uv'),
        degenerateTriangles:degen,skinned:!!(mesh as THREE.SkinnedMesh).isSkinnedMesh});
      vertexCount+=verts; triangleCount+=Math.floor(tris);
      const mats=Array.isArray(mesh.material)?mesh.material:[mesh.material];
      for(const m of mats){
        if(!m) continue;
        const std=m as THREE.MeshStandardMaterial;
        materials.set(m.uuid,{name:m.name||'(unnamed material)',type:m.type,hasMap:!!std.map,
          transparent:!!m.transparent,side:m.side===THREE.DoubleSide?'double':m.side===THREE.BackSide?'back':'front'});
        for(const key of ['map','normalMap','roughnessMap','metalnessMap','emissiveMap','aoMap'] as const){
          const tex=(std as unknown as Record<string,THREE.Texture|undefined>)[key];
          if(tex){
            const img=tex.image as {width?:number;height?:number}|undefined;
            textures.set(tex.uuid,{name:tex.name||key,width:img?.width??0,height:img?.height??0,
              embedded:true,missing:!img||!img.width});
          }
        }
      }
    }
  });
  const box=new THREE.Box3().setFromObject(root);
  const size=new THREE.Vector3(), center=new THREE.Vector3();
  if(box.isEmpty()){ size.set(0,0,0); center.set(0,0,0); } else { box.getSize(size); box.getCenter(center); }
  return { fileName:meta.fileName, format:meta.format, fileSizeBytes:meta.fileSizeBytes, valid:true, parseError:null,
    dimensions:{x:size.x,y:size.y,z:size.z}, center:{x:center.x,y:center.y,z:center.z},
    meshCount:meshes.length, vertexCount, triangleCount, meshes,
    materials:[...materials.values()], textures:[...textures.values()],
    boneCount:boneNames.length, boneNames,
    animations:meta.animations.map(a=>({name:a.name,duration:a.duration,tracks:a.tracks.length})),
    missingExternalRefs:meta.missingExternalRefs??[],
    upAxisSuspect:size.z>size.y*2&&size.y>0 };
}
export function invalidStats(fileName:string,format:string,size:number,err:string):ModelStats{
  return {fileName,format,fileSizeBytes:size,valid:false,parseError:err,
    dimensions:{x:0,y:0,z:0},center:{x:0,y:0,z:0},meshCount:0,vertexCount:0,triangleCount:0,
    meshes:[],materials:[],textures:[],boneCount:0,boneNames:[],animations:[],missingExternalRefs:[]};
}
/** Bone hierarchy as nested plain tree for the UI. */
export interface BoneNode { name:string; children:BoneNode[] }
export function boneTree(root:THREE.Object3D):BoneNode[]{
  const build=(o:THREE.Object3D):BoneNode[]=>o.children.flatMap(ch=>{
    const kids=build(ch);
    return (ch as THREE.Bone).isBone?[{name:ch.name||'(unnamed bone)',children:kids}]:kids;
  });
  return build(root);
}
