// Mordinals in the XMR20 wallet (Collectibles): find the Mordinals this wallet holds, claim them, send them,
// sell them and buy them. Record bytes and the texts to sign are built here from the rule library; the keys stay in
// the Mordinals worker. The ledger's domain, network, fee address and owner-list hash are fixed in the build and
// never taken from the service. A record counts only once it is in a Monero block, so the screens say "waiting"
// until the service reports that block.
import {OP,PROOF,RULES,heldUntil,encodeBody,decodeRecord,recordId,codeOf,amounts,splitOf,renderText,attachSignature,formatXmr,parseXmr,canonical} from './rules/records.mjs';
import {claimKeyHash,verifyOutputKeySignature} from './rules/claim.mjs';
import {parseTxKey,provePayments} from './rules/payment.mjs';
import {hex,unhex,concat} from './rules/monero.mjs';
import {listCheck,checkPicture,toBase64,packTable,unpackTable,recordState,MAX_PICTURE} from './mordinals-data.js';
import {unpackOwners,nftPicture} from "./mordinals-auto.js";

const CONFIG=typeof __MORDINALS__!=='undefined'?__MORDINALS__:null;
export const mordinalsEnabled=Boolean(CONFIG);
const FOUND_KEY='mordinals-found-v1',LIST_KEY='mordinals-list-v1',SENT_KEY='mordinals-sent-v1',PAID_KEY='mordinals-paid-v1',RESERVED_KEY='mordinals-reserved-v1';
// PAY_MARGIN: blocks that must be left on a reservation before this wallet sends a payment for it.
// NOT_SENT_AFTER: a payment the Monero node has not seen for this long most likely never left the wallet.
const SUBADDRESSES=200,LISTING_BLOCKS=720,PAY_MARGIN=3,NOT_SENT_AFTER=180000,PAID_KEEP=60*86400000;
// What the service and the relay say while the Monero node has not seen a payment yet.
const NOT_SEEN=/not known to the Monero node yet|does not know this transaction yet/;
const BAD_ANSWER='The Mordinals service sent an answer this wallet cannot read.';
const READ_ONLY='This Mordinals service only reads right now. Nothing can be claimed, sent, sold or bought from this wallet until its relay is back.';
const SIGN_NOTE='Signing moves no XMR.';
let ui=null,session=null,info=null,listTable=null,watchSeq=0;
const pictures=new Map(),revealed=new Set();

const count=v=>Number(v).toLocaleString('en-US');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const progress=text=>{const p=ui.$('#progress');if(p)p.textContent=text;};
// An earlier refusal goes away when the person changes the field it was about.
const clearOnInput=(...ids)=>{for(const id of ids){const el=ui.$('#'+id);if(el)el.addEventListener('input',()=>{const e=ui.$('#error');if(e)e.textContent='';});}};
const line=(label,value)=>`<div class="review-line"><span>${ui.esc(label)}</span><strong>${ui.esc(value)}</strong></div>`;
const thumb=n=>listTable?`<span class="mord-thumb" data-mord="${Number(n)}"></span>`:'';
const row=(id,title,sub,value='',picture=null)=>`<button class="asset mord-row" id="${id}">${picture==null?'':thumb(picture)}<span class="asset-info"><strong>${ui.esc(title)}</strong><small>${ui.esc(sub)}</small></span><span class="asset-value">${ui.esc(value)}</span></button>`;
const large=n=>listTable?`<div class="mord-picture" data-mord="${Number(n)}"></div>`:'';
const actions=(primary,label,back='Back')=>`<p class="busy" id="progress"></p><button class="primary wide" id="${primary}">${ui.esc(label)}</button><button class="text-btn" id="mord-back">${back}</button>`;
const own=()=>{const a=ui.account();if(!a?.xmr)throw Error('This account has no Monero address.');return canonical(a.xmr,CONFIG.network);};
const testNote=()=>info?.test?'<div class="notice" id="mord-test">Test service on this computer. Its Monero chain is made up: nothing here is on the real Monero network.</div>':'';
const canSend=()=>['relay','added'].includes(info?.relay?.networkFee);
async function copy(value,what){try{await navigator.clipboard.writeText(value);ui.toast(what+' copied');}catch{ui.toast('Select the text and copy it manually.');}}
// Checks that keep running while a screen is open. They stop when the screen's marker element is gone.
function watch(marker,every,tick){
 const mine=++watchSeq,loop=async()=>{if(mine!==watchSeq||!ui.$('#'+marker))return;try{await tick();}catch{}if(mine===watchSeq)setTimeout(loop,every);};
 setTimeout(loop,every);}

async function api(path,body){
 let r;try{r=await fetch(CONFIG.endpoint+path,{...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(20000)});}
 catch{throw Error('The Mordinals service did not answer. Try again.');}
 let v=null;try{v=await r.json();}catch{}
 if(!r.ok){const e=Error(typeof v?.error==='string'?v.error:'The Mordinals service refused this request.');e.status=r.status;throw e;}
 if(!v||typeof v!=='object')throw Error('The Mordinals service sent an unreadable answer.');return v;}
// The service must serve the ledger and the owner list this build was made for.
async function service(){
 const v=await api('/info');let fee='';try{fee=canonical(v.feeAddress,CONFIG.network);}catch{}
 if(v.network!==CONFIG.network||v.domain!==CONFIG.domain||fee!==CONFIG.feeAddress||v.owners!==CONFIG.owners||!Number.isInteger(v.height)||!Number.isInteger(v.count)||!(v.chunk>0))throw Error('This Mordinals service is for another ledger.');
 info=v;return v;}
// The worker that holds this account's Monero keys. One per open account; closed with the wallet's other workers on lock.
let keysOpening=null;
async function keys(e,say=progress){
 // One opening at a time: a second caller waits for the first, then looks again.
 while(keysOpening){try{await keysOpening;}catch{}ui.same(e);}
 const p=keysNow(e,say);keysOpening=p;try{return await p;}finally{if(keysOpening===p)keysOpening=null;}}
async function keysNow(e,say){
 const a=ui.account();if(!a?.xmr)throw Error('This account has no Monero address.');
 if(!a.xmrSeed)throw Error('This account has no Monero recovery phrase in this wallet, so it cannot sign for Mordinals.');
 if(session&&session.address===a.xmr&&session.client.alive)return session;
 session?.client.close();session=null;say('Opening this wallet’s Monero keys…');
 const client=ui.workerClient('mordinals.worker.js',{onProgress:()=>{}});
 try{const r=await client.call('open',{seed:a.xmrSeed,owner:a.xmr},90000);ui.same(e);if(r.address!==a.xmr)throw Error('Saved Monero wallet does not match this account.');}
 catch(error){client.close();throw error;}
 session={address:a.xmr,client};return session;}
// A listing as its own signed record states it. The service's plain fields are not trusted for price, seller or end.
function terms(l){
 let d,bytes;try{bytes=unhex(l.body);d=decodeRecord(bytes,CONFIG.network,{sig:false});}catch{d=null;}
 if(!d||d.op!==OP.list||recordId(CONFIG.domain,bytes)!==l.id||!Number.isInteger(l.number)||l.number<0)throw Error('The Mordinals service sent a listing that does not fit its code.');
 const r=l.reservation||null;
 if(r&&!(typeof r==='object'&&/^[0-9a-f]{64}$/.test(r.record)&&typeof r.buyer==='string'&&Number.isSafeInteger(r.payBy)&&Number.isInteger(r.rate)))throw Error(BAD_ANSWER);
 return {id:l.id,number:l.number,reg:d.body.reg,seq:d.body.seq,price:d.body.price,until:d.body.until,seller:d.body.seller,status:l.status,reservation:r};}
// The reservation that holds a listing now: until it runs out and 10 blocks more, nobody else can reserve it.
const running=(t,height)=>t.reservation&&heldUntil(t.reservation)>=height?t.reservation:null;
async function sign(e,bodyBytes,text,ctx){
 const s=await keys(e);progress('Signing…');const r=await s.client.call('sign',{text},30000);ui.same(e);
 if(r.address!==s.address)throw Error('The wallet signed with another address. Nothing was sent.');
 return attachSignature(bodyBytes,r.signature,ctx,CONFIG.network);}

// ---- What this wallet keeps: small lists per Monero address ----
async function saved(key,me){const all=await ui.store.get(key);return all&&typeof all==='object'&&!Array.isArray(all)?all[me]??null:null;}
async function save(key,me,value){const got=await ui.store.get(key),all=got&&typeof got==='object'&&!Array.isArray(got)?got:{};if(value==null)delete all[me];else all[me]=value;await ui.store.set(key,all);}
// Records handed to the relay and not seen in a block yet: {id, op, number, lot, record (hex), at}. A purchase stays
// here, marked seen, until its block is old enough not to be replaced.
async function sentOf(me){const v=await saved(SENT_KEY,me);
 return (Array.isArray(v)?v:[]).filter(x=>x&&/^[0-9a-f]{64}$/.test(x.id)&&Number.isInteger(x.op)&&Number.isInteger(x.number)&&typeof x.record==='string'&&/^([0-9a-f]{2})+$/.test(x.record)&&Number.isFinite(x.at));}
async function track(me,entry){await save(SENT_KEY,me,[...(await sentOf(me)).filter(x=>x.id!==entry.id),entry].slice(-24));}
async function untrack(me,test){const list=await sentOf(me),kept=list.filter(x=>!test(x));if(kept.length!==list.length)await save(SENT_KEY,me,kept);}
// Payments this wallet sent for a reservation, by the reservation's code: {lot, number, txid, keys, state, at} and,
// once it is built, the purchase record. The transaction keys stay here; the record holds proofs made from them.
// A payment the Monero node never saw, after which the buyer started again, is kept set aside under
// "<code>:<txid>" with aside: <code>. Nothing is kept longer than 60 days.
async function paidOf(me){const v=await saved(PAID_KEY,me);return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}
async function setPaid(me,id,entry){const all=await paidOf(me),old=Date.now()-PAID_KEEP;
 for(const k of Object.keys(all))if(!(all[k]?.at>old))delete all[k];
 if(entry)all[id]=entry;else delete all[id];await save(PAID_KEY,me,all);}
// Tidy the saved payments each time the main screen opens. A purchase whose block is old enough not to be replaced
// needs its payment's transaction keys and its record no longer. One the rules refused is built anew the next time:
// its saved record goes, the payment stays. A payment that was set aside stays until it is 60 days old, in case it
// went out after all and the buyer has to show it to the seller.
async function tidyPaid(e,me,settled,refused,tracked){
 const lots=new Set(settled.map(x=>x.lot)),first=await paidOf(me);
 // A recorded purchase that is no longer on the short list of sent records: ask the service about it.
 for(const q of Object.values(first)){
  if(!q||q.aside||typeof q.record!=='string'||!/^([0-9a-f]{2})+$/.test(q.record)||lots.has(q.lot)||tracked.some(x=>x.record===q.record))continue;
  const st=await api('/status/'+recordId(CONFIG.domain,unhex(q.record))).catch(()=>null);
  if(st?.state==='done'&&st.confirmations>=RULES.settle)lots.add(q.lot);}
 ui.same(e);const all=await paidOf(me),old=Date.now()-PAID_KEEP;let changed=false;
 for(const [id,q] of Object.entries(all)){
  if(!(q?.at>old)||(!q.aside&&lots.has(q.lot))){delete all[id];changed=true;continue;}
  if(q.record&&refused.some(x=>x.record===q.record)){delete q.record;if(q.state==='recorded')q.state='sent';changed=true;}}
 if(changed)await save(PAID_KEY,me,all);}
// "Start the payment again": the payment the node never saw is set aside, not deleted.
async function setAside(me,id,entry){
 const all=await paidOf(me);if(all[id]?.txid!==entry.txid)return;
 const {record,...rest}=all[id];delete all[id];all[id+':'+entry.txid]={...rest,state:'unknown',aside:id};await save(PAID_KEY,me,all);}
// A payment that was set aside and that the Monero node knows now takes its place again: the purchase is finished
// with it and nothing is paid a second time. A service that cannot say gives an error, not a second payment.
async function revive(e,me,id){
 for(const [k,q] of Object.entries(await paidOf(me))){
  if(q?.aside!==id||!/^[0-9a-f]{64}$/.test(q.txid))continue;
  let seen=false;
  try{seen=(await api('/tx/'+q.txid)).payment?.txid===q.txid;}catch(error){if(!NOT_SEEN.test(error.message))throw error;}
  ui.same(e);if(!seen)continue;
  const all=await paidOf(me);if(all[id])return all[id];
  const {aside,...entry}=q;entry.state='sent';delete all[k];all[id]=entry;await save(PAID_KEY,me,all);return entry;}
 return null;}
// Reservations this wallet signed, by the reservation's code: {lot, number, seller, price, payBy, at}. This wallet pays
// only for one of these: the listing, seller and price that were on the screen when the reservation was signed.
async function reservedOf(me){const v=await saved(RESERVED_KEY,me);return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}
async function setReserved(me,id,entry){const all=await reservedOf(me),old=Date.now()-60*86400000;
 for(const k of Object.keys(all))if(!(all[k]?.at>old))delete all[k];
 all[id]=entry;await save(RESERVED_KEY,me,all);}
