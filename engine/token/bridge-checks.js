// What this wallet signs for the bridge. The bridge's answers are compared with values fixed here and with what the person
// typed; the wallet then signs instructions it built itself. A changed or taken-over bridge server cannot get another
// transaction signed: anything that differs is refused before the approval card is shown.
import {PublicKey,SystemProgram,TransactionInstruction} from '@solana/web3.js';
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex,hexToBytes,utf8ToBytes} from '@noble/hashes/utils';
import {NEW_BRIDGE,newBridgeFaults} from './new-bridge.js';
// The live bridge (public, on Solana mainnet). One custody program, one operator and one ledger manifest serve every token, so a
// token's policy, pool, vault and receipt addresses follow from its mint. `manifest` is the SHA-256 of parameters-manifest.json.
// The new bridge keeps all of these and adds the keys in new-bridge.js.
// A bridge with another program, key or fee wallet needs a new wallet release.
export const BRIDGE={program:'94GFt4FYbrXmZkqbT4k3NtDCseuJ636soqzSzECstSrX',operator:'AUScXqdxCsM2Z7bYzpyhFv4hkebi1RPTBZ4w5iYr7mPi',
 manifest:'1b1a27dcb1c4b3d93e4b38963c0b32595e44362a86296aa9445f468a51f1841b',
 operatorFees:'AUScXqdxCsM2Z7bYzpyhFv4hkebi1RPTBZ4w5iYr7mPi',creditFees:'9vZiiEC6Gryxih4U3peuWGvAsFE4kkX3VFyjw4tgbmuS'};
export const MAX_BRIDGE_FEE=10_000_000n;// 0.01 SOL, all fees of one step together
// Shown on the approval card of a token on the new bridge.
export const NEW_BRIDGE_TRUST='Payouts need two signatures. Checked by AI only, not by an outside auditor. The project can still change it.';
const TOKEN_2022='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',TOKEN_FIRST='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',ATA_PROGRAM='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const HEX32=/^[0-9a-f]{64}$/,ATOMIC=/^(0|[1-9][0-9]{0,19})$/,pk=x=>new PublicKey(x);
const refuse=why=>{throw Error(why+' Nothing was signed.');};
const concat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
const u64=n=>{const b=new Uint8Array(8);new DataView(b.buffer).setBigUint64(0,BigInt(n),true);return b;};
const commitment=(domain,...hex)=>bytesToHex(sha256(concat(utf8ToBytes(domain),...hex)));
// Who a deposit is credited to, and where a return is paid. The bridge keeps these 32 bytes, so they are worked out here.
export const depositBinding=(ownerKey,nonce)=>commitment('XMR20-UNSHIELDED-DEPOSIT-BINDING-v1\0',hexToBytes(ownerKey),hexToBytes(nonce));
export const returnBinding=(solana,request)=>commitment('XMR20-UNSHIELDED-REDEEM-BINDING-v1\n',pk(solana).toBytes(),hexToBytes(request));
export function checkReturn({binding,destination,request},owner){
 if(destination!==owner||!HEX32.test(request||'')||returnBinding(owner,request)!==binding)throw Error('The bridge did not register this return for your Solana address. Nothing was burned.');
 return {destination,request};}
// A token's tokens lie in one vault, which both bridges share; the policy is what says who can pay them out. So the policy's address
// is worked out here: for the old bridge from its one key, for the new one from its three (any two sign).
const find=(...seeds)=>PublicKey.findProgramAddressSync(seeds,pk(BRIDGE.program))[0];
const policyOf=(mint,seed,label,count,signers)=>find(utf8ToBytes(seed),pk(mint).toBytes(),pk(BRIDGE.operator).toBytes(),sha256(concat(utf8ToBytes(label),hexToBytes(BRIDGE.manifest),Uint8Array.of(count),signers)));
const oldSigners=()=>concat(pk(BRIDGE.operator).toBytes(),new Uint8Array(64));
const newSigners=v=>concat(...[BRIDGE.operator,v.canister,v.recovery].map(k=>pk(k).toBytes()).sort((a,b)=>bytesToHex(a)<bytesToHex(b)?-1:1));
// The accounts that say which bridge holds a token: its old policy, its new policy, the mint. Read them from Solana in this order.
export function bridgeAccounts(mint,values=NEW_BRIDGE){
 if(newBridgeFaults(values,BRIDGE.operator).length)refuse('This wallet was built without the addresses of the new bridge.');
 return [policyOf(mint,'monero-operator-v1','XMR20-MONERO-OPERATOR-POLICY-V1\n',1,oldSigners()),policyOf(mint,'monero-account-v1','XMR20-MONERO-POLICY-DRAFT-V1\n',3,newSigners(values))].map(x=>x.toBase58()).concat(mint);}
