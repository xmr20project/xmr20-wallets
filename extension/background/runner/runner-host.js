// XMR20 Wallet: the wallet's one offscreen page (the browser allows an extension a single one). The background opens it
// while the wallet is unlocked and closes it when the wallet locks or the account changes. It starts what the background
// asks for: the sync runner (sync-runner.js) and, while the account has open market work, the market runner
// (market-runner.js). Each part gets its keys from the background by itself; this file holds none.
const started={market:false,sync:false};
function start(roles){
 if(roles?.sync&&!started.sync){started.sync=true;import('./sync-runner.js').catch(e=>console.warn('[runner host] sync',e?.message||e));}
 if(roles?.market&&!started.market){started.market=true;import('./market-runner.js').catch(e=>console.warn('[runner host] market',e?.message||e));}
}
chrome.runtime.onMessage.addListener((m,sender)=>{if(m?.channel==='xmr20-runner-host'&&m.roles&&sender?.id===chrome.runtime.id&&!sender.tab)start(m.roles);});
// Asked again for a minute if the background does not answer (it may still be registering this page).
(async()=>{for(let attempt=0;attempt<20&&!started.sync;attempt++){
 const r=await chrome.runtime.sendMessage({channel:'xmr20-runner-host',action:'roles'}).catch(()=>null);
 if(r&&Object.hasOwn(r,'value')){start(r.value);if(r.value?.sync)return;}
 await new Promise(done=>setTimeout(done,3000));}})();
