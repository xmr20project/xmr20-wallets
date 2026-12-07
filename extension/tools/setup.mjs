// Installs the npm packages the extension build needs, each set from its own lockfile (see build.mjs for why the sets
// are separate). Run `npm install` in the repository folder first.
//   npm run setup:extension
import {execFileSync} from 'node:child_process';import {join} from 'node:path';
const extension=join(import.meta.dirname,'..');
const SETS=['dependency-sets/main','dependency-sets/bridge-sdk','dependency-sets/native-market','dependency-sets/mordinals-rules',
 'background','background/engine/bridge-sdk','background/engine/native-market','market-build'];
for(const set of SETS){console.log('npm ci in extension/'+set);
 execFileSync(process.platform==='win32'?'npm.cmd':'npm',['ci','--no-audit','--no-fund'],{cwd:join(extension,set),stdio:'inherit',shell:process.platform==='win32'});}
