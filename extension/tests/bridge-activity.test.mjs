import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {bridgeRows,creditBinding,BRIDGE_RECEIPT} from '../src/bridge-activity.js';
import {activityPage,receiptRow,bridgeRow,dayLabel} from '../src/wallet-pages.js';
const h=c=>c.repeat(64),ASSET=h('a'),OWNER=h('b'),NONCE=h('c'),NOW=Date.UTC(2026,11,26,12),SIG='5'.repeat(88);
const bridge=(o={})=>({ownerKey:OWNER,tip:1000,confirmations:10,credits:[],redemptions:[],burns:[],assets:[{asset:ASSET,mint:'MINT',symbol:'TOK',decimals:6,payouts:[]}],...o});
const credit=o=>({kind:1,owner:OWNER,asset:ASSET,amount:'100000000',binding:creditBinding(ASSET,NONCE),height:998,txid:h('d'),...o});
const saved=o=>({id:'r1',kind:BRIDGE_RECEIPT,accountId:'me',created:NOW,direction:'deposit',mint:'MINT',symbol:'TOK',decimals:6,raw:'100000000',nonce:NONCE,asset:ASSET,credit:null,signature:SIG,...o});
const rows=o=>bridgeRows({receipts:[],accountId:'me',now:NOW,bridge:bridge(),...o});

test('a deposit is found on Monero by the bridge rule for its record',()=>{
 assert.equal(creditBinding(ASSET,NONCE),createHash('sha256').update('XMR20-DEPOSIT-CREDIT-BINDING-v2\0').update(Buffer.from(ASSET,'hex')).update(Buffer.from(NONCE,'hex')).digest('hex'));
 assert.equal(creditBinding('x',NONCE),null);});
test('a saved deposit is one row: on its way, confirming, then arrived, with both links',()=>{
 assert.deepEqual(rows({receipts:[saved()],bridge:null}).map(r=>[r.status,r.links.map(l=>l.label)]),[['On its way to Monero',['Solana']]]);
 const [r,...more]=rows({receipts:[saved()],bridge:bridge({credits:[credit()]})});assert.equal(more.length,0);
 assert.equal(r.status,'Confirming · 3/10');assert.deepEqual(r.links.map(l=>l.href),['https://solscan.io/tx/'+SIG,'https://xmrchain.net/tx/'+h('d')]);
 assert.equal(rows({receipts:[saved()],bridge:bridge({credits:[credit({height:991})]})})[0].status,'Arrived');});
test('deposits made before receipts were saved are listed; other people’s are not',()=>{
 const got=rows({bridge:bridge({credits:[credit({height:280}),credit({owner:h('e'),txid:h('f')}),credit({kind:2,txid:h('1')})]})});
 assert.equal(got.length,1);assert.equal(got[0].at,NOW-720*120000);assert.equal(got[0].exact,false);
 assert.deepEqual(rows({bridge:bridge({ownerKey:null,credits:[credit({owner:undefined})]})}),[]);});
test('two deposits of the same amount stay two rows',()=>{
 const n2=h('2'),b=bridge({credits:[credit(),credit({binding:creditBinding(ASSET,n2),txid:h('3'),height:1000})]});
 const got=rows({receipts:[saved(),saved({id:'r2',nonce:n2})],bridge:b});assert.deepEqual(got.map(r=>[r.id,r.links[1].href.slice(-64)]),[['r1',h('d')],['r2',h('3')]]);});
test('a return is one row from every source, and says when it waits for the fee',()=>{
 const x=h('4'),red={owner:OWNER,asset:ASSET,amount:'5000000',height:995,txid:x},payout=o=>[{asset:ASSET,mint:'MINT',symbol:'TOK',decimals:6,payouts:[{txid:x,amount:'5000000',status:'pending',confirmations:6,...o}]}];
 const all=o=>rows({receipts:[saved({direction:'return',txid:x,raw:'5000000'})],bridge:bridge({redemptions:[red],burns:[{txid:x,asset:ASSET,symbol:'TOK',amount:'5000000',created:NOW}],...o})});
 assert.equal(all().length,1);assert.equal(all()[0].status,'Confirming · 6/10');
 assert.equal(all({assets:payout({feeDue:'1200000',feePaid:false})})[0].status,'Waiting for the bridge fee');
 assert.equal(all({assets:payout({feeDue:'1200000',feePaid:true})})[0].status,'Confirming · 6/10');
 assert.equal(all({assets:payout({status:'paid',feeDue:'1200000',feePaid:false})})[0].status,'Arrived on Solana');
 assert.equal(rows({bridge:bridge({redemptions:[{...red,height:900}]})})[0].status,'Paying out on Solana');
 assert.equal(rows({receipts:[saved({direction:'return',txid:x})],bridge:null})[0].status,'Sent on Monero');});
test('a return on the new bridge counts to 30 blocks; one of an unknown bridge does not claim to be paid out before that',()=>{
 const x=h('4'),red=height=>({owner:OWNER,asset:ASSET,amount:'5000000',height,txid:x}),of=(height,two)=>rows({receipts:two===undefined?[]:[saved({direction:'return',txid:x,raw:'5000000',two})],bridge:bridge({redemptions:[red(height)]})})[0].status;
 assert.deepEqual([995,985,972,971].map(n=>of(n,true)),['Confirming · 6/30','Confirming · 16/30','Confirming · 29/30','Paying out on Solana']);
 assert.deepEqual([995,991,971].map(n=>of(n)),['Confirming · 6/10','Waiting for the payout','Paying out on Solana']);
 assert.equal(of(985,false),'Waiting for the payout');
 const p=o=>bridge({assets:[{asset:ASSET,mint:'MINT',symbol:'TOK',decimals:6,payouts:[{txid:x,amount:'5000000',confirmations:12,...o}]}]}),one=o=>rows({receipts:[saved({direction:'return',txid:x,two:true})],bridge:p(o)})[0].status;
 assert.equal(one({status:'paid'}),'Arrived on Solana');
 // Without the ledger's height the bridge's own count is used, up to the same 30.
 assert.equal(one({status:'pending'}),'Confirming · 12/30');});
test('another account’s receipts stay out; odd values never break the page',()=>{
 assert.deepEqual(rows({receipts:[saved({accountId:'other'}),null]}),[]);
 assert.deepEqual(rows({bridge:{ownerKey:OWNER,credits:'x',assets:null}}),[]);
 assert.deepEqual(rows({receipts:[saved({raw:'-1'})],bridge:null}),[]);});
test('the page groups by day, newest first, and escapes everything',()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),b=rows({receipts:[saved({symbol:'<img>'})],bridge:null}).map(r=>bridgeRow(r,{amount:v=>v}));
 const old=receiptRow({id:'o',amount:'1',symbol:'SOL',to:'<b>x',chain:'solana',hash:SIG,status:'Confirmed',created:NOW-86400000},{short:v=>v});
 const html=activityPage({rows:[old,...b],esc,now:NOW});assert.ok(!/<img>|<b>/.test(html));assert.ok(html.indexOf('Today')<html.indexOf('Yesterday'));
 for(const id of ['check-receipts','activity-bridges'])assert.ok(html.includes(`id="${id}"`));
 assert.ok(activityPage({rows:[],esc,now:NOW}).includes('No transfers yet'));assert.equal(dayLabel(NaN,NOW),'Earlier');});
