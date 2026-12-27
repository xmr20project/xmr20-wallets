// The percentage of a running sync, moving steadily. The scanner reports in steps with seconds in between: `done` is what it
// has finished and `next` where the work already in hand will bring it. Between reports the number goes on at the speed
// measured so far, from the one towards the other and never past it. It never goes back, and 100 is left for the end.
export const GLIDE_MS=200;
export function createGlide(paint,{now=Date.now,every=(f,ms)=>setInterval(f,ms),stop=t=>clearInterval(t)}={}){
 let points=[],next=0,shown=0,fine=false,timer=null;
 const speed=()=>{if(points.length<2)return 0;const a=points[0],b=points.at(-1);return Math.max(0,b.v-a.v)/Math.max(1000,b.t-a.t);};
 const step=()=>{
  if(!points.length)return;const last=points.at(-1),room=Math.max(0,next-last.v)*.95,ahead=room>0?room*(1-Math.exp(-speed()*(now()-last.t)/room)):0,aim=Math.min(99.9,last.v+ahead);
  if(aim>shown){shown+=(aim-shown)*.25;if(aim-shown<.02)shown=aim;}paint();};
 return {
  start(){points=[];next=0;shown=0;fine=false;stop(timer);timer=every(step,GLIDE_MS);paint();},
  // done and next in percent; `blocks` is the size of the sync: one of many minutes shows tenths, so it can be seen to move.
  report(done,to,blocks=0){if(!Number.isFinite(done))return;const t=now(),v=Math.max(done,points.at(-1)?.v??0);
   // A report with nothing new does not restart the clock: the number keeps moving.
   if(!points.length||v>points.at(-1).v){points.push({t,v});while(points.length>2&&t-points[1].t>30000)points.shift();}next=Math.max(v,Number.isFinite(to)?to:v);fine=fine||blocks>1000;
   if(!shown&&v){shown=Math.min(99.9,v);paint();}},
  stop(){stop(timer);timer=null;},
  get value(){return shown;},
  // Nothing finished yet: the node is being reached, which has no percentage.
  get text(){return shown<(fine?.1:1)?'':fine?(Math.floor(shown*10)/10).toFixed(1)+'%':Math.min(99,Math.floor(shown))+'%';}
 };
}
// A progress report of the Monero worker or of the token scan, in percent.
export function reportOf(p){
 if(!p||!Number.isSafeInteger(p.height)||!Number.isSafeInteger(p.target))return null;
 const start=Number.isSafeInteger(p.start)?p.start:p.height,blocks=Math.max(0,p.target-start);
 if(Number.isFinite(p.done))return {done:p.done*100,next:(Number.isFinite(p.next)?p.next:p.done)*100,blocks};
 const done=blocks?Math.min(1,Math.max(0,p.height-start)/blocks)*100:100;return {done,next:done,blocks};
}
