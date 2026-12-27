import test from 'node:test';import assert from 'node:assert/strict';
import {createGlide,reportOf} from '../src/sync-glide.js';
const glider=()=>{let t=0,step;const g=createGlide(()=>{},{now:()=>t,every:f=>(step=f,1),stop:()=>{step=null;}});return {g,run(ms,seen=[]){for(let i=0;i<ms/200;i++){t+=200;step?.();seen.push(g.value);}return seen;}};};
test('the percentage keeps moving between two reports, never back and never past the work in hand',()=>{
 const {g,run}=glider();g.start();assert.equal(g.text,'','no 0% while the node is being reached');
 g.report(0,5);run(1000);g.report(5,15);run(2000);
 const seen=[];for(let i=0;i<30;i++){g.report(5,15);run(200,seen);}for(let i=1;i<seen.length;i++)assert.ok(seen[i]>=seen[i-1]);assert.ok(seen.at(-1)-seen[4]>1,'moves with no new report');assert.ok(seen.at(-1)<15,'not past the work in hand');
 g.report(3,3);assert.ok(run(1000).at(-1)>=seen.at(-1),'a lower report does not take it back');
 g.report(100,100);run(9000);assert.equal(g.text,'99%','100 is left for the end');
 g.start();assert.equal(g.text,'');});
test('a sync of many minutes shows tenths',()=>{const {g,run}=glider();g.start();g.report(3.46,3.46,60000);run(9000);assert.equal(g.text,'3.4%');});
test('reports: the worker’s own figure, or heights, or nothing',()=>{
 assert.deepEqual(reportOf({height:1,start:100,target:200,done:.25,next:.5}),{done:25,next:50,blocks:100});
 assert.deepEqual(reportOf({height:150,start:100,target:200}),{done:50,next:50,blocks:100});
 assert.equal(reportOf({height:50,start:100,target:200}).done,0);assert.equal(reportOf({phase:'opening'}),null);assert.equal(reportOf(null),null);});
