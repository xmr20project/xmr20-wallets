// WORDING: the UI says OPEN and PRIVATE balances and the actions "Make private" / "Make open". Code keeps the
// format's identifiers (public, shielded, shield, unshield) and record tags unchanged.
// Unshielded token format (build flag XMR20_PRIVATE_HOLDER_TEST=local): PUBLIC tokens by default, optional
// shielded transfers.
//
// Behaviour (DESIGN.txt 8): every asset shows a PUBLIC and a SHIELDED balance. Send offers "Public transfer" (1 transaction)
// or "Private transfer" (2 transactions, from the shielded balance). Shield (1 tx) and Unshield (1 tx per note) are explicit
// actions. Bridge works on the PUBLIC balance only; a shielded balance is never unshielded silently. Legacy lots migrate to
// PUBLIC notes. Before approval the review shows the exact transaction count and the sum of the quoted XMR fees for every
// carrier of the operation. Boundaries (shield/unshield) are explained: they publish the amount and link a public owner to a
// shielded event.
//
// Key boundaries: token keys (shielded spend key AND public owner key, scheme
// XMR20-TKD1) are derived in the holder worker from the account's recovery phrase and never leave it; scanning is local;
// records are built, proved (Penumbra's published keys) and signed in the worker; carriers are built, signed, paid and
// published by this wallet directly to the node (no relay); pending operations live in the encrypted journal with
// LOOKUP-BEFORE-RETRY recovery; the viewing key is exported only on the explicit share action.
import {isMoneroAddress,verifyCertificate} from '../../engine/token/address-cert.js';
import {maxControl,fillMaximum,atomic,inputAmount,splitSpendable} from '../../engine/token/max-amount.js';
import {createPrivateJournal} from './private-journal.js';
import {xmr} from '../../engine/token/holder-carrier.js';
import {NEW_BRIDGE_BLOCKS} from './bridge-activity.js';
import {Transaction,PublicKey} from '@solana/web3.js';
import {BRIDGE,MAX_BRIDGE_FEE,bridgeAccounts,bridgeHome,checkDeposit,checkReturn,feeTransfer,onSolana} from '../../engine/token/bridge-checks.js';
import {NEW_BRIDGE} from '../../engine/token/new-bridge.js';
import {createAccountReader} from '../../engine/token/solana-accounts.js';
import {claimHash} from '../../engine/token/claim-hash.js';
export const PRIVATE_FORMAT_ENDPOINT=typeof __XMR20_PRIVATE_ENDPOINT__!=='undefined'&&__XMR20_PRIVATE_ENDPOINT__?__XMR20_PRIVATE_ENDPOINT__:'http://127.0.0.1:8940';
const SCHEME='XMR20-TKD1';
 // Line icons for the Open / Private screens (stroke = currentColor).
 const ICON={eye:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  lock:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/></svg>',
  unlock:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.8a4 4 0 0 1 7.6-1.7"/></svg>',
  receive:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>',
  send:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4 18-7z"/></svg>',
  check:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  bridge:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h14l-4-4"/><path d="M20 16H6l4 4"/></svg>'};
 const feePct=r=>r.feeBps==null?'Shown in review':r.feeBps?(r.feeBps/100).toLocaleString(undefined,{maximumFractionDigits:2})+'%':'none';
 const MARK='<span class="pf-screen" hidden></span>';

// Real-wallet build flags: the public node route (never a node address reported by the bridge) and lazy
// registration (an account is linked to the bridge only when its owner first uses Bridge or shares a viewing key).
const PRIVATE_NODE=typeof __XMR20_PRIVATE_NODE__!=='undefined'?__XMR20_PRIVATE_NODE__:null;
const LAZY_REGISTER=typeof __XMR20_PRIVATE_LAZY_REGISTER__!=='undefined'&&__XMR20_PRIVATE_LAZY_REGISTER__;
// The mint this build's bridge carries (shown as bridgeable on the Solana side before the bridge state has loaded).
const KNOWN_BRIDGE_MINT=typeof __XMR20_PRIVATE_BRIDGE_MINT__!=='undefined'?__XMR20_PRIVATE_BRIDGE_MINT__:null;
const KIND_WORD={public:'Open transfer',private:'Private transfer',shield:'Make private',unshield:'Make open',burn:'Bridge to Solana'};
// Reservations across ALL pending operations: token inputs (public note ids or shielded commitments) and native XMR inputs.
export function reservedTokens(acc,except=null){const out=new Set();for(const [id,p] of Object.entries(acc.pending||{})){if(id===except)continue;if(['selected','quoted','built','signed','broadcasting','uncertain','published','partial','missing','mined'].includes(p.status))for(const c of p.reserved||[])out.add(c);}return out;}
// FIX (review M3): a carrier's outcome never ends the operation while another carrier of it is on chain. Rules:
//   ok        -> carrier published; operation 'published' when every carrier is published/mined, else 'partial'
//   uncertain -> carrier uncertain; operation 'partial' if any carrier is on chain, else 'uncertain'
//   conflict  -> carrier conflicted (its XMR input was spent elsewhere); operation 'partial' if any carrier is on chain, else 'conflicted'
//   refused   -> carrier refused; operation 'partial' if any carrier is on chain, else 'refused'
// Token reservations are held for 'partial' (reservedTokens above) until canonical completion, a proven conflicting token spend
// (reconcile -> rejected) or an explicit abandonment, which canAbandon() allows ONLY when no carrier is on chain or in flight.
const ON_CHAIN=['published','mined'],IN_FLIGHT=['broadcasting','uncertain'];
export function carrierOutcomeTransition(q,i,pub){const c=q.carriers?.[i]||{};q.carriers=q.carriers||[];
 const onChain=()=>q.carriers.some((x,k)=>x&&k!==i&&ON_CHAIN.includes(x.status));
 if(pub.ok){q.carriers[i]={...c,status:'published',recovered:Boolean(c.recovered||pub.recovered),resends:(c.resends||0)+(pub.resends||0)};q.recovered=Boolean(q.recovered||pub.recovered);q.error=undefined;q.status=q.carriers.every(x=>x&&ON_CHAIN.includes(x.status))?'published':'partial';return q;}
 if(pub.uncertain){q.carriers[i]={...c,status:'uncertain'};q.status=onChain()?'partial':'uncertain';q.error=`Broadcast outcome UNKNOWN for carrier ${i+1}: the node did not answer and does not report it yet. Nothing is re-sent blindly; the node is asked again on the next refresh.`;return q;}
 if(pub.doubleSpend){q.carriers[i]={...c,status:'conflicted'};q.status=onChain()?'partial':'conflicted';q.error=`Carrier ${i+1}’s XMR input was spent by another transaction; the record is still unpublished${onChain()?' while the other carrier IS on chain — the operation stays reserved':''}. Approve a new carrier (a new fee) from the pending list.`;return q;}
 q.carriers[i]={...c,status:'refused'};q.status=onChain()?'partial':'refused';q.error=`The node refused carrier ${i+1}: ${pub.reason||pub.status}. It was not re-sent${onChain()?'; the other carrier IS on chain, so the operation stays reserved':''}. Approve a new carrier from the pending list, or wait if the reason is temporary.`;return q;}
export function canAbandon(p){if(!p||!['refused','conflicted','built','signed'].includes(p.status))return false;return !(p.carriers||[]).some(c=>c&&(ON_CHAIN.includes(c.status)||IN_FLIGHT.includes(c.status)));}
export function needsCarrier(p){return Boolean(p?.wires?.length)&&(['built','conflicted','refused'].includes(p.status)||(p.status==='partial'&&(p.carriers||[]).some(c=>c&&['conflicted','refused'].includes(c.status))));}
export function reservedNative(acc,except=null){const out=new Set();for(const [id,p] of Object.entries(acc.pending||{})){if(id===except)continue;if(['quoted','built','signed','broadcasting','uncertain','published','partial','missing','mined','conflicted','refused'].includes(p.status)){for(const k of p.nativeInputs||[])out.add(k);for(const c of p.carriers||[])if(c?.keyImage)out.add(c.keyImage);}}return out;}
const B32='qpzry9x8gf2tvdw0s3jn54khce6mua7l',BECH32M=0x2bc830a3;
function b32polymod(values){const G=[0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3];let c=1;for(const v of values){const top=c>>>25;c=((c&0x1ffffff)<<5)^v;for(let i=0;i<5;i++)if((top>>>i)&1)c^=G[i];}return c>>>0;}
const hrpExpand=h=>[...[...h].map(c=>c.charCodeAt(0)>>5),0,...[...h].map(c=>c.charCodeAt(0)&31)];
// Bech32m without the 90-character limit (Penumbra addresses are longer). null when the checksum or characters are wrong.
export function bech32mDecode(text){if(typeof text!=='string'||text!==text.toLowerCase())return null;const at=text.lastIndexOf('1');if(at<1)return null;const hrp=text.slice(0,at),data=[...text.slice(at+1)].map(c=>B32.indexOf(c));if(data.length<6||data.some(v=>v<0))return null;return b32polymod([...hrpExpand(hrp),...data])===BECH32M?{hrp,data:data.slice(0,-6)}:null;}
export function bech32mEncode(hrp,data){const mod=b32polymod([...hrpExpand(hrp),...data,0,0,0,0,0,0])^BECH32M;return hrp+'1'+[...data,...[0,1,2,3,4,5].map(i=>(mod>>>(5*(5-i)))&31)].map(v=>B32[v]).join('');}
// penumbra1… -> xmr20p1… for display; xmr20p1… -> penumbra1… for the engine (a mistyped xmr20p1… address is refused).
export function shownPrivateAddress(address){const d=typeof address==='string'&&address.startsWith('penumbra1')?bech32mDecode(address):null;return d?.hrp==='penumbra'?bech32mEncode('xmr20p',d.data):address;}
export function enginePrivateAddress(address){if(typeof address!=='string'||!address.startsWith('xmr20p1'))return address;const d=bech32mDecode(address);if(d?.hrp!=='xmr20p')throw Error('This private address is mistyped (its checksum does not match). Copy it again from the receiver.');return bech32mEncode('penumbra',d.data);}
export function createPrivateFormat({endpoint=PRIVATE_FORMAT_ENDPOINT,node=PRIVATE_NODE,signSol=null,onActivity=()=>{},onScan=()=>{},account,oneShot,workerClient,store,secret,show,on,run,toast,esc,amount,units,compactTokenBalance,importSol,render,same,$,close,tokenIcon=()=>null,usdOf=()=>null,feeUsd=()=>null,solBalance=()=>null,splitXmr=null,walletXmr=()=>null,newBridge=NEW_BRIDGE,readSolana=createAccountReader(),scanTurn=Promise.resolve(),$$=selector=>[...document.querySelectorAll(selector)]}){
 // Every lookup goes through the host ($, $$). The website renders these screens inside a shadow root, where
 // document-wide lookups found nothing (its Open/Private switch, Copy and other screen buttons were never wired).
 const journal=createPrivateJournal({store});
 // Solana signing: the account's own key in the extension; a website host passes signSol (Phantom), which returns the signed
 // transaction (a wallet may add its own compute-budget instructions; the bridge checks only the fee transfers it needs).
 const signTx=async(tx,a)=>{if(signSol)return signSol(tx,a);const key=importSol(a.solSecret);try{if(key.publicKey.toBase58()!==a.sol)throw Error('Selected Solana key differs.');tx.sign(key);}finally{key.secretKey.fill(0);}return tx;};
 let backend=null,holder=null,journalAcc=null,error='',loading=false,statusLine='',refreshQueued=false,holderAccount=null,bridgeBack=null;
 // The last successful read (balances shown while the bridge restarts) and, while it is shown, when it was read.
 let lastGood=null,stale=null;
 const HELD_KEY='xmr20-monero-token-accounts';let heldSeen=null;
 const heldMap=v=>v&&typeof v==='object'&&!Array.isArray(v)?{...v}:{};
 void Promise.resolve().then(()=>store.get(HELD_KEY)).then(v=>{heldSeen=heldMap(v);if(error&&heldBefore())render();},()=>{});
 const holdsTokens=()=>held().length>0||ready()&&assets().some(r=>(r.legacy??[]).some(l=>!l.claimed));
 const heldBefore=()=>Boolean(heldSeen?.[account()?.id]);
 const noteHeld=id=>{if(!id||!ready()||account()?.id!==id)return;const has=holdsTokens();if(heldSeen&&Boolean(heldSeen[id])===has)return;
  void Promise.resolve().then(()=>store.get(HELD_KEY)).then(v=>{const next=heldMap(v);if(Boolean(next[id])!==has){if(has)next[id]=1;else delete next[id];}heldSeen=next;return store.set(HELD_KEY,next);}).catch(()=>{});};
 // The tokens as last shown for each account, from the encrypted journal: listed while a newly opened wallet still syncs.
 let saved={id:null,rows:[]};const savedRows=()=>!ready()&&!error&&saved.id===account()?.id?saved.rows:[];
 const shownRows=(list,total)=>list.map(r=>({mint:r.mint,symbol:r.symbol,name:r.name,total:total(r)})).filter(r=>r.mint&&atomic(r.total)>0n);
 const validShown=v=>(Array.isArray(v)?v:[]).filter(r=>r&&typeof r.mint==='string'&&typeof r.symbol==='string'&&typeof r.name==='string'&&/^[1-9]\d{0,30}$/.test(r.total));
 async function loadShown(id){try{const rows=validShown((await journal.read()).shown?.[id]);if(account()?.id===id){saved={id,rows};if(savedRows().length)render();}}catch{/* refresh() reports a journal that cannot be read */}}
 // The XMR balance of each wallet's last sync, by address: display only, until the wallet has synced again. null removes one.
 let xmrWrites=Promise.resolve();
 async function keptXmr(){await xmrWrites;if(!journal.unlocked)await journal.unlock(secret());return (await journal.read()).xmr??{};}
 function keepXmr(address,balance){xmrWrites=xmrWrites.then(async()=>{if(!journal.unlocked)await journal.unlock(secret());await journal.write(j=>{const all=j.xmr??={};if(balance)all[address]=balance;else delete all[address];});}).catch(()=>{});return xmrWrites;}
 async function saveShown(id,rows){if(!journal.unlocked)return;await journal.write(j=>{if(JSON.stringify(j.shown?.[id]??[])!==JSON.stringify(rows))(j.shown??={})[id]=rows;});if(account()?.id===id)saved={id,rows};}
 // Fast start: balances from the XMR20 indexers' ledger list, every record re-checked here, shown while this device
 // still reads its own coins and checks the list against the chain; sending waits until that finishes.
 let early=null;
 function showEarly(a,status){if(account()?.id!==a.id||!backend||ready())return;holder=status;holderAccount=a.id;early={at:Date.now()};render();}
 const network=()=>backend?.network||'offline-fakechain';const isStagenet=()=>network()==='stagenet';const isMainnet=()=>network()==='mainnet';const isRealChain=()=>isStagenet()||isMainnet();const features=()=>backend?.features||{mine:true,fund:true,bridge:true,credit:false,faucet:false,view:true};const nodeWord=()=>isMainnet()?'Monero node':isStagenet()?'stagenet node':'test daemon';const opWord=()=>isMainnet()?'bridge operator':'test operator';const idxWord=()=>isMainnet()?'bridge indexer':'test indexer';const confirmLater=()=>isRealChain()?`Confirmed after ${backend.confirmations} ${isMainnet()?'Monero':'stagenet'} blocks (about ${isMainnet()?20:30} minutes); refresh later.`:'Advance the chain to confirm.';
 // Success card (27 Oct premium UI): short summary + explorer links; #progress keeps the detailed text.
 const explorerTx=t=>isMainnet()?'https://xmrchain.net/tx/'+t:isStagenet()?'https://stagenet.xmrchain.net/tx/'+t:null;const shortA=a=>a&&a.length>24?a.slice(0,12)+'…'+a.slice(-8):(a||'');const confirmWhen=()=>isRealChain()?`About ${isMainnet()?20:30} minutes`:'After the next blocks';
 // A return of a token on the new bridge waits for 30 blocks, then for the canister's next look and the bridge's next try (up to 10
 // minutes each).
 const returnWhen=two=>two&&isRealChain()?'60 to 80 minutes':confirmWhen(),returnBlocks=two=>two?Math.max(NEW_BRIDGE_BLOCKS,backend.confirmations):backend.confirmations;
 function success(title,rows,txids=[]){const box=$('#pf-review');if(!box)return;box.innerHTML=`<div class="pf-success"><p class="pf-success-head">${ICON.check}<span>${esc(title)}</span></p>${rows.filter(([,v])=>v).map(([k,v])=>`<p class="pf-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></p>`).join('')}${txids.map((t,i)=>{const u=explorerTx(t);return u?`<a class="pf-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">View transaction${txids.length>1?' '+(i+1):''} ↗</a>`:`<p class="pf-mono">Transaction ${esc(t.slice(0,16))}…</p>`;}).join('')}</div>`;
  // Success state: only the card remains; the action button hides and Back becomes Done. #progress keeps its detailed text (hidden).
  const bodyEl=box.closest('.modal-body');if(bodyEl){[...bodyEl.children].forEach(el=>{if(el!==box&&el.id!=='progress'&&!el.classList.contains('pf-screen'))el.style.display='none';});bodyEl.scrollTop=0;}
  $$('#modal button.primary.wide').forEach(b=>{if(b.id!=='pf-back')b.hidden=true;});const backBtn=$('#pf-back');if(backBtn){backBtn.hidden=false;backBtn.textContent='Done';backBtn.classList.remove('secondary');backBtn.classList.add('primary');}
  const pr=progressEl();if(pr)pr.classList.add('pf-quiet');}
 const workers=new Map();
 // A request that never reached the bridge
 // (network failure, or the gateway's 502/503/504 / "Upstream unavailable" while the bridge restarts) is reported as the bridge
 // restarting (code 'bridge-unavailable'); with retry:true it is repeated every 5 s for up to 90 s (a restart takes about 80 s)
 // while the open form says so. Submissions are only ever repeated when the previous attempt did not reach the bridge.
 const RESTARTING='The bridge is restarting. It is usually back within a minute.';
 const unavailable=(status,text)=>status===0||[502,503,504].includes(status)||/upstream unavailable|bad gateway|gateway time/i.test(text||'');
 const post=async(action,body,{retry=false}={})=>{const until=Date.now()+90000;
  for(let attempt=0;;attempt++){let r,v;
   try{r=await fetch(endpoint+'/action/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(120000)});}
   catch(e){r=null;}
   if(r){v=await r.json().catch(()=>({error:'Unreadable reply'}));if(r.ok)return v;}
   const down=!r||unavailable(r.status,v?.error);
   if(!down)throw Error(v.error||'Test backend refused the request.');
   if(!retry||Date.now()>=until){const e=Error(RESTARTING);e.code='bridge-unavailable';throw e;}
   setProgress('The bridge is restarting · waiting for it ('+Math.max(1,Math.round((until-Date.now())/1000))+' s)…');await new Promise(res=>setTimeout(res,5000));}};
 const postR=(action,body)=>post(action,body,{retry:true});
 const accountId=()=>{const a=account();return a?('ext-'+a.id).replace(/[^A-Za-z0-9_-]/g,'').slice(0,64):null;};
 const progressEl=()=>$('#progress');const setProgress=t=>{const el=progressEl();if(el)el.textContent=t;};
 // Scan progress for the syncing card (block heights from the holder worker's scan messages).
 let scanProg=null,scanFirst=0,scanLow=Infinity;const scanPct=()=>scanProg?Math.max(2,Math.min(100,Math.round((scanProg.height-scanProg.start)/Math.max(1,scanProg.target-scanProg.start)*100))):null;
 const trackScan=p=>{if(p?.phase!=='scan'||!Number.isFinite(p.height)||!Number.isFinite(p.target))return;scanLow=Math.min(scanLow,p.height);scanProg={start:Math.min(scanLow,Math.max(Number.isFinite(p.start)?p.start:scanLow,scanFirst)),height:p.height,target:p.target};onScan();};
 let lastStatus='',operationStatus=false;const setStatus=t=>{statusLine=t;const row=$('#pf-status');if(row)row.textContent=t;const el=progressEl();if(el&&(operationStatus||el.textContent===''||el.textContent===lastStatus))el.textContent=t;lastStatus=t;};
 const testHook=point=>{const h=globalThis.__pfTest;if(h?.crashAfter===point){delete h.crashAfter;throw Error('TEST HOOK: simulated interruption after '+point+' (the popup stopped here; nothing else ran).');}};
 async function ensureWorker(a){
  await scanTurn;if(account()?.id!==a.id)throw Error('Wallet changed.');
  for(const [id,w] of workers)if(id!==a.id){w.client.close();workers.delete(id);}
  if(workers.has(a.id))return workers.get(a.id);
  scanProg=null;scanFirst=Number(a.height)||0;scanLow=Infinity;
  const client=workerClient('private-holder.worker.js',{onProgress:p=>{setStatus(p.text||'');trackScan(p);if(p?.phase==='pool-ready'&&p.status)showEarly(a,p.status);}});
  const w={client,tokenAddress:null,accountId:a.id};workers.set(a.id,w);
  try{const opened=await client.call('open',{seed:a.xmrSeed,owner:a.xmr,backend:endpoint,rpc:node||backend.rpcUrl,nativeStartHeight:Number(a.height)||0},240000,{idle:true});if(opened.addressCertificate)void postR('publishAddress',{certificate:opened.addressCertificate}).catch(()=>{});Object.assign(w,{tokenAddress:opened.tokenAddress,domain:opened.domain,shieldedAddress:opened.shieldedAddress,ownerKey:opened.ownerKey,nativeAddress:opened.nativeAddress,scheme:opened.scheme,engine:opened.engine,parameters:opened.parameters});return w;}
  catch(e){client.close();workers.delete(a.id);throw e;}}
 async function ensureRegistered(){if(backend?.registered)return;const a=account(),w=need();await register(a,w.tokenAddress,w);backend=await post('state',{id:accountId()});if(backend.tokenAddress&&backend.tokenAddress!==w.tokenAddress)throw Error('The bridge knows this account under a different token address.');}
 async function register(a,tokenAddress,w=null){if(isRealChain())return post('register',{id:accountId(),sol:a.sol,xmr:w?.nativeAddress||a.xmr,tokenAddress});const keys=await oneShot('private-claim.worker.js','public-keys',{seed:a.xmrSeed,owner:a.xmr});return post('register',{id:accountId(),sol:a.sol,xmr:a.xmr,A:keys.A,B:keys.B,tokenAddress});}
 const current=()=>{const a=account();return a&&workers.get(a.id)?.tokenAddress&&holderAccount===a.id?workers.get(a.id):null;};
 const need=()=>{const w=current();if(!w)throw Error('The token wallet is still opening. Wait for the balances to load and try again.');if(early)throw Error('Still checking this wallet on this device. Sending opens when that finishes (a few minutes the first time).');return w;};
 async function refresh(){const a=account();if(!a)return;if(!a.xmrSeed||!a.sol){error='This account needs both a Monero recovery phrase and a Solana key for the token test.';backend=holder=null;render();return;}
  if(loading){refreshQueued=true;return;}loading=true;error='';if(holderAccount!==a.id){holder=null;journalAcc=null;holderAccount=null;render();}
  // Render once the token wallet is open, so its addresses (receiveInfo) show before the first scan finishes.
  try{if(!journal.unlocked)await journal.unlock(secret());if(account()?.id!==a.id){if(!account())journal.lock();return;}
   if(saved.id!==a.id)await loadShown(a.id);
   const id=accountId();backend=await post('state',{id});const w=await ensureWorker(a);if(account()?.id!==a.id)return;render();
   if(!backend.registered&&!LAZY_REGISTER){await register(a,w.tokenAddress,w);backend=await post('state',{id});}
   if(backend.tokenAddress&&backend.tokenAddress!==w.tokenAddress)throw Error('The test backend knows this install under a different token address.');
   const reserve=[...reservedNative(journal.account(await journal.read(),w.tokenAddress))];
   holder=await w.client.call('sync',{reserveKeyImages:reserve},600000,{idle:true});if(account()?.id!==a.id)return;
   await reconcile(w,holder);journalAcc=journal.account(await journal.read(),w.tokenAddress);holderAccount=a.id;stale=null;early=null;lastGood={account:a.id,at:Date.now(),backend,holder,journalAcc};noteHeld(a.id);setStatus('');
   const rows=shownRows(held(),totalOf);if(saved.id!==a.id||JSON.stringify(rows)!==JSON.stringify(saved.rows))void saveShown(a.id,rows).catch(()=>{});}
  catch(e){if(account()?.id===a.id){if(e.code==='bridge-unavailable'&&lastGood&&lastGood.account===a.id){backend=lastGood.backend;holder=lastGood.holder;journalAcc=lastGood.journalAcc;holderAccount=a.id;stale={at:lastGood.at,message:e.message};}else{error=e.message;holder=null;early=null;}}}
  finally{loading=false;if(account()?.id===a.id)render();if(refreshQueued){refreshQueued=false;void refresh();}}}
 // Journal reconciliation against the LOCAL replica (every record of every carrier): settled operations move to history;
 // signed carriers absent from the chain are re-sent AS-IS after a lookup; stale operations whose inputs were spent elsewhere
 // are rejected without a fee; a rolled-back record returns its operation to the signed state (same carriers, no new fee).
 const spentTokens=status=>{const s=new Set((status.shielded?.spent||[]).map(n=>n.commitment));const live=new Set((status.public?.notes||[]).map(n=>n.id));return {s,live};};
 async function reconcile(w,status){const conf=backend.confirmations;const now=Date.now();const republish=[],claimQueue=[],release=[];const {s:spentShielded,live:livePublic}=spentTokens(status);
  await journal.write(j=>{const acc=journal.account(j,w.tokenAddress);
   for(const hpast of acc.history.slice()){if((hpast.status==='confirmed'||hpast.status==='mined')&&hpast.recordIds?.length&&hpast.recordIds.some(r=>!status.records[r])&&hpast.carriers?.some(c=>c?.blob)&&hpast.id&&!acc.pending[hpast.id]){acc.history=acc.history.filter(x=>x!==hpast);const {settled,...entry}=hpast;acc.pending[hpast.id]={...entry,status:'signed',heartbeat:0,error:'The chain rolled back below this operation; the same carrier(s) are re-sent (no new fee).',rolledBack:(entry.rolledBack||0)+1};}}
   for(const [id,p] of Object.entries(acc.pending)){const recs=(p.recordIds||[]).map(r=>status.records[r]||null);
    // Stale installation / stale backup: an input of a saved record was spent by another operation. Never send it: reject, release the XMR input(s), no fee.
    const inputsGone=(p.reserved||[]).some(c=>p.inputKind==='public'?(!livePublic.has(c)&&!recs.some(Boolean)):spentShielded.has(c));
    if(recs.every(r=>!r)&&inputsGone&&['built','signed','published','partial','missing','conflicted'].includes(p.status)){p.status='rejected';p.error='Inputs already spent by another installation (or an earlier operation); this saved operation was NOT sent and no carrier fee was paid'+(p.carriers?.some(Boolean)?' (signed carrier(s) discarded)':'')+'.';acc.history.unshift({...p,id,settled:now});acc.history=acc.history.slice(0,30);delete acc.pending[id];for(const k of p.nativeInputs||[])release.push(k);continue;}
    if(recs.length&&recs.every(Boolean)){const anyRejected=recs.some(r=>r.status==='rejected');const allAccepted=recs.every(r=>r.status==='accepted');p.txids=recs.map(r=>r.txid);p.height=Math.max(...recs.map(r=>r.height));p.confirmations=Math.min(...recs.map(r=>r.confirmations));
     if(anyRejected){p.status='rejected';p.error=recs.find(r=>r.status==='rejected').error;}else if(allAccepted){p.status=p.confirmations>=conf?'confirmed':'mined';}else{p.status='partial';p.error=undefined;}
     if(p.status==='confirmed'||p.status==='rejected'){acc.history.unshift({...p,id,settled:now});acc.history=acc.history.slice(0,30);delete acc.pending[id];if(p.status==='rejected')for(const c of p.carriers||[])if(c?.keyImage)release.push(c.keyImage);}continue;}
    const live=now-(p.heartbeat||p.created)<20000;
    if(p.status==='selected'||p.status==='quoted'){if(!live){for(const k of p.nativeInputs||[])release.push(k);delete acc.pending[id];}continue;}
    if(live&&(p.status==='built'||p.status==='signed'))continue;
    // Some carriers are not on chain: re-send those (lookup first), one by one.
    if(['signed','broadcasting','uncertain','missing','partial'].includes(p.status)||(p.status==='published'&&status.tip-(p.publishedAtTip??status.tip)>=2)){(p.carriers||[]).forEach((c,i)=>{if(c?.blob&&!recs[i]&&!['refused','conflicted'].includes(c.status))republish.push([id,i]);});}}
   for(const [claim,c] of Object.entries(acc.claims))if(c.phase==='signed')claimQueue.push(claim);});
  if(release.length)await w.client.call('nativeRelease',{keyImages:release},30000).catch(()=>{});
  for(const [id,i] of republish){const acc=journal.account(await journal.read(),w.tokenAddress);const p=acc.pending[id];const c=p?.carriers?.[i];if(!c?.blob)continue;const txid=c.txid;
   setProgress(`Reconciling: asking the ${nodeWord()} whether carrier ${txid.slice(0,16)}… is already known (nothing is re-sent blindly)…`);
   let look=null;try{look=await w.client.call('carrierLookup',{txid},60000);}
   catch(e){await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[id];if(q){if(q.status!=='signed')q.status='uncertain';q.error='The node could not be reached to check this carrier ('+e.message+'); it is checked again on the next refresh.';}});continue;}
   if(look.known){await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[id];if(!q)return;q.carriers[i]={...q.carriers[i],status:look.inPool?'published':'mined'};Object.assign(q,{status:q.carriers.every(x=>['published','mined'].includes(x?.status))?'published':'partial',publishedAtTip:status.tip,recovered:true,error:undefined});});continue;}
   // Positively unknown. Is the saved record still admissible (or a pending half)? Never send a stale carrier.
   const v=await w.client.call('verify',p.wires.length>1?{wires:p.wires}:{wire:p.wires[0]},60000).catch(()=>null);
   if(v&&v.record==='rejected'){await journal.write(j=>{const a2=journal.account(j,w.tokenAddress);const q=a2.pending[id];if(!q)return;q.status='rejected';q.error='The node does not hold this carrier and the saved record no longer passes local admission (its inputs were spent elsewhere): the stale carrier was NOT sent and no fee was paid.';a2.history.unshift({...q,id,settled:Date.now()});a2.history=a2.history.slice(0,30);delete a2.pending[id];});for(const cc of p.carriers||[])if(cc?.keyImage)await w.client.call('nativeRelease',{keyImages:[cc.keyImage]},30000).catch(()=>{});continue;}
   setProgress(`Reconciling: the ${nodeWord()} does not know signed carrier ${i+1} of ${p.carriers.length}; re-sending the SAME transaction (no new fee)…`);
   await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[id];if(q){q.status='broadcasting';q.carriers[i]={...q.carriers[i],status:'broadcasting'};}});
   try{const r=await w.client.call('carrierPublishRecover',{blob:c.blob,txid},240000);await applyPublishOutcome(w,id,i,r,status.tip);}
   catch(e){await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[id];if(q){q.status='uncertain';q.error='Broadcast outcome unknown: '+e.message+'. Checked against the node on the next refresh.';}});}}
  for(const claim of claimQueue){const acc=journal.account(await journal.read(),w.tokenAddress);const c=acc.claims[claim];setProgress('Reconciling: submitting a signed migration claim that was interrupted…');
   try{await postR('claimSubmit',{id:accountId(),body:c.body,legacySignature:c.signature,symbol:c.symbol||'X'});await journal.write(j=>{journal.account(j,w.tokenAddress).claims[claim].phase='submitted';});}
   catch(e){if(/already/i.test(e.message))await journal.write(j=>{journal.account(j,w.tokenAddress).claims[claim]={...c,phase:'submitted',note:e.message};});else await journal.write(j=>{journal.account(j,w.tokenAddress).claims[claim].error=e.message;});}}}
 // Map one carrier's publish outcome onto the operation: all carriers published -> 'published'; some -> 'partial';
 // uncertain -> 'uncertain'; refused -> 'conflicted' (XMR input spent elsewhere) or 'refused'. The proved record(s) are kept.
 async function applyPublishOutcome(w,opId,i,pub,tip){await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[opId];if(!q)return;carrierOutcomeTransition(q,i,pub);if(pub.ok)q.publishedAtTip=tip;});return pub;}
 // Explicit abandonment (M3): only when no carrier is on chain or in flight; releases the token and XMR reservations, keeps a history row.
 async function abandonPending(w,opId){const release=[];await journal.write(j=>{const acc=journal.account(j,w.tokenAddress);const p=acc.pending[opId];if(!p)throw Error('No such pending operation.');if(!canAbandon(p))throw Error('This operation cannot be abandoned: a carrier is on chain or in flight; it completes or is rejected by the chain.');for(const c of p.carriers||[])if(c?.keyImage)release.push(c.keyImage);for(const k of p.nativeInputs||[])release.push(k);acc.history.unshift({...p,id:opId,status:'abandoned',settled:Date.now()});acc.history=acc.history.slice(0,30);delete acc.pending[opId];});
  if(release.length)await w.client.call('nativeRelease',{keyImages:[...new Set(release)]},30000).catch(()=>{});}
 const assets=()=>backend?.assets??[];
 // Notes a pending
 // operation has reserved (sent, not yet complete) are left out of the balances shown and spendable; change returns when it completes.
 // The statuses that keep their notes reserved (reservedCommitments in private-journal.js), plus 'partial'.
 const LIVE_STATUSES=['selected','quoted','built','signed','broadcasting','uncertain','published','partial','missing','mined','conflicted','refused'];
 const reservedNow=()=>{const out=new Set();for(const p of Object.values(journalAcc?.pending??{}))if(LIVE_STATUSES.includes(p.status))for(const c of p.reserved||[])out.add(c);return out;};
 // Notes anchored in a Monero Market lot are never spent by an ordinary send or bridge (the engine skips them until the lot is
 // cancelled), so they are held out of the spendable open balance like a pending operation's notes: Max fills what the engine
 // accepts, and the forms say how much sits in lots.
 const heldOf=(total,notes,key)=>splitSpendable(total,notes,{key,reserved:reservedNow()});
 const pubHeld=r=>heldOf(holder?.public?.balances?.[r.asset]??'0',publicNotesOf(r),'id'),shHeld=r=>heldOf(holder?.shielded?.balances?.[r.asset]??'0',shieldedNotesOf(r),'commitment');
 const pubOf=r=>pubHeld(r).free;const shOf=r=>shHeld(r).free;const lotsOf=r=>pubHeld(r).lots;
 // A form shows what the engine accepts NOW: the engine's note view and the journal (pending reservations) are re-read on this
 // device before the form opens, so a snapshot kept from the last refresh (for example while the bridge was unreachable) cannot
 // overstate the Open balance that Max fills and the checks use. Both calls are local; a failure keeps the snapshot.
 async function freshView(){const w=current();if(!w)return;
  try{const st=await w.client.call('status',{},15000);if(st?.public&&st?.shielded&&holder)holder={...holder,public:st.public,shielded:st.shielded,tip:st.tip??holder.tip};}catch{}
  try{if(journal.unlocked)journalAcc=journal.account(await journal.read(),w.tokenAddress);}catch{}}
 const lotNote=r=>atomic(lotsOf(r))>0n?`<p class="pf-hint pf-lots">${esc(amount(lotsOf(r)))} ${esc(r.symbol)} is listed on the Monero Market and is not spent here. Cancel the lot to use it.</p>`:'';
 function selectError(e,symbol){const t=String(e?.message||'');let m=/^Insufficient unreserved (public|shielded) balance of this asset: (\d+) available/.exec(t);
  if(m)return Error(`Only ${amount(m[2])} ${symbol} can be ${m[1]==='public'?'spent from the open balance':'sent privately'} right now; the rest is reserved by a pending operation${m[1]==='public'?' or listed on the Monero Market':''}. Enter at most ${amount(m[2])} ${symbol}, or refresh and try again.`);
  m=/^No set of up to (\w+) unreserved (public|shielded) notes covers/.exec(t);
  if(m)return Error(`Your ${m[2]==='public'?'open':'private'} ${symbol} is split across more than ${m[1]} notes and one step spends at most ${m[1]}. Enter a smaller amount${m[2]==='public'?', or send the open balance to yourself once to merge it':''}.`);
  return e;}
 // pubOf/shOf above are what can be SPENT now
 // (a pending operation reserves its whole input notes, change included); the balances SHOWN subtract only the amount each pending
 // operation moves, while its inputs are still unspent here (once the engine sees them spent, its balances already include the
 // result). A shield/unshield amount is shown as arriving on the other side, so the total stays the same.
 const inFlight=r=>{const out=[];const pubNotes=publicNotesOf(r),shNotes=shieldedNotesOf(r);
  for(const p of Object.values(journalAcc?.pending??{})){if(p.asset!==r.asset||!LIVE_STATUSES.includes(p.status))continue;
   const pub=p.inputKind!=='shielded',res=new Set(p.reserved||[]);let inputs=0n;
   for(const n of pub?pubNotes:shNotes)if(!n.spent&&res.has(pub?n.id:n.commitment))inputs+=BigInt(n.amount||0);if(inputs<=0n)continue;
   let moved=inputs;try{if(/^\d+$/.test(String(p.amount??'')))moved=BigInt(p.amount);}catch{}
   out.push({kind:p.kind,pub,moved:moved<inputs?moved:inputs});}
  return out;};
 const movedFrom=(r,pub)=>inFlight(r).filter(o=>o.pub===pub).reduce((n,o)=>n+o.moved,0n);
 const arrivingTo=(r,pub)=>inFlight(r).filter(o=>pub?o.kind==='unshield':o.kind==='shield').reduce((n,o)=>n+o.moved,0n);
 // True while this token has a private balance, or a move into or out of it is on its way: only then the screens mention it.
 const hasPrivate=r=>BigInt(shShown(r))>0n||arrivingTo(r,false)>0n||movedFrom(r,false)>0n;
 const shownOf=(total,moved)=>{const t=BigInt(total||0);return (t>moved?t-moved:0n).toString();};
 const pubShown=r=>shownOf(holder?.public?.balances?.[r.asset]??'0',movedFrom(r,true)),shShown=r=>shownOf(holder?.shielded?.balances?.[r.asset]??'0',movedFrom(r,false));
 const shieldedNotesOf=r=>(holder?.shielded?.notes??[]).filter(n=>n.asset===r.asset);const publicNotesOf=r=>(holder?.public?.notes??[]).filter(n=>n.asset===r.asset);
 const pendingOf=r=>Object.entries(journalAcc?.pending??{}).filter(([,p])=>p.asset===r.asset).map(([id,p])=>({id,...p}));
 // Tokens arriving at this
 // wallet. First while they wait in the node's pool (holder.incoming: the engine's read-only check; not in the balance yet), then
 // each note from the last blocks until it has all its confirmations (already in the balance). Notes from this wallet's own
 // operations (change of a send, Make private/open) are left out; amounts of one transaction are added together.
 const ownTxids=()=>{const out=new Set(),add=p=>{for(const t of p?.txids||[])out.add(t);for(const c of p?.carriers||[])if(c?.txid)out.add(c.txid);};for(const p of Object.values(journalAcc?.pending??{}))add(p);for(const h of journalAcc?.history??[])add(h);return out;};
 const kindOfTx=txid=>{for(const x of Object.values(holder?.records??{}))if(x?.txid===txid)return x.kind;return null;};
 const IN_TITLE=k=>k==='public-credit'?'Arriving from Solana':/^private-part/.test(String(k||''))?'Received privately':'Received';
 function incomingOf(r){const n=backend?.confirmations||10,tip=holder?.tip??0,own=ownTxids(),rows=new Map();
  const put=(txid,title,status,amt)=>{const k=txid+'|'+status,x=rows.get(k);if(x)x.amount=(BigInt(x.amount)+BigInt(amt)).toString();else rows.set(k,{txid,title,status,amount:String(amt)});};
  for(const x of holder?.incoming||[])if(x?.asset===r.asset&&x.txid&&!own.has(x.txid))put(x.txid,IN_TITLE(x.record),'Pending',x.amount);
  for(const o of [...shieldedNotesOf(r).filter(o=>!o.spent),...publicNotesOf(r)])if(Number.isSafeInteger(o.height)&&o.txid&&!own.has(o.txid)&&tip-o.height+1<n)
   put(o.txid,IN_TITLE(kindOfTx(o.txid)),`Confirming · ${Math.max(1,tip-o.height+1)}/${n}`,o.amount);
  return [...rows.values()];}
 const tokenAddress=()=>current()?.tokenAddress||holder?.tokenAddress||'';
 const native=()=>holder?.native||null;
 const nativeLine=()=>{const n=native();if(!n)return 'XMR for carrier fees: unavailable';const spendable=n.outputs.filter(o=>!o.spent&&!o.reserved&&n.tip>=o.unlockedAt).length;const lockedAt=n.outputs.filter(o=>!o.spent&&!o.reserved&&n.tip<o.unlockedAt).map(o=>o.unlockedAt);return `XMR for carrier fees: ${xmr(n.unlocked)} XMR spendable in ${spendable} output${spendable===1?'':'s'}${BigInt(n.locked)>0n?` · ${xmr(n.locked)} XMR locked until block ${Math.max(...lockedAt)}`:''}${BigInt(n.reserved)>0n?` · ${xmr(n.reserved)} XMR reserved by pending carriers`:''}`;};
 const spendableOutputs=()=>{const n=native();return n?n.outputs.filter(o=>!o.spent&&!o.reserved&&n.tip>=o.unlockedAt).length:0;};
 // Coins held, counting ones still locked, so a fresh split is not offered again.
 const heldOutputs=()=>{const n=native();return n?n.outputs.filter(o=>!o.spent&&!o.reserved).length:0;};
 // The token engine pays fees from the main address only. XMR the Monero wallet holds while the engine sees none is at a
 // private receive address (8…): `ready` of it can be moved to the main address now. After a move, until it is in a block: moving.
 let movedXmr=null;
 const awayXmr=()=>{if(!splitXmr||!isRealChain()||!native()||heldOutputs())return null;const x=walletXmr(),all=atomic(x?.balanceRaw||'0');
  if(movedXmr?.id===accountId()&&Date.now()-movedXmr.at<30*60000)return {moving:true};return all>0n?{ready:atomic(x.unlockedRaw||'0')>0n}:null;};
 const AWAY={moving:'Your XMR is moving to your main address. Try again in about 20 minutes.',wait:'Your XMR is still confirming. Try again in about 20 minutes.',ready:'Your XMR is at a private receive address. Move it to your main address to pay network fees.'};
 const awayText=x=>x.moving?AWAY.moving:x.ready?AWAY.ready:AWAY.wait;
 // Why this account cannot pay the Monero network fee of an operation right now, and what to do about it.
 const feeXmrMissing=need=>features().fund?'Mine test XMR to this account first.':heldOutputs()>=need?'Your XMR is still confirming. Try again in about 20 minutes.'
  :awayXmr()?awayText(awayXmr())+(awayXmr().ready?' Open Bridge to Solana and tap Move.':'')
  :!heldOutputs()?'This account has no XMR for the Monero network fee. Send it a little XMR (about 0.001), wait about 20 minutes, then try again.'
  :`This needs ${need} separate XMR coins for its network fees and this account has ${heldOutputs()}. `+(splitOffered()?'Use Split on the Monero screen, then try again in about 20 minutes.':'Send it a little more XMR, then try again in about 20 minutes.');
 const splitOffered=()=>{const n=native();return Boolean(splitXmr)&&isRealChain()&&!!n&&heldOutputs()<2&&BigInt(n.unlocked||'0')+BigInt(n.locked||'0')>0n;};
 // What a private send still needs, each with its one-click fix.
 function privateNeedsHTML(r){if(!isRealChain())return '';const n=native(),items=[];
  if(atomic(shOf(r))<=0n)items.push(`<p class="pf-note">You have no private ${esc(r.symbol)} yet. Make some private first (1 Monero transaction).</p><button class="secondary wide" id="pf-go-shield">Make ${esc(r.symbol)} private</button>`);
  if(heldOutputs()<2)items.push(splitOffered()?`<p class="pf-note">A private transfer is 2 Monero transactions, each paying its fee from a different XMR coin. This account has ${heldOutputs()}. One click splits your XMR into 3 coins (a small Monero fee), ready in about 20 minutes.</p><button class="primary wide" id="pf-enable-private">Enable private transfers</button>`:
   `<p class="pf-note">A private transfer pays 2 small Monero fees from 2 separate XMR coins. Receive a little XMR (about 0.001) at your Monero address first${n?'':' and wait for this wallet to finish syncing'}.</p>`);
  else if(spendableOutputs()<2)items.push('<p class="pf-note">Your XMR coins are still confirming. Private transfers work once 2 of them unlock, about 20 minutes after they arrived.</p>');
  return items.length?`<div class="pf-card pf-needs"><div class="pf-card-head"><span>Before you send privately</span></div>${items.join('')}</div>`:'';}
 // XMR20 on Monero is an ordinary row in the wallet's token list (the wallet places it in its Monero section).
 const coinHTML=(r,big=false,net='xmr')=>{const img=r?.mint?tokenIcon(r.mint):null;return `<span class="coin-wrap${big?' big':''}"><span class="coin pf-coin-row">${img?`<img class="token-image" src="${esc(img)}" alt="" width="48" height="48" decoding="async">`:''}<span class="pf-coin-text">${esc((r?.symbol||'XMR20').slice(0,5))}</span></span><i class="chain-badge ${net}" title="On ${net==='sol'?'Solana':'Monero'}" aria-hidden="true">${net==='sol'?'S':'M'}</i></span>`;};
 const placeholder=()=>assets()[0]||{symbol:'XMR20',name:'XMR20',mint:null};
 const totalOf=r=>(BigInt(pubShown(r))+BigInt(shShown(r))+arrivingTo(r,true)+arrivingTo(r,false)).toString();
 const ready=()=>Boolean(backend&&holder&&holderAccount===account()?.id);
 // Tokens this account holds on Monero (open or private) or has pending; a ticker shared by several tokens shows its mint.
 const held=()=>ready()?assets().filter(r=>atomic(totalOf(r))>0n||pendingOf(r).length||incomingOf(r).length):[];
 const shortMint=m=>m?m.slice(0,4)+'…'+m.slice(-4):'';
 const label=r=>assets().filter(x=>x.symbol===r.symbol).length>1?'On Monero · '+shortMint(r.mint):'On Monero';
 function rowsHTML(){if(!accountId())return '';
  if(error)return !heldBefore()?'':`<button class="asset pf-asset pf-asset-error home-row" id="pf-error-row">${coinHTML(placeholder())}<span class="asset-info"><strong>XMR20 tokens</strong><small>${error===RESTARTING?'On Monero · Bridge restarting':'On Monero · Unavailable right now'}</small></span><span class="asset-value"><span class="pf-retry">Retry</span><small title="${esc(error)}">${esc(error===RESTARTING?'Back within a minute':error.slice(0,60))}</small></span></button>`;
  const staleNote=stale&&ready()&&holdsTokens()?`<div class="empty" role="status" style="padding:6px 12px;font-size:11px;line-height:1.35;color:#c9a27e"><strong style="display:block;font-size:12px">Bridge restarting</strong>Balances as read at ${esc(new Date(stale.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))}; they refresh when it is back, usually within a minute.</div>`:'';
  let html=savedRows().map((r,i)=>`<button class="asset pf-asset home-row" id="asset-saved-${i}">${coinHTML(r)}<span class="asset-info"><strong>${esc(r.name)}</strong><small title="${esc(amount(r.total))} ${esc(r.symbol)}">${esc(compactTokenBalance(r.total))} ${esc(r.symbol)}</small></span><span class="asset-value"><span class="asset-usd">${esc(usdOf(r.mint,r.total)??'')}</span><small>Updating</small></span></button>`).join('');held().forEach(r=>{const i=assets().indexOf(r),pend=pendingOf(r),total=totalOf(r),value=usdOf(r.mint,total);
   const waiting=pend.length+incomingOf(r).length,state=waiting?waiting+' pending':atomic(shOf(r))>0n?compactTokenBalance(shOf(r))+' private':'';
   html+=`<button class="asset pf-asset home-row" id="asset-private-${i}">${coinHTML(r)}<span class="asset-info"><strong>${esc(r.name)}</strong><small title="${esc(amount(total))} ${esc(r.symbol)}">${esc(compactTokenBalance(total))} ${esc(r.symbol)}${label(r)==='On Monero'?'':' · '+esc(shortMint(r.mint))}</small></span><span class="asset-value"><span class="asset-usd">${esc(value??'')}</span>${state?`<small>${esc(state)}</small>`:''}</span></button>`;});
  if(ready())assets().forEach((r,i)=>(r.legacy??[]).filter(l=>!l.claimed).forEach((l,j)=>{html+=`<button class="asset legacy-asset" id="asset-legacy-${i}-${j}"><span class="coin"><span class="coin-fallback">L</span></span><span class="asset-info"><strong>Legacy ${esc(r.symbol)} (not migrated)</strong><small>Previously bridged tokens · migrate to the new open format</small></span><span class="asset-value"><span title="${esc(amount(l.amount))} ${esc(r.symbol)}">${esc(compactTokenBalance(l.amount))} ${esc(r.symbol)}</span><small>Legacy</small></span></button>`;}));
  return staleNote+html;}
 // Monero-side scan state for the wallet's Monero row (shown as syncing on the Monero row itself).
 function syncStatus(){return {syncing:Boolean(accountId()&&!error&&!ready()),pct:scanPct(),error:error||null,restarting:Boolean(stale)||error===RESTARTING,staleAt:stale?.at??null};}
 // Receive: this account's unified token address (known once the token wallet is open, before its first scan finishes).
 // Also the private address (xmr20p1…), known as soon as the token wallet is open (the website's wallet header shows it).
 function receiveInfo(){const a=account(),shielded=(a&&workers.get(a.id)?.shieldedAddress)||holder?.shieldedAddress||null;return {tokenAddress:(a&&workers.get(a.id)?.tokenAddress)||holder?.tokenAddress||null,privateAddress:shielded?shownPrivateAddress(shielded):null,...syncStatus()};}
 // Held tokens for the wallet's Send and Bridge screens.
 function heldTokens(){return held().map(r=>({mint:r.mint,symbol:r.symbol,name:r.name,label:label(r),open:pubShown(r),private:shShown(r),total:totalOf(r),openSpendable:pubOf(r),privateSpendable:shOf(r)}));}
 // The bridge charges SOL to the operator's wallet —
 // a bridge fee with each deposit (plus a one-time setup when a token is new to the bridge) and a payout fee with each
 // redemption. The wallet shows both before approval, checks every fee transfer it signs and caps it.
 const solStr=l=>{const v=Number(BigInt(l))/1e9;return v.toLocaleString('en-US',{maximumFractionDigits:v<0.001?6:4});};
 const feeSchedule=()=>backend?.fees||null;
 // A review card with Approve / Cancel (same layout as the Monero fee review); resolves on Approve.
 // Everything a bridge costs besides the token's own fee, as one figure: in dollars when prices are known, else in coins.
 function feeTotal(piconero,lamports){const v=feeUsd(String(piconero),String(lamports));if(v)return v.startsWith('<')?'Under '+v.slice(1):'About '+v;return [lamports>0n?solStr(lamports)+' SOL':'',piconero>0n?xmr(piconero)+' XMR':''].filter(Boolean).join(' + ');}
 const feeDetails=(lines,notes=[])=>`<details class="pf-more"><summary>Fee details</summary>${lines.map(([k,v])=>`<p class="pf-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></p>`).join('')}${notes.map(n=>`<p class="subtle">${esc(n)}</p>`).join('')}</details>`;
 function approveReview({head,rows,notes=[],details='',button}){return new Promise((resolve,reject)=>{const box=$('#pf-review');if(!box)return reject(Error('Review area missing'));
  box.innerHTML=`<div class="pf-receipt"><p class="pf-receipt-head">${esc(head)}</p>${rows.map(([k,v],i)=>`<p class="pf-row${i===0?' pf-row-big':''}"><span>${esc(k)}</span><strong>${esc(v)}</strong></p>`).join('')}${notes.map(n=>`<p class="pf-note">${esc(n)}</p>`).join('')}${details}</div>`;
  setProgress('Nothing is sent until you approve.');
  const primary=$('#modal button.primary.wide:not([hidden])');const anchor=primary&&primary.parentElement?primary:null;
  const approve=document.createElement('button');approve.className='primary wide';approve.id='pf-approve';approve.dataset.keep='1';approve.textContent=button;
  const cancel=document.createElement('button');cancel.className='secondary wide';cancel.id='pf-cancel';cancel.dataset.keep='1';cancel.textContent='Cancel';
  if(anchor){anchor.parentElement.insertBefore(approve,anchor);anchor.parentElement.insertBefore(cancel,anchor);anchor.hidden=true;}else box.append(approve,cancel);
  const backBtn=$('#pf-back');if(backBtn)backBtn.hidden=true;const bodyEl=box.closest('.modal-body');const folded=bodyEl?[...bodyEl.children].filter(el=>el!==box&&el.id!=='progress'&&!el.classList.contains('pf-screen')&&el.style.display!=='none').map(el=>[el,el.style.display]):[];folded.forEach(([el])=>{el.style.display='none';});if(bodyEl)bodyEl.scrollTop=0;
  const done=()=>{approve.remove();cancel.remove();if(anchor)anchor.hidden=false;if(backBtn)backBtn.hidden=false;folded.forEach(([el,d])=>{el.style.display=d;});box.innerHTML='';};
  approve.onclick=()=>{done();resolve(true);};cancel.onclick=()=>{done();setProgress('');reject(Error('Cancelled. Nothing was signed or sent.'));};});}
 // Which bridge holds a token, the old one or the new one: read from Solana for each bridge step, not taken from the bridge.
 const homeOf=async mint=>bridgeHome(mint,await readSolana(bridgeAccounts(mint,newBridge)),newBridge);
 // Pay one redemption's payout fee (after its burn, or later from the payouts list).
 async function payPayoutFee(binding,shown){const a=account();const q=await postR('feeQuote',{id:accountId(),binding});if(!q.due)return q;const lamports=BigInt(q.lamports);
  if(lamports>BigInt(shown||0))throw Error('The bridge asked for a higher fee than the one shown. Nothing was signed.');const ix=feeTransfer(q.instruction,{from:a.sol,to:BRIDGE.operatorFees,lamports});if(!q.recentBlockhash)throw Error('The bridge did not return a recent blockhash.');
  const tx=await signTx(new Transaction({recentBlockhash:q.recentBlockhash,feePayer:new PublicKey(a.sol)}).add(ix),a);
  return postR('feeSubmit',{id:accountId(),binding,transaction:btoa(String.fromCharCode(...tx.serialize()))});}
 // XMR20 held as Monero tokens, for the wallet's total balance and price requests (same atomic units as the Solana mint).
 function portfolioRows(){return held().map(r=>({mint:r.mint,amountRaw:totalOf(r),ticker:r.symbol,name:r.name,network:'monero',format:'open-private'}));}
 // The Solana side of the same token: the wallet's Solana token screen offers "Bridge to Monero" for mints this bridge carries.
 const bridgeAsset=mint=>features().bridge!==false&&assets().find(r=>r.mint===mint)||null;
 const bridgeable=mint=>Boolean(mint&&(bridgeAsset(mint)||(backend?.features?.anyToken&&features().bridge!==false)||(!backend&&mint===KNOWN_BRIDGE_MINT)));
 // The bridge and send forms need this account's token wallet (keys and the bridge state); on a first open it is still syncing.
 async function waitReady(){const a=account();if(!a)return null;
  for(let i=0;!(ready()&&current());i++){if(error)throw Error(error===RESTARTING?error:'Monero tokens are unavailable right now: '+error);if(i>=600)throw Error('Monero is still syncing. Try again in a minute.');const pct=scanPct();setProgress(`Monero is syncing${pct==null?'':' · '+pct+'%'}. This opens when it finishes…`);await new Promise(r=>setTimeout(r,1000));if(account()?.id!==a.id)return null;}
  setProgress('');return a;}
 // `info` describes a launched token the bridge has not carried yet ({symbol, name, solanaBalance}); the bridge adds it on the
 // first deposit (multi-token bridge, features.anyToken).
 async function openBridge(mint,direction='deposit',back=null,info=null){
  if(!await waitReady())return;
  if(!backend?.registered){setProgress('Connecting this account to the bridge…');await ensureRegistered();setProgress('');}
  let r=bridgeAsset(mint);
  if(!r&&direction==='deposit'&&backend?.features?.anyToken&&info)r={symbol:info.symbol,ticker:info.symbol,name:info.name||info.symbol,mint,decimals:6,feeBps:null,solanaBalance:info.solanaBalance??null,payouts:[],legacy:[],provisional:true};
  if(!r)throw Error(`${info?.symbol||'This token'} cannot be bridged yet: the bridge update that carries every XMR20 token is not live.`);bridgeBack=back;bridgeForm(r,direction);}
 async function openSend(mint,back=null){if(!await waitReady())return;const r=assets().find(x=>x.mint===mint);if(!r)throw Error('No such token on Monero.');bridgeBack=back;sendForm(r);}
 // A token from the saved list opens once the scan has confirmed it.
 async function openSaved(r){show(r.name,`${MARK}<p id="pf-wait" class="pf-hint" role="status"></p>`);const line=$('#pf-wait'),here=()=>line&&line===$('#pf-wait');
  while(here()&&!(ready()&&current())){if(error){line.textContent='Monero tokens are unavailable right now: '+error;return;}const pct=scanPct();line.textContent=`Monero is syncing${pct==null?'':' · '+pct+'%'}. This opens when it finishes.`;await new Promise(done=>setTimeout(done,500));}
  if(!here())return;const now=held().find(x=>x.mint===r.mint);if(now)detail(now);else line.textContent=`This account no longer holds ${r.symbol} on Monero.`;}
 // One sync of another account of this wallet, for “Sync all wallets”: its scan progress is saved as when it is open, and its
 // tokens are kept for the list. Nothing is sent and nothing is registered with the bridge.
 async function syncOther(b,{onProgress=()=>{},stopped=()=>false}={}){if(!b?.xmrSeed||!b.xmr||!b.sol)return;if(!backend)throw Error('The bridge does not answer.');await scanTurn;if(stopped())return;
  const client=workerClient('private-holder.worker.js',{onProgress:p=>{if(stopped())client.close();else if(p?.phase==='scan')onProgress(p);}});
  try{await client.call('open',{seed:b.xmrSeed,owner:b.xmr,backend:endpoint,rpc:node||backend.rpcUrl,nativeStartHeight:Number(b.height)||0},240000,{idle:true});if(stopped())return;
   const st=await client.call('sync',{reserveKeyImages:[]},600000,{idle:true});if(stopped())return;
   await saveShown(b.id,shownRows(assets(),r=>(BigInt(st.public?.balances?.[r.asset]??0)+BigInt(st.shielded?.balances?.[r.asset]??0)).toString()));}
  finally{client.close();}}
 function bind(){savedRows().forEach((r,i)=>on('asset-saved-'+i,()=>void openSaved(r)));if($('#pf-error-row'))on('pf-error-row',()=>{error='';render();void refresh();});assets().forEach((r,i)=>{on('asset-private-'+i,()=>detail(r));(r.legacy??[]).filter(l=>!l.claimed).forEach((l,j)=>on(`asset-legacy-${i}-${j}`,()=>legacyDetail(r,l)));});}
 const testNote=()=>`<p class="subtle">${isMainnet()?'MAINNET BETA — REAL FUNDS. Experimental, not independently reviewed. ':isStagenet()?'STAGENET TEST WALLET — test funds only. ':'Synthetic test. '}Tokens are open: amounts and owner keys are visible on chain. Token keys are derived in this extension from the account’s recovery phrase (scheme ${SCHEME}); the chain is scanned locally. Carrier transactions are built, signed and paid by this wallet with ${isMainnet()?'real':isStagenet()?'worthless stagenet':'test'} XMR and sent to the node directly; there is no relay. Private proofs use Penumbra’s published circuits and keys; this is experimental research, not an audited product. Nothing here touches real funds.</p>`;
 const paramsNote=()=>{const p=current()?.parameters;if(!p)return '';return `<p class="subtle" id="pf-params">Proving parameters: ${esc(p.label)}. Every parameter file is authenticated against the manifest shipped in this build (sha256 ${esc(p.manifestSha256.slice(0,16))}…${p.pinnedInBuild?', pinned in the worker':''}) before it is used.</p>`;};
 const statusWord=p=>({selected:'selecting inputs (nothing sent, no fee)',quoted:'fees quoted, awaiting approval (nothing sent)',built:'proved · needs carrier(s) (approve the fee to publish)',signed:'carrier(s) signed · not yet broadcast',broadcasting:'sending to the node · outcome not yet known',uncertain:'broadcast outcome UNKNOWN · the node is asked again on refresh (nothing re-sent blindly)',published:'published · in the node’s pool, waiting for a block',partial:`partially published · ${(p.carriers||[]).filter(c=>c&&['published','mined'].includes(c.status)).length} of ${(p.carriers||[]).length} carriers on their way; the rest is re-sent on refresh`,mined:`mined · ${p.confirmations||0} of ${backend?.confirmations} confirmations`,missing:'carrier not seen on chain yet (checked against the node on refresh)',conflicted:'a carrier conflicted · needs a new carrier',refused:'node refused a carrier · needs a new carrier',rejected:'rejected (nothing sent, no fee)',confirmed:`confirmed (${backend?.confirmations} confirmations)`}[p.status]||p.status);
 const feesOf=p=>(p.carriers||[]).filter(Boolean).reduce((n,c)=>n+BigInt(c.fee||0),0n);
 // One compact row per pending operation (what, a short status, amount and network fee); an action it needs stays below it.
 const ACT_TITLE={public:'Sent',private:'Sent privately',shield:'Made private',unshield:'Made open',burn:'Bridged to Solana'};
 const shortStatus=p=>{const n=backend?.confirmations||10;return {selected:'Preparing',quoted:'Waiting for your approval',built:'Needs its network fee',signed:'Sending…',broadcasting:'Sending…',uncertain:'Checking with the network…',published:'Pending',partial:'Pending · sending the second part',mined:`Confirming · ${Math.min(p.confirmations||0,n)}/${n}`,missing:'Checking with the network…',conflicted:'Needs a new network fee',refused:'Needs a new network fee',rejected:'Not sent',confirmed:'Completed'}[p.status]||p.status;};
 function pendingHTML(r){const pend=pendingOf(r),inc=incomingOf(r);if(!pend.length&&!inc.length)return '';
  return `<div class="pf-activity" aria-label="Pending">${pend.map(p=>{const out=['public','private','burn'].includes(p.kind),fee=feesOf(p),warn=['uncertain','conflicted','refused','missing'].includes(p.status);
   return `<div class="pf-activity-item"><span class="pf-activity-icon">${out?ICON.send:p.kind==='shield'?ICON.lock:ICON.unlock}</span><span class="pf-activity-main"><strong>${esc(ACT_TITLE[p.kind]||KIND_WORD[p.kind]||p.kind)}</strong><small${warn?' class="warn"':''}>${esc(shortStatus(p))}</small></span><span class="pf-activity-amt"><strong>${out?'−':''}${esc(compactTokenBalance(p.amount))} ${esc(r.symbol)}</strong>${fee>0n?`<small>fee ${esc(xmr(fee.toString()))} XMR</small>`:''}</span></div>${p.error?`<p class="error">${esc(p.error)}</p>`:''}${needsCarrier(p)?`<button class="text-btn wide" data-carry="${esc(p.id)}">Approve the network fee and send</button>`:''}${canAbandon(p)?`<button class="text-btn wide" data-abandon="${esc(p.id)}">Cancel (nothing was sent)</button>`:''}`;}).join('')}${inc.map(x=>`<div class="pf-activity-item in"><span class="pf-activity-icon">${ICON.receive}</span><span class="pf-activity-main"><strong>${esc(x.title)}</strong><small>${esc(x.status)}</small></span><span class="pf-activity-amt"><strong>+${esc(compactTokenBalance(x.amount))} ${esc(r.symbol)}</strong></span></div>`).join('')}</div>`;}
 function historyHTML(r){const rows=(journalAcc?.history??[]).filter(h=>h.asset===r.asset).slice(0,6);if(!rows.length)return '';return `<details class="pf-more pf-list"><summary>Recent operations (${rows.length})</summary>${rows.map(h=>`<p class="review-line"><span>${esc(KIND_WORD[h.kind]||h.kind)} ${esc(amount(h.amount))} ${esc(r.symbol)}</span><strong>${esc(statusWord(h))}</strong></p>${(h.carriers||[]).filter(Boolean).map(c=>`<p class="subtle">Carrier ${esc(c.txid)} · fee ${esc(xmr(c.fee))} XMR</p>`).join('')}${h.txids?.length?`<p class="subtle">Total fees ${esc(xmr(feesOf(h)))} XMR${h.height?` · block ${esc(h.height)}`:''}${h.recovered?' · recovered after a lost reply (nothing re-sent)':''}</p>`:''}${h.error?`<p class="subtle">${esc(h.error)}</p>`:''}`).join('')}</details>`;}
 function detail(r){bridgeBack=null;const f=features();const shNotes=shieldedNotesOf(r),pubNotes=publicNotesOf(r);
  show(r.name,`${MARK}<div class="monero-token-detail pf-detail">
<div class="pf-hero">${coinHTML(r,true)}<div class="pf-total" title="${esc(amount(pubShown(r)))}${hasPrivate(r)?` open + ${esc(amount(shShown(r)))} private`:""} ${esc(r.symbol)}">${esc(compactTokenBalance(totalOf(r)))}<span> ${esc(r.symbol)}</span></div>${(v=>v?`<p class="pf-usd">${esc(v)}</p>`:'')(usdOf(r.mint,(BigInt(pubOf(r))+BigInt(shOf(r))).toString()))}${isMainnet()?'':isStagenet()?'<span class="pf-net test">Stagenet · test funds</span>':'<span class="pf-net test">Offline test chain</span>'}</div>
${hasPrivate(r)?`<div class="pf-tiles"><div class="pf-tile open">${ICON.eye}<span class="pf-tile-label">Open</span><strong>${esc(compactTokenBalance(pubShown(r)))}</strong><small>${arrivingTo(r,true)>0n?`${esc(compactTokenBalance(arrivingTo(r,true).toString()))} arriving`:movedFrom(r,true)>0n?`${esc(compactTokenBalance(movedFrom(r,true).toString()))} pending`:`Visible on chain · ${pubNotes.length} note${pubNotes.length===1?'':'s'}`}</small></div><div class="pf-tile private">${ICON.lock}<span class="pf-tile-label">Private</span><strong>${esc(compactTokenBalance(shShown(r)))}</strong><small>${arrivingTo(r,false)>0n?`${esc(compactTokenBalance(arrivingTo(r,false).toString()))} arriving`:movedFrom(r,false)>0n?`${esc(compactTokenBalance(movedFrom(r,false).toString()))} pending`:`Only you can see it · ${shNotes.length} note${shNotes.length===1?'':'s'}`}</small></div></div>`:""}
<div class="pf-actions ${["one","two","three"][(f.bridge?1:0)+(hasPrivate(r)?1:0)]}"><button class="pf-act" id="pf-send">${ICON.send}<span>Send</span></button>${f.bridge?`<button class="pf-act" id="pf-bridge">${ICON.bridge}<span>Bridge</span></button>`:''}${hasPrivate(r)?`<button class="pf-act" id="pf-unshield">${ICON.unlock}<span>Make open</span></button>`:""}</div>
<p id="progress" class="busy" role="status"></p><div id="pf-review"></div>${pendingHTML(r)}
<div class="pf-card"><div class="pf-card-head"><span>Receive ${esc(r.symbol)}</span><button class="pf-copy" data-copy="pf-token-address">Copy</button></div><div class="address pf-addr" id="pf-token-address">${esc(account()?.xmr||'')}</div><small>Your Monero address.</small></div>
<div class="pf-card"><div class="pf-card-head"><span>XMR for network fees</span>${isRealChain()?'<button class="pf-copy" data-copy="pf-native-address">Copy address</button>':''}</div><p class="pf-fee-line" id="pf-native">${esc(nativeLine().replace('XMR for carrier fees: ',''))}</p>${isRealChain()?`<div class="address pf-addr small" id="pf-native-address">${esc(current()?.nativeAddress||'')}</div><small>${isMainnet()?'Real XMR. Each transfer or bridge pays a small Monero fee from here.':'Worthless test coins pay the fees here.'}</small>`:''}</div>
${historyHTML(r)}
<details class="pf-more"${f.fund||f.mine?' open':''}><summary>Details</summary><p class="subtle">Scanned on this device to block ${esc(holder?.tip??'?')}${pendingOf(r).length?' · '+pendingOf(r).length+' pending':''}. Progress is saved, so the next open only scans new blocks.</p><button class="text-btn wide" id="pf-rescan">Rescan XMR20 on this device</button>${r.viewingKeyShared?'<p class="notice">Viewing key shared with the '+idxWord()+' on your explicit request. It can see this asset’s private balance; it cannot spend.</p>':''}${f.view!==false&&hasPrivate(r)?'<button class="text-btn wide" id="pf-view">Share viewing key with the '+idxWord()+'</button>':''}${f.fund?'<button class="text-btn wide" id="pf-fund">Mine test XMR to this account for carrier fees (test service)</button>':''}${f.mine?`<button class="text-btn wide" id="pf-mine">Advance test chain ${esc(backend.confirmations)} blocks (test service)</button>`:''}${paramsNote()}${testNote()}</details></div>`);
  $$('[data-copy]').forEach(b=>b.onclick=()=>{const t=$('#'+b.dataset.copy)?.textContent.trim();if(t)navigator.clipboard?.writeText(t).then(()=>toast('Copied'),()=>toast('Copy failed'));});
  // Rescan: forgets the saved progress for this account (and the shared pool progress); the next open scans the pool from the
  // XMR20 start and this account's Monero fees from the account's own first height.
  on('pf-rescan',()=>{const b=$('#pf-rescan');if(b.dataset.armed!=='1'){b.dataset.armed='1';b.textContent='Tap again to rescan. Balances return when the scan finishes.';return;}
   void run(async()=>{const a=account(),w=a&&workers.get(a.id);if(w){await w.client.call('clearProgress',{},30000);w.client.close();workers.delete(a.id);}holder=null;holderAccount=null;close();render();void refresh();});});
  on('pf-send',()=>void run(async e=>{await freshView();same(e);sendForm(r);}));if($('#pf-bridge'))on('pf-bridge',()=>void run(async e=>{if(!backend?.registered){setProgress('Connecting this account to the bridge…');await ensureRegistered();same(e);}await freshView();same(e);bridgeForm(assets().find(x=>x.mint===r.mint)||r,'redeem');}));if($('#pf-unshield'))on('pf-unshield',()=>unshieldForm(r));if($('#pf-split'))on('pf-split',()=>splitForm(r));
  if($('#pf-view'))on('pf-view',()=>void run(async e=>{const w=need();await ensureRegistered();same(e);setProgress('Exporting this wallet’s viewing key and sending it to the '+idxWord()+' (explicit share)…');const vk=await w.client.call('viewingKey',{},30000);same(e);const v=await post('view',{id:accountId(),symbol:r.symbol,mint:r.mint,viewingKey:vk.viewingKey});same(e);setProgress(`Indexer view: ${amount(v.balance)} ${r.symbol} private, ${v.notes} note(s). It cannot spend and learns nothing about your open owner key.`);await refresh();}));
  if($('#pf-mine'))on('pf-mine',()=>void run(async e=>{setProgress('Mining test blocks…');const m=await post('mine',{blocks:backend.confirmations});same(e);await refresh();same(e);const next=assets().find(x=>x.mint===r.mint);setProgress(`Test chain at block ${m.tip}. Open ${amount(pubOf(next))} · private ${amount(shOf(next))} ${r.symbol}.`);}));
  if($('#pf-fund'))on('pf-fund',()=>void run(async e=>{setProgress('TEST SERVICE: mining coinbase rewards to this account’s Monero address (mature after 60 blocks)…');const f2=await post('fund',{id:accountId(),blocks:2});same(e);await refresh();same(e);setProgress(`Mined ${f2.funded} coinbase outputs to this account (test service). They unlock after 60 blocks; advance the chain. ${nativeLine()}`);}));
  $$('[data-abandon]').forEach(b=>b.onclick=()=>void run(async e=>{const w=need();await abandonPending(w,b.dataset.abandon);same(e);setProgress('Operation abandoned; its token and XMR inputs are released. Nothing was on chain.');await refresh();}));
  $$('[data-carry]').forEach(b=>b.onclick=()=>void run(async e=>{const w=need();const out=await carryPending(e,w,b.dataset.carry);same(e);setProgress(`Carrier(s) published for the saved record(s): ${out.carriers.map(c=>c.txid.slice(0,12)+'…').join(', ')}; fees ${xmr(out.total)} XMR paid from this wallet.`);await refresh();}));}
 // Fee approval for ONE operation with one or more carriers: exact per-carrier quotes, their total and the transaction count.
 function approveFees(quotes,plan,w,{kind,symbol='',raw='',extra=[],notes=[],bridgeFee=null}){return new Promise((resolve,reject)=>{const box=$('#pf-review');if(!box)return reject(Error('Review area missing'));const total=quotes.reduce((n,q)=>n+BigInt(q.fee),0n);
  const formAmount=raw?amount(raw):'',formTo=($('#pf-to')?.value||'').trim();const shortAddr=a=>a.length>24?a.slice(0,12)+'…'+a.slice(-8):a;const burn=kind==='burn',lamports=BigInt(bridgeFee?.lamports??0);
  box.innerHTML=`<div class="pf-receipt" id="pf-fee"><p class="pf-receipt-head">${esc(KIND_WORD[kind]||kind)}${kind==='burn'?'':`: ${quotes.length} Monero transaction${quotes.length===1?'':'s'}`}</p>${formAmount?`<p class="pf-row pf-row-big"><span>Amount</span><strong>${esc(formAmount)} ${esc(symbol)}</strong></p>`:''}${formTo?`<p class="pf-row"><span>To</span><strong title="${esc(formTo)}">${esc(shortAddr(formTo))}</strong></p>`:kind==='burn'?'<p class="pf-row"><span>To</span><strong>Your Solana address</strong></p>':''}<p class="pf-row"><span>${burn?'Fees':'Network fee'}</span><strong>${esc(burn?feeTotal(total,lamports):xmr(total)+' XMR')}</strong></p>${extra.map(([k,v])=>`<p class="pf-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></p>`).join('')}${kind==='burn'&&isMainnet()?'':`<p class="pf-row"><span>Paid from</span><strong>This account’s XMR${isMainnet()?'':isStagenet()?' (test coins)':' (test chain)'}</strong></p>`}${kind==='shield'||kind==='unshield'?'<p class="pf-note">This step shows the amount on chain once and links it to your open owner key.</p>':''}${kind==='private'?'<p class="pf-note">Both transactions carry one transfer; it completes when both are on chain.</p>':''}${notes.map(n=>`<p class="pf-note">${esc(n)}</p>`).join('')}${burn?feeDetails([['Monero network',xmr(total)+' XMR'],...(lamports>0n?[['Bridge',solStr(lamports)+' SOL']]:[])],['Paid from this account.'+(bridgeFee?.createsTokenAccount?' The bridge fee includes opening your token account on Solana.':'')]):`<details class="pf-more"><summary>Fee details</summary>${quotes.map((q,i)=>`<p class="subtle">Transaction ${i+1}: ${esc(xmr(q.fee))} XMR · ${esc(q.weight)} weight × ${esc(q.feePerWeight)} piconero · record ${esc(plan.wireLengths[i])} B · input ${esc(xmr(q.inputAmount))} XMR · change ${esc(xmr(q.changeAmount))} XMR back to you</p>`).join('')}<p class="subtle">Nothing has been proved or published yet.</p></details>`}</div>`;
  setProgress(burn?'Nothing is sent until you approve.':'Check the fee above, then approve. Nothing is sent until you do.');
  const primary=$('#modal button.primary.wide:not([hidden])');const anchor=primary&&primary.parentElement?primary:null;
  const approve=document.createElement('button');approve.className='primary wide';approve.id='pf-approve';approve.dataset.keep='1';approve.textContent=kind==='burn'?'Approve and bridge':`Approve ${xmr(total)} XMR and send`;
  const cancel=document.createElement('button');cancel.className='secondary wide';cancel.id='pf-cancel';cancel.dataset.keep='1';cancel.textContent='Cancel';
  if(anchor){anchor.parentElement.insertBefore(approve,anchor);anchor.parentElement.insertBefore(cancel,anchor);anchor.hidden=true;}else{box.append(approve,cancel);}
  // Premium review (27 Oct): Cancel replaces Back while the fee is reviewed, and the receipt is scrolled into view.
  const backBtn=$('#pf-back');if(backBtn)backBtn.hidden=true;
  const bodyEl=box.closest('.modal-body');const folded=bodyEl?[...bodyEl.children].filter(el=>el!==box&&el.id!=='progress'&&!el.classList.contains('pf-screen')&&el.style.display!=='none').map(el=>[el,el.style.display]):[];folded.forEach(([el])=>{el.style.display='none';});if(bodyEl)bodyEl.scrollTop=0;
  const done=()=>{approve.remove();cancel.remove();if(anchor)anchor.hidden=false;if(backBtn)backBtn.hidden=false;folded.forEach(([el,d])=>{el.style.display=d;});box.innerHTML='';};
  approve.onclick=()=>{done();resolve(true);};cancel.onclick=()=>{done();reject(Error('Cancelled before proving. Nothing was proved, reserved or published; the XMR input(s) were released.'));};});}
 // Shared operation core: select -> reserve in the journal -> PLAN the record sizes -> QUOTE one carrier per record (distinct XMR
 // inputs) -> approval of count + total -> prove (worker) -> persist records -> sign every carrier with its approved quote -> persist
 // -> publish each (lookup-first). Every step is journaled so an interruption resumes safely.
 async function operate(e,w,{kind,asset,symbol,amount:raw,to,binding,notes:preselected,inputKind,reviewExtra=[],reviewNotes=[],bridgeFee=null}){
  const first=await journal.read();const acc0=journal.account(first,w.tokenAddress);const exclude=[...reservedTokens(acc0)];const excludeKi=[...reservedNative(acc0)];
  const sel=preselected?{notes:preselected}:await (inputKind==='public'?w.client.call('selectPublic',{asset,amount:raw,exclude},30000):w.client.call('select',{asset,amount:raw,exclude,max:kind==='unshield'?1:3},30000)).catch(err=>{throw selectError(err,symbol);});same(e);
  const plan=await w.client.call('plan',{kind,inputs:sel.notes.length,change:true},30000);
  if(plan.transactions>spendableOutputs())throw Error(feeXmrMissing(plan.transactions));
  const opId=crypto.randomUUID();
  await journal.write(j=>{const acc=journal.account(j,w.tokenAddress);const taken=reservedTokens(acc);if(sel.notes.some(c=>taken.has(c)))throw Error('Those inputs were just reserved by another wallet window. Refresh and try again.');acc.pending[opId]={kind,inputKind,asset,symbol,amount:raw,to,binding,reserved:sel.notes,transactions:plan.transactions,plan,status:'selected',created:Date.now(),heartbeat:Date.now(),nativeInputs:[],carriers:[]};});
  const beat=setInterval(()=>{journal.write(j=>{const p=journal.account(j,w.tokenAddress).pending[opId];if(p&&['selected','quoted','built','signed'].includes(p.status))p.heartbeat=Date.now();}).catch(()=>{});},5000);
  let built=null;const quotes=[];
  try{
   operationStatus=true;
   for(let i=0;i<plan.transactions;i++){setProgress(`Quoting carrier fee ${i+1} of ${plan.transactions}: choosing an XMR input and sampling ring members in this wallet…`);const q=await w.client.call('carrierQuote',{kind,wireLen:plan.wireLengths[i],exclude:[...excludeKi,...quotes.map(x=>x.keyImage)]},120000);quotes.push(q);same(e);}
   operationStatus=false;
   await journal.write(j=>{const acc=journal.account(j,w.tokenAddress);const taken=reservedNative(acc);if(quotes.some(q=>taken.has(q.keyImage)))throw Error('An XMR input was just reserved by another wallet window. Refresh and try again.');const p=acc.pending[opId];if(!p)throw Error('Operation record vanished');Object.assign(p,{status:'quoted',nativeInputs:quotes.map(q=>q.keyImage),quotes:quotes.map(q=>({fee:q.fee,weight:q.weight,feePerWeight:q.feePerWeight,inputAmount:q.inputAmount})),heartbeat:Date.now()});});
   setProgress('');
   try{await approveFees(quotes,plan,w,{kind,symbol,raw,extra:reviewExtra,notes:reviewNotes,bridgeFee});}catch(err){for(const q of quotes)await w.client.call('carrierCancel',{quoteId:q.quoteId},30000).catch(()=>{});await journal.write(j=>{const acc=journal.account(j,w.tokenAddress);delete acc.pending[opId];});await w.client.call('nativeRelease',{keyImages:quotes.map(q=>q.keyImage)},30000).catch(()=>{});throw err;}
   same(e);testHook('approved');
   operationStatus=true;built=await w.client.call('build',{kind,asset,to,amount:raw,binding,notes:sel.notes},900000,{idle:true});operationStatus=false;same(e);
   const wires=built.wires||[built.wire],recordIds=built.recordIds||[built.recordId];
   await journal.write(j=>{const p=journal.account(j,w.tokenAddress).pending[opId];if(!p)throw Error('Operation record vanished');Object.assign(p,{status:'built',heartbeat:Date.now(),wires,recordIds,bytes:built.bytes,inputs:built.inputs,change:built.change,provingMs:built.provingMs,op:built.op});});
   testHook('built');
   setProgress(`Record${wires.length>1?'s':''} proved locally (${[].concat(built.bytes).join(' + ')} bytes, ${built.inputs} input${built.inputs===1?'':'s'}, ${Math.round(built.provingMs/1000)} s). Signing ${wires.length} carrier transaction${wires.length===1?'':'s'} in this wallet…`);
   const carriers=[];for(let i=0;i<wires.length;i++){const c=await w.client.call('carrierSign',{quoteId:quotes[i].quoteId,wire:wires[i]},120000);same(e);if(c.fee!==quotes[i].fee)throw Error('Carrier fee differs from the approved quote; not publishing.');carriers.push({txid:c.txid,blob:c.blob,fee:c.fee,keyImage:c.keyImage,nativeBytes:c.nativeBytes,extraBytes:c.extraBytes,signMs:c.signMs,status:'signed'});}
   await journal.write(j=>{const p=journal.account(j,w.tokenAddress).pending[opId];if(!p)throw Error('Operation record vanished');Object.assign(p,{status:'signed',heartbeat:Date.now(),carriers});});
   testHook('signed');
   const total=carriers.reduce((n,c)=>n+BigInt(c.fee),0n);setProgress(`${carriers.length} carrier${carriers.length===1?'':'s'} signed (fees ${xmr(total)} XMR). Sending to the ${nodeWord()}…`);
   let lastPub=null;for(let i=0;i<carriers.length;i++){
    await journal.write(j=>{const p=journal.account(j,w.tokenAddress).pending[opId];if(!p)throw Error('Operation record vanished');p.status='broadcasting';p.carriers[i].status='broadcasting';p.heartbeat=Date.now();});
    if(i===0)testHook('broadcasting');if(i===1)testHook('broadcasting-second');
    let pub;try{pub=await w.client.call('carrierPublishRecover',{blob:carriers[i].blob,txid:carriers[i].txid},240000);}
    catch(err){await journal.write(j=>{const p=journal.account(j,w.tokenAddress).pending[opId];if(p){p.status='uncertain';p.carriers[i].status='uncertain';p.error='Broadcast outcome unknown: '+err.message;}});
     throw Error(`Broadcast outcome UNKNOWN for carrier ${i+1}: the ${nodeWord()} did not answer and could not be asked whether it arrived (${err.message}). The signed carrier(s) are saved in the encrypted journal; on the next refresh the wallet asks the node first and re-sends the same transaction(s) only if unknown. No second fee, nothing lost.`);}
    same(e);lastPub=await applyPublishOutcome(w,opId,i,pub,holder?.tip??0);
    if(!pub.ok){if(pub.uncertain)throw Error(`Broadcast outcome UNKNOWN for carrier ${i+1} after ${pub.trail?.length||0} attempts. Nothing was re-sent blindly; refresh to check again (the same signed carrier is kept).`);
     throw Error(`The ${nodeWord()} refused carrier ${i+1} (${pub.reason}). ${pub.doubleSpend?'Its XMR input was spent by another transaction; approve a new carrier from the pending list (new fee; the proved record is kept).':'It stays saved as refused; approve a new carrier from the pending list.'}`);}}
   return {...built,wires,recordIds,carriers,quotes,opId,total,recovered:Boolean(lastPub?.recovered),resends:lastPub?.resends||0};}
  catch(err){if(!built){try{await journal.write(j=>{const acc=journal.account(j,w.tokenAddress);const p=acc.pending[opId];if(p&&(p.status==='selected'||p.status==='quoted'))delete acc.pending[opId];});}catch{}
    if(quotes.length&&!/Cancelled/.test(err.message)){for(const q of quotes)await w.client.call('carrierCancel',{quoteId:q.quoteId},30000).catch(()=>{});await w.client.call('nativeRelease',{keyImages:quotes.map(q=>q.keyImage)},30000).catch(()=>{});}}throw err;}
  finally{operationStatus=false;clearInterval(beat);}}
 // Proved record(s) saved without (valid) carriers: quote the missing carriers, approve, sign, publish. Records are not rebuilt.
 async function carryPending(e,w,opId){const acc=journal.account(await journal.read(),w.tokenAddress);const p=acc.pending[opId];if(!p?.wires?.length)throw Error('No saved record for this operation.');
  const missing=p.wires.map((_,i)=>i).filter(i=>!p.carriers?.[i]||['conflicted','refused'].includes(p.carriers[i].status));if(!missing.length)throw Error('Every carrier of this operation is already on its way.');
  const excludeKi=[...reservedNative(acc,opId)];const quotes=[];operationStatus=true;
  for(const i of missing){setProgress(`Quoting a carrier for saved record ${i+1} of ${p.wires.length}…`);quotes.push(await w.client.call('carrierQuote',{kind:p.kind,wireLen:p.wires[i].length/2,exclude:[...excludeKi,...quotes.map(q=>q.keyImage)]},120000));same(e);}
  operationStatus=false;setProgress('');
  try{await approveFees(quotes,{wireLengths:missing.map(i=>p.wires[i].length/2),extraBytes:missing.map(i=>p.plan?.extraBytes?.[i]??'?')},w,{kind:p.kind});}catch(err){for(const q of quotes)await w.client.call('carrierCancel',{quoteId:q.quoteId},30000).catch(()=>{});await w.client.call('nativeRelease',{keyImages:quotes.map(q=>q.keyImage)},30000).catch(()=>{});throw err;}
  same(e);const signed=[];
  for(let k=0;k<missing.length;k++){const i=missing[k];let c;try{c=await w.client.call('carrierSign',{quoteId:quotes[k].quoteId,wire:p.wires[i]},120000);}
   catch(err){if(/fails local admission/.test(err.message)){for(const q of quotes)await w.client.call('carrierCancel',{quoteId:q.quoteId},30000).catch(()=>{});await w.client.call('nativeRelease',{keyImages:quotes.map(q=>q.keyImage)},30000).catch(()=>{});await journal.write(j=>{const a2=journal.account(j,w.tokenAddress);const q=a2.pending[opId];if(q){q.status='rejected';q.error='This saved record is no longer valid on the chain (its inputs were spent elsewhere); no carrier was built and no fee was paid.';a2.history.unshift({...q,id:opId,settled:Date.now()});delete a2.pending[opId];}});throw Error('The saved record is no longer valid: its inputs were spent by another operation or installation. Nothing was sent and no fee was paid.');}throw err;}
   signed.push([i,{txid:c.txid,blob:c.blob,fee:c.fee,keyImage:c.keyImage,nativeBytes:c.nativeBytes,extraBytes:c.extraBytes,status:'signed'}]);}
  await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[opId];if(!q)throw Error('Operation record vanished');q.carriers=q.carriers||[];for(const [i,c] of signed)q.carriers[i]=c;q.nativeInputs=q.carriers.filter(Boolean).map(c=>c.keyImage);q.status='signed';q.error=undefined;q.heartbeat=Date.now();});
  const out=[];let total=0n;for(const [i,c] of signed){await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[opId];if(q){q.status='broadcasting';q.carriers[i].status='broadcasting';}});
   let pub;try{pub=await w.client.call('carrierPublishRecover',{blob:c.blob,txid:c.txid},240000);}catch(err){await journal.write(j=>{const q=journal.account(j,w.tokenAddress).pending[opId];if(q){q.status='uncertain';q.carriers[i].status='uncertain';q.error='Broadcast outcome unknown: '+err.message;}});throw Error('Broadcast outcome UNKNOWN ('+err.message+'). The signed carrier is saved; refresh asks the node first and re-sends the same transaction only if unknown.');}
   same(e);await applyPublishOutcome(w,opId,i,pub,holder?.tip??0);if(!pub.ok)throw Error(pub.uncertain?'Broadcast outcome UNKNOWN; nothing was re-sent blindly. Refresh to check again.':'The '+nodeWord()+' refused the carrier ('+pub.reason+'). It stays saved as '+(pub.doubleSpend?'conflicted':'refused')+'.');out.push(c);total+=BigInt(c.fee);}
  return {carriers:out,total};}
 // Private addresses are shown as xmr20p1… — the same Penumbra address bytes under the XMR20 prefix
 // (bech32m, BIP-350). penumbra1… stays accepted; the engine always receives the penumbra1… form, so it is unchanged.
 const addrOk=s=>/^xmr20t1[a-z0-9]{20,}$/.test(s)||/^penumbra1[a-z0-9]{20,}$/.test(s)||/^xmr20p1[a-z0-9]{20,}$/.test(s);
 // A transfer screen starts reading the Monero output
 // distribution in the token worker at once and silently, so it is ready (or nearly) when Review is pressed; a private,
 // Make private or Make open screen also loads its proving keys.
 const warmCarrier=kind=>{const w=current();if(w)void w.client.call('carrierWarm',{kind},300000).catch(()=>{});};
 function sendForm(r,mode='public'){warmCarrier(mode==='private'?'private':null);const pub=mode==='public';show('Send '+r.symbol,`${MARK}<p class="pf-hint">${pub?'The amount and both addresses are visible on chain.':'The amount and the recipient stay hidden. Uses your private balance.'}</p>${pub?'':privateNeedsHTML(r)}<label for="pf-to">${pub?'Recipient’s Monero address':'Recipient’s private address'}</label><input id="pf-to" autocomplete="off" spellcheck="false" placeholder="${pub?'4…':'xmr20p1…'}">${maxControl('pf-amount','Amount ('+r.symbol+')')}<input id="pf-amount" class="pf-amount" inputmode="decimal" placeholder="0" autocomplete="off"><p class="pf-avail">Available: <strong>${esc(amount(pub?pubOf(r):shOf(r)))} ${esc(r.symbol)}</strong>${pub?'':` · open ${esc(amount(pubOf(r)))}`}</p>${pub?lotNote(r):''}<details class="pf-more"><summary>How it works</summary><p class="subtle">${pub?'One Monero transaction carries the transfer; up to four open notes are combined.':'Two Monero transactions carry one private transfer, which completes when both are on chain; up to three private notes are combined. Make tokens private first if your private balance is too low.'} No token fee. The Monero fee comes from this account’s XMR (${esc(nativeLine().replace('XMR for carrier fees: ',''))}) and is shown before anything is proved.</p></details><div id="pf-review"></div><button class="primary wide" id="pf-send-go">Review transfer</button><button class="secondary wide" id="pf-back" data-keep>Back</button><p id="progress" class="busy" role="status"></p>`);
  $$('[data-mode]').forEach(b=>b.onclick=()=>{if(b.dataset.mode===mode)return;const to=$('#pf-to').value;sendForm(r,b.dataset.mode);$('#pf-to').value=to;});$('#pf-amount-max').onclick=()=>void fillMaximum($('#pf-amount'),async()=>pub?pubOf(r):shOf(r));on('pf-back',()=>{const back=bridgeBack;bridgeBack=null;back?back():detail(r);});
  if($('#pf-enable-private'))on('pf-enable-private',()=>splitForm(r,()=>sendForm(r,'private')));if($('#pf-go-shield'))on('pf-go-shield',()=>shieldForm(r));
  on('pf-send-go',()=>void run(async e=>{const w=need();const entered=$('#pf-to').value.trim(),raw=units($('#pf-amount').value.trim(),6).toString();let to=entered;const net=isStagenet()?'stagenet':'mainnet';
   // Open: a plain Monero address. Its open owner key comes from the certificate its owner's wallet published, verified here
   // against the address's own spend key and this ledger (the bridge only stores it). Private: the receiver's separate private
   // address, which is never published. Token addresses (xmr20t1…) still work as before.
   // Sign to move: an address with no XMR20 wallet yet — or any subaddress — holds the tokens itself (engine
   // addressOwner, once address moves are active); its owner moves them by signing with Feather, Cake Wallet or any Monero wallet.
   const mainAddr=isMoneroAddress(entered,net),moneroLike=mainAddr||(entered.length===95&&(net==='stagenet'?/^7/:/^8/).test(entered));let heldAtAddress=false;
   if(moneroLike){if(!pub)throw Error('Private transfers go to the receiver’s private address (xmr20p1…), not their Monero address. Ask them for it, or send openly to their Monero address.');
    let found=null;if(mainAddr){setProgress('Looking up this Monero address’s XMR20 owner key…');found=(await postR('lookupAddress',{monero:entered})).certificate;same(e);}
    if(found){if(found.monero!==entered||!verifyCertificate(found,{network:net,domain:w.domain}))throw Error('The XMR20 owner key published for this Monero address is not signed by it for this token ledger. Nothing was sent.');to=found.ownerKey;}
    else{let held;try{held=await w.client.call('addressOwner',{address:entered},60000);}catch(err){if(/not active|Unknown action/.test(String(err?.message||err)))throw Error(mainAddr?'This Monero address has not set up XMR20 tokens yet. Ask the receiver to open their XMR20 Wallet once, then try again.':'Use the receiver’s main Monero address.');throw err;}
     same(e);to=held.owner;heldAtAddress=true;}
    setProgress('');}
   else if(!addrOk(entered))throw Error(pub?'Enter the recipient’s Monero address.':'Enter the recipient’s private address (xmr20p1…).');if(atomic(raw)<=0n)throw Error('Enter an amount.');
   if(!pub)to=enginePrivateAddress(to);
   if(pub){if(!to.startsWith('xmr20t1')&&!/^[0-9a-f]{64}$/.test(to))throw Error('An open transfer goes to the recipient’s Monero address; an xmr20p1… (or penumbra1…) address only receives private transfers.');if(atomic(raw)>atomic(pubOf(r)))throw Error('Insufficient open balance.'+(atomic(raw)<=atomic(pubOf(r))+atomic(shOf(r))?' Your private balance covers it: make it open first.':''));}
   else if(atomic(raw)>atomic(shOf(r)))throw Error('Insufficient private balance.'+(atomic(raw)<=atomic(pubOf(r))?' Your open balance covers it: make it private first (1 transaction), then send privately (2 transactions) — 3 transactions and three fees in total.':''));
   setProgress('Selecting inputs and reserving them in the encrypted journal…');const out=await operate(e,w,{kind:pub?'public':'private',inputKind:pub?'public':'shielded',asset:r.asset,symbol:r.symbol,amount:raw,to});same(e);success(pub?'Sent openly':'Sent privately',[['Amount',amount(raw)+' '+r.symbol],['To',shortA(entered)],...(heldAtAddress?[['Held at','this Monero address · its owner moves them by signing with any Monero wallet at xmr20.org/move']]:[]),['Network fee',xmr(out.total)+' XMR'],['Confirmed in',confirmWhen()]],out.carriers.map(c=>c.txid));
   setProgress(`${pub?'Open':'Private'} transfer published: ${out.transactions} transaction${out.transactions===1?'':'s'} (${out.carriers.map(c=>c.txid.slice(0,12)+'…').join(', ')}), fees ${xmr(out.total)} XMR paid from this wallet; change ${amount(out.change)} ${r.symbol}; proved locally in ${Math.round(out.provingMs/1000)} s.${out.recovered?' The node’s reply was lost but it already held a carrier: nothing was re-sent.':''} ${isRealChain()?`Confirmed after ${backend.confirmations} ${isMainnet()?'Monero':'stagenet'} blocks; refresh later.`:'Advance the chain to confirm.'}`);await refresh();}));}
 // "Enable private transfers": one Monero transaction to this account's own address leaves 3 coins. The host's Monero wallet
 // builds it behind its XMR20 coin guard (splitXmr.prepare, nothing relayed), shows the fee, and sends only that reviewed
 // transaction (splitXmr.relay). A coin the device cannot classify needs the explicit node check first (splitXmr.checkCoins).
 // `move`: the same transaction, for XMR that arrived at a private receive address and is needed at the main one.
 function splitForm(r,back=()=>detail(r),move=false){show(move?'Move XMR':'Enable private transfers',`${MARK}<p class="pf-hint">${move?'Sends this account’s XMR to its own main address, which pays the network fees of your tokens. It stays yours; only the Monero network fee is spent.':'A private transfer is 2 Monero transactions, and each pays its fee from a different XMR coin. This sends your XMR to yourself once, as 3 coins. Nothing leaves this wallet except the Monero network fee.'}</p><div id="pf-review"></div><button class="primary wide" id="pf-split-go">Review</button><button class="secondary wide" id="pf-back" data-keep>Back</button><p id="progress" class="busy" role="status"></p>`);
  on('pf-back',()=>back());let review=null,check=false;const go=$('#pf-split-go');
  on('pf-split-go',()=>void run(async e=>{
   if(check){setProgress('Checking which coins are safe to spend with your Monero node…');await splitXmr.checkCoins();same(e);check=false;go.textContent='Review';setProgress('Coins checked.');}
   if(!review){setProgress('Checking your unlocked XMR and the network fee…');
    try{review=await splitXmr.prepare();}catch(err){if(err?.code==='carrier-check-unavailable'){check=true;go.textContent='Check coins';throw Error('Check your coins before splitting to protect any XMR20 tokens. This shares their transaction IDs with your Monero node; nothing is sent.');}throw err;}
    same(e);setProgress('');
    $('#pf-review').innerHTML=`<div class="pf-receipt"><p class="pf-receipt-head">${move?'Move XMR to your main address':'Split XMR: 1 Monero transaction to yourself'}</p><p class="pf-row pf-row-big"><span>Coins after</span><strong>3</strong></p><p class="pf-row"><span>Each</span><strong>about ${esc(xmr(review.partRaw))} XMR</strong></p><p class="pf-row"><span>Network fee</span><strong>${esc(xmr(review.feeRaw))} XMR</strong></p><p class="pf-row"><span>Paid from</span><strong>This account’s XMR</strong></p><p class="pf-note">The new coins can pay fees after 10 confirmations, about 20 minutes. The review is valid for two minutes.</p></div>`;
    go.textContent=move?'Move XMR':'Split into 3 coins';return;}
   if(Date.now()>=review.expires){review=null;go.textContent='Review';$('#pf-review').innerHTML='';throw Error('This review expired. Review again; nothing was sent.');}
   setProgress('Sending to your own address…');const sent=await splitXmr.relay(review);same(e);movedXmr={id:accountId(),at:Date.now()};const done=review;review=null;
   success(move?'XMR is moving':'Private transfers enabled',[['Coins','3'],['Network fee',xmr(done.feeRaw)+' XMR'],['Ready in','About 20 minutes (10 confirmations)']],[sent?.hash||done.hash]);setProgress('');void refresh();
  }));}
 function shieldForm(r){warmCarrier('shield');show('Make '+r.symbol+' private',`${MARK}<div class="pf-flow"><span class="pf-pill open">${ICON.eye} Open</span><span class="pf-arrow">→</span><span class="pf-pill private">${ICON.lock} Private</span></div><p class="pf-hint">Private tokens move without showing amounts or owners. This step shows the amount on chain once.</p>${maxControl('pf-amount','Amount ('+r.symbol+')')}<input id="pf-amount" class="pf-amount" inputmode="decimal" placeholder="0" autocomplete="off"><p class="pf-avail">Open balance: <strong>${esc(amount(pubOf(r)))} ${esc(r.symbol)}</strong></p>${lotNote(r)}<details class="pf-more"><summary>How it works</summary><p class="subtle">One Monero transaction. The proof is made on this device with Penumbra’s published keys, and the Monero fee is shown before you approve.</p></details><div id="pf-review"></div><button class="primary wide" id="pf-shield-go">Review</button><button class="secondary wide" id="pf-back" data-keep>Back</button><p id="progress" class="busy" role="status"></p>`);
  $('#pf-amount-max').onclick=()=>void fillMaximum($('#pf-amount'),async()=>pubOf(r));on('pf-back',()=>detail(r));
  on('pf-shield-go',()=>void run(async e=>{const w=need();const raw=units($('#pf-amount').value.trim(),6).toString();if(atomic(raw)<=0n)throw Error('Enter an amount.');if(atomic(raw)>atomic(pubOf(r)))throw Error('Insufficient open balance.');
   const out=await operate(e,w,{kind:'shield',inputKind:'public',asset:r.asset,symbol:r.symbol,amount:raw,to:''});same(e);success('Made private',[['Amount',amount(raw)+' '+r.symbol],['Network fee',xmr(out.total)+' XMR'],['Confirmed in',confirmWhen()]],out.carriers.map(c=>c.txid));setProgress(`Made ${amount(raw)} ${r.symbol} private (1 transaction ${out.carriers[0].txid.slice(0,12)}…, fee ${xmr(out.total)} XMR; open change ${amount(out.change)} ${r.symbol}; proved in ${Math.round(out.provingMs/1000)} s). ${confirmLater()}`);await refresh();}));}
 function unshieldForm(r){warmCarrier('unshield');const notes=shieldedNotesOf(r).slice().sort((x,y)=>(BigInt(y.amount)>BigInt(x.amount)?1:-1));const largest=notes[0]?.amount||'0';show('Make '+r.symbol+' open',`${MARK}<div class="pf-flow"><span class="pf-pill private">${ICON.lock} Private</span><span class="pf-arrow">→</span><span class="pf-pill open">${ICON.eye} Open</span></div><p class="pf-hint">Open tokens can be bridged to Solana. This step shows the amount on chain.</p>${maxControl('pf-amount','Amount ('+r.symbol+')')}<input id="pf-amount" class="pf-amount" inputmode="decimal" placeholder="0" autocomplete="off"><p class="pf-avail">Private: <strong>${esc(amount(shOf(r)))} ${esc(r.symbol)}</strong> · largest note ${esc(amount(largest))}</p><details class="pf-more"><summary>How it works</summary><p class="subtle">One Monero transaction spends one private note, so one step moves at most ${esc(amount(largest))} ${esc(r.symbol)}; the rest of that note stays private as change. Repeat for more. The Monero fee is shown before you approve.</p></details><div id="pf-review"></div><button class="primary wide" id="pf-unshield-go">Review</button><button class="secondary wide" id="pf-back" data-keep>Back</button><p id="progress" class="busy" role="status"></p>`);
  $('#pf-amount-max').onclick=()=>void fillMaximum($('#pf-amount'),async()=>largest);on('pf-back',()=>detail(r));
  on('pf-unshield-go',()=>void run(async e=>{const w=need();const raw=units($('#pf-amount').value.trim(),6).toString();if(atomic(raw)<=0n)throw Error('Enter an amount.');if(atomic(raw)>atomic(largest))throw Error(`“Make open” spends one private note; your largest note holds ${amount(largest)} ${r.symbol}. Do it in parts.`);
   const out=await operate(e,w,{kind:'unshield',inputKind:'shielded',asset:r.asset,symbol:r.symbol,amount:raw,to:''});same(e);success('Made open',[['Amount',amount(raw)+' '+r.symbol],['Network fee',xmr(out.total)+' XMR'],['Confirmed in',confirmWhen()]],out.carriers.map(c=>c.txid));setProgress(`Made ${amount(raw)} ${r.symbol} open (1 transaction ${out.carriers[0].txid.slice(0,12)}…, fee ${xmr(out.total)} XMR; private change ${amount(out.change)} ${r.symbol}; proved in ${Math.round(out.provingMs/1000)} s). ${confirmLater()}`);await refresh();}));}
 // The bridge screen: From and To, and a button that turns them round. Fees and the receiving address are on the review that
 // follows; a payout is listed only while it waits for its fee (Activity has all of them).
 function bridgeForm(r,direction='deposit'){warmCarrier();const dep=direction==='deposit',have=dep?String(r.solanaBalance??'0'):pubOf(r),monero=isMainnet()?'Monero':'test chain';
  const due=(r.payouts??[]).filter(p=>p.status!=='paid'&&(p.feeDue&&!p.feePaid||features().fund));
  const away=dep?null:awayXmr(),notes=[r.feeBps&&dep?`Token fee ${feePct(r)}${r.liabilities?.refunds?.enabled?', refunded':''}`:'',!dep&&atomic(shOf(r))>0n?`${amount(shOf(r))} ${r.symbol} is private. Make it open first to bridge it.`:'',away&&!away.ready?awayText(away):'',!dep&&!away&&native()&&!heldOutputs()&&!features().fund?'Needs about 0.001 XMR in this account for the network fee.':''].filter(Boolean);
  const chain=(way,net)=>`<span class="br-chain">${coinHTML({...r,symbol:r.symbol.slice(0,3)},false,net)}${way} ${net==='xmr'?monero:'Solana'}</span>`,from=dep?'sol':'xmr',to=dep?'xmr':'sol';
  show('Bridge',`${MARK}<div class="send-page bridge-page"><div class="br-card"><div class="br-top">${chain('From',from)}<span title="${esc(amount(have))} ${esc(r.symbol)}">${esc(compactTokenBalance(have).replace(/\.00$/,''))} available</span></div><div class="br-main"><input id="pf-amount" aria-label="Amount (${esc(r.symbol)})" inputmode="decimal" placeholder="0" autocomplete="off"><strong class="br-unit">${esc(r.symbol)}</strong><button type="button" class="amount-max" id="pf-amount-max" aria-label="Use maximum available amount">Max</button></div></div><div class="br-turn"><button type="button" data-dir="${dep?'redeem':'deposit'}" aria-label="Bridge to ${dep?'Solana':monero} instead"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4v16M4 16l4 4 4-4M16 20V4M12 8l4-4 4 4"/></svg></button></div><div class="br-card"><div class="br-top">${chain('To',to)}<span>Your wallet</span></div><div class="br-main"><output id="pf-receive" for="pf-amount" class="empty">0</output><strong class="br-unit">${esc(r.symbol)}</strong></div></div><p class="br-when">Arrives in <span id="pf-arrives">${isMainnet()?dep?'about 20 min':'20 to 80 min':'about 30 min'}</span></p>${notes.map(n=>`<p class="bridge-note">${esc(n)}</p>`).join('')}${away?.ready?`<div class="bridge-due"><span>${AWAY.ready}</span><button type="button" class="text-btn" id="pf-move-xmr">Move</button></div>`:''}${dep?'':lotNote(r)}${due.map(p=>`<div class="bridge-due"><span>${esc(amount(p.amount))} ${esc(r.symbol)} is waiting</span>${p.feeDue&&!p.feePaid?`<button class="text-btn" data-payfee="${esc(p.binding)}" data-fee="${esc(p.feeDue)}">Pay ${esc(solStr(p.feeDue))} SOL fee</button>`:`<button class="text-btn" data-payout="${esc(p.txid)}">Request test payout</button>`}</div>`).join('')}</div><div id="pf-review"></div><p id="progress" class="busy" role="status"></p><button class="secondary" id="pf-back" data-keep>Cancel</button><button class="primary wide" id="pf-bridge-go">Review</button>`);
  // The arrow is this page's way back; while a review is open it cancels that, and while something runs it does nothing.
  const shut=$('#close');if(shut){shut.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';shut.setAttribute('aria-label','Back');shut.onclick=()=>{const cancel=$('#pf-cancel');if(cancel)cancel.click();else if(!$('#pf-bridge-go')?.disabled)$('#pf-back')?.click();};}
  if($('#pf-move-xmr'))on('pf-move-xmr',()=>splitForm(r,()=>bridgeForm(assets().find(x=>x.mint===r.mint)||r,'redeem'),true));
  // What arrives, as it is typed. The review has the bridge's own figure.
  const input=$('#pf-amount'),receive=$('#pf-receive'),size=(el,s)=>{el.style.fontSize=s.length>12?'17px':s.length>8?'22px':'';};
  const mirror=()=>{let raw=0n;try{raw=BigInt(units(input.value.trim(),6));}catch{}if(dep&&r.feeBps)raw-=(raw*BigInt(r.feeBps)+9999n)/10000n;const s=raw>0n?amount(raw.toString()):'0';receive.textContent=s;receive.classList.toggle('empty',raw<=0n);size(receive,s);size(input,input.value);};
  input.oninput=mirror;
  // Which bridge holds the token decides how long a return takes; the range stays if Solana does not answer.
  if(!dep&&isMainnet()){const el=$('#pf-arrives');void homeOf(r.mint).then(h=>{if(el&&el===$('#pf-arrives'))el.textContent=returnWhen(h.twoSigners).replace('minutes','min');}).catch(()=>{});}
  $$('[data-dir]').forEach(b=>b.onclick=()=>bridgeForm(r,b.dataset.dir));$('#pf-amount-max').onclick=()=>void fillMaximum(input,async()=>have,{onFill:mirror}).catch(e=>{const box=$('#error');if(box)box.textContent=e.message;});on('pf-back',()=>{const back=bridgeBack;bridgeBack=null;back?back():detail(r);});
  $$('[data-payfee]').forEach(b=>b.onclick=()=>void run(async e=>{setProgress('Paying the bridge payout fee from this account’s SOL…');await payPayoutFee(b.dataset.payfee,b.dataset.fee);same(e);setProgress('Fee paid. The payout follows on the next bridge check.');await refresh();}));
  $$('[data-payout]').forEach(b=>b.onclick=()=>void run(async e=>{setProgress(`Asking the ${opWord()} to pay this burn…`);const p=await postR('payout',{symbol:r.symbol,mint:r.mint,txid:b.dataset.payout});same(e);const msg=p.status==='paid'?`Paid ${amount(p.net)} ${r.symbol} to your Solana address${p.repeated?' (already paid earlier; no second payout)':''}.`:'Payout status: '+p.status;setProgress(msg);await refresh();same(e);const next=assets().find(x=>x.mint===r.mint);if(next){bridgeForm(next,'redeem');setProgress(msg);}}));
  on('pf-bridge-go',()=>void run(async e=>{const w=need();const raw=units($('#pf-amount').value.trim(),6).toString();if(atomic(raw)<=0n)throw Error('Enter an amount.');
   if(dep){if(atomic(raw)>atomic(r.solanaBalance))throw Error('Insufficient Solana token balance.');setProgress('Preparing the deposit transaction…');const prep=await postR('depositPrepare',{id:accountId(),symbol:r.symbol,mint:r.mint,amount:raw});same(e);
    const a=account();if(prep.review.owner!==a.sol||prep.review.mint!==r.mint||prep.review.gross!==raw||prep.review.creditTo!==w.tokenAddress)throw Error('Prepared deposit does not match this account.');
    // Asked after the bridge has prepared: for a token's first deposit it opens the vault only then.
    const home=await homeOf(r.mint);same(e);const instructions=checkDeposit(prep,{owner:a.sol,ownerKey:w.ownerKey,amount:raw,home});
    const bf=prep.review.bridgeFee||{lamports:'0'},feeL=BigInt(bf.lamports||'0'),solHave=solBalance();
    if(solHave!=null&&BigInt(solHave)<feeL+10000n)throw Error(`This account has ${solStr(solHave)} SOL. Bridging needs about ${solStr(feeL+10000n)} SOL for ${feeL>0n?'the bridge fee and ':''}the Solana network fee. Add SOL to ${a.sol} and try again.`);
    await approveReview({head:'Bridge to Monero',rows:[['Amount',amount(prep.review.gross)+' '+r.symbol],...(BigInt(prep.review.fee)>0n?[['Token fee',amount(prep.review.fee)+' '+r.symbol+(prep.review.refund?' (refunded)':'')]]:[]),['You receive',amount(prep.review.net)+' '+r.symbol],['Fees',feeTotal(0n,feeL+5000n)],['Arrives in',confirmWhen()]],
     details:feeDetails([...(feeL>0n?[['Bridge',solStr(feeL)+' SOL']]:[]),['Solana network','about 0.000005 SOL']],['Paid from this account’s SOL.'+(feeL>0n?' The bridge fee pays for the Monero transaction that credits your tokens.':''),...(bf.setupIncluded?[`Includes the one-time setup of ${r.symbol} on the bridge (${solStr(feeSchedule()?.setupLamports||0)} SOL). Later deposits of ${r.symbol} pay only the bridge fee.`]:[]),...(prep.review.refund?.arrives==='later'?['The token fee is refunded in a separate payment after your tokens arrive.']:[])]),button:'Approve and bridge'});same(e);
    const recentBlockhash=(await postR('recentBlockhash',{mint:r.mint}).catch(()=>({}))).recentBlockhash||prep.recentBlockhash;if(!recentBlockhash)throw Error('The bridge did not return a recent blockhash.');
    // Only instructions this wallet built itself (bridge-checks.js) are signed.
    let tx=new Transaction({recentBlockhash,feePayer:new PublicKey(a.sol)}).add(...instructions);
    setProgress(`Signing deposit of ${amount(prep.review.gross)} ${r.symbol} (fee ${amount(prep.review.fee)}, net ${amount(prep.review.net)}) with your Solana ${signSol?'wallet':'key'}…`);tx=await signTx(tx,a);
    const d=await postR('depositSubmit',{id:accountId(),nonce:prep.nonce,transaction:btoa(String.fromCharCode(...tx.serialize()))});same(e);
    // The RPC custody's reply carries no receipt amount (the bridge returns "undefined" there): the net is the prepared one.
    const netRaw=/^\d+$/.test(String(d.receipt?.net??''))?String(d.receipt.net):prep.review.net;
    success('Deposit sent',[['Amount',amount(prep.review.gross)+' '+r.symbol],['You receive',amount(netRaw)+' '+r.symbol+' open'],['Arrives in',confirmWhen()]],d.credit?.txid?[d.credit.txid]:[]);setProgress(d.credit?.txid?`Deposit accepted (net ${amount(netRaw)} ${r.symbol}); OPEN credit ${d.credit.txid.slice(0,16)}… published to your owner key. It appears after ${backend.confirmations} confirmations.`:`Deposit sent on Solana (net ${amount(prep.review.net)} ${r.symbol}). The bridge credits your OPEN balance once the deposit is final; it appears after ${backend.confirmations} Monero confirmations (about 20 minutes).`);
    // Balances changed: re-read the bridge state (the form's "On Solana") and let the host refresh its own lists.
    // The deposit's token, net amount and Monero credit (when already published), so a host can list it as activity.
    void refresh();try{onActivity({kind:'deposit',mint:r.mint,symbol:r.symbol,decimals:r.decimals??6,amount:String(netRaw),credit:d.credit?.txid||null,at:Date.now(),nonce:prep.nonce,asset:r.asset||null,signature:tx.signature||null});}catch{}}
   else{if(atomic(raw)>atomic(pubOf(r)))throw Error('Insufficient OPEN balance.'+(atomic(shOf(r))>0n?' The bridge never makes private tokens open for you: use Make open first.':''));setProgress(`Registering the redemption with the ${opWord()}…`);const rp=await postR('redeemPrepare',{id:accountId(),symbol:r.symbol,mint:r.mint,amount:raw});same(e);const order=checkReturn(rp,account().sol),home=await homeOf(r.mint);same(e);onSolana(home,raw);
    const pf=rp.fee?BigInt(rp.fee.lamports):0n;{const have=solBalance();if(pf>0n&&have!=null&&BigInt(have)<pf+10000n)throw Error(`This account has ${solStr(have)} SOL. The payout needs about ${solStr(pf+10000n)} SOL for the bridge payout fee. Add SOL to ${account().sol} first; nothing was burned.`);}if(pf>MAX_BRIDGE_FEE)throw Error('The bridge asked for an unusually high payout fee; nothing was burned.');if(pf>0n&&rp.fee.recipient!==BRIDGE.operatorFees)throw Error('The payout fee goes to an unknown address; nothing was burned.');
    // The burn carries only the binding. What it stands for is kept here too, so a return can still be shown to the bridge if it loses its record.
    await journal.write(j=>{(journal.account(j,w.tokenAddress).returns??={})[rp.binding]={...order,mint:r.mint,amount:raw,created:Date.now()};});same(e);
    const out=await operate(e,w,{kind:'burn',inputKind:'public',asset:r.asset,symbol:r.symbol,amount:raw,binding:rp.binding,reviewExtra:[['Arrives in',returnWhen(home.twoSigners)]],bridgeFee:pf>0n?rp.fee:null});same(e);
    try{onActivity({kind:'return',mint:r.mint,symbol:r.symbol,decimals:r.decimals??6,amount:raw,txid:out.carriers[0].txid,binding:rp.binding,two:home.twoSigners,at:Date.now()});}catch{}
    let feeNote='';if(pf>0n){try{setProgress('Paying the bridge payout fee from this account’s SOL…');await payPayoutFee(rp.binding,rp.fee.lamports);}catch(err){feeNote=' The payout waits until the bridge fee is paid: open Bridge, To Solana, and pay the fee there. ('+err.message+')';}}
    success('On its way to Solana',[['Amount',amount(raw)+' '+r.symbol],['To','Your Solana address'],['Network fee',xmr(out.total)+' XMR'],['Arrives in',returnWhen(home.twoSigners)]],out.carriers.map(c=>c.txid));setProgress(`Burn published (1 transaction ${out.carriers[0].txid.slice(0,12)}…, fee ${xmr(out.total)} XMR paid from this wallet; open change ${amount(out.change)} ${r.symbol}). Payout to your Solana address after ${returnBlocks(home.twoSigners)} confirmations.${feeNote}`);}
   await refresh();}));}
 function legacyDetail(r,l){show('Legacy '+r.symbol,`<div class="monero-token-detail"><h1 class="page-title" title="${esc(amount(l.amount))} ${esc(r.symbol)}">${esc(compactTokenBalance(l.amount))} ${esc(r.symbol)}</h1><p class="subtle">Legacy balance · not migrated</p><p class="notice">Previously bridged tokens stay legacy until you explicitly migrate them. Migration signs a one-time claim with this wallet’s own Monero keys for the legacy output shown below. No key image is revealed and nothing is spent on Monero. The credit is an OPEN note of exactly this amount to your owner key; make it private afterwards if you want.</p><label>${l.address?'Legacy Monero address (bridge ledger entitlement)':'Legacy output key'}</label><div class="address">${esc(l.address||l.P)}</div><button class="primary wide" id="pf-migrate">Migrate to the new format</button><button class="secondary wide" id="pf-back" data-keep>Back</button><p id="progress" class="busy" role="status"></p>${testNote()}</div>`);
  on('pf-back',close);
  on('pf-migrate',()=>void run(async e=>{const w=need();setProgress('Preparing the migration claim…');const prep=await postR('claimPrepare',{id:accountId(),claim:l.claim,symbol:r.symbol});same(e);if(prep.body.owner!==w.tokenAddress||prep.body.amount!==l.amount||(l.address?prep.legacyOwner!==l.legacyOwner||prep.address!==l.address:prep.P!==l.P))throw Error('Prepared claim does not match this legacy balance.');
   if(prep.body.claim!==l.claim||claimHash(prep.body)!==prep.messageHash)throw Error('The bridge asked for a signature on something other than this migration. Nothing was signed.');
   await journal.write(j=>{journal.account(j,w.tokenAddress).claims[l.claim]={phase:'prepared',symbol:r.symbol,asset:r.asset,body:prep.body,created:Date.now()};});testHook('claim-prepared');
   setProgress(prep.signWith==='address-spend-key'?'Signing the claim with this account’s Monero spend key locally (nothing is spent; no key image)…':'Deriving the legacy output key from your Monero keys and signing locally…');const a=account();const sig=prep.signWith==='address-spend-key'?await oneShot('private-claim.worker.js','sign-address-claim',{seed:a.xmrSeed,owner:a.xmr,review:{body:prep.body,legacyOwner:prep.legacyOwner}}):await oneShot('private-claim.worker.js','sign-claim',{seed:a.xmrSeed,owner:a.xmr,review:{body:prep.body,P:prep.P,txPublicKey:prep.txPublicKey,outputIndex:prep.outputIndex}});same(e);
   await journal.write(j=>{journal.account(j,w.tokenAddress).claims[l.claim]={phase:'signed',symbol:r.symbol,asset:r.asset,body:prep.body,signature:sig.signature,created:Date.now()};});testHook('claim-signed');
   setProgress('Submitting the signed claim…');const c=await postR('claimSubmit',{id:accountId(),body:prep.body,legacySignature:sig.signature,symbol:r.symbol});same(e);await journal.write(j=>{journal.account(j,w.tokenAddress).claims[l.claim].phase='submitted';});
   setProgress(`Claim credited: ${c.txid.slice(0,16)}… for ${amount(c.amount)} ${r.symbol} as an OPEN note to your owner key. ${confirmLater()}`);await refresh();}));}
 function reset(){for(const w of workers.values())w.client.close();workers.clear();journal.lock();backend=holder=journalAcc=null;holderAccount=null;saved={id:null,rows:[]};error='';statusLine='';}
 globalThis.__pfDebug={state:async()=>({backend,holder,journal:journal.unlocked&&current()?journal.account(await journal.read(),current().tokenAddress):journalAcc,error,statusLine,parameters:current()?.parameters??null,nativeAddress:current()?.nativeAddress??null}),parameters:async()=>current()?current().client.call('parameters',{},30000):null};
 // This account's bridges as the bridge's ledger and this wallet's own records list them (bridge-activity.js); null until read.
 function bridgeHistory(){if(!backend||!current()||!backend.ownerKey||backend.tokenAddress!==current().tokenAddress)return null;
  const burns=[...(journalAcc?.history??[]),...Object.values(journalAcc?.pending??{})].filter(o=>o?.kind==='burn').flatMap(o=>(o.carriers??[]).filter(c=>c?.txid&&!['rejected','refused'].includes(o.status)).slice(0,1).map(c=>({txid:c.txid,asset:o.asset,symbol:o.symbol,amount:o.amount,created:o.created??null})));
  return {ownerKey:backend.ownerKey,tip:backend.tip,confirmations:backend.confirmations,credits:backend.pool?.credits,redemptions:backend.pool?.redemptions,assets:assets(),burns};}
 return {refresh,bridgeHistory,rowsHTML,bind,reset,portfolioRows,bridgeable,openBridge,openSend,syncStatus,syncOther,keptXmr,keepXmr,receiveInfo,heldTokens,get state(){return {backend,holder,journal:journalAcc};}};
}
