// SOL -> XMR and wXMR -> XMR for the Mordinals Wallet extension, loaded by app.js only when a swap needs it.
//   SOL -> XMR: Jupiter swaps SOL for wXMR (the extension's own quote/build/check code), then the wxmr.io bridge sends
//   XMR for exactly the wXMR that swap produced to this wallet's Monero address (request_withdrawal, fee included).
//   wXMR -> XMR: the bridge step alone. If the window closes between the two steps the wXMR stays at the Solana address
//   and "To Monero" on the Wrapped Monero screen finishes it.
// The bridge program is checked before every step (wxmr-bridge.js: programdata slot pin);
// a changed program stops before anything is signed. Nothing here holds keys: the host signs (withSecret) and zeroes.
import {Connection,Keypair} from '@solana/web3.js';
import {WXMR,checkProgram,readBridge,feeOf,buildWithdrawal,buildCancelWithdrawal,readWithdrawalAt} from '../../engine/shared/website/wxmr-bridge.js';

export const MIN=WXMR.minWithdrawal;                  // 0.1 XMR, the bridge's minimum
export const SOL_KEEP=10000000n;                      // 0.01 SOL kept for the bridge step's rent and fees
const STATUS={pending:'Waiting for wxmr.io',sending:'wxmr.io is sending XMR',completed:'XMR sent',done:'XMR sent',cancelled:'Cancelled'};
const FINAL=new Set([STATUS.completed,STATUS.cancelled]);
const conns=new Map();
const conn=endpoint=>{if(!conns.has(endpoint))conns.set(endpoint,new Connection(endpoint,'confirmed'));return conns.get(endpoint);};
const MONERO=/^4[1-9A-HJ-NP-Za-km-z]{94}$/;
export const xmrText=(raw,places=6)=>{const n=BigInt(raw),w=n/10n**12n,f=String(n%10n**12n).padStart(12,'0').slice(0,places).replace(/0+$/,'');return w.toString()+(f?'.'+f:'');};
const solText=raw=>{const n=BigInt(raw),w=n/10n**9n,f=String(n%10n**9n).padStart(9,'0').replace(/0+$/,'');return w.toString()+(f?'.'+f:'');};
const shortAddr=a=>a.slice(0,6)+'…'+a.slice(-6);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// The bridge fee (basis points) for this Solana wallet, after the program check. Cached for a minute.
let feeCache=null;
export async function bridgeFee(endpoint,owner){
 if(feeCache&&feeCache.owner===owner&&Date.now()-feeCache.at<60000)return feeCache.bps;
 const c=conn(endpoint);await checkProgram(c);const info=await readBridge(c,owner);
 feeCache={owner,bps:info.feeBps,at:Date.now()};return info.feeBps;
}
export const receiveOf=(raw,bps)=>BigInt(raw)-feeOf(raw,bps);

// The bridge step: `amount` atomic wXMR (fee included) to `to`. Returns {signature, receive, pda, confirmed}.
export async function withdraw(host,{amount,to,step=()=>{},same=()=>{}}){
 const owner=host.account()?.sol;amount=BigInt(amount);
 if(!owner)throw Error('Add a Solana account first.');
 if(!MONERO.test(to||''))throw Error('This wallet has no Monero address to receive at.');
 if(amount<MIN)throw Error('wxmr.io sends at least '+xmrText(MIN)+' XMR.');
 const c=conn(host.endpoint);
 step('Checking the wXMR bridge…');await checkProgram(c);const info=await readBridge(c,owner);same();
 if(amount>info.balance)throw Error('Not enough wXMR at this Solana address.');
 const fee=feeOf(amount,info.feeBps);
 const p=await buildWithdrawal(c,owner,{amount,xmrAddress:to,lastNonce:info.lastNonce});same();
 host.withSecret(secret=>{const k=Keypair.fromSecretKey(Uint8Array.from(secret));try{if(k.publicKey.toBase58()!==owner)throw Error('The Solana key does not match this account.');p.tx.sign(k);}finally{k.secretKey.fill(0);}});
 const sig=p.tx.signature;if(!sig||sig.length!==64||sig.every(b=>b===0))throw Error('The bridge request could not be signed.');
 const signature=host.b58(sig),pda=p.withdrawal.toBase58();
 const rec=await host.record({chain:'solana',hash:signature,to:shortAddr(to),amount:xmrText(amount-fee),symbol:'XMR',status:'Submitting · check receipt',wxmr:{pda,amount:String(amount),fee:String(fee),at:Date.now()}});
 step('Sending the wXMR to wxmr.io…');
 try{await host.sendRaw(p.tx.serialize());}catch(e){rec.status='Submission uncertain · check receipt';await host.persist();throw Error((e?.message||'The bridge request was not sent.').slice(0,300));}
 rec.status='Submitted · awaiting confirmation';await host.persist();
 step('Waiting for Solana to confirm…');const confirmed=await host.confirm(signature);
 if(confirmed){rec.status=STATUS.pending;rec.wxmr.at=Date.now();await host.persist();}
 return {signature,receive:amount-fee,pda,confirmed};
}