// A policy's reserve; null when there is none that takes deposits (never made, or retired by the move to the new bridge).
function reserveOf(a,{version,mint,count,signers}){
 if(!a||a.owner!==BRIDGE.program)return null;const d=a.data,equal=(at,want)=>bytesToHex(d.subarray(at,at+want.length))===bytesToHex(want);
 if(version===2&&d.length===202&&d[0]===3)return null;
 if(d.length!==202||d[0]!==version||d[97]!==count||!equal(1,pk(mint).toBytes())||!equal(33,pk(BRIDGE.operator).toBytes())||!equal(65,hexToBytes(BRIDGE.manifest))||!equal(98,signers))refuse('Solana shows something unexpected for this token’s bridge.');
 return new DataView(d.buffer,d.byteOffset).getBigUint64(194,true);}
// Which bridge holds this token, decided by Solana and never by the bridge's answer. `accounts`: what Solana has at bridgeAccounts(mint),
// each {owner, data} or null. During the switch both policies exist: the one with the larger reserve holds the token (anybody can put a
// few tokens into the other one). A retired policy never holds it again.
export function bridgeHome(mint,accounts,values=NEW_BRIDGE){
 const [old,two]=bridgeAccounts(mint,values),[a,b,m]=accounts;
 const before=reserveOf(a,{version:2,mint,count:1,signers:oldSigners()}),after=reserveOf(b,{version:1,mint,count:3,signers:newSigners(values)});
 if(before===null&&after===null)refuse('This token has no bridge on Solana yet. Try again in a minute.');
 const twoSigners=before===null||(after!==null&&after>=before),programs=twoSigners?[TOKEN_2022,TOKEN_FIRST]:[TOKEN_2022];
 if(!m||!programs.includes(m.owner)||m.data.length<82||m.data[45]!==1||m.data[44]>18||(!twoSigners&&m.data[44]!==6))refuse('Solana shows something unexpected for this token.');
 const token=pk(mint),pool=find(utf8ToBytes('joint-v3-pool'),token.toBytes(),pk(BRIDGE.operator).toBytes()),policy=pk(twoSigners?two:old);
 const account=owner=>PublicKey.findProgramAddressSync([owner.toBytes(),pk(m.owner).toBytes(),token.toBytes()],pk(ATA_PROGRAM))[0];
 return {twoSigners,decimals:m.data[44],tokenProgram:pk(m.owner),mint:token,policy,pool,vault:account(pool),account,receipt:nonce=>find(utf8ToBytes('joint-v3-receipt'),policy.toBytes(),hexToBytes(nonce))};}
// Every token has six decimals on Monero. An amount in the mint's own units; it must be the same on both sides.
const finer=home=>10n**BigInt(Math.max(0,home.decimals-6)),coarser=home=>10n**BigInt(Math.max(0,6-home.decimals));
export function onSolana(home,amount){
 if(BigInt(amount)%coarser(home))throw Error((home.decimals?`This token has ${home.decimals} decimals on Solana: enter an amount with at most ${home.decimals}.`:'This token has no decimals on Solana: enter a whole number.')+' Nothing was signed.');
 const units=BigInt(amount)*finer(home)/coarser(home);if(units>=1n<<64n)refuse('This amount is too large.');return units;}
