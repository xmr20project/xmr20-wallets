// XMR20 Wallet: the sync runner. It runs in the wallet's offscreen page (runner-host.js starts it) while the wallet is
// unlocked, and continues the active account's two scans when no wallet window is open: the Monero wallet (XMR) in
// vendor/native.worker.js and the token scan in vendor/private-holder.worker.js. It writes the same saved progress the
// wallet window reads (the Monero scan cache; the token worker keeps its own), so a window that opens resumes from it.
//
// One scanner at a time, decided by three browser locks shared by the wallet's pages:
//   xmr20-wallet-page         every wallet window holds it (shared) for as long as it is open. The runner asks for it
//                             exclusively, so it is granted only while no window is open, at once when the last one closes.
//   xmr20-wallet-scan         a window waits for it (shared) before it opens the Monero wallet worker. The runner holds it
//                             exclusively while its own Monero worker is alive and releases it only after that worker's
//                             progress is saved and the worker is closed.
//   xmr20-wallet-scan-tokens  the same for the token worker.
// A window that opens while the runner scans makes it stop: the token worker is closed at once (it saves by itself every
// 200 blocks or 15 s) and the window's token scan starts; the Monero scan pauses at its next block batch and saves, then
// the window's Monero scan starts.
//
// Offscreen pages only have chrome.runtime: the account, the recovery phrase and the session checks come from the
// background (sync-runner-control.js), the way the market runner gets them. The phrase is passed to a worker and
// dropped; nothing new is stored. Locking the wallet, another account or the end of the session closes this page.
import {createWorkerClient} from '../src/worker-client.js';
import {createNativeScanCache,nativeScanKey} from '../src/native-scan-cache.js';
import {XMR20_MONERO_START} from '../src/monero-birthday.js';
const CHANNEL='xmr20-sync-runner',YIELD_CHANNEL='xmr20-sync-yield',PAGE_LOCK='xmr20-wallet-page',SCAN_LOCK='xmr20-wallet-scan',TOKEN_LOCK='xmr20-wallet-scan-tokens',MARKET_HOST_LOCK='xmr20-market-host';
const WINDOW_LOCKS=[PAGE_LOCK,SCAN_LOCK,TOKEN_LOCK];
const ENDPOINT=typeof __XMR20_PRIVATE_ENDPOINT__==='string'?__XMR20_PRIVATE_ENDPOINT__:null,TOKEN_NODE=typeof __XMR20_PRIVATE_NODE__==='string'?__XMR20_PRIVATE_NODE__:null;
// The wallet window's own limits (app.js, token-format.js).
const SYNC_IDLE_MS=3*60000,OPEN_MS=120000,TOKEN_OPEN_MS=240000,TOKEN_SYNC_MS=600000;
// At the chain tip the scans are repeated every ten minutes; a failed scan is tried again after half a minute. A Monero
// scan that has not paused 40 s after it was asked to is closed (it resumes from its last saved progress).
const TIP_PAUSE_MS=600000,RETRY_MS=30000,IDLE_MS=120000,NO_KEYS_MS=300000,STOP_LIMIT_MS=40000,BEAT_MS=60000;
const LOCKED=/^Wallet locked/;
const locks=navigator.locks,scanCache=createNativeScanCache();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function call(action,args={}){const r=await chrome.runtime.sendMessage({channel:CHANNEL,action,...args});if(!r||r.error||!Object.hasOwn(r,'value'))throw Error(r?.error||'Sync runner stopped.');return r.value;}
// What the runner is doing: block heights and times only. Kept by the background in session storage (RAM).
const report={state:'waiting',detail:'',turns:0,workers:0,startedAt:0,yieldedAt:0,native:null,token:null};
let sentAt=0,sendTimer=null;
const send=()=>{sentAt=Date.now();clearTimeout(sendTimer);sendTimer=null;return call('status',{report}).catch(()=>{});};
function publish(now=false){if(now||Date.now()-sentAt>=1500)return send();if(!sendTimer)sendTimer=setTimeout(send,1500);return null;}
const pendingWindow=async()=>(await locks.query()).pending?.some(l=>WINDOW_LOCKS.includes(l.name))===true;
const marketHeld=async()=>(await locks.query()).held?.some(l=>l.name===MARKET_HOST_LOCK)===true;
function createStop(){let done;const promise=new Promise(r=>{done=r;});
 return {requested:false,hard:false,reason:'',promise,wait:ms=>Promise.race([promise,sleep(ms)]),request(reason,hard=false){if(this.requested){this.hard||=hard;return;}this.requested=true;this.hard=hard;this.reason=reason;done();}};}
const count=own=>{report.workers=(own.native?1:0)+(own.token?1:0);};

