import {packFeed,PACKS,PACK_NODE} from './block-packs.js';
import {askTransactions} from './holder-carrier.js';
// Holder engine host: loads the wasm module built from holder-wasm/ (no
// wasm-bindgen; JSON over a C ABI) and replays the PUBLIC chain from a Monero
// daemon's JSON-RPC into it. Environment-agnostic (worker or Node tests): the
// caller supplies fetch and the wasm bytes. Nothing here ever sees the recovery
// phrase: the worker derives the 32-byte root and hands it to `derive` once.
const enc=new TextEncoder(),dec=new TextDecoder();
export async function createHolderEngine({wasm,random=b=>crypto.getRandomValues(b)}){
 let memory;
 const imports={env:{xmr20_random(ptr,len){try{random(new Uint8Array(memory.buffer,ptr,len));return 0;}catch{return 1;}}}};
 const {instance}=wasm instanceof WebAssembly.Module?{instance:await WebAssembly.instantiate(wasm,imports)}:await WebAssembly.instantiate(wasm,imports);
 const x=instance.exports;memory=x.memory;x.xmr20_init();
 const read=(ptr,len)=>dec.decode(new Uint8Array(memory.buffer,ptr,len));
 const panicText=()=>{const n=x.xmr20_panic_len();return n?read(x.xmr20_panic_ptr(),n):'';};
 const put=bytes=>{const ptr=x.xmr20_alloc(bytes.length);new Uint8Array(memory.buffer,ptr,bytes.length).set(bytes);return ptr;};
 const finish=len=>{const v=JSON.parse(read(x.xmr20_out_ptr(),len));if(v.error)throw Error(v.error);return v.result;};
 const guard=fn=>{try{return fn();}catch(e){if(e instanceof WebAssembly.RuntimeError)throw Error('Holder engine fault: '+(panicText()||e.message));throw e;}};
 return {
  call(request){return guard(()=>{const bytes=enc.encode(JSON.stringify(request));return finish(x.xmr20_call(put(bytes),bytes.length));});},
  blob(slot,bytes){return guard(()=>finish(x.xmr20_blob(slot,put(bytes),bytes.length)));},
  memoryBytes(){return memory.buffer.byteLength;},
 };
}
// Public-chain replay against monerod JSON-RPC. EVERY block is fetched as a
// blob with its transaction blobs and handed to the engine's `applyBlock`, which
// scans the holder's native outputs (view key, local RingCT index count), tracks
// key images seen in inputs, and applies each transaction's extra to the token
// pool. A hash mismatch at any cached height (reorganization) resets the engine
// and replays from genesis.
// `network`: 'offline-fakechain' (default: the daemon must report nettype fakechain AND offline) or 'stagenet' (nettype stagenet, online allowed). Taken from the manifest.
// `startHeight`: first block of the pool (manifest network.startHeight; 0 = genesis). Blocks below it are never fetched;
// the RingCT output count before it is taken from the daemon's cumulative distribution (nativeStart).
// `lookahead`: blocks fetched ahead in parallel. Every scanner call is a read, so a busy answer (429/502/503/504 from the daemon
// or a gateway in front of it) or a dropped connection is retried with backoff before the sync reports an error.
const TRANSIENT=new Set([429,502,503,504]);
async function readRetrying(f,url,init){for(let attempt=0;;attempt++){let r=null,error=null;try{r=await f(url,init);}catch(e){error=e;}if(r&&(!TRANSIENT.has(r.status)||attempt>=5))return r;if(!r&&attempt>=5)throw error;await new Promise(done=>setTimeout(done,500*2**attempt));}}
// Saved scan progress (27 Oct 2026). The token pool (every XMR20 record; the same for all accounts) and the account's native
// wallet (its own Monero outputs, for carrier fees) advance separately. `saved.pool` {tip,log,hashes} and `saved.native`
// {state,hashes} resume each side; `hashes` are the last block hashes up to that side's tip. A side is only resumed while the
// daemon still has one of its saved hashes, rolled back to the newest one it still has (reorganization) or else rescanned.
// The native side of an account starts at its own first height (`nativeStartHeight`, never below the pool start).
// `onCheckpoint(saved)` receives progress to keep after each sync that moved, and during a long scan every `checkpointEvery`
// blocks or `checkpointMs`, whichever comes first (28 Oct 2026: a scan stopped part-way resumes close to where it was).
// FAST START (2 Nov 2026). `ledger` = {txs(from), checkpoints()}: an XMR20 indexer's list of the transactions that carry records
// (bridge actions ledgerTxs / checkpoints). When the pool is more than `ledgerGap` blocks behind, it is rebuilt from that list instead
// of every block: each listed transaction is fetched from the node by this device and must sit in the listed block, every record is
// re-checked on replay (recordEntries + poolRestore), and the list must match the issuer-signed daily checkpoint. A list can therefore
// only be incomplete or reordered, never invent a record; the native pass that reads the blocks anyway then checks each block's
// records are exactly the listed ones in block order (applyBlock `unlisted`), and a block that differs makes the pool start over
// from the chain. Blocks come PRUNED (no signatures or range
// proofs, about 5.5x less; ids re-checked with the node's prunable hash). onProgress({phase:'pool-ready'}) once the pool is restored.
export function createChainScanner(engine,{rpc,fetch:fetchOnce=globalThis.fetch,onProgress=()=>{},genesis,network='offline-fakechain',startHeight=0,lookahead=32,nativeStartHeight=0,saved=null,onCheckpoint=null,checkpointEvery=200,checkpointMs=15000,ledger=null,ledgerGap=200}){
 const load={n:0,seen:0,rate:34,slot:0,cut:0,up:0,quiet:0,group:240};// busy (429) answers seen, the request pace and the transaction group size of the block download
 const f=(url,init)=>readRetrying(async(u,i)=>{const r=await fetchOnce(u,i);if(r&&r.status===429)load.n++;return r;},url,init);
 const json=async(method,params={})=>{const r=await f(rpc+'/json_rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:'h',method,params})});if(!r.ok)throw Error('Daemon HTTP '+r.status);const v=await r.json();if(v.error)throw Error('Daemon: '+(v.error.message||JSON.stringify(v.error)));return v.result;};
 const other=async(path,body)=>{const r=await f(rpc+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw Error('Daemon HTTP '+r.status);return r.json();};
 const base=Math.max(0,Number(startHeight)||0),nativeFirst=Math.max(base,Number(nativeStartHeight)||0);
 const known=new Map();// height -> hash of every recently applied (or resumed) block
 let poolNext=base,nativeNext=nativeFirst,ready=false,applied=0,received=0,resumeFrom=saved,lastSave={at:0,height:-1},savedOnce=false;
 // Where the pool came from: {source:'chain'} or {source:'indexer', upTo, anchored, checkedFrom, checkedTo} (checked = blocks whose
 // records this device has seen listed). `ledgerOff` after an incomplete list: the chain only, for this session.
 let ledgerState={source:'chain'},ledgerOff=false;
 const TXBATCH=100;// a restricted node answers at most 100 transactions per request
 const remember=(h,hash)=>{known.set(h,hash);if(known.size>600)for(const k of known.keys())if(k<h-512)known.delete(k);};
 const headerHash=async h=>(await json('get_block_header_by_height',{height:h})).block_header.hash;
 // RingCT outputs in blocks 0..h (the daemon's cumulative distribution, read once per start or rollback; the engine counts locally after that).
 async function rctThrough(h){if(h<0)return 0;const d=await json('get_output_distribution',{amounts:[0],from_height:h,to_height:h,cumulative:true,binary:false});/* one cumulative entry; asking from height 0 would return millions of entries */const row=(d.distributions||[])[0];const start=row?.start_height||0;const i=h-start;return !row||i<0?0:Number(row.distribution[Math.min(i,row.distribution.length-1)]);}
 // Newest saved height the daemon still agrees with (hashes are checked newest first; usually the first one matches).
 async function agreed(hashes,tip){for(const [h,hash] of [...(hashes||[])].sort((a,b)=>b[0]-a[0]))if(Number.isInteger(h)&&h<=tip&&await headerHash(h)===hash)return h;return null;}
 // Transactions from the node, pruned (no signatures or range proofs; ids re-checked with the prunable hash). A version-1
 // transaction's id covers its signatures, so the few still mined (old pre-RingCT outputs) are fetched whole.
 // A refused answer is asked again like a busy one, then the read fails: it never counts as "the node does not have it".
 async function askedTxs(ids,prune){for(let attempt=0;;attempt++){try{return await askTransactions(other,ids,{decode_as_json:false,prune});}catch(e){if(!e.refused||attempt>=5)throw e;}await new Promise(done=>setTimeout(done,500*2**attempt));}}
 async function getTxs(ids,prune=true){const t=[];for(let i=0;i<ids.length;i+=TXBATCH)t.push(...await askedTxs(ids.slice(i,i+TXBATCH),prune));
  const v1=prune?t.filter(x=>x.pruned_as_hex?.startsWith('01')).map(x=>x.tx_hash):[];
  if(v1.length){const whole=new Map((await getTxs(v1,false)).map(x=>[x.tx_hash,x]));for(const x of t)if(whole.has(x.tx_hash)){x.as_hex=whole.get(x.tx_hash).as_hex;delete x.pruned_as_hex;delete x.prunable_hash;}}
  return t;}
 const txInput=tx=>({hex:tx.pruned_as_hex||tx.as_hex,...(tx.pruned_as_hex?{prunableHash:tx.prunable_hash}:{})});
 // SIGN TO TRADE: payment transactions named by trade claims, as mined (a payment still in the pool or unknown is left out).
 async function paymentTxs(ids){if(!ids.length)return [];return (await getTxs([...new Set(ids)])).filter(t=>!t.in_pool&&Number.isInteger(t.block_height)).map(t=>({txid:t.tx_hash,height:t.block_height,...txInput(t)}));}
 async function paymentFacts(ids){const txs=await paymentTxs(ids);return txs.length?engine.call({op:'paymentFacts',txs}).payments:[];}
 // The listed transactions, fetched from the node; each must be in the listed block.
 async function fetchTxs(list){const out=new Map((await getTxs(list.map(x=>x.txid))).map(tx=>[tx.tx_hash,tx]));
  return list.map(x=>{const tx=out.get(x.txid);if(!tx||tx.in_pool||tx.block_height!==x.height)throw Error('A listed transaction is not in its listed block: '+x.txid.slice(0,12)+'…');
   return {txid:x.txid,height:x.height,...txInput(tx)};});}
 const listHash=async log=>{const b=new TextEncoder().encode(log.map(e=>e.height+':'+e.txid+'\n').join(''));return [...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');};
 async function bootstrapPool(tip){
  const L=await ledger.txs(poolNext);if(!Number.isInteger(L?.tip)||L.tip>tip||L.tip<poolNext)throw Error('The indexer list does not reach this node\'s chain');
  if(await headerHash(L.tip)!==L.tipHash)throw Error('The indexer list is for another chain tip');
  const now=engine.call({op:'poolSnapshot'});if(now.rules&&L.rules!==now.rules)throw Error('The indexer list was not written with the token rules of this wallet');
  const fresh=(L.txs||[]).filter(x=>x.height>=poolNext&&x.height<=L.tip);
  if(new Set(fresh.map(x=>x.txid)).size!==fresh.length||fresh.some((x,i)=>i&&x.height<fresh[i-1].height))throw Error('The indexer list repeats a transaction or is out of order');
  const entries=fresh.length?engine.call({op:'recordEntries',txs:await fetchTxs(fresh)}).log:[];
  const snap=poolNext>base?now:{log:[],payments:[]},before=snap.log,log=before.concat(entries);
  // Trade claims settle with their payments: fetched here from the node like the records (each id re-checked by the engine).
  const payments=(snap.payments||[]).concat(await paymentFacts(entries.filter(e=>e.payment).map(e=>e.payment)));
  // The newest daily anchor the list reaches that is in a block (one posted minutes ago may still wait in the pool; then the one
  // before it): the issuer's signed checkpoint must match the list up to it.
  let anchored=null;const C=await ledger.checkpoints().catch(()=>null);
  for(const a of (C?.anchors||[]).filter(a=>a.height<=L.tip).sort((x,y)=>y.height-x.height).slice(0,3)){
   const x=(await getTxs([a.txid]))[0];if(!x||x.in_pool)continue;
   const v=engine.call({op:'checkpointVerify',txid:a.txid,...txInput(x)});
   if(v.height!==a.height)throw Error('Checkpoint anchor is for another block');const upTo=log.filter(e=>e.height<=v.height);
   if(upTo.length!==v.records||await listHash(upTo)!==v.listHash||await headerHash(v.height)!==v.blockHash)throw Error('The indexer list differs from the signed checkpoint at block '+v.height);
   anchored=v.height;break;}
  // `cosigned`: the list's rule for credits with two signatures. The engine takes a list without it only below that rule's first block.
  engine.call({op:'poolRestore',tip:L.tip,log,payments,...(now.rules?{rules:now.rules}:{}),...(L.cosigned?{cosigned:L.cosigned}:{})});poolNext=L.tip+1;remember(L.tip,L.tipHash);
  ledgerState={source:'indexer',upTo:L.tip,anchored,checkedFrom:nativeNext,checkedTo:nativeNext-1,records:log.length};
  onProgress({phase:'pool-ready',height:L.tip,records:log.length,anchored});}
 async function startNative(){if(nativeFirst>0)engine.call({op:'nativeStart',height:nativeFirst,rctOutputs:await rctThrough(nativeFirst-1)});nativeNext=nativeFirst;}
 // Puts the engine at the given progress (each side resumed at the newest height the daemon agrees with, or started fresh).
 async function resume(progress,tip){
  engine.call({op:'reset'});known.clear();poolNext=base;nativeNext=nativeFirst;
  const pool=progress?.pool,nat=progress?.native;
  if(pool&&Array.isArray(pool.log)){const h=await agreed(pool.hashes,tip).catch(()=>null);
   if(h!==null&&h>=base-1&&h<=pool.tip){try{engine.call({op:'poolRestore',tip:h,log:pool.log.filter(e=>e.height<=h),payments:pool.payments||[],...(pool.rules?{rules:pool.rules}:{}),...(pool.cosigned?{cosigned:pool.cosigned}:{})});poolNext=h+1;for(const [k,v] of pool.hashes)if(k<=h)remember(k,v);}catch{engine.call({op:'reset'});poolNext=base;}}}
  let nativeResumed=false;
  if(nat?.state&&nat.from<=nativeFirst){const top=nat.state.blocks-1,h=await agreed(nat.hashes,tip).catch(()=>null);
   if(h!==null&&h>=nativeFirst-1&&h<=top){try{engine.call({op:'nativeRestore',state:nat.state,...(h<top?{rollbackTo:h,rctOutputs:await rctThrough(h)}:{})});nativeNext=h+1;nativeResumed=true;for(const [k,v] of nat.hashes)if(k<=h)remember(k,v);}catch{nativeResumed=false;}}}
  // A refused native restore changes nothing (the engine validates all of it first), so the fresh start follows directly.
  if(!nativeResumed)await startNative();
  // A second wallet in the same browser: the token list saved here is reported like a downloaded one, and is first brought up to
  // date from the published list when this wallet's own block reading is still long.
  if(poolNext>base&&tip-(poolNext-1)<=ledgerGap)onProgress({phase:'pool-ready',height:poolNext-1,saved:true});
  if(ledger&&!ledgerOff&&tip-(poolNext-1)>ledgerGap){try{await bootstrapPool(tip);}catch(e){ledgerState={source:'chain',ledgerError:String(e.message||e).slice(0,200)};}}
  else if(ledger&&!ledgerOff&&tip-(poolNext-1)>10&&tip-(nativeNext-1)>ledgerGap){try{await bootstrapPool(tip);}catch{ledgerOff=true;return resume(progress,tip);}}
  lastSave.height=Math.min(poolNext,nativeNext)-1;ready=true;
 }
 function progressNow(){
  const p=poolNext-1,n=nativeNext-1,hashes=top=>[...known].filter(([h])=>h<=top&&h>top-64).sort((a,b)=>a[0]-b[0]);
  const snap=p>=base&&known.has(p)?engine.call({op:'poolSnapshot'}):null;
  return {pool:snap?{tip:p,log:snap.log,payments:snap.payments||[],...(snap.rules?{rules:snap.rules}:{}),...(snap.cosigned?{cosigned:snap.cosigned}:{}),hashes:hashes(p)}:null,native:n>=nativeFirst&&known.has(n)?{from:nativeFirst,state:engine.call({op:'nativeSnapshot'}),hashes:hashes(n)}:null};
 }
 async function checkpoint(){const progress=progressNow();resumeFrom=progress;lastSave={at:Date.now(),height:Math.min(poolNext,nativeNext)-1};savedOnce=true;if(onCheckpoint)try{await onCheckpoint(progress);}catch{}}
 async function reset(){filled.clear();engine.call({op:'reset'});known.clear();poolNext=base;nativeNext=nativeFirst;ready=false;resumeFrom=null;applied=0;received=0;}
 async function sync(){
  const info=await json('get_info');if(network==='stagenet'){if(info.nettype!=='stagenet')throw Error('Stagenet daemon required by the manifest (daemon reports '+info.nettype+').');}else if(network==='mainnet'){if(info.nettype!=='mainnet'||info.mainnet!==true)throw Error('Mainnet daemon required by the manifest (daemon reports '+info.nettype+').');}else if(info.nettype!=='fakechain'||info.offline!==true)throw Error('Offline fakechain required for this test build.');
  const tip=info.height-1;
  if(!ready){const g=await json('get_block',{height:0});if(g.block_header.hash!==genesis)throw Error('Daemon genesis does not match the public parameters.');
   // The pool starts at `base`. Until the daemon has reached base-1 the RingCT count before the start is not final, so nothing is seeded or scanned yet.
   if(tip<base-1)return {tip,tipHash:null,applied,received,startHeight:base,waitingForStart:true};
   await resume(resumeFrom,tip);}
  else{// Reorganization: the newest block held must still be the daemon's; otherwise go back to the newest block both agree on.
   const top=Math.max(poolNext,nativeNext)-1;
   if(known.has(top)&&(top>tip||await headerHash(top)!==known.get(top))){const now=progressNow();now.pool&&(now.pool.hashes=[...known].filter(([h])=>h<=now.pool.tip));now.native&&(now.native.hashes=[...known].filter(([h])=>h<=now.native.state.blocks-1));await resume(now,tip);}}
  // 27 Oct 2026 (mainnet pilot): fetch up to LOOKAHEAD blocks ahead in parallel (two RPC calls per block were sequential:
  // ~7 minutes for 1,400 mainnet blocks through the tunnel). Blocks are still applied strictly in height order with the same checks.
  const STREAMS=Math.max(1,Math.min(64,Number(lookahead)||32)),LOOKAHEAD=(STREAMS>1?Math.max(STREAMS,48):1),ahead=new Map();
  // The transactions of several blocks are asked for in one request; the engine is given the same blocks and transactions.
  const readBlock=(()=>{const remote=/^https:/i.test(String(rpc));
   // One request every 1000/rate ms to an https node. Busy answers slow the pace by a quarter (at most once a second, never
   // below 17 a second); each quiet second brings back one request a second.
   const pace=()=>{if(!remote)return null;const now=Date.now();if(load.n!==load.seen){load.seen=load.n;load.quiet=now;if(now-load.cut>=1000){load.rate=Math.max(17,load.rate*0.75);load.cut=now;}}else if(load.rate<34&&now-load.quiet>=1000&&now-load.up>=1000){load.rate=Math.min(34,load.rate+1);load.up=now;}load.slot=Math.max(load.slot,now)+1000/load.rate;const wait=load.slot-1000/load.rate-now;return wait>1?new Promise(done=>setTimeout(done,wait)):null;};
   // A block that cannot be read ends this sync at that block: the blocks above it are not asked for any more.
   let stop=null;const queue=[];let queued=0,busy=0,timer=null,coming=0;
   const halt=(h,error)=>{if(stop&&h>=stop.h)return;stop={h,error};for(let i=queue.length-1;i>=0;i--)if(queue[i].h>h){const q=queue.splice(i,1)[0];queued-=q.ids.length;q.reject(error);}};
   // At most 8 get_block requests at a time, in height order.
   let active=0;const waiters=[];const gate=async(h,run)=>{if(active>=Math.min(STREAMS,8))await new Promise(go=>waiters.push(go));else active++;try{if(stop&&h>stop.h)throw stop.error;await pace();if(stop&&h>stop.h)throw stop.error;return await run();}finally{const go=waiters.shift();if(go)go();else active--;}};
   // One group of ids. A node that refuses a large group, or does not answer it in full, is asked in groups of 100 from then on;
   // a block larger than the gateway takes in one request goes through getTxs, which splits it.
   const groupTxs=async ids=>{if(ids.length>100&&ids.length<=256&&load.group>100){let reply=null;try{reply=await other("/get_transactions",{txs_hashes:ids,decode_as_json:false,prune:true});}catch(error){if(!/^Daemon HTTP 4(?!29)\d\d$/.test(String(error&&error.message)))throw error;}const txs=reply&&reply.status==="OK"&&Array.isArray(reply.txs)?reply.txs:null;if(txs&&txs.length===ids.length&&!txs.some(tx=>!tx.pruned_as_hex||tx.pruned_as_hex.startsWith("01")))return txs;if(!txs||txs.length!==ids.length)load.group=100;await pace();}return getTxs(ids);};
   // Blocks wait here for their transactions: whole blocks are grouped up to `group` ids and sent when a group is full, its
   // first block has waited 120 ms, or no other block is on its way; at most 5 requests at a time.
   const pump=()=>{if(timer){clearTimeout(timer);timer=null;}while(busy<5&&queue.length&&(queued>=load.group||coming===0||Date.now()-queue[0].at>=120)){const part=[];let count=0;while(queue.length&&(!count||count+queue[0].ids.length<=load.group)){const q=queue.shift();part.push(q);count+=q.ids.length;}queued-=count;busy++;(async()=>{await pace();return new Map((await groupTxs(part.flatMap(q=>q.ids))).map(tx=>[tx.tx_hash,tx]));})().then(by=>{for(const q of part)q.resolve(by);},error=>{for(const q of part)q.reject(error);}).finally(()=>{busy--;pump();});}if(queue.length&&busy<5)timer=setTimeout(pump,Math.max(1,120-(Date.now()-queue[0].at)));};
   const txsOf=(h,ids)=>new Promise((resolve,reject)=>{if(stop&&h>stop.h)return reject(stop.error);queue.push({h,ids,resolve,reject,at:Date.now()});queued+=ids.length;pump();});
   return async h=>{try{let blk;coming++;try{blk=await gate(h,()=>json("get_block",{height:h}));}finally{coming--;if(queue.length)pump();}const ids=blk.tx_hashes||[];let list=[];if(ids.length){const byHash=await txsOf(h,ids);list=ids.map(id=>{const tx=byHash.get(id);if(!tx||!(tx.pruned_as_hex||tx.as_hex))throw Error("Transaction missing from daemon reply");return{txid:id,...txInput(tx)};});}return{b:blk,txs:list};}catch(error){halt(h,error);throw error;}};})();
  // Deep blocks come 100 at a time from the pack service of the xmr20.org node; any other node is read block by block.
  const fetchBlock=String(rpc).startsWith(PACK_NODE)?packFeed(readBlock,{packs:PACKS,tip}):readBlock;
  const from=Math.min(poolNext,nativeNext);let moved=0;
  for(let height=from;height<=tip;height++){
   for(let h=height;h<=Math.min(tip,height+LOOKAHEAD-1);h++)if(!ahead.has(h)){const p=fetchBlock(h);p.catch(()=>{});ahead.set(h,p);}
   const got=await ahead.get(height);ahead.delete(height);const b=got.b;
   // A block that does not extend what is held (or differs from a resumed hash) means the chain changed under the scan:
   // start over from the newest saved progress the daemon still agrees with on the next sync.
   if((known.has(height-1)&&b.block_header.prev_hash!==known.get(height-1))||(known.has(height)&&known.get(height)!==b.block_header.hash)){ready=false;throw Error('Chain changed during replay; retry');}
   const pool=height>=poolNext,native=height>=nativeNext;
   const r=engine.call({op:'applyBlock',height,block:b.blob,txs:got.txs,pool,native});applied+=r.records.length;received+=r.native?.received||0;
   // SIGN TO TRADE: this block's claims settle now, with the payment transactions fetched from the node (missing = not on chain).
   // Without the node's answer the block stays unsettled, and the engine takes no other block until it is: the next sync then
   // starts again from the last saved progress.
   if(r.claims?.length){let paid;try{paid=await paymentTxs(r.claims);}catch(e){ready=false;throw e;}engine.call({op:'resolveClaims',height,txs:paid});}
   // A record in a block the pool took from the indexer list but that the list left out: start the pool over from the chain.
   if(r.unlisted?.length){ledgerOff=true;ready=false;resumeFrom={pool:null,native:native&&nativeNext-1>=nativeFirst?{from:nativeFirst,state:engine.call({op:'nativeSnapshot'}),hashes:[...known].filter(([k])=>k<=nativeNext-1)}:null};
    ledgerState={source:'chain',ledgerError:'The XMR20 indexers left out or reordered '+r.unlisted.length+' record(s) in block '+height};throw Error('The XMR20 indexers left out or reordered a record; reading the full token history from the chain instead. Retry.');}
   if(native&&ledgerState.source==='indexer'&&height<=ledgerState.upTo)ledgerState.checkedTo=height;
   if(pool)poolNext=height+1;if(native)nativeNext=height+1;remember(height,b.block_header.hash);moved++;
   // `start` is the pool start, so the percentage is the same after a resume as before it.
   if(height%25===0||height===tip)onProgress({phase:'scan',height,target:tip,start:base});
   if((height-lastSave.height>=checkpointEvery||Date.now()-lastSave.at>=checkpointMs)&&height<tip)await checkpoint();
  }
  engine.call({op:'tip',height:tip});
  if(moved&&(Date.now()-lastSave.at>=checkpointMs||moved>=100||!savedOnce))await checkpoint();
  return {tip,tipHash:known.get(tip)||null,applied,received,startHeight:base,nativeStartHeight:nativeFirst,ledger:{...ledgerState}};
 }
 // Coins at the account's private receive addresses that the engine passed before it looked for them. The Monero wallet names
 // their transactions ({asOf,list:[{txid,height}]}, unspent up to block asOf); only those blocks are read again. One that fails
 // is tried again on the next sync and never fails this one.
 const filled=new Set();
 async function backfill(coins){
  if(!ready||!Number.isSafeInteger(coins?.asOf)||!Array.isArray(coins.list))return 0;
  const have=new Set(engine.call({op:'nativeStatus',exclude:[]}).outputs.map(o=>o.txid)),heights=new Map();
  for(const c of coins.list)if(/^[0-9a-f]{64}$/.test(c?.txid)&&Number.isSafeInteger(c.height)&&c.height>0&&c.height<nativeNext&&!have.has(c.txid)&&!filled.has(c.txid))heights.set(c.height,[...(heights.get(c.height)||[]),c.txid]);
  let got=0;
  for(const [height,ids] of [...heights].sort((a,b)=>b[0]-a[0]).slice(0,40))try{
   const b=await json('get_block',{height});if(known.has(height)&&known.get(height)!==b.block_header.hash)continue;
   const all=b.tx_hashes||[],by=new Map((all.length?await getTxs(all):[]).map(t=>[t.tx_hash,t]));if(all.some(id=>!by.has(id)))continue;
   const r=engine.call({op:'nativeBackfill',height,rctBefore:await rctThrough(height-1),asOf:coins.asOf,block:b.blob,txs:all.map(id=>({txid:id,...txInput(by.get(id))}))});
   if(!r.later){ids.forEach(id=>filled.add(id));got+=r.received;}
  }catch{}
  if(got)await checkpoint();return got;
 }
 // 29 Oct 2026 (owner: the receiving wallet "should say pending"): tokens on their way to this wallet. The node's waiting
 // transactions are listed by hash; each new one is downloaded once and kept while it waits. The engine tries them on a copy of
 // the token pool (peekPool, read-only) and reports the notes they would give this wallet, leaving out its own operations.
 const waitingTx=new Map();
 async function waiting(){
  if(!ready)return {incoming:[],checked:0,records:0};
  const ids=((await other('/get_transaction_pool_hashes',{})).tx_hashes||[]).slice(0,400),now=new Set(ids);
  for(const k of [...waitingTx.keys()])if(!now.has(k))waitingTx.delete(k);
  const fresh=ids.filter(id=>!waitingTx.has(id));
  for(let i=0;i<fresh.length;i+=100){const t=await other('/get_transactions',{txs_hashes:fresh.slice(i,i+100),decode_as_json:false,prune:false});
   for(const tx of t.txs||[])if(tx?.tx_hash&&tx.as_hex&&tx.in_pool!==false&&now.has(tx.tx_hash))waitingTx.set(tx.tx_hash,tx.as_hex);}
  return engine.call({op:'peekPool',txs:ids.filter(id=>waitingTx.has(id)).map(id=>({txid:id,hex:waitingTx.get(id)}))});
 }
 return {sync,reset,checkpoint,waiting,backfill,get height(){return Math.min(poolNext,nativeNext)-base;},get ledger(){return {...ledgerState};}};
}
