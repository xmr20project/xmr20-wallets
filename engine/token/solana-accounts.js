// Reads a few accounts from Solana, for the check which bridge holds a token (bridge-checks.js). One call per bridge step, only when
// somebody presses Review. Tries the given nodes in turn: `endpoints` is a list or a function that gives it.
import {solanaReadEndpoints,solanaRpcBody} from '../shared/solana-rpc.js';
export function createAccountReader({endpoints=solanaReadEndpoints,fetcher=(...a)=>fetch(...a),timeoutMs=10000}={}){
 return async addresses=>{
  for(const url of typeof endpoints==='function'?endpoints():endpoints)try{
   const id=crypto.randomUUID(),rpc={jsonrpc:'2.0',id,method:'getMultipleAccounts',params:[addresses,{encoding:'base64',commitment:'confirmed'}]};
   const r=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(solanaRpcBody(url,rpc)),credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
   if(!r.ok)continue;const v=await r.json(),rows=v?.id===id&&!v.error?v.result?.value:null;
   if(!Array.isArray(rows)||rows.length!==addresses.length)continue;
   return rows.map(a=>{if(a===null)return null;if(typeof a.owner!=='string'||a.data?.[1]!=='base64')throw Error('account');return {owner:a.owner,data:Uint8Array.from(atob(a.data[0]),c=>c.charCodeAt(0))};});
  }catch{}
  throw Error('Solana could not be read to check this token’s bridge. Nothing was signed. Try again in a minute.');};}
