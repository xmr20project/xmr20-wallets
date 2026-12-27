// Mordinals Wallet: the background side of the sync runner (sync-runner.js). The runner lives in the wallet's offscreen page
// (market-runner.html, shared with the market runner; market-runner-control.js opens and closes it). Offscreen pages only
// have chrome.runtime, so the runner asks here for the active account, for its recovery phrase when it opens a worker, and
// whether the session it started under is still the unlocked one. Accepted from that page only. Nothing is stored but the
// runner's own report (block heights and times) in session storage (RAM), read by the wallet's tests.
import {normalizePreferences} from './preferences.js';
import {preferredMoneroNode} from './monero-node.js';
export const RUNNER_ROLES_KEY='xmr20-runner-roles',SYNC_STATUS_KEY='xmr20-sync-runner-status';
const PAGE='market-runner.html';
const whole=v=>Number.isSafeInteger(v)&&v>=0?v:null,text=(v,n)=>String(v??'').slice(0,n);
const scan=v=>v&&typeof v==='object'?{state:text(v.state,24),start:whole(v.start),from:whole(v.from),height:whole(v.height),target:whole(v.target),saved:whole(v.saved),startedAt:whole(v.startedAt),doneAt:whole(v.doneAt),closedAt:whole(v.closedAt),error:text(v.error,120)}:null;
export function attachSyncRunner({chrome,controller,readVault,serial}){
 const url=chrome.runtime.getURL(PAGE);
 const documents=()=>chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]});
 async function current(m){
  const s=await controller.read();
  if(!s||s.id!==m.sessionId||s.activeId!==m.accountId)throw Error('Wallet locked or account changed.');
  return s;
 }
 async function activeAccount(s){
  const a=(await readVault(s)).accounts.find(a=>a.id===s.activeId);
  if(!a?.xmrSeed||a.watch||typeof a.xmr!=='string'||!Number.isSafeInteger(a.height)||a.height<0)throw Error('This account has no Monero keys in this wallet.');
  return a;
 }
 // The account's public facts (address, restore height, whether it has a Solana key), kept in memory for as long as the
 // session, the active account and the saved vault stay the same, so the vault is not decrypted for every question.
 let facts=null;
 async function accountFacts(s){
  const box=(await chrome.storage.local.get('xmr20-vault'))['xmr20-vault'],mark=[s.id,s.activeId,box?.salt,box?.iv].join(':');
  if(facts?.mark!==mark){
   try{const a=await activeAccount(s);facts={mark,value:{id:a.id,xmr:a.xmr,height:a.height,tokens:Boolean(a.sol)}};}
   catch(e){facts={mark,error:e.message};}
  }
  if(facts.error)throw Error(facts.error);
  return facts.value;
 }
 async function handle(m){
  // Which runners the page starts: the roles market-runner-control.js recorded when it opened the page.
  if(m.action==='roles'){const r=(await chrome.storage.session.get(RUNNER_ROLES_KEY))[RUNNER_ROLES_KEY];return {sync:Boolean(r),market:Boolean(r?.market)};}
  if(m.action==='account'){
   const s=await controller.read();if(!s)throw Error('Wallet locked.');
   const a=await accountFacts(s),preferences=normalizePreferences((await chrome.storage.local.get('xmr20-preferences'))['xmr20-preferences']);
   return {...a,sessionId:s.id,node:preferredMoneroNode(preferences)};
  }
  if(m.action==='open'){const s=await current(m);return {seed:(await activeAccount(s)).xmrSeed};}
  if(m.action==='check'){await current(m);return true;}
  // Kept only while the page is the one the background opened for the unlocked session (the roles are removed on lock).
  if(m.action==='status'){const r=m.report||{};if(!(await chrome.storage.session.get(RUNNER_ROLES_KEY))[RUNNER_ROLES_KEY])return false;
   await chrome.storage.session.set({[SYNC_STATUS_KEY]:{state:text(r.state,20),detail:text(r.detail,160),turns:whole(r.turns)??0,workers:whole(r.workers)??0,startedAt:whole(r.startedAt)??0,yieldedAt:whole(r.yieldedAt)??0,native:scan(r.native),token:scan(r.token),at:Date.now()}});return true;}
  throw Error('Unsupported sync runner request.');
 }
 chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m?.channel!=='xmr20-sync-runner'&&!(m?.channel==='xmr20-runner-host'&&m.action==='roles'))return;
  if(sender.id!==chrome.runtime.id||sender.tab||sender.url?.split('?')[0]!==url){reply({error:'Not the wallet runner.'});return;}
  // Chrome gives no documentId for offscreen senders: the runner URL without a tab, while exactly one such page exists.
  documents().then(list=>{if(list.length!==1)throw Error('Not the wallet runner.');
   return m.action==='status'||m.action==='roles'?handle(m):serial(()=>handle(m));})
   .then(value=>reply({value}),e=>reply({error:e.message}));
  return true;
 });
}