const WHAT={[OP.claim]:'Claim of',[OP.move]:'Sending',[OP.list]:'Listing of',[OP.cancel]:'Stopping the sale of',[OP.reserve]:'Reservation of',[OP.buy]:'Purchase of'};
const what=x=>(WHAT[x.op]||'Record for')+' Mordinal #'+count(x.number);
const doneText=x=>'Mordinal #'+count(x.number)+({[OP.claim]:' is claimed.',[OP.move]:' was sent.',[OP.list]:' is for sale.',[OP.cancel]:' is no longer for sale.',[OP.reserve]:' is reserved for this wallet. Pay for it under Buying.',[OP.buy]:' is yours.'}[x.op]||' was updated.');

// Hand a record to the relay. It is remembered first, so a lost answer does not lose the record.
async function post(e,record,{bodyBytes,id:known,op,number,lot=null}){
 if(!canSend())throw Error(READ_ONLY);
 const me=own(),id=known||recordId(CONFIG.domain,bodyBytes),entry={id,op,number,lot,record:hex(record),at:Date.now()};
 await track(me,entry);ui.same(e);progress('Sending the record…');let out;
 try{out=await api('/records',{record:entry.record});}
 catch(error){
  // A plain refusal drops the record. A busy relay does not: the same record can be handed over again later.
  if(error.status&&error.status<500&&error.status!==429){await untrack(me,x=>x.id===id);error.refused=true;throw error;}
  if(error.status)throw Error(error.message+' The record is kept: open Mordinals again to send it.');
  throw Error('The Mordinals service did not answer. The record is kept: open Mordinals again to see whether it arrived.');}
 ui.same(e);
 if(out.state==='refused'){await untrack(me,x=>x.id===id);throw Object.assign(Error(typeof out.error==='string'?out.error:'The rules refuse this record.'),{refused:true});}
 return {...out,id};}
const onItsWay=x=>what(x)+' was handed to the relay. It counts once it is in a block.';

// ---- The owner list and pictures ----
// The whole public owner list is read in pieces and compared with the hash this wallet was built with. The same
// pass keeps the first bytes of every picture's hash, which is how a picture is checked before it is shown.
// The owner list that comes with this wallet as one file (mordinals-auto.js), or null when there is none or it is not
// the list this wallet was built with. Nothing of it is used before the whole of it passed the pinned hash.
const LIST_FILE=globalThis.chrome?.runtime?.getURL?.('mordinals-owners.bin')||null;
async function packedList(total){
 if(!LIST_FILE)return null;
 try{const r=await fetch(LIST_FILE,{signal:AbortSignal.timeout(60000)});if(!r.ok)return null;
  const entries=unpackOwners(new Uint8Array(await r.arrayBuffer()));if(entries.length!==total)return null;
  const check=listCheck(total);check.add(entries);return {entries,table:check.finish(CONFIG.owners)};}
 catch{return null;}}
async function readList(e,each,say=progress){
 const v=await service();ui.same(e);
 const packed=await packedList(v.count);ui.same(e);
 if(packed){
  listTable=packed.table;pictures.clear();try{await ui.store.set(LIST_KEY,packTable(listTable,CONFIG.owners));}catch{}ui.same(e);
  if(each)for(let i=0;i<packed.entries.length;i+=4000){say(`Checking Mordinals: ${count(i)} of ${count(v.count)}…`);await each(packed.entries.slice(i,i+4000));ui.same(e);}
  return v;}
 const check=listCheck(v.count);let from=0;
 while(from<v.count){
  say(`Checking Mordinals: ${count(from)} of ${count(v.count)}…`);
  const page=await api(`/owners?from=${from}&limit=${v.chunk}`);ui.same(e);
  if(page.total!==v.count||page.from!==from||!Array.isArray(page.entries)||!page.entries.length)throw Error('The Mordinals list changed while it was checked. Try again.');
  check.add(page.entries);if(each){await each(page.entries);ui.same(e);}from+=page.entries.length;}
 listTable=check.finish(CONFIG.owners);pictures.clear();
 try{await ui.store.set(LIST_KEY,packTable(listTable,CONFIG.owners));}catch{}
 ui.same(e);return v;}
async function loadTable(){if(listTable||!info)return;try{listTable=unpackTable(await ui.store.get(LIST_KEY),CONFIG.owners,info.count);}catch{listTable=null;}}
let lanes=0;const queue=[];
const lane=work=>new Promise((resolve,reject)=>{const go=()=>{lanes++;work().then(resolve,reject).finally(()=>{lanes--;queue.shift()?.();});};if(lanes<4)go();else queue.push(go);});
// -> {url, sensitive} or null (no picture). The bytes are shown only if their hash is in the checked list.
function picture(n){
 if(!pictures.has(n)){
  if(pictures.size>=60)pictures.delete(pictures.keys().next().value);
  const p=lane(async()=>{
   const r=await fetch(CONFIG.endpoint+'/content/'+n,{signal:AbortSignal.timeout(20000)});if(r.status===404||r.status===415)return null;if(!r.ok)throw Error('unavailable');
   if(Number(r.headers.get('content-length'))>MAX_PICTURE)return null;
   const bytes=new Uint8Array(await r.arrayBuffer()),type=checkPicture(listTable,n,bytes);
   return type?{url:'data:'+type+';base64,'+toBase64(bytes),sensitive:r.headers.get('x-mordinal-sensitive')==='1'}:null;});
  p.catch(()=>{if(pictures.get(n)===p)pictures.delete(n);});pictures.set(n,p);}
 return pictures.get(n);}
// Fill the picture places of the screen that is open.
function paint(){
 if(!listTable)return;
 for(const el of ui.$('#modal')?.querySelectorAll('[data-mord]')||[]){// the open dialog, which on the website sits in the wallet's own shadow root
  const n=Number(el.dataset.mord),big=el.classList.contains('mord-picture');
  picture(n).then(p=>{
   if(!el.isConnected)return;
   if(!p){el.classList.add('mord-none');if(big)el.textContent='No picture';return;}
   if(p.sensitive&&!revealed.has(n)){el.classList.add('mord-none');
    if(big){el.innerHTML='<span>Marked sensitive</span><button class="text-btn" data-keep>Show picture</button>';el.querySelector('button').onclick=()=>{revealed.add(n);el.classList.remove('mord-none');el.textContent='';paint();};}
    return;}
   const img=new Image();img.alt='Mordinal #'+count(n);img.src=p.url;el.classList.remove('mord-none');el.replaceChildren(img);
  },()=>{if(el.isConnected&&big)el.textContent='Picture unavailable right now';});}}
const picturesOffer=()=>listTable?'':`<div><button class="text-btn" id="mord-pictures">Show pictures</button></div>`;
const picturesWire=after=>ui.on('mord-pictures',()=>ui.run(async e=>{await readList(e);return after(e);}));

// ---- Main screen ----
async function home(e,message='',quiet=false){
 const me=own();await service();await loadTable();
 const [mine,claimed,found0,sent0]=await Promise.all([api('/address/'+me),api('/claimed'),saved(FOUND_KEY,me),sentOf(me)]);ui.same(e);
 // The list of 2023 was checked for this address, or is being checked now (autoFind, started once the screen is drawn).
 const nfts=nftWaiting(mine),checked=Boolean(found0)&&found0.checked===info.count,checking=!checked&&autoCan(me),failed=!checked&&!checking&&autoFailed.has(me);
 const states=await Promise.all(sent0.map(x=>api('/status/'+x.id).catch(()=>null)));ui.same(e);
 if(!Array.isArray(mine.mordinals)||!Array.isArray(mine.buying)||!Array.isArray(claimed.numbers)
  ||!mine.mordinals.every(m=>m&&Number.isInteger(m.number)&&m.number>=0&&/^[0-9a-f]{64}$/.test(m.reg)&&Number.isInteger(m.seq)))throw Error(BAD_ANSWER);
 const height=info.height,notes=message?[message]:[],open=[],kept=[],settled=[],refused=[];let dirty=false;
 sent0.forEach((x,i)=>{
  const st=states[i],s=st?recordState(st,x.at):'waiting';
  if(s==='done'){
   if(!x.seen)notes.push(doneText(x));
   // A purchase stays on the list with its record, and its payment keeps its keys, until its block is old enough not
   // to be replaced. Should the blocks change before that, the same record can still be handed over again.
   if(x.op===OP.buy&&!(st.confirmations>=RULES.settle)){kept.push(x.seen?x:{...x,seen:true});if(!x.seen)dirty=true;return;}
   if(x.op===OP.buy)settled.push(x);dirty=true;return;}
  if(s==='refused'){notes.push(what(x)+' was refused: '+(typeof st.error==='string'&&st.error?st.error:'the rules do not allow it.'));if(x.op===OP.buy)refused.push(x);dirty=true;return;}
  // A purchase that was in a block and is not any more waits again.
  const y=x.seen?{...x,seen:false}:x;if(x.seen)dirty=true;kept.push(y);open.push({...y,state:s,held:st?.state==='held'});});
 await tidyPaid(e,me,settled,refused,sent0);ui.same(e);
 if(dirty){await save(SENT_KEY,me,kept);ui.same(e);}
 // Records the relay holds for this address that this wallet did not hand over itself (another device, a lost answer).
 for(const j of Array.isArray(mine.waiting)?mine.waiting:[])if(/^[0-9a-f]{64}$/.test(j?.id)&&Number.isInteger(j.number)&&!open.some(x=>x.id===j.id))open.push({id:j.id,op:j.op,number:j.number,lot:null,record:null,at:0,state:'waiting',held:j.state==='held'});
 const waiting=open.filter(x=>x.state==='waiting'),lost=open.filter(x=>x.state==='lost'),busy=new Map(waiting.map(x=>[x.number,x]));
 const done=new Set(claimed.numbers),found=(found0?.found||[]).filter(f=>!done.has(f.number));
 const yours=mine.mordinals.map(m=>({...m,terms:m.lot?terms(m.lot):null})),buying=mine.buying.map(terms).filter(t=>t.reservation);
 const shown=new Set([...yours.map(m=>m.number),...found.map(f=>f.number),...buying.map(t=>t.number)]),apart=waiting.filter(x=>!shown.has(x.number));
 const state=m=>busy.has(m.number)?'Waiting for a block':!m.terms?'Tap to send or sell':m.terms.until<height?'Listing ended':running(m.terms,height)?'Reserved by a buyer':'For sale';
 const buyState=t=>busy.get(t.number)?.op===OP.buy?(busy.get(t.number).held?'Purchase waiting for the payment to reach a block':'Purchase waiting for a block'):t.reservation.payBy<height?'Reservation ran out at block '+count(t.reservation.payBy):'Pay by block '+count(t.reservation.payBy);
 // Kept for the Collectibles page. quiet: read for that page only. toHome: the page is where Back goes.
 const heldNow=heldOf({yours,nfts,found,buying,lost,apart,checked,checking,failed,state,buyState,busy});keepHeld(me,heldNow);
 if(quiet){if(notes.length)ui.note?.(notes.join(' '));if(checking)autoFind(e,me);return heldNow;}
 if(toHome&&!pick){if(checking)autoFind(e,me);toHome(notes.join(' '));return;}
 let body=`<span id="mord-home" hidden></span>`+testNote()+(canSend()?'':`<div class="notice" id="mord-readonly">${READ_ONLY}</div>`);
 if(notes.length)body+=`<p class="subtle" id="mord-message">${ui.esc(notes.join(' '))}</p>`;
 if(yours.length||buying.length)body+=picturesOffer();
 if(lost.length)body+=`<div class="section-label"><span>Did not reach a block</span><span>${count(lost.length)}</span></div>`+lost.map((x,i)=>row('mord-lost-'+i,what(x),'Tap to send it again')).join('');
 if(yours.length)body+=`<div class="section-label"><span>Yours</span><span>${count(yours.length)}</span></div>`+yours.map(m=>row('mord-own-'+m.number,'Mordinal #'+count(m.number),state(m),m.terms?formatXmr(m.terms.price)+' XMR':'',m.number)).join('');
 if(nfts.length)body+=`<div class="section-label"><span>NFTs</span><span>${count(nfts.length)}</span></div>`+nfts.map(nftRow).join('');
 if(found.length)body+=`<div class="section-label"><span>Found in this wallet</span><span>${count(found.length)}</span></div>`+found.map(f=>row('mord-found-'+f.number,'Mordinal #'+count(f.number),busy.has(f.number)?'Claim waiting for a block':ownedByCoin(f.number)?'Held by its coin':claimsClosed()?"Confirm it is yours on xmr20.org":'Tap to claim')).join('');
 if(buying.length)body+=`<div class="section-label"><span>Buying</span><span>${count(buying.length)}</span></div>`+buying.map(t=>row('mord-buying-'+t.number,'Mordinal #'+count(t.number),buyState(t),formatXmr(t.price)+' XMR',t.number)).join('');
 if(apart.length)body+=`<div class="section-label"><span>Waiting for a block</span><span>${count(apart.length)}</span></div>`+apart.map((x,i)=>row('mord-wait-'+i,what(x),x.held?'Waiting for the payment to reach a block':'Usually a few minutes')).join('');
 const nothing=!yours.length&&!found.length&&!buying.length&&!open.length&&!nfts.length;
 if(nothing)body+=checking?`<div class="empty" id="mord-looking"><strong>Looking for your Mordinals…</strong>This wallet is checked against all ${count(info.count)} Mordinals of 2023, on this device. It takes a few seconds, once.</div>`
  :`<div class="empty"><strong>No Mordinals or NFTs yet</strong>${checked?`Checked against all ${count(info.count)} Mordinals of 2023: none are in this wallet. `:''}What you buy or receive shows up here by itself.</div>`;
 body+=`<p class="busy" id="progress"></p><p class="busy" id="mord-auto">${checking&&!nothing?'Looking for 2023 Mordinals in this wallet…':failed?AUTO_FAILED:''}</p>${checking?'':`<button class="text-btn" id="mord-find">Check for 2023 Mordinals${checked?' again':''}</button>`}`;
 ui.show('Mordinals',body);paint();picturesWire(x=>home(x));paintNfts(nfts);nfts.forEach((x,i)=>ui.on('mord-nft-'+i,()=>openNft(x.id)));if(checking)autoFind(e,me);
 const wait=()=>ui.toast('A record for this Mordinal is waiting for a block.');
 ui.on('mord-find',()=>ui.run(find));ui.on('mord-buy',()=>ui.run(market));
 for(const m of yours)ui.on('mord-own-'+m.number,busy.has(m.number)?wait:()=>detail(m,height));
 for(const f of found)ui.on('mord-found-'+f.number,busy.has(f.number)?wait:ownedByCoin(f.number)?()=>heldByCoin(f):claimsClosed()?()=>burnNote(f):()=>claim(f));
 for(const t of buying)ui.on('mord-buying-'+t.number,busy.get(t.number)?.op===OP.buy?wait:()=>ui.run(x=>pay(x,t.id)));
 lost.forEach((x,i)=>ui.on('mord-lost-'+i,()=>again(x)));
 apart.forEach((x,i)=>ui.on('mord-wait-'+i,x.op===OP.reserve&&x.lot?()=>ui.run(y=>pay(y,x.lot)):wait));
 // Look again while something waits, and show the new state when it changes.
 if(waiting.length)watch('mord-home',5000,async()=>{
  const now=await Promise.all(waiting.map(x=>api('/status/'+x.id).catch(()=>null)));
  if(now.some((st,i)=>st&&recordState(st,waiting[i].at||Date.now())!=='waiting')&&ui.$('#mord-home'))ui.run(x=>home(x));});}
