// The new bridge's values and what depends on them besides the bridge steps (bridge-steps.test.mjs): no build without them, the read
// of a token's accounts from Solana, and the engine's rule for credits with two signatures in saved progress and in the indexer's list.
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {join} from 'node:path';
import {NEW_BRIDGE,newBridgeFaults,creditRule} from '../token/new-bridge.js';import {BRIDGE,bridgeAccounts} from '../token/bridge-checks.js';
import {createAccountReader} from '../token/solana-accounts.js';import {createChainScanner} from '../token/holder-engine.js';import {requireNewBridge,buildEngine} from '../build.mjs';
const {values:V,cases}=JSON.parse(readFileSync(join(import.meta.dirname,'new-bridge-vectors.json'),'utf8')),faults=change=>newBridgeFaults({...V,...change},BRIDGE.operator);

test('the values must all be there, usable and different',()=>{assert.deepEqual(faults({}),[]);
 for(const k of ['canister','recovery','creditsFrom','creditKey'])for(const bad of [null,undefined,'','x'])assert.deepEqual(faults({[k]:bad}),[k]);
 assert.deepEqual(faults({creditsFrom:'3999000'}),['creditsFrom']);assert.deepEqual(faults({creditsFrom:100}),['creditsFrom']);assert.deepEqual(faults({creditKey:V.creditKey.toUpperCase()}),['creditKey']);
 assert.deepEqual(faults({creditKey:'01'+'00'.repeat(31)}),['creditKey'],'the identity is no key');assert.deepEqual(faults({recovery:'11111111111111111111111111111111'}),['recovery']);
 assert.deepEqual(faults({recovery:V.canister}),['four different keys']);assert.deepEqual(faults({canister:BRIDGE.operator}),['four different keys']);});
test('no build without the values, or with an engine that has another rule',async()=>{
 await assert.rejects(requireNewBridge({canister:null,recovery:null,creditsFrom:null,creditKey:null}),/missing or wrong in engine\/token\/new-bridge\.js: canister, recovery, creditsFrom, creditKey\. This wallet must not be built or published/);
 const other=NEW_BRIDGE.creditsFrom===V.creditsFrom?{...V,creditsFrom:V.creditsFrom+1}:V;await assert.rejects(requireNewBridge(other),/holder\.wasm was built with .* for credits with two signatures/);
 if(newBridgeFaults(NEW_BRIDGE,BRIDGE.operator).length)await assert.rejects(buildEngine({out:'/nonexistent',quiet:true}),/missing or wrong/);else await requireNewBridge();});
test('the policy addresses are those the new bridge’s own code gives, whatever the order of the keys',()=>{for(const c of Object.values(cases).filter(c=>c!==cases.lookalike)){assert.deepEqual(bridgeAccounts(c.mint,V),[c.oldPolicy,c.policy,c.mint]);assert.equal(bridgeAccounts(c.mint,{...V,canister:V.recovery,recovery:V.canister})[1],c.policy);}
 assert.notEqual(bridgeAccounts(cases.moved.mint,V)[1],cases.lookalike.policy);});

const row={owner:BRIDGE.program,data:['AQI=','base64']};
test('Solana is read in one call; a node that fails, answers something else or leaves an account out is passed over',async()=>{const asked=[];
 const reader=(answers,endpoints=answers.map((_,i)=>'https://n'+i))=>createAccountReader({endpoints:()=>endpoints,fetcher:async(url,o)=>{const b=JSON.parse(o.body);asked.push([url,b]);const v=answers[endpoints.indexOf(url)];if(v instanceof Error)throw v;return Response.json({jsonrpc:'2.0',id:(b.rpc||b).id,...v});}});
 const good={result:{value:[row,null]}};
 assert.deepEqual(await reader([good])(['a','b']),[{owner:BRIDGE.program,data:Uint8Array.of(1,2)},null]);assert.equal(asked.length,1);assert.deepEqual([asked[0][1].method,asked[0][1].params[0]],['getMultipleAccounts',['a','b']]);
 assert.equal((await reader([Error('down'),{error:{code:1}},{result:{value:[row]}},{id:'other',...good},good])(['a','b'])).length,2);
 await assert.rejects(reader([Error('down'),{result:{value:[]}}])(['a','b']),/Solana could not be read.*Nothing was signed/);
 asked.length=0;await reader([good],['https://xmr20.org/api/wallet'])(['a','b']);assert.equal(asked[0][1].action,'walletRpc');});

// The scanner with a stand-in engine: which rule it hands over with a saved log and with the indexer's list.
const id=n=>n.toString(16).padStart(64,'0'),hashOf=h=>id(0x1000+h),TAG=creditRule(V);
async function restored({saved=null,list}){const calls=[];let pool=-1;const height=700;
 const engine={call(q){if(q.op==='poolRestore'){calls.push(q);pool=q.tip;}if(q.op==='reset')pool=-1;if(q.op==='applyBlock'){if(q.pool)pool=q.height;return {records:[],claims:[]};}
  return q.op==='poolSnapshot'?{tip:pool,log:[],payments:[],rules:'open-tokens-1',cosigned:TAG}:q.op==='nativeSnapshot'?{blocks:pool+1}:{};}};
 const fetch=async(url,o)=>{const b=JSON.parse(o.body),h=b.params?.height,ok=v=>({ok:true,status:200,json:async()=>v});
  if(b.method==='get_info')return ok({result:{height,nettype:'fakechain',offline:true}});if(b.method==='get_block_header_by_height')return ok({result:{block_header:{hash:hashOf(h)}}});
  if(b.method==='get_block')return ok({result:{blob:'00',tx_hashes:[],block_header:{hash:hashOf(h),prev_hash:h?hashOf(h-1):id(0)}}});return ok({status:'OK',txs:[]});};
 let progress=null;const s=createChainScanner(engine,{rpc:'http://node',fetch,genesis:hashOf(0),saved,onCheckpoint:p=>{progress=p;},...(list?{ledger:{txs:async()=>({tip:height-1,tipHash:hashOf(height-1),txs:[],rules:'open-tokens-1',...list}),checkpoints:async()=>null}}:{})});
 await s.sync();return {calls,progress};}
test('saved progress keeps the rule it was read under, and it is handed back to the engine',async()=>{const {progress}=await restored({});assert.equal(progress.pool.cosigned,TAG);
 const again=await restored({saved:progress});assert.equal(again.calls[0].cosigned,TAG);const {cosigned,...before}=progress.pool;const older=await restored({saved:{...progress,pool:before}});assert.ok(!('cosigned' in older.calls[0]),'progress of an older wallet names no rule; the engine decides by its height');});
test('the indexer’s list is handed over with the rule it was read under, or with none',async()=>{assert.equal((await restored({list:{cosigned:TAG}})).calls[0].cosigned,TAG);for(const list of [{},{cosigned:null}])assert.ok(!('cosigned' in (await restored({list})).calls[0]));});
