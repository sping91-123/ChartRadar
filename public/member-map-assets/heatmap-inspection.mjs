// Inspect saved display cells without recalculating or converting model units.
export function compactMapValue(value){
 if(typeof value!=='number'||!Number.isFinite(value))return '표시 없음';
 const a=Math.abs(value),scale=a>=1e9?1e9:a>=1e6?1e6:a>=1e3?1e3:1;
 return (value/scale).toFixed(2)+(scale===1e9?'B':scale===1e6?'M':scale===1e3?'K':'');
}
export function indexMap(data){
 const rows=new Map();for(const cell of data?.cells??[]){if(!rows.has(cell[0]))rows.set(cell[0],[]);rows.get(cell[0]).push(cell);}
 return {rows,candles:new Map(data?.candles??[])};
}
export function inspectMapPoint(data,index,{at,price,pixelsPerMs=1}){
 if(!data||!Number.isFinite(at)||!Number.isFinite(price))return null;
 const native=data.kind==='reported-position-sample';let t=Math.floor(at/data.timeStep)*data.timeStep;
 if(native){if(!data.times?.length)return null;t=data.times.reduce((a,b)=>Math.abs(b-at)<Math.abs(a-at)?b:a,data.times[0]);if(Math.abs(t-at)*pixelsPerMs>3)return {gap:true,at,price};}
 const step=data.venue?(data.lattice?.step??(data.asset==='ETH'?1:25)):data.binSize,origin=data.lattice?.origin;
 const center=Number.isFinite(origin)?origin+Math.round((price-origin)/step)*step:(Math.floor(price/step)+.5)*step,low=center-step/2,high=center+step/2;
 const cell=(index.rows.get(t)??[]).find(c=>data.venue?Math.abs((c[1]+c[2])/2-center)<Math.max(step*1e-8,1e-8):price>=c[1]&&price<c[1]+step);
 return {t,price:center,low,high,value:data.venue?cell?.[3]:undefined,mask:data.venue?undefined:cell?.[2]??0,candle:index.candles.get(t),observed:data.venue?data.times.includes(t):new Map(data.coverage??[]).has(t)};
}
// The union uses display bins. Keep contributing source cells and native scan
// times separate instead of inventing a summed money value for that bin.
export function contributingCells(data,index,point){
 const rows=data.kind==='reported-position-sample'?data.times.filter(t=>Math.floor(t/data.timeStep)*data.timeStep===point.t).flatMap(t=>index.rows.get(t)??[]):index.rows.get(point.t)??[];
 return rows.filter(c=>c[1]<point.high&&c[2]>point.low&&data.peak>0&&c[3]>=data.peak*.85).sort((a,b)=>Math.abs((a[1]+a[2])/2-point.price)-Math.abs((b[1]+b[2])/2-point.price));
}