const back=()=>toHome?toHome(''):ui.run(e=>home(e));

// A record that did not reach a block: the same bytes can be handed over again; nothing new is signed.
function again(x){
 ui.show(what(x),`<div class="notice">This record did not reach a block, so nothing changed. You can hand the same record to the relay again. Nothing new is signed.</div>`
  +`<p class="busy" id="progress"></p><button class="primary wide" id="mord-again">Send again</button><button class="secondary wide" id="mord-forget">Remove from this list</button><button class="text-btn" id="mord-back">Back</button>`);
 ui.on('mord-back',back);
 ui.on('mord-forget',()=>ui.run(async e=>{await untrack(own(),y=>y.id===x.id);ui.same(e);return home(e);}));
 ui.on('mord-again',()=>ui.run(async e=>{
  await service();ui.same(e);const out=await post(e,unhex(x.record),{id:x.id,op:x.op,number:x.number,lot:x.lot}).catch(async error=>{if(error.status===400){ui.same(e);return {refused:error.message};}throw error;});
  return home(e,out.refused?what(x)+' was refused: '+out.refused:onItsWay(x));}));}

// ---- The 2023 list, checked by itself ----
// The first time the main screen opens for an address, the wallet looks through the list for its own coins without
// being asked: in the worker, and no request names a Mordinal or an address of this wallet. The result is kept
// (FOUND_KEY) and the list never changes, so it is done once. It does not hold the screen: rows and buttons work
// meanwhile, and the screen is drawn again when it is done, if it is still the one that is open.
let auto=null;const autoFailed=new Map();
const AUTO_FAILED='The list of 2023 could not be checked just now.';
const autoSay=text=>{const p=ui.$('#mord-auto');if(p)p.textContent=text;};
const autoCan=me=>auto===me||!auto&&Boolean(ui.account()?.xmrSeed)&&Date.now()-(autoFailed.get(me)||0)>60000;
// The main screen is the one that is open (a closed window keeps its last content).
const homeOpen=()=>Boolean(ui.$('#mord-home'))&&Boolean(ui.$('#modal')?.open);
// Draws the main screen again when it is still open; while the wallet is busy with something else it waits its turn.
function autoRedraw(tries=0){
 if(!homeOpen())return;let ran=false;
 Promise.resolve(ui.run(x=>{ran=true;return home(x);})).then(()=>{if(!ran&&tries<40)setTimeout(()=>autoRedraw(tries+1),1500);},()=>{});}
function autoFind(e,me){
 if(auto)return;auto=me;
 (async()=>{
  // Another drawing of the screen may have started this after the result was kept.
  const had=await saved(FOUND_KEY,me);if(had&&had.checked===info?.count)return;
  const s=await keys(e,()=>{}),found=[];if(canonical(s.address,CONFIG.network)!==me)throw Error('Another account is open.');
  const v=await readList(e,async entries=>{const r=await s.client.call('find',{owners:entries,accounts:2,indices:SUBADDRESSES},180000);found.push(...r.found);},autoSay);
  await save(FOUND_KEY,me,{found,checked:v.count,at:Date.now()});})()
 .then(()=>{auto=null;autoFailed.delete(me);autoSay('');autoRedraw();afterFind();},
  error=>{auto=null;
   // A locked or changed wallet is no failed check: the next opening starts it again.
   if(/Wallet changed or locked|Wallet locked|Wallet worker closed/.test(String(error?.message)))return;
   // Should the screen not draw again (the service does not answer), it at least stops saying it is looking.
   autoFailed.set(me,Date.now());ui.$('#mord-looking')?.remove();autoSay(AUTO_FAILED);autoRedraw();afterFind();});}

// ---- Minted XMR721 NFTs of this address ----
// Listed as the service states them for the address. They are sold, sent and burned on their page of xmr20.org, where
// this wallet approves each record; a row opens that page.
const NFT_SITE='https://xmr20.org/mordinals/';
const nftsOf=mine=>(Array.isArray(mine?.nfts)?mine.nfts:[]).filter(x=>x&&typeof x==='object'&&/^[0-9a-f]{64}$/.test(x.id)&&!x.burned).slice(0,200);
const nftName=x=>typeof x.name==='string'&&x.name.trim()?x.name.trim().slice(0,80):'NFT '+x.id.slice(0,8);
const nftPrice=x=>x.lot&&/^[0-9]{1,20}$/.test(String(x.lot.price))?formatXmr(x.lot.price)+' XMR':'';
const nftRow=(x,i)=>`<button class="asset mord-row" id="mord-nft-${i}">${i<30&&x.type>=1&&x.type<=4?`<span class="mord-thumb" data-nft="${i}"></span>`:''}<span class="asset-info"><strong>${ui.esc(nftName(x))}</strong><small>${ui.esc(x.lot?'For sale':typeof x.collectionName==='string'&&x.collectionName.trim()?x.collectionName.trim().slice(0,60):'XMR721 NFT')}</small></span><span class="asset-value">${ui.esc(nftPrice(x))}</span></button>`;
function openNft(id){
 const at='#/nft/'+id;
 // On the Mordinals pages of the site itself the page goes there; anywhere else a tab opens.
 if(!globalThis.chrome?.runtime?.id&&/^\/mordinals\/?$/.test(globalThis.location?.pathname||'')){location.hash=at;ui.$('#close')?.click();return;}
 globalThis.open(NFT_SITE+at,'_blank','noopener');}
// At most four requests at a time (with the Mordinals' pictures), and a picture read once is kept while the wallet is open.
const nftPictures=new Map();
function nftPictureOf(x){
 if(!nftPictures.has(x.id)){if(nftPictures.size>=60)nftPictures.delete(nftPictures.keys().next().value);
  const p=lane(()=>nftPicture(CONFIG.endpoint,x));p.catch(()=>{if(nftPictures.get(x.id)===p)nftPictures.delete(x.id);});nftPictures.set(x.id,p);}
 return nftPictures.get(x.id);}
function paintNfts(nfts){
 for(const el of ui.$('#modal')?.querySelectorAll('[data-nft]')||[]){const x=nfts[Number(el.dataset.nft)];
  nftPictureOf(x).then(url=>{if(!el.isConnected)return;if(!url){el.remove();return;}const img=new Image();img.alt=nftName(x);img.src=url;el.replaceChildren(img);},()=>{if(el.isConnected)el.remove();});}}

// ---- Find ----
// The list is checked inside the worker, so no request names a Mordinal or an address of this wallet.
async function find(e){
 const me=own(),s=await keys(e),found=[];
 const v=await readList(e,async entries=>{const r=await s.client.call('find',{owners:entries,accounts:2,indices:SUBADDRESSES},180000);found.push(...r.found);});
 await save(FOUND_KEY,me,{found,checked:v.count,at:Date.now()});ui.same(e);
 return home(e,found.length?`Checked all ${count(v.count)} Mordinals: ${count(found.length)} held by this wallet.`
  :`Checked all ${count(v.count)} Mordinals: none are held by this wallet.`);}

// Claims by signature end at the ledger's records end (burnFrom + 720, or burn.recordsEnd if the service states an
// earlier one); from 20 blocks before the last block that counts, this wallet no longer offers one. Claiming then
// means burning, which this wallet cannot do.
const claimsClosed=()=>{if(!info||!Number.isInteger(info.burnFrom))return false;const end=Math.min(info.burnFrom+720,Number.isInteger(info.burn?.recordsEnd)?info.burn.recordsEnd:Infinity);return info.height+20>end-1;};
// Mordinals owned by coin (XMR721 RULES.md section 14): the same test as the website wallet, on the service info read here.
const COIN_PIN={"from":3821051,"left":[]};
const COIN_PIN_LEFT=new Set(COIN_PIN.left);
const ownedByCoin=n=>info?.coinsFrom===COIN_PIN.from&&Number.isInteger(info?.height)&&info.height>=COIN_PIN.from&&!COIN_PIN_LEFT.has(n);
const coinWords=t=>t.replace('{from}',count(COIN_PIN.from));
function heldByCoin(f){
 const n=f.number;if(!Number.isSafeInteger(n)||n<0)return back();
 ui.show('Mordinal #'+count(n),'<div class="notice" id="mord-coin-note">'+ui.esc(coinWords("Since block {from} a Mordinal of 2023 belongs to the coin that holds it. No signature claims it, so there is nothing to confirm."))+'</div>'
  +'<p class="subtle" id="mord-coin-how">'+ui.esc("To send or sell it, open its page on xmr20.org. For now that page does it with the website wallet, not this extension: choose Import Monero wallet at the top right and enter this account’s Monero recovery phrase. While this account still holds the coin, the page shows Send and List for sale.")+'</p>'
  +'<div class="notice" id="mord-coin-warn">'+ui.esc("As long as this account holds that coin, do not send XMR from it: an ordinary payment can spend the coin, and the Mordinal is then stuck for good.")+'</div>'
  +'<button class="primary wide" id="mord-page">Open its page</button><button class="text-btn" id="mord-back">Back</button>');
 ui.on('mord-back',back);
 // From the extension the page always opens in a new tab.
 ui.on('mord-page',()=>{globalThis.open(NFT_SITE+'#/mordinal/'+n,'_blank','noopener');});}
function burnNote(f){
 if(ownedByCoin(f.number))return heldByCoin(f);
 ui.show('Claim Mordinal #'+count(f.number),`<div class="notice" id="mord-burn-note">${ui.esc("This wallet cannot confirm a Mordinal of 2023 is yours yet. On xmr20.org/mordinals, choose “Import Monero wallet” at the top right and enter this account’s recovery phrase: the website wallet finds this Mordinal and confirms it with one signature. Nothing is burned.")}</div><button class="text-btn" id="mord-back">Back</button>`);
 ui.on('mord-back',back);}

