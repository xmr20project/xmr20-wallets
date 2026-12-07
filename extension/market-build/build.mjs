// Builds the Monero Market window and background runner (market-wallet.js, market-runner.js) from extension/src and checks them
// against prebuilt/.
//   npm run build:market        (from the repository folder: installs this folder's packages, then runs this file)
// The bridge SDK (engine/shared/bridge-sdk/) takes @solana/web3.js and its libraries from this folder's own install, pinned in
// package-lock.json; everything else comes from the repository's install. The released bundles carry both copies, so a build
// from one install differs from them.
import {readFile,mkdir} from 'node:fs/promises';import {createHash} from 'node:crypto';import {join,resolve} from 'node:path';import {createRequire} from 'node:module';
import {marketDefine} from '../../engine/build.mjs';
import {plainInteropPlugin} from '../../engine/shared/build-tools/commonjs-interop.mjs';
const here=import.meta.dirname,extension=resolve(here,'..'),engine=resolve(here,'../../engine'),out=join(here,'dist');
const require=createRequire(join(extension,'package.json')),sha=b=>createHash('sha256').update(b).digest('hex');
// The extension's build flags the market bundles are built with, and the token list for names.
export const define={__XMR20_NATIVE_COIN_SWAPS__:'true',__XMR20_OPERATOR_NATIVE__:'true',__XMR20_NATIVE_MARKET__:'true',__XMR20_NATIVE_SPEND_PROTECTION__:'true',__XMR20_FAST_SEND__:'true',
 __XMR20_UNIVERSAL_LINK__:'true',__XMR20_JOINT_PREVIEW__:'false',__XMR20_JOINT_MAINNET_REVIEW__:'true',__XMR20_JOINT_TRANSFERABLE_REVIEW__:'true',__XMR20_JOINT_PRIVATE_TEST__:'true',__XMR20_JOINT_WALLET_TEST__:'true',
 ...marketDefine,__XMR20_MONERO_MARKET_TOKENS__:JSON.stringify('https://api.xmr20.org/api/private-bridge')};
const bridgeSdk=join(engine,'shared/bridge-sdk')+'/',solanaModules=join(here,'node_modules');
const solanaPlugin={name:'bridge-sdk-solana',setup(build){
 build.onResolve({filter:/^[^./]/},args=>{if(args.pluginData==='bridge-sdk-solana'||!args.importer.startsWith(bridgeSdk))return undefined;
  return build.resolve(args.path,{kind:args.kind,resolveDir:solanaModules,pluginData:'bridge-sdk-solana'});});}};
export const BUNDLES=['market-wallet.js','market-runner.js'];
export async function buildMarket({dir=out}={}){
 await mkdir(dir,{recursive:true});const result={};
 for(const f of BUNDLES){
  await require('esbuild').build({bundle:true,format:'esm',platform:'browser',target:'chrome120',minify:true,inject:[join(engine,'shared/polyfill.js')],define,
   plugins:[plainInteropPlugin(/polyfill\.js$/),solanaPlugin],entryPoints:[join(extension,'src',f)],outfile:join(dir,f),logLevel:'warning'});
  const built=sha(await readFile(join(dir,f))),prebuilt=sha(await readFile(join(extension,'prebuilt',f)));result[f]={sha256:built,sameAsPrebuilt:built===prebuilt};}
 return result;
}
if(process.argv[1]===import.meta.filename){const r=await buildMarket();
 for(const [f,v] of Object.entries(r))console.log(`${f} ${v.sha256.slice(0,16)}… ${v.sameAsPrebuilt?'same as prebuilt/':'DIFFERS from prebuilt/'}`);
 if(Object.values(r).some(v=>!v.sameAsPrebuilt))process.exitCode=1;}
