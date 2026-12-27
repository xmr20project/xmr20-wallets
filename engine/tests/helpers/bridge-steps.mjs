// The bridge steps of the token module (token-format.js) with stand-ins for the bridge, the token worker and the screen, shared by
// the engine's and the extension's tests. The honest answers in bridge-vectors.json were made by the live bridge's own code. The
// claim worker is the real one, bundled, with a stand-in for the Monero library that hands out the test account's keys.
// Test keys only; nothing touches the network.
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';import {join} from 'node:path';
import {ed25519} from '@noble/curves/ed25519';import {keccak_256} from '@noble/hashes/sha3';
import {Keypair,PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {createPrivateJournal} from '../../token/private-journal.js';
import {verifyXmrTextSignature} from '../../../extension/src/xmr-text-signature.js';
const engine=join(import.meta.dirname,'../..'),V=JSON.parse(readFileSync(join(engine,'tests/bridge-vectors.json'),'utf8')),N=JSON.parse(readFileSync(join(engine,'tests/new-bridge-vectors.json'),'utf8'));
if(!globalThis.navigator?.locks)Object.defineProperty(globalThis.navigator,'locks',{value:{request:(name,opts,fn)=>fn()},configurable:true});
const user=()=>Keypair.fromSeed(new Uint8Array(32).fill(7)),OWNER=V.owner,THIEF=Keypair.fromSeed(new Uint8Array(32).fill(9)).publicKey.toBase58();
const OPERATOR='AUScXqdxCsM2Z7bYzpyhFv4hkebi1RPTBZ4w5iYr7mPi',CREDIT='9vZiiEC6Gryxih4U3peuWGvAsFE4kkX3VFyjw4tgbmuS',TOKEN_ADDRESS=V.claim.body.owner,SECRET='journal test secret';
const [D]=V.deposits,ASSET='aa'.repeat(32),HASH=PublicKey.default.toBase58(),copy=x=>JSON.parse(JSON.stringify(x));
// A Monero account: spend key b, view key a, main address.
const G=ed25519.ExtendedPoint.BASE,le=b=>BigInt('0x'+Buffer.from(b).reverse().toString('hex')),scalar=n=>le(keccak_256(Uint8Array.of(n)))%ed25519.CURVE.n,b=scalar(1),a=scalar(2),B=Buffer.from(G.multiply(b).toRawBytes()),A=Buffer.from(G.multiply(a).toRawBytes());
const base58=bytes=>{const abc='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';let out='';for(let i=0;i<bytes.length;i+=8){const part=bytes.subarray(i,i+8);let n=BigInt('0x'+Buffer.from(part).toString('hex')),s='';for(let k=0;k<[0,2,3,5,6,7,9,10,11][part.length];k++){s=abc[Number(n%58n)]+s;n/=58n;}out+=s;}return out;};
const head=Buffer.concat([Buffer.of(18),B,A]),MONERO=base58(Buffer.concat([head,Buffer.from(keccak_256(head)).subarray(0,4)]));
const secretHex=n=>Buffer.from(n.toString(16).padStart(64,'0'),'hex').reverse().toString('hex');
const textHash=text=>Buffer.from(keccak_256(Buffer.concat([Buffer.from('MoneroMessageSignature\0'),B,A,Buffer.of(0,Buffer.byteLength(text)),Buffer.from(text)]))).toString('hex');
// Monero generate_signature: c = H(hash || P || rG + cP)
const signed=(hash,sig)=>{const c=le(Buffer.from(sig.slice(0,64),'hex')),r=le(Buffer.from(sig.slice(64),'hex')),R=G.multiply(r).add(G.multiply(b).multiply(c));return le(keccak_256(Buffer.concat([Buffer.from(hash,'hex'),B,Buffer.from(R.toRawBytes())])))%ed25519.CURVE.n===c;};
let claimWorker=null;
async function runClaimWorker(name,action,data){assert.equal(name,'private-claim.worker.js');
 claimWorker??=(await createRequire(join(engine,'package.json'))('esbuild').build({entryPoints:[join(engine,'token',name)],bundle:true,format:'iife',platform:'browser',write:false})).outputFiles[0].text;
 const monero=async()=>({create_full_wallet:(_,__,done)=>done(1),get_address:()=>MONERO,get_private_view_key:()=>secretHex(a),get_private_spend_key:()=>secretHex(b),close:(_,__,___,done)=>done()});
 return new Promise((resolve,reject)=>{const self={postMessage:m=>m.error?reject(Error(m.error)):resolve(m.result),close(){},monero_ts:monero};
  vm.runInNewContext(claimWorker,{self,importScripts(){},console:{},crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,setTimeout});void self.onmessage({data:{id:'1',action,...data}});});}

const feeIx=(to,lamports,from=OWNER)=>{const ix=SystemProgram.transfer({fromPubkey:new PublicKey(from),toPubkey:new PublicKey(to),lamports:BigInt(lamports)});
 return {programId:ix.programId.toBase58(),keys:ix.keys.map(k=>({pubkey:k.pubkey.toBase58(),isSigner:k.isSigner,isWritable:k.isWritable})),data:Buffer.from(ix.data).toString('base64')};};
// depositPrepare, as bridge-service.mjs puts it together. parts: [[receiver, lamports, purpose]]
export function prepared(d=D,parts=[[CREDIT,'1000000','credit']],refund=null){const total=String(parts.reduce((n,p)=>n+BigInt(p[1]),0n));
 return copy({nonce:d.nonce,binding:d.binding,transaction:null,recentBlockhash:HASH,feeInstructions:parts.map(([to,lamports,purpose])=>({...feeIx(to,lamports),purpose,lamports})),instruction:d.instruction,
  review:{gross:d.amount,fee:d.fee,net:refund==='with-credit'?d.amount:d.net,...(refund?{refund:{amount:d.fee,arrives:refund}}:{}),mint:d.mint,program:d.program,owner:OWNER,creditTo:TOKEN_ADDRESS,ownerKey:V.ownerKey,
   bridgeFee:{lamports:total,parts:parts.map(([to,lamports,purpose])=>({to,lamports,purpose})),setupIncluded:parts.length>1,networkLamports:'10000'}}});}
const typed=raw=>String(BigInt(raw)/1000000n)+'.'+String(BigInt(raw)%1000000n).padStart(6,'0');

// What Solana has for a token: its old policy (version 2, or 3 once retired), its new policy (version 1) and its mint. Layout of the
// custody program: version, mint, bridge key, manifest, number of keys, keys, reserve. Reserves in the mint's units; null = no account.
const PROGRAM='94GFt4FYbrXmZkqbT4k3NtDCseuJ636soqzSzECstSrX',MANIFEST='1b1a27dcb1c4b3d93e4b38963c0b32595e44362a86296aa9445f468a51f1841b',T22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',bytes=k=>new PublicKey(k).toBuffer();
const policyData=(version,mint,signers,reserve)=>{const b=Buffer.alloc(202);b[0]=version;bytes(mint).copy(b,1);bytes(OPERATOR).copy(b,33);Buffer.from(MANIFEST,'hex').copy(b,65);b[97]=version===1?3:1;Buffer.from(signers,'hex').copy(b,98);b.writeBigUInt64LE(BigInt(reserve),194);return b;};
export function onChain({c=N.cases.moved,old=null,retired=false,two=null,mint=c.mint}={}){const m=Buffer.alloc(200);m[44]=c.decimals;m[45]=1;
 return new Map([[c.oldPolicy,retired?{owner:PROGRAM,data:policyData(3,mint,bytes(OPERATOR).toString('hex')+'00'.repeat(64),0)}:old===null?null:{owner:PROGRAM,data:policyData(2,mint,bytes(OPERATOR).toString('hex')+'00'.repeat(64),old)}],
  [c.policy,two===null?null:{owner:PROGRAM,data:policyData(1,mint,c.signers,two)}],[mint,{owner:c.tokenProgram,data:m}]]);}
// Before the switch (every token of the vectors on the old bridge), and after XMR20 was moved.
const before=new Map(V.deposits.flatMap(d=>[...onChain({c:{...N.cases.moved,mint:d.mint,oldPolicy:d.instruction.keys[1].pubkey,policy:'-'},old:10n**12n})])),after=onChain({retired:true,two:10n**12n});

export function bridgeSteps(createPrivateFormat,{notice=true}={}){
 // answers: what the bridge says to each action; row: changes to the token's row. act(handlers, fields) starts the step.
 async function session({answers={},row={},mint=D.mint,chain=before,values=N.values}={}){
  const sent={},shown=[],map=new Map(),store={get:async k=>map.get(k)??null,set:async(k,v)=>{map.set(k,v);}},handlers={},els=new Map(),calls=[],reads=[];let task=null,cards=0;
  const state={registered:true,tokenAddress:TOKEN_ADDRESS,network:'mainnet',confirmations:10,features:{bridge:true,fees:true},fees:{recipient:OPERATOR,creditRecipient:CREDIT,depositLamports:'1000000',setupLamports:'3400000',payoutLamports:'1200000',ataRentLamports:'1600000'},
   assets:[{asset:ASSET,mint,symbol:'XMR20',name:'XMR20',decimals:6,feeBps:150,solanaBalance:'50000000000000',payouts:[],legacy:[],...row}]};
  globalThis.fetch=async(url,init)=>{const action=String(url).split('/action/')[1],body=JSON.parse(init.body);if(action==='state')return Response.json(state);if(action==='publishAddress')return Response.json({});
   (sent[action]??=[]).push(body);const answer=action==='recentBlockhash'?{recentBlockhash:HASH}:answers[action];assert.ok(answer!==undefined,'unexpected bridge action '+action);return Response.json(typeof answer==='function'?answer(body):answer);};
  const el=id=>{let html='';const e={id,onclick:null,textContent:'',hidden:false,value:'',disabled:false,style:{},dataset:{},classList:{add(){},remove(){},toggle(){},contains:()=>false},append(){},remove(){},setAttribute(){},closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],get innerHTML(){return html;},set innerHTML(v){html=v;if(v)shown.push(v);}};return e;};
  const $=s=>{if(!s.startsWith('#')||s.includes(' '))return null;if(!els.has(s))els.set(s,el(s.slice(1)));return els.get(s);};
  globalThis.document={createElement:()=>{const e=el('');return new Proxy(e,{set(t,k,v){t[k]=v;if(k==='onclick'&&t.id==='pf-approve'){cards++;setTimeout(v,0);}return true;}});}};
  const status={tip:1000,records:{},public:{balances:{[ASSET]:'50000000000000'},notes:[{id:'n1',asset:ASSET,amount:'50000000000000'}]},shielded:{balances:{},notes:[],spent:[]},native:{tip:1000,outputs:[{spent:false,reserved:false,unlockedAt:0,amount:'900000000'}],unlocked:'900000000',locked:'0',reserved:'0'}};
  const client={call:async(op,args)=>{calls.push([op,args]);switch(op){case 'open':return {tokenAddress:TOKEN_ADDRESS,shieldedAddress:'penumbra1x',ownerKey:V.ownerKey,nativeAddress:MONERO};case 'sync':case 'status':return status;
   case 'selectPublic':return {notes:['n1']};case 'plan':return {transactions:1,wireLengths:[300]};case 'carrierQuote':return {quoteId:'q1',keyImage:'k1',fee:'40000000',weight:1000,feePerWeight:40000,inputAmount:'900000000',changeAmount:'860000000'};
   case 'build':return {wire:'00',recordId:'r1',bytes:300,inputs:1,change:'0',provingMs:1};case 'carrierSign':return {txid:'1'.repeat(64),blob:'00',fee:'40000000',keyImage:'k1'};case 'carrierPublishRecover':return {ok:true};default:return {};}},close(){}};
  const pf=createPrivateFormat({endpoint:'https://bridge.invalid',node:'https://node.invalid',account:()=>({id:'a1',xmrSeed:Array(25).fill('word').join(' '),sol:OWNER,solSecret:'test',xmr:MONERO,height:0}),workerClient:()=>client,oneShot:runClaimWorker,store,secret:()=>SECRET,
   show:()=>{},on:(id,fn)=>{handlers[id]=fn;},run:fn=>{task=(async()=>fn({}))().then(()=>null,e=>e);},toast(){},esc:String,amount:raw=>typed(raw).replace(/\.?0+$/,''),units:(v,d)=>{const [w,f='']=v.split('.');return BigInt(w)*10n**BigInt(d)+BigInt(f.padEnd(d,'0'));},
   compactTokenBalance:String,importSol:user,newBridge:values,readSolana:async list=>{reads.push(list);if(!chain)throw Error('Solana could not be read');return list.map(a=>chain.get(a)??null);},render(){},same(){},$,$$:()=>[],close(){}});
  await pf.refresh();
  return {pf,sent,shown,calls,reads,handlers,cards:()=>cards,fill:(id,v)=>{$('#'+id).value=v;},error:async()=>{const e=await task;await new Promise(r=>setTimeout(r,5));return e;},
   journal:async()=>{const j=createPrivateJournal({store});await j.unlock(SECRET);return j.account(await j.read(),TOKEN_ADDRESS);}};}
 async function deposit(prep,{amount=D.amount,mint=D.mint,chain=before,values}={}){const s=await session({mint,chain,values,answers:{depositPrepare:prep,depositSubmit:{receipt:{nonce:prep.nonce}}}});
  await s.pf.openBridge(mint,'deposit');s.fill('pf-amount',typed(amount));s.handlers['pf-bridge-go']();s.err=await s.error();s.tx=s.sent.depositSubmit?Transaction.from(Buffer.from(s.sent.depositSubmit[0].transaction,'base64')):null;return s;}
 const refused=async(prep,why,opts)=>{const s=await deposit(prep,opts);assert.ok(s.err,'the wallet signed it');assert.match(s.err.message,why);assert.equal(s.tx,null,'nothing was signed');assert.equal(s.cards(),0,'refused before the approval card');};
 const same=(ix,want)=>{assert.equal(ix.programId.toBase58(),want.programId);assert.equal(Buffer.from(ix.data).toString('base64'),want.data);assert.deepEqual(ix.keys.map(k=>k.pubkey.toBase58()),want.keys.map(k=>k.pubkey));};

 for(const d of V.deposits)test('honest deposit: '+d.symbol,async()=>{const prep=prepared(d),s=await deposit(prep,{amount:d.amount,mint:d.mint});assert.equal(s.err,null,s.err?.message);assert.equal(s.cards(),1);
  assert.equal(s.tx.instructions.length,2);same(s.tx.instructions[0],d.instruction);same(s.tx.instructions[1],prep.feeInstructions[0]);assert.ok(s.tx.verifySignatures());assert.equal(s.tx.signatures.length,1);assert.equal(s.tx.feePayer.toBase58(),OWNER);});
 test('honest first deposit of a token: the bridge fee and the setup fee',async()=>{const prep=prepared(D,[[CREDIT,'1000000','credit'],[OPERATOR,'3400000','setup']]),s=await deposit(prep);assert.equal(s.err,null,s.err?.message);assert.equal(s.tx.instructions.length,3);prep.feeInstructions.forEach((f,i)=>same(s.tx.instructions[i+1],f));});
 test('honest deposit with the token fee refunded, now or later, and without a bridge fee',async()=>{for(const prep of [prepared(D,undefined,'with-credit'),prepared(D,undefined,'later'),prepared(D,[])]){const s=await deposit(prep);assert.equal(s.err,null,s.err?.message);}});

 const other=/something other than this deposit\. Nothing was signed/;
 test('a ready-made transaction is never signed: a SOL transfer to a stranger',async()=>{
  const t=new Transaction({recentBlockhash:HASH,feePayer:new PublicKey(OWNER)}).add(SystemProgram.transfer({fromPubkey:new PublicKey(OWNER),toPubkey:new PublicKey(THIEF),lamports:50_000_000_000n}));
  await refused({...prepared(D,[]),transaction:t.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64')},other);});
 test('another program: a token transfer to a stranger, with the bridge naming the same program',async()=>{const T='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',data=Buffer.alloc(9);data[0]=3;data.writeBigUInt64LE(9_000_000_000_000n,1);const prep=prepared();
  prep.review.program=T;prep.instruction={programId:T,keys:[[CREDIT,false],[THIEF,false],[OWNER,true]].map(([pubkey,isSigner])=>({pubkey,isSigner,isWritable:!isSigner})),data:data.toString('base64')};await refused(prep,other);});
 const data=(prep,at,bytes)=>{const x=Buffer.from(prep.instruction.data,'base64');Buffer.from(bytes).copy(x,at);prep.instruction.data=x.toString('base64');};
 for(const [what,change] of [['another operation',p=>data(p,0,[14])],['a larger amount',p=>data(p,1,[0,0,0,1])],['the binding of another owner',p=>data(p,41,Buffer.alloc(32,5))],['another nonce',p=>{p.nonce='77'.repeat(32);}],['a token fee that is not the one shown',p=>data(p,73,[1])],
  ['a net amount that is not the amount less the fee',p=>{p.review.net=D.amount;}],['another vault',p=>{p.instruction.keys[4].pubkey=THIEF;}],['another policy',p=>{p.instruction.keys[1].pubkey=THIEF;}],['a second signer',p=>{p.instruction.keys[2].isSigner=true;}],['an extra account',p=>{p.instruction.keys.push({pubkey:THIEF,isSigner:false,isWritable:true});}],['no instruction',p=>{p.instruction=null;}]])
  test('deposit refused: '+what,async()=>{const p=prepared();change(p);await refused(p,other);});
 test('deposit refused: a fee to a stranger, even when the bridge publishes it',async()=>{const p=prepared(D,[[THIEF,'1000000','credit']]);await refused(p,/unknown address\. Nothing was signed/);});
 test('deposit refused: the same fee many times, a fee above 0.01 SOL, a fee that is not the one shown',async()=>{
  await refused(prepared(D,Array(9).fill([CREDIT,'1000000','credit'])),/unknown address/);await refused(prepared(D,[[CREDIT,'6000000','credit'],[OPERATOR,'6000000','setup']]),/unusually high fee/);
  const p=prepared();p.feeInstructions[0]={...p.feeInstructions[0],...feeIx(CREDIT,'9000000')};await refused(p,/not the one shown/);const q=prepared();q.review.bridgeFee.lamports='0';await refused(q,/not the one shown/);});
 test('deposit refused: an approval for a stranger in place of a fee',async()=>{const p=prepared();const T='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';p.feeInstructions[0].programId=T;await refused(p,/not the one shown/);});

 const FEE={lamports:'1200000',recipient:OPERATOR,createsTokenAccount:false};
 async function back(change={},quote={},row={},{chain=before,values,mint=D.mint}={}){const s=await session({row,chain,values,mint,answers:{redeemPrepare:{...V.returned,fee:FEE,...change},feeQuote:{due:true,lamports:'1200000',instruction:feeIx(OPERATOR,'1200000'),recentBlockhash:HASH,...quote},feeSubmit:{paid:true}}});
  await s.pf.openBridge(mint,'redeem');s.fill('pf-amount','1.5');s.handlers['pf-bridge-go']();s.err=await s.error();s.built=s.calls.find(c=>c[0]==='build')?.[1];return s;}
 test('honest return: burned for this account, fee paid, and what the binding stands for is kept in the wallet',async()=>{const s=await back();assert.equal(s.err,null,s.err?.message);assert.equal(s.built.binding,V.returned.binding);assert.equal(s.built.amount,'1500000');
  const t=Transaction.from(Buffer.from(s.sent.feeSubmit[0].transaction,'base64'));assert.equal(t.instructions.length,1);same(t.instructions[0],feeIx(OPERATOR,'1200000'));
  const kept=(await s.journal()).returns?.[V.returned.binding];assert.ok(kept,'the request is saved');assert.equal(kept.request,V.returned.request);assert.equal(kept.destination,OWNER);assert.equal(kept.amount,'1500000');assert.equal(kept.mint,D.mint);});
 test('return refused: a binding that pays somebody else, or no request',async()=>{for(const change of [{binding:'12'.repeat(32)},{request:undefined},{request:'45'.repeat(32)}]){const s=await back(change);assert.match(s.err?.message||'burned',/did not register this return for your Solana address\. Nothing was burned/);assert.equal(s.built,undefined);}});
 test('return: a payout fee higher than the one shown, or to a stranger, is not paid',async()=>{for(const q of [{lamports:'9000000',instruction:feeIx(OPERATOR,'9000000')},{instruction:feeIx(THIEF,'1200000')}]){const s=await back({},q);assert.equal(s.sent.feeSubmit,undefined);}
  const s=await back({fee:{...FEE,recipient:THIEF}});assert.match(s.err?.message||'burned',/unknown address; nothing was burned/);});
 test('return: 1.5 typed is 1.5 tokens whatever decimals the bridge names, and the card shows the amount that is burned',async()=>{const s=await back({},{},{decimals:9});assert.equal(s.built.amount,'1500000');assert.ok(s.shown.some(h=>h.includes('id="pf-fee"')&&h.includes('<strong>1.5 XMR20</strong>')));});

 // THE NEW BRIDGE. The honest answers were made by its own code (new-bridge-vectors.json), with throw-away keys.
 const TRUST='Payouts need two signatures. Checked by AI only, not by an outside auditor. The project can still change it.',NEW=N.cases,HALF=[[CREDIT,'5000000','credit']],[OLD]=V.deposits;
 const at=(c,chain,opts={})=>({amount:c.amount,mint:c.mint,chain,...opts}),trust=s=>s.shown.some(h=>h.includes(TRUST));
 test('new bridge, honest deposit of a moved token: only its two-signature policy, the fee of 0.005 SOL and the plain words about trust',async()=>{const s=await deposit(prepared(NEW.moved,HALF),at(NEW.moved,after));assert.equal(s.err,null,s.err?.message);
  assert.equal(s.tx.instructions.length,2);same(s.tx.instructions[0],NEW.moved.instruction);assert.equal(s.tx.instructions[0].keys[1].pubkey.toBase58(),NEW.moved.policy);same(s.tx.instructions[1],feeIx(CREDIT,'5000000'));assert.ok(s.shown.some(h=>h.includes('0.005 SOL')));assert.equal(trust(s),notice);
  assert.deepEqual(s.reads,[[NEW.moved.oldPolicy,NEW.moved.policy,NEW.moved.mint]],'one question to Solana');});
 for(const c of [NEW.born,NEW.nine,NEW.nineFee,NEW.two])test('new bridge, honest first deposit: '+c.name,async()=>{const s=await deposit(prepared(c,[...HALF,[OPERATOR,'3400000','setup']]),at(c,onChain({c,two:0n})));assert.equal(s.err,null,s.err?.message);same(s.tx.instructions[0],c.instruction);assert.equal(s.tx.instructions.length,3);assert.equal(trust(s),notice);});
 test('a token still on the old bridge is deposited there, without the words about two signatures; also when its new policy is ready or somebody put a little into it',async()=>{for(const two of [null,0n,1n]){const s=await deposit(prepared(OLD),{chain:onChain({old:10n**12n,two})});assert.equal(s.err,null,s.err?.message);same(s.tx.instructions[0],OLD.instruction);assert.equal(trust(s),false);}});
 test('refused: the server answers with the old policy after the token was moved',async()=>{const old=prepared({...OLD,amount:NEW.moved.amount},HALF);await refused(old,other,{chain:after});await refused(old,other,{chain:onChain({two:10n**12n})});await refused(old,other,{chain:onChain({old:5n,two:10n**12n})});});
 test('refused: the server answers with the new policy before the token was moved',async()=>{await refused(prepared(NEW.moved,HALF),other,at(NEW.moved,before));await refused(prepared(NEW.moved,HALF),other,at(NEW.moved,onChain({old:10n**12n,two:0n})));});
 test('refused: a look-alike policy, same program and vault, other keys beside the bridge’s, wherever the token is',async()=>{const c=NEW.lookalike,there=[...onChain({c,two:10n**15n})];assert.equal(c.instruction.keys[4].pubkey,NEW.moved.instruction.keys[4].pubkey,'the vault is the same');
  for(const chain of [before,after,onChain({old:0n,two:0n})])await refused(prepared(c,HALF),other,at(c,new Map([...there,...chain])));await refused(prepared(c,HALF),/no bridge on Solana yet/,at(c,new Map([...there,...onChain()])));});
 test('refused: Solana cannot be read, the token has no bridge, or the accounts are not what they should be',async()=>{const p=prepared(NEW.moved,HALF),with_=change=>{const m=onChain({retired:true,two:10n**12n});const a=m.get(NEW.moved.policy),b={owner:a.owner,data:Buffer.from(a.data)};change(b,m);m.set(NEW.moved.policy,b);return m;};
  await refused(p,/Solana could not be read/,at(NEW.moved,false));await refused(p,/no bridge on Solana yet/,at(NEW.moved,onChain()));await refused(p,/no bridge on Solana yet/,at(NEW.moved,with_(a=>{a.owner='11111111111111111111111111111111';a.data=Buffer.alloc(0);})));
  for(const change of [a=>{a.data[97]=1;},a=>{a.data[98]^=1;},a=>{a.data[1]^=1;},a=>{a.data[65]^=1;},a=>{a.data[0]=2;},a=>{a.data=a.data.subarray(0,200);},(a,m)=>{m.set(NEW.moved.mint,{owner:PROGRAM,data:Buffer.alloc(200)});}])await refused(p,/something unexpected/,at(NEW.moved,with_(change)));});
 test('refused: an amount the token cannot have on Solana, and a token fee that is not the one shown',async()=>{const c=NEW.two;await refused(prepared({...c,amount:'1234567',net:'1234567'},HALF),/at most 2\. Nothing was signed/,{...at(c,onChain({c,two:0n})),amount:'1234567'});
  const f=NEW.nineFee;await refused(prepared({...f,fee:'0',net:f.amount},HALF),other,at(f,onChain({c:f,two:0n})));});
 test('the fee cap holds on the new bridge: 0.005 and 0.005 SOL together pass, one lamport more does not',async()=>{const c=NEW.born,chain=onChain({c,two:0n});const s=await deposit(prepared(c,[...HALF,[OPERATOR,'5000000','setup']]),at(c,chain));assert.equal(s.err,null,s.err?.message);
  await refused(prepared(c,[...HALF,[OPERATOR,'5000001','setup']]),/unusually high fee/,at(c,chain));});
 test('refused: a wallet built without the addresses of the new bridge bridges nothing',async()=>{const none={canister:null,recovery:null,creditsFrom:null,creditKey:null};await refused(prepared(),/built without the addresses of the new bridge/,{values:none});const s=await back({},{},{},{values:none});assert.match(s.err?.message||'burned',/built without the addresses/);assert.equal(s.built,undefined);});
 const PAYOUT={lamports:'3000000',recipient:OPERATOR,createsTokenAccount:false},payout=(l,more)=>[{fee:{...PAYOUT,lamports:l,...more}},{lamports:l,instruction:feeIx(OPERATOR,l)}];
 test('new bridge, honest return: the same burn record, 0.003 SOL (0.0046 with a new token account), and the plain words about trust',async()=>{for(const [l,more] of [['3000000',{}],['4600000',{createsTokenAccount:true}]]){const s=await back(...payout(l,more),{},{chain:after});assert.equal(s.err,null,s.err?.message);assert.equal(s.built.binding,V.returned.binding);
  same(Transaction.from(Buffer.from(s.sent.feeSubmit[0].transaction,'base64')).instructions[0],feeIx(OPERATOR,l));assert.equal(trust(s),notice);}});
 test('a return on the old bridge does not speak of two signatures',async()=>{const s=await back();assert.equal(s.err,null,s.err?.message);assert.equal(trust(s),false);});
 test('return refused before the burn: no bridge on Solana, Solana unread, an amount Solana cannot pay, a fee above the cap',async()=>{for(const [args,opts,why] of [[[],{chain:onChain()},/no bridge on Solana yet/],[[],{chain:false},/could not be read/],[payout('10000001'),{chain:after},/unusually high payout fee; nothing was burned/],[[{},{},{decimals:0}],{mint:NEW.two.mint,chain:onChain({c:{...NEW.two,decimals:0},two:1n})},/enter a whole number/]]){
  const s=await back(args[0],args[1],args[2],opts);assert.match(s.err?.message||'burned',why);assert.equal(s.built,undefined);}});

 const C=V.claim,LEGACY={claim:C.body.claim,amount:C.body.amount,legacyOwner:B.toString('hex'),address:MONERO,P:B.toString('hex')};
 async function migrate(change={}){const s=await session({row:{legacy:[LEGACY]},answers:{claimPrepare:{body:C.body,messageHash:C.messageHash,P:LEGACY.P,legacyOwner:LEGACY.legacyOwner,address:MONERO,signWith:'address-spend-key',...change},claimSubmit:{txid:'2'.repeat(64),amount:C.body.amount}}});
  s.pf.bind();s.handlers['asset-legacy-0-0']();s.handlers['pf-migrate']();s.err=await s.error();return s;}
 test('honest migration: signed over the hash the bridge’s own code gives',async()=>{const s=await migrate();assert.equal(s.err,null,s.err?.message);assert.deepEqual(s.sent.claimSubmit[0].body,C.body);assert.ok(signed(C.messageHash,s.sent.claimSubmit[0].legacySignature));});
 test('migration refused: a hash that is a Monero text signature of the bridge’s choice',async()=>{const text='any text the bridge likes',s=await migrate({messageHash:textHash(text)});
  const sig=s.sent.claimSubmit?.[0].legacySignature;if(sig)assert.equal(verifyXmrTextSignature(text,MONERO,'SigV2'+base58(Buffer.from(sig,'hex'))),false,'the bridge got a valid Monero signature of its own text');assert.match(s.err?.message||'signed',/something other than this migration\. Nothing was signed/);assert.equal(sig,undefined);});
 test('migration refused: another kind of claim, another claim, an extra field',async()=>{for(const body of [{...C.body,kind:'BURN'},{...C.body,claim:'67'.repeat(32)},{...C.body,note:'x'},{...C.body,profile:'OTHER'}]){const s=await migrate({body});assert.ok(s.err,'signed');assert.equal(s.sent.claimSubmit,undefined);}});
 test('the claim worker signs no hash from outside',async()=>{await assert.rejects(runClaimWorker('private-claim.worker.js','sign-address-claim',{seed:Array(25).fill('word').join(' '),owner:MONERO,review:{messageHash:textHash('x'),legacyOwner:LEGACY.legacyOwner}}),/Invalid claim/);});
}