// ---- Claim ----
function claim(f){
 if(ownedByCoin(f.number))return heldByCoin(f);
 const me=own();
 ui.show('Claim Mordinal #'+count(f.number),(listTable?`<div class="mord-picture mord-none" id="mord-claim-picture"><button class="text-btn" id="mord-show" data-keep>Show picture</button><span>Asking for the picture tells the Mordinals service which Mordinal this wallet looks at.</span></div>`:'')
  +line('Held by',f.account||f.index?`Subaddress ${f.account}/${f.index}`:'Main address')+line('Will belong to',ui.short(me))
  +`<div class="notice">Claiming records this Mordinal under this wallet’s Monero address. From then on it moves by signed message, and the address is public as its owner. No XMR moves and the coin that holds it is not spent.</div>`
  +`<p class="subtle">${SIGN_NOTE}</p>`+actions('mord-claim','Claim'));
 ui.on('mord-back',back);
 ui.on('mord-show',()=>{const el=ui.$('#mord-claim-picture');revealed.add(f.number);el.textContent='';el.dataset.mord=String(f.number);el.classList.remove('mord-none');paint();});
 ui.on('mord-claim',()=>ui.run(async e=>{
  await service();ui.same(e);if(ownedByCoin(f.number))throw Error(coinWords("Since block {from} a Mordinal of 2023 belongs to the coin that holds it, so no signature claims it. Nothing was signed."));if(claimsClosed())throw Error("This wallet cannot confirm a Mordinal of 2023 yet. Import this account’s recovery phrase in the website wallet on xmr20.org/mordinals. Nothing was signed.");if(!canSend())throw Error(READ_ONLY);
  const s=await keys(e),bodyBytes=encodeBody(OP.claim,{reg:f.registrationTx,ownerTx:f.ownerTx,to:me,proof:PROOF.outputKey},CONFIG.network);progress('Signing the claim…');
  const sig=await s.client.call('claimSign',{domain:CONFIG.domain,body:hex(bodyBytes),outputKey:f.ownerOutputKey,txPubKey:f.txPubKey,account:f.account,index:f.index},30000);ui.same(e);
  const c=unhex(sig.c),r=unhex(sig.r);
  if(!verifyOutputKeySignature(claimKeyHash(CONFIG.domain,bodyBytes),f.ownerOutputKey,c,r))throw Error('The claim signature did not verify. Nothing was sent.');
  const x={op:OP.claim,number:f.number},out=await post(e,concat(bodyBytes,c,r),{bodyBytes,...x});
  return home(e,out.state==='done'?'':onItsWay(x));}));}

// ---- One Mordinal of this wallet ----
function detail(m,height){
 const t=m.terms,r=t&&running(t,height);let body=large(m.number)+line('Inscription',ui.short(m.reg))+line('Owner','This wallet');
 if(!t){body+=`<button class="primary wide" id="mord-send">Send</button><button class="secondary wide" id="mord-sell">List</button><button class="text-btn" id="mord-back">Back</button>`;}
 else{const s=splitOf(t.price);
  body+=line('For sale',formatXmr(t.price)+' XMR')+line('You receive (after 5% protocol fee)',formatXmr(s.seller)+' XMR')+line('Sale ends',saleEnds(t.until-height));
  if(r)body+=`<div class="notice">A buyer reserved it until block ${count(heldUntil(r))}. It cannot be stopped while it is reserved.</div><button class="text-btn" id="mord-back">Back</button>`;
  else body+=(t.until<height?`<div class="notice">This listing ended. Stop selling to send it or list it again.</div>`:'')+`<button class="primary wide" id="mord-stop">Stop selling</button><button class="text-btn" id="mord-back">Back</button>`;}
 ui.show('Mordinal #'+count(m.number),body);paint();ui.on('mord-back',back);
 ui.on('mord-send',()=>send(m,height));ui.on('mord-sell',()=>sell(m,height));ui.on('mord-stop',()=>stop(m,height));}
// The exact text, then one signature. track: {op, number, lot} of the record for the waiting list.
function review({title,lines,text,label,toDetail,done,keep,bodyBytes,ctx,track:x}){
 ui.show(title,lines+`<label>You sign this text</label><div class="address mord-text" id="mord-text">${ui.esc(text)}</div><p class="subtle">${SIGN_NOTE}</p>`+actions('mord-sign',label));
 ui.on('mord-back',toDetail);
 ui.on('mord-sign',()=>ui.run(async e=>{
  await service();ui.same(e);if(!canSend())throw Error(READ_ONLY);
  const record=await sign(e,bodyBytes,text,ctx);if(keep){await keep();ui.same(e);}
  const out=await post(e,record,{bodyBytes,...x});
  return done?done(e,out):home(e,out.state==='done'?'':onItsWay(x));}));}

function send(m,height,value=''){
 const me=own();
 ui.show('Send Mordinal #'+count(m.number),`<label for="mord-to">Monero address of the new owner</label><textarea id="mord-to" rows="3" spellcheck="false" autocomplete="off" placeholder="4… or 8…">${ui.esc(value)}</textarea><p class="subtle">The new owner needs a wallet that can sign messages for this address.</p>`+actions('mord-next','Continue'));
 clearOnInput('mord-to');
 ui.on('mord-back',()=>detail(m,height));
 ui.on('mord-next',()=>ui.run(async()=>{
  const typed=ui.$('#mord-to').value.trim();let to;try{to=canonical(typed,CONFIG.network);}catch{throw Error('Enter a Monero address (it starts with 4 or 8).');}
  if(to===me)throw Error('That is this wallet’s own address.');
  const body={reg:m.reg,seq:m.seq,from:me,to},bodyBytes=encodeBody(OP.move,body,CONFIG.network),ctx={domain:CONFIG.domain,number:m.number};
  review({title:'Send Mordinal #'+count(m.number),lines:line('To',ui.short(to)),text:renderText(OP.move,body,bodyBytes,ctx),label:'Sign and send',bodyBytes,ctx,toDetail:()=>send(m,height,typed),track:{op:OP.move,number:m.number}});}));}

function sell(m,height,value=''){
 const me=own();
 ui.show('List Mordinal #'+count(m.number),`<label for="mord-price">Price in XMR</label><input id="mord-price" inputmode="decimal" autocomplete="off" placeholder="0" value="${ui.esc(value)}"><p class="field-hint" id="mord-split"></p>`+actions('mord-next','Continue'));
 const read=()=>{const p=parseXmr(ui.$('#mord-price').value);if(p<RULES.minPrice)throw Error('The lowest price is '+formatXmr(RULES.minPrice)+' XMR.');return p;};
 const hint=()=>{let text='';try{const s=splitOf(read());text=`You receive ${formatXmr(s.seller)} XMR (after 5% protocol fee)`;}catch{}ui.$('#mord-split').textContent=text;};
 ui.$('#mord-price').oninput=hint;hint();clearOnInput('mord-price');
 ui.on('mord-back',()=>cpSellTo&&cpSellTo===toHome?toHome(''):detail(m,height));
 ui.on('mord-next',()=>ui.run(async()=>{
  const typed=ui.$('#mord-price').value.trim();if(!typed)throw Error('Enter a price in XMR.');
  const price=read(),s=splitOf(price),body={reg:m.reg,seq:m.seq,until:height+LISTING_BLOCKS,price,seller:me},bodyBytes=encodeBody(OP.list,body,CONFIG.network),ctx={domain:CONFIG.domain,number:m.number};
  review({title:'List Mordinal #'+count(m.number),lines:line('Price',formatXmr(price)+' XMR')+line('You receive (after 5% protocol fee)',formatXmr(s.seller)+' XMR')+line('Sale ends',saleEnds(LISTING_BLOCKS)),
   text:renderText(OP.list,body,bodyBytes,ctx),label:'Sign and list',bodyBytes,ctx,toDetail:()=>sell(m,height,typed),track:{op:OP.list,number:m.number}});}));}

function stop(m,height){
 const me=own(),body={lot:m.terms.id,seller:me},bodyBytes=encodeBody(OP.cancel,body,CONFIG.network),ctx={domain:CONFIG.domain,number:m.number};
 review({title:'Stop selling Mordinal #'+count(m.number),lines:line('Listing',formatXmr(m.terms.price)+' XMR'),text:renderText(OP.cancel,body,bodyBytes,ctx),label:'Sign and stop selling',bodyBytes,ctx,toDetail:()=>detail(m,height),
  track:{op:OP.cancel,number:m.number,lot:m.terms.id}});}

// ---- Buy ----
async function market(e){
 const me=own();await service();await loadTable();const v=await api('/listings');ui.same(e);if(!Array.isArray(v.listings))throw Error(BAD_ANSWER);
 const list=v.listings.map(terms).filter(t=>t.seller!==me&&t.until>=info.height),height=info.height;
 const state=t=>{const r=running(t,height);return r?(r.buyer===me?'Reserved by this wallet':'Reserved until block '+count(heldUntil(r))):'Seller '+ui.short(t.seller);};
 ui.show('Buy a Mordinal',(list.length?picturesOffer()+`<div class="section-label"><span>For sale</span><span>${count(list.length)}</span></div>`+list.map(t=>row('mord-lot-'+t.number,'Mordinal #'+count(t.number),state(t),formatXmr(t.price)+' XMR',t.number)).join('')
  :`<div class="empty"><strong>Nothing for sale right now</strong>Listings appear here when owners sell.</div>`)+`<button class="text-btn" id="mord-back">Back</button>`);
 paint();picturesWire(market);ui.on('mord-back',back);
 for(const t of list)ui.on('mord-lot-'+t.number,()=>{const r=running(t,height);if(r&&r.buyer===me)ui.run(x=>pay(x,t.id));else offer(t,height);});}

function offer(t,height){
 const me=own(),r=running(t,height),payBy=Math.min(height+RULES.maxReserve,t.until),s=splitOf(t.price);
 let body=large(t.number)+line('Price',formatXmr(t.price)+' XMR')+line('To the seller',formatXmr(s.seller)+' XMR')+line('Protocol fee 5%',formatXmr(s.fee)+' XMR')+line('Seller',ui.short(t.seller))+line('Listing ends','Block '+count(t.until));
 if(r){ui.show('Mordinal #'+count(t.number),body+`<div class="notice">Another buyer reserved it until block ${count(heldUntil(r))}. Look again after that.</div><button class="text-btn" id="mord-back">Back</button>`);paint();ui.on('mord-back',()=>ui.run(market));return;}
 body+=`<div class="notice">Reserving holds this Mordinal for you until block ${count(payBy)} (about ${Math.max(1,(payBy-height)*2)} minutes), starting when the reservation is in a block. In that time you pay two exact amounts, from this wallet’s XMR or from any other Monero wallet. If you do not pay in time, the reservation ends and nothing is owed.</div>`;
 ui.show('Mordinal #'+count(t.number),body+actions('mord-next','Reserve'));paint();
 ui.on('mord-back',()=>ui.run(market));
 ui.on('mord-next',()=>{
  const b={lot:t.id,payBy,buyer:me,rate:0},bodyBytes=encodeBody(OP.reserve,b,CONFIG.network),ctx={domain:CONFIG.domain,number:t.number,lot:{price:t.price,seller:t.seller},feeAddress:CONFIG.feeAddress};
  review({title:'Reserve Mordinal #'+count(t.number),lines:line('Price',formatXmr(t.price)+' XMR')+line('Pay by','Block '+count(payBy)),text:renderText(OP.reserve,b,bodyBytes,ctx),label:'Sign and reserve',bodyBytes,ctx,
   toDetail:()=>offer(t,height),track:{op:OP.reserve,number:t.number,lot:t.id},done:e=>pay(e,t.id),
    keep:()=>setReserved(me,recordId(CONFIG.domain,bodyBytes),{lot:t.id,number:t.number,seller:t.seller,price:String(t.price),payBy,at:Date.now()})});});}

// A reservation holds nothing until it is in a block, so nothing is paid before that.
function reserving(t,x){
 ui.show('Reserving Mordinal #'+count(t.number),`<span id="mord-wait" hidden></span>`+testNote()+line('Price',formatXmr(t.price)+' XMR')
  +`<div class="notice">Your reservation is on its way to the Monero network. It holds this Mordinal for you once it is in a block, usually within a few minutes. Do not pay before that.</div>`
  +`<p class="busy" id="progress">Waiting for a block…</p><button class="text-btn" id="mord-back">Back</button>`);
 ui.on('mord-back',back);
 watch('mord-wait',4000,async()=>{
  const s=recordState(await api('/status/'+x.id),x.at);if(s==='waiting'||!ui.$('#mord-wait'))return;
  ui.run(e=>s==='done'?pay(e,t.id):home(e));});}

