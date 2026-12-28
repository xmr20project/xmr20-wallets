// Tokens on Monero listed from the encrypted journal while a newly opened wallet syncs, "Sync all wallets" for another
// account, and the reason given when the network fee cannot be paid. Stand-ins only; nothing touches the network.
import test from 'node:test';import assert from 'node:assert/strict';
import {createPrivateFormat} from '../src/token-format.js';
import {readFileSync} from 'node:fs';
import {onChain} from '../../engine/tests/helpers/bridge-steps.mjs';
import {createPrivateJournal,JOURNAL_KEY} from '../src/private-journal.js';
if(!globalThis.navigator?.locks)Object.defineProperty(globalThis.navigator,'locks',{value:{request:(name,opts,fn)=>fn()},configurable:true});
const vectors=n=>JSON.parse(readFileSync(new URL('../../engine/tests/'+n,import.meta.url),'utf8')),V=vectors('bridge-vectors.json'),N=vectors('new-bridge-vectors.json'),chain=onChain({retired:true,two:10n**12n});
const ASSET='aa'.repeat(32),MINT=N.cases.moved.mint,SOL=V.owner,SECRET='journal test secret',noop=()=>{};
const state={registered:true,network:'mainnet',confirmations:10,features:{bridge:true},assets:[{asset:ASSET,mint:MINT,symbol:'XMRTEST',name:'xmrtest',decimals:6,payouts:[]}],rpcUrl:'https://node.invalid'};
globalThis.fetch=async()=>Response.json(state);
const status=(balance,outputs=[])=>({tip:1000,records:{},public:{balances:{[ASSET]:balance},notes:[{id:'n1',asset:ASSET,amount:balance}]},shielded:{balances:{},notes:[],spent:[]},native:{tip:1000,outputs,unlocked:'0',locked:'0',reserved:'0'}});
const acc=(id,name)=>({id,name,xmrSeed:'placeholder',sol:SOL,xmr:'4'+id.repeat(94).slice(0,94),height:3800000});
const settle=()=>new Promise(r=>setTimeout(r,60));
// One opening of the wallet over a kept store. gate holds the scan back; status is what the scan finds.
function open(map,{account=acc('1','Main'),found=status('100000000'),gate=Promise.resolve(),opened=[],plan=1}={}){
 let current=account,error=null,task=null;const els=new Map(),handlers={},store={get:async k=>map.get(k)??null,set:async(k,v)=>{map.set(k,structuredClone(v));}};
 const el=()=>({onclick:null,textContent:'',innerHTML:'',hidden:false,value:'',disabled:false,style:{},dataset:{},classList:{add:noop,remove:noop},setAttribute:noop,querySelector:()=>null,querySelectorAll:()=>[],closest:()=>null});
 const $=s=>{if(s==='#pf-error-row')return null;if(!els.has(s))els.set(s,el());return els.get(s);};
 const pf=createPrivateFormat({endpoint:'https://bridge.invalid',node:'https://node.invalid',account:()=>current,store,secret:()=>SECRET,oneShot:async()=>({}),toast:noop,
  workerClient:(file,hooks)=>({call:async(op,args)=>{opened.push([op,args?.owner]);if(op==='open')return {tokenAddress:'xmr20t1'+'q'.repeat(60),shieldedAddress:'penumbra1x',ownerKey:'ab'.repeat(32)};
   if(op==='sync'){hooks.onProgress({phase:'scan',height:5,start:0,target:10});await gate;return found;}if(op==='status')return found;if(op==='selectPublic')return {notes:['n1']};if(op==='plan')return {transactions:plan,wireLengths:[300]};return {};},close(){opened.push(['close']);}}),
  show:noop,on:(id,fn)=>{handlers[id]=fn;},run:fn=>{task=fn({}).catch(e=>{error=e;});},esc:String,amount:r=>String(Number(r)/1e6),units:v=>BigInt(Math.round(Number(v)*1e6)),compactTokenBalance:r=>String(Number(r)/1e6),importSol:()=>null,render:noop,same:noop,$,$$:()=>[],close:noop,readSolana:async list=>list.map(a=>chain.get(a)??null),newBridge:N.values});
 return {pf,handlers,$,opened,setAccount:a=>{current=a;},error:async()=>{await task;return error;}};}