// SOL -> wXMR on Jupiter, then the bridge step for the wXMR it produced. `payRaw` lamports.
export async function solToXmr(host,{payRaw,to,step=()=>{},same=()=>{}}){
 const owner=host.account()?.sol;payRaw=BigInt(payRaw);
 if(!owner)throw Error('Add a Solana account first.');
 if(!MONERO.test(to||''))throw Error('This wallet has no Monero address to receive at.');
 const sol=/^\d+$/.test(String(host.solRaw()??''))?BigInt(host.solRaw()):null;
 if(sol===null)throw Error('The SOL balance is not known yet. Refresh and try again.');
 if(payRaw+SOL_KEEP>sol)throw Error('Keep 0.01 SOL for network fees.');
 const c=conn(host.endpoint);
 step('Checking the wXMR bridge…');await checkProgram(c);const before=await readBridge(c,owner);same();
 step('Getting a price…');const q=await host.quote(payRaw,'sol-wxmr');same();
 const least=BigInt(q.otherAmountThreshold);if(least<MIN)throw Error('Too small: wxmr.io sends at least '+xmrText(MIN)+' XMR. Swap more SOL.');
 step('Preparing the swap…');const {tx}=await host.buildSwap(q,owner);same();
 const {bytes,signature}=host.signSwap(tx);
 const rec=await host.record({chain:'solana',hash:signature,to:'Jupiter swap',amount:solText(payRaw),symbol:'SOL → wXMR',status:'Submitting · check receipt'});
 step('Swapping SOL for wXMR…');
 try{await host.sendRaw(bytes);}catch(e){rec.status='Submission uncertain · check receipt';await host.persist();throw Error((e?.message||'The swap was not sent.').slice(0,300));}
 rec.status='Submitted · awaiting confirmation';await host.persist();
 step('Waiting for Solana to confirm the swap…');
 if(!await host.confirm(signature))throw Error('The swap was sent but Solana has not confirmed it yet. Check Activity; once it confirms, open Wrapped Monero and use To Monero.');
 rec.status='Confirmed';await host.persist();
 // The wXMR this swap produced: the balance rise (an RPC can lag a few seconds behind the confirmation).
 step('Waiting for the wXMR…');let got=0n;
 for(let i=0;i<20;i++){const now=await readBridge(c,owner);got=now.balance-before.balance;if(got>=least)break;await sleep(3000);}
 same();
 if(got<least)throw Error('The swap confirmed but the wXMR has not shown up yet. It stays in this wallet; open Wrapped Monero and use To Monero.');
 const cap=BigInt(q.outAmount)*105n/100n;const amount=got>cap?cap:got;
 const out=await withdraw(host,{amount,to,step,same});
 return {...out,swap:signature,paid:payRaw};
}

// Activity: the status of this account's bridge requests. Returns true when a receipt changed.
export async function refresh(host,receipts){
 let changed=false;const c=conn(host.endpoint);
 for(const r of receipts){
  if(!r?.wxmr?.pda||FINAL.has(r.status)||!/^(Waiting for wxmr\.io|wxmr\.io is sending XMR|Submitted|Submission uncertain)/.test(r.status||''))continue;
  if(/^Submi/.test(r.status)){
   let v;try{v=(await c.getSignatureStatuses([r.hash],{searchTransactionHistory:true})).value[0];}catch{continue;}
   if(v?.err){r.status='Failed on chain';changed=true;continue;}
   if(!v||!['confirmed','finalized'].includes(v.confirmationStatus))continue;
   r.status=STATUS.pending;r.wxmr.at=r.wxmr.at||Date.now();changed=true;
  }
  let w;try{w=await readWithdrawalAt(c,r.wxmr.pda);}catch{continue;}
  const s=w?STATUS[w.status]||r.status:STATUS.completed;
  if(s!==r.status){r.status=s;changed=true;}
 }
 if(changed)await host.persist();return changed;
}
export const canCancel=r=>!!(r?.wxmr?.pda&&r.status===STATUS.pending&&Date.now()-(r.wxmr.at||0)>=WXMR.cancelAfterSeconds*1000);