// Tag 10: amount, nonce, binding, the token's own transfer fee (the program refuses a fee that is not the mint's).
export function depositInstruction(home,{owner,ownerKey,amount,fee,nonce}){
 const c=home,me=pk(owner),key=(pubkey,isWritable=false,isSigner=false)=>({pubkey,isWritable,isSigner});
 return new TransactionInstruction({programId:pk(BRIDGE.program),data:concat(Uint8Array.of(10),u64(amount),hexToBytes(nonce),hexToBytes(depositBinding(ownerKey,nonce)),u64(fee)),
  keys:[key(me,true,true),key(c.policy,true),key(c.pool,true),key(c.mint),key(c.vault,true),key(c.tokenProgram),key(SystemProgram.programId),key(c.receipt(nonce),true),key(c.account(me),true)]});}
const plain=ix=>JSON.stringify([ix.programId,ix.keys.map(k=>[k.pubkey,k.isSigner,k.isWritable]),ix.data]);
const plainOf=ix=>plain({programId:ix.programId.toBase58(),keys:ix.keys.map(k=>({...k,pubkey:k.pubkey.toBase58()})),data:btoa(String.fromCharCode(...ix.data))});
const same=(sent,built)=>{try{return plain(sent)===plainOf(built);}catch{return false;}};
// A fee is one plain System transfer from this account; the wallet builds it and the bridge's copy must be equal.
export function feeTransfer(sent,{from,to,lamports}){
 if(lamports<=0n||lamports>MAX_BRIDGE_FEE)refuse('The bridge asked for an unusually high fee.');
 const ix=SystemProgram.transfer({fromPubkey:pk(from),toPubkey:pk(to),lamports});if(!same(sent,ix))refuse('The bridge’s fee is not the one shown.');return ix;}
// The instructions of one deposit: the custody deposit into the policy that holds the token (`home`, from bridgeHome), then the bridge
// fees shown on the approval card. `amount`, and the bridge's review, count in Monero's six decimals.
export function checkDeposit(prep,{owner,ownerKey,amount,home}){
 const r=prep?.review||{},bad=()=>refuse('The bridge sent something other than this deposit.');
 if(prep.transaction)bad();// the live bridge sends the instruction; a ready-made transaction is never signed
 if(!HEX32.test(ownerKey||'')||!HEX32.test(prep.nonce||'')||/^0+$/.test(prep.nonce)||!ATOMIC.test(amount)||!ATOMIC.test(r.fee||'')||!ATOMIC.test(r.net||''))bad();
 const after=BigInt(amount)-BigInt(r.fee);if(after<=0n||(BigInt(r.net)!==after&&!(r.refund&&BigInt(r.net)===BigInt(amount))))bad();
 // The token's own fee is the last number of the instruction, in the mint's units: what arrives after it must be what is shown.
 const units=onSolana(home,amount);let fee=null;try{fee=new DataView(Uint8Array.from(atob(prep.instruction.data),c=>c.charCodeAt(0)).buffer).getBigUint64(73,true);}catch{}
 if(fee===null||fee>=units||(units-fee)*coarser(home)/finer(home)!==after)bad();
 const deposit=depositInstruction(home,{owner,ownerKey,amount:units,fee,nonce:prep.nonce});if(!same(prep.instruction,deposit))bad();
 const shown=BigInt(r.bridgeFee?.lamports||'0'),open=[BRIDGE.creditFees,BRIDGE.operatorFees],fees=[];let total=0n;
 for(const sent of prep.feeInstructions||[]){const to=sent?.keys?.[1]?.pubkey,at=open.indexOf(to);if(at<0)refuse('The bridge’s fee goes to an unknown address.');open.splice(at,1);// each fee wallet at most once
  const lamports=ATOMIC.test(sent.lamports||'')?BigInt(sent.lamports):0n;fees.push(feeTransfer(sent,{from:owner,to,lamports}));total+=lamports;}
 if(total!==shown)refuse('The bridge’s fee is not the one shown.');if(total>MAX_BRIDGE_FEE)refuse('The bridge asked for an unusually high fee.');
 return [deposit,...fees];}
