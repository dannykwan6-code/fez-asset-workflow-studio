/** localStorage (metadata+history) + IndexedDB (file blobs). Own keys/DB —
    never touches MUSE-06 storage. */
import type { LibraryEntry, HistoryEntry } from './types';
const LS='fez-asset-workflow-studio-v1', LS_HIST='fez-asset-workflow-studio-history-v1';
const DB='fez-asset-workflow-studio', STORE='blobs';
export function saveLibrary(entries:LibraryEntry[]):void{ try{localStorage.setItem(LS,JSON.stringify(entries));}catch(e){console.warn('save failed',e);} }
export function loadLibrary():LibraryEntry[]|null{ try{const r=localStorage.getItem(LS); if(!r)return null; const p=JSON.parse(r); return Array.isArray(p)?p:null;}catch{return null;} }
export function saveHistory(h:HistoryEntry[]):void{ try{localStorage.setItem(LS_HIST,JSON.stringify(h.slice(-200)));}catch{} }
export function loadHistory():HistoryEntry[]{ try{const r=localStorage.getItem(LS_HIST); const p=r?JSON.parse(r):[]; return Array.isArray(p)?p:[];}catch{return [];} }
function openDb():Promise<IDBDatabase>{ return new Promise((res,rej)=>{ const q=indexedDB.open(DB,1);
  q.onupgradeneeded=()=>{ if(!q.result.objectStoreNames.contains(STORE)) q.result.createObjectStore(STORE); };
  q.onsuccess=()=>res(q.result); q.onerror=()=>rej(q.error); }); }
async function withStore<T>(mode:IDBTransactionMode,fn:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await openDb();
  return new Promise<T>((res,rej)=>{ const tx=db.transaction(STORE,mode); const req=fn(tx.objectStore(STORE));
    req.onsuccess=()=>res(req.result); req.onerror=()=>rej(req.error); tx.oncomplete=()=>db.close(); tx.onerror=()=>rej(tx.error); });
}
export const putBlob=(k:string,b:Blob)=>withStore('readwrite',s=>s.put(b,k));
export async function getBlob(k:string):Promise<Blob|null>{ try{return (await withStore<Blob|undefined>('readonly',s=>s.get(k)))??null;}catch{return null;} }
export const deleteBlob=(k:string)=>withStore('readwrite',s=>s.delete(k));
