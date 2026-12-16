export async function sha256Hex(data:ArrayBuffer|Uint8Array):Promise<string>{
  const bytes=data instanceof Uint8Array?data:new Uint8Array(data);
  const copy=new Uint8Array(bytes.byteLength); copy.set(bytes);
  const d=await crypto.subtle.digest('SHA-256',copy.buffer);
  return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export const isValidSha256=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v);
