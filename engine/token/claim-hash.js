// The hash a migration claim is signed over, computed in the wallet from the claim itself. The bridge sends its own copy; the
// wallet never signs that one. A claim is signed with the account's Monero spend key and with the formula of Monero's message
// signatures, so a hash taken from outside could stand for any text or token move of this Monero address.
//   sha256("XMR20-INDEPENDENT-OWNERSHIP-OFFLINE-LAB-1" 0x00 "authorization" 0x00 canonical JSON of the claim, keys sorted)
// Monero's message signatures, "sign to move" and address certificates sign keccak-256 hashes of other prefixes. The prefix above is
// part of the bridge's rules (its name is historical): changing it would make every claim invalid.
import {sha256} from '@noble/hashes/sha256';
import {bytesToHex,utf8ToBytes} from '@noble/hashes/utils';
export const CLAIM_PROFILE='XMR20-INDEPENDENT-OWNERSHIP-OFFLINE-LAB-1';
const FIELDS=['amount','claim','kind','manifest','owner','profile'],HEX32=/^[0-9a-f]{64}$/;
export function claimHash(body){
 const ok=body&&typeof body==='object'&&Object.keys(body).sort().join()===FIELDS.join()&&FIELDS.every(k=>typeof body[k]==='string')&&body.profile===CLAIM_PROFILE&&body.kind==='MIGRATE'
  &&HEX32.test(body.claim)&&HEX32.test(body.manifest)&&/^[1-9][0-9]{0,19}$/.test(body.amount)&&/^xmr20t1[0-9a-z]{20,300}$/.test(body.owner);
 if(!ok)throw Error('Invalid claim: this is not a migration claim. Nothing was signed.');
 return bytesToHex(sha256(utf8ToBytes(CLAIM_PROFILE+'\0authorization\0{'+FIELDS.map(k=>JSON.stringify(k)+':'+JSON.stringify(body[k])).join(',')+'}')));
}
