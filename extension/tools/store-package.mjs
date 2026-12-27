// Makes the Chrome Web Store upload from a built extension: run `npm run build:extension` first, then
//   npm run package:store        (or: node extension/tools/store-package.mjs [--dist <folder>] [--out <folder>])
// The zip holds every file of extension/dist with manifest.json at the top level, the files unchanged except the manifest:
//   - no "key": the store gives the item its own key and extension ID;
//   - the store name and description (STORE below);
//   - no 127.0.0.1 or localhost entries (local development servers) in host_permissions, externally_connectable and the
//     content security policy.
// Writes <out>/Mordinals-Wallet-<version>-chrome-web-store.zip and SHA256SUMS.txt (default out: extension/store/).
import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';import {deflateRawSync,crc32} from 'node:zlib';
import {createHash} from 'node:crypto';import {join,resolve} from 'node:path';
const here=import.meta.dirname,arg=n=>process.argv.includes(n)?resolve(process.argv[process.argv.indexOf(n)+1]):null;
const dist=arg('--dist')||join(here,'../dist'),out=arg('--out')||join(here,'../store');
export const STORE={name:'Mordinals Wallet',description:'Monero and Solana wallet for Mordinals and XMR20 tokens. Keys stay encrypted on this device.'};
const local=s=>/127\.0\.0\.1|localhost/.test(s);

export function storeManifest(m){
 const s=structuredClone(m);delete s.key;Object.assign(s,STORE);
 if(s.description.length>132)throw Error('The store description is limited to 132 characters');
 s.host_permissions=(s.host_permissions||[]).filter(h=>!local(h));
 if(s.externally_connectable?.matches)s.externally_connectable.matches=s.externally_connectable.matches.filter(h=>!local(h));
 const csp=s.content_security_policy?.extension_pages;
 if(csp)s.content_security_policy.extension_pages=csp.split(';').map(d=>d.trim().split(/\s+/).filter(x=>!local(x)).join(' ')).join('; ');
 if(local(JSON.stringify(s)))throw Error('The store manifest still names a local address');
 return s;
}

async function list(dir,prefix=''){const files=[];for(const e of await readdir(join(dir,prefix),{withFileTypes:true})){const name=prefix?prefix+'/'+e.name:e.name;
 if(e.name==='.DS_Store')continue;if(e.isDirectory())files.push(...await list(dir,name));else files.push(name);}return files.sort();}

// A plain zip (deflate, fixed timestamp), so the same files always give the same zip.
function zip(entries){
 const local=[],central=[];let offset=0;const time=0,date=(2026-1980)<<9|1<<5|1;
 for(const [name,data] of entries){
  const n=Buffer.from(name),packed=deflateRawSync(data,{level:9}),crc=crc32(data);
  const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(0x0800,6);h.writeUInt16LE(8,8);h.writeUInt16LE(time,10);h.writeUInt16LE(date,12);
  h.writeUInt32LE(crc,14);h.writeUInt32LE(packed.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(n.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x0800,8);c.writeUInt16LE(8,10);c.writeUInt16LE(time,12);c.writeUInt16LE(date,14);
  c.writeUInt32LE(crc,16);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(h,n,packed);central.push(c,n);offset+=30+n.length+packed.length;}
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
 end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,cd,end]);
}

export async function storePackage({from=dist,to=out}={}){
 const manifest=storeManifest(JSON.parse(await readFile(join(from,'manifest.json'),'utf8')));
 const entries=[];for(const f of await list(from))entries.push([f,f==='manifest.json'?Buffer.from(JSON.stringify(manifest,null,2)+'\n'):await readFile(join(from,f))]);
 const file=`Mordinals-Wallet-${manifest.version}-chrome-web-store.zip`,bytes=zip(entries),sha=createHash('sha256').update(bytes).digest('hex');
 await mkdir(to,{recursive:true});await writeFile(join(to,file),bytes);await writeFile(join(to,'SHA256SUMS.txt'),`${sha}  ${file}\n`);
 return {zip:join(to,file),files:entries.length,bytes:bytes.length,sha256:sha};
}
if(process.argv[1]===import.meta.filename){const r=await storePackage();console.log(`${r.zip}: ${r.files} files, ${r.bytes} bytes, sha256 ${r.sha256}`);}
