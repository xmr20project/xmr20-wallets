// A restore height from a calendar date, for a wallet whose owner does not know its creation block. The month table
// (restore-height-table.js) holds the first Monero block of each month (UTC), read from block headers. Inside a month the
// blocks are spread evenly over its days; after the table one block per 130 seconds is assumed (slower than the 120-second
// target, so the answer is never too late). The answer is two days of blocks earlier than the date (measured: 20 hours to
// 4.5 days before its first block): starting a scan too early only costs time, starting it too late misses XMR.
import {MONTHS} from './restore-height-table.js';
const GENESIS=Date.UTC(2014,3,18);
// Two days of blocks: 2-minute blocks since the end of March 2016, 1-minute blocks before.
const margin=key=>key<201604?2880:1440;
export const FIRST_DATE='2014-04-18';
export function restoreHeightForDate(text,{now=Date.now()}={}){
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text??''));if(!m)return null;
 const y=Number(m[1]),mo=Number(m[2]),d=Number(m[3]),t=Date.UTC(y,mo-1,d);
 if(!Number.isFinite(t)||mo<1||mo>12||new Date(t).getUTCDate()!==d)return null;
 // The day is the person's local one: up to a day ahead of UTC. Before the first block there is nothing to scan from.
 if(t>now+86400000||t<GENESIS)return null;
 if(!MONTHS.length||y*100+mo<MONTHS[0][0])return 0;
 const key=y*100+mo,i=MONTHS.findIndex(r=>r[0]===key);let h;
 if(i>=0&&i<MONTHS.length-1){const days=new Date(Date.UTC(y,mo,0)).getUTCDate();h=MONTHS[i][1]+Math.floor((d-1)*(MONTHS[i+1][1]-MONTHS[i][1])/days);}
 else{const [k,start]=MONTHS[MONTHS.length-1],from=Date.UTC(Math.floor(k/100),k%100-1,1);h=start+Math.floor((t-from)/130000);}
 return Math.max(0,h-margin(key));}
// "about 12 min left" for a scan: blocks left at the rate seen since `since` ({at, height}).
export function scanTimeLeft({height,target,since,now=Date.now()}){
 if(!since||!Number.isSafeInteger(height)||!Number.isSafeInteger(target)||target<=height)return '';
 const seconds=(now-since.at)/1000,done=height-since.height;if(seconds<15||done<=0)return '';
 const left=Math.ceil((target-height)/(done/seconds));
 if(left<90)return 'about a minute left';
 const minutes=Math.ceil(left/60);if(minutes<60)return 'about '+minutes+' min left';
 const hours=Math.floor(minutes/60),rest=minutes%60;return 'about '+hours+' h'+(rest?' '+rest+' min':'')+' left';}
