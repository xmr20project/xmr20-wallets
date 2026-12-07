// What the Mordinals screens need to show a wallet's Mordinals and NFTs by themselves: the owner list as one small file
// that comes with the wallet, and the picture of a minted NFT. No key is used here and nothing is trusted: the unpacked
// list is checked against the hash pinned in the build (mordinals-data.js listCheck) before an entry of it is used.
//
// The file: "XMO1", the number of entries (4 bytes, little endian), then per entry, in order of its number:
//   1 byte   flags: 1 = the owner's transaction is another one than the registration, 2 = it has content,
//            4 = the owner's output index is stated
//   32       registration transaction
//   32       owner's transaction (only with flag 1)
//   32       owner's output key
//   1        view tag
//   1        number of transaction public keys (1 to 17), then 32 bytes each
//   varint   owner's output index (only with flag 4)
//   32       content hash, varint content size (only with flag 2)
const HEX=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'));
const MAGIC=[0x58,0x4d,0x4f,0x31];

export function packOwners(entries){
 const parts=[Uint8Array.from([...MAGIC,entries.length&255,entries.length>>>8&255,entries.length>>>16&255,entries.length>>>24&255])];
 const bytes=h=>{if(!/^([0-9a-f]{2})+$/.test(h))throw Error('not hex');return Uint8Array.from(h.match(/../g),v=>parseInt(v,16));};
 const varint=n=>{if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw Error('number out of range');const out=[];do{out.push(n%128+(n>=128?128:0));n=Math.floor(n/128);}while(n>0);return Uint8Array.from(out);};
 entries.forEach((o,i)=>{
  if(o.number!==i)throw Error('entries are not in order');
  const moved=o.ownerTx!==o.registrationTx,body=o.bodySha256!==undefined,index=o.ownerOutputIndex!==undefined;
  parts.push(Uint8Array.of((moved?1:0)|(body?2:0)|(index?4:0)),bytes(o.registrationTx));if(moved)parts.push(bytes(o.ownerTx));
  parts.push(bytes(o.ownerOutputKey),bytes(o.ownerViewTag),Uint8Array.of(o.ownerTxPubKeys.length),...o.ownerTxPubKeys.map(bytes));if(index)parts.push(varint(o.ownerOutputIndex));
  if(body)parts.push(bytes(o.bodySha256),varint(o.bodySize));});
 const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}

// -> the entries, with the fields and spellings of the service's /owners. Throws on a file it cannot read.
export function unpackOwners(b){
 if(!(b instanceof Uint8Array)||b.length<8||MAGIC.some((v,i)=>b[i]!==v))throw Error('not an owner list');
 const total=(b[4]|b[5]<<8|b[6]<<16|b[7]<<24)>>>0;if(total>1000000)throw Error('not an owner list');
 let at=8;
 const need=n=>{if(at+n>b.length)throw Error('the owner list ends early');};
 const hex=n=>{need(n);let s='';for(let i=0;i<n;i++)s+=HEX[b[at+i]];at+=n;return s;};
 const varint=()=>{let v=0,m=1;for(let i=0;i<5;i++){need(1);const c=b[at++];v+=(c&127)*m;if(c<128)return v;m*=128;}throw Error('not an owner list');};
 const out=new Array(total);
 for(let number=0;number<total;number++){
  need(1);const flags=b[at++];if(flags>7)throw Error('not an owner list');
  const registrationTx=hex(32),ownerTx=flags&1?hex(32):registrationTx,ownerOutputKey=hex(32),ownerViewTag=hex(1);
  need(1);const keys=b[at++];if(keys<1||keys>17)throw Error('not an owner list');
  const ownerTxPubKeys=[];for(let k=0;k<keys;k++)ownerTxPubKeys.push(hex(32));
  const o={number,registrationTx,ownerTx,ownerOutputKey,ownerViewTag,ownerTxPubKeys};
  if(flags&4)o.ownerOutputIndex=varint();
  if(flags&2){o.bodySha256=hex(32);o.bodySize=varint();}
  out[number]=o;}
 if(at!==b.length)throw Error('not an owner list');
 return out;}

// The picture of a minted NFT as a data: address, or null. Shown only when the bytes are a plain picture of at most 2 MB
// and their SHA-256 is the content hash the service states for the NFT. The hash comes from the same service as the
// bytes, so this guards against a damaged or swapped answer, and is no pin of the content.
const starts=(b,sig,at=0)=>sig.every((v,i)=>b[at+i]===v);
function pictureType(b){
 if(b.length>=8&&starts(b,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))return 'image/png';
 if(b.length>=3&&starts(b,[0xff,0xd8,0xff]))return 'image/jpeg';
 if(b.length>=6&&(starts(b,[0x47,0x49,0x46,0x38,0x37,0x61])||starts(b,[0x47,0x49,0x46,0x38,0x39,0x61])))return 'image/gif';
 if(b.length>=12&&starts(b,[0x52,0x49,0x46,0x46])&&starts(b,[0x57,0x45,0x42,0x50],8))return 'image/webp';
 return null;}
const MAX=2097152;
export async function nftPicture(endpoint,nft){
 if(!/^[0-9a-f]{64}$/.test(nft?.id||'')||!/^[0-9a-f]{64}$/.test(nft?.sha256||'')||!(nft.size>0&&nft.size<=MAX))return null;
 const r=await fetch(endpoint+'/nft/'+nft.id+'/content',{signal:AbortSignal.timeout(20000)});if(!r.ok)return null;
 if(Number(r.headers.get('content-length'))>MAX)return null;
 const bytes=new Uint8Array(await r.arrayBuffer());if(!bytes.length||bytes.length>MAX)return null;
 const type=pictureType(bytes);if(!type)return null;
 const got=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));let hash='';for(const v of got)hash+=HEX[v];
 if(hash!==nft.sha256)return null;
 let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
 return 'data:'+type+';base64,'+btoa(s);}