// The purchase of this wallet's reservation: who is paid what, and the ways to pay.
async function pay(e,lotId){
 const me=own();await service();await loadTable();const v=await api('/lot/'+lotId);ui.same(e);if(!v.lot||typeof v.lot!=='object')throw Error(BAD_ANSWER);const t=terms(v.lot),r=t.reservation,height=info.height;
 if(t.id!==lotId)throw Error('The Mordinals service answered with another listing than the one asked for.');
 if(t.status==='sold'){await untrack(me,x=>x.lot===t.id&&x.op===OP.reserve);ui.same(e);return home(e,v.lot.buyer===me?'':'Mordinal #'+count(t.number)+' was sold to another buyer.');}
 if(t.status!=='open'||!r||r.buyer!==me){
  const x=(await sentOf(me)).find(y=>y.op===OP.reserve&&y.lot===t.id);ui.same(e);
  if(x&&recordState(await api('/status/'+x.id).catch(()=>null)||{state:'queued'},x.at)==='waiting'){ui.same(e);return reserving(t,x);}
  return home(e,x?'':'This wallet has no reservation for Mordinal #'+count(t.number)+'.');}
 if(r.rate)throw Error('This reservation was made through a marketplace. Finish it there.');
 const id=recordId(CONFIG.domain,encodeBody(OP.reserve,{lot:t.id,payBy:r.payBy,buyer:me,rate:0},CONFIG.network));
 if(id!==r.record)throw Error('The Mordinals service sent a reservation that does not fit its code.');
 // Pay only what this wallet signed for: the same listing, seller and price that were shown when it reserved.
 const mine=(await reservedOf(me))[id];ui.same(e);
 if(!mine||mine.lot!==t.id||mine.seller!==t.seller||mine.price!==String(t.price)||mine.number!==t.number||mine.payBy!==r.payBy)
  throw Error('This reservation was not made in this wallet on this device, so this wallet does not pay for it. Finish it where it was reserved.');
 await untrack(me,x=>x.id===id);ui.same(e);
 const p={t,r,id,a:amounts({price:t.price,rate:0,code:codeOf(id)}),height,late:height>r.payBy},paid=(await paidOf(me))[id]||await revive(e,me,id);ui.same(e);
 return paid?paidScreen(p,paid):choose(p);}

function choose(p){
 const {t,r,a,height,late}=p,here=Boolean(ui.payXmr)&&!late&&r.payBy-height>=PAY_MARGIN;
 const note=late?`This reservation ran out at block ${count(r.payBy)}. Do not pay now. If you already paid in time from another wallet, you can still finish there.`
  :here?`Pay both exact amounts by block ${count(r.payBy)}. This wallet can pay them in one Monero transaction from its XMR. It adds the Monero network fee and shows it before you approve.`
  :ui.payXmr?`Fewer than ${PAY_MARGIN} blocks are left, too few to pay safely from this wallet. A payment that reaches a block after block ${count(r.payBy)} can be lost.`
  :`Pay both exact amounts by block ${count(r.payBy)} from any Monero wallet.`;
 ui.show('Pay for Mordinal #'+count(t.number),large(t.number)+line('Seller',ui.short(t.seller))+line('To the seller',formatXmr(a.seller)+' XMR')+line('Protocol fee 5%',formatXmr(a.protocol)+' XMR')+line('Together',formatXmr(a.seller+a.protocol)+' XMR')
  +line('Pay by','Block '+count(r.payBy))+line('Now','Block '+count(height))+`<div class="notice">${note}</div><p class="busy" id="progress"></p>`
  +(here?`<button class="primary wide" id="mord-pay-here">Pay from this wallet</button><button class="secondary wide" id="mord-pay-other">Pay from another wallet</button>`:`<button class="primary wide" id="mord-pay-other">${late?'I paid from another wallet':'Pay from another wallet'}</button>`)
  +`<button class="text-btn" id="mord-back">Back</button>`);
 paint();ui.on('mord-back',back);ui.on('mord-pay-other',()=>manual(p));
 ui.on('mord-pay-here',()=>ui.run(async e=>{
  progress('Opening the Monero wallet and checking its balance…');
  const want=[{address:t.seller,amountRaw:String(a.seller)},{address:CONFIG.feeAddress,amountRaw:String(a.protocol)}];let v;
  try{v=await ui.payXmr.prepare(want);}
  catch(error){if(error.code==='xmr-insufficient-unlocked')throw Error(`Not enough unlocked XMR in this wallet for ${formatXmr(a.seller+a.protocol)} XMR plus the network fee. Nothing was sent. Receive XMR first, or pay from another wallet.`);throw error;}
  ui.same(e);
  const fits=v&&typeof v.id==='string'&&/^[0-9a-f]{64}$/.test(v.hash)&&/^[1-9][0-9]{0,15}$/.test(v.feeRaw)&&Array.isArray(v.keys)&&v.keys.length>=1&&v.keys.length<=RULES.maxKeys&&v.keys.every(k=>/^[0-9a-f]{64}$/.test(k))
   &&Number.isSafeInteger(v.chainHeight)&&Array.isArray(v.destinations)&&v.destinations.length===2&&want.every((w,i)=>v.destinations[i]?.address===w.address&&v.destinations[i]?.amountRaw===w.amountRaw);
  if(!fits)throw Error('The Monero wallet prepared something else than this purchase. Nothing was sent.');
  // The Monero node's own newest block decides whether there is still time, not only the Mordinals service.
  if(v.chainHeight>r.payBy-PAY_MARGIN)throw Error(`The Monero network is at block ${count(v.chainHeight)}, too close to the end of this reservation at block ${count(r.payBy)}. Nothing was sent.`);
  approve(p,v);}));}

// The prepared Monero transaction, with its exact network fee, before it is sent.
function approve(p,v){
 const {t,r,a,id}=p,fee=BigInt(v.feeRaw),total=a.seller+a.protocol+fee;
 ui.show('Pay for Mordinal #'+count(t.number),line('Seller',ui.short(t.seller))+line('To the seller',formatXmr(a.seller)+' XMR')+line('Protocol fee 5%',formatXmr(a.protocol)+' XMR')+line('Monero network fee',formatXmr(fee)+' XMR')+line('Total from this wallet',formatXmr(total)+' XMR')
  +`<div class="notice">This sends XMR from this wallet in one Monero transaction and cannot be undone. This wallet pays the network fee shown above. Then the purchase record, which names this payment and its amounts publicly, goes to the Mordinals relay. The payment’s transaction key stays in this wallet.</div>`
  +actions('mord-pay-now','Pay '+formatXmr(total)+' XMR'));
 ui.on('mord-back',()=>choose(p));
 ui.on('mord-pay-now',()=>ui.run(async e=>{
  const me=own();
  if((await paidOf(me))[id]||await revive(e,me,id)){ui.same(e);return pay(e,t.id);}
  if(Date.now()>v.expires-5000)throw Error('This review ran out. Go back and start the payment again. Nothing was sent.');
  // The payment is written down before anything else, so the purchase can always be finished and is never paid twice,
  // also not from a second window of this wallet.
  const entry={lot:t.id,number:t.number,txid:v.hash,keys:v.keys,state:'saved',at:Date.now()};
  await setPaid(me,id,entry);
  try{
   ui.same(e);await service();const now=terms((await api('/lot/'+t.id)).lot);ui.same(e);
   if(now.id!==t.id||now.status!=='open'||now.reservation?.record!==id||Math.max(info.height,v.chainHeight)>r.payBy-PAY_MARGIN+1)throw Error('The reservation changed or is about to run out. Nothing was sent.');
   if((await paidOf(me))[id]?.txid!==entry.txid)throw Error('Another window of this wallet is paying for this purchase. Nothing was sent from this one.');
   ui.same(e);}
  catch(error){if((await paidOf(me))[id]?.txid===entry.txid)await setPaid(me,id,null);throw error;}
  progress('Sending the payment…');
  try{await ui.payXmr.relay(v);}
  catch(error){
   // These three answers mean the Monero wallet never took the payment up.
   if(error.code==='xmr-not-submitted'||/^The Monero wallet was closed before approval/.test(error.message)||error.message==='Wallet is busy syncing.'){await setPaid(me,id,null);throw Error('The payment was not sent. Go back and start it again.');}
   entry.state='unknown';await setPaid(me,id,entry);ui.same(e);return paidScreen(p,entry,'');}
  entry.state='sent';await setPaid(me,id,entry);
  try{ui.same(e);return await finish(e,p,entry);}catch(error){try{ui.same(e);}catch{return;}paidScreen(p,entry,error.message);}}));}

// The purchase record for these payments: {txid, keys}. For each payee it carries a proof made here from the
// transaction key, which is not part of the record. The transactions come from the service; one that does not fit
// the key gives an error, not a proof.
async function buyBody(e,p,payments){
 const {t,a}=p,got=[];
 for(const q of payments){
  const v=await api('/tx/'+q.txid);ui.same(e);
  if(v.payment?.txid!==q.txid||!v.payment.tx||typeof v.payment.tx!=='object')throw Error(BAD_ANSWER);
  got.push({txid:q.txid,tx:v.payment.tx,txKey:q.keys.join('')});}
 let proofs;
 try{proofs=provePayments({lines:[{to:t.seller,amount:a.seller,what:'seller'},{to:CONFIG.feeAddress,amount:a.protocol,what:'protocol fee'}],payments:got,domain:CONFIG.domain,lot:t.id,network:CONFIG.network});}
 catch(error){throw error instanceof TypeError?Error(BAD_ANSWER):error;}
 return encodeBody(OP.buy,{lot:t.id,payments:proofs},CONFIG.network);}

// Hand over the purchase record for a payment this wallet sent. The Monero node needs a moment to see a new payment.
// Two proofs of one payment are never the same bytes, so the record is built once and kept: sending it again sends
// the same record. A record the relay refuses is dropped and built anew the next time.
async function finish(e,p,entry,tries=12){
 const me=own(),{t,id}=p,x={op:OP.buy,number:t.number,lot:t.id};
 for(let i=0;;i++){
  try{
   if(!entry.record){progress('Preparing the purchase record…');entry.record=hex(await buyBody(e,p,[{txid:entry.txid,keys:entry.keys}]));await setPaid(me,id,entry);ui.same(e);}
   const bodyBytes=unhex(entry.record),out=await post(e,bodyBytes,{bodyBytes,...x});entry.state='recorded';await setPaid(me,id,entry);ui.same(e);
   return home(e,out.state==='done'?'':'Paid. Your purchase of Mordinal #'+count(t.number)+' is waiting for a block. It becomes yours then.');}
  catch(error){
   const unseen=NOT_SEEN.test(error.message);
   if(entry.record&&error.refused&&!unseen){delete entry.record;if(entry.state==='recorded')entry.state='sent';await setPaid(me,id,entry);}
   if(i>=tries||!unseen)throw error;
   progress('Waiting for the Monero node to see the payment…');await sleep(2500);ui.same(e);}}}

function paidScreen(p,entry,message='',gone=false){
 const {t,a,id}=p,unsure=entry.state==='unknown'||entry.state==='saved';
 ui.show('Pay for Mordinal #'+count(t.number),line('Payment',ui.short(entry.txid))+line('To the seller',formatXmr(a.seller)+' XMR')+line('Protocol fee 5%',formatXmr(a.protocol)+' XMR')
  +`<div class="notice" id="mord-paid">${gone?'The Monero node has not seen this payment, so it most likely never left this wallet. Look at this wallet’s Monero screen. Only if the payment is not listed there, start the payment again.'
   :unsure?'This wallet could not confirm that the payment reached the Monero network. Check it on this wallet’s Monero screen first. Do not pay again from another wallet.'
   :entry.state==='recorded'?'This wallet paid for this purchase and handed over the purchase record. It is waiting for a block.'
   :'This wallet paid for this purchase. Finishing hands over the purchase record. The Mordinal becomes yours when the payment and the record are in a block.'}</div>`
  +`<div><button class="text-btn" id="mord-copy-txid" data-keep>Copy transaction ID</button></div><p class="busy" id="progress"></p><button class="primary wide" id="mord-finish">${entry.state==='recorded'?'Send the record again':'Finish purchase'}</button>`
  +(gone?`<button class="secondary wide" id="mord-restart">Start the payment again</button>`:'')+`<button class="text-btn" id="mord-back">Back</button>`);
 if(message&&ui.$('#error'))ui.$('#error').textContent=message;
 ui.on('mord-copy-txid',()=>copy(entry.txid,'Transaction ID'));ui.on('mord-back',back);
 ui.on('mord-restart',()=>ui.run(async e=>{await setAside(own(),id,entry);ui.same(e);return pay(e,t.id);}));
 ui.on('mord-finish',()=>ui.run(async e=>{
  await service();ui.same(e);const old=unsure&&Date.now()-entry.at>NOT_SENT_AFTER;
  try{return await finish(e,p,entry,old?0:12);}
  catch(error){if(!old||!NOT_SEEN.test(error.message))throw error;ui.same(e);return paidScreen(p,entry,'',true);}}));}

