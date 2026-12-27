// Builds the engine's browser files into engine/dist/. The extension, the website wallet and the CLI all copy their engine
// files from here, so all three run the same bytes.
//   node engine/build.mjs            (or: npm run build:engine, from the repository folder)
// dist/ gets:
//   private-holder.worker.js, private-claim.worker.js   built from engine/token/ (the token engine's two workers)
//   holder.wasm, parameters-manifest.json                the holder engine and its mainnet parameter manifest
//   native.worker.js and its three helpers, keys.worker.js   the Monero worker, copied from engine/monero/runtime/
//   monero-0.11.16.js, monero-full-0.11.16.js             the Monero library (npm package monero-ts 0.11.16)
// It then compares every file with the one installed in XMR20 Wallet 0.1.179 and writes dist/HASHES.json.
import {readFile,writeFile,mkdir,copyFile,rm} from 'node:fs/promises';import {createHash} from 'node:crypto';import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
import {plainInteropPlugin} from './shared/build-tools/commonjs-interop.mjs';
import {NEW_BRIDGE,newBridgeFaults,creditRule} from './token/new-bridge.js';import {BRIDGE} from './token/bridge-checks.js';
const here=import.meta.dirname,dist=join(here,'dist'),require=createRequire(join(here,'package.json'));
const sha=b=>createHash('sha256').update(b).digest('hex');
// The files installed in XMR20 Wallet 0.1.179 (extension folder vendor/).
//   holder.wasm               the engine xmr20-holder-wasm 0.0.7-address-moves with fast start, sign to trade and open tokens, built
//                             with the mainnet start blocks 3,796,100 (market), 3,797,288 (address moves), 3,797,400 (trades),
//                             3,812,510 (open tokens) and 3,835,656 (payment tie); the version string stays 0.0.7 so saved scan progress resumes. The build
//                             machine's home folder in its panic-message paths is a placeholder (holder-wasm/README.md).
//                             Since 0.1.182 also 3,836,755 (bridge credits need two signatures; 0.1.181: 3,836,900, 0.1.179 and 0.1.180: 3,837,300).
//                             Since 0.1.175 a token id that is not a field element is a malformed record (core/src/lib.rs).
//   private-holder.worker.js  the token worker: market operations, open tokens, the batched block download and the Mordinal coin
//                             guard (token/mordinal-coin-guard.js ahead of the bundle).
//   native.worker.js          the Monero worker (monero/runtime/): signText, transaction keys with prepared sends, longer scan
//                             passes once a sync is under way, account-0 balances and a fresh receive subaddress.
//   native-carrier-guard.js   the coin guard, which also reads XMR721 burn claims.
export const INSTALLED={
 'private-holder.worker.js':'2747ddae040d61afec414a8cb968bc42fe141b37c0c53f018075b7fa9280fd8d',
 'private-claim.worker.js':'f076c7f266dcf33233701381fa1eb9c07c41e20c9ea8981f7b524ed58241ff67',
 'holder.wasm':'686ee7553e0006d4cf2dd36f454257202aae6ab5fb08fa0555c1d7f2c0b816d9',
 'parameters-manifest.json':'1b1a27dcb1c4b3d93e4b38963c0b32595e44362a86296aa9445f468a51f1841b',
 'native.worker.js':'e461107159ab9843551a2152b48b0b0611cc6fee0bf6bc03734fbca4d4f4f936',
 'native-carrier-guard.js':'230bb32be62d0447a2fbd851661399bdd89adaa01f6b068deab347802f40ddc9',
 'market-ordinary-guard.js':'64102da38aaf61f9b8a8a61490f79d4ef60d9e2f89ab70a1beb8df58013a033e',
 'native-carrier-transaction.js':'de9b9e92118d5abb66cc1d893364d3fcab4dbb9d7ab5220088cc100e6991d2b3',
 'keys.worker.js':'2caf4ffb60863f01109c8340e5217d00a921c992b74db357507f11274c8aca63',
 'monero-0.11.16.js':'f54e18d60fd582ad4b65d1d17c88a8300e0b3d4f556d43fe23adff67a491a5a2',
 'monero-full-0.11.16.js':'2e53c27e4518c5e59ae9f6378550cd00c68bb0221d8ee751bd0a12cc39263c3e',
 'LICENSE.txt':'1ff271e3025cb8284c3ae3091ba19ee1dd1610cd984fddb98b582776de960127',
 'monero.worker.js.LICENSE.txt':'b56b6cbccbd5a0370d840ea4000f0267499febfdf00897d50e948aceb71d5d87'};
