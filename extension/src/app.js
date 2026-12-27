// Private transfers in the popup's home holdings (any Solana token the private balance holds). Uses the popup's own helpers
// (show, on, run, esc, account, openSendHub, paintBalances, cache, nativeUsd, compactTokenBalance, icon, usd), which exist
// by the time any of these functions runs. Stored per Solana address: {on, solRaw, wxmrRaw, tokens, at}; nothing secret.
const PB_KEY='xmr20-private-balance';let pbState={},pbMod=null;const pbAt={};
const pbLoad=()=>pbMod??=import(chrome.runtime.getURL('private-balance.js'));
function pbHost(){return {show,on,run,esc,account,back:openSendHub,onStatus:pbSave,onlyHeld:true,withdrawTo:account()?.sol||true};}
function pbOpen(){void pbLoad().then(m=>m.openPrivate(pbHost())).catch(e=>toast(String(e?.message||e)));}
// Other tokens: what the private balance holds besides SOL and wXMR (mint, symbol, decimals, amount), for the home rows.
const PB_RAW=/^\d{1,30}$/,PB_MINT=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const pbTokens=st=>(st.balances||[]).filter(b=>b&&b.symbol!=='SOL'&&b.symbol!=='wXMR'&&PB_MINT.test(b.mint||'')&&PB_RAW.test(b.amountRaw||'')&&BigInt(b.amountRaw)>0n&&Number.isInteger(b.decimals)&&b.decimals>=0&&b.decimals<=18).slice(0,50).map(b=>({mint:b.mint,symbol:String(b.symbol||'').slice(0,12)||b.mint.slice(0,4),decimals:b.decimals,amountRaw:b.amountRaw}));
async function pbSave(address,st){if(!address||!st)return;const sol=st.balances?.find(b=>b.symbol==='SOL'),wxmr=st.balances?.find(b=>b.symbol==='wXMR');
 pbState={...pbState,[address]:st.registered?{on:true,solRaw:sol?.amountRaw??null,wxmrRaw:wxmr?.amountRaw??'0',tokens:pbTokens(st),at:Date.now()}:{on:false,at:Date.now()}};
 try{await chrome.storage.local.set({[PB_KEY]:pbState});}catch{}
 // The home list repaints only while no dialog is open; repaint once the private balance screen closes.
 if(modal.open)modal.addEventListener('close',()=>paintBalances(),{once:true});else paintBalances();}
// Refresh: accounts that turned it on (at most once a minute); accounts never checked, or found off more than a day ago,
// get one background check, so a balance turned on elsewhere or before this version still shows up.
function pbRefresh(a){if(!a?.sol||!a.solSecret)return;const s=pbState[a.sol],now=Date.now();if(s&&!s.on&&now-s.at<86400000)return;if(now-(pbAt[a.sol]||0)<60000)return;pbAt[a.sol]=now;
 void pbLoad().then(m=>m.privateStatus(a)).then(st=>pbSave(a.sol,st)).catch(()=>{pbAt[a.sol]=now-45000;});}
const pbFresh=s=>s&&s.solRaw!=null&&Date.now()-s.at<600000;
function pbRow(id,coin,name,raw,decimals,symbol,quote,s){const known=raw!=null,value=known?nativeUsd(raw,decimals,quote):null;
 const note=!known?'Updating private balance…':pbFresh(s)?'Amount hidden on chain':'Last known balance';
 return `<button class="asset" id="asset-${id}">${coin}<span class="asset-info"><strong>${esc(name)}</strong><small>Private balance</small></span><span class="asset-value" title="${esc(known?raw:'')}">${esc(known?compactTokenBalance(raw,decimals)+' '+symbol:'— '+symbol)}<small class="asset-usd">${value===null?'Value unavailable':usd(value)}</small><small>${esc(note)}</small></span></button>`;}
function pbRows(a){const s=a?.sol&&pbState[a.sol];
 if(!s?.on)return a?.sol&&a.solSecret?`<button class="asset" id="asset-private-open"><span class="coin sol">${icon('sol')}</span><span class="asset-info"><strong>Private transfers</strong><small>Send SOL and Solana tokens privately</small></span><span class="asset-value">${esc(s?'Off':'Open')}</span></button>`:'';
 let html=pbRow('private-sol',`<span class="coin sol">${icon('sol')}</span>`,'Solana · Private',s.solRaw,9,'SOL',cache.nativePrices?.sol,s);
 if(s.wxmrRaw&&s.wxmrRaw!=='0')html+=pbRow('private-wxmr','<span class="coin xmr">M</span>','Wrapped Monero · Private',s.wxmrRaw,12,'wXMR',cache.nativePrices?.xmr,s);
 for(const [i,t] of (Array.isArray(s.tokens)?s.tokens:[]).entries())html+=pbRow('private-token-'+i,`<span class="coin"><span class="coin-fallback">${esc(t.symbol.slice(0,2))}</span></span>`,t.symbol+' · Private',t.amountRaw,t.decimals,t.symbol,null,s);
 return html;}
// wXMR is valued at the XMR price (1:1, redeemable at wxmr.io). An unknown private balance makes the total partial, never zero.
function pbTotal(p,a){const s=a?.sol&&pbState[a.sol];if(!s?.on)return p;if(s.solRaw==null)return {...p,partial:true};
 const v1=nativeUsd(s.solRaw,9,cache.nativePrices?.sol),v2=s.wxmrRaw&&s.wxmrRaw!=='0'?nativeUsd(s.wxmrRaw,12,cache.nativePrices?.xmr):0;
 if(v1===null||v2===null)return {...p,partial:true};const unpriced=Array.isArray(s.tokens)&&s.tokens.length>0;return {...p,value:(p.value??0)+v1+v2,coverage:(p.coverage||0)+1,lastKnown:p.lastKnown||!pbFresh(s),...(unpriced?{partial:true}:{})};}
function pbScope(a){return (a?.sol&&pbState[a.sol]?.on?'SOL (public and private)':'SOL')+' + synced XMR + XMR20 · Pending inscriptions excluded';}
void (async()=>{try{pbState=(await chrome.storage.local.get(PB_KEY))[PB_KEY]||{};}catch{pbState={};}paintBalances();})();

import {quoteSwap as swQuote,buildSolToWxmrSwap,solText as swSolText,wxmrText as swWxmrText,maxSwapLamports as swMaxLamports,SLIPPAGE_BPS as SW_SLIPPAGE,WXMR_MINT as SW_WXMR_MINT} from '../../engine/shared/website/sol-wxmr-swap.js';
import {collectiblesPage,bindCollectibles,syncCollectibles,collectibleView,bindCollectibleView,collectibleOk} from "./mordinals/mordinals.js";
import {verifyXmrTextSignature} from './xmr-text-signature.js';
import {approveRecord as approveXmr721Record} from "./mordinals/xmr721-records.js";
import {openMordinals} from "./mordinals/mordinals.js";
import {createJointCreditPreview} from '../../engine/shared/joint-credit-preview.js';
import {fastSendEnabled} from '../../engine/shared/joint-deployment.js';
import {createNativePopupFlow} from './native-popup-flow.js';
import {createNativeSwapPage} from './native-swap-page.js';
import {nativeTokenMetadata,nativeHoldingsKey,nativeHoldingRow} from '../../engine/shared/native-token-holdings.js';
import {createPublicBalanceReader,cachedSolBalance,saveSolBalance} from '../../engine/shared/public-balance.js';
import {createRefreshLanes} from './refresh-lanes.js';
import {cachedPortfolio,savePortfolio,portfolioDisplay} from './portfolio-cache.js';
import {cachedWalletHoldings,cacheWalletHoldings} from '../../engine/shared/holdings.js';
import {loadSolanaHoldings,solanaDisplayRows} from '../../engine/shared/solana-holdings.js';
import {maxControl,fillMaximum,maximumRaw,TOKEN_TRANSFER_LIMIT} from '../../engine/token/max-amount.js';
import {solanaMaximum,solanaTokenMaximum} from '../../engine/shared/solana-max.js';
import {createBridgeUI} from './bridge-ui.js';
import {BRIDGE_RECEIPT,bridgeRows} from './bridge-activity.js';
import {activityPage,explorePage,settingsPage,receiptRow,bridgeRow,rowButton,tokenCard} from './wallet-pages.js';
import {isBridgeHolding} from '../../engine/shared/joint-wallet-assets.js';
import {legacyBridgeRecoveries,legacyRecoveryHTML} from './legacy-bridge-recovery.js';
import {createJointHoldings,isJointHolding,replaceHoldingSource,jointIncomingStatus,jointIncomingHelp} from '../../engine/shared/joint-holdings.js';
import {pendingDebits,cancellationConfirmed,balanceRejection} from './pending-debits.js';
import {tokenImage,tokenGroups,createTokenImageClient,compactTokenBalance} from '../../engine/shared/token-display.js';
import {sendFieldState} from './send-fields.js';
import {createNativePriceClient,nativeUsd,walletPortfolio,walletPortfolioEstimate} from '../../engine/shared/native-prices.js';
import {checkTransferAmount,validateTransferQuote} from './transfer-quote.js';
import {createPriceClient,tokenUsd,tokenPortfolio,usd,currentQuote} from '../../engine/shared/prices.js';
import {normalizePreferences,idleExpired,AUTO_LOCK_OPTIONS,timeoutLabel} from '../../engine/shared/preferences.js';
import {createWorkerClient} from '../../engine/token/worker-client.js';
import {createNativeScanCache,nativeScanKey} from '../../engine/token/native-scan-cache.js';
import {createGlide,reportOf} from './sync-glide.js';
import {MONERO_NODES,preferredMoneroNode,moneroNodeLabel,moneroNodeHost,scanProgress,scanEtaLabel} from '../../engine/monero/monero-node.js';
import {resolveWalletRestoreHeight,XMR20_MONERO_START} from './monero-birthday.js';
import {restoreHeightForDate} from './restore-height.js';
import {matchingOrdinaryReceipt} from './ordinary-payment-status.js';
import {createScanLane} from './shared-wallet-scan.js';
import {loadPending,pendingGroups} from '../../engine/shared/pending.js';
import {prepareSolanaTokenSend} from './sol-token-send.js';
import {Keypair,PublicKey,bs58,solanaConnection,checkMoneroAddress,solAddress,importSol,amount,units,encryptVault,decryptVault,loadWalletHoldings,connection,prepareSolSend,signSolSend,sendSolSigned,jsonFetch,login,walletRequest,validateTransfer,linkSolanaKey} from '../../engine/shared/core.js';
const jointHoldings=typeof __XMR20_JOINT_TRANSFERABLE_REVIEW__!=='undefined'&&__XMR20_JOINT_TRANSFERABLE_REVIEW__?createJointHoldings():null;
const privateBridgeTest=typeof __XMR20_JOINT_PRIVATE_TEST__!=='undefined'&&__XMR20_JOINT_PRIVATE_TEST__&&!(typeof __XMR20_JOINT_WALLET_TEST__!=='undefined'&&__XMR20_JOINT_WALLET_TEST__);
// XMR20 Open/Private tokens + private bridge. Inert unless the build defines __XMR20_PRIVATE_FORMAT_TEST__.
import {createPrivateFormat} from './token-format.js';
import {configureSolanaRpc,solanaSendEndpoint,solanaReadEndpoints,solanaRpcLabel,checkSolanaRpc} from '../../engine/shared/solana-rpc.js';
import {readWxmrBalance,openWxmr,openSwap,confirmed} from './wxmr-screens.js';
const privateFormatTest=typeof __XMR20_PRIVATE_FORMAT_TEST__!=='undefined'&&__XMR20_PRIVATE_FORMAT_TEST__;
let privateFormat=null;const pf=()=>privateFormatTest?(privateFormat??=createPrivateFormat({account,oneShot,scanTurn:scanTurns.tokens,workerClient:createWorkerClient,store,secret:()=>password,show,on,run,toast,esc,amount,units,compactTokenBalance,importSol,same,$,walletXmr:()=>cache.xmr?.address===account()?.xmr?cache.xmr:null,render:()=>{if(vault&&(screen==='home'||screen==='activity'))render();},onActivity:saveBridge,onScan:()=>paintRowSync(),close:()=>{modal.close();modal.innerHTML='';},tokenIcon:mint=>tokenImage(mint),solBalance:()=>(/^\d+$/.test(String(cache.sol??''))?cache.sol:null),feeUsd:(piconero,lamports)=>{const x=nativeUsd(piconero,12,cache.nativePrices?.xmr),s=nativeUsd(lamports,9,cache.nativePrices?.sol);return x===null||s===null?null:usd(x+s);},usdOf:(mint,amountRaw)=>{const v=tokenUsd({mint,amountRaw},currentQuote(cache.prices,mint));return v===null?null:usd(v);},
 // The token screen's split uses this account's Monero wallet (native worker
 // prepareSplit: one transaction to itself leaving 3 coins, behind the XMR20 coin guard; relay sends only that review).
 splitXmr:{prepare:async()=>{const e=epoch;const client=await nativeOpen(e);await nativeSync(e,client);same(e);return client.call('prepareSplit',{node:nodeFor(),carrierLookup:'local'},150000);},
  checkCoins:async()=>{const e=epoch;const client=await nativeOpen(e);same(e);return client.call('checkCarriers',{node:nodeFor(),carrierLookup:'node'},150000);},
  relay:async review=>{const a=account(),client=native;if(!client?.alive||nativeId!==a?.id)throw Error('The Monero wallet was closed before approval. Review again; nothing was sent.');const sent=await client.call('relay',{reviewId:review.id},180000);forgetXmr(a.xmr);void autoCatchUp();return sent;}}})):null;
const tokenImages=createTokenImageClient();
const nativeTokenSends=typeof __XMR20_NATIVE_MARKET__!=='undefined'&&__XMR20_NATIVE_MARKET__;
const nativeSpendRecovery=typeof __XMR20_NATIVE_SPEND_PROTECTION__!=='undefined'&&__XMR20_NATIVE_SPEND_PROTECTION__;
const priceClient=createPriceClient({ttl:15000,onMetadata:rows=>void tokenImages.load(rows).then(()=>paintBalances())}),nativePriceClient=createNativePriceClient({ttl:15000}),readSolBalance=createPublicBalanceReader({endpoints:solanaReadEndpoints}),balanceReads=createRefreshLanes();
const $=s=>document.querySelector(s),app=$('#app'),modal=$('#modal');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={send:'M21 3 9 15m12-12-7 19-5-7-7-5 19-7',swap:'M3 7h16l-4-4m6 14H5l4 4M19 7l-4 4M5 17l4-4',receive:'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM20 15v6h-5',home:'m3 10 9-7 9 7v11h-6v-7H9v7H3z',clock:'M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',search:'m16 16 5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',settings:'M4 7h16M4 17h16M8 4v6M16 14v6',expand:'M15 3h6v6M21 3l-8 8M9 21H3v-6M3 21l8-8',refresh:'M20 7a9 9 0 1 0 1 9M20 2v5h-5',lock:'M6 10V7a6 6 0 0 1 12 0v3M4 10h16v12H4zM12 14v4',info:'M12 10v6M12 7h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',sol:'M5 6h14l-3 3H2zM5 11h14l3 3H8zM5 16h14l-3 3H2z',repeat:'m17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',copy:'M8 8h13v13H8zM16 8V3H3v13h5'};
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.info}"/></svg>`;
const store={async get(k){if(globalThis.chrome?.storage)return (await chrome.storage.local.get(k))[k];return JSON.parse(localStorage.getItem(k)||'null');},async set(k,v){if(globalThis.chrome?.storage)await chrome.storage.local.set({[k]:v});else localStorage.setItem(k,JSON.stringify(v));}};
let vault=null,password='',box=null,activeId='',screen='home',epoch=0,runSequence=0,busy=false,priceRefreshId=0,lastActive=Date.now(),native=null,nativeId='',refreshId=0,cache={sol:null,xmr:null,rows:[],complete:false,loading:false,note:''},clients=new Set();
const scanCache=createNativeScanCache(),scanTurns=xmr20ScanTurn();let scan={startedAt:0,start:null,node:''};
const nativeOpenLane=createScanLane(),nativeSyncLane=createScanLane(),nativeProgressListeners=new Set();
// A scan is bounded by inactivity, not total time: progress messages renew it.
let refreshTurnAt=0;const SYNC_EVERY_MS=600000,LAST_SYNC_KEY='xmr20-last-sync';let lastSyncAt=0,syncWait=false,syncBusy=0,syncEpoch=-1;
let homeTab='tokens';
const SYNC_IDLE_MS=3*60000;
const nodeFor=()=>preferredMoneroNode(preferences);
const bridgeUI=createBridgeUI({notifyReturn:message=>{if(globalThis.chrome?.runtime?.id)void chrome.runtime.sendMessage({channel:'xmr20-return-watch',...message}).catch(()=>{});},tokenImage,account:()=>account(),rows:()=>cache.displayScope===account()?.sol+':'+account()?.xmr?cache.rows:[],refreshHoldings:()=>refresh({forceHoldings:true}),vault:()=>vault,same,show,on,run,record,persist,oneShot,esc,modal,isBusy:()=>busy,settings:()=>{modal.close();screen='settings';render();}});
let ownLockSignal=null,lastLockSignal=null,sessionId=null,sessionSnapshots={},preferences=normalizePreferences(null),nativePopup=null,sendPreview=null,setupRead=null;
// The Solana node chosen in Settings (none = the free public nodes); balance reads and sends follow it.
configureSolanaRpc(()=>preferences.solanaRpc);
async function session(action,data={}){if(!globalThis.chrome?.runtime?.id)return null;const response=await chrome.runtime.sendMessage({channel:'wallet-session',action,id:sessionId,...data});if(response?.error)throw Error(response.error);return response?.value??null;}
async function establishSession(generation,signal=lastLockSignal){if(generation!==epoch)throw Error('Wallet locked.');const result=await session('open',{password,box,activeId,lockSignal:signal});if(generation!==epoch)throw Error('Wallet locked.');sessionId=result?.id||null;lastActive=result?.lastActive||Date.now();sessionSnapshots=result?.snapshots||{};}
function rememberSession(){if(!sessionId)return;if(cache.xmr)sessionSnapshots[cache.xmr.address]=cache.xmr;void session('remember',{activeId,snapshot:cache.xmr}).catch(()=>{});}
// The XMR balance of a wallet's last sync is kept encrypted (private-journal.js), so it shows at once at the next opening.
// Until the wallet has synced again it is marked `saved`: it is shown with its time, and every send syncs first anyway.
const keptXmrOf=x=>({address:x.address,balanceRaw:String(x.balanceRaw),unlockedRaw:String(x.unlockedRaw),otherRaw:String(x.otherRaw??'0'),updatedAt:new Date(x.updatedAt).getTime(),restoreHeight:vault?.accounts.find(a=>a.xmr===x.address)?.height??0});
function keepXmr(x){if(x?.address&&/^\d+$/.test(String(x.balanceRaw))&&/^\d+$/.test(String(x.unlockedRaw)))void pf()?.keepXmr(x.address,keptXmrOf(x));}
function forgetXmr(address){cache.xmr=null;delete sessionSnapshots[address];void pf()?.keepXmr(address,null);}
async function showKeptXmr(){
 const e=epoch,a=account();if(!a?.xmrSeed||cache.xmr||!pf())return;let kept;try{kept=await pf().keptXmr();}catch{return;}if(e!==epoch||!vault)return;
 for(const b of vault.accounts){const x=kept[b.xmr];if(b.xmrSeed&&!sessionSnapshots[b.xmr]&&x?.address===b.xmr&&x.restoreHeight===b.height&&[x.balanceRaw,x.unlockedRaw,x.otherRaw].every(v=>/^\d{1,22}$/.test(v))&&Number.isSafeInteger(x.updatedAt))sessionSnapshots[b.xmr]={...x,saved:true};}
 if(!cache.xmr&&account()?.id===a.id&&sessionSnapshots[a.xmr]){cache.xmr=sessionSnapshots[a.xmr];if(screen==='home')render();if($('#sync-state')&&!busy)nativePanel();}
}
async function resumeSession(){const generation=epoch,result=await session('resume');if(!result||!box)return;const unlocked=await decryptVault(box,result.password);if(generation!==epoch)return;sessionId=result.id;const still=await session('check');if(!still||generation!==epoch){sessionId=null;return;}vault=unlocked;password=result.password;activeId=result.activeId;lastActive=still.lastActive;sessionSnapshots=result.snapshots||{};cache.xmr=sessionSnapshots[account()?.xmr]||null;epoch++;applyDefaultRestoreHeights();}

