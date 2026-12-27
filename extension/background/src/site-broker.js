import {siteSender,siteSigningRequest,publicAccount,publicMoneroAccount,bridgeLaunch,MARKET_READ_ORIGIN,MONERO_MARKET_ORIGIN,SITE_ORIGIN,LOCAL_ORIGIN,pageOf,payXmrLaunch,signXmrTextLaunch,verifyXmrTextSignature} from './site-policy.js';
import {MARKET_ORIGIN,marketLaunch} from './market-policy.js';
import {isWalletPopup} from './native-popup-channel.js';
const SLOT='xmr20-site-connection';
// Requests and grants are RAM-only and scoped to one tab/document and unlock session.
// Monero Market: `moneroMarket` enables the pinned market origin (site-policy MONERO_MARKET_ORIGIN), the
// packaged market window (market-wallet.html) and the forwarding of bounded market.* requests to it over `marketHosts`.
export function createSiteBroker({chrome,readSession,unlock,readVault,sign,signCustody=null,jointBridge=false,nativeMarket=false,moneroMarket=false,marketHosts=null,nativePopupAlive=()=>false,now=Date.now,uuid=()=>crypto.randomUUID()}){
 moneroMarket=Boolean(moneroMarket&&MONERO_MARKET_ORIGIN&&marketHosts);
 const MW=()=>chrome.runtime.getURL('market-wallet.html');
 const storage=chrome.storage.session;
 const load=async()=> (await storage.get(SLOT))[SLOT]||{grants:{},requests:{}};
 const save=state=>storage.set({[SLOT]:state});
 const key=s=>s.tabId+':'+s.documentId;
 const same=(a,b)=>a.origin===b.origin&&a.tabId===b.tabId&&a.documentId===b.documentId;
 const popupSender=sender=>isWalletPopup(sender,chrome.runtime);
 // Kept connections (`carries`, one per tab): a connection approved on the website stays with its tab while the wallet
 // stays unlocked and the tab stays on that site. The site's next page asks `resume` and gets the same public account
 // without a window; everything that signs, pays or opens a wallet screen still asks in its own window.
 const CARRY_ORIGINS=new Set([SITE_ORIGIN,LOCAL_ORIGIN]);
 // Only with the tab listeners of the native-market builds (background.js), which end them when the tab leaves.
 const CARRY=nativeMarket===true;
 // A tab's address as this wallet may read it: only on its host permissions (xmr20.org, 127.0.0.1, ...), else null.
 const originOf=url=>{try{return typeof url==='string'?new URL(url).origin:null;}catch{return null;}};
 async function pruneMarkets(state,session){
  for(const [id,r]of Object.entries(state.markets||{})){
   if(r.sessionId!==session.id||!r.internal&&!state.grants[key(r)]){delete state.markets[id];continue;}
   if(r.inline){
    if(!nativePopupAlive(r.nativePopupId))delete state.markets[id];
   }else try{await chrome.windows.get(r.windowId);}catch{delete state.markets[id];}
  }
 }
 const answers=r=>r.action==='signXmrText'||r.action==='payXmr'&&r.payment?.proof===true;
 async function settle(state,id,r){
  // A payment's proof (from the hand-off to Monero on) stays 2 hours; a hand-off whose window closed, or that has not been
  // reported within 5 minutes, is uncertain.
  if(r.proof){
   if(r.keep<=now()){delete state.requests[id];return;}
   if(r.proof.state==='sending'){let gone=r.proof.at+300000<=now();if(!gone)try{await chrome.windows.get(r.windowId);}catch{gone=true;}if(gone)r.proof.state='uncertain';}
   return;
  }
  if(r.result||r.error){r.keep??=now()+600000;if(r.keep<=now())delete state.requests[id];return;}
  if(r.expires<=now()){r.error='Request expired.';r.expired=true;r.keep=now()+600000;return;}
  try{await chrome.windows.get(r.windowId);}catch{r.error='Request cancelled.';r.keep=now()+600000;}
 }
 async function clean(state){for(const [id,r]of Object.entries(state.requests)){if(answers(r)){await settle(state,id,r);continue;}if(r.expires<=now()){delete state.requests[id];continue;}if(!r.result&&!r.error){try{await chrome.windows.get(r.windowId);}catch{r.error='Request cancelled.';}}}const s=await readSession();for(const [id,g]of Object.entries(state.grants))if(!s||g.sessionId!==s.id)delete state.grants[id];for(const [id,c]of Object.entries(state.carries||{}))if(!s||c.sessionId!==s.id)delete state.carries[id];return s;}
 async function external(m,sender){
  const source=siteSender(sender,{jointBridge,nativeMarket,moneroMarket});if(m?.channel!=='xmr20-site')throw Error('Unsupported request.');
  const moneroMarketSource=moneroMarket&&source.origin===MONERO_MARKET_ORIGIN;
  // A dedicated market origin may only use the market actions; when the market page lives on the site itself, the site's own actions stay available.
  if(moneroMarketSource&&MONERO_MARKET_ORIGIN!=='https://xmr20.org'&&!['ping','connectMonero','status','disconnect','result','openMoneroMarket','market'].includes(m.action))throw Error('Use Mordinals Wallet to review market operations.');
  if(source.origin===MARKET_READ_ORIGIN&&!['ping','connect','status','disconnect','result'].includes(m.action))throw Error('The local market may only connect and read the public account.');
  if(source.origin===MARKET_ORIGIN&&!['ping','connect','connectMonero','status','disconnect','result','openMarket',...(moneroMarket?['openMoneroMarket','market']:[]),...(source.origin===SITE_ORIGIN?['openXmr721','openMordinals','payXmr','signXmrText','resume']:[])].includes(m.action))throw Error('Use Mordinals Wallet to review market operations.');
  if(m.action==='connectMonero'&&!(nativeMarket&&source.origin===MARKET_ORIGIN)&&!moneroMarketSource)throw Error('Monero connection is only available to the configured market.');
  if(m.action==='ping')return {name:'XMR20 Wallet',version:chrome.runtime.getManifest().version,jointBridge,nativeMarket,moneroMarket,payXmr:true,signXmrText:true,payProof:true,resume:true};
  const state=await load(),session=await clean(state);
  for(const list of [state.grants,state.requests,state.markets||{}])for(const [id,r]of Object.entries(list))if(r.tabId===source.tabId&&typeof r.documentId==='string'&&r.documentId!==source.documentId&&!r.proof)delete list[id];
  const grant=state.grants[key(source)];await save(state);
  if(m.action==='disconnect'){delete state.grants[key(source)];for(const [id,c]of Object.entries(state.carries||{}))if(c.origin===source.origin)delete state.carries[id];for(const [id,r]of Object.entries(state.requests))if(same(r,source)&&!r.proof)delete state.requests[id];for(const [id,r]of Object.entries(state.markets||{}))if(same(r,source))delete state.markets[id];await save(state);return true;}
  if(m.action==='status')return grant?{account:grant.account}:null;
  // A new page of the site in a tab whose connection was approved in this unlock session. The account must still be in
  // the vault with the key the approval asked for and the same addresses. null for every refusal.
  if(m.action==='resume'){
   if(grant)return {account:grant.account};
   const carry=session&&CARRY_ORIGINS.has(source.origin)?state.carries?.[source.tabId]:null;
   if(!carry||carry.sessionId!==session.id||carry.origin!==source.origin||carry.tabId!==source.tabId)return null;
   const vault=await readVault(session),a=vault.accounts.find(a=>a.id===carry.account.id);
   const account=a&&!a.watch&&(carry.moneroOnly?a.xmrSeed&&a.xmr:a.solSecret&&a.sol)?(carry.moneroOnly?publicMoneroAccount:publicAccount)(a):null;
   const current=await readSession();if(!current||current.id!==session.id)return null;
   if(!account||account.solana!==carry.account.solana||account.monero!==carry.account.monero){delete state.carries[source.tabId];await save(state);return null;}
   state.grants[key(source)]={origin:source.origin,tabId:source.tabId,documentId:source.documentId,page:source.page,account,moneroOnly:carry.moneroOnly===true,sessionId:session.id};
   carry.account=account;await save(state);return {account};
  }
  if(m.action==='result'){
   if(m.requestId===undefined&&m.id!==undefined){
    const a=typeof m.id==='string'&&Object.hasOwn(state.requests,m.id)?state.requests[m.id]:null;
    // A payment's proof: to xmr20.org in any tab or document (also after a reload) that has the id, as often as asked.
    if(a?.proof&&answers(a)&&a.origin===source.origin)return {status:a.proof.state,txid:a.proof.txid,txKey:a.proof.txKey};
    if(!a||!same(a,source)||!answers(a))throw Error('Request expired or already handled.');
    if(!a.result&&!a.error)return {status:'pending'};
    delete state.requests[m.id];await save(state);
    return a.result?{status:'done',...a.result}:{status:a.expired?'expired':'cancelled'};
   }
   const r=state.requests[m.requestId];if(!r||!same(r,source)||['payXmr','signXmrText'].includes(r.action))throw Error('Connection request expired. Try again.');
   if(r.result||r.error){delete state.requests[m.requestId];await save(state);if(r.error)throw Error(r.error);if(!session||r.sessionId!==session.id)throw Error('Wallet locked. Connect again.');return {done:true,value:r.result};}
   try{await chrome.windows.get(r.windowId);}catch{delete state.requests[m.requestId];await save(state);throw Error('Request cancelled.');}
   return {done:false};
  }
  if(m.action==='openMoneroMarket'){
   if(!moneroMarketSource||!grant||!session||grant.sessionId!==session.id||!grant.account.monero||session.activeId!==grant.account.id)throw Error('Connect the selected Mordinals Wallet account to this market first.');
   state.markets??={};await pruneMarkets(state,session);
   const mine=Object.values(state.markets).find(r=>r.kind==='monero-market'&&same(r,source));
   if(mine)return {opened:true,account:grant.account,existing:true};
   if(Object.keys(state.markets).length)throw Error('Continue or close the existing Mordinals Wallet market window first.');
   const id=uuid(),window=await chrome.windows.create({url:MW()+'?request='+id,type:'popup',width:420,height:760});
   state.markets[id]={...source,id,kind:'monero-market',market:{view:'monero-market'},account:grant.account,moneroOnly:true,sessionId:session.id,windowId:window.id,approvalTabId:window.tabs[0].id};await save(state);
   return {opened:true,account:grant.account};
  }
  if(m.action==='market'){
   if(!moneroMarketSource||!grant||!session||grant.sessionId!==session.id||session.activeId!==grant.account.id)throw Error('Connect the selected Mordinals Wallet account to this market first.');
   state.markets??={};await pruneMarkets(state,session);await save(state);
   const r=Object.values(state.markets).find(r=>r.kind==='monero-market'&&same(r,source)&&r.sessionId===session.id&&r.account.id===grant.account.id);
   if(!r)throw Error('Open the market in Mordinals Wallet first.');
   if(typeof m.method!=='string'||!/^[a-zA-Z]{1,24}$/.test(m.method)||(m.id!==undefined&&!/^[A-Za-z0-9_-]{1,96}$/.test(String(m.id)))||(m.body!==undefined&&(typeof m.body!=='object'||m.body===null||JSON.stringify(m.body).length>4096)))throw Error('Malformed market request.');
   const reply=await marketHosts.request(r.id,{method:m.method,id:m.id,body:m.body},45000);
   if(reply.error)throw Object.assign(Error(reply.error),{status:reply.status});
   return reply.value;
  }
  if(m.action==='openMarket'){
   if(!nativeMarket||source.origin!==MARKET_ORIGIN||!grant||!session||grant.sessionId!==session.id||!grant.account.monero||session.activeId!==grant.account.id)throw Error('Connect the selected Mordinals Wallet account to this market first.');
   const market=marketLaunch(m.market);state.markets??={};
   await pruneMarkets(state,session);
   // One market host per unlocked wallet, across website tabs. Keep its private
   // worker and in-progress trade intact instead of starting a second signer.
   if(Object.keys(state.markets).length)throw Error('Continue or close the existing Mordinals Wallet market window first.');
   const id=uuid(),window=await chrome.windows.create({url:chrome.runtime.getURL('market.html')+'?request='+id,type:'popup',width:1100,height:850});
   state.markets[id]={...source,id,market,account:grant.account,moneroOnly:grant.moneroOnly===true,sessionId:session.id,windowId:window.id,approvalTabId:window.tabs[0].id};await save(state);
   return {opened:true,account:grant.account};
  }
  if(!['connect',...(nativeMarket||moneroMarket?['connectMonero']:[]),'signIn',...(jointBridge?['openBridge']:[]),...(source.origin===SITE_ORIGIN?['openXmr721','openMordinals','payXmr','signXmrText']:[])].includes(m.action))throw Error('Use the extension to send or approve transactions.');
  const payment=m.action==='payXmr'?payXmrLaunch(m):null,textSign=m.action==='signXmrText'?signXmrTextLaunch(m):null;
  if(grant?.moneroOnly&&['signIn','openBridge'].includes(m.action))throw Error('This Monero connection does not authorize Solana operations.');
  if(Object.values(state.requests).some(r=>!r.result&&!r.error&&(!r.proof||r.proof.state==='sending')&&(payment||textSign||!['payXmr','signXmrText'].includes(r.action))))throw Error('Finish or close the open wallet request first.');
  if(m.action==='signIn'){if(!grant)throw Error('Connect your wallet first.');siteSigningRequest(m.message,grant.account,now(),source.origin);}
  if(m.action==='openBridge'&&(!grant||!session||grant.sessionId!==session.id||!grant.account.monero))throw Error('Connect an account with linked Solana and Monero wallets first.');
  const id=uuid(),request={...source,id,action:m.action,expires:now()+300000,message:m.action==='signIn'?m.message:null,accountId:grant?.account.id,sessionId:session?.id};
  if(m.action==='openBridge')request.bridge=bridgeLaunch(m.bridge);
  if(payment){request.payment=payment;request.expires=now()+600000;}
  if(textSign){request.signText=textSign;request.expires=now()+600000;}
  if(m.action==='openXmr721'||m.action==='openMordinals'){
   if(!grant||!session||grant.sessionId!==session.id||!grant.account.monero)throw Error('Sign in with Mordinals Wallet on this page first.');
   if(session.activeId!==grant.account.id)throw Error('Select '+grant.account.name+' in Mordinals Wallet, then try again.');
   if(m.action==='openXmr721'){if(typeof m.record!=='string'||!/^(?:[0-9a-f]{2}){1,1000}$/.test(m.record))throw Error('Malformed XMR721 record.');request.record=m.record;request.expires=now()+1800000;}
  }
  const window=await chrome.windows.create({url:chrome.runtime.getURL(['openBridge','openXmr721','openMordinals','payXmr','signXmrText'].includes(m.action)?'popup.html':'approval.html')+'?request='+id,type:'popup',width:420,height:740});
  request.windowId=window.id;request.approvalTabId=window.tabs[0].id;state.requests[id]=request;await save(state);return textSign?{id}:payment?(payment.proof===true?{opened:true,id}:{opened:true}):{requestId:id};
 }
 async function internal(m,sender){
  if(nativeMarket&&['openNativeSend','openNativeBridge','openNativeConvert'].includes(m.action)){
   // The background attaches this ID to messages from one live runtime port.
   if(!popupSender(sender)||!nativePopupAlive(sender.nativePopupId)||Object.keys(m).sort().join(',')!=='action,channel')throw Error('Open native sends from Mordinals Wallet.');
   const state=await load(),session=await clean(state);if(!session)throw Error('Unlock your Monero wallet first.');
   const vault=await readVault(session),a=vault.accounts.find(a=>a.id===session.activeId);
   if(!a?.xmrSeed||!a.xmr||a.watch)throw Error('Choose a Monero wallet with its recovery keys.');
   const conversion=m.action==='openNativeConvert';
   if(conversion&&(!a.solSecret||!a.sol))throw Error('Choose the Solana holder account for this one-time conversion.');
   const current=await readSession();if(!current||current.id!==session.id||current.activeId!==a.id)throw Error('Wallet changed or locked.');
   state.markets??={};
   await pruneMarkets(state,session);
   if(Object.keys(state.markets).length)throw Error('Continue or close the existing Monero wallet operation first.');
   const id=uuid();
   state.markets[id]={id,internal:true,inline:true,nativePopupId:sender.nativePopupId,approvalTabId:sender.tab?.id??null,market:{view:conversion?'convert':m.action==='openNativeBridge'?'redeem':'send'},account:conversion?publicAccount(a):publicMoneroAccount(a),moneroOnly:!conversion,sessionId:session.id};await save(state);
   return {opened:true,requestId:id,account:conversion?publicAccount(a):publicMoneroAccount(a)};
  }
  const marketWalletSender=moneroMarket&&sender.id===chrome.runtime.id&&sender.url?.split('?')[0]===MW()&&sender.frameId===0;
  if((nativeMarket||moneroMarket)&&sender.id===chrome.runtime.id&&(sender.url?.split('?')[0]===chrome.runtime.getURL('market.html')||marketWalletSender||popupSender(sender)&&['marketView','marketCheck','marketKeys','marketSignCustody','marketClose'].includes(m.action))){
   const state=await load(),session=await clean(state),r=state.markets?.[m.requestId],grant=r&&state.grants[key(r)];
   const alive=()=>!r?.inline||nativePopupAlive(r.nativePopupId);
   const bound=r?.kind==='monero-market'?marketWalletSender&&sender.tab?.id===r.approvalTabId:r?.inline?popupSender(sender)&&sender.nativePopupId===r.nativePopupId&&alive()&&(sender.tab?.id??null)===r.approvalTabId:sender.url?.split('?')[0]===chrome.runtime.getURL('market.html')&&sender.frameId===0&&sender.tab?.id===r?.approvalTabId;
   if(!r||!bound||!session||r.sessionId!==session.id||session.activeId!==r.account.id||!r.internal&&(grant?.sessionId!==session.id||grant.account.id!==r.account.id||grant.account.solana!==r.account.solana||grant.account.monero!==r.account.monero))throw Error('Market wallet changed or locked. Reopen from your wallet.');
   if(!r.internal){const tab=await chrome.tabs.get(r.tabId);if(new URL(tab.url).origin!==r.origin)throw Error('The requesting market has changed.');}
   if(m.action==='marketClose'){delete state.markets[m.requestId];await save(state);return true;}
   if(m.action==='marketView'){
    const vault=await readVault(session),a=vault.accounts.find(a=>a.id===r.account.id);
    if(!a||a.xmr!==r.account.monero||!Number.isSafeInteger(a.height??0)||(a.height??0)<0)throw Error('Wallet restore height unavailable.');
    const current=await readSession();if(!current||current.id!==session.id||current.activeId!==r.account.id)throw Error('Wallet changed or locked.');
    return {account:r.account,market:r.market,sessionId:session.id,restoreHeight:a.height??0};
   }
   if(m.action==='marketCheck')return {account:r.account,market:r.market,sessionId:session.id};
   if(m.action==='marketSignCustody'){
    if(!r.internal||r.market.view!=='convert'||typeof signCustody!=='function'||Object.keys(m).sort().join(',')!=='action,channel,plan,proposal,requestId')throw Error('Review custody in its bound wallet screen.');
    const vault=await readVault(session),a=vault.accounts.find(a=>a.id===r.account.id);
    if(!a?.solSecret||a.watch||a.sol!==r.account.solana||a.xmr!==r.account.monero)throw Error('Custody holder changed.');
    const checkCurrent=async()=>{const current=await readSession();if(!alive()||!current||current.id!==session.id||current.activeId!==a.id)throw Error('Custody wallet locked or changed.');};
    await checkCurrent();const result=await signCustody({account:a,plan:m.plan,proposal:m.proposal,checkCurrent});await checkCurrent();return result;
   }
   if(m.action!=='marketKeys')throw Error('Unsupported wallet market action.');
   const vault=await readVault(session),a=vault.accounts.find(a=>a.id===r.account.id);
   if(!a?.xmrSeed||a.watch||(!r.moneroOnly&&a.sol!==r.account.solana)||a.xmr!==r.account.monero)throw Error('Recover this account in Mordinals Wallet before trading.');
   const current=await readSession();if(!alive()||!current||current.id!==session.id||current.activeId!==r.account.id)throw Error('Wallet changed or locked.');
   // Bound packaged wallet document only. Never stored in requests/results and
   // never reachable from onMessageExternal or the website connection result.
   return {seed:a.xmrSeed,address:a.xmr};
  }
  if(sender.id!==chrome.runtime.id||![chrome.runtime.getURL('approval.html'),chrome.runtime.getURL('popup.html')].includes(sender.url?.split('?')[0]))throw Error('Not an approval window.');
  const state=await load();await clean(state);const r=state.requests[m.requestId];
  if(!r||r.result||r.error||sender.tab?.id!==r.approvalTabId)throw Error('Request expired or already handled.');
  if(sender.url?.split('?')[0]!==chrome.runtime.getURL(['openBridge','openXmr721','openMordinals','payXmr','signXmrText'].includes(r.action)?'popup.html':'approval.html'))throw Error('Not the bound approval surface.');
  if(m.action==='reject'){r.error='Request rejected.';await save(state);return true;}
  if(r.action==='signXmrText'){
   if(m.action==='view')return {origin:r.origin,signXmrText:{message:r.signText.message,label:r.signText.label},expiresIn:Math.max(0,r.expires-now())};
   if(m.action!=='done'||typeof m.address!=='string'||typeof m.signature!=='string')throw Error('Unsupported approval result.');
   // Only a spend-key signature of exactly this message by the main address of a Monero account of this unlocked wallet.
   const session=await readSession(),vault=session?await readVault(session):null;
   if(!vault?.accounts?.some(a=>a.xmr===m.address&&a.xmrSeed&&!a.watch)||!verifyXmrTextSignature(r.signText.message,m.address,m.signature))throw Error('The signature does not verify.');
   const current=await readSession();if(!current||current.id!==session.id)throw Error('Wallet locked. Sign again.');
   r.result={address:m.address,signature:m.signature};r.keep=now()+600000;await save(state);return true;
  }
  if(r.action==='payXmr'){
   // With proof:true, the window that showed the payment gives the transaction ID and key of exactly the requested payment
   // before it hands the transaction to Monero (only while the request is open; nothing is sent otherwise), then says whether
   // Monero took it (relayed), the wallet cannot tell (uncertain) or nothing reached Monero (notSent: the request waits for a
   // send again). One transaction at a time.
   if(r.shown&&r.payment.proof===true&&['sending','relayed','uncertain','notSent'].includes(m.action)){
    if(typeof m.txid!=='string'||!/^[0-9a-f]{64}$/.test(m.txid))throw Error('Unsupported approval result.');
    if(m.action==='sending'){
     if(r.proof){if(r.proof.txid!==m.txid)throw Error('A payment for this request is already under way.');return true;}
     if(r.expires<=now())throw Error('The payment request has ended.');
     if(m.to!==r.payment.address||m.amountRaw!==r.payment.amount||typeof m.txKey!=='string'||!/^(?:[0-9a-f]{64}){1,17}$/.test(m.txKey))throw Error('Unsupported approval result.');
     r.proof={txid:m.txid,txKey:m.txKey,state:'sending',at:now()};r.keep=now()+7200000;await save(state);return true;
    }
    if(!r.proof||r.proof.txid!==m.txid||r.proof.state==='done'||m.action!=='relayed'&&r.proof.state!=='sending')throw Error('Unsupported approval result.');
    if(m.action==='notSent'){delete r.proof;delete r.keep;await save(state);return true;}
    r.proof.state=m.action==='relayed'?'done':'uncertain';await save(state);return true;
   }
   if(r.shown)throw Error('Request expired or already handled.');
   if(m.action==='view')return {origin:r.origin,payXmr:{address:r.payment.address,amount:r.payment.amount,label:r.payment.label,...(r.payment.proof===true?{proof:true}:{})},expiresIn:Math.max(0,r.expires-now())};
   if(m.action==='done'){r.shown=true;await save(state);return true;}
   throw Error('Unsupported approval result.');
  }
  if(r.action==='openXmr721'||r.action==='openMordinals'){
   const session=await readSession(),grant=state.grants[key(r)];
   if(!session||session.id!==r.sessionId||grant?.sessionId!==session.id||grant.account.id!==r.accountId)throw Error('Wallet connection changed. Connect again.');
   const tab=await chrome.tabs.get(r.tabId);if(new URL(tab.url).origin!==r.origin)throw Error('The requesting website has changed.');
   const vault=await readVault(session),a=vault.accounts.find(a=>a.id===r.accountId);
   if(!a?.xmrSeed||a.watch||a.xmr!==grant.account.monero)throw Error('Recover this Monero account in Mordinals Wallet first.');
   const current=await readSession();if(!current||current.id!==session.id)throw Error('Wallet locked. Connect again.');
   if(m.action==='view')return {origin:r.origin,xmr721:r.action,account:publicMoneroAccount(a),record:r.record??null};
   if(m.action!=='done'||m.accountId!==r.accountId)throw Error('Unsupported approval result.');
   if(r.action==='openMordinals'){r.result={opened:true};await save(state);return true;}
   if(!/^[0-9a-f]{64}$/.test(m.result?.id||'')||typeof m.result.state!=='string'||m.result.state.length>24)throw Error('Unsupported approval result.');
   r.result={id:m.result.id,state:m.result.state};await save(state);return true;
  }
  if(r.action==='openBridge'){
   const session=await readSession(),grant=state.grants[key(r)];
   if(!session||session.id!==r.sessionId||grant?.sessionId!==session.id||grant.account.id!==r.accountId)throw Error('Wallet connection changed. Connect again.');
   const tab=await chrome.tabs.get(r.tabId);if(new URL(tab.url).origin!==r.origin)throw Error('The requesting website has changed.');
   const vault=await readVault(session),a=vault.accounts.find(a=>a.id===r.accountId);
   if(!a?.solSecret||!a.xmrSeed||a.watch||a.sol!==grant.account.solana||a.xmr!==grant.account.monero)throw Error('Recover the linked keys in the extension before bridging.');
   const current=await readSession();if(!current||current.id!==session.id)throw Error('Wallet locked. Connect again.');
   if(m.action==='view')return {origin:r.origin,account:publicAccount(a),bridge:bridgeLaunch(r.bridge)};
   if(m.action!=='opened'||m.accountId!==r.accountId)throw Error('Choose the originally connected account.');
   r.result={opened:true,account:publicAccount(a)};await save(state);return true;
  }
  if(m.action==='unlock')await unlock(m.password);
  const session=await readSession();
  if(m.action==='view'||m.action==='unlock'){
   const vault=session?await readVault(session):null;
   const moneroOnly=r.action==='connectMonero';
   const accounts=vault?vault.accounts.filter(a=>!a.watch&&(moneroOnly?a.xmr&&a.xmrSeed:a.sol&&a.solSecret)).map(moneroOnly?publicMoneroAccount:publicAccount):[];
   // Connection defaults to the extension's current account; sign-in stays bound
   // to the account explicitly approved for this website, even if the popup changes.
   const preferred=r.action==='signIn'?r.accountId:(session?.activeId||vault?.accounts[0]?.id);
   const accountId=accounts.some(a=>a.id===preferred)?preferred:null;
   const signing=r.action==='signIn'&&state.grants[key(r)]?siteSigningRequest(r.message,state.grants[key(r)].account,now(),r.origin):null;
   return {origin:r.origin,action:r.action,message:r.message,signingKind:signing?.kind,unlock:signing?.kind==='vaultUnlock'?{network:signing.network,address:signing.address,backupId:signing.backupId}:null,accountId,locked:!session,accounts};
  }
  if(m.action!=='approve'||!session)throw Error('Unlock your wallet first.');
  const tab=await chrome.tabs.get(r.tabId);if(new URL(tab.url).origin!==r.origin)throw Error('The requesting website has changed.');
  const vault=await readVault(session),account=vault.accounts.find(a=>a.id===m.accountId);
  const moneroOnly=r.action==='connectMonero';
  if(!account||account.watch||(moneroOnly?!(account.xmrSeed&&account.xmr):!account.solSecret))throw Error(moneroOnly?'Choose a Monero wallet with its recovery keys.':'Choose an account with a Solana signing key.');
  let result;
  if(r.action==='connect'||moneroOnly)result={account:(moneroOnly?publicMoneroAccount:publicAccount)(account)};
  else{
   const grant=state.grants[key(r)];if(!grant||grant.sessionId!==session.id||r.sessionId!==session.id||r.accountId!==account.id||grant.account.solana!==account.sol)throw Error('Wallet connection changed. Connect again.');
   if(grant.account.monero!==account.xmr)throw Error('Linked Monero account changed. Connect again.');
   const signing=siteSigningRequest(r.message,publicAccount(account),now(),r.origin);
   result={signature:await sign(signing.message,account.solSecret),publicKey:account.sol};
  }
  // A manual lock or vault edit while decryption/signing was running invalidates approval.
  const current=await readSession();if(!current||current.id!==session.id)throw Error('Wallet locked. Connect again.');
  if(r.action==='connect'||moneroOnly)state.grants[key(r)]={origin:r.origin,tabId:r.tabId,documentId:r.documentId,page:r.page,account:result.account,moneroOnly,sessionId:session.id};
  if((r.action==='connect'||moneroOnly)&&CARRY&&CARRY_ORIGINS.has(r.origin)){state.carries??={};state.carries[r.tabId]={origin:r.origin,tabId:r.tabId,account:result.account,moneroOnly,sessionId:session.id};}
  r.result=result;r.sessionId=session.id;await save(state);return true;
 }
 // A page that only changes the part of its address after # (the XMR721 views on xmr20.org/market/, Back and Forward
 // between them) is still the same document: its connection, open request and market window stay. A reload (no new
 // address), another page or a closed tab ends them as before; a new document of the same page ends them when it speaks.
 async function revokeTab(tabId,{navigation=false,url=null,address=null}={}){
  const state=await load();
  const kept=r=>navigation&&typeof url==='string'&&typeof r.page==='string'&&pageOf(url)===r.page;
  for(const [id,r]of Object.entries(state.grants))if(r.tabId===tabId&&!kept(r))delete state.grants[id];
  for(const [id,r]of Object.entries(state.requests))if(r.tabId===tabId&&!kept(r)&&!r.proof)delete state.requests[id];
  for(const [id,r]of Object.entries(state.markets||{}))if(r.tabId===tabId&&!kept(r)||!navigation&&r.approvalTabId===tabId)delete state.markets[id];
  // The tab's kept connection stays only while the tab shows a page of the same site. A closed tab, or a page whose
  // address this wallet may not read (any site outside its host permissions), ends it. The address is the one the
  // event carried (`address`: the event's tab), never the tab's address when the queue gets to the event.
  const carry=state.carries?.[tabId];
  if(carry){const origin=navigation?originOf(url)??originOf(address):null;if(origin!==carry.origin)delete state.carries[tabId];}
  await save(state);
 }
 // Any later change of the tab (finished loading, a new address, or a change this wallet may not read): the same rule
 // with the address the event carried.
 async function checkTab(tabId,address=null){
  const state=await load(),carry=state.carries?.[tabId];if(!carry)return;
  if(originOf(address)!==carry.origin){delete state.carries[tabId];await save(state);}
 }
 async function revokeNativePopup(id){
  const state=await load();for(const [key,r]of Object.entries(state.markets||{}))if(r.inline&&r.nativePopupId===id)delete state.markets[key];await save(state);
 }
 // The market window's runtime port is accepted only for the window the broker opened for that request (same tab).
 async function hostBound(requestId,sender){
  if(!moneroMarket||typeof requestId!=='string')return false;
  const state=await load(),session=await clean(state),r=state.markets?.[requestId];
  return Boolean(r&&r.kind==='monero-market'&&session&&r.sessionId===session.id&&sender?.url?.split('?')[0]===MW()&&sender.tab?.id===r.approvalTabId);
 }
 return {external,internal,revokeTab,checkTab,revokeNativePopup,hostBound};
}
