import bs58 from 'bs58';
import {checkMoneroAddress} from './address.js';
import {supportedMint} from '../engine/bridge-sdk/core-next/mint-policy.mjs';
import {MARKET_ORIGIN} from './market-policy.js';
export const SITE_ORIGIN='https://xmr20.org';
export const LOCAL_ORIGIN='http://127.0.0.1:8893';
export const MARKET_READ_ORIGIN='http://127.0.0.1:8897';
// Monero Market: the pinned market page origin, compiled in (null when not pinned). Either a loopback page origin or
// the site itself, https://xmr20.org.
export const MONERO_MARKET_ORIGIN=typeof __XMR20_MONERO_MARKET__==='string'&&(/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(__XMR20_MONERO_MARKET__)||__XMR20_MONERO_MARKET__==='https://xmr20.org')?__XMR20_MONERO_MARKET__:null;
const allowedOrigins=new Set([SITE_ORIGIN,LOCAL_ORIGIN]);
export const pageOf=url=>{try{const u=new URL(url);return u.origin+u.pathname+u.search;}catch{return null;}};
export function siteSender(sender,{jointBridge=false,nativeMarket=false,moneroMarket=false}={}){
 if(sender?.id||sender?.frameId!==0||!Number.isInteger(sender?.tab?.id)||typeof sender.documentId!=='string')throw Error('Website connection not allowed.');
 const origin=new URL(sender.url).origin;
 if((!allowedOrigins.has(origin)&&origin!==MARKET_READ_ORIGIN&&!(nativeMarket&&origin===MARKET_ORIGIN)&&!(moneroMarket&&MONERO_MARKET_ORIGIN&&origin===MONERO_MARKET_ORIGIN)&&!(jointBridge&&origin==='http://127.0.0.1:8925'))||sender.origin!==origin)throw Error('Website connection not allowed.');
 return {origin,tabId:sender.tab.id,documentId:sender.documentId,page:pageOf(sender.url)};
}
export function signInMessage(message,wallet,now=Date.now(),origin=SITE_ORIGIN){
 if(!allowedOrigins.has(origin))throw Error('Website connection not allowed.');
 if(typeof message!=='string'||message.length>1024)throw Error('Only XMR20 website sign-in is supported.');
 const lines=message.split('\n');
 if(lines.length!==7||lines[0]!=='Sign in to XMR20'||lines[1]!=='Website: '+origin||lines[2]!=='Wallet: '+wallet||!/^Nonce: [0-9a-f-]{36}$/.test(lines[3])||lines[6]!=='This signature proves wallet ownership. It does not authorize a transaction.')throw Error('Only XMR20 website sign-in is supported.');
 const issued=Date.parse(lines[4].slice(8)),expires=Date.parse(lines[5].slice(9));
 if(!lines[4].startsWith('Issued: ')||!lines[5].startsWith('Expires: ')||!Number.isFinite(issued)||!Number.isFinite(expires)||issued>now+30000||expires<=now||expires-issued!==300000||now-issued>300000)throw Error('Sign-in expired. Connect again.');
 return message;
}
export const publicAccount=a=>({id:a.id,name:a.name,solana:a.sol||null,monero:a.xmr||null,canSign:!!a.solSecret&&!a.watch});
// A native-market grant shares no Solana address and cannot be reused for
// website Solana sign-in, bridge approval, or vault-unlock signatures.
export const publicMoneroAccount=a=>({id:a.id,name:a.name,solana:null,monero:a.xmr||null,canSign:false,canSignMonero:!!a.xmrSeed&&!a.watch});
export function bridgeLaunch(input){
 if(!input||Object.keys(input).sort().join(',')!=='amountRaw,direction,mint'||!supportedMint(input.mint)||!['sol-to-xmr','xmr-to-sol'].includes(input.direction)||typeof input.amountRaw!=='string'||! /^[1-9][0-9]{0,13}$/.test(input.amountRaw)||BigInt(input.amountRaw)>50000000000000n)throw Error('Only an exact supported-token bridge request is supported.');
 return {mint:input.mint,direction:input.direction,amountRaw:input.amountRaw};
}

