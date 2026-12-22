// The token check reads blocks from packs of 100 instead of one by one.
// `packFeed` wraps the block reader the scanner already has: deep blocks come from the pack, everything else, and every block
// after a pack problem, still comes one by one. The engine gets exactly what it got before and checks it the same way.
export function packFeed(one,{packs,tip,fetch:read=(...a)=>globalThis.fetch(...a)}){
 const SIZE=100,DEPTH=30,ready=new Map(),HEX=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'));let failed=0;
 const hex=b=>{let s='';for(let i=0;i<b.length;i++)s+=HEX[b[i]];return s;};
 const open=(start,bytes)=>{const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let p=0;
  const take=n=>{if(p+n>bytes.length)throw Error('Block pack is cut short');const b=bytes.subarray(p,p+n);p+=n;return b;},number=()=>{const at=p;take(4);return v.getUint32(at,true);};
  if(hex(take(4))!=='58425031'||number()!==start||number()!==SIZE)throw Error('Not the block pack asked for');
  const out=[];for(let i=0;i<SIZE;i++){const id=hex(take(32)),block=hex(take(number())),n=number();if(n>20000)throw Error('Block pack is damaged');const txs=[];
   // The block ends with its transaction ids, in order.
   const ids=block.slice(block.length-64*n);
   for(let k=0;k<n;k++){const whole=take(1)[0]===1,body=hex(take(number())),rest=hex(take(32));txs.push({txid:ids.slice(64*k,64*k+64),hex:body,...(whole?{}:{prunableHash:rest})});}
   // The id of the block before, from this block's own header: three numbers, then 32 bytes.
   let at=0;for(let k=0;k<3;k++){while(parseInt(block.slice(at,at+2),16)&128)at+=2;at+=2;}
   out.push({b:{blob:block,block_header:{hash:id,prev_hash:block.slice(at,at+64)}},txs});}
  if(p!==bytes.length)throw Error('Block pack has extra bytes');
  for(let i=1;i<SIZE;i++)if(out[i].b.block_header.prev_hash!==out[i-1].b.block_header.hash)throw Error('Block pack is not one chain');
  return out;};
 const load=async start=>{for(let n=0;;n++){let r=null;try{r=await read(packs+start,{signal:AbortSignal.timeout(60000),credentials:'omit'});if(r.ok)return open(start,new Uint8Array(await r.arrayBuffer()));if(r.status===404)throw Object.assign(Error('No such pack'),{final:true});throw Error('Pack HTTP '+r.status);}catch(e){if(e.final||n>=2)throw e;await new Promise(go=>setTimeout(go,700*(n+1)));}}};
 const pack=start=>{if(!ready.has(start)){const p=load(start);p.catch(()=>{});ready.set(start,p);}return ready.get(start);};
 const deep=start=>start+SIZE-1<=tip-DEPTH;
 return async h=>{const start=h-h%SIZE;
  if(failed<2&&deep(start)){try{const list=pack(start);for(let n=1;n<=2;n++)if(deep(start+n*SIZE))pack(start+n*SIZE);for(const k of ready.keys())if(k<start-SIZE)ready.delete(k);
    const got=(await list)[h-start];
    // Let the worker answer other calls while many blocks are already here.
    if(h%10===0)await new Promise(go=>setTimeout(go,0));return got;}
   catch{if(ready.has(start)){ready.delete(start);failed++;}}}
  return one(h);};}
// Packs are read only with the node they belong to.
export const PACK_NODE='https://api.xmr20.org/',PACKS=PACK_NODE+'monero-packs/v1/';
