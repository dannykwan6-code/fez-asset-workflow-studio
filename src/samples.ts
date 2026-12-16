import * as THREE from 'three';
/** Procedural SAMPLE assets — generated in code, NOT FEZ assets, freely usable. */
export function canvasTexture(w:number,h:number,draw:(g:CanvasRenderingContext2D,w:number,h:number)=>void,name:string):THREE.CanvasTexture{
  const cv=document.createElement('canvas'); cv.width=w; cv.height=h;
  draw(cv.getContext('2d')!,w,h);
  const t=new THREE.CanvasTexture(cv); t.name=name; t.colorSpace=THREE.SRGBColorSpace; return t;
}
export const checkerTexture=(w=256,h=256,name='sample-checker')=>canvasTexture(w,h,(g)=>{
  const n=8; for(let y=0;y<n;y++)for(let x=0;x<n;x++){ g.fillStyle=(x+y)%2?'#3a6ea5':'#e8eef4'; g.fillRect(x*w/n,y*h/n,w/n,h/n);} },name);

export interface SampleDef { kind:string; label:string; category:string; build:()=>{root:THREE.Group;animations:THREE.AnimationClip[]} }
function box(name:string,w:number,h:number,d:number,color:number,x=0,y=0,z=0,tex?:THREE.Texture){
  const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),
    new THREE.MeshStandardMaterial({name:name+'-mat',color,map:tex??null,roughness:0.7}));
  m.name=name; m.position.set(x,y,z); return m;
}
export const SAMPLES:SampleDef[]=[
 { kind:'character',label:'Sample rigged character (procedural, SAMPLE_NOT_FEZ)',category:'character',build(){
   const root=new THREE.Group(); root.name='sample-character';
   const tex=checkerTexture(256,256,'sample-character-tex');
   // Skinned capsule-ish body: cylinder with 3 bones, weights by height.
   const geo=new THREE.CylinderGeometry(0.32,0.38,1.5,12,6);
   const pos=geo.getAttribute('position'); const skinIdx:number[]=[]; const skinW:number[]=[];
   for(let i=0;i<pos.count;i++){ const y=pos.getY(i); const t=(y+0.75)/1.5;
     const b=t<0.4?0:t<0.75?1:2; skinIdx.push(b,0,0,0); skinW.push(1,0,0,0); }
   geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(skinIdx,4));
   geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(skinW,4));
   const body=new THREE.SkinnedMesh(geo,new THREE.MeshStandardMaterial({name:'body-mat',map:tex,roughness:0.6}));
   body.name='body'; body.position.y=0.95;
   const hips=new THREE.Bone(); hips.name='hips'; hips.position.y=0.2;
   const spine=new THREE.Bone(); spine.name='spine'; spine.position.y=0.55;
   const head=new THREE.Bone(); head.name='head'; head.position.y=0.55;
   const armL=new THREE.Bone(); armL.name='arm.L'; armL.position.set(0.4,0.45,0);
   const armR=new THREE.Bone(); armR.name='arm.R'; armR.position.set(-0.4,0.45,0);
   hips.add(spine); spine.add(head,armL,armR);
   body.add(hips); body.bind(new THREE.Skeleton([hips,spine,head,armL,armR]));
   const headMesh=box('head-mesh',0.42,0.42,0.42,0xd9a066,0,1.95,0);
   root.add(body,headMesh);
   const wave=new THREE.AnimationClip('wave',1.6,[
     new THREE.QuaternionKeyframeTrack('arm.R.quaternion',[0,0.4,0.8,1.2,1.6],
       [0,0,0,1, 0,0,0.7,0.71, 0,0,0.3,0.95, 0,0,0.7,0.71, 0,0,0,1]),
     new THREE.VectorKeyframeTrack('spine.position',[0,0.8,1.6],[0,0.55,0, 0,0.6,0, 0,0.55,0]),
   ]);
   const idle=new THREE.AnimationClip('idle',2,[
     new THREE.VectorKeyframeTrack('hips.position',[0,1,2],[0,0.2,0, 0,0.24,0, 0,0.2,0])]);
   return {root,animations:[wave,idle]};
 }},
 { kind:'weapon',label:'Sample weapon — sword prop (procedural, SAMPLE_NOT_FEZ)',category:'weapon',build(){
   const root=new THREE.Group(); root.name='sample-sword';
   const blade=box('blade',0.07,1.15,0.02,0xc7d3de,0,0.85,0);
   const tip=new THREE.Mesh(new THREE.ConeGeometry(0.05,0.22,4),
     new THREE.MeshStandardMaterial({name:'blade-mat',color:0xc7d3de,metalness:0.8,roughness:0.3}));
   tip.name='tip'; tip.position.y=1.53; tip.rotation.y=Math.PI/4; tip.scale.z=0.3;
   root.add(blade,tip,box('guard',0.34,0.05,0.07,0xb08a3c,0,0.26,0),
     box('grip',0.06,0.26,0.06,0x5a3d22,0,0.11,0),box('pommel',0.1,0.08,0.1,0xb08a3c,0,-0.04,0));
   return {root,animations:[]};
 }},
 { kind:'environment',label:'Sample environment — stone arch prop (procedural, SAMPLE_NOT_FEZ)',category:'environment',build(){
   const root=new THREE.Group(); root.name='sample-arch';
   const tex=checkerTexture(256,256,'sample-stone-tex');
   root.add(box('pillar-L',0.5,2.6,0.5,0x9aa3ab,-1.1,1.3,0,tex),
     box('pillar-R',0.5,2.6,0.5,0x9aa3ab,1.1,1.3,0,tex),
     box('lintel',3.0,0.5,0.6,0x8b949d,0,2.85,0,tex),
     box('base',3.4,0.18,1.4,0x7d868f,0,0.09,0,tex));
   return {root,animations:[]};
 }},
 { kind:'flawed',label:'⚠ DELIBERATELY FLAWED sample — huge scale, NPOT texture, missing UVs (for validation demo)',category:'unknown',build(){
   const root=new THREE.Group(); root.name='sample-flawed';
   const tex=checkerTexture(300,180,'flawed-npot-tex'); // non-power-of-two
   const geo=new THREE.BoxGeometry(2,2,2); geo.deleteAttribute('uv'); // missing UVs
   const m=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({name:'flawed-mat',map:tex}));
   m.name='flawed-cube'; root.add(m); root.scale.setScalar(600); // huge scale -> FAIL
   return {root,animations:[]};
 }},
];
