// Bridges for the Activity page, both directions. Two sources are joined: the receipts this wallet saved when it sent a bridge
// (kind 'token-bridge') and the bridge's own answer, whose ledger lists every credit and return of this account, so bridges made
// before receipts were saved, or in another browser, are listed too. Display only: nothing here moves or signs anything.
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex,hexToBytes,utf8ToBytes,concatBytes} from '@noble/hashes/utils';
export const BRIDGE_RECEIPT='token-bridge';
// Monero blocks a return waits for on the new bridge: its canister pays only what is this deep (its setting `depth`). The bridge's own
// number (10) is for deposits and for tokens still on the old bridge.
export const NEW_BRIDGE_BLOCKS=30;
const HEX32=/^[0-9a-f]{64}$/,SOLANA=/^[1-9A-HJ-NP-Za-km-z]{80,90}$/,BLOCK_MS=120000;
// The Monero record of a deposit names the deposit by this hash of the token's asset id and the deposit's nonce (a bridge rule).
export const creditBinding=(asset,nonce)=>HEX32.test(asset||'')&&HEX32.test(nonce||'')?bytesToHex(sha256(concatBytes(utf8ToBytes('XMR20-DEPOSIT-CREDIT-BINDING-v2\0'),hexToBytes(asset),hexToBytes(nonce)))):null;
export const moneroTx=txid=>HEX32.test(txid||'')?'https://xmrchain.net/tx/'+txid:null;
export const solanaTx=signature=>SOLANA.test(signature||'')?'https://solscan.io/tx/'+signature:null;
const list=v=>Array.isArray(v)?v:[];
const digits=v=>/^\d+$/.test(String(v??''))?String(v):null;
// receipts: this wallet's saved receipts. bridge: {ownerKey, tip, confirmations, credits, redemptions, assets, burns}, or null while
// it has not been read. Returns rows: {id, kind, symbol, mint, amount (atomic units), decimals, status, tone, at, exact, links}.
export function bridgeRows({receipts=[],accountId,bridge=null,now=Date.now()}){
 const saved=list(receipts).filter(r=>r?.kind===BRIDGE_RECEIPT&&r.accountId===accountId),rows=[];
 const assets=list(bridge?.assets),byAsset=new Map(assets.map(a=>[a.asset,a])),byMint=new Map(assets.map(a=>[a.mint,a]));
 const need=Number(bridge?.confirmations)||10,tip=Number(bridge?.tip)||0,mine=v=>list(v).filter(x=>x?.owner&&x.owner===bridge?.ownerKey);
 const seen=(height,most=need)=>Number.isSafeInteger(height)&&tip>=height?Math.min(tip-height+1,most):0;
 const when=height=>Number.isSafeInteger(height)&&tip>=height?now-(tip-height)*BLOCK_MS:null;
 const add=(kind,o)=>rows.push({kind,decimals:6,...o,links:o.links.filter(l=>l.href)});
 // To Monero.
 const credits=mine(bridge?.credits).filter(c=>Number(c.kind)===1),used=new Set();
 for(const r of saved.filter(r=>r.direction==='deposit')){
  const asset=byMint.get(r.mint)?.asset||r.asset,binding=creditBinding(asset,r.nonce);
  const c=credits.find(c=>!used.has(c)&&(c.txid===r.credit||c.binding===binding||c.binding===r.nonce));if(c)used.add(c);
  const n=c?seen(c.height):0,done=n>=need;
  add('deposit',{id:r.id,symbol:r.symbol,mint:r.mint,decimals:r.decimals??6,amount:digits(c?.amount)||digits(r.raw),at:r.created,exact:true,tone:done?'done':'wait',
   status:done?'Arrived':c?`Confirming · ${n}/${need}`:'On its way to Monero',links:[{label:'Solana',href:solanaTx(r.signature)},{label:'Monero',href:moneroTx(c?.txid||r.credit)}]});}
 for(const c of credits)if(!used.has(c)){const a=byAsset.get(c.asset);if(!a)continue;const n=seen(c.height),done=n>=need;
  add('deposit',{id:'credit-'+c.txid,symbol:a.symbol,mint:a.mint,decimals:a.decimals??6,amount:digits(c.amount),at:when(c.height),exact:false,tone:done?'done':'wait',
   status:done?'Arrived':`Confirming · ${n}/${need}`,links:[{label:'Monero',href:moneroTx(c.txid)}]});}
 // To Solana: one row per Monero burn. An order whose burn was never sent has no transaction and is not listed.
 const returns=new Map(),join=(txid,o)=>{if(HEX32.test(txid||''))returns.set(txid,{...(returns.get(txid)||{}),...Object.fromEntries(Object.entries(o).filter(([,v])=>v!=null))});};
 for(const r of saved.filter(r=>r.direction==='return'))join(r.txid,{id:r.id,mint:r.mint,symbol:r.symbol,decimals:r.decimals,amount:digits(r.raw),at:r.created,exact:true,two:r.two?true:null});
 for(const b of list(bridge?.burns)){const a=byAsset.get(b.asset);join(b.txid,{mint:a?.mint,symbol:b.symbol||a?.symbol,decimals:a?.decimals,amount:digits(b.amount),at:b.created,exact:b.created?true:null});}
 for(const x of mine(bridge?.redemptions)){const a=byAsset.get(x.asset);if(a)join(x.txid,{mint:a.mint,symbol:a.symbol,decimals:a.decimals,amount:digits(x.amount),height:x.height});}
 for(const a of assets)for(const p of list(a.payouts))join(p.txid,{mint:a.mint,symbol:a.symbol,decimals:a.decimals,amount:digits(p.amount),payout:p});
 for(const [txid,r] of returns){const p=r.payout,deep=Math.max(need,NEW_BRIDGE_BLOCKS),wait=r.two?deep:need,n=r.height!=null?seen(r.height,deep):Math.min(Number(p?.confirmations)||0,deep);
  const paid=p?.status==='paid',fee=!paid&&p?.feeDue&&!p.feePaid;
  add('return',{id:r.id||'burn-'+txid,symbol:r.symbol,mint:r.mint,decimals:r.decimals??6,amount:r.amount,at:r.at??when(r.height),exact:Boolean(r.exact),tone:paid?'done':fee?'warn':'wait',
   status:paid?'Arrived on Solana':fee?'Waiting for the bridge fee':n>=deep?'Paying out on Solana':n>=wait?'Waiting for the payout':n>0?`Confirming · ${n}/${wait}`:'Sent on Monero',links:[{label:'Monero',href:moneroTx(txid)}]});}
 return rows.filter(r=>r.amount&&r.symbol);
}