// The worker build settings of the 0.1.112–0.1.169 release recipe (the extension builds its Mordinals worker with them too).
export const workerOptions={bundle:true,format:'iife',platform:'browser',target:'chrome120',minify:true,logLevel:'warning'};
// Monero Market (31 Oct 2026; experimental): the market page and order book the wallets talk to, the XMR20 asset on Monero, and the
// node and parameter routes, as the 0.1.126–0.1.144 extension and xmr20.org wallet builds set them.
export const marketDefine={__XMR20_MONERO_MARKET__:JSON.stringify('https://xmr20.org'),__XMR20_MONERO_MARKET_API__:JSON.stringify('https://api.xmr20.org/market'),
 __XMR20_MONERO_MARKET_ASSET__:JSON.stringify('3cacb211956f6de017c01ff1e67176c4cd14ceca1b956a7fa59101c7408f480f'),__XMR20_MONERO_MARKET_NODE__:JSON.stringify('https://api.xmr20.org/api/private-node'),
 __XMR20_MONERO_MARKET_PARAMS__:JSON.stringify('https://api.xmr20.org/api/private-bridge')};
export async function holderDefine(){const manifest=await readFile(join(here,'token/parameters-manifest.json'));
 return {__PARAMS_MANIFEST_SHA256__:JSON.stringify(sha(manifest)),__XMR20_MAINNET_PILOT__:'true',__XMR20_SCAN_LOOKAHEAD__:'12',...marketDefine};}
// No wallet is built without the new bridge's values (token/new-bridge.js), or with an engine that was built with another rule for
// credits with two signatures. The extension, the website wallet and the CLI all build through here.
export async function requireNewBridge(values=NEW_BRIDGE,wasm=null){
 const faults=newBridgeFaults(values,BRIDGE.operator);
 if(faults.length)throw Error('The new bridge\'s values are missing or wrong in engine/token/new-bridge.js: '+faults.join(', ')+'. This wallet must not be built or published before they exist.');
 const {instance:{exports:x}}=await WebAssembly.instantiate(wasm??await readFile(join(here,'holder-wasm/holder.wasm')),{env:{xmr20_random:()=>1}});x.xmr20_init();
 const q=new TextEncoder().encode('{"op":"version"}'),p=x.xmr20_alloc(q.length);new Uint8Array(x.memory.buffer,p,q.length).set(q);const n=x.xmr20_call(p,q.length);
 const says=JSON.parse(new TextDecoder().decode(new Uint8Array(x.memory.buffer,x.xmr20_out_ptr(),n))).result?.cosignedCredits??'no rule';
 if(says!==creditRule(values))throw Error(`holder.wasm was built with ${says==='no rule'?says:'the rule '+says} for credits with two signatures; engine/token/new-bridge.js says ${creditRule(values)}. Build it with XMR20_COSIGNED_CREDITS_MAINNET set to that (holder-wasm/README.md).`);
}
export async function buildEngine({out=dist,quiet=false}={}){
 await requireNewBridge();
 const {build}=require('esbuild');
 await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
 await build({...workerOptions,entryPoints:[join(here,'token/private-holder.worker.js')],outfile:join(out,'private-holder.worker.js'),define:await holderDefine(),
  plugins:[plainInteropPlugin(/private-holder\.worker\.js$/)],banner:{js:(await readFile(join(here,'token/mordinal-coin-guard.js'),'utf8')).replace(/\n$/,'')}});
 await build({...workerOptions,entryPoints:[join(here,'token/private-claim.worker.js')],outfile:join(out,'private-claim.worker.js')});
 await copyFile(join(here,'holder-wasm/holder.wasm'),join(out,'holder.wasm'));
 await copyFile(join(here,'token/parameters-manifest.json'),join(out,'parameters-manifest.json'));
 for(const f of ['native.worker.js','native-carrier-guard.js','market-ordinary-guard.js','native-carrier-transaction.js','keys.worker.js','LICENSE.txt','monero.worker.js.LICENSE.txt'])
  await copyFile(join(here,'monero/runtime',f),join(out,f));
 const monero=dirname(require.resolve('monero-ts/package.json'));
 await copyFile(join(monero,'dist/monero.js'),join(out,'monero-0.11.16.js'));
 await copyFile(join(monero,'dist/monero.worker.js'),join(out,'monero-full-0.11.16.js'));
 const files={},differs=[];
 for(const f of Object.keys(INSTALLED)){files[f]=sha(await readFile(join(out,f)));if(files[f]!==INSTALLED[f])differs.push(f);}
 await writeFile(join(out,'HASHES.json'),JSON.stringify({sameAsInstalled:differs.length===0,differs,files},null,1)+'\n');
 if(!quiet)console.log(differs.length?`Engine built in ${out}. These files differ from XMR20 Wallet 0.1.179: ${differs.join(', ')}`:`Engine built in ${out}. All ${Object.keys(files).length} files match XMR20 Wallet 0.1.179 byte for byte.`);
 return {files,differs};
}
if(process.argv[1]===import.meta.filename)await buildEngine();
