/* XMR20 Mordinal coin guard (6 Dec 2026), placed ahead of the token worker (private-holder.worker.js).
 * A coin that holds a Mordinal is never used to pay a token transfer, a bridge return or a Monero Market transaction.
 * - Before the token engine chooses a native input, the transaction of every unspent coin is read from the node (once per
 *   transaction, pruned) and checked against its transaction id, so a node cannot hide a field. A coin is set aside when
 *   its transaction carries a Mordinal field (0x10 registration, or 0x11 transfer other than an XMR721 burn claim
 *   "xmr721 claim to <address>") or any extra field this wallet cannot read (such as the 0xDE field of the mining reward
 *   that holds Mordinal #42,894). A coin whose transaction could not be read or checked is set aside too.
 * - The set-aside list is taken from the engine's coins at the moment of the build (a sync may add coins while the node
 *   is asked), and joins the engine's exclude list.
 * - Before a token transaction is published, the wallet's coins among its inputs are checked the same way; a transaction
 *   that would spend one is refused, not sent. When its coins cannot be checked yet, nothing is sent and the wallet tries
 *   again later.
 * Ordinary XMR sends are guarded separately by the Monero wallet worker (native-carrier-guard.js). */
(function(){
'use strict';
if(globalThis.__xmr20MordinalCoins)return;
// txid -> true (set aside) / false (ordinary); only answers checked against the transaction id are kept.
const known=new Map(),HEX64=/^[0-9a-f]{64}$/,CLAIM=/^xmr721 claim to [1-9A-HJ-NP-Za-km-z]{95}(?:\r?\n)?$/,BATCH=25,BEHIND=10;
const unchecked=()=>Error('Could not check this wallet’s coins for Mordinals with the Monero node, so nothing was built or sent. Try again in a moment.');
const onlyMordinal=()=>Error('The only XMR this wallet could pay the network fee with is in coins that hold a Mordinal, and those are never spent here. Receive a little XMR as a separate coin, then try again.');
const stillReading=()=>Error('This wallet is still reading the chain, so the coins of this transaction could not be checked for Mordinals yet. Nothing was sent; it is tried again on the next refresh.');
// Keccak-256 (Monero's hash: original padding 0x01), lanes as 32-bit halves.
const RC=new Uint32Array(48),ROT=[0,1,62,28,27,36,44,6,55,20,3,10,43,25,39,41,45,15,21,8,18,2,61,56,14];
(function(){let r=1;for(let i=0;i<24;i++){let lo=0,hi=0;for(let j=0;j<7;j++){const bit=r&1;r=(r<<1)^((r&0x80)?0x71:0);r&=0xff;if(bit){const p=(1<<j)-1;if(p<32)lo|=1<<p;else hi|=1<<(p-32);}}RC[2*i]=lo>>>0;RC[2*i+1]=hi>>>0;}})();
function permute(s){
 const c=new Uint32Array(10),b=new Uint32Array(50);
 for(let round=0;round<24;round++){
  for(let x=0;x<5;x++){c[2*x]=s[2*x]^s[2*x+10]^s[2*x+20]^s[2*x+30]^s[2*x+40];c[2*x+1]=s[2*x+1]^s[2*x+11]^s[2*x+21]^s[2*x+31]^s[2*x+41];}
  for(let x=0;x<5;x++){const p=(x+4)%5,n=(x+1)%5,lo=c[2*p]^((c[2*n]<<1)|(c[2*n+1]>>>31)),hi=c[2*p+1]^((c[2*n+1]<<1)|(c[2*n]>>>31));for(let y=0;y<25;y+=5){s[2*(x+y)]^=lo;s[2*(x+y)+1]^=hi;}}
  for(let x=0;x<5;x++)for(let y=0;y<5;y++){const i=x+5*y,j=y+5*((2*x+3*y)%5),n=ROT[i];let lo=s[2*i],hi=s[2*i+1];
   if(n>=32){const t=lo;lo=hi;hi=t;}const m=n%32;if(m){const l=(lo<<m)|(hi>>>(32-m)),h=(hi<<m)|(lo>>>(32-m));lo=l;hi=h;}b[2*j]=lo;b[2*j+1]=hi;}
  for(let y=0;y<25;y+=5)for(let x=0;x<5;x++){const i=2*(x+y),n1=2*((x+1)%5+y),n2=2*((x+2)%5+y);s[i]=b[i]^(~b[n1]&b[n2]);s[i+1]=b[i+1]^(~b[n1+1]&b[n2+1]);}
  s[0]^=RC[2*round];s[1]^=RC[2*round+1];
 }
}
function keccak(bytes){
 const s=new Uint32Array(50),rate=136,len=bytes.length,full=Math.floor(len/rate)*rate,last=new Uint8Array(rate);
 const absorb=(src,at)=>{for(let w=0;w<34;w++){const o=at+4*w;s[w]^=(src[o]|(src[o+1]<<8)|(src[o+2]<<16)|(src[o+3]<<24))>>>0;}permute(s);};
 for(let at=0;at<full;at+=rate)absorb(bytes,at);
 last.set(bytes.subarray(full));last[len-full]^=0x01;last[rate-1]^=0x80;absorb(last,0);
 const out=new Uint8Array(32);for(let w=0;w<8;w++){out[4*w]=s[w]&255;out[4*w+1]=(s[w]>>>8)&255;out[4*w+2]=(s[w]>>>16)&255;out[4*w+3]=s[w]>>>24;}
 return out;
}
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const unhex=h=>{if(typeof h!=='string'||!/^(?:[0-9a-fA-F]{2})*$/.test(h))throw Error('Not hex');const b=new Uint8Array(h.length/2);for(let i=0;i<b.length;i++)b[i]=parseInt(h.substr(2*i,2),16);return b;};
function reader(b){const at={i:0};return {at,
 byte(){if(at.i>=b.length)throw Error('Truncated');return b[at.i++];},
 take(n){if(!Number.isSafeInteger(n)||n<0||at.i+n>b.length)throw Error('Truncated');const out=b.subarray(at.i,at.i+n);at.i+=n;return out;},
 // A count or length (at most 2^56).
 count(){let n=0,m=1;for(let i=0;i<8;i++){const x=this.byte();n+=(x&127)*m;m*=128;if(!(x&128))return n;}throw Error('Long varint');},
 // Any 64-bit varint, skipped.
 skip(){for(let i=0;i<10;i++)if(!(this.byte()&128))return;throw Error('Long varint');}};}
// The prefix of a transaction blob: its inputs' key images, its extra and where the prefix ends.
function prefix(b){
 const r=reader(b),version=r.count();r.skip();const nin=r.count();if(nin>4096)throw Error('Input count');const images=[];let coinbase=false;
 for(let k=0;k<nin;k++){const type=r.byte();
  if(type===0xff){r.skip();coinbase=true;}
  else if(type===2){r.skip();const m=r.count();if(m<1||m>4096)throw Error('Ring size');for(let j=0;j<m;j++)r.skip();images.push(hex(r.take(32)));}
  else throw Error('Input type');}
 const nout=r.count();if(nout>4096)throw Error('Output count');
 for(let k=0;k<nout;k++){r.skip();const type=r.byte();if(type===2)r.take(32);else if(type===3){r.take(32);r.take(1);}else throw Error('Output type');}
 const extra=r.take(r.count());
 return {version,images,coinbase,extra,end:r.at.i};
}
// The extra of a node's pruned transaction, or null when it cannot be checked against the transaction id.
function verifiedExtra(id,t){
 try{
  const b=unhex(t?.pruned_as_hex),p=prefix(b);if(p.version!==2||p.end>=b.length)return null;
  const type=b[p.end],third=type===0?new Uint8Array(32):unhex(String(t.prunable_hash||'').toLowerCase());if(third.length!==32)return null;
  const all=new Uint8Array(96);all.set(keccak(b.subarray(0,p.end)),0);all.set(keccak(b.subarray(p.end)),32);all.set(third,64);
  return hex(keccak(all))===id?p.extra:null;
 }catch{return null;}
}
// true: the coins of this transaction are set aside.
function holdsMordinal(extra){
 try{
  if(!(extra instanceof Uint8Array)||extra.length>4096)return true;
  const r=reader(extra);
  while(r.at.i<extra.length){
   const tag=r.byte();
   if(tag===0){if(!extra.subarray(r.at.i).every(x=>x===0))return true;r.at.i=extra.length;}
   else if(tag===1)r.take(32);
   else if(tag===4)r.take(32*r.count());
   else if(tag===2||tag===3)r.take(r.count());
   else if(tag===0x11){const c=r.take(r.count());let t='';for(const x of c)t+=String.fromCharCode(x);if(r.at.i!==extra.length||!CLAIM.test(t))return true;}
   else return true;
  }
  return false;
 }catch{return true;}
}
const txidOf=o=>String(o?.txid||'').toLowerCase(),imageOf=o=>String(o?.keyImage||'').toLowerCase();
const setAside=o=>{const id=txidOf(o);return !HEX64.test(id)||known.get(id)!==false;};
function status(engine){
 let st;try{st=engine.call({op:'nativeStatus',exclude:[]});}catch{throw unchecked();}
 if(!st||!Array.isArray(st.outputs))throw unchecked();
 return {tip:st.tip,outputs:st.outputs.filter(o=>o&&typeof o==='object')};
}
// Classify these transactions (each asked of the node once; the answer never changes). A batch that fails is split; a
// transaction that still cannot be read stays unknown (and its coins set aside). Returns how many stay unknown.
async function classify(other,ids){
 const ask=[...new Set(ids.map(t=>String(t||'').toLowerCase()).filter(t=>HEX64.test(t)&&!known.has(t)))],queue=[];let unknown=0;
 for(let i=0;i<ask.length;i+=BATCH)queue.push(ask.slice(i,i+BATCH));
 while(queue.length){
  const part=queue.shift();let r;
  try{r=await other('/get_transactions',{txs_hashes:part,decode_as_json:false,prune:true});if(!r||r.status!=='OK')throw Error('status');}
  catch{if(part.length>1){const h=part.length>>1;queue.unshift(part.slice(0,h),part.slice(h));}else unknown++;continue;}
  const got=new Map();for(const t of Array.isArray(r.txs)?r.txs:[]){const id=String(t?.tx_hash||'').toLowerCase();if(part.includes(id)&&!got.has(id))got.set(id,verifiedExtra(id,t));}
  for(const id of part){const extra=got.get(id);if(extra)known.set(id,holdsMordinal(extra));else unknown++;}
 }
 return unknown;
}
// For a build: classify the unspent coins, then return a function that lists the key images to set aside from the
// engine's coins as they are when it is called (right before the engine call, with nothing awaited in between).
// purpose "carrier": when no coin is left to pay the fee because of this guard, says so instead of the engine's message.
async function mordinalCoins(engine,other,purpose){
 await classify(other,status(engine).outputs.filter(o=>!o.spent).map(txidOf));
 return ()=>{
  const live=status(engine).outputs.filter(o=>!o.spent),aside=live.filter(setAside);
  if(purpose==='carrier'&&aside.length&&aside.length===live.length)throw aside.some(o=>!known.has(txidOf(o)))?unchecked():onlyMordinal();
  return aside.map(imageOf).filter(k=>HEX64.test(k));
 };
}
// The key images a signed transaction spends.
function inputImages(text){
 if(typeof text!=='string'||!text.length)throw Error('Not a transaction');
 const p=prefix(unhex(text));if(!p.images.length||p.coinbase)throw Error('No inputs');
 return p.images;
}
// null when the transaction may be published; otherwise why it is refused. Throws when its coins cannot be checked yet.
async function mordinalSpendCheck(engine,other,text,rpc){
 let spends;try{spends=inputImages(String(text).toLowerCase());}catch{return 'Could not read this transaction’s inputs to check them for Mordinal coins, so it was not sent.';}
 const st=status(engine),byImage=new Map(st.outputs.map(o=>[imageOf(o),o])),mine=spends.map(k=>byImage.get(k)).filter(Boolean);
 await classify(other,mine.map(txidOf));
 if(mine.some(o=>!HEX64.test(txidOf(o))||known.get(txidOf(o))===true))return 'This transaction would spend a coin that holds a Mordinal, so it was not sent.';
 if(mine.some(o=>!known.has(txidOf(o))))throw unchecked();
 // No input is a coin this wallet knows: only send when the wallet has read the chain (a rescan may not have found them yet).
 if(!mine.length){let tip;try{tip=Number((await rpc('get_info'))?.height)-1;}catch{throw unchecked();}if(!(Number.isSafeInteger(tip)&&Number.isSafeInteger(st.tip)&&st.tip>=tip-BEHIND))throw stillReading();}
 return null;
}
Object.defineProperty(globalThis,'__xmr20MordinalCoins',{value:mordinalCoins});
Object.defineProperty(globalThis,'__xmr20MordinalSpendCheck',{value:mordinalSpendCheck});
if(globalThis.__XMR20_GUARD_TEST__)globalThis.__XMR20_GUARD_TEST__({holdsMordinal,inputImages,verifiedExtra,keccak,prefix,known});
})();