// Cancel a request wxmr.io has not started (allowed after 5 minutes; the bridge keeps its fee).
export async function cancel(host,receipt,{step=()=>{}}={}){
 const owner=host.account()?.sol;if(!owner||!canCancel(receipt))throw Error('This request can no longer be cancelled.');
 const c=conn(host.endpoint);step('Checking the wXMR bridge…');await checkProgram(c);
 const w=await readWithdrawalAt(c,receipt.wxmr.pda);
 if(!w||w.status!=='pending'){receipt.status=w?STATUS[w.status]||receipt.status:STATUS.completed;await host.persist();throw Error('wxmr.io has already started this one; it can no longer be cancelled.');}
 if(w.user.toBase58()!==owner)throw Error('This request belongs to another account.');
 const info=await readBridge(c,owner);
 const p=await buildCancelWithdrawal(c,owner,{withdrawal:receipt.wxmr.pda,authority:info.config.authority});
 host.withSecret(secret=>{const k=Keypair.fromSecretKey(Uint8Array.from(secret));try{if(k.publicKey.toBase58()!==owner)throw Error('The Solana key does not match this account.');p.tx.sign(k);}finally{k.secretKey.fill(0);}});
 const signature=host.b58(p.tx.signature);step('Cancelling…');
 await host.sendRaw(p.tx.serialize());const ok=await host.confirm(signature);
 if(ok){receipt.status=STATUS.cancelled;await host.persist();}
 return {signature,confirmed:ok};
}

// The sheet: review, then run. kind 'sol-xmr' (raw lamports, quote from the Swap page) or 'unwrap' (raw atomic wXMR).
export function open(host,{kind,raw=null,quote=null}){
 const {show,on,run,esc,$}=host,a=host.account(),to=a?.xmr||'';
 if(!a?.sol)return host.toast('Add a Solana account to swap.');
 if(!a.solSecret)return show('Watch-only account','<p class="notice">Import the Solana key of this account to swap.</p>');
 if(!MONERO.test(to))return show('No Monero address','<p class="notice">Add a Monero account to receive XMR.</p>');
 const unwrap=kind==='unwrap';
 if(unwrap&&raw==null){const have=host.wxmrRaw();raw=/^\d+$/.test(String(have??''))?BigInt(have):0n;}
 raw=BigInt(raw||0);
 if(unwrap&&raw<MIN)return host.toast('wxmr.io sends at least '+xmrText(MIN)+' XMR.');
 const rows=(bps)=>{
  const gross=unwrap?raw:BigInt(quote?.out||0),least=unwrap?raw:BigInt(quote?.min||quote?.out||0);
  return `<div class="wx-sheet"><div class="review-line"><span>You pay</span><strong>${esc(unwrap?xmrText(raw)+' wXMR':solText(raw)+' SOL')}</strong></div>`+
   `<div class="review-line"><span>You receive</span><strong>${bps==null?'…':'about '+esc(xmrText(receiveOf(gross,bps)))+' XMR'}</strong></div>`+
   (unwrap?'':`<div class="review-line"><span>At least</span><strong>${bps==null?'…':esc(xmrText(receiveOf(least,bps)))+' XMR'}</strong></div>`)+
   `<div class="review-line"><span>To</span><strong title="${esc(to)}">Your Monero wallet</strong></div>`+
   `<div class="review-line"><span>Fees</span><strong>${bps==null?'…':esc((unwrap?'':'Jupiter 0.5% max · ')+'wxmr.io '+(bps/100)+'%')}</strong></div>`+
   `<div class="review-line"><span>Arrives</span><strong>In about 20 minutes</strong></div></div>`;};
 const title=unwrap?'wXMR → XMR':'SOL → XMR';
 show(title,`<div id="wx-rows">${rows(null)}</div><p id="wx-progress" class="busy" role="status"></p><p id="error" class="error" role="alert"></p><button class="primary wide" id="wx-go" disabled data-disabled="true">Swap</button><button class="secondary wide" id="wx-back" data-keep>Back</button>`);
 on('wx-back',()=>host.back());
 let bps=null;
 bridgeFee(host.endpoint,a.sol).then(f=>{bps=f;const el=$('#wx-rows');if(el)el.innerHTML=rows(f);const g=$('#wx-go');if(g){g.disabled=false;g.dataset.disabled='false';}},e=>{const el=$('#error');if(el)el.textContent=String(e?.message||e);});
 on('wx-go',()=>run(async z=>{
  const step=t=>{const p=$('#wx-progress');if(p)p.textContent=t;},same=()=>host.same(z);
  let out;try{out=unwrap?await withdraw(host,{amount:raw,to,step,same}):await solToXmr(host,{payRaw:raw,to,step,same});}catch(e){step('');throw e;}
  host.refresh?.();
  show(out.confirmed?'XMR on its way':'Request sent',`<div class="wx-sheet"><div class="review-line"><span>You receive</span><strong>about ${esc(xmrText(out.receive))} XMR</strong></div><div class="review-line"><span>Arrives</span><strong>In about 20 minutes</strong></div></div>`+
   `<a class="pf-link" href="https://solscan.io/tx/${esc(out.signature)}" target="_blank" rel="noopener noreferrer">View on Solscan ↗</a><button class="primary wide" id="wx-done">Done</button>`);
  on('wx-done',()=>{host.close?.();host.refresh?.();});
 }));
}