const activityChannel=new BroadcastChannel('xmr20-wallet-activity');let lastActivityBroadcast=0;
activityChannel.onmessage=({data})=>{if(data?.type==='activity'&&Number.isSafeInteger(data.at)&&data.at<=Date.now()+1000&&data.at>=Date.now()-5000)lastActive=Math.max(lastActive,data.at);};
const sameBox=(a,b)=>!a&&!b||!!a&&!!b&&['version','kdf','iterations','salt','iv','ciphertext'].every(k=>a[k]===b[k]);
const account=()=>vault?.accounts.find(a=>a.id===activeId)||vault?.accounts[0];
let toastTimer;function toast(text){$('#toast').textContent=text;$('#toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),3200);}
function on(id,fn){const el=$('#'+id);if(el)el.onclick=fn;}
function endWorkers(){setupRead?.abort(Error('Wallet setup closed.'));setupRead=null;sendPreview?.close();sendPreview=null;nativePopup?.close();nativePopup=null;balanceReads.clear();jointHoldings?.clear();bridgeUI.clear();for(const c of clients)c.close();clients.clear();native=null;nativeId='';}
function lock(propagate=true){privateFormat?.reset();if(propagate){ownLockSignal=crypto.randomUUID();void store.set('xmr20-lock-signal',ownLockSignal).catch(()=>{});}epoch++;runSequence++;refreshId++;endWorkers();vault=null;password='';sessionId=null;sessionSnapshots={};cache={sol:null,xmr:null,rows:[],complete:false,loading:false,note:''};modal.close();modal.innerHTML='';busy=false;render();}
function checkIdle(){if((vault||modal.open)&&idleExpired(lastActive,Date.now(),preferences.autoLockMinutes)){lock();return true;}return false;}
function userActivity(event){if(!event.isTrusted||checkIdle())return;lastActive=Date.now();if(lastActive-lastActivityBroadcast>=1000){activityChannel.postMessage({type:'activity',at:lastActive});lastActivityBroadcast=lastActive;if(sessionId){const generation=epoch;void session('touch').then(value=>{if(!value&&generation===epoch)lock(false);}).catch(()=>{if(generation===epoch)lock();});}}}
for(const type of ['pointerdown','pointermove','keydown','wheel','touchstart'])document.addEventListener(type,userActivity,{passive:true,capture:true});
setInterval(checkIdle,1000);
function wakeRefresh(){if(!document.hidden&&!checkIdle()&&vault){if(!modal.open&&!busy&&syncDue())void syncNow();else void refreshPrices({force:true});}}
window.addEventListener('focus',wakeRefresh);document.addEventListener('visibilitychange',wakeRefresh);
setInterval(()=>{if(vault&&!document.hidden&&!checkIdle()){void refreshPrices({force:true});if(!modal.open&&!busy&&syncDue())void syncNow();}},15000);
window.addEventListener('pagehide',()=>lock(false));
function storageChanged(changes,area){if(area!=='local')return;if(changes['xmr20-preferences']){preferences=normalizePreferences(changes['xmr20-preferences'].newValue);if(!checkIdle()&&vault&&screen==='settings')render();}if(changes['xmr20-vault']&&!sameBox(changes['xmr20-vault'].newValue,box)){box=changes['xmr20-vault'].newValue||null;lock(false);}if(changes['xmr20-lock-signal']){lastLockSignal=changes['xmr20-lock-signal'].newValue;if(lastLockSignal!==ownLockSignal)lock(false);}}
if(globalThis.chrome?.storage){chrome.storage.onChanged.addListener(storageChanged);void chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});}else window.addEventListener('storage',event=>{if(['xmr20-vault','xmr20-lock-signal','xmr20-preferences'].includes(event.key))storageChanged({[event.key]:{newValue:event.newValue?JSON.parse(event.newValue):null}},'local');});
async function writeBox(next,{replace=false,generation=epoch}={}){
 return navigator.locks.request('xmr20-vault-write',async()=>{
  const current=await store.get('xmr20-vault');if(generation!==epoch)throw Error('Wallet locked.');
  if(!replace&&!sameBox(current,box)){box=current||null;lock(false);toast('Wallet changed in another window. Unlock again.');throw Error('Wallet changed.');}
  const previous=box;box=next;try{await store.set('xmr20-vault',next);}catch(error){box=previous;throw error;}
 });
}
async function persist(){const generation=epoch,data=vault,pw=password;const next=await encryptVault(data,pw);if(generation!==epoch)throw Error('Wallet locked.');await writeBox(next,{generation});}
function show(title,body){setupRead?.abort(Error('Wallet setup closed.'));setupRead=null;sendPreview?.close();sendPreview=null;modal.innerHTML=`<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button id="close" aria-label="Close">×</button></div><div class="modal-body">${body}</div><div class="modal-foot"><p class="error" id="error" role="alert"></p></div>`;layoutModal();if(!modal.open)modal.showModal();on('close',()=>{if(!busy){modal.close();modal.innerHTML='';paintBalances();}});}
// The body scrolls while progress, the trailing action buttons and errors stay
// in view at short popup heights. Elements keep their ids and handlers.
function layoutModal(){
 const body=modal.querySelector(':scope > .modal-body'),foot=modal.querySelector(':scope > .modal-foot');if(!body||!foot)return;
 const moved=[];let seenButton=false;
 for(let el=body.lastElementChild;el;el=el.previousElementSibling){
  const button=el.matches('button.wide,button.text-btn,button.primary,button.secondary'),status=el.matches('p#progress,p.busy'),note=el.matches('p.subtle,p.notice')&&seenButton;
  if(!button&&!status&&!note)break;
  if(button)seenButton=true;moved.unshift(el);
 }
 if(!seenButton)return;
 foot.prepend(...moved);foot.classList.add('has-actions');
}
modal.addEventListener('cancel',event=>{if(busy)event.preventDefault();else{bridgeUI.clear();modal.innerHTML='';}});
modal.addEventListener('close',()=>{if(modal.open)return;setupRead?.abort(Error('Wallet setup closed.'));setupRead=null;bridgeUI.clear();nativePopup?.close();nativePopup=null;});
async function run(fn){if(busy)return;busy=true;const e=epoch,task=++runSequence;const buttons=[...modal.querySelectorAll('button:not([data-keep]),input,textarea,select')];buttons.forEach(b=>b.disabled=true);if($('#error'))$('#error').textContent='';try{await fn(e);}catch(error){if(e===epoch){if($('#progress'))$('#progress').textContent='';if($('#error'))$('#error').textContent=error.message||'Could not complete. Try again.';else toast(error.message);}}finally{if(task===runSequence){busy=false;buttons.forEach(b=>b.disabled=b.dataset.disabled==='true');}}}
function same(e){if(e!==epoch||!vault)throw Error('Wallet changed or locked.');}
// Wallets imported before the XMR20-start default have restore height 0 and would scan the whole chain.
// Move them (once) to the XMR20 start; a height the user chose explicitly, including 0, is kept. Their old block-0
// scan checkpoint is removed because saved progress is keyed by restore height.
// Incoming XMR that is not spendable yet, from the last sync (scanner summary v1): still in the transaction
// pool, or in a block with fewer than 10 confirmations. Change from this wallet's own sends is not included.
function receivingXmr(x=cache.xmr){
 const i=x?.incoming;if(!i||!(i.count>0))return null;let pending=0n,confirming=0n;
 try{pending=BigInt(i.pendingRaw||'0');confirming=BigInt(i.confirmingRaw||'0');}catch{return null;}
 const total=pending+confirming;if(total<=0n)return null;
 const n=Number.isSafeInteger(i.minConfirmations)?Math.max(0,Math.min(i.minConfirmations,9)):0;
 const status=pending>0n?'Waiting for its first confirmation, usually about 2 minutes.':n+' of 10 confirmations · spendable in about '+((10-n)*2)+' min.';
 return {total,amount:'+'+compactTokenBalance(total.toString(),12)+' XMR',status};
}
// A catch-up sync when the wallet opens, unlocks or switches account, and on Refresh, so XMR shows without pressing Sync
// (Monero and XMR20 on Monero sync together, from the last sync). For a wallet with saved scan progress
// (it resumes there) or one that starts at or after the XMR20 start (a short first scan); not more than once a minute, and
// never while another task runs.
async function autoCatchUp({force=false}={}){
 const a=account(),e=epoch;if(!a?.xmrSeed||busy||modal.open)return;
 if(!force&&!cache.xmr?.saved&&cache.xmr?.address===a.xmr&&Number.isSafeInteger(cache.xmr.updatedAt)&&Date.now()-cache.xmr.updatedAt<SYNC_EVERY_MS)return;
 const key=nativeScanKey(a),saved=key?await scanCache.load(key):null;
 if(!saved&&!(a.height>=XMR20_MONERO_START))return;
 xmrSyncBegins();
 try{const result=await nativeSync(e,await nativeOpen(e));if(e===epoch&&account()?.id===a.id&&result&&screen==='home')render();}catch{/* the manual Sync button reports problems */}
 finally{xmrSyncEnds();}
}
function applyDefaultRestoreHeights(){
 let changed=false;
 for(const a of vault?.accounts||[]){
  if(!a.xmrSeed||a.height!==0||a.heightChosen)continue;
  const oldKey=nativeScanKey(a);a.height=XMR20_MONERO_START;changed=true;if(oldKey)void scanCache.clear(oldKey);
 }
 if(changed)void persist().catch(()=>{});
 return changed;
}
function short(a){return a?a.slice(0,6)+'…'+a.slice(-5):'Not connected';}
// A terminated worker (deadline, load failure, lock) removes itself from the
// live set and from `native`, so the next click opens a fresh worker instead of
// posting to a dead one.
function workerClient(file,hooks={}){const client=createWorkerClient(file,{onProgress:renderScanProgress,...hooks,onDead:()=>{clients.delete(client);if(native===client){native=null;nativeId='';}hooks.onDead?.();}});clients.add(client);return client;}
function renderScanProgress(p){
 for(const listener of nativeProgressListeners)listener(p);
 const el=$('#progress');if(!el||!p||typeof p!=='object')return;
 if(sendPreparing&&!(Number.isSafeInteger(p.height)&&Number.isSafeInteger(p.target)&&p.target-p.height>60)){if(p.node)scan.node=p.node;el.textContent='Preparing…';return;}
 if(p.node)scan.node=p.node;
 if(p.phase==='opening'){el.textContent='Connecting to another Monero node…';return;}
 if(p.phase==='retrying'){el.textContent=`Connection interrupted at block ${(p.height||0).toLocaleString()}. Retrying with ${moneroNodeLabel(p.node)} in ${Math.max(1,Math.round((p.wait||0)/1000))} s (retry ${p.retry})… Progress is saved.`;return;}
 if(!Number.isSafeInteger(p.height)||!Number.isSafeInteger(p.target)){el.textContent='Scanning Monero'+(scan.node?' with '+moneroNodeLabel(scan.node):'')+'. Keep this window open.';return;}
 if(!scan.startedAt||scan.start!==p.start)scan={...scan,startedAt:Date.now(),start:p.start};
 const s=scanProgress({height:p.height,target:p.target,start:p.start,startedAt:scan.startedAt});if(!s)return;
 el.textContent=`${$('#sync-state')?'':`Scanning Monero · ${s.percent}% · `}${s.left.toLocaleString()} blocks left${s.eta!==null?' · '+scanEtaLabel(s.eta):''}${scan.node?' · '+moneroNodeLabel(scan.node):''}`;
}
// Scan with the preferred node, failing over automatically. The result records
// which node finished so review and relay stay on the same chain view.
// Send and Max: a wallet that synced in the last minute is used as it is (the worker refuses one more than 2 blocks
// behind; it then catches up once and the call is repeated). While sendPreparing is set the scan says "Preparing…".
let sendPreparing=0;
async function readyToSend(e){sendPreparing++;try{const client=await nativeOpen(e);if(client.syncedAt&&Date.now()-client.syncedAt<60000)await nativeSyncLane.run(client,async()=>{});else await nativeSync(e,client);return client;}finally{sendPreparing--;}}
async function callSynced(e,client,method,params){try{return await client.call(method,params,120000);}catch(error){if(!/sync incomplete/i.test(error?.message||''))throw error;sendPreparing++;try{await nativeSync(e,client);}finally{sendPreparing--;}return client.call(method,params,120000);}}
// The percentage starts with the opening of the wallet, not with the first block.
function xmrSyncBegins(){if(!xmrSyncing++)xmrGlide.start();}
function xmrSyncEnds(){if(--xmrSyncing)return;xmrGlide.stop();xmrRowNote(xmrNote());paintRowSync();}
async function nativeSync(e,client=null){xmrSyncBegins();try{return await nativeSyncOnce(e,client);}finally{xmrSyncEnds();}}
async function nativeSyncOnce(e,client){const c=client||await nativeOpen(e);return nativeSyncLane.run(c,async()=>{same(e);scan={startedAt:0,start:null,node:''};let result=await c.call('sync',{node:c.opened?.node||nodeFor(),failover:true},SYNC_IDLE_MS,{idle:true});if(c.checkpointSaved)await c.checkpointSaved;same(e);
 // Once per opened Monero wallet, the worker's local coin check (no transaction lookups at the node) releases XMR20
 // carrier change that the coin guard froze as unreadable (and keeps XN1 carriers frozen); the balance is then re-read.
 if(!c.carriersChecked){c.carriersChecked=true;try{await c.call('checkCarriers',{node:result.node||nodeFor(),carrierLookup:'local'},120000);same(e);result=await c.call('sync',{node:result.node||nodeFor(),failover:true},SYNC_IDLE_MS,{idle:true});if(c.checkpointSaved)await c.checkpointSaved;same(e);}catch(error){if(/^Wallet changed/.test(error?.message||''))throw error;}}
 c.opened={...c.opened,node:result.node,height:result.height};c.syncedAt=Date.now();cache.xmr=result;rememberSession();keepXmr(result);pf()?.xmrSynced?.();return result;});}
// While XMR syncs, the home Monero row says so; the XMR20 token scan's own "Syncing · N%" on that row is left as it is.
let xmrSyncing=0;
// How far the running sync is; kept, so a redrawn row or a screen opened meanwhile shows it at once. It never goes back.
const xmrGlide=createGlide(()=>{if(!xmrSyncing)return;xmrRowNote(syncingNote());paintRowSync();paintSyncPanel();});
function syncingNote(){return quietSync()?'Syncing':xmrGlide.text?'Syncing · '+xmrGlide.text:'Connecting…';}
// After the first sync since unlocking, a sync shows plain "Syncing" (no percentage or bar).
let unlockedAt=0;
function quietSync(){const x=cache.xmr;if(x==null||x.saved)return false;if(!unlockedAt)return true;const t=new Date(x.updatedAt).getTime();return Number.isFinite(t)&&t>=unlockedAt;}
function xmrNote(){const a=account();return cache.xmr==null?(a?.xmrSeed?(xmrSyncing?syncingNote():'Tap to sync'):'Private balance'):xmrSyncing?syncingNote():receivingXmr()?'Receiving '+receivingXmr().amount:'Last synced '+syncedWhen(cache.xmr.updatedAt);}
function syncedWhen(at,now=new Date()){const d=new Date(at);return d.toDateString()===now.toDateString()?d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):d.toLocaleDateString([],{month:'short',day:'numeric'});}
function xmrRowNote(text){const note=app.querySelector('#asset-xmr .asset-value small:last-child');if(note&&!note.querySelector('.coin-syncing'))note.textContent=text;}
function xmrRowProgress(p){const r=xmrSyncing?reportOf(p):null;if(r)xmrGlide.report(r.done,r.next,r.blocks);}
function oneShot(file,action,args){const c=workerClient(file);return c.call(action,args).finally(()=>c.close());}
function header(){const a=account();return `<header class="top"><img class="brand" src="icons/128.png" alt=""><button class="account" id="accounts"><span class="eyebrow">MORDINALS WALLET</span><strong>${esc(a?.name||'Your keys. Your wallet.')} <span>⌄</span></strong></button><button class="icon-btn" id="expand" aria-label="Open full wallet">${icon('expand')}</button>${vault?`<button class="icon-btn" id="lock" aria-label="Lock wallet">${icon('lock')}</button>`:''}</header>`;}
function footer(){return `<nav class="bottom" aria-label="Main navigation">${[['home','home','Wallet'],['activity','clock','Activity'],['explore','search','Explore'],['settings','settings','Settings']].map(([id,i,label])=>`<button class="nav ${screen===id||id==='home'&&(screen==='collectible'||screen==='swap'||screen==='buy')?'active':''}" id="nav-${id}">${icon(i)}<span>${label}</span></button>`).join('')}</nav>`;}
// The Monero row while the wallet's tokens are still being read: first the XMR scan, then the token scan.
const rowSync=st=>xmrSyncing?{text:xmrGlide.text?'Syncing · '+xmrGlide.text:'Connecting…',pct:xmrGlide.value}:{text:st.pct==null?'Tokens…':'Tokens · '+st.pct+'%',pct:st.pct??0};
function paintRowSync(){const text=$('#row-sync');if(!text)return;const now=rowSync(pf().syncStatus());text.textContent=now.text;const bar=$('#row-bar');if(bar)bar.style.width=Math.max(3,now.pct)+'%';}
// XMR20 held on Monero (open and private) is a row in the Monero section of the token list, next to
// the other Monero rows; with no Monero section yet one is created ahead of Solana (replacing the empty-list note).
function placeMoneroTokens(){
 const host=app.querySelector('#token-sections'),rows=host?pf().rowsHTML():'';
 if(host&&rows){let sec=host.querySelector('section.token-section[data-network="monero"],section.token-section[aria-label="Monero tokens"]');
  if(!sec){host.querySelectorAll(':scope > .section-label,:scope > .empty').forEach(n=>n.remove());host.insertAdjacentHTML('afterbegin','<section class="token-section" aria-label="Monero tokens" data-network="monero"><div class="section-label"><span>MONERO</span><span></span></div></section>');sec=host.querySelector('section.token-section[data-network="monero"]');}
  const label=sec.querySelector('.section-label');label.insertAdjacentHTML('afterend',rows);const n=sec.querySelectorAll(':scope > .asset').length,count=label.children[1];if(count)count.textContent=n+' '+(n===1?'asset':'assets');}
 // Owner, 28 Oct: while Monero is being scanned for tokens, the Monero row says so (not a separate token row).
 const st=pf().syncStatus(),xmr=app.querySelector('#asset-xmr');
 if(st.syncing){const empty=app.querySelector('#token-sections > .empty');if(empty)empty.innerHTML='<strong>Looking for your tokens…</strong>Monero is syncing. Your tokens appear here when it finishes.';}
 if(st.syncing&&xmr){const note=xmr.querySelector('.asset-value small:last-child');if(note)note.innerHTML=`<span class="coin-syncing"><span class="pf-spin" aria-hidden="true"></span><span id="row-sync">${rowSync(st).text}</span></span>`;xmr.querySelector('.asset-info')?.insertAdjacentHTML('beforeend',`<span class="pf-bar coin-sync" role="progressbar" aria-label="Monero sync"><i id="row-bar"></i></span>`);paintRowSync();}
 pf().bind();
}
// Send, Bridge and Receive list every asset by chain and open the right flow for it.
const positiveRaw=v=>{try{return BigInt(v||'0')>0n;}catch{return false;}};
function hubRow(id,coin,name,sub,value,note=''){return `<button class="asset hub-row" id="${id}">${coin}<span class="asset-info"><strong>${esc(name)}</strong><small>${esc(sub)}</small></span><span class="asset-value">${esc(value)}${note?`<small>${esc(note)}</small>`:''}</span></button>`;}
const hubHead=(title,toMonero)=>`<span class="pf-screen" hidden></span><div class="pf-seg hub-seg" role="group" aria-label="${title}"><button class="${toMonero?'on':''}" id="hub-to-monero" aria-pressed="${toMonero}">To Monero<small>from Solana</small></button><button class="${toMonero?'':'on'}" id="hub-to-solana" aria-pressed="${!toMonero}">To Solana<small>from Monero</small></button></div>`;
function openBridgeHub(dir=null){
 const a=account();if(!a)return;const p=pf(),st=p.syncStatus(),solRows=cache.rows.map((r,i)=>({r,i})).filter(({r})=>r.network==='solana'&&!isJointHolding(r)&&positiveRaw(r.amountRaw)),held=p.heldTokens(),monRows=cache.rows.filter(r=>r.network==='monero'&&positiveRaw(r.amountRaw));
 const toMonero=dir?dir==='to-monero':solRows.length>0||!(held.length||monRows.length);const items=[];
 if(toMonero){for(const {r} of solRows)items.push({html:c=>hubRow(c,tokenCoin(r),r.name||r.ticker,'Arrives as open '+r.ticker+' on Monero',compactTokenBalance(r.amountRaw)+' '+r.ticker,'On Solana'),go:()=>void run(()=>p.openBridge(r.mint,'deposit',()=>openBridgeHub('to-monero'),{symbol:r.ticker,name:r.name,solanaBalance:r.amountRaw}))});}
 else{for(const t of held)items.push({html:c=>hubRow(c,tokenCoin({mint:t.mint,ticker:t.symbol,network:'monero'}),t.name,positiveRaw(t.private)?compactTokenBalance(t.open)+' open · '+compactTokenBalance(t.private)+' private':t.label,compactTokenBalance(t.open)+' '+t.symbol,'Open balance'),go:()=>void run(()=>p.openBridge(t.mint,'redeem',()=>openBridgeHub('to-solana')))});
  for(const r of monRows)items.push({html:c=>hubRow(c,tokenCoin(r),r.name||r.ticker,isJointHolding(r)?'Previously bridged tokens':'Inscription',compactTokenBalance(r.amountRaw)+' '+r.ticker,'On Monero'),go:()=>void bridgeUI.open({mint:r.mint,direction:'xmr-to-sol'})});}
 const syncing=!toMonero&&st.syncing?`<div class="asset hub-row hub-wait" role="status"><span class="coin xmr">M</span><span class="asset-info"><strong>Monero tokens</strong><small>Syncing${st.pct==null?'…':' · '+st.pct+'%'}</small></span></div>`:'';
 show('Bridge',`${hubHead('Bridge direction',toMonero)}<div class="hub-list">${syncing}${items.map((x,i)=>x.html('hub-row-'+i)).join('')||(syncing?'':`<div class="empty">${toMonero?'No tokens on Solana to bridge yet.':'No tokens on Monero to bridge yet.'}</div>`)}</div><p id="progress" class="busy" role="status"></p><p id="error" class="error" role="alert"></p><p class="hub-note">${toMonero?'Tokens arrive on Monero as open tokens in about 20 minutes. Make them private there whenever you like.':'Open tokens return to this account’s Solana address in 20 to 80 minutes, depending on the token. Make private tokens open first.'}</p>`);
 on('hub-to-monero',()=>openBridgeHub('to-monero'));on('hub-to-solana',()=>openBridgeHub('to-solana'));items.forEach((x,i)=>on('hub-row-'+i,x.go));
}
function openSendHub(){
 const a=account();if(!a)return;const p=pf(),st=p.syncStatus(),items=[];
 if(a.sol)items.push({html:c=>hubRow(c,`<span class="coin sol">${icon('sol')}</span>`,'Solana','SOL',cache.sol==null?'— SOL':compactTokenBalance(cache.sol,9)+' SOL'),go:()=>chooseSend('sol')});
 if(a.xmr)items.push({html:c=>hubRow(c,'<span class="coin xmr">M</span>','Monero','XMR',cache.xmr==null?'— XMR':compactTokenBalance(cache.xmr.balanceRaw,12)+' XMR'),go:()=>chooseSend('xmr')});
 for(const t of p.heldTokens())items.push({html:c=>hubRow(c,tokenCoin({mint:t.mint,ticker:t.symbol,network:'monero'}),t.name,t.label,compactTokenBalance(t.total)+' '+t.symbol),go:()=>void run(()=>p.openSend(t.mint,openSendHub))});
 if(sendChoices().some(x=>x.id==='native')&&positiveRaw(cache.nativeRow?.amountRaw)){const n=nativeTokenMetadata();items.push({html:c=>hubRow(c,`<span class="coin"><span class="coin-fallback">${esc(n.symbol.slice(0,2))}</span></span>`,n.name,'On Monero',cache.nativeRow?compactTokenBalance(cache.nativeRow.amountRaw)+' '+n.symbol:n.symbol),go:()=>chooseSend('native')});}
 cache.rows.forEach((r,i)=>{if(!positiveRaw(r.amountRaw))return;if(r.network==='solana'&&!isJointHolding(r))items.push({html:c=>hubRow(c,tokenCoin(r),r.name||r.ticker,'On Solana',compactTokenBalance(r.amountRaw)+' '+r.ticker),go:()=>chooseSend('token-'+i)});
  else if(r.network==='monero')items.push({html:c=>hubRow(c,tokenCoin(r),r.name||r.ticker,isJointHolding(r)?'Previously bridged tokens':'Inscription on Monero',compactTokenBalance(r.amountRaw)+' '+r.ticker),go:()=>sendAsset('token',r)});});
 const syncing=st.syncing?`<div class="asset hub-row hub-wait" role="status"><span class="coin xmr">M</span><span class="asset-info"><strong>Monero tokens</strong><small>Syncing${st.pct==null?'…':' · '+st.pct+'%'}</small></span></div>`:'';
 show('Send',`<span class="pf-screen" hidden></span><div class="hub-list">${items.map((x,i)=>x.html('hub-row-'+i)).join('')}${syncing}</div><p id="progress" class="busy" role="status"></p><p id="error" class="error" role="alert"></p>`);
 items.forEach((x,i)=>on('hub-row-'+i,x.go));
}
function bindShell(){on('expand',()=>{const url=globalThis.chrome?.runtime?chrome.runtime.getURL('popup.html'):location.href;if(globalThis.chrome?.tabs)chrome.tabs.create({url});else window.open(url,'_blank','noopener');});on('lock',lock);on('accounts',accounts);for(const id of ['home','activity','explore','settings'])on('nav-'+id,()=>{screen=id;render();});}
function render(){
 if(screen==='swap'&&(!vault||!account()?.sol))screen='home';
 if(screen==='buy'&&(!vault||!account()?.xmr))screen='home';
 if(screen==='collectible'&&!collectibleOk(mordHost()))screen='home';
 if(!vault){app.innerHTML=`<div class="shell">${header()}<section class="welcome"><img class="brand" src="icons/128.png" alt=""><span class="eyebrow">MONERO · SOLANA · INSCRIPTIONS</span><h1>${box?'Welcome back.':'A home for your<br>inscriptions.'}</h1><p>${box?'Unlock your wallet to see your balances.<br>Your keys stay on this device.':'Your SOL, XMR and XMR20.<br>One simple wallet. Yours to control.'}</p>${box?'<label for="unlock-password">Wallet password</label><input id="unlock-password" type="password" autocomplete="current-password"><button class="primary wide" id="unlock">Unlock wallet</button><p id="unlock-error" class="error" role="alert"></p>':'<button class="primary wide" id="start-create">Create a wallet</button><button class="secondary wide" id="start-import">Import a wallet</button><button class="text-btn" id="start-watch">Watch a public address</button>'}<button class="text-btn" id="restore-backup">Restore encrypted backup</button><p class="subtle">Preview release · Mainnet<br>Local encryption. No account signup.</p></section></div>`;bindShell();on('start-create',()=>setup('create'));on('start-import',()=>setup('import'));on('start-watch',()=>setup('watch'));on('restore-backup',restoreBackup);on('unlock',async()=>{const button=$('#unlock');button.disabled=true;try{const pw=$('#unlock-password').value,unlockEpoch=epoch,signal=lastLockSignal;const unlocked=await decryptVault(box,pw);if(unlockEpoch!==epoch)return;vault=unlocked;password=pw;unlockedAt=Date.now();activeId=vault.accounts[0]?.id;await establishSession(unlockEpoch,signal);epoch++;applyDefaultRestoreHeights();render();void syncNow({all:true});payUnlocked();}catch(e){vault=null;password='';sessionId=null;if($('#unlock-error'))$('#unlock-error').textContent=e.message;button.disabled=false;}});$('#unlock-password')?.addEventListener('keydown',e=>{if(e.key==='Enter')$('#unlock').click();});return;}
 const a=account(),displayRows=[...cache.rows,...(cache.nativeRow?[cache.nativeRow]:[]),...(pf()?.portfolioRows()||[])],currentPortfolio=wxTotal(walletPortfolioEstimate({...cache,rows:displayRows},a),a),coverage=currentPortfolio.coverage,portfolio=portfolioDisplay(currentPortfolio,cache.portfolioDisplay,coverage,cache.complete&&!cache.nativeRow);let body='';
 if(a&&currentPortfolio.value!==null&&(cache.complete||!cache.portfolioDisplay||coverage>=cache.portfolioDisplay.coverage)){savePortfolio(a,currentPortfolio,coverage,cache.sol);cache.portfolioDisplay=cachedPortfolio(a);}
 if(screen==='home'){
 body=`<section class="hero"><div class="network"><span class="dot"></span><span>MAINNET</span></div><span class="portfolio-label">Total balance</span><h1 class="portfolio-total">${usd(portfolio.value)}</h1></section><section class="actions four"><button class="action" id="send">${icon('send')}Send</button><button class="action" id="swap-wxmr">${icon('repeat')}Swap</button><button class="action" id="receive">${icon('receive')}Receive</button><button class="action" id="buy-xmr"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm3.2-13.6c-.6-.9-1.7-1.4-3.2-1.4-1.9 0-3.1.9-3.1 2.2 0 3 6.6 1.6 6.6 4.5 0 1.4-1.3 2.4-3.5 2.4-1.7 0-2.9-.6-3.5-1.7M12 5.5v13"/></svg>Buy</button></section><section class="content" data-tab="${homeTab}"><div class="tabs"><button class="tab${homeTab==='tokens'?' active':''}" id="tokens">Tokens</button><button class="tab${homeTab==='collectibles'?' active':''}" id="collectibles">Collectibles</button><button class="icon-btn" id="refresh" aria-label="Refresh balances">${icon('refresh')}</button></div>${homeTab==='collectibles'?collectiblesPage(mordHost()):''}${asset('xmr','Monero',a?.xmr?'':'Add a Monero account',cache.xmr==null?'— XMR':compactTokenBalance(cache.xmr.balanceRaw,12)+' XMR',xmrNote(),null,null,null,nativeUsd(cache.xmr?.balanceRaw,12,cache.nativePrices?.xmr))}${legacyRecoveryHTML(vault.receipts,a,{esc,amount})}<div id="token-sections">${cache.jointLoading?'<p class="subtle joint-busy" data-loading="true" role="status">Checking new bridge balance…</p>':''}${tokenSections()}</div>${pendingHTML()}<div class="status">${icon('info')}<span>${esc(cache.loading?'Refreshing balances…':cache.note||'Balances are read from the XMR20 index and network nodes.')}</span></div></section>`;
 }else if(screen==='collectible'){body=collectibleView(mordHost());}else if(screen==='swap'){body=swapView();}else if(screen==='buy'){body=buyView();}else if(screen==='activity')body=activityView(a);
 else if(screen==='explore')body=explorePage();
 else body=settingsPage({esc,syncAll:syncAllAccounts().length>1?syncAllText():'',version:globalThis.chrome?.runtime?.getManifest?.()?.version?'Version '+chrome.runtime.getManifest().version:'Local preview',canLink:canLinkSolana(a),privateSol:Boolean(a?.sol&&a.solSecret&&pbState[a.sol]?.on),
  lockOptions:AUTO_LOCK_OPTIONS.map(minutes=>`<option value="${minutes}" ${preferences.autoLockMinutes===minutes?'selected':''}>${timeoutLabel(minutes)}</option>`).join(''),
  nodeOptions:MONERO_NODES.map(n=>`<option value="${esc(n.url)}" ${preferences.moneroNode===n.url?'selected':''}>${esc(n.label)} · ${esc(moneroNodeHost(n.url))}</option>`).join(''),
  rpcLabel:preferences.solanaRpc?solanaRpcLabel(preferences.solanaRpc):''});
 app.innerHTML=`<div class="shell">${header()}${body}${footer()}</div>`;bindShell();if(screen==='home'&&pf())placeMoneroTokens();if(screen==='home')placeSolanaRows(a);legacyBridgeRecoveries(vault.receipts,a).forEach((receipt,index)=>on('resume-legacy-'+index,()=>void bridgeUI.open({legacyReceiptId:receipt.intent})));app.querySelectorAll('.token-image').forEach(img=>img.addEventListener('error',()=>img.remove(),{once:true}));on('bridge',()=>pf()?openBridgeHub():openBridgeMenu());on('swap-wxmr',openSwapPage);on('buy-xmr',openBuyPage);on('asset-wxmr',()=>openWxmr(wxHost()));on('tokens',()=>homeTabTo('tokens'));on('collectibles',()=>homeTabTo('collectibles'));if(homeTab==='collectibles')bindCollectibles(mordHost());if(screen==='collectible')bindCollectibleView(mordHost());on('sync-all',()=>void syncAllWallets());if(screen==='swap')bindSwapView();if(screen==='buy')bindBuyView();on('refresh',()=>{turnRefresh();void syncNow();});keepTurn();on('send',()=>pf()?openSendHub():sendMenu());on('receive',receive);on('asset-sol',()=>sendAsset('sol'));on('asset-xmr',()=>nativePanel());cache.rows.forEach((r,i)=>on('asset-token-'+i,()=>detail(r)));on('check-receipts',()=>void checkReceipts());on('activity-bridges',()=>nativeTokenSends?void run(()=>openNativeTokens('convert',{savedOnly:true})):void bridgeUI.open());on('backup',()=>void run(backup));on('recovery',recovery);on('new-account',accounts);on('link-solana',()=>linkSolana());on('native-settings',nativePanel);on('private-sol-balance',homePrivateOpen);if(screen==='settings')homePrivateCheck(a);if($('#auto-lock'))$('#auto-lock').onchange=async event=>{const next=normalizePreferences({...preferences,autoLockMinutes:Number(event.target.value)});try{await store.set('xmr20-preferences',next);preferences=next;toast('Auto-lock set to '+timeoutLabel(next.autoLockMinutes));}catch{toast('Could not save timeout. Try again.');render();}};if($('#monero-node'))$('#monero-node').onchange=async event=>{const next=normalizePreferences({...preferences,moneroNode:event.target.value});try{await store.set('xmr20-preferences',next);preferences=next;native?.close();if(cache.xmr)cache.xmr={...cache.xmr,node:next.moneroNode};const scanKey=nativeScanKey(account()),savedScan=await scanCache.load(scanKey);if(savedScan)await scanCache.save(scanKey,savedScan.cache,{...savedScan,node:next.moneroNode});toast('Monero node set to '+moneroNodeLabel(next.moneroNode));}catch{toast('Could not save node choice. Try again.');render();}};on('solana-rpc-save',()=>void run(async()=>{const url=await checkSolanaRpc($('#solana-rpc')?.value);const next=normalizePreferences({...preferences,solanaRpc:url});await store.set('xmr20-preferences',next);preferences=next;toast('Solana node set to '+solanaRpcLabel(url));render();void refresh({forceHoldings:true});}));on('solana-rpc-default',()=>void run(async()=>{const next=normalizePreferences({...preferences,solanaRpc:null});await store.set('xmr20-preferences',next);preferences=next;toast('Using free public Solana nodes');render();void refresh({forceHoldings:true});}));on('clear-scan-cache',()=>void run(async()=>{native?.close();await scanCache.clear();toast('Saved Monero scan progress cleared. The next sync starts from the restore height.');}));if(screen==='explore'){const search=()=>{const query=$('#search').value.toLowerCase(),matches=[...cache.rows,...(pf()?.portfolioRows()||[])].filter(r=>(r.name+' '+r.ticker+' '+r.mint).toLowerCase().includes(query));$('#search-results').innerHTML=matches.map(inscriptionCard).join('')+pendingHTML(query)||'<div class="empty">No matching holdings.</div>';};$('#search').oninput=search;search();}
 mountNativeRecovery();
}
function mountNativeRecovery(){
 if(!nativeSpendRecovery||screen!=='settings'||!account()?.xmrSeed)return;
 const before=$('#native-settings');if(!before)return;
 before.insertAdjacentHTML('afterend',rowButton('native-recovery-entry','coins','Monero payments &amp; recovery'));on('native-recovery-entry',()=>void run(nativeRecoveryPanel));
}
function tokenSections(){
 const native=nativeTokenSection();
 const groups=tokenGroups(cache.rows);
 if(native){
  // Native output balances have a separate identity from old linked claims.
  // Do not merge them into the legacy index or its send/bridge routing.
  return native+(groups.length?legacyTokenSections():'');
 }
 return legacyTokenSections();
}
function legacyTokenSections(){
 const groups=tokenGroups(cache.rows);
 if(!groups.length&&legacyBridgeRecoveries(vault?.receipts,account()).length)return '';
 if(!groups.length&&(cache.jointPending?.length))return '';
 if(!groups.length)return `<div class="section-label"><span>XMR20 & Solana tokens</span></div><div class="empty"><strong>${cache.loading?'Checking your inscriptions…':cache.complete?'No inscriptions yet':'Your inscriptions live here'}</strong>${cache.loading?'Reading the XMR20 index.':cache.complete?'Receive an XMR20 token to get started.':'Refresh to check the index for your addresses.'}</div>`;
 return groups.map(group=>`<section class="token-section" aria-label="${group.title}" data-network="${group.network}"><div class="section-label"><span>${group.title}</span><span>${group.items.length} ${group.items.length===1?'asset':'assets'}</span></div>${group.items.map(({row:r,index:i})=>asset('token-'+i,r.name||r.ticker,isJointHolding(r)?(r.settlement==='solana'?'Solana-settled · linked wallet':'On Monero · new bridge'):r.network==='monero'?'Inscribed on Monero':'On Solana',amount(r.amountRaw)+' '+r.ticker,r.stale?'Last known balance':isJointHolding(r)?'Confirmed bridge balance':r.balanceSource==='solana-finalized'?'Confirmed Solana balance':'Indexed balance',r.ticker,currentQuote(cache.prices,r.mint),r)).join('')}</section>`).join('');
}
function nativeTokenSection(){
 if(!nativeTokenSends||!nativeTokenMetadata()||!account()?.xmr)return '';
 const row=cache.nativeRow;
 if(!row||BigInt(row.amountRaw)<=0n)return '';
 return `<section class="token-section" aria-label="Monero tokens"><div class="section-label"><span>MONERO</span></div>${
  asset('native-token',row.name,'On Monero',amount(row.amountRaw)+' '+row.ticker,'Last synced '+new Date(row.checkedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}),row.ticker,currentQuote(cache.prices,row.mint),row)}</section>`;
}
function sendChoices(){
 const token=nativeTokenMetadata(),choices=[];
 if(nativeTokenSends&&token&&account()?.xmr)choices.push({id:'native',label:token.symbol+' · Monero'});
 if(account()?.sol)choices.push({id:'sol',label:'SOL · Solana'});
 if(account()?.xmr)choices.push({id:'xmr',label:'XMR · Monero'});
 cache.rows.forEach((row,index)=>{if(row.network==='solana'&&!isJointHolding(row)&&BigInt(row.amountRaw||'0')>0n)choices.push({id:'token-'+index,label:row.ticker+' · Solana'});});
 return choices;
}
function chooseSend(id,pick){
 if(id==='native'){
  const legacy=cache.rows.find(row=>isJointHolding(row)&&row.mint===nativeTokenMetadata()?.mint&&BigInt(row.amountRaw)>0n);
  return void run(()=>openNativeTokens(legacy&&!BigInt(cache.nativeRow?.amountRaw||'0')?'convert':'send',{setup:!!legacy&&!BigInt(cache.nativeRow?.amountRaw||'0')}));
 }
 nativePopup?.close();nativePopup=null;
 if(id.startsWith('token-'))return sendAsset('token',cache.rows[Number(id.slice(6))],{pick});
 return sendAsset(id,null,{pick});
}
async function openNativeTokens(view='send',options={}){
 nativePopup?.close();nativePopup=null;bridgeUI.clear();
 const generation=epoch,a=account(),token=nativeTokenMetadata();
 if(view==='convert'&&canLinkSolana(a)){linkSolana(()=>void run(()=>openNativeTokens(view,options)));return;}
 if(a.watch||!a.xmrSeed){show('Open your Monero wallet','<p>Import this wallet’s recovery phrase to send or bridge tokens. A public address can only show balances.</p><button class="primary wide" id="native-setup-import">Import wallet</button>');on('native-setup-import',()=>setup('import'));return;}
 const pageOptions={...options,...(options.setup?{onComplete:()=>void run(()=>openNativeTokens('send'))}:{})};
 const plain=options.setup||options.savedOnly,bridging=!plain&&view!=='send';
 const navigation=plain||bridging?undefined:{label:'Asset',items:sendChoices(),selected:'native',choose:chooseSend};
 // Bridge direction is the panels' swap button. Earlier bridge balances keep their own route when present.
 const legacy=bridging&&cache.rows.some(row=>isJointHolding(row)&&row.mint===token?.mint&&BigInt(row.amountRaw)>0n);
 const coinSwaps=bridging&&typeof __XMR20_NATIVE_COIN_SWAPS__!=='undefined'&&__XMR20_NATIVE_COIN_SWAPS__;
 nativePopup=createNativePopupFlow({modal,accountId:a.id,onCoins:coinSwaps?()=>openNativeSwap():undefined,bridgeSwitch:bridging?id=>void run(()=>openNativeTokens(id)):undefined,bridgeLinks:legacy?[{label:'Previously bridged tokens',open:openLegacyBridge}]:[],onSavedSetup:options.savedOnly||view==='send'?undefined:()=>void run(()=>openNativeTokens('convert',{savedOnly:true})),assertWallet:()=>{same(generation);if(account()?.id!==a.id)throw Error('Wallet changed.');},pageOptions,navigation,
  syncBalance:async notify=>{
   const progress=p=>{if(generation!==epoch||account()?.id!==a.id)return;if(Number.isSafeInteger(p.height)&&Number.isSafeInteger(p.target))notify('Syncing XMR balance · block '+p.height+' of '+p.target);};
   nativeProgressListeners.add(progress);try{return await nativeSync(generation);}finally{nativeProgressListeners.delete(progress);}
  },
  token:token??undefined,image:token&&tokenImage(token.mint),onBack:()=>{
   nativePopup?.close();nativePopup=null;modal.close();modal.innerHTML='';screen='home';render();void refresh();
  }});
 void nativePopup.open(view);
}
function openLegacyBridge(){nativePopup?.close();nativePopup=null;void bridgeUI.open({mint:nativeTokenMetadata()?.mint,direction:'xmr-to-sol'});}
// Open the actual bridge form. Direction is an inline choice, never another menu.
// The new native bridge is build-pinned to one token. Open it only when this wallet holds that token and
// no other bridgeable token; otherwise open the main bridge, which starts on a token the wallet holds (e.g. XMR20).
function openBridgeMenu(){
 const native=nativeTokenSends?nativeTokenMetadata():null;if(!native)return void bridgeUI.open();
 const positive=v=>{try{return BigInt(v||'0')>0n;}catch{return false;}},a=account();
 const rows=cache.displayScope===a?.sol+':'+a?.xmr?cache.rows:[];
 const holdsNative=positive(cache.nativeRow?.amountRaw)||rows.some(r=>r.mint===native.mint&&r.network==='solana'&&positive(r.amountRaw));
 if(!holdsNative||rows.some(r=>r.mint!==native.mint&&isBridgeHolding(r)))return void bridgeUI.open();
 return void run(()=>openNativeTokens(positive(cache.nativeRow?.amountRaw)?'redeem':'convert'));
}
function openNativeSwap(){
 if(typeof __XMR20_NATIVE_COIN_SWAPS__==='undefined'||!__XMR20_NATIVE_COIN_SWAPS__)return;
 nativePopup?.close();bridgeUI.clear();
 const a=account(),generation=epoch,current=()=>{same(generation);if(account()?.id!==a.id)throw Error('Wallet changed.');};
 const href=chrome.runtime.getURL('market-entry.css');
 if(!document.querySelector('link[data-native-popup-style]')){const link=document.createElement('link');link.rel='stylesheet';link.href=href;link.dataset.nativePopupStyle='';document.head.append(link);}
 const shell=document.createElement('div'),shadow=shell.attachShadow({mode:'open'}),style=document.createElement('link'),container=document.createElement('div');
 style.rel='stylesheet';style.href=href;container.className='native-popup-root native-send-window';shadow.append(style,container);
 modal.classList.add('native-popup-dialog');modal.replaceChildren(shell);if(!modal.open)modal.showModal();
 const page=createNativeSwapPage({container,account:{solana:a.sol,monero:a.xmr},assertCurrent:current,
  onClose:()=>{nativePopup?.close();nativePopup=null;modal.close();modal.innerHTML='';screen='home';render();void refresh();},
  onTokens:()=>{nativePopup?.close();nativePopup=null;openBridgeMenu();},
  loadOrders:()=>(vault.nativeSwaps||[]).filter(r=>r.accountId===a.id),
  saveOrder:async order=>{current();const rows=vault.nativeSwaps||[];vault.nativeSwaps=[...rows.filter(r=>r.requestId!==order.requestId||r.accountId!==a.id),{...order,accountId:a.id}];await persist();current();},
  maximum:async direction=>{
   current();if(direction==='sol-xmr'){if(!a.sol)throw Error('Add a Solana account to pay with SOL.');const raw=await solanaMaximum(a.sol,PublicKey.default.toBase58());current();return raw;}
   const balance=await nativeSync(generation);current();
   const available=BigInt(balance.unlockedRaw),reserve=100000000n;return String(available>reserve?available-reserve:0n);
  },
  onPay:order=>{current();nativePopup?.close();nativePopup=null;sendAsset(order.direction==='sol-xmr'?'sol':'xmr',null,{to:order.payin,amount:order.amount});}
 });
 nativePopup={close(){page.close();modal.classList.remove('native-popup-dialog');}};page.open();
}
function nativeConversionAction(row){
 if(!nativeTokenSends||row.mint!==nativeTokenMetadata()?.mint)return;
 const button=document.createElement('button');button.className='pf-act';button.type='button';
 button.innerHTML=icon('swap')+'<span>Move to Monero</span>';button.onclick=()=>void run(()=>openNativeTokens('convert'));
 $('#send-token')?.after(button);const tiles=button.parentElement;if(tiles?.classList.contains('pf-actions'))tiles.className='pf-actions '+(['one','two','three'][tiles.children.length-1]||'');
}
app.addEventListener('click',event=>{
 if(!nativeTokenSends)return;
 if(event.target.closest('#asset-native-token')){
  const row=cache.nativeRow;if(!row)return;
  show(row.name,tokenSheet({row:{...row,network:'monero'},actions:[['native-detail-send','send','Send'],['native-detail-redeem','swap','Bridge to Solana']],card:null,details:`<label>Token mint</label><div class="address pf-addr small">${esc(row.mint)}</div>`}));
  backHeader();on('native-detail-send',()=>void run(()=>openNativeTokens()));on('native-detail-redeem',()=>void run(()=>openNativeTokens('redeem')));
 }
});
if(nativeTokenSends&&globalThis.chrome?.storage)chrome.storage.onChanged.addListener((changes,area)=>{
 const address=account()?.xmr,key=nativeHoldingsKey(address);if(area!=='local'||!key||!changes[key])return;
 cache.nativeRow=nativeHoldingRow(changes[key].newValue,address);paintBalances();void refreshPrices();
});
function tokenCoin(row,big=false){const img=tokenImage(row?.mint);return `<span class="coin-wrap${big?' big':''}"><span class="coin"><span class="coin-fallback">${esc(row?.ticker?.slice(0,2)||'x')}</span>${img?`<img class="token-image" src="${img}" alt="" width="52" height="52" decoding="async">`:''}</span>${row?.network==='solana'?`<i class="chain-badge sol" title="On Solana" aria-hidden="true">${icon('sol')}</i>`:row?.network==='monero'?'<i class="chain-badge xmr" title="On Monero" aria-hidden="true">M</i>':''}</span>`;}
// A home row is picture, name, amount under the name, value on the right. Tokens carry their chain's logo;
// under the value only a state that matters: the Monero row's sync line (kept as the last <small>, which the sync code
// rewrites), or "Last known" for a balance or price that could not be read now.
function asset(id,name,subtitle,value,note,ticker,quote,row,nativeValue=null){
 const display=row?compactTokenBalance(row.amountRaw)+' '+ticker:value,native=id==='sol'||id==='xmr';
 const estimate=row?tokenUsd(row,quote):native?nativeValue:null,worth=estimate===null?(native?'—':''):usd(estimate);
 const tail=id==='xmr'||id==='native-token'?note:row?(quote?.stale||row.stale?'Last known':''):note;
 // Rows that could look alike keep a short tag: bridge holdings, and an inscription whose ticker the new format also holds.
 const tag=!row?'':isJointHolding(row)?(row.settlement==='solana'?'Linked wallet':'New bridge'):row.network==='monero'&&id!=='native-token'&&(pf()?.heldTokens?.()||[]).some(t=>t.symbol===row.ticker)?'Inscription':'';
 const coin=row?.network?tokenCoin(row):`<span class="coin ${id}">${id==='sol'?icon('sol'):id==='xmr'?'M':`<span class="coin-fallback">${esc(ticker?.slice(0,2)||'x')}</span>`}</span>`;
 return `<button class="asset home-row" id="asset-${id}" data-usd="${typeof estimate==='number'&&Number.isFinite(estimate)?estimate:''}">${coin}<span class="asset-info"><strong>${esc(name)}</strong><small title="${esc(value)}">${esc(!row&&subtitle?subtitle:display+(tag?' · '+tag:''))}</small></span><span class="asset-value"><span class="asset-usd">${worth}</span>${tail||id==='xmr'?`<small>${esc(tail)}</small>`:''}</span></button>`;}
