import {readFile} from 'node:fs/promises';import {dirname} from 'node:path';
// esbuild adds Node's interop flag (`__toESM(x(),1)`) to a CommonJS import made from a file of an ES-module package
// ("type": "module"). The wallet bundles are built without it: the files matched by `filter` are loaded as plain
// browser modules. The CommonJS modules they import carry no __esModule marker, so both forms behave the same.
export function plainInteropPlugin(filter){
 return {name:'plain-interop',setup(build){
  build.onResolve({filter},async args=>{
   if(args.pluginData==='plain-interop')return undefined;
   const found=await build.resolve(args.path,{kind:args.kind,importer:args.importer,resolveDir:args.resolveDir,pluginData:'plain-interop'});
   if(found.errors.length)return {errors:found.errors};
   return {path:found.path,namespace:'plain-interop'};
  });
  build.onLoad({filter:/.*/,namespace:'plain-interop'},async args=>({contents:await readFile(args.path,'utf8'),loader:'js',resolveDir:dirname(args.path)}));
 }};
}
