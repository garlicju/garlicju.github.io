/* Learning calendar: Korea-local days, per-session records, per-task totals. */
(() => {
 const KST=9*3600000,DAY=86400000;
 const dayKey=ms=>new Date(ms+KST).toISOString().slice(0,10);
 const dayStart=key=>Date.parse(key+'T00:00:00+09:00');
 const nextDay=key=>dayKey(dayStart(key)+DAY);
 const activeMs=(s,at=Date.now())=>Math.max(0,(Number(s.activeBase)||0)+(s.runningAt==null?0:Math.max(0,at-s.runningAt)));
 function dayBreakdown(s,at){
  const totals={},add=(day,ms)=>{if(ms>0)totals[day]=(totals[day]||0)+ms;};
  const spans=[...(s.spans||[])];if(s.runningAt!=null)spans.push([s.runningAt,at]);
  let counted=0;
  for(const [a,b] of spans){
   if(!Number.isFinite(a)||!Number.isFinite(b)||b<a)continue;
   for(let t=a;t<b;){const day=dayKey(t),end=Math.min(b,dayStart(day)+DAY);add(day,end-t);counted+=end-t;t=end;}
  }
  const remainder=activeMs(s,at)-counted;if(remainder>0)add(dayKey(s.started||at),remainder);
  return totals;
 }
 function recordOf(s,at,reason){
  return {id:s.id,type:'study',taskId:s.taskId||s.fileId,taskTitle:s.taskTitle||s.fileName,fileId:s.fileId,fileName:s.fileName,actor:s.actor,at,started:s.started,mode:s.mode,duration:Math.max(0,at-s.started),active:activeMs(s,at),target:s.mode==='attack'?s.target:0,days:dayBreakdown(s,at),reason};
 }
 function dedupe(events){
  const map=new Map();
  for(const e of events){if(!e||typeof e.id!=='string'||typeof e.fileName!=='string'||!Number.isFinite(e.at)||!['study','upload','submission'].includes(e.type))continue;const prev=map.get(e.id);if(!prev||e.at>=prev.at)map.set(e.id,e);}
  return [...map.values()];
 }
 function groupByDay(events,titleFor){
  const result=new Map();
  const get=(day,key,title)=>{if(!result.has(day))result.set(day,new Map());const items=result.get(day);if(!items.has(key))items.set(key,{key,title,active:0,attachments:new Map(),submissions:[],uploads:[]});return items.get(key);};
  for(const e of dedupe(events)){
   const key=e.taskId||e.fileId||e.fileName,title=titleFor?.(key)||e.taskTitle||e.fileName;
   if(e.type==='study'&&e.actor==='student'){
    const parts=e.days&&typeof e.days==='object'?Object.entries(e.days):[[dayKey(e.at),Number(e.active)||0]];
    for(const [day,raw] of parts){const ms=Number(raw);if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(ms)||ms<0)continue;const item=get(day,key,title);item.active+=ms;item.attachments.set(e.fileName,(item.attachments.get(e.fileName)||0)+ms);}
   }else if(e.type==='submission'||e.type==='upload'){
    const item=get(dayKey(e.at),key,title);item[e.type==='submission'?'submissions':'uploads'].push(e);
   }
  }return result;
 }
 function monthKey(day){return day.slice(0,7);}
 function shiftMonth(month,delta){
  const [y,m]=month.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7);
 }
 function monthBounds(events,today){
  const first=dedupe(events).filter(e=>e.type==='study'&&e.actor==='student')
   .flatMap(e=>{const days=e.days&&typeof e.days==='object'?Object.keys(e.days):[];return days.length?days:[dayKey(Number.isFinite(e.started)?e.started:e.at)];})
   .filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&k<=today).sort()[0]||today;
  return {first:monthKey(first),last:monthKey(today)};
 }
 function monthCells(month,today){
  const start=dayStart(month+'-01'),end=dayStart(shiftMonth(month,1)+'-01'),offset=new Date(start+KST).getUTCDay();
  const result=Array(offset).fill(null);
  for(let t=start;t<end;t+=DAY){const key=dayKey(t);result.push({key,number:Number(key.slice(8)),future:key>today,today:key===today});}
  while(result.length%7)result.push(null);
  return result;
 }
 function deadlineValue(day,clock='23:59'){
  if(!day)return '';
  const value=day+'T'+(clock||'23:59');
  return validDeadline(value)?value:'';
 }
 function validDeadline(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))return false;
  const t=Date.parse(value+':00+09:00');return Number.isFinite(t)&&new Date(t+KST).toISOString().slice(0,16)===value;
 }
 function deadlineInfo(value,now=Date.now()){
  if(!validDeadline(value))return null;
  const day=value.slice(0,10),clock=value.slice(11),distance=Math.round((dayStart(day)-dayStart(dayKey(now)))/DAY),past=now>=Date.parse(value+':00+09:00')+60000;
  return {day,clock,label:day.replaceAll('-','.')+' '+clock,tag:past?'마감 지남':distance===0?'오늘 마감':'D-'+distance,state:past?'overdue':distance<=1?'soon':'scheduled'};
 }

 function heatColor(ms){
  const fraction=Math.max(0,Math.min(1,(Number(ms)||0)/(3*3600000)));
  if(fraction===0)return {fraction,background:'#f5f8fa',border:'#e4ebf0',ink:'#304b61'};
  const stops=[[0,[255,244,199]],[.5,[247,165,82]],[1,[197,65,57]]];
  const [a,b]=fraction<=.5?stops.slice(0,2):stops.slice(1);
  const ratio=(fraction-a[0])/(b[0]-a[0]),rgb=a[1].map((v,i)=>Math.round(v+(b[1][i]-v)*ratio));
  const hex=c=>'#'+c.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
  const luminance=c=>c.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
  const dark=[73,35,18],lum=luminance(rgb),darkLum=luminance(dark);
  const contrastDark=(lum+.05)/(darkLum+.05),contrastWhite=1.05/(lum+.05);
  return {fraction,background:hex(rgb),border:hex(rgb.map(x=>x*.93)),ink:contrastWhite>contrastDark?'#ffffff':hex(dark)};
 }

 globalThis.PortalLearning={dayKey,dayStart,nextDay,activeMs,dayBreakdown,recordOf,dedupe,groupByDay,DAY,monthKey,shiftMonth,monthBounds,monthCells,deadlineValue,validDeadline,deadlineInfo,heatColor};
})();