// Paid from another Monero wallet: the two exact payments, then the purchase record from the pasted payment details.
function manual(p,typed=[{txid:'',key:''}]){
 const {t,r,a,height,late}=p;
 const box=(n,label,amount,address)=>`<div class="section-label"><span>Payment ${n} of 2 · ${label}</span></div><label>Exact amount</label><div class="address" id="mord-amount-${n}">${formatXmr(amount)}</div><button class="text-btn" id="mord-copy-amount-${n}" data-keep>Copy amount</button>`
  +`<label>Monero address</label><div class="address" id="mord-address-${n}">${ui.esc(address)}</div><button class="text-btn" id="mord-copy-address-${n}" data-keep>Copy address</button>`;
 const field=(q,i)=>`<label for="mord-txid-${i}">Transaction ID${typed.length>1?' '+(i+1):''}</label><input id="mord-txid-${i}" spellcheck="false" autocomplete="off" value="${ui.esc(q.txid)}"><label for="mord-key-${i}">Transaction key${typed.length>1?' '+(i+1):''}</label><input id="mord-key-${i}" spellcheck="false" autocomplete="off" value="${ui.esc(q.key)}">`;
 ui.show('Pay for Mordinal #'+count(t.number),
  (late?`<div class="notice">This reservation ran out at block ${count(r.payBy)}. Do not pay now. If you already paid in time, you can still finish.</div>`
   :`<div class="notice">Pay both exact amounts by block ${count(r.payBy)} (now block ${count(height)}) from any Monero wallet. That wallet adds its own network fee. A different amount does not count.</div>`)
  +box(1,'to the seller',a.seller,t.seller)+box(2,'protocol fee',a.protocol,CONFIG.feeAddress)
  +`<div class="section-label"><span>After paying</span></div><p class="subtle">Paste each payment’s transaction ID and transaction key from the wallet that paid. One transaction can make both payments. The purchase record names these payments and their amounts publicly. The transaction key is used here to make the proof in that record; it is not sent or saved.</p>`
  +typed.map(field).join('')+(typed.length<RULES.maxPayments?`<div><button class="text-btn" id="mord-more" data-keep>Add another transaction</button></div>`:'')
  +actions('mord-finish','Finish purchase'));
 const values=()=>typed.map((q,i)=>({txid:ui.$('#mord-txid-'+i).value.trim().toLowerCase(),key:ui.$('#mord-key-'+i).value.trim().toLowerCase()}));
 for(const n of [1,2]){ui.on('mord-copy-amount-'+n,()=>copy(ui.$('#mord-amount-'+n).textContent,'Amount'));ui.on('mord-copy-address-'+n,()=>copy(ui.$('#mord-address-'+n).textContent,'Address'));}
 clearOnInput(...typed.flatMap((q,i)=>['mord-txid-'+i,'mord-key-'+i]));
 ui.on('mord-more',()=>manual(p,[...values(),{txid:'',key:''}]));
 ui.on('mord-back',()=>choose(p));
 ui.on('mord-finish',()=>ui.run(async e=>{
  const payments=values().filter(q=>q.txid||q.key).map(q=>{
   if(!/^[0-9a-f]{64}$/.test(q.txid))throw Error('A transaction ID is 64 hexadecimal characters.');parseTxKey(q.key);return {txid:q.txid,keys:q.key.match(/.{64}/g)};});
  if(!payments.length)throw Error('Paste the transaction ID and transaction key of your payment.');
  if(new Set(payments.map(q=>q.txid)).size!==payments.length)throw Error('The same transaction ID is given twice.');
  await service();ui.same(e);progress('Preparing the purchase record…');let bodyBytes;
  try{bodyBytes=await buyBody(e,p,payments);}
  catch(error){throw error.status===404&&NOT_SEEN.test(error.message)?Error('The Monero node has not seen this payment yet. Wait a few seconds and try again.'):error;}
  const out=await post(e,bodyBytes,{bodyBytes,op:OP.buy,number:t.number,lot:t.id});
  return home(e,out.state==='done'?'':out.state==='held'?'Your purchase of Mordinal #'+count(t.number)+' waits for the payment to reach a block. It becomes yours then.':'Your purchase of Mordinal #'+count(t.number)+' is waiting for a block. It becomes yours then.');}));}

export function openMordinals(host){
 ui=host;toHome=null;pick=null;if(!CONFIG){ui.toast('Coming soon');return;}
 ui.show('Mordinals','<p class="busy" id="progress">Loading…</p>');ui.run(e=>home(e));}

// ---- The Collectibles page of the wallet's home screen ----
const HELD_KEY='mordinals-held-v1',THUMB_KEY='mordinals-thumbs-v1',THUMB_MAX=49152,THUMBS=160,THUMB_BYTES=1572864,SHOWN=400,SHOWN_BYTES=8388608,SHOWN_ONE=524288,HELD_MAX=400;
let shownBytes=0,toHome=null,pick=null,heldRun=null,heldSyncing='',heldLoaded=false,heldLoading=null,thumbTimer=null;
const held=new Map(),heldTried=new Set(),thumbs=new Map(),tileFailed=new Set(),shown=new Map();
const meOf=host=>{try{const a=host.account();return a?.xmr?canonical(a.xmr,CONFIG.network):null;}catch{return null;}};
const KINDS=['own','nft','found','buying'],THUMB_URL=/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const goodHeld=v=>Boolean(v)&&typeof v==='object'&&Number.isSafeInteger(v.at)&&Number.isSafeInteger(v.count)&&Array.isArray(v.items)&&v.items.length<=HELD_MAX
 &&v.items.every(x=>x&&KINDS.includes(x.k)&&(x.k==='nft'?/^[0-9a-f]{64}$/.test(x.id)&&typeof x.name==='string':Number.isSafeInteger(x.n)&&x.n>=0)&&typeof x.sub==='string'&&typeof (x.price??'')==='string');
// The main screen's lists, as tiles: what this address holds, in the main screen's order.
function heldOf({yours,nfts,found,buying,lost,apart,checked,checking,failed,state,buyState,busy}){
 const items=[];
 for(const m of yours){const s=state(m);items.push({k:'own',n:m.number,reg:m.reg,sub:s==='Tap to send or sell'?'Mordinals':s==='For sale'?'For sale':s,price:m.terms&&s==='For sale'?formatXmr(m.terms.price)+' XMR':''});}
 for(const x of nfts)items.push({k:'nft',id:x.id,name:nftName(x),...nftFacts(x),sub:x.lot?'For sale':x.waiting?'Waiting for a block':typeof x.collectionName==='string'&&x.collectionName.trim()?x.collectionName.trim().slice(0,60):'XMR721 NFT',price:nftPrice(x),
  pic:x.type>=1&&x.type<=4&&/^[0-9a-f]{64}$/.test(x.sha256||'')&&Number.isSafeInteger(x.size)&&x.size>0?{id:x.id,sha256:x.sha256,size:x.size,type:x.type}:null});
 for(const f of found)items.push({k:'found',n:f.number,sub:busy.has(f.number)?'Claim waiting for a block':ownedByCoin(f.number)?'Held by its coin':claimsClosed()?'Confirm it on xmr20.org':'Tap to claim'});
 for(const t of buying)items.push({k:'buying',n:t.number,sub:buyState(t),price:formatXmr(t.price)+' XMR'});
 return {at:Date.now(),count:info.count,items:items.slice(0,HELD_MAX),waiting:lost.length+apart.length,checked,checking:Boolean(checking),failed:Boolean(failed)};}
function keepHeld(me,h){held.set(me,h);void save(HELD_KEY,me,h).catch(()=>{});}
function loadHeld(host){
 heldLoading??=(async()=>{
  let all=null,th=null;try{[all,th]=await Promise.all([host.store.get(HELD_KEY),host.store.get(THUMB_KEY)]);}catch{}
  if(all&&typeof all==='object'&&!Array.isArray(all))for(const [k,v] of Object.entries(all))if(goodHeld(v)&&!held.has(k))held.set(k,v);
  let bytes=0;if(th&&typeof th==='object'&&!Array.isArray(th))for(const [k,v] of Object.entries(th))if(thumbs.size<THUMBS&&typeof v==='string'&&(bytes+=v.length)<=THUMB_BYTES&&/^(m\d{1,9}|n[0-9a-f]{64})$/.test(k)&&typeof v==='string'&&v.length<=THUMB_MAX&&THUMB_URL.test(v))thumbs.set(k,v);
  heldLoaded=true;host.repaint?.();})();
 return heldLoading;}
function keepThumb(host,key,url){
 if(typeof url!=='string'||url.length>THUMB_MAX||!THUMB_URL.test(url)||thumbs.get(key)===url)return;
 thumbs.delete(key);thumbs.set(key,url);let bytes=0;for(const v of thumbs.values())bytes+=v.length;
 while(thumbs.size>THUMBS||bytes>THUMB_BYTES){const [k,v]=thumbs.entries().next().value;thumbs.delete(k);bytes-=v.length;}
 clearTimeout(thumbTimer);thumbTimer=setTimeout(()=>{void Promise.resolve(host.store.set(THUMB_KEY,Object.fromEntries(thumbs))).catch(()=>{});},1500);}
const thumbKey=x=>x.k==='nft'?'n'+x.id:'m'+x.n;
const tileName=x=>x.k==='nft'?x.name:'Mordinal #'+count(x.n);
function tile(host,x,i){
 const t=x.k==='found'?null:thumbs.get(thumbKey(x))||shown.get(thumbKey(x)),word=x.k==='nft'?'NFT':'#'+count(x.n);
 const pic=x.k==='found'||x.k==='nft'&&!x.pic?`<span class="collect-pic collect-none"><span>${host.esc(word)}</span></span>`
  :t?`<span class="collect-pic"><img alt="" src="${t}"></span>`:`<span class="collect-pic" data-collect="${i}"></span>`;
 return `<button class="collect-tile" id="collect-${i}">${pic}<span class="collect-name">${host.esc(tileName(x))}</span><span class="collect-sub">${host.esc(x.price?x.sub+' · '+x.price:x.sub)}</span></button>`;}
// The page, drawn at once from what is kept. Nothing here waits for the service.
export function collectiblesPage(host){
 if(!CONFIG)return '<div id="collectibles-page"><div class="empty"><strong>No collectibles yet</strong>Mordinals and NFTs are not available in this build.</div></div>';
 if(!heldLoaded)void loadHeld(host);
 const me=meOf(host),h=me?held.get(me):null,syncing=Boolean(me)&&heldSyncing===me,looking=Boolean(h?.checking)&&auto===me;let body='';
 if(!me)body='<div class="empty"><strong>No collectibles yet</strong>Mordinals and NFTs belong to a Monero address. Add a Monero account to see them here.</div>';
 else if(!h)body=heldLoaded&&!syncing&&heldTried.has(me)?'<div class="empty" id="collect-failed"><strong>Collectibles could not be read just now</strong>Press refresh to try again.</div>'
  :'<div class="empty" id="collect-first"><strong>Checking your collectibles…</strong>This is done once. After that they show here straight away.</div>';
 else{
  if(h.items.length)body+=`<div class="collect-grid">${h.items.map((x,i)=>tile(host,x,i)).join('')}</div>`;
  else body+=looking?`<div class="empty"><strong>Looking for your Mordinals…</strong>This wallet is checked against all ${count(h.count)} Mordinals of 2023, on this device. It takes a few seconds, once.</div>`
   :'<div class="empty"><strong>No Mordinals or NFTs yet</strong>What you buy or receive shows up here by itself.</div>';
  if(h.items.length&&looking)body+='<p class="collect-note">Looking for 2023 Mordinals in this wallet…</p>';
  if(h.failed)body+=`<p class="collect-note">${host.esc(AUTO_FAILED)}</p>`;
  if(h.waiting>0)body+=`<button class="collect-waiting" id="collect-waiting"><span>${count(h.waiting)} ${h.waiting===1?'record is':'records are'} waiting for a block</span><span aria-hidden="true">›</span></button>`;}
 const at=h?new Date(h.at):null,today=at&&at.toDateString()===new Date().toDateString();
 const status=syncing?'Checking for new activity…':at?'Updated '+(today?'':at.toLocaleDateString([],{month:'short',day:'numeric'})+', ')+at.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'';
 return `<div id="collectibles-page">${body}${status?`<p class="collect-status" role="status">${host.esc(status)}</p>`:''}</div>`;}
// After the page is drawn: its taps, and the pictures not kept yet.
export function bindCollectibles(host){
 if(!CONFIG||!host.$('#collectibles-page'))return;
 const me=meOf(host),h=me?held.get(me):null;
 // An address this window has nothing kept for is read once by itself (a new account, or the first time), and one kept
 // while its 2023 check had not finished.
 if(me&&heldLoaded&&(!h||h.checking&&auto!==me)&&!heldTried.has(me)&&heldSyncing!==me)void syncCollectibles(host).catch(()=>{});
 if(!h)return;
 h.items.forEach((x,i)=>{const el=host.$('#collect-'+i);if(el)el.onclick=()=>openCollectible(host,x);});
 host.on('collect-buy',()=>openMordinalMarket(host));
 host.on('collect-waiting',()=>openMordinals(host));
 void paintTiles(host,h);}
