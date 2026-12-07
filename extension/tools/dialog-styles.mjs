// The rules that turn the wallet's pop-up windows (dialog) into neutral sheets, for one or more stylesheets in load order:
// 1. every colour rule that can apply inside a pop-up window, repeated for it with each warm grey turned into the neutral
//    grey of the same brightness (orange, green and red stay);
// 2. src/styles/dialog-sheet.css: the sheet layout, title bar, buttons and boxes.
// The stylesheets' own rules are not changed, so the screens outside pop-up windows keep their look.
import {readFile} from 'node:fs/promises';import {join} from 'node:path';
const sheet=join(import.meta.dirname,'../src/styles/dialog-sheet.css');
const COLOR=/#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,4}\b|rgba?\([^)]*\)/g;
const PROP=/^(color|background(-color|-image)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|outline(-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|scrollbar-color|text-decoration-color|-webkit-text-fill-color)$/;
const hex2=n=>n.toString(16).padStart(2,'0');
function parse(t){
 if(t[0]==='#'){let h=t.slice(1);if(h.length<=4)h=[...h].map(c=>c+c).join('');return {rgb:[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)),a:h.length===8?h.slice(6):null,hex:true};}
 const n=t.match(/-?[\d.]+%?/g);return {rgb:n.slice(0,3).map(Number),a:n[3]??null,hex:false};}
const isWarm=([r,g,b])=>Math.max(r,g,b)-Math.min(r,g,b)<=40&&r-b>=2;
function neutral(t){const c=parse(t);if(!isWarm(c.rgb))return t;const [r,g,b]=c.rgb,v=Math.round(.299*r+.587*g+.114*b),w=[v,v,Math.min(255,v+2)];
 if(c.hex)return '#'+w.map(hex2).join('')+(c.a??'');return c.a!==null?`rgba(${w.join(',')},${c.a})`:`rgb(${w.join(',')})`;}
const convert=v=>v.replace(COLOR,neutral);
const scope=s=>{s=s.trim();if(/(^|[\s>+~(,])(html|body)\b|:root|:host/.test(s))return null;if(/^dialog\b/.test(s))return s;
 const m=s.match(/^(.*?)(::?(?:before|after|placeholder|backdrop|selection|marker|-webkit-[\w-]+|-moz-[\w-]+)(?:\([^)]*\))?(?::[\w-]+)*)$/);
 return m?`dialog :is(${m[1]||'*'})${m[2]}`:`dialog :is(${s})`;};
export async function dialogStyles(texts,postcss){
 const sheets=await readFile(sheet,'utf8'),roots=texts.map(t=>postcss.parse(t));
 // Custom properties that hold a warm grey get a neutral value inside pop-up windows.
 const vars=[];for(const root of roots)root.walkDecls(d=>{if(d.prop.startsWith('--')&&/:root|:host/.test(d.parent.selector||'')){const v=convert(d.value);if(v!==d.value)vars.push(`${d.prop}:${v}`);}});
 const out=postcss.root();let rules=0,decls=0,changed=0;
 const walk=(node,into)=>{for(const n of node.nodes||[]){
  if(n.type==='atrule'){if(!/^(media|supports)$/.test(n.name))continue;const a=postcss.atRule({name:n.name,params:n.params});walk(n,a);if(a.nodes?.length)into.append(a);}
  else if(n.type==='rule'){const sels=n.selectors.map(scope).filter(Boolean);if(!sels.length)continue;
   const ds=n.nodes.filter(d=>d.type==='decl'&&PROP.test(d.prop));if(!ds.length)continue;
   const r=postcss.rule({selectors:sels});for(const d of ds){const v=convert(d.value);if(v!==d.value)changed++;r.append(postcss.decl({prop:d.prop,value:v,important:d.important}));decls++;}
   into.append(r);rules++;}}};
 for(const root of roots)walk(root,out);
 out.walkRules(r=>{r.raws.between='';r.raws.after='';r.raws.semicolon=false;r.walkDecls(d=>{d.raws.before='';d.raws.between=':';});});
 out.walkAtRules(a=>{a.raws.between='';a.raws.after='';});
 const colours=(vars.length?`dialog{${vars.join(';')}}\n`:'')+out.nodes.map(n=>n.toString()).join('\n');
 const extra=sheets.split('\n').filter(l=>!/^\/\*.*\*\/$/.test(l.trim())).join('\n').trim();
 const css='/* pop-up windows: neutral colours */\n'+colours+'\n/* pop-up windows: sheet */\n'+extra+'\n';
 postcss.parse(css);return {css,rules,decls,changed,vars};}
