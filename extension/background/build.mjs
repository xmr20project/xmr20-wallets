// Builds background.js, sync-runner.js, runner-host.js and market-runner.html into extension/background/dist/ and checks each file
// against the released hashes. background.js is not byte-identical to the released file: the receive fields of the
// session snapshot (src/session.js) change the minifier's character frequencies, so two short local names (b, w) are
// swapped throughout. SOURCE_BUILD holds the hash this source gives.
//   npm ci --prefix extension/background
//   npm ci --prefix extension/background/engine/bridge-sdk
//   npm ci --prefix extension/background/engine/native-market
//   node extension/background/build.mjs [--out DIR] [--modules GROUP=NODE_MODULES_DIR ...]
// GROUP is background, bridge-sdk or native-market; by default each resolves packages from its own node_modules.
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join,resolve,dirname,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
const here=import.meta.dirname,BG=here;
const GROUPS={background:BG,'bridge-sdk':join(BG,'engine/bridge-sdk'),'native-market':join(BG,'engine/native-market')};
export const RELEASED={
 'background.js':'32c27defedbf6a1558720a99a403d08d4efca742d8b399f6346249d3d609ffca',
 'sync-runner.js':'733d9acbb2698a6995867150ce5b4b392f70a818ac2f425daa37d18751c8ba9e',
 'runner-host.js':'1e4422c100b7fe86255b0977969861893d34aeaf224872a79a81e87262bb0b98',
 'market-runner.html':'6621f5becc98f2e21538916896c48686da64206798d2aef26373fa8a577aec0b'};
export const SOURCE_BUILD={...RELEASED,'background.js':'ae02071c31115c7ad7ab5460ee10ed6341fe054ce8cbbb565e8a2dcc3e4bf459'};
export const define={__XMR20_NATIVE_COIN_SWAPS__:'true',__XMR20_OPERATOR_NATIVE__:'true',__XMR20_NATIVE_MARKET__:'true',__XMR20_NATIVE_SPEND_PROTECTION__:'true',__XMR20_FAST_SEND__:'true',
 __XMR20_UNIVERSAL_LINK__:'true',__XMR20_JOINT_PREVIEW__:'false',__XMR20_JOINT_MAINNET_REVIEW__:'true',__XMR20_JOINT_TRANSFERABLE_REVIEW__:'true',__XMR20_JOINT_PRIVATE_TEST__:'true',__XMR20_JOINT_WALLET_TEST__:'true',
 __XMR20_MONERO_MARKET__:JSON.stringify('https://xmr20.org'),__XMR20_MONERO_MARKET_API__:JSON.stringify('https://api.xmr20.org/market'),
 __XMR20_MONERO_MARKET_ASSET__:JSON.stringify('3cacb211956f6de017c01ff1e67176c4cd14ceca1b956a7fa59101c7408f480f'),
 __XMR20_MONERO_MARKET_NODE__:JSON.stringify('https://api.xmr20.org/api/private-node'),__XMR20_MONERO_MARKET_PARAMS__:JSON.stringify('https://api.xmr20.org/api/private-bridge')};
export const runnerDefine={__XMR20_PRIVATE_ENDPOINT__:JSON.stringify('https://api.xmr20.org/api/private-bridge'),__XMR20_PRIVATE_NODE__:JSON.stringify('https://api.xmr20.org/api/private-node')};
const sha=b=>createHash('sha256').update(b).digest('hex');
// Bare imports of a group's sources resolve from that group's node_modules (or the folder given with --modules).
function packages(modules){
 const owner=file=>file.startsWith(GROUPS['bridge-sdk']+sep)?'bridge-sdk':file.startsWith(GROUPS['native-market']+sep)||file.startsWith(join(BG,'engine/xmr20')+sep)||file.startsWith(join(BG,'engine/website')+sep)?'native-market':'background';
 return {name:'group-packages',setup(b){b.onResolve({filter:/^[^./]/},async a=>{
  if(a.pluginData?.group||!a.importer.startsWith(BG+sep)||a.importer.includes(sep+'node_modules'+sep))return undefined;
  const g=owner(a.importer);if(!modules[g])return undefined;
  return b.resolve(a.path,{kind:a.kind,resolveDir:dirname(modules[g]),importer:a.importer,pluginData:{group:g}});});}};
}
export async function buildBackground({out=join(here,'dist'),modules={}}={}){
 const {build}=createRequire(join(here,'../dependency-sets/main/package.json'))('esbuild');
 const common={bundle:true,format:'esm',platform:'browser',target:'chrome120',minify:true,write:false,logLevel:'warning'};
 const files={};
 files['background.js']=(await build({...common,inject:[join(BG,'src/polyfill.js')],define,plugins:[packages(modules)],entryPoints:[join(BG,'src/background.js')],outfile:join(out,'background.js')})).outputFiles[0].contents;
 files['sync-runner.js']=(await build({...common,define:runnerDefine,entryPoints:[join(BG,'runner/sync-runner.js')],outfile:join(out,'sync-runner.js')})).outputFiles[0].contents;
 files['runner-host.js']=await readFile(join(BG,'runner/runner-host.js'));
 files['market-runner.html']=await readFile(join(BG,'runner/market-runner.html'));
 await mkdir(out,{recursive:true});const result={};
 for(const [n,b] of Object.entries(files)){await writeFile(join(out,n),b);result[n]={sha256:sha(b),released:sha(b)===RELEASED[n],expected:sha(b)===SOURCE_BUILD[n]};}
 return result;
}
if(process.argv[1]===import.meta.filename){
 const {values}=parseArgs({options:{out:{type:'string'},modules:{type:'string',multiple:true}}});
 const modules=Object.fromEntries((values.modules??[]).map(m=>{const i=m.indexOf('=');const g=m.slice(0,i);if(!GROUPS[g])throw Error('unknown group '+g);return [g,resolve(m.slice(i+1))];}));
 const result=await buildBackground({out:values.out?resolve(values.out):undefined,modules});
 console.log(JSON.stringify(result,null,1));
 const differ=Object.keys(result).filter(n=>!result[n].expected);if(differ.length){console.error('Unexpected build of: '+differ.join(', '));process.exitCode=1;}
}
