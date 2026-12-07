// Monero Market: the background side of "My wallet approves (while open)". While the wallet is
// unlocked and the active account has open market work (the market host publishes a count under MARKET_ACTIVE_KEY), an
// offscreen document (market-runner.html) runs the same market host as the market window: buyers are answered and sales of
// 'auto' listings are approved with every wallet window closed. While that count is fresh and non-zero the session is touched,
// so the wallet does not auto-lock; locking it (or switching account) closes the runner. Offscreen documents only have
// chrome.runtime: the runner's keys, journal storage and count go through the messages below, accepted from that document only.
import {RUNNER_ROLES_KEY,SYNC_STATUS_KEY} from './sync-runner-control.js';
const STALE=5*60000;
export const MARKET_HOST_LOCK='xmr20-market-host',MARKET_ACTIVE_KEY='xmr20-market-active',RUNNER_PAGE='market-runner.html',RUNNER_STATUS_KEY='xmr20-market-runner-status';
const FRESH=3*60000,JOURNAL_KEYS=new Set(['xmr20-market-journal','xmr20-market-journal-salt']);
export function attachMarketRunner({chrome,controller,readVault,serial}){
 const url=chrome.runtime.getURL(RUNNER_PAGE);
 const documents=()=>chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]});
 const hintFor=async s=>(await chrome.storage.local.get(MARKET_ACTIVE_KEY))[MARKET_ACTIVE_KEY]?.[s.activeId]||null;
 // Start the runner for any recorded work (it re-counts from the journal and reports 0 when there is none); keep the wallet
 // unlocked only on a fresh report, so a stale count can never hold it open.
 // The page is open while the wallet is unlocked. It runs the sync runner, and the market runner while the active
 // account has open market work (as before, only a fresh count keeps the wallet unlocked). The browser allows one offscreen
 // page, so both share it. It is closed, and every key in it with it, when the wallet locks, when the account changes and
 // when the market work ends; while the wallet stays unlocked it is opened again for what is still wanted.
 const ensure=()=>serial(async()=>{
  const s=await controller.read(),hint=s?await hintFor(s):null,market=Boolean(s&&hint?.count>0);let on=(await documents()).length>0;
  const kept=await chrome.storage.session.get([RUNNER_ROLES_KEY,SYNC_STATUS_KEY]),was=kept[RUNNER_ROLES_KEY]||null;
  // The sync runner reports at least once a minute. A page that has been silent for five is started again.
  const silent=on&&was&&Date.now()-Math.max(was.at||0,kept[SYNC_STATUS_KEY]?.at||0)>STALE;
  if(market&&Date.now()-hint.at<FRESH)await controller.handle({action:'touch',id:s.id});
  if(on&&(!s||!was||was.sessionId!==s.id||was.accountId!==s.activeId||was.market&&!market||silent)){await chrome.offscreen.closeDocument();on=false;}
  if(!s){await chrome.storage.session.remove([RUNNER_ROLES_KEY,SYNC_STATUS_KEY]);return;}
  const roles={market,sessionId:s.id,accountId:s.activeId,at:on&&was?was.at:Date.now()};
  if(!on){
   await chrome.storage.session.remove(SYNC_STATUS_KEY);await chrome.storage.session.set({[RUNNER_ROLES_KEY]:roles});
   await chrome.offscreen.createDocument({url:RUNNER_PAGE,reasons:['WORKERS'],justification:'Keeps your wallet in sync and answers buyers of your Monero Market listings while the wallet is unlocked.'});
  }else if(market&&!was.market){await chrome.storage.session.set({[RUNNER_ROLES_KEY]:roles});void chrome.runtime.sendMessage({channel:'xmr20-runner-host',roles:{sync:true,market:true}}).catch(()=>{});}
 }).catch(e=>console.warn('[wallet runner]',e?.message||e));
 async function current(m){
  const s=await controller.read();
  if(!s||s.id!==m.sessionId||s.activeId!==m.accountId)throw Error('Wallet locked or account changed.');
  return s;
 }
 async function handle(m){
  if(m.action==='open'){
   const s=await controller.read();if(!s)throw Error('Wallet locked.');
   if(!(await chrome.storage.session.get(RUNNER_ROLES_KEY))[RUNNER_ROLES_KEY]?.market)throw Error('No market work for this account.');
   const a=(await readVault(s)).accounts.find(a=>a.id===s.activeId);
   if(!a?.xmrSeed||a.watch)throw Error('This account has no Monero keys in this wallet.');
   return {seed:a.xmrSeed,address:a.xmr,accountId:a.id,accountName:a.name,sessionId:s.id};
  }
  if(m.action==='check'){await current(m);return true;}
  // What the runner is doing (session storage, RAM only): shown to the wallet and read by tests. No secrets, bounded text.
  if(m.action==='status'){await chrome.storage.session.set({[RUNNER_STATUS_KEY]:{state:String(m.state).slice(0,20),detail:String(m.detail??'').slice(0,300),ticks:Number.isSafeInteger(m.ticks)?m.ticks:0,at:Date.now()}});return true;}
  if(m.action==='store'){
   await current(m);if(!JOURNAL_KEYS.has(m.key))throw Error('Not a market journal key.');
   if(m.op==='get')return (await chrome.storage.local.get(m.key))[m.key]??null;
   if(m.op==='set'){await chrome.storage.local.set({[m.key]:m.value});return true;}
   throw Error('Unsupported store operation.');
  }
  if(m.action==='activity'){
   await current(m);if(!Number.isSafeInteger(m.count)||m.count<0)throw Error('Bad count.');
   const all=(await chrome.storage.local.get(MARKET_ACTIVE_KEY))[MARKET_ACTIVE_KEY]||{};
   all[m.accountId]={count:m.count,at:Date.now()};await chrome.storage.local.set({[MARKET_ACTIVE_KEY]:all});return true;
  }
  throw Error('Unsupported market runner request.');
 }
 chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m?.channel!=='xmr20-market-runner')return;
  if(sender.id!==chrome.runtime.id||sender.tab||sender.url?.split('?')[0]!==url){reply({error:'Not the market runner.'});return;}
  // Chrome gives no documentId for offscreen senders: the runner URL without a tab, while exactly one runner exists.
  documents().then(list=>{if(list.length!==1)throw Error('Not the market runner.');
   // Session reads go through the background's queue; journal storage does not need it (the journal holds its own Web Lock).
   return m.action==='store'?handle(m):serial(()=>handle(m));})
   .then(value=>reply({value}),e=>reply({error:e.message}));
  return true;
 });
 chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='local'&&(changes[MARKET_ACTIVE_KEY]||changes['xmr20-lock-signal']))void ensure();
  // Ignore the touches this module makes: only unlock, lock and account switches matter.
  const c=area==='session'&&changes['xmr20-unlocked-session'];
  if(c&&(!c.oldValue||!c.newValue||c.oldValue.id!==c.newValue.id||c.oldValue.activeId!==c.newValue.activeId))void ensure();
 });
 chrome.alarms.create('xmr20-market-runner',{periodInMinutes:1});
 chrome.alarms.onAlarm.addListener(a=>{if(a.name==='xmr20-market-runner')void ensure();});
 void ensure();
 return {ensure};
}