// Solana shows only when this account holds it: SOL when its balance is above zero (or could not be read and is not known
// from before, so a balance is never hidden), wXMR when it holds some.
// Home rows after Monero by their USD value, highest first; rows without a price last, in their order.
function sortHomeRows(){const list=app.querySelector('#token-sections');if(!list)return;const rows=[...list.querySelectorAll('.home-row')];if(rows.length<2)return;const worth=b=>{const x=b.dataset.usd?Number(b.dataset.usd):NaN;return Number.isFinite(x)?x:-1;},order=rows.map((b,i)=>({b,i,x:worth(b)})).sort((p,q)=>q.x-p.x||p.i-q.i).map(o=>o.b);if(order.every((b,i)=>b===rows[i]))return;const parent=rows[0].parentElement;for(const b of order)parent.appendChild(b);}
new MutationObserver(sortHomeRows).observe(app,{childList:true,subtree:true});
function homeHeld(raw){return typeof raw==='string'&&/^\d{1,40}$/.test(raw)&&/[1-9]/.test(raw);}
function homeSolanaRows(a){if(!a?.sol)return '';
 const unknown=cache.sol==null&&cache.solStale;
 return (homeHeld(cache.sol)||unknown?asset('sol','Solana','',unknown?'— SOL':compactTokenBalance(cache.sol,9)+' SOL',unknown?'Unavailable':cache.solStale?'Last known':'',null,null,null,unknown?null:nativeUsd(cache.sol,9,cache.nativePrices?.sol)):'')+wxRow(a);}
// After the Monero rows: ahead of the Solana tokens, or where they would be.
function placeSolanaRows(a){const host=app.querySelector('#token-sections'),html=host?homeSolanaRows(a):'';if(!html)return;
 const sol=host.querySelector(':scope > section.token-section[data-network="solana"]');
 if(sol){const label=sol.querySelector(':scope > .section-label');if(label)label.insertAdjacentHTML('afterend',html);else sol.insertAdjacentHTML('afterbegin',html);return;}
 const block=`<section class="token-section" aria-label="Solana" data-network="solana">${html}</section>`,monero=[...host.querySelectorAll(':scope > section.token-section[data-network="monero"],:scope > section.token-section[aria-label="Monero tokens"]')].pop();
 if(monero)monero.insertAdjacentHTML('afterend',block);else host.insertAdjacentHTML('afterbegin',block);}
function homePrivateOpen(){void pbLoad().then(m=>m.openPrivate({...pbHost(),back:()=>{modal.close();modal.innerHTML='';}})).catch(e=>toast(String(e?.message||e)));}
function homePrivateCheck(a){if(!a?.sol||!a.solSecret)return;const s=pbState[a.sol],now=Date.now();if(s?.on||s&&now-s.at<86400000||now-(pbAt[a.sol]||0)<60000)return;pbAt[a.sol]=now;
 void pbLoad().then(m=>m.privateStatus(a)).then(st=>pbSave(a.sol,st)).then(()=>{if(screen!=='settings'||account()?.id!==a.id||!pbState[a.sol]?.on||$('#private-sol-balance'))return;
  $('#native-settings')?.insertAdjacentHTML('afterend',rowButton('private-sol-balance','eye','Private Solana balance'));on('private-sol-balance',homePrivateOpen);}).catch(()=>{});}
// wXMR (wxmr.io) at this account's Solana address: a home row when it holds some, its screen (Send, Swap), and the Swap action.
function wxHost(){return {show,on,run,esc,toast,account,$,same,record,persist,icon,toMonero:host=>openSolXmr('unwrap',null,null,host),refresh:()=>void refresh({forceHoldings:true}),close:()=>modal.close(),
 solRaw:()=>cache.sol,wxmrRaw:()=>cache.wxmrRaw??null,usdOf:raw=>{const v=nativeUsd(raw,12,cache.nativePrices?.xmr);return v===null?'':usd(v);}};}
function wxRow(a){const raw=a?.sol?cache.wxmrRaw:null;if(!/^\d+$/.test(raw||'')||raw==='0')return '';const value=nativeUsd(raw,12,cache.nativePrices?.xmr);
 return `<button class="asset home-row" id="asset-wxmr" data-usd="${typeof value==='number'&&Number.isFinite(value)?value:''}"><span class="coin-wrap"><span class="coin xmr">M</span><i class="chain-badge sol" title="On Solana" aria-hidden="true">${icon('sol')}</i></span><span class="asset-info"><strong>Wrapped Monero</strong><small title="${esc(raw)}">${esc(compactTokenBalance(raw,12)+' wXMR')}</small></span><span class="asset-value"><span class="asset-usd">${value===null?'—':usd(value)}</span></span></button>`;}
// wXMR counts in the total at the XMR price (one wXMR is redeemable for one XMR at wxmr.io).
function wxTotal(p,a){const raw=a?.sol?cache.wxmrRaw:null;if(!/^\d+$/.test(raw||'')||raw==='0')return p;const v=nativeUsd(raw,12,cache.nativePrices?.xmr);if(v===null)return {...p,partial:true};return {...p,value:(p.value??0)+v,coverage:(p.coverage||0)+1};}
// Several balance lanes finish within the same second. One repaint per frame
// keeps the popup responsive while slow sources trickle in.
let paintQueued=false;
function paintBalances(){
 if(paintQueued)return;paintQueued=true;
 const run=()=>{paintQueued=false;paintNow();};
 if(typeof requestAnimationFrame==='function'&&!document.hidden)requestAnimationFrame(run);else setTimeout(run,0);
}
function paintNow(){
 if(!vault||!['home','explore'].includes(screen)||modal.open||busy||document.activeElement?.tagName==='INPUT')return;
 const searchValue=$('#search')?.value||'',scrollY=window.scrollY;render();
 if($('#search')){$('#search').value=searchValue;$('#search').dispatchEvent(new Event('input'));}window.scrollTo(0,scrollY);
}
function priceStatus(){
 if(cache.priceLoading)return 'Updating prices…';
 const quotes=[...Object.values(cache.nativePrices||{}),...cache.rows.map(r=>currentQuote(cache.prices,r.mint))];
 const times=quotes.filter(q=>q&&!q.stale&&Number.isSafeInteger(q.checkedAt)).map(q=>q.checkedAt);
 return times.length?'Prices checked '+new Date(Math.max(...times)).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' · Every 15s':'Waiting for current prices';
}
let priceTask=null;
async function refreshPrices({force=false}={}){
 if(!account())return;if(priceTask)return priceTask;
 const e=epoch,id=++priceRefreshId;cache.priceLoading=true;paintBalances();
 const current=()=>e===epoch&&id===priceRefreshId;
 priceTask=Promise.allSettled([
  nativePriceClient.load({force}).then(prices=>{if(current()){cache.nativePrices=prices;paintBalances();}}),
  priceClient.load([...new Set([...cache.rows,...(cache.nativeRow?[cache.nativeRow]:[]),...(pf()?.portfolioRows()||[])].map(r=>r.mint))],{force}).then(prices=>{if(current()){cache.prices={...cache.prices,...prices};paintBalances();}})
 ]).finally(()=>{priceTask=null;});
 await priceTask;
 if(current()){cache.priceLoading=false;paintBalances();}
}
async function refresh({forcePrices=false,forceHoldings=false}={}){if(typeof pf==='function'){void pf()?.refresh();void showKeptXmr();}
 if(!account())return;
 const a=account(),e=epoch,scope=a.sol+':'+a.xmr;
 const current=()=>e===epoch&&account()?.sol===a.sol&&account()?.xmr===a.xmr;
 if(nativeTokenSends){
  const nativeKey=nativeHoldingsKey(a.xmr);
  if(nativeKey){const value=await store.get(nativeKey);if(!current())return;cache.nativeRow=nativeHoldingRow(value,a.xmr);}
 }
 if(cache.displayScope!==scope){
  cache.displayScope=scope;cache.portfolioDisplay=cachedPortfolio(a);
  for(const network of ['solana','monero']){const address=network==='solana'?a.sol:a.xmr;if(!address)continue;const saved=cachedWalletHoldings(address,{network});if(saved)cache.rows=replaceHoldingSource(cache.rows,saved.rows.map(r=>({...r,network})),{network});}
  const savedSol=cachedSolBalance(a.sol)?.raw||cache.portfolioDisplay?.solRaw;
  if(cache.sol===null&&/^\d{1,20}$/.test(savedSol||'')){cache.sol=savedSol;cache.solStale=true;}
  if(jointHoldings&&!cache.rows.some(isJointHolding))cache.rows=[...cache.rows,...jointHoldings.cached({sol:a.sol,xmr:a.xmr},cache.rows)];
  cache.jointPending=jointHoldings?.cachedPending({sol:a.sol,xmr:a.xmr},cache.rows)??[];
  void bridgeUI.refreshAssets?.();
  paintBalances();
 }
 void refreshPrices({force:forcePrices});
 const networks=['monero','solana'].filter(n=>n==='monero'?a.xmr:a.sol),jobs=[];
 function paint(){if(current()){cache.complete=networks.every(n=>cache.indexComplete?.[n]===true)&&(!jointHoldings||cache.jointComplete===true);paintBalances();}}
 function read(source,load){return balanceReads.run(scope+':'+source,async signal=>{
  if(!current())return;cache.loading=true;paint();
  try{await load(signal);if(current()&&cache.sourceWarnings)delete cache.sourceWarnings[source];}
  catch{if(current()){cache.sourceWarnings={...cache.sourceWarnings,[source]:source==='SOL'?'SOL unavailable':source+' delayed'};}}
  finally{if(current()){const warnings=Object.values(cache.sourceWarnings||{});cache.note=warnings.length?warnings.join(' · ')+'. Saved balances remain available.':'Updated '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});paint();}}
 });}
 if(jointHoldings)jobs.push(read('New bridge balances',async()=>{
  cache.jointLoading=true;paint();
  try{const result=await jointHoldings.load({sol:a.sol,xmr:a.xmr},cache.rows,{force:forceHoldings,onResult:r=>{if(current()){cache.rows=replaceHoldingSource(cache.rows,r.rows,{bridge:r.mint});cache.jointPending=[...(cache.jointPending??[]).filter(v=>v.mint!==r.mint),...(r.pending??[])];void bridgeUI.refreshAssets?.();paint();void refreshPrices();}}});
   if(current()){cache.jointComplete=result.complete;if(!result.complete)throw Error('Bridge balance delayed');}
  }finally{if(current())cache.jointLoading=false;}
 }));
 if(a.sol)jobs.push(read('wXMR',async signal=>{const raw=await readWxmrBalance(a.sol,{signal});if(current())cache.wxmrRaw=raw;}));
 if(a.sol)jobs.push(read('SOL',async()=>{
  try{const raw=await readSolBalance(a.sol);if(current()){cache.sol=raw;cache.solStale=false;saveSolBalance(a.sol,raw);}}
  catch(error){if(current())cache.solStale=true;throw error;}
 }));
 if(a.xmr)jobs.push(read('Incoming transfers',async signal=>{
  try{const result=await loadPending(a.xmr,{signal});if(current()){cache.pending=result.available?result.rows:[];cache.pendingStatus=result.available?(result.complete?'ready':'delayed'):'unsupported';}}
  catch(error){if(current()){cache.pending=(cache.pending||[]).map(r=>({...r,stale:true}));cache.pendingStatus='delayed';}throw error;}
 }));
 for(const network of networks){const address=network==='monero'?a.xmr:a.sol;jobs.push(read(network==='solana'?'Solana tokens':network+' index',async signal=>{
  try{const result=network==='solana'?await loadSolanaHoldings(address,{signal,endpoints:solanaReadEndpoints,storage:localStorage}):await loadWalletHoldings(address,{network,signal});if(current()){const rows=network==='solana'?solanaDisplayRows(cache.rows,result):result.rows;cacheWalletHoldings(address,{...result,rows},{network});cache.rows=replaceHoldingSource(cache.rows,rows.map(r=>({...r,network})),{network});cache.indexComplete={...cache.indexComplete,[network]:result.complete};if(!result.complete)throw Error('Index delayed');}}
  catch(error){if(current()){cache.rows=cache.rows.map(r=>r.network===network&&!isJointHolding(r)?{...r,stale:true}:r);cache.indexComplete={...cache.indexComplete,[network]:false};}throw error;}
  finally{if(current()){void bridgeUI.refreshAssets?.();void refreshPrices();}}
 }));}
 await Promise.allSettled(jobs);if(!current())return;
 cache.loading=balanceReads.size>0;paint();
}
function inscriptionCard(r){const quote=currentQuote(cache.prices,r.mint),value=tokenUsd(r,quote);return tokenCard({coin:tokenCoin(r),name:r.name,ticker:r.ticker,balance:compactTokenBalance(r.amountRaw),network:r.network==='monero'?'Monero':'Solana',usd:value===null?'—':usd(value),note:value!==null&&(quote.stale||r.stale)?'Last known':'',mint:r.mint,
 link:isJointHolding(r)?r.receipt.url:r.deployment?'https://xmr20.org/#inscription/'+encodeURIComponent(r.id):''},esc);}
