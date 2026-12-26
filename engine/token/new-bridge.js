// The new bridge: every payout and every credit needs two signatures, the bridge's and an ICP canister's.
//
// NOT TO BE PUBLISHED WITH EMPTY VALUES. The two keys below are made when the new bridge is set up. Until all four values are
// filled in, every build of the wallet stops (engine/build.mjs) and an unbuilt copy refuses to bridge.
//
// Together with the bridge's own key, the program, the manifest and the fee wallets in bridge-checks.js (all unchanged), they fix the
// one policy address of each token on the new bridge: two signatures out of the three keys bridge, canister and recovery.
import {ed25519} from '@noble/curves/ed25519';
import {PublicKey} from '@solana/web3.js';
export const NEW_BRIDGE=Object.freeze({
 canister:'7Wk1Xv5TPWFiWupmkMoNMCc8h5TdHDykpY3jpBGTKjG3',   // base58: the canister's Solana key, which signs payouts (canister method public_key)
 recovery:'9Xydtpp64KT8ZjCKBtzHh8UyRpSArMp5Rom7vPqGYDcD',   // base58: the recovery key, the third of the three
 creditsFrom:3836900,// Monero block from which a credit needs both signatures
 creditKey:'d195a4821665865f56242ff88e081a63d51ce4903d99736028af6051353f1c46',  // hex: the canister's other key, which signs credits (canister method credit_key)
});
const base58Key=v=>{try{return typeof v==='string'&&new PublicKey(v).toBase58()===v&&usable(new PublicKey(v).toBytes());}catch{return false;}};
const usable=bytes=>{try{const p=ed25519.ExtendedPoint.fromHex(bytes);return !p.equals(ed25519.ExtendedPoint.ZERO)&&p.isTorsionFree();}catch{return false;}};
// What is missing or wrong, by name; empty when the values can be used. `bridge`: the bridge's own key.
export function newBridgeFaults(v,bridge){
 const faults=[];
 for(const k of ['canister','recovery'])if(!base58Key(v?.[k]))faults.push(k);
 if(!Number.isSafeInteger(v?.creditsFrom)||v.creditsFrom<3835656)faults.push('creditsFrom');
 if(typeof v?.creditKey!=='string'||!/^[0-9a-f]{64}$/.test(v.creditKey)||!usable(v.creditKey))faults.push('creditKey');
 if(!faults.length){const hex=k=>Array.from(new PublicKey(k).toBytes(),x=>x.toString(16).padStart(2,'0')).join('');
  if(new Set([hex(bridge),hex(v.canister),hex(v.recovery),v.creditKey]).size!==4)faults.push('four different keys');}
 return faults;}
// As the token engine names its built-in rule (XMR20_COSIGNED_CREDITS_MAINNET): the engine and this file must say the same.
export const creditRule=v=>v.creditsFrom+':'+v.creditKey;
