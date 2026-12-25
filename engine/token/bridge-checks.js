// What this wallet signs for the bridge. The bridge's answers are compared with values fixed here and with what the person
// typed; the wallet then signs instructions it built itself. A changed or taken-over bridge server cannot get another
// transaction signed: anything that differs is refused before the approval card is shown.
import {PublicKey,SystemProgram,TransactionInstruction} from '@solana/web3.js';
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex,hexToBytes,utf8ToBytes} from '@noble/hashes/utils';
// The live bridge (public, on Solana mainnet). One custody program, one operator and one ledger manifest serve every token, so a
// token's policy, pool, vault and receipt addresses follow from its mint. `manifest` is the SHA-256 of parameters-manifest.json.
// A bridge with another program, operator or fee wallet needs a new wallet release.
export const BRIDGE={program:'94GFt4FYbrXmZkqbT4k3NtDCseuJ636soqzSzECstSrX',operator:'AUScXqdxCsM2Z7bYzpyhFv4hkebi1RPTBZ4w5iYr7mPi',
 manifest:'1b1a27dcb1c4b3d93e4b38963c0b32595e44362a86296aa9445f468a51f1841b',
 operatorFees:'AUScXqdxCsM2Z7bYzpyhFv4hkebi1RPTBZ4w5iYr7mPi',creditFees:'9vZiiEC6Gryxih4U3peuWGvAsFE4kkX3VFyjw4tgbmuS'};
export const MAX_BRIDGE_FEE=10_000_000n;// 0.01 SOL, all fees of one step together
const TOKEN_2022='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',ATA_PROGRAM='ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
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
function custody(mint){
 const program=pk(BRIDGE.program),operator=pk(BRIDGE.operator),token=pk(mint),find=(...seeds)=>PublicKey.findProgramAddressSync(seeds,program)[0];
 const signers=new Uint8Array(96);signers.set(operator.toBytes());
 const id=sha256(concat(utf8ToBytes('XMR20-MONERO-OPERATOR-POLICY-V1\n'),hexToBytes(BRIDGE.manifest),Uint8Array.of(1),signers));
 const policy=find(utf8ToBytes('monero-operator-v1'),token.toBytes(),operator.toBytes(),id),pool=find(utf8ToBytes('joint-v3-pool'),token.toBytes(),operator.toBytes());
 const account=owner=>PublicKey.findProgramAddressSync([owner.toBytes(),pk(TOKEN_2022).toBytes(),token.toBytes()],pk(ATA_PROGRAM))[0];
 return {program,mint:token,policy,pool,vault:account(pool),account,receipt:nonce=>find(utf8ToBytes('joint-v3-receipt'),policy.toBytes(),hexToBytes(nonce))};}
// Tag 10: amount, nonce, binding, the token's own transfer fee (the program refuses a fee that is not the mint's).
export function depositInstruction({owner,ownerKey,mint,amount,fee,nonce}){
 const c=custody(mint),me=pk(owner),key=(pubkey,isWritable=false,isSigner=false)=>({pubkey,isWritable,isSigner});
 return new TransactionInstruction({programId:c.program,data:concat(Uint8Array.of(10),u64(amount),hexToBytes(nonce),hexToBytes(depositBinding(ownerKey,nonce)),u64(fee)),
  keys:[key(me,true,true),key(c.policy,true),key(c.pool,true),key(c.mint),key(c.vault,true),key(pk(TOKEN_2022)),key(SystemProgram.programId),key(c.receipt(nonce),true),key(c.account(me),true)]});}
const plain=ix=>JSON.stringify([ix.programId,ix.keys.map(k=>[k.pubkey,k.isSigner,k.isWritable]),ix.data]);
const plainOf=ix=>plain({programId:ix.programId.toBase58(),keys:ix.keys.map(k=>({...k,pubkey:k.pubkey.toBase58()})),data:btoa(String.fromCharCode(...ix.data))});
const same=(sent,built)=>{try{return plain(sent)===plainOf(built);}catch{return false;}};
// A fee is one plain System transfer from this account; the wallet builds it and the bridge's copy must be equal.
export function feeTransfer(sent,{from,to,lamports}){
 if(lamports<=0n||lamports>MAX_BRIDGE_FEE)refuse('The bridge asked for an unusually high fee.');
 const ix=SystemProgram.transfer({fromPubkey:pk(from),toPubkey:pk(to),lamports});if(!same(sent,ix))refuse('The bridge’s fee is not the one shown.');return ix;}
// The instructions of one deposit: the custody deposit, then the bridge fees shown on the approval card.
export function checkDeposit(prep,{owner,ownerKey,mint,amount}){
 const r=prep?.review||{},bad=()=>refuse('The bridge sent something other than this deposit.');
 if(prep.transaction)bad();// the live bridge sends the instruction; a ready-made transaction is never signed
 if(!HEX32.test(ownerKey||'')||!HEX32.test(prep.nonce||'')||/^0+$/.test(prep.nonce)||!ATOMIC.test(amount)||!ATOMIC.test(r.fee||'')||!ATOMIC.test(r.net||''))bad();
 const after=BigInt(amount)-BigInt(r.fee);if(after<=0n||(BigInt(r.net)!==after&&!(r.refund&&BigInt(r.net)===BigInt(amount))))bad();
 const deposit=depositInstruction({owner,ownerKey,mint,amount,fee:r.fee,nonce:prep.nonce});if(!same(prep.instruction,deposit))bad();
 const shown=BigInt(r.bridgeFee?.lamports||'0'),open=[BRIDGE.creditFees,BRIDGE.operatorFees],fees=[];let total=0n;
 for(const sent of prep.feeInstructions||[]){const to=sent?.keys?.[1]?.pubkey,at=open.indexOf(to);if(at<0)refuse('The bridge’s fee goes to an unknown address.');open.splice(at,1);// each fee wallet at most once
  const lamports=ATOMIC.test(sent.lamports||'')?BigInt(sent.lamports):0n;fees.push(feeTransfer(sent,{from:owner,to,lamports}));total+=lamports;}
 if(total!==shown)refuse('The bridge’s fee is not the one shown.');if(total>MAX_BRIDGE_FEE)refuse('The bridge asked for an unusually high fee.');
 return [deposit,...fees];}