// A payment xmr20.org asks for (for a mint: the relay's one-time payment address). The wallet only fills in its own Send
// XMR screen with it; the person reviews and sends it there, as any other send. Accepted: an exact Monero mainnet main
// address or subaddress, an amount in piconero above 0 and at most 1 XMR, and a plain-text label of at most 80 characters
// (control and text-direction characters removed) that is shown as a description only.
export const PAY_XMR_MAX=1000000000000n;
const PAY_XMR_KEYS=['action','address','amount','channel','label','proof'];
export function payXmrLaunch(m){
 if(!m||typeof m!=='object'||Object.keys(m).some(k=>!PAY_XMR_KEYS.includes(k))||m.proof!==undefined&&typeof m.proof!=='boolean')throw Error('Malformed payment request.');
 const address=checkMoneroAddress(m.address,'mainnet');
 if(!address.valid||!['standard','subaddress'].includes(address.kind))throw Error('Only a Monero mainnet address or subaddress can be paid.');
 if(typeof m.amount!=='string'||!/^[1-9][0-9]{0,12}$/.test(m.amount)||BigInt(m.amount)>PAY_XMR_MAX)throw Error('The amount must be more than 0 and at most 1 XMR, in piconero.');
 if(m.label!==undefined&&(typeof m.label!=='string'||m.label.length>1000))throw Error('Malformed payment request.');
 const label=(m.label??'').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim();
 if([...label].length>80)throw Error('The label is longer than 80 characters.');
 return m.proof===true?{address:m.address,amount:m.amount,label,proof:true}:{address:m.address,amount:m.amount,label};
}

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

// A message xmr20.org asks the wallet to sign with its Monero main address (wallet2 "SigV2", spend key), as Feather's
// Tools > Sign/verify message makes it, e.g. to buy a Feather & Cake lot on the Monero Market. The person reads the whole
// message in the wallet's own window and signs or cancels there. Accepted: plain text of 1 to 4096 characters (as JavaScript
// counts them) with line breaks (\n) but no other control, invisible or text-direction characters, and a plain-text label of
// at most 80 characters (control and text-direction characters removed) that is shown as a description only.
const SIGN_TEXT_KEYS=['action','channel','label','message'];
// Control, format (invisible and text-direction), private-use, lone-surrogate and line/paragraph-separator characters, but \n.
const SIGN_TEXT_REFUSED=/(?!\n)[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u;
export function signXmrTextLaunch(m){
 if(!m||typeof m!=='object'||Object.keys(m).some(k=>!SIGN_TEXT_KEYS.includes(k)))throw Error('Malformed signing request.');
 if(typeof m.message!=='string'||m.message.length<1||m.message.length>4096)throw Error('The message must be plain text of 1 to 4096 characters.');
 if(SIGN_TEXT_REFUSED.test(m.message))throw Error('The message may contain line breaks but no other control or invisible characters.');
 if(m.label!==undefined&&(typeof m.label!=='string'||m.label.length>1000))throw Error('Malformed signing request.');
 const label=(m.label??'').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim();
 if([...label].length>80)throw Error('The label is longer than 80 characters.');
 return {message:m.message,label};
}

// This is a key-unlock authorization, never a generic message or transaction signer.
export function vaultUnlockMessage(message,account,origin=SITE_ORIGIN){
 const fail=()=>{throw Error('Only the exact connected wallet unlock request is supported.');};
 if(!allowedOrigins.has(origin)||typeof message!=='string'||message.length>1200)fail();
 const lines=message.split('\n');
 if(lines.length!==9||lines[0]!=='XMR20: unlock my saved Monero wallet'||lines[1]!==''||lines[2]!=='This approval unlocks Monero signing keys stored on this device. Only approve on '+origin+'. Never share this signature.'||lines[3]!==''||lines[4]!=='Wallet: '+account.solana||lines[5]!=='Monero address: '+account.monero||lines[8]!=='Version: 1')fail();
 try{const key=bs58.decode(account.solana);if(key.length!==32||bs58.encode(key)!==account.solana)fail();}catch{fail();}
 const network=lines[6].slice(9),address=checkMoneroAddress(account.monero,network);
 if(lines[6]!=='Network: '+network||!address.valid||address.kind!=='standard')fail();
 const salt=lines[7].slice(11);
 if(lines[7]!=='Backup ID: '+salt||!/^[A-Za-z0-9+/]{43}=$/.test(salt))fail();
 try{if(atob(salt).length!==32||btoa(atob(salt))!==salt)fail();}catch{fail();}
 return {message,network,address:account.monero,backupId:salt};
}
export function siteSigningRequest(message,account,now=Date.now(),origin=SITE_ORIGIN){
 if(typeof message==='string'&&message.startsWith('XMR20: unlock my saved Monero wallet'))return {kind:'vaultUnlock',...vaultUnlockMessage(message,account,origin)};
 return {kind:'signIn',message:signInMessage(message,account.solana,now,origin)};
}
