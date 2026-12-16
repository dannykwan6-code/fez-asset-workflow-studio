/** Pure preparation helpers + canvas texture conversion (browser). */
export function resizedDims(w:number,h:number,maxDim:number,forcePOT=false):{width:number;height:number}{
  if(w<=0||h<=0||maxDim<=0) return {width:Math.max(1,w),height:Math.max(1,h)};
  const scale=Math.min(1,maxDim/Math.max(w,h));
  let width=Math.max(1,Math.round(w*scale)), height=Math.max(1,Math.round(h*scale));
  if(forcePOT){ const pot=(n:number)=>Math.max(1,2**Math.round(Math.log2(n))); width=pot(width); height=pot(height); }
  return {width,height};
}
export type TexFormat='image/png'|'image/jpeg'|'image/webp';
export async function convertTexture(blob:Blob,maxDim:number,format:TexFormat,forcePOT=false,quality=0.9):
  Promise<{blob:Blob;width:number;height:number;origWidth:number;origHeight:number}>{
  const bmp=await createImageBitmap(blob);
  const {width,height}=resizedDims(bmp.width,bmp.height,maxDim,forcePOT);
  const canvas=document.createElement('canvas'); canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext('2d')!; ctx.drawImage(bmp,0,0,width,height);
  const out=await new Promise<Blob>((res,rej)=>canvas.toBlob(b=>b?res(b):rej(new Error('canvas encode failed')),format,quality));
  return {blob:out,width,height,origWidth:bmp.width,origHeight:bmp.height};
}
export interface BatchItem<T>{ name:string; run:()=>Promise<T> }
export interface BatchResult<T>{ name:string; ok:boolean; value?:T; error?:string }
/** Sequential batch with per-file results; one failure never aborts the queue. */
export async function runBatch<T>(items:BatchItem<T>[],onProgress?:(done:number,total:number,r:BatchResult<T>)=>void):Promise<BatchResult<T>[]>{
  const results:BatchResult<T>[]=[];
  for(const item of items){
    try{ const value=await item.run(); const r={name:item.name,ok:true,value}; results.push(r); onProgress?.(results.length,items.length,r); }
    catch(err){ const r={name:item.name,ok:false,error:err instanceof Error?err.message:String(err)}; results.push(r); onProgress?.(results.length,items.length,r); }
  }
  return results;
}