function jointPendingHTML(query=''){
 const rows=(cache.jointPending??[]).filter(r=>(r.name+' '+r.ticker+' '+r.mint).toLowerCase().includes(query));
 if(!rows.length)return '';
 return `<section class="pending-section" aria-label="Incoming bridge transfers"><h3>Incoming · not spendable</h3>${rows.map(r=>`<article class="pending-card"><strong>+${esc(amount(r.amountRaw))} ${esc(r.ticker)}</strong><p role="status">${esc(jointIncomingStatus(r))}</p><p class="subtle">${esc(jointIncomingHelp(r))}</p><a class="proof-link" href="https://xmrchain.net/tx/${esc(r.txid)}" target="_blank" rel="noopener noreferrer">View Monero transaction ↗</a></article>`).join('')}</section>`;
}
function pendingHTML(query=''){return jointPendingHTML(query)+legacyPendingHTML(query);}
function legacyPendingHTML(query=''){
 const groups=pendingGroups(cache.pending||[],cache.rows).filter(r=>(r.name+' '+r.ticker+' '+r.mint).toLowerCase().includes(query));
 if(groups.length)return `<section class="pending-section" aria-label="Pending incoming inscriptions"><div class="section-label"><span>Pending balance</span><span>Incoming · not spendable</span></div>${groups.map(r=>`<article class="pending-card"><div class="inscription-heading"><strong>${esc(r.name)}</strong><span class="tag">Pending</span></div><div class="pending-amount">+${esc(amount(r.amountRaw))} ${esc(r.ticker)}</div>${r.transfers.map(t=>`<div class="pending-transfer"><span>${t.stale?'Last seen · status delayed':t.confirmations>=10?'Validating inscription':t.confirmations+'/10 confirmations'}</span><a class="proof-link" href="https://xmrchain.net/tx/${esc(t.txid)}" target="_blank" rel="noopener noreferrer">Transaction ↗</a></div>`).join('')}</article>`).join('')}</section>`;
 if(query||!account()?.xmr)return '';
 const status=cache.pendingStatus||'loading';if(status==='ready')return '';
 return `<p class="pending-status subtle">${status==='unsupported'?'Pending balances need the indexer update.':status==='delayed'?'Pending status is temporarily unavailable.':status==='none'?'':'Checking incoming inscriptions…'}</p>`;
}
function canLinkSolana(a=account()){return !!a?.xmrSeed&&!a.solSecret;}
function importAccount(){
 if(!canLinkSolana()){setup('import');return;}
 show('Import a wallet',`<p class="subtle">You are using ${esc(account().name)}. Add your Solana key to this Monero account, or import a separate account.</p><button class="primary wide" id="import-link-sol">Link Solana to this account</button><button class="secondary wide" id="import-separate">Import a separate account</button>`);
 on('import-link-sol',()=>linkSolana());on('import-separate',()=>setup('import'));
}
function linkSolana(after){
 const target=account(),generation=epoch;if(!canLinkSolana(target))return;
 const candidates=vault.accounts.filter(a=>a.id!==target.id&&a.solSecret&&(!target.sol||a.sol===target.sol));
 show('Add a Solana wallet',`<p>Add a Solana wallet for this bridge step. This saves it on this device; no funds move and Monero sends do not need it.</p><label for="link-source">Solana wallet</label><select id="link-source">${candidates.map(a=>`<option value="${esc(a.id)}">${esc(a.name)} · ${esc(short(a.sol))}</option>`).join('')}<option value="paste">Import a Solana key</option></select><label id="link-paste-label">Solana private key<textarea id="link-secret" autocomplete="off" spellcheck="false" placeholder="Enter only inside this wallet"></textarea></label><div class="address" id="link-existing"></div><button class="primary wide" id="save-link">Add wallet</button>`);
 const source=()=>{const selected=candidates.find(a=>a.id===$('#link-source').value);$('#link-paste-label').hidden=!!selected;$('#link-secret').value='';$('#link-existing').textContent=selected?.sol||'Your public Solana address will appear here.';};
 $('#link-source').onchange=source;source();
 $('#link-secret').oninput=()=>{try{const key=importSol($('#link-secret').value);$('#link-existing').textContent=key.publicKey.toBase58();key.secretKey.fill(0);}catch{$('#link-existing').textContent='Enter a complete Solana key.';}};
 on('save-link',()=>run(async e=>{
  same(generation);const selected=candidates.find(a=>a.id===$('#link-source').value),secret=selected?.solSecret||$('#link-secret').value;
  const next=linkSolanaKey(vault,target.id,secret),encrypted=await encryptVault(next,password);same(e);
  await writeBox(encrypted,{generation:e});same(e);vault=next;epoch++;refreshId++;endWorkers();
  cache={...cache,sol:null,rows:cache.rows.filter(r=>r.network==='monero'&&!isJointHolding(r)),jointComplete:false,loading:false,complete:false};
  rememberSession();modal.close();modal.innerHTML='';render();void refresh();toast('Solana wallet added');if(after)setTimeout(after,0);
 }));
}

function accounts(){if(!vault)return;show('Accounts',vault.accounts.map(a=>`<button class="account-item" data-account="${esc(a.id)}">${esc(a.name)} ${a.id===account()?.id?'✓':''}<small>${a.watch?'Watch only':'Local keys'} · ${esc(short(a.sol||a.xmr))}</small></button>`).join('')+(canLinkSolana()?'<button class="primary wide" id="account-link-sol">Link Solana to this account</button>':'')+'<button class="primary wide" id="add-create">Create wallet</button><button class="secondary wide" id="add-import">Import wallet</button><button class="text-btn" id="add-watch">Watch address</button>');modal.querySelectorAll('[data-account]').forEach(b=>b.onclick=()=>{epoch++;endWorkers();activeId=b.dataset.account;cache={sol:null,xmr:sessionSnapshots[account()?.xmr]||null,rows:[],complete:false,loading:false,note:''};rememberSession();modal.close();render();void refresh();void autoCatchUp();});on('add-create',()=>setup('create'));on('account-link-sol',()=>linkSolana());on('add-import',importAccount);on('add-watch',()=>setup('watch'));}
async function creationHeight(e,form){
 const accountId=account()?.id,controller=new AbortController(),close=$('#close'),priorClose=close.onclick,priorDisabled=close.disabled;
 const current=()=>e===epoch&&account()?.id===accountId&&modal.open&&form.isConnected;
 const assertCurrent=()=>{if(!current())throw Error('Wallet setup closed.');};
 const cancel=event=>{event?.preventDefault();controller.abort(Error('Wallet setup closed.'));modal.close();modal.innerHTML='';paintBalances();};
 setupRead=controller;close.disabled=false;close.onclick=cancel;modal.addEventListener('cancel',cancel);
 $('#progress').textContent='Checking the Monero network…';
 try{return await resolveWalletRestoreHeight({mode:'create',signal:controller.signal,assertCurrent});}
 catch(error){if(!current())return null;throw error;}
 finally{modal.removeEventListener('cancel',cancel);if(setupRead===controller)setupRead=null;if(close.isConnected){close.onclick=priorClose;close.disabled=priorDisabled;}}
}
function setup(mode){
 show(mode==='create'?'Create your wallet':mode==='import'?'Import your wallet':'Watch an address',`<p class="subtle">${mode==='create'?'Creates a Solana key and a separate 25-word Monero wallet.':mode==='import'?'Import either network, or both. Recovery keys are encrypted on this device.':'Read public SOL and XMR20 balances. Watch-only accounts cannot send or scan private XMR balances.'}</p><label>Account name<input id="name" maxlength="40" value="Account ${(vault?.accounts.length||0)+1}"></label>${mode==='import'?'<label>Solana private key (optional)<textarea id="sol-secret" autocomplete="off" spellcheck="false" placeholder="Base58 private key or JSON keypair"></textarea></label><label>Monero recovery phrase (optional)<textarea id="xmr-seed" autocomplete="off" spellcheck="false" placeholder="25 words"></textarea></label><label>Monero restore height<input id="height" type="number" min="0" step="1" value="'+XMR20_MONERO_START+'"></label><p class="subtle">'+XMR20_MONERO_START.toLocaleString()+' is the XMR20 start (28 September 2026). Use an earlier block, or 0 for all history, only if this wallet received XMR before then.</p>'+HEIGHT_HELP_HTML+'<p class="subtle">Only here for your Mordinals? The XMR20 start block is enough to begin: finding them uses the wallet\'s keys, not the scan.</p>':mode==='watch'?'<label>Solana public address<input id="sol-address" autocomplete="off" spellcheck="false"></label><label>Monero primary public address<input id="xmr-address" autocomplete="off" spellcheck="false"></label>':''}${!vault?'<label>New password<input id="password" type="password" minlength="8" autocomplete="new-password" placeholder="At least 8 characters"></label><label>Confirm password<input id="password-confirm" type="password" autocomplete="new-password"></label>':''}<p id="progress" class="busy"></p><button class="primary wide" id="continue">${mode==='watch'?'Add watch-only account':'Continue'}</button>`);
 if(mode==='import')wireHeightHelp('height');
 on('continue',()=>run(async e=>{
 const setupSignal=lastLockSignal;const name=$('#name').value.trim()||'Account';const pw=vault?password:$('#password').value;if(pw.length<8)throw Error('Use a password with at least 8 characters.');if(!vault&&pw!==$('#password-confirm').value)throw Error('Passwords do not match.');
 const form=$('#continue'),setupAccount=account()?.id;const setupCurrent=()=>e===epoch&&account()?.id===setupAccount&&modal.open&&form.isConnected;
 const birthday=mode==='create'?await creationHeight(e,form):0;if(birthday===null||!setupCurrent())return;
 let a={id:crypto.randomUUID(),name,watch:mode==='watch',sol:'',xmr:'',solSecret:'',xmrSeed:'',height:0,...(mode==='import'?{heightChosen:true}:{})};
 if(mode==='watch'){a.sol=$('#sol-address').value.trim();a.xmr=$('#xmr-address').value.trim();if(!a.sol&&!a.xmr)throw Error('Enter at least one public address.');if(a.sol&&!solAddress(a.sol))throw Error('Invalid Solana address.');if(a.xmr){const c=checkMoneroAddress(a.xmr,'mainnet');if(!c.valid||(kind!=='xmr'&&c.kind!=='standard'))throw Error(kind==='xmr'?'Enter a valid Monero mainnet address.':'Enter a primary Monero mainnet address.');}}
 else{const solInput=mode==='import'?$('#sol-secret').value.trim():'',xmrInput=mode==='import'?$('#xmr-seed').value.trim().toLowerCase().replace(/\s+/g,' '):'';if(mode==='import'&&!solInput&&!xmrInput)throw Error('Enter at least one recovery key.');if(mode==='create'||solInput){const key=mode==='create'?Keypair.generate():importSol(solInput);a.sol=key.publicKey.toBase58();a.solSecret=bs58.encode(key.secretKey);key.secretKey.fill(0);}if(mode==='create'||xmrInput){if(xmrInput&&xmrInput.split(' ').length!==25)throw Error('Monero recovery phrases contain 25 words.');$('#progress').textContent='Preparing Monero keys locally…';a.height=mode==='create'?birthday:await resolveWalletRestoreHeight({mode:'import',restoreHeight:$('#height').value.trim()===''?XMR20_MONERO_START:Number($('#height').value)});if(!setupCurrent())return;const keys=await oneShot('keys.worker.js',mode==='create'?'create':'restore',{seed:xmrInput});a.xmr=keys.address;a.xmrSeed=keys.seed;}}
 if(!setupCurrent())return;
 async function finish(){if(e!==epoch)throw Error('Wallet changed.');const prev=vault;password=pw;vault={accounts:[...(vault?.accounts||[]),a],receipts:vault?.receipts||[]};try{await persist();}catch(err){if(e===epoch)vault=prev;throw err;}activeId=a.id;await establishSession(e,setupSignal);epoch++;cache={sol:null,xmr:null,rows:[],complete:false,loading:false,note:''};modal.close();modal.innerHTML='';render();void refresh();}
 if(mode==='watch'){await finish();return;}
 show('Save your recovery keys',`<p class="subtle">These are two separate wallets. Keep both keys offline. Your password only unlocks this extension.</p>${a.xmrSeed?`<label>Monero · 25-word phrase</label><div class="secrets">${esc(a.xmrSeed)}</div><p class="subtle">Restore height: ${a.height}</p>`:''}${a.solSecret?`<label>Solana · private key</label><div class="secrets">${esc(a.solSecret)}</div>`:''}<label class="seed-check"><input id="backed-up" type="checkbox"> I saved these recovery keys somewhere safe.</label><button class="primary wide" id="finish">Open my wallet</button>`);on('finish',()=>run(async()=>{if(!$('#backed-up').checked)throw Error('Save your keys and confirm before continuing.');await finish();}));
 }));
}
// A fresh subaddress of account 0 from the Monero worker's last status, for payments; null when there is none.
function receiveSubaddress(a){const x=cache.xmr;return a?.xmrSeed&&x&&x.address===a.xmr&&x.receive&&typeof x.receive.address==='string'&&/^8[1-9A-HJ-NP-Za-km-z]{94}$/.test(x.receive.address)?x.receive.address:null;}
function receiveCard(id,coin,name,tag,address){return `<div class="rx-card">${coin}<div class="rx-text"><div class="rx-name">${esc(name)}${tag?`<span class="rx-tag">${esc(tag)}</span>`:''}</div><div class="rx-addr" title="${esc(address)}">${esc(address.length>14?address.slice(0,6)+'…'+address.slice(-6):address)}</div></div><button type="button" class="rx-copy" id="${id}" aria-label="Copy ${esc(name)} address" title="Copy address">${icon('copy')}</button></div>`;}
// Receive: one card per address. The subaddress takes payments; the main address holds Mordinals and XMR20 (the token
// engine pays their network fees from it only).
function receive(){const a=account(),sub=a?.xmr?receiveSubaddress(a):null,xmr='<span class="coin-wrap"><span class="coin xmr">M</span></span>';show('Receive',`<div class="rx-list">${sub?receiveCard('copy-xmr-new',xmr,'Monero','Payments',sub):a.xmrSeed&&a.xmr?`<div class="rx-card">${xmr}<div class="rx-text"><div class="rx-name">Monero<span class="rx-tag">Payments</span></div><div class="rx-addr rx-wait">Ready after the Monero scan</div></div></div>`:''}${a.xmr?receiveCard('copy-xmr',xmr,sub||a.xmrSeed?'Mordinals & XMR20':'Monero, Mordinals & XMR20','',a.xmr):''}${a.sol?receiveCard('copy-sol',`<span class="coin-wrap"><span class="coin sol">${icon('sol')}</span></span>`,'Solana','',a.sol):''}</div>${a.watch?'<div class="notice">Watch-only address. Make sure you control its recovery keys before receiving funds.</div>':''}`);on('copy-sol',()=>copy(a.sol));on('copy-xmr',()=>copy(a.xmr));on('copy-xmr-new',()=>sub&&copy(sub));}
async function copy(value){try{await navigator.clipboard.writeText(value);toast('Address copied');}catch{toast('Select the address and copy it manually.');}}
// Every token screen has the same layout and the same two
// actions. On Solana: Send + Bridge to Monero (the open/private bridge, which carries every launched token). Inscribed on Monero:
// Send + Bridge to Solana (inscriptions move through the earlier bridge; from Solana they come back as open/private tokens).
// A token's page: its balance and value, Send / Bridge, then network, price, mint (copy) and the Monero deployment.
const tokenSheet=({row,actions,card})=>{const quote=currentQuote(cache.prices,row.mint),value=tokenUsd(row,quote),shorter=t=>t.length>14?t.slice(0,6)+'…'+t.slice(-6):t,mint=typeof row.mint==='string'&&row.mint?row.mint:'',deployment=/^[a-f0-9]{64}$/.test(row.deployment||'')?row.deployment:'';return `<span class="pf-screen" hidden></span><div class="token-sheet tk-page"><div class="tk-hero"><div class="tk-total" title="${esc(amount(row.amountRaw))} ${esc(row.ticker)}">${esc(compactTokenBalance(row.amountRaw).replace(/\.00(?=[KMBT]?$)/,''))}<span> ${esc(row.ticker)}</span></div>${value===null?'':`<p class="tk-usd">${usd(value)}${quote?.stale||row.stale?' · last known':''}</p>`}</div><div class="pf-actions ${actions.length===1?'one':actions.length===3?'three':'two'}">${actions.map(([id,ic,label])=>`<button class="pf-act" id="${id}">${icon(ic)}<span>${label}</span></button>`).join('')}</div><p id="progress" class="busy" role="status"></p><p id="error" class="error" role="alert"></p><div class="tk-info"><div class="tk-row"><span>Network</span><strong>${row.network==='solana'?'Solana':'Monero'}</strong></div>${quote?`<div class="tk-row"><span>Price</span><strong>${usd(quote.priceUsd,{unit:true})}</strong></div>`:''}${mint?`<div class="tk-row"><span>Mint</span><strong title="${esc(mint)}">${esc(shorter(mint))}<button type="button" class="tk-copy" data-copy="${esc(mint)}" aria-label="Copy mint" title="Copy">${icon('copy')}</button></strong></div>`:''}${deployment?`<div class="tk-row"><span>Deployment</span><a href="https://xmrchain.net/tx/${deployment}" target="_blank" rel="noopener noreferrer" title="${deployment}">${shorter(deployment)} ↗</a></div>`:''}${card?.link?`<div class="tk-row"><span>Record</span>${card.link}</div>`:''}</div></div>`;};
document.addEventListener('click',event=>{const b=event.target?.closest?.('.tk-copy');if(b)navigator.clipboard.writeText(b.dataset.copy).then(()=>toast('Copied'),()=>toast('Select it and copy it manually.'));});
function detail(row){if(isJointHolding(row))return jointDetail(row);const onSolana=row.network==='solana',privateFormat=Boolean(pf());
 const carried=privateFormat&&pf().state?.backend?.assets?.some(x=>x.mint===row.mint);
 const card=!privateFormat?null:onSolana?{title:'Bridge to Monero',text:`Arrives as open ${esc(row.ticker)} on Monero in about 20 minutes. There you can send it or bridge it back to Solana.${carried?'':' The first bridge of a token adds it to the bridge (about a minute).'}`}:{title:'Inscribed on Monero',text:`Bridge it to Solana; from there it can come back to Monero as open or private ${esc(row.ticker)}.`};
 show(row.name||row.ticker,tokenSheet({row,actions:[['send-token','send','Send'],...(privateFormat?[['token-bridge','swap',onSolana?'Bridge to Monero':'Bridge to Solana']]:[])],card,
  details:`<label>Solana mint</label><div class="address pf-addr small">${esc(row.mint)}</div>${row.deployment?`<label>Monero deployment</label><div class="address pf-addr small">${esc(row.deployment)}</div><a class="pf-link" href="https://xmrchain.net/tx/${esc(row.deployment)}" target="_blank" rel="noopener noreferrer">View proof ↗</a>`:''}`}));
 backHeader();on('send-token',()=>sendAsset('token',row,{back:()=>detail(row)}));
 if(privateFormat)on('token-bridge',()=>onSolana?void run(()=>pf().openBridge(row.mint,'deposit',()=>detail(cache.rows.find(r=>r.mint===row.mint&&r.network==='solana')||row),{symbol:row.ticker,name:row.name,solanaBalance:row.amountRaw})):void bridgeUI.open({mint:row.mint,amountRaw:row.amountRaw,direction:'xmr-to-sol'}));
 if(onSolana)nativeConversionAction(row);}
function jointDetail(row){
 const a=account();if(row.solanaOwner!==a.sol||row.moneroOwner!==a.xmr)return;
 show(row.name||row.ticker,tokenSheet({row:{...row,network:'monero'},actions:[...(privateBridgeTest?[]:[['joint-holding-send','send','Send']]),['joint-holding-return','swap','Bridge to Solana']],
  card:{title:'Previously bridged tokens',text:`These ${esc(row.ticker)} came through the earlier bridge. Bridge them to Solana; from there they can come back to Monero.`,link:`<a class="pf-link" href="${esc(row.receipt.url)}" target="_blank" rel="noopener noreferrer">${esc(row.receipt.label||'View Monero record')} ↗</a>`},
  details:`<label>Monero wallet</label><div class="address pf-addr small">${esc(a.xmr)}</div><label>Token mint</label><div class="address pf-addr small">${esc(row.mint)}</div>`}));
 backHeader();on('joint-holding-return',()=>void bridgeUI.open({mint:row.mint,amountRaw:row.amountRaw,direction:'xmr-to-sol'}));
 if(nativeTokenSends&&row.mint===nativeTokenMetadata()?.mint)on('joint-holding-send',()=>void run(()=>openNativeTokens('convert',{setup:true})));
 else on('joint-holding-send',()=>void bridgeUI.open({mint:row.mint,direction:'xmr-to-xmr'}));
}

function sendMenu(){
 const choices=sendChoices();
 const hasNative=BigInt(cache.nativeRow?.amountRaw||'0')>0n||cache.rows.some(row=>isJointHolding(row)&&row.mint===nativeTokenMetadata()?.mint&&BigInt(row.amountRaw)>0n);
 chooseSend(hasNative?'native':choices.find(item=>item.id==='sol'||item.id==='xmr')?.id||'native',true);
}
function sendTokenNetworks(){
 show('XMR20 tokens',`<p class="subtle">Choose the chain your tokens are on.</p><button class="secondary wide" id="choose-tokens-monero">XMR20 tokens on XMR</button><button class="secondary wide" id="choose-tokens-solana">XMR20 tokens on Solana</button><button class="text-btn wide" id="send-back">Back</button>`);
 on('choose-tokens-monero',()=>nativeTokenSends?run(()=>openNativeTokens()):sendTokenHoldings('monero'));on('choose-tokens-solana',()=>sendTokenHoldings('solana'));on('send-back',sendMenu);
}
function sendTokenHoldings(network){
 const a=account(),chain=network==='monero'?'XMR':'Solana',connected=network==='monero'?a.xmr:a.sol;
 const rows=cache.rows.filter(row=>row.network===network&&/^\d+$/.test(row.amountRaw)&&BigInt(row.amountRaw)>0n);
 const empty=!connected?`Connect a ${network==='monero'?'Monero':'Solana'} account to see your tokens.`:cache.loading?'Checking your holdings. Go back and try again shortly.':cache.indexComplete?.[network]?`No XMR20 tokens held on ${chain}.`:'Holdings are unavailable. Close this window and refresh your wallet.';
 show('XMR20 tokens on '+chain,`<p class="subtle">Choose a token to send.</p>${rows.length?rows.map((row,i)=>`<button class="secondary wide send-token-choice" id="choose-token-${i}"><span><strong>${esc(row.ticker)}</strong><small>${esc(row.name||row.ticker)}</small></span><span class="send-token-balance">${esc(amount(row.amountRaw))}<small>${row.stale?'Last known balance':'Balance'}</small></span></button>`).join(''):`<div class="empty">${esc(empty)}</div>`}<button class="text-btn wide" id="send-back">Back</button>`);
 rows.forEach((row,i)=>on('choose-token-'+i,()=>sendAsset('token',row)));on('send-back',sendTokenNetworks);
}
function receiptHTML(r){const url=r.chain==='solana'&&/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(r.hash||'')?'https://solscan.io/tx/'+r.hash:r.chain==='monero'&&/^[a-f0-9]{64}$/.test(r.hash||'')?'https://xmrchain.net/tx/'+r.hash:null;return `<div class="receipt"><strong>${esc(r.amount)} ${esc(r.symbol)}</strong> → ${esc(short(r.to))}<br><small>${esc(r.status)} · ${new Date(r.created).toLocaleString()}</small>${url?`<br><a href="${url}" target="_blank" rel="noopener noreferrer">View transaction ↗</a>`:''}${r.intent?`<br><small>Transfer ID: ${esc(r.intent)}</small>`:''}${wxCancelable(r)?`<br><button class="text-btn wx-cancel" data-id="${esc(r.id)}">Cancel</button>`:''}</div>`;}
// A bridge the token wallet just sent, saved so Activity lists it at once (its amounts and links; the bridge's ledger gives its status).
async function saveBridge(d){const a=account();if(!vault||!a||!['deposit','return'].includes(d?.kind))return;
 try{await record({kind:BRIDGE_RECEIPT,direction:d.kind,mint:d.mint,symbol:d.symbol,decimals:d.decimals,raw:String(d.amount),...(d.kind==='deposit'?{nonce:d.nonce,asset:d.asset,credit:d.credit||null,signature:d.signature?bs58.encode(Uint8Array.from(d.signature)):null}:{txid:d.txid,binding:d.binding,...(d.two?{two:true}:{})})});}catch{}
 if(vault&&screen==='activity')render();}