test('the next opening lists the tokens before its scan ends, and never offers them for sending',async()=>{
 const map=new Map();await open(map).pf.refresh();await settle();
 let go;const next=open(map,{gate:new Promise(r=>{go=r;}),found:status('75000000')}),scan=next.pf.refresh();await settle();
 for(let i=0;i<40&&!next.pf.rowsHTML();i++)await settle();
 assert.match(next.pf.rowsHTML(),/xmrtest[\s\S]*100 XMRTEST[\s\S]*Updating/);assert.equal(next.pf.syncStatus().syncing,true);
 assert.deepEqual(next.pf.heldTokens(),[],'a kept total is display only');assert.deepEqual(next.pf.portfolioRows(),[]);
 go();await scan;const row=next.pf.rowsHTML();assert.match(row,/75 XMRTEST/);assert.doesNotMatch(row,/Updating|100 XMRTEST/);
});
test('the kept list is encrypted, belongs to its account and goes when the tokens are gone',async()=>{
 const map=new Map(),one=open(map);await one.pf.refresh();await settle();
 assert.doesNotMatch(JSON.stringify([...map]),/XMRTEST|100000000|xmrtest/);assert.ok(map.get(JOURNAL_KEY).ciphertext);
 const other=open(map,{account:acc('2','Second'),gate:new Promise(noop)});void other.pf.refresh();for(let i=0;i<6;i++)await settle();assert.equal(other.pf.rowsHTML(),'');
 await open(map,{found:status('0')}).pf.refresh();await settle();
 const j=createPrivateJournal({store:{get:async k=>map.get(k)??null,set:noop}});await j.unlock(SECRET);assert.deepEqual((await j.read()).shown['1'],[]);
});
test('a lock clears the kept list from the screen',async()=>{
 const map=new Map();await open(map).pf.refresh();await settle();const w=open(map,{gate:new Promise(noop)});void w.pf.refresh();
 for(let i=0;i<40&&!w.pf.rowsHTML();i++)await settle();assert.ok(w.pf.rowsHTML());w.pf.reset();assert.equal(w.pf.rowsHTML(),'');
});
test('pending operations in the journal survive the kept list',async()=>{
 const map=new Map(),store={get:async k=>map.get(k)??null,set:async(k,v)=>{map.set(k,v);}},j=createPrivateJournal({store});await j.unlock(SECRET);
 await j.write(x=>{j.account(x,'someone').pending.op={kind:'public',status:'signed'};});await open(map).pf.refresh();await settle();
 const now=await j.read();assert.equal(now.accounts.someone.pending.op.status,'signed');assert.equal(now.shown['1'][0].total,'100000000');
});
test('another account is synced once, in its own worker, and its tokens show when it is opened',async()=>{
 const map=new Map(),w=open(map);await w.pf.refresh();await settle();const seen=[],b=acc('2','Second');w.opened.length=0;
 await w.pf.syncOther(b,{onProgress:p=>seen.push(p.height)});assert.deepEqual(w.opened,[['open',b.xmr],['sync',undefined],['close']]);assert.deepEqual(seen,[5]);
 const later=open(map,{account:b,gate:new Promise(noop)});void later.pf.refresh();for(let i=0;i<40&&!later.pf.rowsHTML();i++)await settle();assert.match(later.pf.rowsHTML(),/100 XMRTEST/);
});
test('a stopped sync of another account keeps nothing',async()=>{
 const map=new Map(),w=open(map);await w.pf.refresh();await settle();w.opened.length=0;await w.pf.syncOther(acc('2','Second'),{stopped:()=>true});assert.deepEqual(w.opened,[]);
});
const coin=unlockedAt=>({spent:false,reserved:false,unlockedAt,amount:'1'});
for(const [name,outputs,plan,want] of [['no XMR',[],1,/^This account has no XMR for the Monero network fee\. Send it a little XMR/],['one locked coin',[coin(2000)],1,/^Your XMR is still confirming/],['one coin where two are needed',[coin(0)],2,/^This needs 2 separate XMR coins/]])
 test('a withdrawal that cannot pay its network fee says why: '+name,async()=>{const w=open(new Map(),{found:status('100000000',outputs),plan});globalThis.document={createElement:()=>({dataset:{},style:{}})};
  await w.pf.refresh();state.assets[0].solanaBalance='0';await w.pf.openBridge(MINT,'redeem');w.$('#pf-amount').value='100';globalThis.fetch=async url=>Response.json(String(url).endsWith('/state')?state:{...V.returned,fee:{lamports:'1200000',recipient:'AUScXqdxCsM2Z7bYzpyhFv4hkebi1RPTBZ4w5iYr7mPi',createsTokenAccount:false}});
  w.handlers['pf-bridge-go']();const e=await w.error();assert.match(String(e?.message),want);});
test('the last XMR balance is kept encrypted, survives a token sync and goes when it is forgotten',async()=>{
 const map=new Map(),w=open(map),x={address:'4abc',balanceRaw:'987654321000',unlockedRaw:'987654321000'};await w.pf.keepXmr('4abc',x);await w.pf.refresh();await settle();
 assert.doesNotMatch(JSON.stringify([...map]),/987654321000|4abc/);const later=open(map);assert.deepEqual((await later.pf.keptXmr())['4abc'],x);
 void later.pf.keepXmr('4abc',null);assert.equal((await later.pf.keptXmr())['4abc'],undefined,'a read waits for the removal');
 assert.equal((await open(map).pf.keptXmr())['4abc'],undefined);
});
// 28 Dec 2026: a Solana-only account was opened while the main account was still scanning; back in the main account its bridge
// said that this account has no Monero phrase.
test('the error of another account is never shown for this one, and its scan goes on',async()=>{
 const both=acc('1','Main'),solOnly={...acc('2','Solana only'),xmrSeed:'',xmr:''};let go;
 const w=open(new Map(),{account:both,gate:new Promise(r=>{go=r;})});void w.pf.refresh();for(let i=0;i<40&&!w.opened.some(x=>x[0]==='sync');i++)await settle();
 w.setAccount(solOnly);await w.pf.refresh();assert.match(w.pf.syncStatus().error,/no Monero wallet here/);
 w.setAccount(both);void w.pf.refresh();assert.equal(w.pf.syncStatus().error,null);assert.equal(w.pf.syncStatus().syncing,true);
 const bridge=w.pf.openBridge(MINT,'deposit');let refused=null;bridge.catch(e=>{refused=e;});await settle();assert.equal(refused,null,'the bridge waits for the scan');
 go();await bridge;assert.equal(refused,null);assert.equal(w.pf.syncStatus().error,null);assert.equal(w.pf.heldTokens().length,1);
 w.setAccount(solOnly);await w.pf.refresh();await assert.rejects(w.pf.openBridge(MINT,'deposit'),/no Monero wallet here/);assert.deepEqual(w.pf.heldTokens(),[]);
});
