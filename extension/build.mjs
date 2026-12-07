// Builds the Chrome extension into extension/dist/ (load that folder in chrome://extensions → Load unpacked) and compares
// every file with the released XMR20 Wallet (release.json).
//   npm run setup:extension     install the npm packages (once)
//   npm run build:extension     (or: node extension/build.mjs [--out <folder>])
//
// Built from source:
//   app.js, sol-xmr.js       src/ with engine/token, engine/shared and src/mordinals
//   style.css                the stylesheets listed in STYLES, ADDED_STYLES and SCREEN_STYLES
//   background.js, sync-runner.js, runner-host.js, market-runner.html    background/ (background/build.mjs)
//   vendor/                  the engine files (engine/build.mjs) and the Mordinals worker
//   manifest.json            manifest.json
// Everything else (pages, icons, the market and private-balance bundles) is copied from prebuilt/.
//
// npm packages come from four dependency sets (dependency-sets/<name>). Code under a folder of DEPENDENCY_SETS takes its
// packages from that set, all other code from "main". The sets pin different nested copies of @solana/web3.js and its
// dependencies and the release bundles one copy per set, so a single merged tree gives a different app.js.
import {readFile,writeFile,mkdir,cp,rm,readdir,copyFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
import {join,resolve,relative,dirname} from 'node:path';import {createRequire} from 'node:module';
import {operatorConfigurationPlugin} from '../engine/shared/build-tools/operator-configuration.mjs';
import {buildEngine,workerOptions} from '../engine/build.mjs';
import {buildBackground} from './background/build.mjs';
const here=import.meta.dirname,repo=resolve(here,'..'),engineDir=join(repo,'engine');
const sha=b=>createHash('sha256').update(b).digest('hex');

export const DEPENDENCY_SETS={'bridge-sdk':'engine/shared/bridge-sdk','native-market':'engine/shared/native-market','mordinals-rules':'extension/src/mordinals/rules'};
const deps=Object.fromEntries(['main',...Object.keys(DEPENDENCY_SETS)].map(n=>[n,join(here,'dependency-sets',n,'node_modules')]));
const esbuild=()=>createRequire(join(deps.main,'esbuild/package.json'))('esbuild');
// A package imported by project code resolves in the node_modules of the importer's dependency set.
const setOf=file=>{const rel=relative(repo,file);for(const [n,d] of Object.entries(DEPENDENCY_SETS))if(rel.startsWith(d+'/'))return n;return 'main';};
const dependencySets={name:'dependency-sets',setup(b){b.onResolve({filter:/^[@a-z]/},async a=>{
 if(a.pluginData?.set||!a.importer||a.importer.includes('/node_modules/'))return;
 const r=await b.resolve(a.path,{kind:a.kind,resolveDir:dirname(deps[setOf(a.importer)]),importer:a.importer,pluginData:{set:true}});
 return r.errors.length?{errors:r.errors}:r;});}};

// Mordinals settings: the XMR721 reader, the network, the ledger's domain, the market fee address and the SHA-256 of the
// Mordinals owner list. The screens refuse a reader that serves anything else.
export const mordinals={endpoint:'https://api.xmr20.org/xmr721',network:'mainnet',domain:'ec7f7d26dba6725124df69417d43335c52e34557fc61c1d8d6b4736370e6ba1d',
 feeAddress:'45J4QMTbVoi61ZQoUzLVh7VkvjuRbqaaHW1AophY1Jbi9KzTzk8qoh43fT6JWYvkk6j6X1Stog7Xb9ZabzBrMr7tGzANudW',owners:'e71d340d84538c229f9e190d221271873cde6b1daab8366d9b282ff016e639ee'};
// Release build flags: operator-native bridge on, the private bridge at api.xmr20.org with lazy registration and the XMR20
// bridge mint, and the Mordinals settings.
export const define={__XMR20_NATIVE_COIN_SWAPS__:'true',__XMR20_OPERATOR_NATIVE__:'true',__XMR20_NATIVE_MARKET__:'true',__XMR20_NATIVE_SPEND_PROTECTION__:'true',__XMR20_FAST_SEND__:'true',
 __XMR20_UNIVERSAL_LINK__:'true',__XMR20_JOINT_PREVIEW__:'false',__XMR20_JOINT_MAINNET_REVIEW__:'true',__XMR20_JOINT_TRANSFERABLE_REVIEW__:'true',__XMR20_JOINT_PRIVATE_TEST__:'true',__XMR20_JOINT_WALLET_TEST__:'true',
 __XMR20_PRIVATE_FORMAT_TEST__:'true',__XMR20_PRIVATE_ENDPOINT__:JSON.stringify('https://api.xmr20.org/api/private-bridge'),__XMR20_PRIVATE_NODE__:JSON.stringify('https://api.xmr20.org/api/private-node'),
 __XMR20_PRIVATE_LAZY_REGISTER__:'true',__XMR20_PRIVATE_BRIDGE_MINT__:JSON.stringify('Cy5TzDyJ4mo6MBAbpwUcAgdfNiXYKrYUPrvhPGVU6XMR'),
 __MORDINALS__:JSON.stringify(mordinals)};
export const appOptions={bundle:true,format:'esm',platform:'browser',target:'chrome120',minify:true,inject:[join(engineDir,'shared/polyfill.js')],define,
 entryPoints:[join(here,'src/app.js')],plugins:[dependencySets,operatorConfigurationPlugin(true)],logLevel:'warning'};
// sol-xmr.js: SOL → XMR and wXMR → XMR, loaded by app.js only when a swap needs it.
export const solXmrOptions={bundle:true,format:'esm',platform:'browser',target:['chrome120'],minify:true,legalComments:'none',
 entryPoints:[join(here,'src/sol-xmr.js')],nodePaths:[deps.main],define:{'process.env.NODE_ENV':'"production"',global:'globalThis'},logLevel:'warning'};

// style.css: the base sheets, the private-transfer, Mordinals and wXMR sheets, the dialog sheets generated from all of
// them (tools/dialog-styles.mjs), then the sheets of the later screens, each after a blank line.
export const STYLES=[join(engineDir,'shared/extension-style.css'),join(engineDir,'token/private-format.css')];
export const ADDED_STYLES=[join(here,'private-balance/private.css'),join(here,'src/mordinals/mordinals.css'),join(here,'src/wxmr-screens.css')];
export const SCREEN_STYLES=['home','controls','collectibles','refresh','collectible-page','swap','list-page','receive','send-page','sol-xmr'].map(n=>join(here,'src/styles',n+'.css'));
export async function buildStyle(outfile){
 const read=f=>readFile(f,'utf8'),postcss=createRequire(join(deps.main,'postcss/package.json'))('postcss');
 const {dialogStyles}=await import('./tools/dialog-styles.mjs');
 let css=(await Promise.all(STYLES.map(read))).join('');for(const f of ADDED_STYLES)css+='\n'+await read(f);
 css=css.replace(/\s*$/,'\n')+(await dialogStyles([css],postcss)).css;
 for(const f of SCREEN_STYLES)css=css.replace(/\n*$/,'\n')+'\n'+await read(f);
 await writeFile(outfile,css);}

async function hashes(directory,prefix=''){const out={};for(const e of await readdir(join(directory,prefix),{withFileTypes:true})){const name=join(prefix,e.name);
 if(e.isDirectory())Object.assign(out,await hashes(directory,name));else out[name]=sha(await readFile(join(directory,name)));}return out;}

export async function buildExtension({out=join(here,'dist'),quiet=false}={}){
 await rm(out,{recursive:true,force:true});await cp(join(here,'prebuilt'),out,{recursive:true});
 await copyFile(join(here,'manifest.json'),join(out,'manifest.json'));
 await esbuild().build({...appOptions,outfile:join(out,'app.js')});
 await esbuild().build({...solXmrOptions,outfile:join(out,'sol-xmr.js')});
 await buildStyle(join(out,'style.css'));
 await buildBackground({out});
 const tmp=join(out,'.engine-tmp'),engine=await buildEngine({out:tmp,quiet:true});await mkdir(join(out,'vendor'),{recursive:true});
 for(const f of Object.keys(engine.files))await copyFile(join(tmp,f),join(out,'vendor',f));await rm(tmp,{recursive:true,force:true});
 await esbuild().build({...workerOptions,plugins:[dependencySets],entryPoints:[join(here,'src/mordinals/mordinals.worker.js')],outfile:join(out,'vendor/mordinals.worker.js')});
 await copyFile(join(engineDir,'holder-wasm/mordinals.wasm'),join(out,'vendor/mordinals.wasm'));
 // Compare with the release. A few files are the same code as released but not the same bytes (README.md, "Reproducing
 // the release"); their source-build hashes are pinned in release.json. Anything else that differs fails the build.
 const release=JSON.parse(await readFile(join(here,'release.json'),'utf8')),files=await hashes(out);
 const same=[],sameCode=[],differs=[];
 for(const name of new Set([...Object.keys(release.files),...Object.keys(files)])){
  if(files[name]===release.files[name])same.push(name);else if(files[name]&&files[name]===release.sourceBuild[name])sameCode.push(name);else differs.push(name);}
 if(!quiet){
  console.log(`XMR20 Wallet ${release.version} built in ${out}: ${same.length} of ${Object.keys(release.files).length} files identical to the release.`);
  if(sameCode.length)console.log(`Same code as released, not the same bytes (README.md): ${sameCode.join(', ')}.`);
  if(differs.length)console.error(`Unexpected: ${differs.join(', ')}.`);}
 if(differs.length)process.exitCode=1;
 return {version:release.version,files,same,sameCode,differs};
}
if(process.argv[1]===import.meta.filename){
 const i=process.argv.indexOf('--out');await buildExtension({out:i>0?resolve(process.argv[i+1]):undefined});
}