async function paintTiles(host,h){
 if(!listTable&&h.items.some(x=>x.k==='own'||x.k==='buying'))try{listTable=unpackTable(await host.store.get(LIST_KEY),CONFIG.owners,h.count);}catch{listTable=null;}
 for(const el of host.$('#collectibles-page')?.querySelectorAll('[data-collect]')||[]){
  const x=h.items[Number(el.dataset.collect)];if(!x)continue;
  const none=()=>{if(!el.isConnected)return;el.classList.add('collect-none');el.innerHTML='<span>'+host.esc(x.k==='nft'?'NFT':'#'+count(x.n))+'</span>';};
  // A picture that could not be read is asked for again at the next sync, not at every redraw.
  if(tileFailed.has(thumbKey(x))){none();continue;}
  const got=x.k==='nft'?nftPictureOf(x.pic).then(url=>url?{url}:null):listTable?picture(x.n):Promise.resolve(null);
  got.then(p=>{if(!el.isConnected)return;if(!p||p.sensitive&&!revealed.has(x.n))return none();
   const img=new Image();img.alt='';img.src=p.url;el.replaceChildren(img);
   // Drawn at once on every redraw of this window (up to 8 MB of pictures of up to 512 KB); small ones are kept on the
   // device for the next.
   if(!p.sensitive){const k=thumbKey(x);if(p.url.length<=SHOWN_ONE&&!shown.has(k)){shown.set(k,p.url);shownBytes+=p.url.length;
     while(shown.size>SHOWN||shownBytes>SHOWN_BYTES){const [o,v]=shown.entries().next().value;shown.delete(o);shownBytes-=v.length;}}keepThumb(host,k,p.url);}},()=>{tileFailed.add(thumbKey(x));none();});}}
// The wallet's sync: the main screen's data for the account in use, without drawing it. One at a time per address.
export function syncCollectibles(host){
 if(!CONFIG)return Promise.resolve(null);
 const me=meOf(host);if(!me)return Promise.resolve(null);
 if(heldRun&&heldSyncing===me)return heldRun;
 // While a Mordinals screen is at work (signing, sending) the page is not read: both save the same lists.
 if(host.busy?.())return Promise.resolve(null);
 ui=host;heldTried.add(me);heldSyncing=me;const e=host.epoch();host.repaint?.();
 const run=heldRun=(async()=>{
  if(!heldLoaded)await loadHeld(host);
  const h=await home(e,'',true);tileFailed.clear();
  // The checked list of 2023 is what lets a picture be shown; the wallet comes with it (read on this device).
  if(!listTable&&h?.items.some(x=>x.k==='own'||x.k==='buying')){await loadTable();if(!listTable&&LIST_FILE)await readList(e,null,()=>{}).catch(()=>{});}
  return h;})();
 // A read stopped by a lock or another account is not a failure: the page reads again when it is drawn.
 run.catch(error=>{if(/Wallet changed|Wallet locked|Wallet worker closed/.test(String(error?.message)))heldTried.delete(me);}).finally(()=>{if(heldRun===run){heldRun=null;heldSyncing='';}host.repaint?.();});
 return run;}
// The 2023 check ended: the page shows what it found.
function afterFind(){if(!ui?.repaint||homeOpen())return;
 // While a Mordinals screen is at work the page is read again when it is next drawn.
 if(ui.busy?.()){const me=meOf(ui);if(me)heldTried.delete(me);return;}
 void syncCollectibles(ui).catch(()=>{});}
// A tile: the main screen's data is read and that Mordinal's screen opens; its Back returns to the page. An NFT opens
// its page on xmr20.org, as its row did.
function openItem(host,x){
 if(x.k==='nft')return openNft(x.id);
 ui=host;toHome=host.toHome||null;
 const t=x.k==='found'?null:thumbs.get(thumbKey(x)),id=(x.k==='own'?'mord-own-':x.k==='found'?'mord-found-':'mord-buying-')+x.n;
 ui.show('Mordinal #'+count(x.n),(t?`<div class="mord-picture"><img alt="" src="${t}"></div>`:'')+'<span id="mord-pick" hidden></span><p class="busy" id="progress">Opening…</p><button class="text-btn" id="mord-back">Back</button>');
 ui.on('mord-back',()=>toHome?toHome(''):ui.$('#close')?.click());
 pick=id;
 Promise.resolve(ui.run(e=>home(e))).then(()=>{
  const p=pick;pick=null;if(p!==id)return;
  // Not read (the service did not answer): the screen stays with the reason and its Back.
  if(!homeOpen()){if(ui.$('#mord-pick')&&toHome&&!ui.$('#error')?.textContent)toHome('');return;}
  const el=ui.$('#'+p);if(el?.onclick)el.onclick();else ui.toast('This is no longer in this wallet.');
  // A Mordinal waiting for a block only says so; the page stays where it was.
  if(homeOpen()&&!ui.busy?.()&&toHome)toHome('');},()=>{pick=null;});}
export function openMordinalMarket(host){
 ui=host;toHome=host.toHome||null;pick=null;if(!CONFIG){ui.toast('Coming soon');return;}
 ui.show('Buy a Mordinal','<p class="busy" id="progress">Opening…</p>');ui.run(market);}

// ---- A page for each collectible, and its Send page ----
// A tile of the Collectibles page opens the collectible's own page in the wallet window (not a pop-up): its picture,
// what can be done with it, and what is known about it. Send opens a Send page for the new owner's address; the record
// is then reviewed and signed in the wallet's usual approval window (the exact text to sign), and the wallet returns to
// the Collectibles page. Send is offered when the collectible can be sent from here: a Mordinal of this address that
// is not for sale and has no record waiting, or an XMR721 NFT that is not for sale and has no record waiting.
// NFT records are approved by the wallet's XMR721 approval (host.approveNft), as when xmr20.org asks for them.
let cv=null,cpSellTo=null;
const CP_PATHS={back:'M19 12H5m6-6-6 6 6 6',send:'M21 3 9 15m12-12-7 19-5-7-7-5 19-7',sell:'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01',
 view:'M14 3h7v7m0-7L10 14m9 0v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5',more:'M5 12h.01M12 12h.01M19 12h.01'};
const cpIcon=n=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${CP_PATHS[n]}"/></svg>`;
const CP_TYPES={1:'PNG picture',2:'JPEG picture',3:'WebP picture',4:'GIF picture',5:'Text',6:'JSON',7:'MP4 video',8:'Text art'};
const CP_ADDRESS=/^[1-9A-HJ-NP-Za-km-z]{95,106}$/;
// What an NFT tile also keeps for its page, from the service's answer for this address.
function nftFacts(x){const f={};
 if(Number.isSafeInteger(x.edition)&&x.edition>0&&/^[0-9a-f]{64}$/.test(x.collection||'')&&!/^0{64}$/.test(x.collection))f.edition=x.edition;
 if(typeof x.collectionName==='string'&&x.collectionName.trim())f.coll=x.collectionName.trim().slice(0,60);
 if(typeof x.creator==='string'&&CP_ADDRESS.test(x.creator))f.creator=x.creator;
 if(Number.isSafeInteger(x.height)&&x.height>0)f.minted=x.height;
 if(Number.isSafeInteger(x.type)&&CP_TYPES[x.type])f.type=x.type;
 if(Number.isSafeInteger(x.size)&&x.size>0)f.size=x.size;
 return f;}
const NFT_HELD=x=>Boolean(x.price)||x.sub==='For sale'||x.sub==='Waiting for a block';
const cpSendable=x=>x.k==='own'&&x.sub==='Mordinals'||x.k==='nft'&&!NFT_HELD(x);
const cpPlain=x=>x.k==='own'&&x.sub==='Mordinals'||x.k==='nft'&&!NFT_HELD(x);
function cpItem(host){const me=meOf(host);if(!cv||!me||cv.me!==me)return null;return held.get(me)?.items.find(x=>thumbKey(x)===cv.key)||null;}
export function collectibleOk(host){return Boolean(CONFIG)&&Boolean(cpItem(host));}
function openCollectible(host,x){const me=meOf(host);if(!me||!host.page)return;cv={me,key:thumbKey(x),mode:'item',typed:''};host.page();}
// Back to this collectible's page from a pop-up screen opened here; a signed record (it comes with a message), or a
// collectible no longer here, goes to the Collectibles page, which reads the new state.
// The Collectibles page read again once the approval's own work is over (a sync does not start while the wallet is busy).
const cpRefresh=(host,n=0)=>{if(host.busy?.()&&n<40){setTimeout(()=>cpRefresh(host,n+1),250);return;}void syncCollectibles(host).catch(()=>{});};
// NFTs of the service's answer, each marked when the relay holds a record of it.
function nftWaiting(mine){const w=new Set((Array.isArray(mine?.waiting)?mine.waiting:[]).map(j=>j?.number).filter(n=>typeof n==='string'));return nftsOf(mine).map(x=>w.has(x.id)?{...x,waiting:true}:x);}
const cpReturn=host=>Object.assign({},host,{toHome:message=>{if(!message&&cv&&collectibleOk(host)){cv.mode='item';host.page();}else{cv=null;host.toHome(message);}}});
function cpCloseSheet(host){const d=host.$('#modal');if(d?.open&&!host.busy?.())d.close();if(d&&!d.open)d.innerHTML='';}
function cpPicture(host,x,cls){
 const k=thumbKey(x),t=x.k==='found'?null:shown.get(k)||thumbs.get(k),word=host.esc(x.k==='nft'?'NFT':'#'+count(x.n));
 if(t)return `<div class="cp-picture ${cls}"><img alt="" src="${t}"></div>`;
 if(x.k==='found'||x.k==='nft'&&!x.pic||tileFailed.has(k))return `<div class="cp-picture ${cls} cp-none"><span>${word}</span></div>`;
 return `<div class="cp-picture ${cls}" id="cp-pic"><span>${word}</span></div>`;}
// The picture not kept yet, read as for the tiles (checked against the list of 2023, or the NFT's recorded hash).
async function cpPaint(host,x){
 const el=host.$('#cp-pic');if(!el)return;
 try{
  if(x.k!=='nft'&&!listTable)try{listTable=unpackTable(await host.store.get(LIST_KEY),CONFIG.owners,held.get(cv?.me)?.count);}catch{listTable=null;}
  const p=x.k==='nft'?await nftPictureOf(x.pic).then(url=>url?{url}:null):listTable?await picture(x.n):null;
  if(!el.isConnected)return;
  if(!p||p.sensitive&&!revealed.has(x.n)){el.classList.add('cp-none');if(p?.sensitive)el.innerHTML='<span>Marked sensitive</span>';return;}
  const img=new Image();img.alt='';img.src=p.url;el.replaceChildren(img);}
 catch{if(el.isConnected)el.classList.add('cp-none');}}
function cpFacts(host,x){
 const me=cv?.me,h=held.get(me);
 if(x.k==='nft')return {desc:`${x.name} is an XMR721 NFT, minted on Monero${x.coll?' in the collection '+x.coll:''}.`,coll:x.coll||'None',
  props:[['Standard','XMR721'],...(x.edition?[['Edition','#'+count(x.edition)]]:[]),...(x.type?[['Content',CP_TYPES[x.type]+(x.size?', '+count(x.size)+' bytes':'')]]:[]),
   ...(x.minted?[['Minted','Block '+count(x.minted)]]:[]),...(x.creator?[['Creator',x.creator===me?'This wallet':host.short(x.creator)]]:[])]};
 const owner=x.k==='own'?'This wallet':x.k==='found'&&x.sub==='Held by its coin'?'A coin of this wallet':'';
 return {desc:`Mordinal #${count(x.n)} is one of the ${count(h?.count||info?.count||0)} Mordinals inscribed on Monero in 2023.`,coll:'Mordinals',
  props:[['Number','#'+count(x.n)],['Standard','XMR721'],...(owner?[['Owner',owner]]:[]),...(typeof x.reg==='string'&&/^[0-9a-f]{64}$/.test(x.reg)?[['Inscription',host.short(x.reg)]]:[])]};}
function cpActions(x){
 const a=[];if(cpSendable(x))a.push(['send','Send','send']);
 if(x.k==='own')a.push(x.sub==='Mordinals'?['sell','List','sell']:['manage',x.sub==='For sale'||x.sub==='Listing ended'?'Stop selling':'Status','more']);
 else if(x.k==='nft'){if(!NFT_HELD(x))a.push(['sell','List','sell']);}
 else a.push(['manage',x.k==='buying'&&/^Pay by/.test(x.sub)?'Pay':'More','more']);
 a.push(['view','View','view']);return a;}
function cpItemPage(host,x){
 const f=cpFacts(host,x),acts=cpActions(x);
 return `<section class="content cp" id="collectible-view"><div class="cp-head"><button class="cp-back" id="cp-back" aria-label="Back to Collectibles">${cpIcon('back')}</button><h1 class="cp-title">${host.esc(tileName(x))}</h1></div>`
  +cpPicture(host,x,'cp-large')
  +`<div class="cp-actions cp-n${acts.length}">${acts.map(([id,label,i])=>`<button class="cp-action" id="cp-${id}">${cpIcon(i)}<span>${host.esc(label)}</span></button>`).join('')}</div>`
  +(cpPlain(x)?'':`<p class="cp-state">${host.esc(x.price?x.sub+' · '+x.price:x.sub)}</p>`)
  +`<div class="cp-card"><h2>Description</h2><p>${host.esc(f.desc)}</p></div>`
  +`<div class="cp-card cp-lines"><div><span>Collection</span><strong>${host.esc(f.coll)}</strong></div><div><span>Network</span><strong>Monero</strong></div></div>`
  +`<h2 class="cp-label">Properties</h2><div class="cp-props">${f.props.map(([k,v])=>`<div class="cp-prop"><span>${host.esc(k)}</span><strong>${host.esc(v)}</strong></div>`).join('')}</div></section>`;}
