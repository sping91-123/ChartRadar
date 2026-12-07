const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
// Trim only the leading warm-up. Later zero/missing cells do not remove candles.
export function mapDisplayExtent(data,mask=0xffff,minimum=1){
 let first=Infinity,last=-Infinity;const count=m=>{let n=0;for(;m;m>>>=1)n+=m&1;return n;};
 for(const c of data?.cells??[]){const shown=data.venue?c[3]>0:count(c[2]&mask)>=minimum;if(shown){first=Math.min(first,c[0]);last=Math.max(last,c[0]);}}
 // A current model can legitimately have candles before its first measured band.
 if(!Number.isFinite(first) && data?.kind==='model' && data.times?.length) {
   return {start:data.times[0],finish:data.times[data.times.length-1]+data.timeStep};
 }
 if(!Number.isFinite(first))return null;
 const times=data.venue?data.times:(data.coverage??[]).filter(c=>c[1]&mask).map(c=>c[0]);
 for(const t of times??[])last=Math.max(last,t);
 return {start:first,finish:last+(data.kind==='reported-position-sample'?1:data.timeStep)};
}
export function clampTimeWindow(window,extent,minSpan=1800000){
 const available=extent.finish-extent.start,span=clamp(window.finish-window.start,Math.min(minSpan,available),available),start=clamp(window.start,extent.start,extent.finish-span);
 return {start,finish:start+span};
}
export function zoomTimeWindow(window,extent,factor,anchor=.5,minSpan=1800000){
 const fraction=clamp(anchor,0,1),span=window.finish-window.start,next=clamp(span*factor,Math.min(minSpan,extent.finish-extent.start),extent.finish-extent.start),point=window.start+span*fraction;
 return clampTimeWindow({start:point-next*fraction,finish:point+next*(1-fraction)},extent,minSpan);
}
export function scalePriceWindow(window,factor,anchor=.5,minSpan=.01){
 const span=window.hi-window.lo,next=clamp(span*factor,minSpan,Math.max(minSpan,window.hi*1000)),fraction=clamp(anchor,0,1),point=window.hi-span*fraction;
 const lo=Math.max(0,point-next*(1-fraction));return {lo,hi:lo+next};
}
export function selectedCellBox(point,z,timeStep){
 if(!point||point.gap||!(z.full?point.value>0:point.mask>0))return null;
 const xx=t=>z.left+(t-z.start)/(z.finish-z.start)*z.pw,yy=p=>z.top+(z.hi-p)/(z.hi-z.lo)*z.ph;
 const x1=clamp(xx(point.t)-(z.native?1:0),z.left,z.left+z.pw),x2=clamp(xx(point.t)+(z.native?1:timeStep/(z.finish-z.start)*z.pw),z.left,z.left+z.pw),y1=clamp(yy(point.high),z.top,z.top+z.ph),y2=clamp(yy(point.low),z.top,z.top+z.ph);
 if(x2<=x1||y2<=y1)return null;
 return {left:x1,top:y1,width:Math.max(2,x2-x1),height:Math.max(2,y2-y1)};
}