function activityView(a){const receipts=(vault.receipts||[]).filter(r=>r.accountId===a?.id),bridge=pf()?.bridgeHistory()??null;
 return activityPage({esc,rows:[...bridgeRows({receipts,accountId:a?.id,bridge}).map(b=>bridgeRow(b,{amount})),...receipts.filter(r=>r.kind!==BRIDGE_RECEIPT).map(r=>receiptRow(r,{short,cancelable:wxCancelable}))],
  note:pf()&&a?.xmrSeed&&a.sol&&!bridge?'Earlier bridges appear when the token wallet has loaded.':''});}
async function record(data){const r={id:crypto.randomUUID(),accountId:account().id,created:Date.now(),...data};vault.receipts=[...(vault.receipts||[]),r];await persist();return r;}
// Opens the private worker once per account. A saved scan checkpoint for the
// same account, address and restore height is handed to the worker so the scan
// continues from it; the worker reports a rejected checkpoint and it is dropped.
async function nativeOpen(e){
 const a=account();if(!a.xmrSeed)throw Error('Import this Monero wallet’s recovery phrase to scan or send XMR.');
 return nativeOpenLane.run(e+':'+a.id,async()=>{
 if(!scanTurns.xmr.ready&&$('#progress'))$('#progress').textContent=sendPreparing?'Preparing…':'Saving the background scan before continuing here…';
 await scanTurns.xmr;same(e);if(account()?.id!==a.id)throw Error('Wallet changed.');
 if(native&&nativeId===a.id&&native.alive)return native;
 native?.close();
 const key=nativeScanKey(a),saved=await scanCache.load(key);same(e);
 if($('#progress'))$('#progress').textContent=sendPreparing?'Preparing…':saved?'Opening saved Monero progress'+(Number.isSafeInteger(saved.height)?' at block '+saved.height.toLocaleString():'')+'…':'Opening your Monero wallet…';
 const client=workerClient('native.worker.js',{onProgress:p=>{renderScanProgress(p);xmrRowProgress(p);},onCheckpoint:cp=>{if(key&&cp?.address===a.xmr&&cp.cache instanceof Uint8Array)client.checkpointSaved=scanCache.save(key,cp.cache,{height:cp.height,address:cp.address,node:cp.node});}});
 native=client;nativeId=a.id;
 try{
  const opened=await client.call('open',{seed:a.xmrSeed,address:a.xmr,restoreHeight:a.height,node:nodeFor(),cache:saved?.cache||null},120000,{transfer:saved?[saved.cache.buffer]:[]});
  same(e);if(opened.cacheRejected&&key)void scanCache.clear(key);
  client.opened=opened;return client;
 }catch(err){client.close();throw err;}
 });
}
function nativePanel(){const a=account();const last=cache.xmr?.updatedAt?new Date(cache.xmr.updatedAt).toLocaleString([],{hour:'2-digit',minute:'2-digit',month:'short',day:'numeric'}):null;show('Monero balance',`${a.xmrSeed?`<div class="review-line"><span>Restore height</span><strong>${a.height.toLocaleString()} <button class="text-btn" id="restore-height">Change</button></strong></div>${a.height===XMR20_MONERO_START?'<p class="subtle">Starts at the XMR20 start, 28 September 2026. Use Change if this wallet received XMR before then.</p>':''}<div class="review-line"><span>Node</span><strong>${esc(moneroNodeLabel(preferences.moneroNode))} · automatic failover</strong></div>${cache.xmr?`<div class="review-line"><span>Last synced balance</span><strong>${esc(amount(cache.xmr.balanceRaw,12))} XMR</strong></div><div class="review-line"><span>Unlocked</span><strong>${esc(amount(cache.xmr.unlockedRaw,12))} XMR</strong></div>${/^[1-9][0-9]{0,21}$/.test(cache.xmr.otherRaw||'')?`<div class="review-line"><span>In other accounts</span><strong>${esc(amount(cache.xmr.otherRaw,12))} XMR</strong></div><p class="subtle">Not counted above. Move it to the main account in Feather or Cake.</p>`:''}${receivingXmr()?`<div class="review-line"><span>Receiving</span><strong>${esc(receivingXmr().amount)}</strong></div><p class="subtle">${esc(receivingXmr().status)}</p>`:''}${last?`<div class="review-line"><span>Last synced</span><strong>${esc(last)}</strong></div>`:''}`:''}<div class="sync-state" id="sync-state" hidden><span>Syncing</span><strong id="sync-pct">0%</strong></div><div class="sync-track" role="progressbar" aria-label="Monero scan progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div id="sync-bar"></div></div><p id="progress" class="busy"></p><button class="primary wide" id="sync" data-keep>Sync balance</button><button class="secondary wide" id="stop-sync" data-keep hidden>Pause scan</button><button class="secondary wide" id="send-native">Send XMR</button>`:'<div class="notice">A public Monero address shows XMR20 inscriptions only. Import the Monero recovery phrase to see native XMR and send.</div>'}`);
 on('sync',()=>{void pf()?.refresh();void syncInPanel();});paintSyncPanel();void panelSyncs(a).then(yes=>{if(yes&&$('#sync'))void syncInPanel();});
 on('stop-sync',()=>{const stop=$('#stop-sync');if(stop)stop.disabled=true;if($('#progress'))$('#progress').textContent='Pausing after the current block batch… Progress is saved.';native?.notify('stop');});
 on('send-native',()=>sendAsset('xmr',null,{back:nativePanel}));
 const changeHeight=$('#restore-height');if(changeHeight){changeHeight.style.padding='0';changeHeight.style.marginLeft='10px';}
 on('restore-height',()=>{if(!busy)restoreHeightPanel();});}
// The Monero balance screen joins a running sync, or starts one when there is no balance yet (not a long first scan).
async function panelSyncs(a){if(!a?.xmrSeed||busy)return false;if(xmrSyncing)return true;if(cache.xmr&&!cache.xmr.saved)return false;const key=nativeScanKey(a);return a.height>=XMR20_MONERO_START||Boolean(key&&await scanCache.load(key));}
function paintSyncPanel(){
 const state=$('#sync-state');if(!state)return;const on=xmrSyncing>0||panelSyncing;
 state.hidden=!on;$('#sync-pct').textContent=xmrGlide.text||'Connecting…';$('#sync').hidden=on;$('#stop-sync').hidden=!on;
 const bar=$('#sync-bar');bar.parentElement.hidden=!on;bar.style.width=xmrGlide.value+'%';bar.parentElement.setAttribute('aria-valuenow',String(Math.floor(xmrGlide.value)));}
let panelSyncing=false;
async function syncInPanel(){
 if(panelSyncing)return;const e=epoch;panelSyncing=true;if($('#error'))$('#error').textContent='';if($('#stop-sync'))$('#stop-sync').disabled=false;paintSyncPanel();let failed='';
 try{await nativeSync(e);cache.nativePrices=await nativePriceClient.load();}catch(error){failed=error?.message||'Could not sync. Try again.';}
 panelSyncing=false;if(e!==epoch||!vault)return;
 if($('#sync-state')&&!busy){if(failed){paintSyncPanel();$('#progress').textContent='';$('#error').textContent=failed;}else nativePanel();}
 if(!failed)render();}
// An imported wallet scans from block 0 unless a height was typed at import, and a birthday is
// never inferred. The user may choose a later block for an existing account here. Saved scan progress is keyed
// by restore height, so a new height starts a fresh scan record and the old record is removed.
function restoreHeightPanel(){
 const a=account();if(!a?.xmrSeed)return;
 show('Restore height',`<p class="subtle">This wallet scans Monero from the block below. XMR received before it will not appear in your balance until you choose an earlier block.</p><label>Restore height<input id="restore-height-value" inputmode="numeric" autocomplete="off" spellcheck="false" value="${a.height}"></label><button class="secondary wide" id="restore-height-xmr20">Use XMR20 start · block ${XMR20_MONERO_START.toLocaleString()}</button><p class="subtle">XMR20 tokens did not exist on Monero before block ${XMR20_MONERO_START.toLocaleString()} (28 September 2026). Choose an earlier block if this wallet received XMR before then.</p>${HEIGHT_HELP_HTML}<p id="progress" class="busy"></p><button class="primary wide" id="restore-height-save">Save and start a new scan</button><button class="text-btn wide" id="restore-height-back">Back</button>`);
 on('restore-height-xmr20',()=>{const input=$('#restore-height-value');if(input)input.value=String(XMR20_MONERO_START);});
 wireHeightHelp('restore-height-value');
 on('restore-height-back',()=>{if(!busy)nativePanel();});
 on('restore-height-save',()=>run(async e=>{
  const text=$('#restore-height-value').value.trim().replaceAll(',','');
  if(!/^\d{1,8}$/.test(text))throw Error('Enter a block number, for example '+XMR20_MONERO_START+'.');
  const height=Number(text);if(height===a.height){nativePanel();return;}
  if(height>0){
   let tip;try{tip=await creationHeight(e,$('#restore-height-save'));}catch{throw Error('Could not check the current Monero height. Try again.');}
   if(tip===null)return;if(height>tip)throw Error('That block has not been mined yet. Choose a block below '+tip.toLocaleString()+'.');
  }
  same(e);if(account()?.id!==a.id)throw Error('Wallet changed.');
  const previous=a.height,oldKey=nativeScanKey(a);
  if(nativeId===a.id){native?.close();native=null;nativeId='';}
  const previousChosen=a.heightChosen;a.height=height;a.heightChosen=true;
  try{await persist();}catch(error){a.height=previous;a.heightChosen=previousChosen;throw error;}
  same(e);if(oldKey)void scanCache.clear(oldKey);
  forgetXmr(a.xmr);void session('forget',{address:a.xmr});
  toast('Restore height saved');nativePanel();
 }));
}
// Ordinary XMR sends freeze XMR20 token carriers first. When a coin's
// transaction data is not available locally, the user may allow a node lookup
// that reveals this wallet's transaction ids to the node; never silently.
async function nativeRecoveryPanel(e=epoch){
 const a=account();show('Monero payments & recovery','<p class="subtle">Opening this wallet’s saved receipts…</p>');
 const client=await nativeOpen(e),status=await client.call('paymentRecoveryStatus');same(e);
 if(!modal.open)return;
 show('Monero payments & recovery',`<p class="subtle">Saved payments keep their exact transaction. Checking or reopening this screen does not send anything.</p>${status.recoveryOnly?'<p class="notice">This restored journal permits recovery of saved operations. New spending stays locked until reconciliation.</p>':''}<div id="native-saved-payments">${status.payments.map((row,i)=>`<button class="secondary wide" id="native-payment-${i}">${esc(compactTokenBalance(row.amountRaw,12))} XMR → ${esc(short(row.to))}</button>`).join('')||'<p class="subtle">No saved XMR payments.</p>'}</div><button class="secondary wide" id="native-export-recovery">Download encrypted transaction recovery</button><label for="native-import-recovery">Restore encrypted transaction recovery</label><input type="file" id="native-import-recovery" accept=".xmr20-recovery,application/octet-stream"><p class="subtle">Keep this file with your wallet backup. It preserves native token, market and payment approvals; a recovery phrase alone cannot restore unpublished approvals. Restore into the same Monero wallet.</p>`);
 status.payments.forEach((row,i)=>on('native-payment-'+i,()=>void run(async generation=>{
  let receipt=(vault.receipts||[]).find(r=>r.accountId===a.id&&r.chain==='monero'&&r.symbol==='XMR'&&r.hash===row.txid);
  if(!receipt)receipt=await record({chain:'monero',hash:row.txid,to:row.to,amount:amount(row.amountRaw,12).replaceAll(',',''),symbol:'XMR',status:'Submission uncertain · check receipt'});
  same(generation);nativePaymentScreen(receipt);
 })));
 on('native-export-recovery',()=>void run(async generation=>{
  const result=await client.call('exportPaymentRecovery');same(generation);
  const blob=new Blob([result.packageBytes],{type:'application/octet-stream'}),url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download='xmr20-transactions-'+a.id+'.xmr20-recovery';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);toast('Encrypted transaction recovery downloaded');
 }));
 $('#native-import-recovery').onchange=event=>void run(async generation=>{
  const file=event.target.files?.[0];if(!file)return;if(file.size>16*1024*1024+64)throw Error('Recovery file is too large.');
  const packageBytes=new Uint8Array(await file.arrayBuffer());same(generation);
  try{await client.call('importPaymentRecovery',{packageBytes},120000);same(generation);}finally{packageBytes.fill(0);}
  await nativeRecoveryPanel(generation);
 });
}
function nativePaymentScreen(receipt,back=()=>void run(nativeRecoveryPanel)){
 const a=account(),generation=epoch,current=()=>{same(generation);if(account()?.id!==a.id)throw Error('Wallet changed.');};
 let submitted=false;
 const draw=(text,action='check',feeRaw=null)=>{
  current();show('XMR payment',receiptHTML(receipt)+(feeRaw?`<div class="review-line"><span>Saved network fee</span><strong>${esc(amount(feeRaw,12))} XMR</strong></div>`:'')+`<p class="subtle">${esc(text)}</p><p class="busy" id="progress"></p><button class="primary wide" id="native-payment-action">${action==='retry'?'Submit saved payment':'Check payment'}</button><button class="text-btn wide" id="native-payment-back">${submitted?'Done':'Back'}</button>`);
  on('native-payment-back',()=>{current();if(submitted){modal.close();modal.innerHTML='';screen='activity';render();}else back();});
  on('native-payment-action',()=>void run(async e=>{
   current();const client=await nativeOpen(e);current();
   if(action==='retry'){
    const scanning=nativeSyncLane.pending(client);if(scanning){$('#progress').textContent='Saving scan progress before submitting the saved payment…';client.notify('stop');await scanning.catch(error=>{if(error.code!=='sync-paused')throw error;});current();}
    const review=await client.call('prepareRecovery',{txid:receipt.hash,node:nodeFor()});current();
    if(review.hash!==receipt.hash||review.to!==receipt.to||review.amountRaw!==String(units(receipt.amount,12)))throw Error('Saved payment details changed. Nothing was submitted.');
    receipt.status='Submitting · check receipt';await persist();current();
    try{await client.call('relay',{reviewId:review.id},120000);payProofResent(receipt.hash);current();receipt.status='Submitted · awaiting confirmation';await persist();forgetXmr(a.xmr);await session('forget',{address:a.xmr});current();submitted=true;draw('The same saved payment was submitted. Check its confirmations before sending again.');}
    catch(error){current();receipt.status='Submission uncertain · check receipt';await persist();draw('The submission response was not confirmed. Check this payment before retrying.');}
    return;
   }
   $('#progress').textContent='Checking the saved transaction with your Monero node…';
   const result=await client.call('checkPayment',{txid:receipt.hash,node:nodeFor()},120000);current();
   if(result.hash!==receipt.hash)throw Error('Payment status did not match this receipt.');
   if(result.state==='confirmed'||result.state==='pending'){
    receipt.status=result.state==='confirmed'?'Confirmed · '+result.confirmations+' confirmations':'Submitted · awaiting confirmation';await persist();forgetXmr(a.xmr);await session('forget',{address:a.xmr});current();submitted=true;
    draw(result.state==='confirmed'?'Your payment is confirmed on Monero.':'Your payment is in the Monero transaction pool, awaiting confirmation. No second payment is needed.');return;
   }
   if(result.state!=='not-found')throw Error('Payment status is unavailable. Your saved payment is kept.');
   if(result.saved){
    const saved=result.payment;if(!saved||saved.to!==receipt.to||saved.amountRaw!==String(units(receipt.amount,12)))throw Error('Saved payment differs from this receipt. Nothing was submitted.');
    draw('Your node has not found this payment yet. You can submit its exact saved transaction; this cannot create a second payment.', 'retry',saved.feeRaw);return;
   }
   if(['xmr-not-submitted','xmr-recovery-required'].includes(receipt.submitState)){
    receipt.status='Not submitted';await persist();current();
    show('Payment not sent',receiptHTML(receipt)+'<p class="subtle">Submission never started and no signed payment was saved. You can return to Send and try again.</p><button class="primary wide" id="native-payment-back">Back to Send</button>');on('native-payment-back',()=>sendAsset('xmr',null,{to:receipt.to,amount:receipt.amount}));return;
   }
   draw('Your node has not found this payment and its signed recovery is missing on this device. Keep this receipt; restore its encrypted transaction recovery before retrying.');
  }));
 };
 draw('Check whether this payment reached Monero. This shares only its transaction ID with your selected node and does not send funds.');
}
// What is available to send of this asset, under the amount.
function sendAvailable(kind,row){const v=kind==='xmr'?/^\d+$/.test(String(cache.xmr?.unlockedRaw??''))?amount(String(cache.xmr.unlockedRaw),12)+' XMR':'':kind==='sol'?/^\d+$/.test(String(cache.sol??''))?amount(String(cache.sol),9)+' SOL':'':/^\d+$/.test(String(row?.amountRaw??''))?amount(String(row.amountRaw))+' '+(row.ticker||''):'';return v?'Available '+esc(v.trim()):'';}
// The typed amount in US dollars, when a price is known.
function sendUsd(kind,row,decimals){const out=$('#send-usd'),input=$('#send-amount');if(!out||!input)return;const worth=raw=>kind==='xmr'?nativeUsd(raw,12,cache.nativePrices?.xmr):kind==='sol'?nativeUsd(raw,9,cache.nativePrices?.sol):tokenUsd({mint:row?.mint,amountRaw:raw},currentQuote(cache.prices,row?.mint));let v=null;try{v=worth(String(units(input.value.trim()||'0',decimals)));if(v===0&&worth(kind==='xmr'?'1000000000000':kind==='sol'?'1000000000':'1000000')===null)v=null;}catch{}out.textContent=v===null?'':v>0&&v<0.01?'<$0.01':'~'+usd(v);}
// The window's close button as a back arrow (to `back` when given); Cancel does the same.
function backHeader(back){const x=$('#close');if(!x)return;const close=x.onclick,go=()=>{if(!busy)back?back():close?.();};x.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6"/></svg>';x.setAttribute('aria-label','Back');x.onclick=go;on('send-cancel',go);}
function sendAsset(kind,row,draft={}){if(kind==='token'&&isJointHolding(row)){if(nativeTokenSends&&row.mint===nativeTokenMetadata()?.mint)return void run(()=>openNativeTokens('convert',{setup:true}));if(privateBridgeTest)return jointDetail(row);return void bridgeUI.open({mint:row.mint,direction:'xmr-to-xmr'});}const a=account(),symbol=kind==='sol'?'SOL':kind==='xmr'?'XMR':row.ticker,chain=kind==='sol'?'solana':kind==='xmr'?'monero':row.network;if(canLinkSolana(a)&&(chain==='solana'||kind==='token'&&chain==='monero')){linkSolana(()=>sendAsset(kind,row));return;}if(a.watch||(chain==='solana'&&!a.solSecret)||(chain==='monero'&&!a.xmrSeed)){show('Watch-only account','<p class="notice">Import the recovery key for this wallet to send. Public addresses can only view balances.</p>');return;}
 show('Send '+symbol,`<div class="send-page"><div class="send-coin">${kind==='xmr'?'<span class="coin-wrap big"><span class="coin xmr">M</span></span>':kind==='sol'?`<span class="coin-wrap big"><span class="coin sol">${icon('sol')}</span></span>`:tokenCoin(row,true)}</div>${draft.pick?`<select id="send-asset-choice" aria-label="Asset">${sendChoices().map(item=>`<option value="${esc(item.id)}" ${item.id===(kind==='token'?'token-'+cache.rows.indexOf(row):kind)?'selected':''}>${esc(item.label)}</option>`).join('')}</select>`:''}<input id="to" class="send-field" aria-label="Recipient’s ${chain==='monero'?'Monero':'Solana'} address" aria-describedby="to-hint" autocomplete="off" spellcheck="false" placeholder="Recipient’s ${chain==='monero'?'Monero':'Solana'} address"><p id="to-hint" class="field-hint" aria-live="polite"></p><div class="send-amount"><input id="send-amount" class="amount-input" aria-label="Amount (${esc(symbol)})" aria-describedby="amount-hint" inputmode="decimal" placeholder="Amount" autocomplete="off"><span class="send-unit">${esc(symbol)}</span><button type="button" class="amount-max" id="send-amount-max" aria-label="Use maximum available amount">Max</button></div><div class="send-under"><span id="send-usd"></span><span id="send-available">${sendAvailable(kind,row)}</span></div><p id="amount-hint" class="field-hint" aria-live="polite"></p><button class="secondary wide" id="swap-fields" hidden>Swap address and amount</button><div id="send-fee" class="subtle" aria-live="polite">${kind==='xmr'?'Network fee: up to 0.0001 XMR.':chain==='monero'?'The service pays the network fee.':''}</div>${kind==='token'&&chain==='monero'?'<button class="text-btn" id="pending-sends">Check pending sends & bridges</button>':''}</div><p id="progress" class="busy"></p><button class="secondary" id="send-cancel">Cancel</button><button class="primary" id="review">Send</button>`);
 backHeader(draft.back);if(draft.pick)$('#send-asset-choice').onchange=event=>chooseSend(event.target.value,true);
 const decimals=kind==='sol'?9:kind==='xmr'?12:6;
 const validAddress=value=>{if(chain==='solana')return solAddress(value);const c=checkMoneroAddress(value,'mainnet');return c.valid&&(kind==='xmr'||c.kind==='standard');};
 function fields(){return sendFieldState($('#to').value,$('#send-amount').value,{decimals,validAddress});}
 function hints(){const state=fields();sendUsd(kind,row,decimals);$('#swap-fields').hidden=!state.swapped;$('#to-hint').textContent=state.swapped?'This looks like the token amount.':state.to&&!state.addressValid?'Paste the complete recipient address here.':'';$('#amount-hint').textContent=state.amountIsAddress?'This looks like a wallet address. Enter the number of tokens here.':state.amount&&!state.amountValid?`Enter an amount greater than zero, with up to ${decimals} decimal places.`:'';$('#to').setAttribute('aria-invalid',String(!!state.to&&!state.addressValid));$('#send-amount').setAttribute('aria-invalid',String(!!state.amount&&!state.amountValid));return state;}
 $('#to').value=draft.to||'';$('#send-amount').value=draft.amount||'';hints();
 let maxPrepared=null;
 const formInput=$('#send-amount'),toInput=$('#to'),sendButton=$('#review'),generation=epoch;
 const formCurrent=()=>generation===epoch&&account()?.id===a.id&&modal.open&&formInput.isConnected;
 let carrierPrompt=null;
 const clearCarrierPrompt=()=>{carrierPrompt=null;$('#carrier-node-check')?.remove();sendButton.hidden=false;};
 const invalidatePreparation=()=>{maxPrepared=null;if(carrierPrompt){clearCarrierPrompt();$('#error').textContent='';}};
 formInput.addEventListener('input',invalidatePreparation);toInput.addEventListener('input',invalidatePreparation);
 function carrierCheckError(error,e,retryMax=false){
  if(error?.code!=='carrier-check-unavailable'||e!==epoch||!formCurrent())return error;
  maxPrepared=null;clearCarrierPrompt();
  const bound={node:nodeFor(),to:toInput.value,amount:formInput.value},prompt={};
  const current=()=>carrierPrompt===prompt&&formCurrent()&&nodeFor()===bound.node&&toInput.value===bound.to&&formInput.value===bound.amount;
  carrierPrompt=prompt;sendButton.hidden=true;
  $('#error').insertAdjacentHTML('afterend',`<button class="primary wide" id="carrier-node-check">${retryMax?'Check coins for Max':'Check coins'}</button>`);
  const stillCurrent=()=>{if(current())return true;if(formCurrent()&&carrierPrompt===prompt){clearCarrierPrompt();$('#error').textContent='Send details changed. Try again.';}return false;};
  on('carrier-node-check',()=>{if(!stillCurrent())return;void run(async next=>{
   if(!stillCurrent())return;
   $('#progress').textContent='Checking which coins are safe to spend…';
   const client=await nativeOpen(next);if(!stillCurrent())return;
   // Permission applies only to this explicit read-only check. The worker keeps
   // hash-verified extras locally; subsequent preparations never inherit consent.
   await client.call('checkCarriers',{node:bound.node,carrierLookup:'node'},120000);same(next);
   if(!stillCurrent())return;
   clearCarrierPrompt();$('#error').textContent='';$('#progress').textContent='';
   if(retryMax)await fillSendMaximum(next);
   else $('#progress').textContent='Coins checked. Click Send to continue.';
  });});
  return Error('Check your coins before sending to protect any XMR20 tokens. This shares their transaction IDs with your selected Monero node; nothing is sent.');
 }
 const quoteTerms=()=>{const state=fields();return state.addressValid&&state.amountValid?{to:state.to,amount:state.amount}:null;};
 if(chain==='solana'){
  sendPreview=createJointCreditPreview({isCurrent:formCurrent,prepare:input=>kind==='sol'?prepareSolSend(a,input.to,input.amount):prepareSolanaTokenSend({row,owner:a.sol,...input}),changed:state=>{
   const ready=sendPreview?.matches(quoteTerms()),retry=state.status==='error';sendButton.dataset.disabled=String(!ready&&!retry);sendButton.disabled=busy||!ready&&!retry;sendButton.textContent=retry?'Retry fee check':'Send';
   const p=state.value;$('#send-fee').innerHTML=ready?`<div class="review-line"><span>Network fee</span><strong>${esc(amount(p.feeRaw,9))} SOL</strong></div>${p.netRaw?`<div class="review-line"><span>Recipient receives</span><strong>${esc(amount(p.netRaw))} ${esc(symbol)}</strong></div><small>Token fee: ${esc(amount(String(p.fee)))} ${esc(symbol)} · Account cost: ${esc(amount(p.rentRaw,9))} SOL</small>`:''}`:esc(state.status==='loading'?'Checking fees…':state.error||'Enter the amount and recipient to check fees.');
  }});
  const requestQuote=()=>sendPreview?.request(quoteTerms());formInput.addEventListener('input',requestQuote);toInput.addEventListener('input',requestQuote);requestQuote();
 }
 async function fillSendMaximum(e){
  maxPrepared=null;
  const input=$('#send-amount'),recipient=$('#to'),to=recipient.value.trim();
  if((kind==='xmr'||kind==='sol'||chain==='monero')&&!validAddress(to))throw Error('Enter the recipient address first so Max can check the available amount and fee.');
  const current=()=>{same(e);return modal.open&&input.isConnected&&recipient.value.trim()===to&&account()?.id===a.id;};
  $('#progress').textContent='Checking maximum available amount…';
  await fillMaximum(input,async()=>{
   if(kind==='sol')return solanaMaximum(a.sol,to);
   if(kind==='token'&&chain==='solana')return solanaTokenMaximum(a.sol,row.mint);
   if(kind==='xmr'){
    const client=await readyToSend(e);
    try{const node=nodeFor(),review=await callSynced(e,client,'prepareMax',{to,node,carrierLookup:'local'});if(!current())return review.amountRaw;maxPrepared={...review,node,client};}catch(error){throw carrierCheckError(error,e,true);}return maxPrepared.amountRaw;
   }
   const token=await login(a);same(e);const q=await walletRequest(token,'moneroTransferQuote',{launchId:row.id,from:a.xmr,to,amountRaw:'1'});same(e);validateTransferQuote(q,a,row,to,'1');
   return maximumRaw(q.availableRaw,{limit:TOKEN_TRANSFER_LIMIT});
  },{decimals,isCurrent:current,onFill:()=>{hints();sendPreview?.request(quoteTerms());$('#amount-hint').textContent=kind==='xmr'||kind==='sol'?'Maximum after the network fee.':'Maximum available for this transfer. Token fees, if any, are deducted once when sent.';}});
  if(current())$('#progress').textContent='';
 }
 on('send-amount-max',()=>run(fillSendMaximum));
 on('pending-sends',()=>{const saved={to:$('#to').value,amount:$('#send-amount').value};void run(e=>showPendingDebits(row,()=>sendAsset(kind,row,saved),e));});
 $('#to').addEventListener('input',hints);$('#send-amount').addEventListener('input',hints);
 on('swap-fields',()=>{if(busy)return;const state=fields();if(!state.swapped)return;$('#to').value=state.amount;$('#send-amount').value=state.to;$('#error').textContent='';hints();sendPreview?.request(quoteTerms());$('#review').focus();});
 on('review',()=>run(async e=>{
 if(carrierPrompt)return;
 if(sendPreview?.state.status==='error'){sendPreview.retry();return;}
 const state=hints();if(state.swapped)throw Error('The address and amount are reversed. Click “Swap address and amount”, then review again.');
 if(!state.addressValid)throw Error(chain==='monero'?'Enter a primary Monero mainnet address in the recipient field.':'Enter a valid Solana address in the recipient field.');
 const to=state.to,value=state.amount,raw=String(units(value,decimals));
 if(chain==='solana'&&!solAddress(to))throw Error('Enter a valid Solana address.');if(chain==='monero'){const c=checkMoneroAddress(to,'mainnet');if(!c.valid||(kind!=='xmr'&&c.kind!=='standard'))throw Error(kind==='xmr'?'Enter a valid Monero mainnet address.':'Enter a primary Monero mainnet address.');}if(to===(chain==='solana'?a.sol:a.xmr))throw Error('Choose a different recipient.');
 if(kind==='xmr'&&nativeSpendRecovery){const prior=matchingOrdinaryReceipt(vault.receipts||[],{accountId:a.id,to,amountRaw:raw});if(prior){nativePaymentScreen(prior,()=>sendAsset(kind,row,{to,amount:value}));return;}}
 else if((vault.receipts||[]).some(r=>r.accountId===a.id&&r.symbol===symbol&&r.to===to&&r.amount===value&&['Submitting · check receipt','Submission uncertain · check receipt','Waiting for inscription','Submitted · awaiting confirmation'].includes(r.status)))throw Error('A matching transfer is already pending. Check Activity before sending again.');
 $('#progress').textContent=kind==='token'&&chain==='monero'?'Verifying available tokens… This can take up to two minutes.':'Checking balance and network fee…';let prepared,token;
 if(chain==='solana'){if(!sendPreview?.matches({to,amount:value}))throw Error('Wait for the amount and fee check.');prepared=sendPreview.state.value;if(Date.now()>=prepared.expires){sendPreview.retry();throw Error('Refreshing the expired fee. Check the updated amount before sending.');}}
 else if(kind==='xmr'){if(maxPrepared&&maxPrepared.client===native&&native?.alive&&maxPrepared.node===nodeFor()&&maxPrepared.to===to&&maxPrepared.amountRaw===raw&&Date.now()<maxPrepared.expires)prepared=maxPrepared;else{maxPrepared=null;const client=await readyToSend(e);$('#progress').textContent='Preparing…';try{prepared=await callSynced(e,client,'prepare',{to,amountRaw:raw,node:nodeFor(),carrierLookup:'local'});}catch(error){throw carrierCheckError(error,e);}}}
 else{checkTransferAmount(raw);if(!a.solSecret)throw Error('Import a Solana key for XMR20 service authentication.');token=await login(a);same(e);try{const q=await walletRequest(token,'moneroTransferQuote',{launchId:row.id,from:a.xmr,to,amountRaw:raw});same(e);validateTransferQuote(q,a,row,to,raw);}catch(error){same(e);if(balanceRejection(error)){const verified=error.availableRaw?`The service reports ${amount(error.availableRaw)} ${symbol} available out of ${amount(error.balanceRaw)} indexed. `:'';throw Error(verified+'The service rejected this amount after checking pending sends and bridges. Check pending requests below; the indexed balance does not show these reservations. Nothing was sent by this review.');}throw error;}prepared={feeRaw:'0',expires:Date.now()+300000};}
 same(e);if(!formCurrent()||fields().to!==to||fields().amount!==value)throw Error('The send details changed. Nothing was sent.');
 if(kind==='xmr'&&BigInt(prepared.feeRaw)>100000000n)throw Error('The Monero fee exceeds 0.0001 XMR. Nothing was sent; try again later.');
 const e2=e;let receipt,authorizationStarted=false;$('#progress').textContent='Sending… Keep this wallet open.';
 try{if(chain==='solana'){const signed=signSolSend(prepared,a.solSecret);receipt=await record({chain,hash:signed.hash,to,amount:value,symbol,status:'Submitting · check receipt'});same(e2);await sendSolSigned(signed.bytes);receipt.status='Submitted · awaiting confirmation';}
 else if(kind==='xmr'){const client=native;if(!client?.alive||nativeId!==a.id)throw Error('The Monero wallet was closed before approval. Go back and review again; nothing was sent.');const payProof=await payProofSending(to,raw,prepared);same(e2);receipt=await record({chain,hash:prepared.hash,to,amount:value,symbol,status:'Submitting · check receipt',...(payProof?{txKey:payProof.txKey}:{})});same(e2);payProofRelaying(payProof);const relayedXmr=await client.call('relay',{reviewId:prepared.id},120000);receipt.status='Submitted · awaiting confirmation';await payProofSent(payProof,relayedXmr);forgetXmr(a.xmr);await session('forget',{address:a.xmr});}
 else{const id=crypto.randomUUID();receipt=await record({chain,intent:id,to,amount:value,symbol,status:'Preparing inscription'});const transfer=await walletRequest(token,'moneroTransferIntent',{id,launchId:row.id,from:a.xmr,to,amountRaw:raw});same(e2);$('#progress').textContent='Signing the inscription locally…';const review=validateTransfer(transfer,a,row,to,raw);const signed=await oneShot('transfer.worker.js','signTransfer',{seed:a.xmrSeed,review});same(e2);receipt.status='Submitting · check receipt';await persist();same(e2);$('#progress').textContent='Submitting inscription… This can take up to two minutes. Keep this wallet open.';authorizationStarted=true;const result=await walletRequest(token,'authorizeMoneroTransfer',{id,signature:signed.signature});receipt.hash=result.txid||null;receipt.status='Waiting for inscription';}
 same(e2);await persist();show('Transfer submitted',receiptHTML(receipt)+'<p class="subtle">Submission is not confirmation. Check the transaction receipt before sending again.</p>'+payProofNote());void refresh();
 }catch(error){payProofFailed(error);if(receipt&&e2===epoch){receipt.status=kind==='token'&&chain==='monero'&&!authorizationStarted?'Unsigned request · check pending sends':'Submission uncertain · check receipt';if(kind==='xmr')receipt.submitState=['xmr-not-submitted','xmr-recovery-required','xmr-submission-unknown'].includes(error.code)?error.code:'unknown';await persist();if(kind==='xmr'&&nativeSpendRecovery){nativePaymentScreen(receipt,()=>sendAsset(kind,row,{to,amount:value}));return;}}throw error;}
 }));
}
async function showPendingDebits(row,back,e){
 const a=account();show('Pending sends & bridges','<p class="busy" id="progress">Checking saved requests for this account…</p>');
 const token=await login(a);same(e);const remote=await walletRequest(token,'account');same(e);const requests=pendingDebits(remote,a,row);
 show('Pending sends & bridges',`<p class="subtle">${esc(row.ticker)} · ${esc(short(a.xmr))}</p><p class="notice">These requests can reserve tokens even while the indexed total still shows them. Signed or submitted requests stay reserved until their outcome is confirmed.</p>${requests.length?requests.map((t,i)=>`<article class="receipt"><strong>${esc(amount(t.amountRaw))} ${esc(row.ticker)} · ${t.kind==='bridge'?'Bridge withdrawal':'Send'}</strong><p>${t.canCancel?'Unsigned request':esc(t.state==='pending'?'Signed request · awaiting confirmation':t.state)}</p>${t.to?`<small>To ${esc(short(t.to))}</small>`:''}<small>Request ${esc(t.id)}</small>${t.txid?`<a href="https://xmrchain.net/tx/${esc(t.txid)}" target="_blank" rel="noopener noreferrer">View transaction ↗</a>`:''}${t.canCancel?`<button class="secondary wide" id="cancel-request-${i}">Review cancellation</button>`:'<p class="subtle">Do not create another send for this request. Its outcome must be checked first.</p>'}</article>`).join(''):'<p class="notice">No pending outgoing requests were returned for this token and Solana sign-in account. This does not verify your available balance. If sending still fails, the service balance needs investigation.</p>'}<button class="secondary wide" id="refresh-pending">Refresh requests</button><button class="text-btn wide" id="pending-back">Back to send</button>`);
 on('pending-back',back);on('refresh-pending',()=>void run(next=>showPendingDebits(row,back,next)));
 requests.forEach((t,i)=>on('cancel-request-'+i,()=>{
  show('Cancel unsigned request?',`<p class="notice">Release the reservation for this unsigned request of ${esc(amount(t.amountRaw))} ${esc(row.ticker)}. This does not send tokens. The service will refuse cancellation if the request has already been signed or submitted.</p><div class="address">${esc(t.id)}</div><button class="primary wide" id="confirm-cancel-request">Cancel this unsigned request</button><button class="secondary wide" id="keep-request">Keep request</button>`);
  on('keep-request',()=>void run(next=>showPendingDebits(row,back,next)));
  on('confirm-cancel-request',()=>void run(async next=>{
   const response=await walletRequest(token,'cancelMoneroTransfer',{id:t.id});same(next);cancellationConfirmed(response,t);
   for(const receipt of vault.receipts||[])if(receipt.accountId===a.id&&receipt.intent===t.id)receipt.status='Cancelled';
   await persist();same(next);toast('Unsigned request cancelled. Review the send again.');await showPendingDebits(row,back,next);
  }));
 }));
}
async function backup(){if(!vault)return;const generation=epoch,current=await store.get('xmr20-vault');same(generation);if(!sameBox(current,box)){box=current;lock(false);throw Error('Wallet changed in another window. Unlock again.');}const blob=new Blob([JSON.stringify({format:'xmr20-extension-backup-v1',vault:box},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='xmr20-encrypted-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);toast('Encrypted backup downloaded');}
function recovery(){show('Unlock recovery keys','<p class="subtle">Re-enter your password to reveal this account’s keys.</p><label>Password<input id="recovery-password" type="password" autocomplete="current-password"></label><button class="primary wide" id="reveal">Reveal keys</button>');on('reveal',()=>run(async e=>{await decryptVault(box,$('#recovery-password').value);same(e);const a=account();show('Recovery keys',`${a.watch?'<p class="subtle">Watch-only accounts contain no recovery keys.</p>':''}${a.solSecret?'<label>Solana private key</label><div class="secrets">'+esc(a.solSecret)+'</div>':''}${a.xmrSeed?'<label>Monero recovery phrase</label><div class="secrets">'+esc(a.xmrSeed)+'</div><p class="subtle">Restore height: '+a.height+'</p>':''}`);}));}
function restoreBackup(){show('Restore encrypted backup','<p class="subtle">Restoring replaces the wallets saved in this extension. Save a backup of the current vault first.</p><label>Backup file<input type="file" accept="application/json,.json" id="backup-file"></label><label>Backup password<input type="password" id="backup-password" autocomplete="current-password"></label><label><input type="checkbox" id="replace"> Replace this extension’s saved vault</label><button class="primary wide" id="restore">Restore backup</button>');on('restore',()=>run(async generation=>{if(!$('#replace').checked)throw Error('Confirm replacement of this extension’s saved vault.');const f=$('#backup-file').files[0];if(!f||f.size>2000000)throw Error('Choose a valid backup file.');const signal=lastLockSignal,b=JSON.parse(await f.text()),pw=$('#backup-password').value;if(b.format!=='xmr20-extension-backup-v1')throw Error('Unsupported backup format.');const data=await decryptVault(b.vault,pw);await writeBox(b.vault,{replace:true,generation});if(generation!==epoch)throw Error('Wallet changed.');endWorkers();box=b.vault;vault=data;password=pw;activeId=data.accounts[0]?.id;await establishSession(generation,signal);epoch++;applyDefaultRestoreHeights();cache={sol:null,xmr:null,rows:[],complete:false,loading:false,note:''};modal.close();modal.innerHTML='';render();void refresh();}));}
[box,preferences,lastLockSignal]=await Promise.all([store.get('xmr20-vault'),store.get('xmr20-preferences').then(normalizePreferences),store.get('xmr20-lock-signal')]);try{globalThis.chrome?.action?.setBadgeText?.({text:''});}catch{}try{await resumeSession();}catch{vault=null;password='';sessionId=null;}render();if(vault)void openSync();
if(typeof __XMR20_JOINT_MAINNET_REVIEW__!=='undefined'&&__XMR20_JOINT_MAINNET_REVIEW__&&new URLSearchParams(location.search).has('request'))void openWebsiteBridge();
async function openWebsiteBridge(){
 const requestId=new URLSearchParams(location.search).get('request');
 async function request(action,data={}){const response=await chrome.runtime.sendMessage({channel:'xmr20-site-approval',requestId,action,...data});if(response?.error)throw Error(response.error);return response.value;}
 try{const v=await request('view');if(v.payXmr)return payXmrRequest(v,request);if(v.signXmrText)return signXmrTextRequest(v,request);if(!vault)throw Error('Unlock and reconnect from the website before bridging.');
  if(v.xmr721)return xmr721Request(v,request);
  show('Bridge from website',`<p class="notice">${esc(v.origin)} wants to open a token bridge. No transaction has been approved.</p><label>Connected account</label><div class="address">${esc(v.account.name)}<br>${esc(v.account.solana)}</div><button class="primary wide" id="website-bridge-open">Use this account and review bridge</button><button class="text-btn wide" id="website-bridge-cancel">Cancel</button>`);
  on('website-bridge-cancel',()=>void request('reject').finally(()=>window.close()));
  on('website-bridge-open',async()=>{const button=$('#website-bridge-open');button.disabled=true;try{await request('opened',{accountId:v.account.id});epoch++;endWorkers();activeId=v.account.id;if(cache.displayScope!==account()?.sol+':'+account()?.xmr)cache={sol:null,xmr:sessionSnapshots[account()?.xmr]||null,rows:[],complete:false,loading:false,note:''};rememberSession();render();void refresh();await bridgeUI.open({mint:v.bridge.mint,amountRaw:v.bridge.amountRaw,direction:v.bridge.direction,from:v.origin});}catch(e){if($('#error'))$('#error').textContent=e.message;button.disabled=false;}});
 }catch(e){show('Bridge connection',`<p>${esc(e.message)}</p><p class="subtle">Reconnect from the requesting website after unlocking. Private keys stay in this extension.</p>`);}
}

async function checkReceipts(){
 const a=account(),e=epoch;if(!a)return;toast('Checking transfers…');void pf()?.refresh();
 try{let remote=null;const receipts=(vault.receipts||[]).filter(r=>r.accountId===a.id);
 for(const r of receipts){
 if(r.kind==='bridge'||r.kind===BRIDGE_RECEIPT)continue;
 if(r.wxmr)continue;
 if(r.chain==='solana'&&r.hash){const result=(await connection.getSignatureStatuses([r.hash],{searchTransactionHistory:true})).value[0];same(e);if(result?.err)r.status='Failed on chain';else if(result?.confirmationStatus==='finalized')r.status='Confirmed';else if(result)r.status='Submitted · awaiting confirmation';}
 else if(r.intent&&a.solSecret){if(!remote){const token=await login(a);remote=await walletRequest(token,'account');}same(e);const t=(remote.moneroTransfers||[]).find(t=>t.id===r.intent);if(t){r.hash=t.txid||r.hash;r.status=t.state==='complete'?'Confirmed':t.state==='cancelled'?'Cancelled':t.state==='halted'?'Review required':t.state==='reserved'?'Reserved · check pending sends':'Waiting for inscription';}}
 else if(r.chain==='monero'&&r.hash){const d=await jsonFetch(preferences.moneroNode+'/get_transactions',{txs_hashes:[r.hash],decode_as_json:false});same(e);const tx=d.txs?.find(t=>t.tx_hash===r.hash);if(tx)r.status=tx.in_pool?'Submitted · awaiting confirmation':'Confirmed';}
 }
 if(receipts.some(r=>r.wxmr)){await (await loadSolXmr()).refresh(solXmrHost(),receipts.filter(r=>r.wxmr));same(e);}
 same(e);await persist();render();toast('Transaction status updated');
 }catch{toast('Status unavailable. Keep your receipts and retry.');}
}

// xmr20.org asked for this account's Mordinals screens or for the approval of one XMR721 record. The background binds the
// request to one tab, one account and one unlocked session; the page gets back only that the screens opened, or the
// record's code and state. Closing the window refuses.
async function xmr721Request(v,request){
 if(account()?.id!==v.account.id){show('Mordinals',`<p class="notice">${esc(v.origin)} asked for ${esc(v.account.name)}. Select that account in Mordinals Wallet, then try again on the website.</p>`);await request('reject').catch(()=>{});return;}
 const host={show,on,run,same,toast,esc,account,$,workerClient,short,store,payXmr:{prepare:async destinations=>{const e=epoch;const client=await nativeOpen(e);await nativeSync(e,client);same(e);return client.call('preparePayments',{destinations,node:nodeFor(),carrierLookup:'local'},150000);},relay:async review=>{const a=account(),client=native;if(!client?.alive||nativeId!==a?.id)throw Error('The Monero wallet was closed before approval. Review again; nothing was sent.');const sent=await client.call('relay',{reviewId:review.id},180000);forgetXmr(a.xmr);void autoCatchUp();return sent;}}};
 if(v.xmr721==='openMordinals'){await request('done',{accountId:v.account.id});openMordinals(host);return;}
 let out;
 try{out=await approveXmr721Record(host,v.record,{origin:v.origin});}catch{await request('reject').catch(()=>{});window.close();return;}
 // From here the record is with the relay. If the website stopped waiting (it left, disconnected or the request ran out),
 // say so here instead of reporting a refusal.
 try{await request('done',{accountId:v.account.id,result:out});window.close();}
 catch{show('XMR721',`<p class="notice">The record was sent (code ${esc(String(out.id).slice(0,32))}). The website stopped waiting for this window; the record shows there once it is in a block.</p>`);}}

// xmr20.org asked this wallet to pay an amount to a Monero address (for a mint: the relay's one-time payment address). The
// background checked the address (mainnet main address or subaddress), the amount (above 0, at most 1 XMR) and the label.
// Once the wallet is unlocked, this window opens the wallet's own Send XMR screen with the address and the amount filled
// in, under one line with the site's label. Nothing is sent until the person presses Send there, as for any other send.
// Two guards: Send waits 1.5 seconds after the screen opens (a click meant for the website must not land on it), and when the
// request ends (10 minutes) the filled-in screen says so and its Send stays off. The page only learns that this window opened.
// No initial value: this line runs after the request handler may already have set it.
var payAfterUnlock;
function payUnlocked(){const next=payAfterUnlock;payAfterUnlock=null;if(next)setTimeout(next,0);}
function payXmrText(raw){const s=String(raw).padStart(13,'0'),fraction=s.slice(-12).replace(/0+$/,'');return String(BigInt(s.slice(0,-12)))+(fraction?'.'+fraction:'');}
function payXmrRequest(v,request){
 let site='The website';try{site=new URL(v.origin).host;}catch{}
 const open=async()=>{
  let p=null,left=0;
  // Read the request again: it may have run out (10 minutes) or been answered in another window.
  try{const w=await request('view');p=w.payXmr;left=w.expiresIn;if(!p||typeof p.address!=='string'||!/^[1-9][0-9]{0,12}$/.test(p.amount)||!Number.isSafeInteger(left)||left<=0)throw Error();await request('done');}
  catch{show('Pay with XMR',`<p class="notice">This payment request from ${esc(site)} has ended. Start the payment again on the website. Nothing was sent.</p>`);return;}
  const a=account();
  if(!a?.xmr||!a.xmrSeed||a.watch){show('Pay with XMR',`<p class="notice">${esc(site)} asks you to pay ${esc(payXmrText(p.amount))} XMR. ${esc(a?.name||'This account')} has no Monero wallet that can send. Select an account with a Monero wallet, then start the payment again on the website. Nothing was sent.</p>`);return;}
  payProofArm(p,request,site);sendAsset('xmr',null,{to:p.address,amount:payXmrText(p.amount)});
  modal.querySelector('.modal-body')?.insertAdjacentHTML('afterbegin',`<p class="notice" id="pay-request-note">${esc(site)} asks you to pay this${p.label?': '+esc(p.label):'.'}</p>`);
  const note=$('#pay-request-note'),send=$('#review');if(!note||!send)return;payProofLine(note);
  let ended=false;
  send.dataset.disabled='true';send.disabled=true;
  setTimeout(()=>{if(send.isConnected&&!ended){delete send.dataset.disabled;send.disabled=busy;}},1500);
  // A send already under way finishes; the screen is only changed once it is idle.
  const end=()=>{if(!note.isConnected)return;if(busy){setTimeout(end,1000);return;}ended=true;
   note.textContent=site+' asked for this payment more than 10 minutes ago. The request has ended; start the payment again on the website.';send.dataset.disabled='true';send.disabled=true;};
  setTimeout(end,left);
 };
 if(vault){void open();return;}
 payAfterUnlock=open;
}

// xmr20.org asked this wallet to sign a message with its Monero main address (signXmrText): wallet2's "SigV2", made with the
// spend key, as Feather's Tools > Sign/verify message makes it. The background checked the message (plain text, 1 to 4096
// characters, line breaks but no other control characters) and the label. Once the wallet is unlocked, this window shows the
// main address of the selected account, the label and the whole message. Nothing is signed until the person presses Sign
// (off for the first 1.5 seconds, and again once the 10 minutes of the request end). The signature is checked here, and
// again by the background, before the website can read it with result {id}. Cancel ends the request.
function signXmrTextRequest(v,request){
 let site='The website';try{site=new URL(v.origin).host;}catch{}
 const open=async()=>{
  let s=null,left=0;
  // Read the request again: it may have run out (10 minutes) or been answered in another window.
  try{const w=await request('view');s=w.signXmrText;left=w.expiresIn;if(!s||typeof s.message!=='string'||!s.message||typeof s.label!=='string'||!Number.isSafeInteger(left)||left<=0)throw Error();}
  catch{show('Sign message',`<p class="notice">This signing request from ${esc(site)} has ended. Start again on the website. Nothing was signed.</p>`);return;}
  const a=account();
  if(!a?.xmr||!a.xmrSeed||a.watch){show('Sign message',`<p class="notice">${esc(site)} asks you to sign a message with your Monero address. ${esc(a?.name||'This account')} has no Monero wallet that can sign. Select an account with a Monero wallet, then start again on the website. Nothing was signed.</p>`);return;}
  show('Sign message',`<p class="notice" id="sign-request-note">${esc(site)} asks you to sign this message with your Monero address</p><div class="address" id="sign-request-address">${esc(a.xmr)}</div>${s.label?`<p class="subtle" id="sign-request-label">${esc(s.label)}</p>`:''}<p class="subtle">Message</p><div class="address" id="sign-request-message" tabindex="0">${esc(s.message)}</div><p id="sign-request-progress" class="busy"></p><button class="primary wide" id="sign-request-sign">Sign</button><button class="secondary wide" id="sign-request-cancel">Cancel</button>`);
  const note=$('#sign-request-note'),box=$('#sign-request-message'),sign=$('#sign-request-sign');if(!note||!box||!sign||!$('#sign-request-progress'))return;
  Object.assign(box.style,{whiteSpace:'pre-wrap',maxHeight:'220px',overflowY:'auto',userSelect:'text'});
  let over=false;
  sign.dataset.disabled='true';sign.disabled=true;
  setTimeout(()=>{if(sign.isConnected&&!over){delete sign.dataset.disabled;sign.disabled=busy;}},1500);
  // A signature already under way finishes (the background refuses it once the request has ended).
  const end=()=>{if(!note.isConnected)return;if(busy){setTimeout(end,1000);return;}over=true;
   note.textContent=site+' asked for this signature more than 10 minutes ago. The request has ended; start again on the website.';sign.dataset.disabled='true';sign.disabled=true;};
  setTimeout(end,left);
  on('sign-request-cancel',()=>{if(busy)return;void request('reject').catch(()=>{}).finally(()=>window.close());});
  // Its own progress line: the Monero scan reports into #progress, which this screen does not have.
  const progress=$('#sign-request-progress');
  on('sign-request-sign',()=>run(async e=>{
   try{
    if(over)throw Error('This request has ended. Nothing was signed.');
    if(account()?.id!==a.id)throw Error('The selected account changed. Start again on the website. Nothing was signed.');
    progress.textContent='Opening your Monero wallet…';
    const client=await nativeOpen(e);same(e);
    progress.textContent='Signing…';
    const out=await signXmrTextCall(e,client,s.message,progress);same(e);
    if(out?.address!==a.xmr||!verifyXmrTextSignature(s.message,a.xmr,out.signature))throw Error('The signature could not be checked. Nothing was given to the website.');
    try{await request('done',{address:out.address,signature:out.signature});}
    catch{throw Error('The signature was not given to '+site+': the request has ended or was closed. Start again on the website.');}
    window.close();
   }finally{progress.textContent='';}
  }));
 };
 if(vault){void open();return;}
 payAfterUnlock=open;
}
// The Monero worker does one thing at a time: a running scan is asked to pause at its next block batch (its progress is
// saved), again every second, since a scan that is only about to start ignores the first request.
async function signXmrTextCall(e,client,message,progress){
 for(let i=0;i<120;i++){
  const scan=nativeSyncLane.pending(client);
  if(scan){client.notify('stop');progress.textContent='Pausing the Monero scan to sign. Progress is saved…';await Promise.race([scan.catch(()=>{}),new Promise(r=>setTimeout(r,1000))]);same(e);continue;}
  try{return await client.call('signText',{message},60000);}
  catch(error){same(e);if(error?.message!=='Wallet is busy syncing.')break;await new Promise(r=>setTimeout(r,1000));}
 }
 throw Error('Could not sign with this Monero wallet. Nothing was given to the website.');
}

// payXmr with proof:true: the filled-in Send XMR screen of a payment request, with one more line and the address and amount
// locked (no editing, no Max, no other asset), so the proof is always of the requested payment. Once Send has built the
// transaction, and before it is handed to Monero, the window gives the background its transaction ID and key ("sending",
// checked against the request; refused once the request has ended, and then nothing is sent). The background answers the
// website's result {id} with them from then on: "done" once Monero took the transaction, "uncertain" if the hand-off failed
// or its window closed on the way. When the wallet knows nothing reached Monero (it stopped before the hand-off, or the worker
// says the payment was not submitted), the request goes back to waiting for a send ("notSent"). The key is also kept with the
// payment's receipt in the wallet, and the submitted screen shows the ID and key.
// No initial values: these lines run after the request handler may already have set them.
var payProofArmed,payProofInFlight,payProofLast,payProofShown;
function payProofArm(p,request,site){payProofArmed=p.proof===true?{address:p.address,amount:p.amount,request,site}:null;payProofShown=null;}
function payProofLine(note){
 const armed=payProofArmed;if(!armed)return;
 note.insertAdjacentHTML('afterend',`<p class="subtle" id="pay-proof-line">When this payment is sent, ${esc(armed.site)} gets its transaction ID and transaction key.</p>`);
 for(const id of ['to','send-amount']){const input=$('#'+id);if(input)input.readOnly=true;}
 for(const id of ['send-amount-max','send-asset-choice','swap-fields']){const control=$('#'+id);if(control){control.dataset.disabled='true';control.disabled=true;}}
 const max=$('#send-amount-max');if(max)max.hidden=true;
}
async function payProofSending(to,amountRaw,prepared){
 const armed=payProofArmed;payProofShown=null;payProofInFlight=null;
 if(!armed||to!==armed.address||amountRaw!==armed.amount)return null;
 if(prepared?.to!==armed.address||prepared.amountRaw!==armed.amount||!/^[0-9a-f]{64}$/.test(prepared.hash||'')||typeof prepared.txKey!=='string'||!/^(?:[0-9a-f]{64}){1,17}$/.test(prepared.txKey))
  throw Error('The proof of this payment could not be kept, so it was not sent. Start the payment again on the website.');
 try{await armed.request('sending',{txid:prepared.hash,txKey:prepared.txKey,to:prepared.to,amountRaw:prepared.amountRaw});}
 catch{throw Error('This payment request from '+armed.site+' has ended, was closed or already has a payment under way. Nothing was sent.');}
 payProofInFlight=payProofLast={armed,hash:prepared.hash,txKey:prepared.txKey};
 return payProofInFlight;
}
async function payProofSent(proof,relayed){
 if(!proof)return;
 if(payProofInFlight===proof)payProofInFlight=null;
 if(payProofArmed===proof.armed)payProofArmed=null;
 let told=false;try{if(relayed?.hash!==proof.hash)throw Error();await proof.armed.request('relayed',{txid:proof.hash});told=true;}catch{}
 payProofShown={site:proof.armed.site,txid:proof.hash,txKey:proof.txKey,told};
}
function payProofRelaying(proof){if(proof)proof.relaying=true;}
// The send failed after "sending": if the transaction was never handed to Monero (or the worker says it was not submitted),
// the request waits for a send again; otherwise the wallet cannot tell whether Monero has it.
function payProofFailed(error){
 const proof=payProofInFlight;payProofInFlight=null;if(!proof)return;
 const notSent=!proof.relaying||error?.code==='xmr-not-submitted';
 void proof.armed.request(notSent?'notSent':'uncertain',{txid:proof.hash}).catch(()=>{});}
// The saved payment of that send was submitted again from this window, and Monero took it.
function payProofResent(hash){const proof=payProofLast;if(proof?.hash===hash)void proof.armed.request('relayed',{txid:hash}).catch(()=>{});}
function payProofNote(){
 const m=payProofShown;payProofShown=null;if(!m)return '';
 return `<p class="notice" id="pay-proof-note">${m.told?esc(m.site)+' has the transaction ID and key of this payment. Keep them too, for the seller.':esc(m.site)+' could not be told that this payment was sent. Keep its transaction ID and key for the seller.'}</p><p class="subtle">Transaction ID</p><div class="address">${esc(m.txid)}</div><p class="subtle">Transaction key</p><div class="address">${esc(m.txKey)}</div>`;
}

// Where the restore height is found, and a date instead of it (import form and Restore height screen).
const HEIGHT_HELP_HTML='<details class="height-help"><summary class="subtle">Where do I find my restore height?</summary><p class="subtle">It is the block your wallet was made at. A scan that starts there skips every block before it; a scan from block 0 takes many hours.</p><p class="subtle"><strong>Feather</strong>: Wallet → Seed. The restore height is shown with the seed words.</p><p class="subtle"><strong>Cake Wallet</strong>: menu → Security and backup → Show seed/keys. Recent versions list the restore height with the keys.</p><p class="subtle"><strong>Monero GUI</strong>: Settings → Info → Wallet restore height.</p><label>Not shown? Pick the day the wallet was made, or any day before its first XMR arrived<input id="height-date" type="date" min="2014-04-18"></label><p class="subtle" id="height-date-line"></p><button type="button" class="secondary wide" id="height-date-use">Use this block</button></details>';
function wireHeightHelp(inputId){
 const date=$('#height-date'),line=$('#height-date-line'),use=$('#height-date-use'),details=date?.closest('details');if(!date||!line||!use||!details)return;
 details.style.margin='4px 0 12px';details.querySelector('summary').style.cursor='pointer';use.style.display='none';{const n=new Date();date.max=n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0');}let block=null;
 date.addEventListener('change',()=>{block=date.value?restoreHeightForDate(date.value):null;
  if(!date.value){line.textContent='';use.style.display='none';return;}
  if(block===null){line.textContent='Pick a day from 18 April 2014 to today.';use.style.display='none';return;}
  line.textContent='Block '+block.toLocaleString('en-US')+' is a day or two before that day.';use.textContent='Use block '+block.toLocaleString('en-US');use.style.display='';});
 use.addEventListener('click',()=>{const input=$('#'+inputId);if(!input||block===null)return;input.value=String(block);line.textContent='Block '+block.toLocaleString('en-US')+' is filled in.';use.style.display='none';});}

// One scanner at a time with the sync runner (the offscreen page that continues the scans while no wallet window
// is open). This window holds the page lock for as long as it is open, so the runner scans only when none is. Each of the
// two promises resolves when this window may open that scan's worker: at once, or after the runner has closed its own
// (the Monero one after its progress is saved). While one waits, the runner is asked to look at the locks.
function xmr20ScanTurn(){
 const locks=globalThis.navigator?.locks,free=()=>Object.assign(Promise.resolve(),{ready:true});if(!locks)return {xmr:free(),tokens:free()};
 const open=new Promise(()=>{});let waiting=0;
 void locks.request('xmr20-wallet-page',{mode:'shared'},()=>open).catch(()=>{});
 const turn=name=>{waiting++;const p=new Promise(resolve=>{const mine=()=>{if(p.ready)return;p.ready=true;waiting--;resolve();};locks.request(name,{mode:'shared'},()=>{mine();return open;}).catch(mine);});p.ready=false;return p;};
 const ask=()=>{if(!waiting)return;try{chrome.runtime.sendMessage({channel:'xmr20-sync-yield'}).catch(()=>{});}catch{}setTimeout(ask,500);};
 const turns={xmr:turn('xmr20-wallet-scan'),tokens:turn('xmr20-wallet-scan-tokens')};setTimeout(ask,100);return turns;
}

// ---- Sync on unlock, every 10 minutes while the window is open, and on the refresh button ----
// The time of the last sync is kept for this unlocked session (chrome.storage.session, RAM only), so opening the window
// again does not sync again before it is due. A wallet just made or imported syncs at the first check.
function syncDue(){return !syncWait&&Date.now()-lastSyncAt>=SYNC_EVERY_MS;}
function markSynced(){lastSyncAt=Date.now();if(sessionId)try{void globalThis.chrome?.storage?.session?.set({[LAST_SYNC_KEY]:{at:lastSyncAt,session:sessionId}})?.catch(()=>{});}catch{}}
async function openSync(){
 const e=epoch;let at=0;syncWait=true;
 try{const v=(await globalThis.chrome?.storage?.session?.get(LAST_SYNC_KEY))?.[LAST_SYNC_KEY];if(v&&sessionId&&v.session===sessionId&&Number.isSafeInteger(v.at)&&v.at<=Date.now())at=v.at;}catch{}
 finally{syncWait=false;}
 if(e!==epoch||!vault)return;
 lastSyncAt=Math.max(lastSyncAt,at);
 if(syncDue())void syncNow();else{void refresh();void autoCatchUp();}}
// Not due: the balances as kept, a Monero catch-up only when its balance is missing or older than 10 minutes.
// Everything of the account in use.
async function syncNow(){
 // One at a time; a sync of a wallet that was locked since does not hold back the next one.
 if(!vault||!account()||syncEpoch===epoch)return;
 markSynced();const e=syncEpoch=epoch;syncBusy++;paintBalances();
 try{await Promise.allSettled([refresh({forcePrices:true,forceHoldings:true}),syncCollectiblesNow(),autoCatchUp({force:true})]);}
 finally{syncBusy--;if(syncEpoch===e)syncEpoch=-1;paintBalances();}}
// "Sync all wallets" in Settings: one sync of every account with Monero keys, started by hand and never by itself. One account
// at a time, each in its own workers that are closed when it is done; progress is saved on this device as when it is open,
// its balance is kept for this session and its tokens for the list. Another tap, locking or changing the account stops it.
let allSync=null;
const syncAllAccounts=()=>(vault?.accounts||[]).filter(b=>b?.xmrSeed&&b.xmr);
function syncAllText(){const s=allSync;if(!s)return 'One time, one wallet after another';
 if(s.running)return `${s.stop?'Stopping…':`Wallet ${s.index} of ${s.total} · ${s.glide?.text||'connecting…'} · tap to stop`}`;
 return s.stop?`Stopped · ${s.done} of ${s.total} synced`:s.failed.length?`${s.done} of ${s.total} synced · not ${s.failed.join(', ')}`:`All ${s.total} wallets synced`;}
function paintSyncAll(){const el=$('#sync-all small');if(el)el.textContent=syncAllText();}
async function syncAllWallets(){
 if(allSync?.running){allSync.stop=true;for(const c of allSync.workers)c.close();if(allSync.index===1)native?.notify('stop');paintSyncAll();return;}
 const e=epoch,first=account(),list=syncAllAccounts().sort((x,y)=>(y.id===first?.id)-(x.id===first?.id));if(!list.length)return;
 const s=allSync={running:true,stop:false,index:0,total:list.length,done:0,failed:[],workers:new Set()},ended=()=>s.stop||e!==epoch||!vault;
 const glide=createGlide(paintSyncAll),at=(half,p)=>{const r=reportOf(p);if(r)glide.report(half*50+r.done/2,half*50+r.next/2,r.blocks);};s.glide=glide;
 try{for(const b of list){
  if(ended())break;s.index++;glide.start();
  try{if(b.id===first?.id)await syncFirst(e,at,ended);else await syncOther(e,b,at,ended,s.workers);if(!ended())s.done++;}
  catch(error){if(!ended())s.failed.push(b.name);}}}
 finally{s.stop=s.stop||e!==epoch||!vault;s.running=false;glide.stop();s.workers.clear();if(!vault)allSync=null;paintSyncAll();}}
// The account in use syncs in its open workers, as with the Sync button.
async function syncFirst(e,at,ended){
 const listen=p=>at(0,p);nativeProgressListeners.add(listen);void pf()?.refresh();
 try{await nativeSync(e);}finally{nativeProgressListeners.delete(listen);}
 while(!ended()&&pf()?.syncStatus().syncing)await new Promise(done=>setTimeout(done,500));
 if(pf()?.syncStatus().error)throw Error('Its tokens could not be read.');paintBalances();}
async function syncOther(e,b,at,ended,workers){
 const key=nativeScanKey(b),saved=key?await scanCache.load(key):null;await scanTurns.xmr;if(ended())return;
 const c=workerClient('native.worker.js',{onProgress:p=>at(0,p),onCheckpoint:cp=>{if(key&&cp?.address===b.xmr&&cp.cache instanceof Uint8Array)c.checkpointSaved=scanCache.save(key,cp.cache,{height:cp.height,address:cp.address,node:cp.node});}});workers.add(c);
 try{
  const opened=await c.call('open',{seed:b.xmrSeed,address:b.xmr,restoreHeight:b.height,node:nodeFor(),cache:saved?.cache||null},120000,{transfer:saved?[saved.cache.buffer]:[]});if(ended())return;
  if(opened.cacheRejected&&key)void scanCache.clear(key);
  const read=async node=>{const r=await c.call('sync',{node,failover:true},SYNC_IDLE_MS,{idle:true});if(c.checkpointSaved)await c.checkpointSaved.catch(()=>{});return r;};
  let result=await read(opened.node||nodeFor());if(ended())return;
  // As the first sync of an open wallet (nativeSync): its carriers are checked, then it syncs again.
  try{await c.call('checkCarriers',{node:result.node||nodeFor(),carrierLookup:'local'},120000);result=await read(result.node||nodeFor());}catch{}
  if(ended())return;
  if(result?.address===b.xmr){sessionSnapshots[b.xmr]=result;keepXmr(result);if(sessionId)void session('remember',{activeId,snapshot:result}).catch(()=>{});}
 }finally{workers.delete(c);c.close();}
 await pf()?.syncOther(b,{onProgress:p=>at(1,p),stopped:ended});}

// ---- The Collectibles page ----
function homeTabTo(tab){if(homeTab===tab)return;homeTab=tab;render();}
// The Mordinals helpers, with the page's own: the wallet's epoch, a redraw that waits for open pop-ups and typing, and
// Back from a Mordinal's screen to the page (the pop-up is emptied, so no screen of it keeps checking in the background).
function mordHost(){const h={show,on,run,same,toast,esc,account,$,workerClient,short,store,payXmr:{prepare:async destinations=>{const e=epoch;const client=await nativeOpen(e);await nativeSync(e,client);same(e);return client.call('preparePayments',{destinations,node:nodeFor(),carrierLookup:'local'},150000);},relay:async review=>{const a=account(),client=native;if(!client?.alive||nativeId!==a?.id)throw Error('The Monero wallet was closed before approval. Review again; nothing was sent.');const sent=await client.call('relay',{reviewId:review.id},180000);forgetXmr(a.xmr);void autoCatchUp();return sent;}}};return Object.assign(h,{epoch:()=>epoch,busy:()=>busy,repaint:paintBalances,note:toast,toHome:collectiblesHome,page:collectibleScreen,approveNft:b=>approveXmr721Record(h,b)});}
function collectiblesHome(message){if(modal.open)modal.close();modal.innerHTML='';screen='home';homeTab='collectibles';render();if(message)toast(message);}
function syncCollectiblesNow(){return account()?.xmr?syncCollectibles(mordHost()).catch(()=>{}):Promise.resolve();}

// ---- The refresh button turns once when pressed ----
// How far into its turn the button is, or -1 when it is not turning.
function refreshTurn(){const t=Date.now()-refreshTurnAt;return t>=0&&t<700?t:-1;}
function turnRefresh(){refreshTurnAt=Date.now();const b=document.getElementById('refresh');if(!b)return;
 b.classList.remove('turn-once');void b.offsetWidth;keepTurn();}
// Called each time the home screen is drawn: a button drawn during a turn goes on from the same point.
function keepTurn(){const t=refreshTurn(),b=document.getElementById('refresh');if(!b||t<0)return;
 b.style.setProperty('--turn-from',-t+'ms');b.classList.add('turn-once');}

// ---- A collectible's own page in the wallet window ----
function collectibleScreen(){if(modal.open)modal.close();modal.innerHTML='';screen='collectible';render();window.scrollTo(0,0);}

// ---- Swap, one page for the swaps this wallet makes ----
// The Swap button opens this page in the wallet window: You pay and You receive, each with an amount and an asset
// (picture, symbol, chain). An asset is chosen from a list with a search field and the two chains, Monero and Solana.
// Routes: SOL <-> wXMR through Jupiter (the wallet's swap screen, with its quote and transaction checks), and a token on
// Solana <-> the same token on Monero through the bridge (the bridge screen, with its own review). Nothing is signed on
// this page: Review opens that route's own screen with the amount filled in, and only its approval signs.
let swp=null,swpAsk=0,swpTimer=null,swpRefresh=null;
const swpRaw=v=>/^\d{1,40}$/.test(String(v??''))?String(v):null;
const SWP_SOLANA_MINT=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const swpPaths={flip:'M7 3v18m0 0-4-4m4 4 4-4M17 21V3m0 0-4 4m4-4 4 4',down:'m6 9 6 6 6-6',back:'M19 12H5m6-6-6 6 6 6',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 3-4.3-4.3'};
const swpIcon=n=>`<svg class="swp-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${swpPaths[n]}"/></svg>`;
function swpText(raw,decimals){const n=BigInt(raw),base=10n**BigInt(decimals),f=String(n%base).padStart(decimals,'0').replace(/0+$/,'');return String(n/base)+(f?'.'+f:'');}
// A dot for decimals; a comma is refused (it could mean either).
function swpParse(text,decimals){const t=String(text||'').trim();if(!/^(\d+\.?\d*|\.\d+)$/.test(t))return null;const [w,f='']=t.split('.');if(f.length>decimals)return null;
 return BigInt(w||'0')*10n**BigInt(decimals)+BigInt((f+'0'.repeat(decimals)).slice(0,decimals)||'0');}
const swpFresh=a=>({account:a.id,pay:'sol',recv:'wxmr',amount:'',exact:null,quote:null,pick:null,chain:'monero'});
// What can be paid or received: SOL, wXMR and this account's tokens on Solana; XMR and its open tokens on Monero. A token
// held on one chain is listed on the other too (none held there), so it can be received there.
function swpAssets(){
 const a=account();if(!a)return [];const list=[],spl=new Map(),mon=new Map();let p=null;try{p=a.xmr?pf():null;}catch{p=null;}
 const solBadge=`<i class="chain-badge sol" aria-hidden="true">${icon('sol')}</i>`;
 if(a.sol){list.push({key:'sol',chain:'solana',kind:'sol',symbol:'SOL',name:'Solana',decimals:9,raw:swpRaw(cache.sol),coin:`<span class="coin-wrap"><span class="coin sol">${icon('sol')}</span></span>`});
  list.push({key:'wxmr',chain:'solana',kind:'wxmr',symbol:'wXMR',name:'Wrapped Monero',decimals:12,raw:swpRaw(cache.wxmrRaw),coin:`<span class="coin-wrap"><span class="coin xmr">M</span>${solBadge}</span>`});}
 if(a.xmr)list.push({key:'xmr',chain:'monero',kind:'xmr',symbol:'XMR',name:'Monero',decimals:12,raw:swpRaw(cache.xmr?.balanceRaw),coin:'<span class="coin-wrap"><span class="coin xmr">M</span></span>'});
 if(a.sol)for(const r of cache.rows||[])if(r?.network==='solana'&&!isJointHolding(r)&&typeof r.mint==='string'&&SWP_SOLANA_MINT.test(r.mint)&&r.mint!==SW_WXMR_MINT&&!spl.has(r.mint))
  spl.set(r.mint,{symbol:String(r.ticker||'?').slice(0,16),name:String(r.name||r.ticker||'Token').slice(0,60),decimals:Number.isInteger(r.decimals)&&r.decimals>=0&&r.decimals<=18?r.decimals:6,raw:swpRaw(r.amountRaw)});
 let held=[];try{held=p?.heldTokens?.()||[];}catch{held=[];}
 for(const t of held)if(typeof t?.mint==='string'&&t.mint&&!mon.has(t.mint))mon.set(t.mint,{symbol:String(t.symbol||'?').slice(0,16),name:String(t.name||t.symbol||'Token').slice(0,60),decimals:spl.get(t.mint)?.decimals??6,raw:swpRaw(t.openSpendable)});
 if(p)for(const [m,t] of spl)if(!mon.has(m))mon.set(m,{...t,raw:'0'});
 if(a.sol)for(const [m,t] of mon)if(!spl.has(m)&&SWP_SOLANA_MINT.test(m)&&m!==SW_WXMR_MINT)spl.set(m,{...t,raw:'0'});
 for(const [mint,t] of spl)list.push({key:'s:'+mint,chain:'solana',kind:'spl',mint,...t,coin:tokenCoin({mint,ticker:t.symbol,network:'solana'})});
 for(const [mint,t] of mon)list.push({key:'m:'+mint,chain:'monero',kind:'mtoken',mint,...t,coin:tokenCoin({mint,ticker:t.symbol,network:'monero'})});
 return list;}
function swpRoute(p,r){if(!p||!r)return null;
 if(p.kind==='sol'&&r.kind==='xmr')return {type:'sol-xmr',direction:'sol-wxmr'};
 if(p.kind==='wxmr'&&r.kind==='xmr')return {type:'unwrap'};
 if(p.kind==='sol'&&r.kind==='wxmr')return {type:'jupiter',direction:'sol-wxmr'};
 if(p.kind==='wxmr'&&r.kind==='sol')return {type:'jupiter',direction:'wxmr-sol'};
 if(p.kind==='spl'&&r.kind==='mtoken'&&p.mint===r.mint)return {type:'bridge',direction:'deposit'};
 if(p.kind==='mtoken'&&r.kind==='spl'&&p.mint===r.mint)return {type:'bridge',direction:'redeem'};
 return null;}
const swpPartner=x=>x.kind==='sol'?'wxmr':x.kind==='wxmr'?'sol':x.kind==='spl'?'m:'+x.mint:x.kind==='mtoken'?'s:'+x.mint:null;
function swpNow(){
 const list=swpAssets(),by=k=>list.find(x=>x.key===k)||null;let pay=by(swp.pay),recv=by(swp.recv);
 if(!pay){pay=by('sol')||list[0]||null;swp.pay=pay?.key||null;swp.exact=null;}
 if(!recv||recv.key===pay?.key){recv=pay?by(swpPartner(pay)||'')||list.find(x=>x.key!==pay.key)||null:null;swp.recv=recv?.key||null;}
 return {list,pay,recv,route:swpRoute(pay,recv)};}
function swpCheck({pay,recv,route}){
 const typed=String(swp.amount||'').trim(),raw=swp.exact!=null?BigInt(swp.exact):typed&&pay?swpParse(typed,pay.decimals):null;let problem='';
 if(!pay||!recv)problem='Nothing to swap yet.';
 else if(!route)problem=pay.kind==='xmr'||recv.kind==='xmr'?'Swapping XMR is not available here yet.':`No route from ${pay.symbol} to ${recv.symbol} yet.`;
 else if(typed&&raw===null)problem=`Enter an amount like 1.5 (up to ${pay.decimals} decimals).`;
 else if(raw!=null&&pay.raw!=null&&raw>BigInt(pay.raw))problem=pay.kind==='mtoken'?'More than your open balance.':'More than you have.';
 // 0.01 SOL stays for the wxmr.io step.
 if(!problem&&route?.type==='sol-xmr'&&raw!=null&&pay.raw!=null&&raw+10000000n>BigInt(pay.raw))problem='Keep 0.01 SOL for network fees.';
 return {raw,problem};}
const swpHave=x=>!x?'':x.raw==null?'—':compactTokenBalance(x.raw,x.decimals)+' '+x.symbol+(x.kind==='mtoken'?' open':'');
const swpPill=(x,id,label)=>`<button class="swp-pill" id="${id}" aria-label="${label}">${x?x.coin+`<span class="swp-sym">${esc(x.symbol)}</span>`:'<span class="swp-sym">Choose</span>'}${swpIcon('down')}</button>`;
function swpMain({pay,recv}){
 return `<section class="content swp" id="swap-view"><div class="cp-head"><button class="cp-back" id="swp-back" aria-label="Back to the wallet">${swpIcon('back')}</button><h1 class="cp-title">Swap</h1></div><div class="swp-pair">`
  +`<div class="swp-card"><span class="swp-label">You pay</span><div class="swp-row"><input id="swp-amount" class="swp-amount" inputmode="decimal" placeholder="0" autocomplete="off" spellcheck="false" aria-label="Amount you pay" value="${esc(swp.amount)}">${swpPill(pay,'swp-pick-pay','Choose what you pay')}</div>`
  +`<div class="swp-foot"><span class="swp-have">${esc(swpHave(pay))}</span><button class="swp-chip" id="swp-half">50%</button><button class="swp-chip" id="swp-max">100%</button></div></div>`
  +`<div class="swp-card"><span class="swp-label">You receive</span><div class="swp-row"><span class="swp-amount swp-out swp-zero" id="swp-out">0</span>${swpPill(recv,'swp-pick-recv','Choose what you receive')}</div>`
  +`<div class="swp-foot"><span class="swp-have">${esc(swpHave(recv))}</span></div></div>`
  +`<button class="swp-flip" id="swp-flip" aria-label="Swap the other way">${swpIcon('flip')}</button></div>`
  +`<p class="swp-route" id="swp-route" role="status"></p><button class="primary wide swp-review" id="swp-review" disabled>Review</button></section>`;}
function swpPicker({list,pay,recv}){
 const cur=swp.pick==='pay'?pay:recv,chain=swp.chain;
 const rows=list.map((x,i)=>`<button class="swp-item${x.key===cur?.key?' on':''}" id="swp-item-${i}" data-chain="${x.chain}" data-find="${esc((x.symbol+' '+x.name).toLowerCase())}"${x.chain===chain?'':' hidden'}>${x.coin}<span class="swp-item-text"><strong>${esc(x.name)}</strong><small>${esc(swpHave(x))}</small></span></button>`).join('');
 return `<section class="content swp swp-picker" id="swap-view"><div class="swp-search">${swpIcon('search')}<input id="swp-search" placeholder="Search…" autocomplete="off" spellcheck="false" aria-label="Search"></div>`
  +`<div class="swp-chains" role="group" aria-label="Chain">${['monero','solana'].map(c=>`<button class="swp-chain${c===chain?' on':''}" id="swp-chain-${c}" aria-pressed="${c===chain}">${c==='monero'?'Monero':'Solana'}</button>`).join('')}</div>`
  +`<div class="swp-list">${rows}<p class="swp-none" id="swp-none" hidden>Nothing found.</p></div><button class="secondary wide swp-close" id="swp-close">Close</button></section>`;}
function swapView(){const a=account();if(!a)return '';if(!swp||swp.account!==a.id)swp=swpFresh(a);const n=swpNow();return swp.pick?swpPicker(n):swpMain(n);}
function swpFilter(){
 const q=($('#swp-search')?.value||'').trim().toLowerCase();let shown=0;
 for(const b of app.querySelectorAll('.swp-item')){const ok=b.dataset.chain===swp.chain&&(!q||b.dataset.find.includes(q));b.hidden=!ok;if(ok)shown++;}
 const none=$('#swp-none');if(none)none.hidden=shown>0;}
// A choice that leaves no route takes the other side to its pair (SOL with wXMR, a token with itself on the other chain).
function swpChoose(x,{list}){
 const before=swp.pay,side=swp.pick,has=k=>Boolean(k&&list.some(y=>y.key===k));swp.pick=null;swp.quote=null;
 if(side==='pay'){if(x.key===swp.recv)swp.recv=swp.pay;if(x.key!==swp.pay)swp.exact=null;swp.pay=x.key;
  if(!swpRoute(x,list.find(y=>y.key===swp.recv))&&has(swpPartner(x)))swp.recv=swpPartner(x);}
 else{if(x.key===swp.pay){swp.pay=swp.recv;swp.exact=null;}swp.recv=x.key;
  if(!swpRoute(list.find(y=>y.key===swp.pay),x)&&has(swpPartner(x))){swp.pay=swpPartner(x);swp.exact=null;}}
 // A typed amount belongs to what was paid: it is cleared when that changes.
 if(swp.pay!==before){swp.amount='';swp.exact=null;}
 render();}
// The amount you receive: the same amount for the bridge (its fees are on its review), Jupiter's quote for SOL and wXMR.
function swpPaint(requote=false){
 if(!swp||swp.pick||screen!=='swap')return;const out=$('#swp-out'),line=$('#swp-route'),go=$('#swp-review');if(!out||!line||!go)return;if(swpWxView(requote,out,line,go))return;
 const n=swpNow(),{raw,problem}=swpCheck(n),{recv,route}=n,slip=`${SW_SLIPPAGE/100}% slippage`;
 let text='0',note=problem,bad=Boolean(problem),ready=false;
 if(!problem&&route){
  if(route.type==='bridge'){if(raw!=null&&raw>0n){text=swpText(raw,recv.decimals);ready=true;}
   note=route.direction==='deposit'?'Bridge to Monero · arrives as open tokens in about 20 minutes · fees on the next screen':'Bridge to Solana · from open tokens · arrives in 20 to 80 minutes · fees on the next screen';}
  else{// A price is used for 30 seconds, a failed one is asked again after 10.
   const q=swp.quote,fits=Boolean(q&&raw!=null&&q.raw===String(raw)&&q.direction===route.direction&&Date.now()-q.at<(q.error?10000:30000));
   if(requote&&!fits)swpPrice(raw,route.direction);
   if(fits&&q.out){text=recv.kind==='wxmr'?swWxmrText(q.out,6):swSolText(q.out);ready=true;note='Priced by Jupiter · '+slip;}
   else if(fits&&q.error){note=q.error;bad=true;}
   else note=raw!=null&&raw>0n?'Getting a price from Jupiter…':'Priced by Jupiter · '+slip;}}
 out.textContent=text;out.classList.toggle('swp-zero',text==='0');line.textContent=note;line.classList.toggle('swp-bad',bad);go.disabled=!(ready&&raw!=null&&raw>0n);}
function swpPrice(raw,direction){
 clearTimeout(swpTimer);const n=++swpAsk;swp.quote=null;if(raw==null||raw<=0n)return;
 swpTimer=setTimeout(()=>{swQuote(raw,direction).then(q=>({out:String(q.outAmount),min:String(q.otherAmountThreshold)}),e=>({error:String(e?.message||'Jupiter has no price right now.').slice(0,200)}))
  .then(r=>{if(n!==swpAsk||!swp)return;swp.quote={raw:String(raw),direction,at:Date.now(),...r};swpPaint();
   // Asked again only while the page itself is in view (not behind the swap screen, not hidden).
   clearTimeout(swpRefresh);swpRefresh=setTimeout(()=>{if(n===swpAsk&&swp&&!swp.pick&&screen==='swap'&&!modal.open&&!document.hidden)swpPaint(true);},r.error?10100:30100);});},500);}
function bindSwapView(){
 if(!swp)return;const n=swpNow();
 if(swp.pick){const s=$('#swp-search');if(s){s.oninput=swpFilter;s.focus();}
  for(const c of ['monero','solana'])on('swp-chain-'+c,()=>{swp.chain=c;for(const b of app.querySelectorAll('.swp-chain')){const at=b.id==='swp-chain-'+c;b.classList.toggle('on',at);b.setAttribute('aria-pressed',String(at));}swpFilter();});
  n.list.forEach((x,i)=>on('swp-item-'+i,()=>swpChoose(x,n)));on('swp-close',()=>{swp.pick=null;render();});swpFilter();return;}
 const input=$('#swp-amount');if(input)input.oninput=()=>{swp.amount=input.value;swp.exact=null;swpPaint(true);};
 on('swp-back',()=>{swp.pick=null;screen='home';render();window.scrollTo(0,0);});
 on('swp-pick-pay',()=>{swp.pick='pay';swp.chain=n.pay?.chain||'monero';render();});
 on('swp-pick-recv',()=>{swp.pick='recv';swp.chain=n.recv?.chain||'monero';render();});
 // The typed amount was in the other asset: it is cleared.
 on('swp-flip',()=>{if(!n.pay||!n.recv)return;swp.pay=n.recv.key;swp.recv=n.pay.key;swp.amount='';swp.exact=null;swp.quote=null;render();});
 // 50% and 100% of the balance shown; SOL keeps what the swap's network fees need.
 const part=d=>{const x=swpNow().pay;if(!x||x.raw==null||!input)return;let r=BigInt(x.raw);
  if(x.kind==='sol'){const m=swMaxLamports(r);r=d===100?m:(r/2n<m?r/2n:m);}else r=d===100?r:r/2n;
  if(r<=0n)return;swp.exact=String(r);swp.amount=swpText(r,x.decimals);input.value=swp.amount;swpPaint(true);};
 on('swp-half',()=>part(50));on('swp-max',()=>part(100));on('swp-review',()=>void swpReview());swpPaint(true);}
const swpClose=()=>{if(modal.open)modal.close();modal.innerHTML='';};
// The swap screen with this amount (it prices it again and checks the transaction before its Swap signs).
function swpWxHost(){return {...wxHost(),back:()=>{swpClose();swpPaint(true);},close:()=>{swpClose();if(swp){swp.amount='';swp.exact=null;swp.quote=null;}if(screen==='swap')render();}};}
// SOL -> XMR (Jupiter to wXMR, then wxmr.io sends the XMR to this account's Monero address) and wXMR -> XMR (wxmr.io):
// sol-xmr.js, loaded when one of them is used. Its sheet shows what is paid and received, the minimum, fees and arrival.
let solXmr=null;const wxmrFees={},WXMR_MIN_XMR=100000000000n;
function loadSolXmr(){return solXmr??=import(chrome.runtime.getURL('sol-xmr.js')).catch(e=>{solXmr=null;throw e;});}
function solXmrHost(extra={}){return {...wxHost(),endpoint:solanaSendEndpoint(),b58:b=>bs58.encode(b),withSecret:f=>{const k=importSol(account().solSecret);try{return f(k.secretKey);}finally{k.secretKey.fill(0);}},
 sendRaw:b=>solanaConnection().sendRawTransaction(b,{skipPreflight:false,maxRetries:2,preflightCommitment:'confirmed'}),confirm:s=>confirmed(s),quote:(raw,direction)=>swQuote(raw,direction),buildSwap:(q,owner)=>buildSolToWxmrSwap(q,owner),
 signSwap:tx=>{const k=importSol(account().solSecret);try{tx.sign([k]);}finally{k.secretKey.fill(0);}const s=tx.signatures[0];if(!(s?.length===64&&s.some(b=>b!==0)))throw Error('The swap could not be signed.');return {bytes:tx.serialize(),signature:bs58.encode(s)};},...extra};}
function openSolXmr(kind,raw,quote,host){const q=kind==='sol-xmr'&&quote&&!quote.error&&quote.out&&quote.raw===String(raw)?{out:quote.out,min:quote.min||quote.out}:null;
 loadSolXmr().then(m=>m.open(solXmrHost(host),{kind,raw:raw==null?null:String(raw),quote:q}),()=>toast('The swap could not load. Reload the wallet and try again.'));}
// wxmr.io's fee in basis points for this account, kept for a minute; a failure is asked again after 10 seconds.
function wxmrFee(){const a=account()?.sol;if(!a)return {};const f=wxmrFees[a]||{},now=Date.now();if(f.bps!=null&&now-f.at<60000)return f;
 if(!f.busy&&!(f.error&&now-f.errAt<10000)){wxmrFees[a]={...f,busy:true};loadSolXmr().then(m=>m.bridgeFee(solanaSendEndpoint(),a)).then(bps=>{wxmrFees[a]={bps,at:Date.now()};},e=>{wxmrFees[a]={...f,busy:false,error:String(e?.message||'The wxmr.io fee is unavailable.').slice(0,200),errAt:Date.now()};}).finally(()=>swpPaint());}
 return f;}
// The Swap page's amount and route line for SOL -> XMR and wXMR -> XMR: what arrives after the wxmr.io fee (from
// Jupiter's minimum for SOL); under 0.1 XMR it stops. False for every other route.
function swpWxView(requote,out,line,go){
 const n=swpNow(),route=n.route;if(route?.type!=='sol-xmr'&&route?.type!=='unwrap')return false;
 const {raw,problem}=swpCheck(n);
 let text='0',note=problem,bad=Boolean(problem),ready=false;
 const unwrap=route.type==='unwrap',via=unwrap?'Via wxmr.io · about 20 minutes':'Via Jupiter and wxmr.io · about 20 minutes';
 if(!problem){const fee=wxmrFee();let sent=null;
  if(unwrap){sent=raw!=null&&raw>0n?String(raw):null;note=via;}
  else{const q=swp.quote,fits=Boolean(q&&raw!=null&&q.raw===String(raw)&&q.direction===route.direction&&Date.now()-q.at<(q.error?10000:30000));
   if(requote&&!fits)swpPrice(raw,route.direction);
   if(fits&&q.out){sent=q.min||q.out;note=via;}else if(fits&&q.error){note=q.error;bad=true;}else note=raw!=null&&raw>0n?'Getting a price from Jupiter…':via;}
  if(sent){if(BigInt(sent)<WXMR_MIN_XMR){note='wxmr.io sends at least 0.1 XMR.';bad=true;}
   else if(fee.bps!=null){const x=unwrap?BigInt(sent):BigInt(swp.quote.out);text=swWxmrText(x-x*BigInt(fee.bps)/10000n,6);ready=true;}
   else if(fee.error){note=fee.error;bad=true;}else note='Getting the wxmr.io fee…';}}
 out.textContent=text;out.classList.toggle('swp-zero',text==='0');line.textContent=note;line.classList.toggle('swp-bad',bad);go.disabled=!(ready&&raw!=null&&raw>0n);return true;}
// A wxmr.io request it has not started after 5 minutes can be cancelled from its receipt.
function wxCancelable(r){return Boolean(r?.wxmr?.pda&&r.status==='Waiting for wxmr.io'&&Date.now()-(r.wxmr.at||0)>=300000);}
document.addEventListener('click',event=>{const b=event.target?.closest?.('.wx-cancel');if(!b||b.disabled)return;const r=(vault?.receipts||[]).find(x=>x.id===b.dataset.id&&x.accountId===account()?.id);if(!r)return;
 b.disabled=true;loadSolXmr().then(m=>m.cancel(solXmrHost(),r)).then(x=>toast(x.confirmed?'Cancelled. The wXMR is back, less the wxmr.io fee.':'Cancel sent. Check again in a minute.'),e=>toast(String(e?.message||'Could not cancel.').slice(0,200))).finally(()=>{if(screen==='activity')render();});});
async function swpReview(){
 if(!swp||busy)return;const n=swpNow(),{raw,problem}=swpCheck(n),{pay,route}=n;if(problem||!route||raw==null||raw<=0n)return;swpClose();
 if(route.type==='sol-xmr'||route.type==='unwrap'){openSolXmr(route.type,raw,swp.quote,swpWxHost());return;}
 if(route.type==='jupiter'){openSwap(swpWxHost(),route.direction,{raw:String(raw)});return;}
 let p=null;try{p=pf();}catch{p=null;}if(!p?.openBridge){openBridgeMenu();return;}
 const deposit=route.direction==='deposit',row=deposit?(cache.rows||[]).find(r=>r?.network==='solana'&&r.mint===pay.mint&&!isJointHolding(r)):null,text=swpText(raw,pay.decimals);
 show('Bridge '+pay.symbol,'<p class="busy" id="progress" role="status">Opening the bridge…</p>');
 await run(()=>p.openBridge(pay.mint,route.direction,swpClose,deposit?{symbol:pay.symbol,name:pay.name,solanaBalance:row?.amountRaw??pay.raw}:null));
 // The bridge screen with this amount; its own button prepares the transfer and shows the review to approve.
 const input=modal.open?modal.querySelector('#pf-amount'):null,go=modal.open?modal.querySelector('#pf-bridge-go'):null;
 if(input&&go&&!go.disabled&&!busy){input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));go.click();return;}
 if(modal.open&&!input&&!modal.querySelector('#error')?.textContent)swpClose();}
function openSwapPage(){
 const a=account();if(!a)return;if(!a.sol){toast('Add a Solana account to swap.');return;}
 swpClose();if(!swp||swp.account!==a.id)swp=swpFresh(a);swp.pick=null;swp.quote=null;screen='swap';render();window.scrollTo(0,0);}

// ---- Buy XMR, a page for buying Monero with another coin ----
// The Buy button opens this page in the wallet window: this account's Monero address, an amount in US dollars (or XMR),
// and the coin to pay with. Buy copies the Monero address and opens OrangeFren's comparison of exchanges for that coin and
// amount in a new tab; the exchange chosen there takes the payment and sends the XMR to the pasted address. XMR20 adds no
// fee and no referral code; each exchange's rate includes its own fee. Nothing is signed or sent by this page.
let buyS=null,buyPrices=null,buyLoading=null,buyTried=0,buyBusy=false;
const BUY_COINS=[
 {key:'btc',symbol:'BTC',name:'Bitcoin',net:'Bitcoin',code:'BTC@BTC',id:'bitcoin',places:8},
 {key:'eth',symbol:'ETH',name:'Ethereum',net:'Ethereum',code:'ETH@ETH',id:'ethereum',places:6},
 {key:'sol',symbol:'SOL',name:'Solana',net:'Solana',code:'SOL@SOL',id:'solana',places:4},
 {key:'ltc',symbol:'LTC',name:'Litecoin',net:'Litecoin',code:'LTC@LTC',id:'litecoin',places:4},
 {key:'usdt-trx',symbol:'USDT',name:'Tether',net:'Tron',code:'USDT@TRX',id:'tether',places:2},
 {key:'usdt-eth',symbol:'USDT',name:'Tether',net:'Ethereum',code:'USDT@ETH',id:'tether',places:2},
 {key:'usdc-sol',symbol:'USDC',name:'USD Coin',net:'Solana',code:'USDC@SOL',id:'usd-coin',places:2},
 {key:'usdc-eth',symbol:'USDC',name:'USD Coin',net:'Ethereum',code:'USDC@ETH',id:'usd-coin',places:2}];
const BUY_PRICE_URL='https://api.coingecko.com/api/v3/simple/price?ids='+[...new Set(BUY_COINS.map(c=>c.id)),'monero'].join(',')+'&vs_currencies=usd&include_last_updated_at=true';
const buyIcon=n=>`<svg class="swp-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${{back:'M19 12H5m6-6-6 6 6 6',next:'m9 6 6 6-6 6',copy:'M9 9h11v11H9zM5 15H4V4h11v1',flip:'M7 3v18m0 0-4-4m4 4 4-4M17 21V3m0 0-4 4m4-4 4 4'}[n]}"/></svg>`;
const buyCoin=c=>c.key==='sol'?`<span class="coin-wrap"><span class="coin sol">${icon('sol')}</span></span>`:`<span class="coin-wrap"><span class="coin buy-coin buy-${c.symbol.toLowerCase()}"><span class="coin-fallback">${esc(c.symbol==='USDT'?'₮':c.symbol==='USDC'?'$':c.symbol.slice(0,1))}</span></span></span>`;
const buyFresh=a=>({account:a.id,amount:'',unit:'usd',coin:'btc',pick:false});
// A dollar price: positive, finite, reported within the last hour and fetched within the last 5 minutes.
function buyPrice(id){const p=buyPrices?.[id],now=Date.now()/1000;return buyPrices&&Date.now()-buyPrices.at<300000&&p&&Number.isFinite(p.usd)&&p.usd>0&&Number.isFinite(p.last_updated_at)&&now-p.last_updated_at<3600?p.usd:null;}
// One price read at a time; every caller waits for the same one.
function buyLoadPrices(){
 if(buyLoading)return buyLoading;buyTried=Date.now();
 buyLoading=(async()=>{let got=null;
  try{const r=await fetch(BUY_PRICE_URL,{signal:AbortSignal.timeout(10000),cache:'no-store',credentials:'omit'});if(r.ok){const v=await r.json();if(v&&typeof v==='object')got=v;}}catch{got=null;}
  if(got)buyPrices={...got,at:Date.now()};if(buyS)buyS.priced=true;})().finally(()=>{buyLoading=null;buyPaint();});
 return buyLoading;}
const buyStale=()=>!buyPrices||Date.now()-buyPrices.at>60000;
// Plain decimals for the comparison link (no exponent), at most `places` decimals, trailing zeros removed.
function buyFixed(value,places){if(!Number.isFinite(value)||value<=0)return null;const t=value.toFixed(places).replace(/\.?0+$/,'');return /^\d+(\.\d+)?$/.test(t)&&Number(t)>0?t:null;}
function buyNow(){
 const coin=BUY_COINS.find(c=>c.key===buyS.coin)||BUY_COINS[0],xmr=buyPrice('monero'),pay=buyPrice(coin.id),t=String(buyS.amount||'').trim();
 const n=/^(\d+\.?\d*|\.\d+)$/.test(t)?Number(t):null,usd=n==null?null:buyS.unit==='usd'?n:xmr?n*xmr:null,xmrAmount=n==null?null:buyS.unit==='xmr'?n:xmr&&usd!=null?usd/xmr:null;
 const payAmount=usd!=null&&pay?buyFixed(usd/pay,coin.places):null;
 let problem='';if(t&&n==null)problem='Enter an amount like 100.';else if(t&&(!xmr||!pay))problem=buyS.priced?'Prices are not available right now. Try again in a moment.':'Getting prices…';
 return {coin,usd,xmrAmount,payAmount,problem};}
function buyMain(a,{coin}){
 const unit=buyS.unit==='usd'?'USD':'XMR';
 return `<section class="content buy" id="buy-view"><div class="cp-head"><button class="cp-back" id="buy-back" aria-label="Back to the wallet">${buyIcon('back')}</button><h1 class="cp-title">Buy XMR</h1></div>`
  +`<div class="buy-hero"><span class="coin xmr">M</span></div>`
  +`<button class="buy-field buy-account" id="buy-copy" title="Copy this account's Monero address" aria-label="Copy this account's Monero address"><strong>${esc(a.name||'Account')}</strong><span>(${esc(a.xmr.slice(0,4)+'…'+a.xmr.slice(-4))})</span>${buyIcon('copy')}</button>`
  +`<label class="buy-field buy-amount-field"><input id="buy-amount" class="buy-amount" inputmode="decimal" placeholder="0" autocomplete="off" spellcheck="false" aria-label="Amount in ${unit}" value="${esc(buyS.amount)}"><span class="buy-unit-label">${unit}</span></label>`
  +`<div class="buy-under"><button class="buy-switch" id="buy-switch" aria-label="Enter the amount in ${buyS.unit==='usd'?'XMR':'USD'}"><span id="buy-other">~0 ${buyS.unit==='usd'?'XMR':'USD'}</span>${buyIcon('flip')}</button><span class="buy-chips">${[100,500,1000].map(v=>`<button class="swp-chip" id="buy-${v}">$${v===1000?'1K':v}</button>`).join('')}</span></div>`
  +`<button class="buy-method" id="buy-pick" aria-label="Choose the coin you pay with">${buyCoin(coin)}<span class="buy-method-text"><strong>Pay with ${esc(coin.symbol)}</strong><small>${esc(coin.name)} on ${esc(coin.net)}</small></span>${buyIcon('next')}</button>`
  +`<p class="buy-note" id="buy-note" role="status"></p>`
  +`<div class="buy-foot"><button class="secondary" id="buy-cancel">Cancel</button><button class="primary" id="buy-go" disabled>Buy</button></div>`
  +`<p class="buy-fine">Buy copies your Monero address and opens OrangeFren in a new tab to compare exchanges. Pick one there, paste your address and pay with ${esc(coin.symbol)}. XMR20 takes no fee; each exchange’s rate includes its own.</p></section>`;}
function buyPicker(){
 const rows=BUY_COINS.map(c=>`<button class="swp-item${c.key===buyS.coin?' on':''}" id="buy-coin-${c.key}" data-find="${esc((c.symbol+' '+c.name+' '+c.net).toLowerCase())}">${buyCoin(c)}<span class="swp-item-text"><strong>${esc(c.name)} (${esc(c.symbol)})</strong><small>On ${esc(c.net)}</small></span></button>`).join('');
 return `<section class="content swp buy-picker" id="buy-view"><div class="cp-head"><button class="cp-back" id="buy-pick-back" aria-label="Back to Buy XMR">${buyIcon('back')}</button><h1 class="cp-title">Pay with</h1></div>`
  +`<div class="swp-search">${swpIcon('search')}<input id="buy-search" placeholder="Search…" autocomplete="off" spellcheck="false" aria-label="Search"></div>`
  +`<div class="swp-list buy-list">${rows}<p class="swp-none" id="buy-none" hidden>Nothing found.</p></div><button class="secondary wide swp-close" id="buy-close">Close</button></section>`;}
function buyView(){const a=account();if(!a?.xmr)return '';if(!buyS||buyS.account!==a.id)buyS=buyFresh(a);return buyS.pick?buyPicker():buyMain(a,buyNow());}
function buyPaint(){
 if(!buyS||buyS.pick||screen!=='buy')return;const other=$('#buy-other'),note=$('#buy-note'),go=$('#buy-go');if(!other||!note||!go)return;
 const {usd,xmrAmount,payAmount,problem,coin}=buyNow();
 other.textContent=buyS.unit==='usd'?`~${xmrAmount!=null?buyFixed(xmrAmount,4)||'0':'0'} XMR`:`~${usd!=null?'$'+(buyFixed(usd,2)||'0'):'0'} USD`;
 note.textContent=problem||(payAmount?`About ${payAmount} ${coin.symbol} on ${coin.net}`:'');note.classList.toggle('swp-bad',Boolean(problem)&&problem!=='Getting prices…');
 go.disabled=buyBusy||Boolean(problem)||!payAmount||!(usd>0);
 // Prices older than a minute are read again (at most every 10 seconds while they fail).
 if(buyStale()&&!buyLoading&&Date.now()-buyTried>10000)void buyLoadPrices();}
function bindBuyView(){
 if(!buyS)return;const a=account();if(!a?.xmr)return;
 if(buyS.pick){const s=$('#buy-search');const filter=()=>{const q=(s?.value||'').trim().toLowerCase();let shown=0;for(const b of app.querySelectorAll('.buy-list .swp-item')){const ok=!q||b.dataset.find.includes(q);b.hidden=!ok;if(ok)shown++;}const none=$('#buy-none');if(none)none.hidden=shown>0;};
  if(s){s.oninput=filter;s.focus();}for(const c of BUY_COINS)on('buy-coin-'+c.key,()=>{buyS.coin=c.key;buyS.pick=false;render();});
  const close=()=>{buyS.pick=false;render();};on('buy-close',close);on('buy-pick-back',close);return;}
 const input=$('#buy-amount');if(input)input.oninput=()=>{buyS.amount=input.value;buyPaint();};
 on('buy-back',()=>{screen='home';render();window.scrollTo(0,0);});on('buy-cancel',()=>{buyS.amount='';screen='home';render();window.scrollTo(0,0);});
 on('buy-copy',()=>void copy(a.xmr));on('buy-pick',()=>{buyS.pick=true;render();});
 // The other unit: the amount shown under the field becomes the amount typed.
 on('buy-switch',()=>{const {usd,xmrAmount}=buyNow();const v=buyS.unit==='usd'?(xmrAmount!=null?buyFixed(xmrAmount,4):null):(usd!=null?buyFixed(usd,2):null);buyS.unit=buyS.unit==='usd'?'xmr':'usd';buyS.amount=v||'';render();});
 for(const v of [100,500,1000])on('buy-'+v,()=>{buyS.unit='usd';buyS.amount=String(v);render();});
 on('buy-go',()=>void buyGo());buyPaint();if(buyStale()&&!buyLoading)void buyLoadPrices();}
// One press at a time. Prices older than a minute are read again before the link is made from them.
async function buyGo(){
 const a=account();if(!a?.xmr||!buyS||buyBusy)return;const t=String(buyS.amount||'').trim();if(!/^(\d+\.?\d*|\.\d+)$/.test(t)||!(Number(t)>0))return;
 buyBusy=true;const go=$('#buy-go');if(go)go.disabled=true;
 try{
  let copied=false;try{await navigator.clipboard.writeText(a.xmr);copied=true;}catch{copied=false;}
  if(buyStale())await buyLoadPrices();
  const now=buyNow();if(now.problem||!now.payAmount||!(now.usd>0)){toast(now.problem||'Prices are not available right now. Try again in a moment.');return;}
  const url='https://orangefren.com/results/'+now.payAmount+'/'+now.coin.code+'/XMR@XMR/';
  toast(copied?'Monero address copied. Paste it at the exchange you pick.':'Copy your Monero address from Receive, then paste it at the exchange.');
  if(globalThis.chrome?.tabs)chrome.tabs.create({url});else window.open(url,'_blank','noopener');
 }finally{buyBusy=false;buyPaint();}}
function openBuyPage(){
 const a=account();if(!a)return;if(!a.xmr){toast('Add a Monero account to buy XMR.');return;}
 swpClose();if(!buyS||buyS.account!==a.id)buyS=buyFresh(a);buyS.pick=false;screen='buy';render();window.scrollTo(0,0);}
