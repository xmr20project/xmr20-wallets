// Writes prebuilt/mordinals-owners.bin, the Mordinals owner list the extension carries, from the XMR721 repository's owner list
// (https://github.com/xmr20project/xmr721: ownership-index/result/owners.jsonl and ownership-index/added/added.jsonl).
//   node extension/tools/make-mordinals-owners.mjs <xmr721 checkout> [--check]
// The list must hash to the pin the wallet is built with (mordinals.owners in ../build.mjs); --check compares with the file
// in prebuilt/ instead of writing it.
//
// File layout: "XMO1", the number of entries (4 bytes, little endian), then per entry, in order of its number:
//   1 byte   flags: 1 = the owner's transaction is another one than the registration, 2 = it has content,
//            4 = the owner's output index is stated
//   32       registration transaction
//   32       owner's transaction (only with flag 1)
//   32       owner's output key
//   1        view tag
//   1        number of transaction public keys (1 to 17), then 32 bytes each
//   varint   owner's output index (only with flag 4)
//   32       content hash, varint content size (only with flag 2)
import {readFile,writeFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';
import {mordinals} from '../build.mjs';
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
if(process.argv[1]===import.meta.filename){
 const repo=process.argv[2];if(!repo)throw Error('usage: node extension/tools/make-mordinals-owners.mjs <xmr721 checkout> [--check]');
 const {readOwners,ownersHash,served}=await import(pathToFileURL(resolve(repo,'reader/lib/owners.mjs')).href);
 const owners=readOwners([join(repo,'ownership-index/result/owners.jsonl'),join(repo,'ownership-index/added/added.jsonl')].join(','));
 if(ownersHash(owners)!==mordinals.owners)throw Error('This owner list is not the one the wallet is built with ('+mordinals.owners.slice(0,16)+'…)');
 // The entries as the reader's /owners gives them, with the owner's output index.
 const packed=packOwners(owners.map(o=>({...served(o),ownerOutputIndex:o.ownerOutputIndex})));
 const file=join(import.meta.dirname,'../prebuilt/mordinals-owners.bin'),sha=b=>createHash('sha256').update(b).digest('hex');
 if(process.argv.includes('--check')){const same=sha(packed)===sha(await readFile(file));console.log(same?'prebuilt/mordinals-owners.bin is this list':'prebuilt/mordinals-owners.bin differs');if(!same)process.exitCode=1;}
 else{await writeFile(file,packed);console.log(`prebuilt/mordinals-owners.bin: ${owners.length} entries, sha256 ${sha(packed)}`);}
}
