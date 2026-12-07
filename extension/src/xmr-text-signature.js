// A Monero wallet message signature ("SigV2", wallet2::sign / wallet2::verify, as Feather's Tools > Sign/verify message,
// Cake Wallet and monero-wallet-cli make it). verifyXmrTextSignature(message,address,signature) is true only for a signature
// made with the spend key (mode 0) of exactly `message` (UTF-8) by the Monero mainnet main address `address`. Subaddresses,
// integrated addresses, other networks and view-key signatures are refused.
//   hash = keccak256("MoneroMessageSignature\0" || B || A || 0 || varint(length) || message)   B, A: spend and view public keys
//   text = "SigV2" + Monero base58(c || r), valid when c == keccak256(hash || B || rG + cB) mod l
import {ed25519 as xmrTextCurve} from '@noble/curves/ed25519';
import {keccak_256 as xmrTextKeccak} from '@noble/hashes/sha3';
export const verifyXmrTextSignature=(()=>{
 const L=xmrTextCurve.CURVE.n,Point=xmrTextCurve.ExtendedPoint,G=Point.BASE,ZERO=Point.ZERO;
 const ALPHABET='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',SIZE=[0,2,3,5,6,7,9,10,11];
 const encoder=new TextEncoder();
 const concat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
 const le=b=>{let n=0n;for(let i=b.length-1;i>=0;i--)n=(n<<8n)|BigInt(b[i]);return n;};
 const varint=n=>{const out=[];do{let b=n&127;n=Math.floor(n/128);if(n)b|=128;out.push(b);}while(n);return Uint8Array.from(out);};
 // Monero base58: blocks of 11 characters give 8 bytes, the last block fewer.
 function base58(text){
  const out=[];
  for(let i=0;i<text.length;i+=11){
   const block=text.slice(i,i+11),size=SIZE.indexOf(block.length);if(size<1)throw Error('length');
   let n=0n;for(const ch of block){const k=ALPHABET.indexOf(ch);if(k<0)throw Error('character');n=n*58n+BigInt(k);}
   if(n>=1n<<BigInt(8*size))throw Error('block');
   const part=new Array(size);for(let j=size-1;j>=0;j--){part[j]=Number(n&255n);n>>=8n;}out.push(...part);
  }
  return Uint8Array.from(out);
 }
 const PREFIX=concat(encoder.encode('MoneroMessageSignature'),Uint8Array.of(0));
 return function verifyXmrTextSignature(message,address,signature){
  try{
   if(typeof message!=='string'||typeof address!=='string'||address.length!==95||typeof signature!=='string'||signature.length!==93||!signature.startsWith('SigV2'))return false;
   const a=base58(address);if(a.length!==69||a[0]!==18)return false;
   const sum=xmrTextKeccak(a.subarray(0,65));if(a.subarray(65).some((x,i)=>x!==sum[i]))return false;
   const spend=a.slice(1,33),view=a.slice(33,65),s=base58(signature.slice(5));if(s.length!==64)return false;
   const P=Point.fromHex(spend);if(P.equals(ZERO)||!P.isTorsionFree())return false;
   const c=le(s.subarray(0,32)),r=le(s.subarray(32));if(c===0n||c>=L||r>=L)return false;
   const data=encoder.encode(message),hash=xmrTextKeccak(concat(PREFIX,spend,view,Uint8Array.of(0),varint(data.length),data));
   const R=(r===0n?ZERO:G.multiply(r)).add(P.multiply(c));
   return le(xmrTextKeccak(concat(hash,spend,R.toRawBytes())))%L===c;
  }catch{return false;}
 };
})();