// The Monero wallet, as the wallet window opens and syncs it (app.js nativeOpen / nativeSync), without its screens.
async function nativePart(account,seedFor,stop,poke,own){
 const key=nativeScanKey(account),n=report.native={state:'opening',start:null,from:null,height:null,target:null,saved:null,startedAt:Date.now(),doneAt:null,closedAt:null,error:''};
 while(!stop.requested){
  let client=null;
  try{
   const saved=key?await scanCache.load(key):null;
   // The window's rule for a scan nobody asked for: a wallet with saved progress, or one that starts at the XMR20 start
   // or later. An older wallet's long first scan starts when Sync is pressed in the window, and continues here after.
   if(!saved&&!(account.height>=XMR20_MONERO_START)){n.state='not started';return;}
   if(stop.requested)break;
   const c=client=createWorkerClient('native.worker.js',{
    onProgress:p=>{if(Number.isSafeInteger(p?.height)&&Number.isSafeInteger(p?.target)){n.height=p.height;n.target=p.target;if(Number.isSafeInteger(p.start))n.start=p.start;if(n.from===null)n.from=p.height;publish();}poke();},
    onCheckpoint:cp=>{if(key&&cp?.address===account.xmr&&cp.cache instanceof Uint8Array){const height=cp.height;c.checkpointSaved=scanCache.save(key,cp.cache,{height,address:cp.address,node:cp.node}).then(ok=>{if(ok){n.saved=height;if(!(n.height>=height))n.height=height;publish();}return ok;});}},
    onDead:()=>{if(own.native===c)own.native=null;count(own);}});
   own.native=c;own.nativePhase='open';n.closedAt=null;count(own);
   const opened=await seedFor(seed=>c.call('open',{seed,address:account.xmr,restoreHeight:account.height,node:account.node,cache:saved?.cache||null},OPEN_MS,{transfer:saved?[saved.cache.buffer]:[]}));
   if(opened.cacheRejected&&key)void scanCache.clear(key);
   let node=opened.node||account.node;
   while(!stop.requested){
    n.state='scanning';own.nativePhase='sync';publish();
    const result=await c.call('sync',{node,failover:true},SYNC_IDLE_MS,{idle:true});
    own.nativePhase='idle';node=result.node||node;n.height=result.height;n.target=result.target;if(n.from===null)n.from=result.height;n.state='synced';n.error='';if(!n.doneAt)n.doneAt=Date.now();publish(true);
    await stop.wait(TIP_PAUSE_MS);
   }
  }catch(e){
   if(e?.code==='sync-paused')n.state='paused';
   else if(!stop.requested){n.state='retrying';n.error=String(e?.message||e).slice(0,120);}
  }finally{
   // The last progress the worker handed over is on the device before the worker goes and the lock is released.
   if(client?.checkpointSaved&&!stop.hard)await client.checkpointSaved.catch(()=>{});
   if(client){client.close();n.closedAt=Date.now();}own.nativePhase='';
  }
  publish();
  if(!stop.requested)await stop.wait(RETRY_MS);
 }
 if(n.state==='scanning'||n.state==='opening')n.state='stopped';
}
// The token scan, as the wallet window opens and syncs it (token-format.js ensureWorker / refresh). The worker saves its
// own progress. While the market window or the market runner is at work, their token worker does this scan.
async function tokenPart(account,seedFor,stop,poke,own){
 if(!account.tokens||!ENDPOINT||!TOKEN_NODE){report.token={state:'off'};return;}
 const t=report.token={state:'waiting',start:null,from:null,height:null,target:null,startedAt:null,doneAt:null,closedAt:null,error:''};
 while(!stop.requested){
  let client=null;
  try{
   if(await marketHeld()){t.state='left to the market';publish();await stop.wait(RETRY_MS);continue;}
   if(stop.requested)break;
   const c=client=createWorkerClient('private-holder.worker.js',{
    onProgress:p=>{if(p?.phase==='scan'&&Number.isFinite(p.height)&&Number.isFinite(p.target)){t.height=p.height;t.target=p.target;if(Number.isSafeInteger(p.start))t.start=p.start;if(t.from===null)t.from=p.height;publish();}poke();},
    onDead:()=>{if(own.token===c)own.token=null;count(own);}});
   own.token=c;count(own);t.closedAt=null;t.state='opening';t.startedAt??=Date.now();publish();
   await seedFor(seed=>c.call('open',{seed,owner:account.xmr,backend:ENDPOINT,rpc:TOKEN_NODE,nativeStartHeight:Number(account.height)||0},TOKEN_OPEN_MS,{idle:true}));
   while(!stop.requested&&c.alive){
    t.state='scanning';publish();
    const result=await c.call('sync',{},TOKEN_SYNC_MS,{idle:true});
    const tip=result?.scan?.tip;if(Number.isSafeInteger(tip)){t.height=tip;t.target=tip;if(t.from===null)t.from=tip;}
    t.state='synced';t.error='';if(!t.doneAt)t.doneAt=Date.now();publish(true);
    await stop.wait(TIP_PAUSE_MS);
   }
  }catch(e){if(!stop.requested){if(own.marketTook){own.marketTook=false;t.state='left to the market';}else{t.state='retrying';t.error=String(e?.message||e).slice(0,120);}}}
  finally{if(client){client.close();t.closedAt=Date.now();}}
  publish(stop.requested);
  if(!stop.requested)await stop.wait(RETRY_MS);
 }
 if(t.state==='scanning'||t.state==='opening')t.state='paused';
}
// One turn: the page lock is held (no wallet window is open). Each scan runs under its own lock and gives it back only
// after its worker is closed. Returns how long to wait before asking again.
async function turn(){
 const stop=createStop(),own={native:null,nativePhase:'',token:null,marketTook:false};
 let looking=false,lookedAt=0,ran=false,pause=500,missed=0,checkTimer=null,limit=null;
 const look=async()=>{if(looking||stop.requested)return;looking=true;lookedAt=Date.now();
  try{const q=await locks.query();
   if(q.pending?.some(l=>WINDOW_LOCKS.includes(l.name)))stop.request('a wallet window opened');
   else if(own.token&&q.held?.some(l=>l.name===MARKET_HOST_LOCK)){own.marketTook=true;own.token.close();}
  }catch{}finally{looking=false;}};
 const poke=()=>{if(Date.now()-lookedAt>=500)void look();};
 const onMessage=(m,sender)=>{if(m?.channel===YIELD_CHANNEL&&sender?.id===chrome.runtime.id)void look();};
 chrome.runtime.onMessage.addListener(onMessage);
 const lookTimer=setInterval(look,1000);
 // Stopping. For a window: the token worker is closed; the Monero scan is asked to pause (it saves, then reports
 // "paused"), and a wallet that is still opening or waiting has nothing to save and is closed. A lock or another
 // account closes both workers at once.
 void stop.promise.then(()=>{
  report.state='stopping';report.detail=stop.reason;publish(true);
  own.token?.close();
  if(stop.hard||own.nativePhase!=='sync')own.native?.close();else{own.native?.notify('stop');limit=setTimeout(()=>own.native?.close(),STOP_LIMIT_MS);}
 });
 try{
  let account;
  try{account=await call('account');}catch(e){report.detail=String(e?.message||e).slice(0,160);return /no Monero keys/.test(report.detail)?NO_KEYS_MS:RETRY_MS;}
  if(stop.requested)return 250;
  const bind={sessionId:account.sessionId,accountId:account.id};
  // The phrase is asked for when a worker opens, handed to that worker and dropped.
  const seedFor=async use=>{if(stop.requested)throw Error('Stopped.');const k=await call('open',bind);try{if(stop.requested)throw Error('Stopped.');return await use(k.seed);}finally{k.seed='';}};
  // A lock or another account stops at once; a check that got no answer twice in a row does too.
  checkTimer=setInterval(()=>{call('check',bind).then(()=>{missed=0;},e=>{const text=String(e?.message||e);if(LOCKED.test(text)||++missed>=2)stop.request(text.slice(0,80),true);});},5000);
  report.state='scanning';report.detail='';report.turns++;report.startedAt=Date.now();report.yieldedAt=0;publish(true);
  await Promise.allSettled([
   locks.request(SCAN_LOCK,{ifAvailable:true},async lock=>{if(lock){ran=true;await nativePart(account,seedFor,stop,poke,own);}}),
   locks.request(TOKEN_LOCK,{ifAvailable:true},async lock=>{if(lock){ran=true;await tokenPart(account,seedFor,stop,poke,own);}})]);
  // After a window took over, ask again at once (the request waits for the window to close). Nothing left to scan here
  // (an older wallet whose first scan was not started, no tokens): look again in two minutes.
  pause=stop.requested?(stop.hard?RETRY_MS:250):ran?IDLE_MS:500;
 }finally{
  stop.request('turn ended',true);
  clearInterval(lookTimer);clearInterval(checkTimer);clearTimeout(limit);chrome.runtime.onMessage.removeListener(onMessage);
  own.native?.close();own.token?.close();
  report.workers=0;report.state='waiting';report.yieldedAt=Date.now();
  await Promise.race([send(),sleep(1000)]);
 }
 return pause;
}
(async()=>{
 publish(true);setInterval(()=>publish(true),BEAT_MS);
 for(;;){
  let pause=500;
  try{
   // Exclusive: granted while no wallet window is open.
   await locks.request(PAGE_LOCK,async()=>{if(!await pendingWindow())pause=await turn();});
  }catch(e){pause=RETRY_MS;report.state='waiting';report.detail=String(e?.message||e).slice(0,160);publish(true);}
  await sleep(pause);
 }
})();