function cpSendPage(host,x){
 return `<section class="content cp cp-send" id="collectible-view"><div class="cp-head cp-head-center"><h1 class="cp-title">${host.esc(tileName(x))}</h1></div>`+cpPicture(host,x,'cp-small')
  +`<textarea id="cp-to" rows="3" spellcheck="false" autocomplete="off" placeholder="Recipient’s Monero address" aria-label="Recipient’s Monero address">${host.esc(cv.typed)}</textarea>`
  +`<p class="cp-hint">${x.k==='nft'?'A sent NFT cannot be taken back.':'The new owner needs a wallet that can sign messages for this address. A sent Mordinal cannot be taken back.'}</p>`
  +`<p class="error" id="cp-error" role="alert"></p><div class="cp-buttons"><button class="secondary" id="cp-cancel">Cancel</button><button class="primary" id="cp-next"${cv.typed.trim()?'':' disabled'}>Next</button></div></section>`;}
// ---- Listing an NFT from its collectible page ----
// Price, what the seller receives and the sale length (720 blocks a day, at most the rules' longest listing less 60
// blocks). Next reads the NFT from the service again (still here, not for sale, nothing waiting), builds the list record
// ({reg, seq, until, price, seller}) and hands it to the wallet's XMR721 review, which signs it and sends it to the relay.
const SALE_LENGTHS=[[1,'1 day'],[7,'7 days'],[30,'30 days']];
// How long a sale has left, from the blocks to its end (720 blocks a day, 30 an hour).
export function saleEnds(blocks){if(!(blocks>0))return 'Ended';if(blocks<720){const h=Math.max(1,Math.round(blocks/30));return 'In about '+h+(h===1?' hour':' hours');}const d=Math.round(blocks/720);return 'In about '+(d===1?'1 day':d+' days');}
function cpListing(x){return cv?.mode==='list'&&x.k==='nft'&&!NFT_HELD(x);}
function cpListDays(){return SALE_LENGTHS.some(([d])=>d===cv?.days)?cv.days:30;}
function cpListPrice(text){const p=parseXmr(text);if(p<RULES.minPrice)throw Error('The lowest price is '+formatXmr(RULES.minPrice)+' XMR.');return p;}
function cpListPage(host,x){const days=cpListDays();return `<section class="content cp cp-send cp-list" id="collectible-view"><div class="cp-head cp-head-center"><h1 class="cp-title">${host.esc(tileName(x))}</h1></div>`+cpPicture(host,x,'cp-small')+`<label class="cp-label" for="cp-price">Price</label><div class="cp-price"><input id="cp-price" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="0" aria-label="Price in XMR" value="${host.esc(cv.typed)}"><span>XMR</span></div><p class="cp-hint" id="cp-split"></p><p class="cp-label">Sale length</p><div class="cp-days" role="group" aria-label="Sale length">${SALE_LENGTHS.map(([n,label])=>`<button type="button" class="cp-day${n===days?' active':''}" id="cp-day-${n}" aria-pressed="${n===days}">${label}</button>`).join('')}</div><p class="error" id="cp-error" role="alert"></p><div class="cp-buttons"><button class="secondary" id="cp-cancel">Cancel</button><button class="primary" id="cp-next"${cv.typed.trim()?'':' disabled'}>Next</button></div></section>`;}
function bindCpList(host,x){
 const price=host.$('#cp-price'),next=host.$('#cp-next'),error=host.$('#cp-error'),split=host.$('#cp-split');
 const hint=()=>{let text='';try{const s=splitOf(cpListPrice(price.value));text=`You receive ${formatXmr(s.seller)} XMR (after 5% protocol fee)`;}catch{}split.textContent=text;};
 price.oninput=()=>{cv.typed=price.value;next.disabled=!price.value.trim();error.textContent='';hint();};
 for(const [d] of SALE_LENGTHS)host.on('cp-day-'+d,()=>{cv={...cv,days:d};host.page();});
 host.on('cp-cancel',()=>{cv={...cv,mode:'item',typed:''};host.page();});
 next.onclick=()=>{listNft(host,x);};
 hint();price.focus();price.setSelectionRange(price.value.length,price.value.length);cpPaint(host,x);}
async function listNft(host,x){
 const errorLine=host.$('#cp-error'),next=host.$('#cp-next'),price=host.$('#cp-price'),cancel=host.$('#cp-cancel'),say=text=>{if(errorLine?.isConnected)errorLine.textContent=text;};
 if(host.busy?.())return say('The wallet is busy. Try again in a moment.');
 const view=cv,typed=(price?.value||'').trim(),days=cpListDays();let value;try{value=cpListPrice(typed);}catch(error){return say(error.message);}
 const lock=on=>{for(const b of [next,price,cancel,...host.$('#collectible-view')?.querySelectorAll('.cp-day')||[]])if(b?.isConnected)b.disabled=on;if(!on&&next?.isConnected)next.disabled=!(price?.value||'').trim();};
 lock(true);let bodyHex=null;
 await host.run(async e=>{try{ui=host;const me=own();if(heldRun)await heldRun.catch(()=>{});host.same(e);await service();host.same(e);if(!canSend())throw Error(READ_ONLY);
  const a=await api('/address/'+me);host.same(e);const waiting=Array.isArray(a.waiting)?a.waiting:[],n=nftsOf(a).find(y=>y.id===x.id);
  if(!n)throw Error('This NFT is no longer in this wallet.');if(n.lot)throw Error('This NFT is already for sale.');if(waiting.some(y=>y?.number===n.id))throw Error('A record for this NFT is waiting for a block.');
  if(!Number.isInteger(n.seq)||n.seq<0||!Number.isInteger(info?.height))throw Error(BAD_ANSWER);
  bodyHex=hex(encodeBody(OP.list,{reg:n.id,seq:n.seq,until:info.height+Math.min(days*720,RULES.maxListing-60),price:value,seller:me},CONFIG.network));}
  catch(error){bodyHex=null;if(e===host.epoch())say(error.message||'Could not complete. Try again.');}});
 lock(false);
 if(!bodyHex||cv!==view||!cpListing(x)||!collectibleOk(host)||(host.$('#cp-price')?.value||'').trim()!==typed)return;
 host.approveNft(bodyHex).then(()=>{cv=null;host.toHome(x.name+' was handed to the relay. It is for sale once it is in a block.');cpRefresh(host);},()=>{});}
export function collectibleView(host){const x=cpItem(host);if(!x)return '';return cpListing(x)?cpListPage(host,x):cv.mode==='send'&&cpSendable(x)?cpSendPage(host,x):cpItemPage(host,x);}
export function bindCollectibleView(host){
 const x=cpItem(host);if(!x)return;
 if(cpListing(x)){bindCpList(host,x);return;}
 if(cv.mode==='send'&&cpSendable(x)){
  const ta=host.$('#cp-to'),next=host.$('#cp-next'),err=host.$('#cp-error');
  ta.oninput=()=>{cv.typed=ta.value;next.disabled=!ta.value.trim();err.textContent='';};
  host.on('cp-cancel',()=>{cv={...cv,mode:'item',typed:''};host.page();});
  next.onclick=()=>void cpSend(host,x);ta.focus();void cpPaint(host,x);return;}
 cv.mode='item';
 host.on('cp-back',()=>{cv=null;host.toHome('');});
 host.on('cp-send',()=>{cv={...cv,mode:'send',typed:''};host.page();});
 host.on('cp-sell',()=>x.k==='nft'?(cv={...cv,mode:'list',typed:'',days:30},host.page()):cpOwn(host,x,(m,height)=>{cpSellTo=toHome;sell(m,height);}));
 host.on('cp-manage',()=>openItem(cpReturn(host),x));
 host.on('cp-view',()=>x.k==='nft'?openNft(x.id):void globalThis.open(NFT_SITE+'#/mordinal/'+x.n,'_blank','noopener'));
 void cpPaint(host,x);}
// A Mordinal of this address, read again from the service, then one of its screens (Sell); their Back returns here.
function cpOwn(host,x,go){
 ui=cpReturn(host);toHome=ui.toHome;pick=null;
 ui.show('Mordinal #'+count(x.n),'<p class="busy" id="progress">Opening…</p><button class="text-btn" id="mord-back">Back</button>');ui.on('mord-back',()=>toHome(''));
 ui.run(async e=>{
  await service();ui.same(e);const me=own(),mine=await api('/address/'+me);ui.same(e);
  const m=(Array.isArray(mine.mordinals)?mine.mordinals:[]).find(y=>y&&y.number===x.n);
  if(!m||!/^[0-9a-f]{64}$/.test(m.reg)||!Number.isInteger(m.seq))throw Error('This Mordinal is no longer in this wallet.');
  if((Array.isArray(mine.waiting)?mine.waiting:[]).some(j=>j?.number===x.n))throw Error('A record for this Mordinal is waiting for a block.');
  go({...m,terms:m.lot?terms(m.lot):null},info.height);});}
// Next on the Send page: the address is checked and the collectible read again from the service (owner, sequence, not
// for sale), then the record is shown for approval. Nothing is signed before the approval window's button is pressed.
async function cpSend(host,x){
 const err=host.$('#cp-error'),btn=host.$('#cp-next'),ta=host.$('#cp-to'),cancel=host.$('#cp-cancel'),say=t=>{if(err?.isConnected)err.textContent=t;};
 if(host.busy?.())return say('The wallet is busy. Try again in a moment.');
 // This Send page and this address: the approval opens only if both are still in front when the checks end.
 const flow=cv,typed=(ta?.value||'').trim();
 const hold=on=>{for(const el of [btn,ta,cancel])if(el?.isConnected)el.disabled=on;if(!on&&btn?.isConnected)btn.disabled=!(ta?.value||'').trim();};
 hold(true);let after=null;
 await host.run(async e=>{
  try{
   ui=host;let to;
   try{to=canonical(typed,CONFIG.network);}catch{throw Error('Enter a Monero address (it starts with 4 or 8).');}
   const me=own();if(to===me)throw Error('That is this wallet’s own address.');
   // A sync of the Collectibles page saves the lists a send saves: it ends first.
   if(heldRun)await heldRun.catch(()=>{});host.same(e);
   await service();host.same(e);if(!canSend())throw Error(READ_ONLY);
   const mine=await api('/address/'+me);host.same(e);
   const waiting=Array.isArray(mine.waiting)?mine.waiting:[];
   if(x.k==='nft'){
    const n=nftsOf(mine).find(y=>y.id===x.id);
    if(!n)throw Error('This NFT is no longer in this wallet.');
    if(n.lot)throw Error('This NFT is for sale. Stop selling it on xmr20.org first.');
    // The relay lists a waiting record of a minted NFT under the NFT's id.
    if(waiting.some(j=>j?.number===n.id))throw Error('A record for this NFT is waiting for a block.');
    if(!Number.isInteger(n.seq)||n.seq<0)throw Error(BAD_ANSWER);
    after={nft:hex(encodeBody(OP.move,{reg:n.id,seq:n.seq,from:me,to},CONFIG.network))};}
   else{
    const m=(Array.isArray(mine.mordinals)?mine.mordinals:[]).find(y=>y&&y.number===x.n);
    if(!m||!/^[0-9a-f]{64}$/.test(m.reg)||!Number.isInteger(m.seq))throw Error('This Mordinal is no longer in this wallet.');
    if(m.lot)throw Error('This Mordinal is for sale. Stop selling it first.');
    if(waiting.some(j=>j?.number===x.n))throw Error('A record for this Mordinal is waiting for a block.');
    const body={reg:m.reg,seq:m.seq,from:me,to};after={m,to,body,bodyBytes:encodeBody(OP.move,body,CONFIG.network),ctx:{domain:CONFIG.domain,number:m.number}};}}
  catch(error){after=null;if(e===host.epoch())say(error.message||'Could not complete. Try again.');}});
 hold(false);
 if(!after||cv!==flow||cv.mode!=='send'||!collectibleOk(host)||(host.$('#cp-to')?.value||'').trim()!==typed)return;
 if(after.nft){
  host.approveNft(after.nft).then(()=>{cv=null;host.toHome(x.name+' was handed to the relay. It counts once it is in a block.');cpRefresh(host);},()=>{});return;}
 // The Mordinal's own review: signed, handed to the relay and kept on the waiting list; then the Collectibles page.
 ui=host;toHome=host.toHome;pick=null;const {m,to,body,bodyBytes,ctx}=after;
 review({title:'Send Mordinal #'+count(m.number),lines:line('To',ui.short(to)),text:renderText(OP.move,body,bodyBytes,ctx),label:'Sign and send',bodyBytes,ctx,
  toDetail:()=>cpCloseSheet(host),track:{op:OP.move,number:m.number}});}
