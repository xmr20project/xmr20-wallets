// What the wallets conclude from a Monero node's /get_transactions reply. A busy or restricted node answers HTTP 200 with another
// status and no transactions, or leaves ids out; that must never read as "not on the chain". A stand-in node and a stand-in engine
// (which, like the real one, takes no further block until the claims of the last one are settled) replace the network.
import test from 'node:test';import assert from 'node:assert/strict';
import {createChainScanner} from '../token/holder-engine.js';
import {createCarrierBuilder,askTransactions} from '../token/holder-carrier.js';
import {createNftLedger} from '../token/market-nft-ledger.js';
globalThis.__xmr20MordinalCoins=async()=>()=>[];globalThis.__xmr20MordinalSpendCheck=async()=>null;
const later=globalThis.setTimeout;globalThis.setTimeout=(run,ms,...a)=>later(run,Math.min(ms,1),...a);// waits between attempts are not timed here
const id=n=>n.toString(16).padStart(64,'0'),PAID=id(0xaa),hashOf=h=>id(0x1000+h);
const REFUSED={status:'BUSY'},reply=v=>({ok:true,status:200,json:async()=>v});
// A node with `height` blocks; `answer(ids)` replaces the reply about transactions when it returns something.
function node({height,txs={},blocks={},answer=()=>null}){const asked=[];
 return {asked,fetch:async(url,init)=>{const b=JSON.parse(init.body);
  if(url.endsWith('/get_transactions')){const ids=b.txs_hashes;asked.push(ids);const other=answer(ids,asked.length);if(other)return reply(other);
   const have=ids.filter(i=>txs[i]),missed=ids.filter(i=>!txs[i]);return reply({status:'OK',...(have.length?{txs:have.map(i=>({tx_hash:i,...txs[i]}))}:{}),...(missed.length?{missed_tx:missed}:{})});}
  if(b.method==='get_info')return reply({result:{height,nettype:'fakechain',offline:true}});
  if(b.method==='get_block_header_by_height')return reply({result:{block_header:{hash:hashOf(b.params.height)}}});
  if(b.method==='get_block'){const h=b.params.height;return reply({result:{blob:'00',tx_hashes:blocks[h]||[],block_header:{hash:hashOf(h),prev_hash:h?hashOf(h-1):id(0)}}});}
  throw Error('unexpected '+url+' '+b.method);}};}
function standInEngine(claims){const s={settled:{},waits:null,pool:-1};
 return {s,call(q){switch(q.op){
  case 'reset':s.waits=null;s.pool=-1;s.settled={};return {};
  case 'applyBlock':if(s.waits!==null)throw Error('Resolve the trade claims of block '+s.waits+' first');if(q.pool&&q.height<=s.pool)throw Error('Pool already holds block '+q.height);
   if(q.pool)s.pool=q.height;if(claims[q.height])s.waits=q.height;return {records:[],claims:claims[q.height]||[]};
  case 'resolveClaims':assert.equal(q.height,s.waits);s.settled[q.height]=q.txs.map(t=>t.txid);s.waits=null;return {};
  case 'poolSnapshot':return {tip:s.pool,log:[],payments:[]};case 'poolRestore':s.pool=q.tip;return {};
  case 'nativeSnapshot':return {blocks:s.pool+1};default:return {};}}};}
const scan=(n,claims)=>{const engine=standInEngine(claims);return {engine,scanner:createChainScanner(engine,{rpc:'http://node',fetch:n.fetch,genesis:hashOf(0)})};};
const payment={block_height:2,as_hex:'02',in_pool:false};

test('a paid claim is not settled as unpaid when the node refuses once',async()=>{
 const n=node({height:5,txs:{[PAID]:payment},answer:(ids,nth)=>nth===1?REFUSED:null}),{engine,scanner}=scan(n,{3:[PAID]});
 await scanner.sync();assert.deepEqual(engine.s.settled,{3:[PAID]});});
test('an id left out of the reply is asked again',async()=>{
 const n=node({height:5,txs:{[PAID]:payment},answer:(ids,nth)=>nth===1?{status:'OK',txs:[]}:null}),{engine,scanner}=scan(n,{3:[PAID]});
 await scanner.sync();assert.deepEqual(engine.s.settled,{3:[PAID]});});
test('a payment the node positively does not have settles the claim as unpaid, at once',async()=>{
 const n=node({height:5}),{engine,scanner}=scan(n,{3:[PAID]});
 await scanner.sync();assert.deepEqual(engine.s.settled,{3:[]});assert.equal(n.asked.length,1);});
test('a node that keeps refusing stops the sync with nothing settled; the next sync settles the claim',async()=>{
 let refuse=true;const n=node({height:5,txs:{[PAID]:payment},answer:()=>refuse?REFUSED:null}),{engine,scanner}=scan(n,{3:[PAID]});
 await assert.rejects(scanner.sync(),/did not answer about a transaction: BUSY/);assert.deepEqual(engine.s.settled,{});
 refuse=false;assert.equal((await scanner.sync()).tip,4);assert.deepEqual(engine.s.settled,{3:[PAID]});});
test('a dropped connection during a payment check also leaves the wallet able to sync again',async()=>{
 let down=true;const n=node({height:5,txs:{[PAID]:payment}}),fetch=async(u,i)=>{if(down&&u.endsWith('/get_transactions'))throw Error('reset');return n.fetch(u,i);};
 const {engine,scanner}=scan({...n,fetch},{3:[PAID]});await assert.rejects(scanner.sync(),/reset/);
 down=false;await scanner.sync();assert.deepEqual(engine.s.settled,{3:[PAID]});});

const carrierOf=n=>createCarrierBuilder({engine:{call(){throw Error('not used');}},rpc:'http://node',fetch:n.fetch});
test('lookup says "not known" only when the node lists the id as missing',async()=>{
 assert.equal((await carrierOf(node({height:5})).lookup(PAID)).known,false);
 assert.deepEqual(await carrierOf(node({height:5,txs:{[PAID]:{...payment,confirmations:3}}})).lookup(PAID),{known:true,inPool:false,blockHeight:2,confirmations:3,status:'OK'});
 await assert.rejects(carrierOf(node({height:5,answer:()=>REFUSED})).lookup(PAID),/did not answer/);
 await assert.rejects(carrierOf(node({height:5,answer:()=>({status:'OK'})})).lookup(PAID),/left out/);});

test('the NFT ledger reads a refused block again and asks for at most 100 transactions at a time',async()=>{
 const ids=Array.from({length:150},(_,i)=>id(0x9000+i)),extra=[2,6,0x58,0x4d,0x32,0,1,0xff],as_json=JSON.stringify({extra,vin:[]});
 let refuse=true;const txs=Object.fromEntries(ids.map(i=>[i,{as_json}])),n=node({height:3,txs,blocks:{1:ids},answer:a=>a.length>100?{status:'Too many transactions requested in restricted mode'}:refuse?REFUSED:null});
 const post=async(path,body)=>(await n.fetch('http://node'+path,{body:JSON.stringify(body)})).json(),json=async(method,params)=>(await post('/json_rpc',{method,params})).result;
 const ledger=createNftLedger({json,transactions:(ids,options)=>askTransactions(post,ids,options),confirmations:1,open:async()=>{throw Error('stand-in carrier');}});
 await assert.rejects(ledger.sync(),/did not answer/);refuse=false;
 assert.equal((await ledger.sync()).events.length,150);assert.ok(n.asked.every(a=>a.length<=100));});
