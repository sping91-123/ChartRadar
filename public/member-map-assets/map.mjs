import {mapDisplayExtent,clampTimeWindow,zoomTimeWindow,scalePriceWindow,selectedCellBox} from './heatmap-viewport.mjs';
import {compactMapValue,indexMap,inspectMapPoint,contributingCells} from './heatmap-inspection.mjs';
// Rendering adapted from the existing MV combined.js; the model and bins are unchanged.
const colors=['#241235','#a58e2f','#cfb52e','#ebce38','#f5dd4f','#fff177','#fff7b2','#fffde1'];
export const heatmapPalette=['#46035c','#297090','#1fa084','#49c161','#f2e805'];
const venues=[['binance','Binance'],['bybit','Bybit'],['gate','Gate'],['okx','OKX'],['hyperliquid','Hyperliquid'],['bitget','Bitget'],['mexc','MEXC']];
export function intensityColor(value,peak){const z=Math.max(0,Math.min(1,peak>0?value/(peak*.85):0))*(heatmapPalette.length-1),i=Math.min(Math.floor(z),heatmapPalette.length-2),a=heatmapPalette[i],b=heatmapPalette[i+1];return 'rgb('+[1,3,5].map(k=>Math.round(parseInt(a.slice(k,k+2),16)+(parseInt(b.slice(k,k+2),16)-parseInt(a.slice(k,k+2),16))*(z-i))).join(',')+')';}
export function visibleMapCells(data,mask,minimum=1){return data?.venue?(data.cells??[]).filter(c=>c[3]>0).map(([t,low,high,value])=>({t,low,high,value,color:intensityColor(value,data.peak)})):(data?.cells??[]).flatMap(([t,low,bits])=>{const selected=bits&mask,n=count(selected);return n>=minimum?[{t,low,high:low+data.binSize,mask:selected,count:n,color:colors[Math.min(n,colors.length-1)]}]:[];});}
const count=mask=>{let n=0;for(;mask;mask>>>=1)n+=mask&1;return n;};
const fmt=value=>Number.isFinite(value)?value.toLocaleString('en-US',{maximumFractionDigits:2}):'—';
const time=value=>value?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(value)+' KST':'시각 미확인';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function liveSourceMask(data,enabled=0xffff,now=Date.now()){
 return (data?.sources??[]).reduce((mask,s,i)=>mask|(s.state==='ready'&&Number.isFinite(s.asOf)&&s.asOf<=now+30000&&now-s.asOf<=(s.kind==='reported-position-sample'?900000:1200000)?1<<i:0),0)&enabled;
}
export function currentBands(data,mask,minimum=1){
 const bands=[];
 for(const [low,bits] of data?.currentProfile??[]){const selected=bits&mask,n=count(selected);if(n<minimum)continue;const last=bands.at(-1);if(last&&last.high===low&&last.mask===selected)last.high=low+data.binSize;else bands.push({low,high:low+data.binSize,mask:selected,count:n});}
 return bands;
}
export function mapReference(data){const ref=data?.currentMark??data?.candles?.at(-1)?.[1]?.[1];return typeof ref==='number'&&Number.isFinite(ref)&&ref>0?ref:null;}
// Short-lived, memory-only snapshots. Every reuse requires a fresh authorized
// status response; logout/revocation responses erase all retained snapshots.
const recentMaps=new WeakMap();
export function createMapClient({fetcher=globalThis.fetch,onData=()=>{},onError=()=>{},now=Date.now}={}){
 if(!recentMaps.has(fetcher))recentMaps.set(fetcher,new Map());const cache=recentMaps.get(fetcher);
 let controller,generation=0,disposed=false;
 return {async load(asset,venue='all'){const version=++generation;controller?.abort();controller=new AbortController();
  const signal=controller.signal,key=asset+':'+venue,hit=cache.get(key),current=()=>!disposed&&version===generation&&!signal.aborted;let fresh=false,denied=false;
  const revoke=status=>{denied=true;cache.clear();if(current()){onData(null);onError(Object.assign(Error('청산맵 이용 권한을 확인해 주세요.'),{status}));}};
  if(hit&&now()-hit.at<60000)void fetcher('/api/liquidation-map/status?asset='+asset,{credentials:'same-origin',cache:'no-store',signal}).then(async response=>{if(!current()||fresh)return;if(response.status===401||response.status===403){revoke(response.status);return;}if(response.ok){const status=await response.json();if(current()&&!fresh&&!denied&&status.asset===asset)onData(hit.body);}}).catch(()=>{});
  try{const response=await fetcher('/api/liquidation-map/'+(venue==='all'?'map?':'venue?venue='+encodeURIComponent(venue)+'&')+'asset='+asset,{credentials:'same-origin',cache:'no-store',signal});const body=await response.json();if(!current()||denied)return;if(!response.ok)throw Object.assign(Error(body.error||'청산맵을 불러오지 못했습니다.'),{status:response.status});if(body.asset!==asset||venue!=='all'&&body.venue!==venue||venue==='all'&&body.venue)throw Error('청산맵 자산 또는 거래소가 일치하지 않습니다.');fresh=true;if(Array.isArray(body.cells)&&body.cells.length<=50000){cache.delete(key);cache.set(key,{body,at:now()});while(cache.size>4)cache.delete(cache.keys().next().value);}onData(body);}
  catch(error){if(!current()||denied||error.name==='AbortError')return;if(error.status===401||error.status===403)revoke(error.status);else onError(error);}
 },dispose(){disposed=true;generation++;controller?.abort();}};
}
// Keep the reference price and a strong observed band visible on sparse account samples.
function samplePriceWindow(cells,reference) {
  const base = {lo:reference * .8, hi:reference * 1.2};
  const peak = cells.reduce((max,cell)=>Math.max(max,cell.value),0);
  let closest = null, distance = Infinity;
  for (const cell of cells) {
    if (cell.value < peak * .85) continue;
    const gap = Math.max(base.lo-cell.high,cell.low-base.hi,0);
    if (gap === 0) return base;
    if (gap < distance) {closest = cell; distance = gap;}
  }
  if (closest) {
    const padding = reference * .025;
    base.lo = Math.max(0,Math.min(base.lo,closest.low-padding));
    base.hi = Math.max(base.hi,closest.high+padding);
  }
  return base;
}
export function createHeatmapView(container,{onBack=()=>{},fetcher=globalThis.fetch,initialAsset='BTC',initialVenue='binance',readOnlySource=false}={}){
 let inspection=indexMap(null),hover=null,timeWindow=null,priceWindow=null,drag=null;const detailCache=new Map();
 let asset=initialAsset,venue=initialVenue,data=null,sources=[],period=24,range=0,minimum=1,geometry=null,disposed=false,refreshing=false,refreshController=null;
 container.innerHTML=`<header class="experience-heading"><div><span class="experience-eyebrow">LIQUIDATION MAP</span><h1>청산맵</h1><p>거래소별 전체 히트맵 · 모든 거래소의 노란 띠 모아보기</p></div><button class="experience-back" data-map-back>← 내 차트</button></header><div class="map-controls"><div class="asset-tabs" role="group" aria-label="청산맵 자산"><button data-map-asset="BTC" class="active">BTC 비트코인</button><button data-map-asset="ETH">ETH 이더리움</button></div><label>기간<select data-map-period><option value="12">12시간</option><option value="24" selected>24시간</option><option value="48">48시간</option><option value="custom" disabled>직접 조절</option></select></label><label>가격 범위<select data-map-range><option value="-1" data-sample-range hidden>표본 자동</option><option value="0" selected>전체 범위</option><option value="0.02">±2%</option><option value="0.05">±5%</option><option value="0.1">±10%</option><option value="0.2">±20%</option><option value="custom" disabled>직접 조절</option></select></label><label data-map-overlap>겹치는 거래소<select data-map-minimum><option value="1">1곳 이상</option><option value="2">2곳 이상</option><option value="3">3곳 이상</option></select></label><button data-map-refresh>↻ 새로고침</button></div><div class="map-status" role="status" data-map-status>회원 권한과 데이터를 확인하고 있습니다.</div><div class="map-sources" data-map-sources role="group" aria-label="청산맵 거래소 선택"></div><div class="map-legend" data-map-legend></div><div class="map-navigation" role="toolbar" aria-label="청산맵 보기 조절"><span>휠: 시간 확대·축소 · 차트 드래그: 이동 · 시간축/가격축 드래그: 축 조절</span><div><button type="button" data-map-zoom="in" aria-label="청산맵 시간 확대">＋</button><button type="button" data-map-zoom="out" aria-label="청산맵 시간 축소">−</button><button type="button" data-map-price-auto>가격 자동</button><button type="button" data-map-reset>보기 초기화</button></div></div><div class="map-canvas-wrap"><canvas data-map-canvas tabindex="0" aria-label="거래소 통합 청산맵"></canvas><div class="map-empty" data-map-empty hidden></div><div class="map-crosshair" data-map-crosshair hidden aria-hidden="true"><div data-map-cell-highlight hidden></div><i data-map-cross-x></i><i data-map-cross-y></i><span data-map-cross-price></span><span data-map-cross-time></span></div><div class="map-tooltip" id="coters-map-tooltip" role="tooltip" data-map-tooltip hidden></div></div><div class="map-cursor" data-map-cursor></div><div class="map-details"><section><h2>현재 노란 구간</h2><div data-map-bands class="map-bands"></div></section><p class="map-note" data-map-note></p></div>`;
 const $=selector=>container.querySelector(selector),canvas=$('[data-map-canvas]'),status=$('[data-map-status]'),empty=$('[data-map-empty]');
 const names=mask=>sources.filter((_,i)=>mask&(1<<i)).map(s=>s.name||s.venue).join(' · ');
 function draw(){
  const previous=hover,pinned=hover?.pinned?hover:null;clearHover();if(disposed)return;const box=canvas.getBoundingClientRect();if(!box.width||!box.height)return;
  const ratio=Math.min(globalThis.devicePixelRatio||1,2);canvas.width=box.width*ratio;canvas.height=box.height*ratio;const g=canvas.getContext('2d');g.scale(ratio,ratio);g.fillStyle=venue==='all'?colors[0]:heatmapPalette[0];g.fillRect(0,0,box.width,box.height);geometry=null;for(const key of ['viewStart','viewFinish','priceLow','priceHigh','firstBandAt','candleCount'])delete canvas.dataset[key];
  const ref=mapReference(data),full=venue!=='all',native=data?.kind==='reported-position-sample',mask=liveSourceMask({sources});
  const source=sources.find(s=>s.venue===venue),usable=!full||!!(mask&(1<<sources.indexOf(source)));
  if(!data||!ref||!usable){empty.hidden=false;empty.textContent=!data?'선택한 청산맵 자료를 확인하고 있습니다.':!usable?'이 거래소의 최신 자료를 준비 중입니다.':'기준 가격을 확인할 수 없습니다.';return;}empty.hidden=true;
  const extent=mapDisplayExtent(data,mask,minimum);if(!extent){empty.hidden=false;empty.textContent='표시할 청산띠를 준비 중입니다.';return;}
  const view=timeWindow?clampTimeWindow(timeWindow,extent):{start:Math.max(extent.start,extent.finish-period*3600000),finish:extent.finish};if(timeWindow)timeWindow=view;
  const left=12,right=box.width<650?76:100,top=20,bottom=42,pw=Math.max(1,box.width-left-right),ph=Math.max(1,box.height-top-bottom),{start,finish}=view;
  const visible=visibleMapCells(data,mask,minimum).filter(c=>c.t+(native?1:data.timeStep)>start&&c.t<finish);
  let lo=ref*(1-(range||.05)),hi=ref*(1+(range||.05));if(!range){lo=hi=ref;for(const c of visible){lo=Math.min(lo,c.low);hi=Math.max(hi,c.high);}for(const [t,c] of data.candles??[])if(t+data.timeStep>start&&t<finish){lo=Math.min(lo,c[2]);hi=Math.max(hi,c[3]);}const pad=Math.max((hi-lo)*.03,ref*.001);lo=Math.max(0,lo-pad);hi+=pad;}
  if(native && range===-1){const sample=samplePriceWindow(visible,ref);lo=sample.lo;hi=sample.hi;}
  if(priceWindow){lo=priceWindow.lo;hi=priceWindow.hi;}
  const yy=p=>top+(hi-p)/(hi-lo)*ph,xx=t=>left+(t-start)/(finish-start)*pw,cw=data.timeStep/(finish-start)*pw;
  g.font='11px Arial';g.lineWidth=1;
  for(let i=0;i<=6;i++){const p=lo+(hi-lo)*i/6,y=yy(p);g.strokeStyle='#584661';g.beginPath();g.moveTo(left,y);g.lineTo(left+pw,y);g.stroke();g.fillStyle='#bbc3d1';g.fillText(fmt(p),left+pw+8,y+4);}
  const cells=new Map();g.save();g.beginPath();g.rect(left,top,pw,ph);g.clip();
  for(const c of visible){if(c.high<lo||c.low>hi)continue;if(!cells.has(c.t))cells.set(c.t,[]);cells.get(c.t).push(c);g.fillStyle=c.color;g.fillRect(xx(c.t)-(native?1:0),yy(c.high),native?2:Math.max(1,cw+.2),Math.max(1,(c.high-c.low)/(hi-lo)*ph));}
  for(const [t,[o,c,l,h]] of data.candles??[]){if(t+data.timeStep<=start||t>=finish)continue;const x=xx(t)+cw/2;g.strokeStyle=g.fillStyle=c>=o?'#31d4ad':'#f36a7f';g.beginPath();g.moveTo(x,yy(h));g.lineTo(x,yy(l));g.stroke();g.fillRect(x-Math.max(.6,cw*.25),Math.min(yy(o),yy(c)),Math.max(1,cw*.5),Math.max(1,Math.abs(yy(o)-yy(c))));}
  g.strokeStyle='#d7f2e7';g.setLineDash([5,4]);g.beginPath();g.moveTo(left,yy(ref));g.lineTo(left+pw,yy(ref));g.stroke();g.setLineDash([]);g.restore();g.fillStyle='#d7f2e7';g.fillText(fmt(ref),left+pw+8,yy(ref)-5);
  g.fillStyle='#a7b5ca';const ticks=Math.max(1,Math.min(4,Math.floor(pw/180)));for(let i=0;i<=ticks;i++){g.textAlign=i===0?'left':i===ticks?'right':'center';g.fillText(new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(start+(finish-start)*i/ticks),left+pw*i/ticks,top+ph+27);}g.textAlign='left';
  const coverage=new Map(full?data.times.map(t=>[t,1]):data.coverage);
  for(const [t,bits] of coverage){if(t<start||t>=finish)continue;g.fillStyle=(full?bits:bits&mask)?'#326578':'#393044';g.fillRect(xx(t)-(native?1:0),top+ph+4,native?2:Math.max(1,cw),3);}
  geometry={left,top,pw,ph,start,finish,lo,hi,cells,coverage,mask,native,full,extent};Object.assign(canvas.dataset,{viewStart:String(start),viewFinish:String(finish),priceLow:String(lo),priceHigh:String(hi),firstBandAt:String(extent.start),candleCount:String((data.candles??[]).filter(([t])=>t+data.timeStep>start&&t<finish).length)});
  if(pinned&&!pinned.point.gap&&pinned.point.t>=start&&pinned.point.t<finish){const point=inspectMapPoint(data,inspection,{at:pinned.point.t+(native?0:data.timeStep/2),price:pinned.point.price,pixelsPerMs:pw/(finish-start)});if(point){if(!full){point.mask&=mask;if(count(point.mask)<minimum)point.mask=0;}hover={point,x:xx(point.t+(native?0:data.timeStep/2)),y:yy(point.price),pinned:true};paintHover();}}
  else if(previous&&!previous.pinned)inspectAt(previous.x,previous.y);
 }
 function zoomTime(factor,anchor=.5){if(!geometry)return;clearHover();timeWindow=zoomTimeWindow(geometry,geometry.extent,factor,anchor);$('[data-map-period]').value='custom';draw();}
 function zoomPrice(factor,anchor=.5){if(!geometry)return;clearHover();priceWindow=scalePriceWindow(geometry,factor,anchor,Math.max((data.lattice?.step??data.binSize??1)/2,.000001));$('[data-map-range]').value='custom';draw();}
 function resetView(){timeWindow=null;priceWindow=null;clearHover();$('[data-map-period]').value=String(period);$('[data-map-range]').value=String(range);draw();}
 function paintDetails(){
  const full=venue!=='all',native=data?.kind==='reported-position-sample',live=liveSourceMask({sources}),selected=sources.find(s=>s.venue===venue),usable=!full||!!(live&(1<<sources.indexOf(selected)));
  $('[data-map-overlap]').hidden=full; $('[data-sample-range]').hidden=venue!=='hyperliquid';
  $('[data-map-sources]').innerHTML=`<div class="map-source-row"><button type="button" class="map-source ${full?'':'active'}" data-map-venue="all" aria-pressed="${!full}" title="모든 거래소의 노란 띠 함께 보기"><strong>모든 거래소</strong></button></div><div class="map-source-row map-source-row-venues">${venues.map(([key,name])=>{const s=sources.find(row=>row.venue===key),valid=!!(live&(1<<sources.indexOf(s)));return `<button type="button" class="map-source ${venue===key?'active':''} ${s&&!valid?'unavailable':''}" data-map-venue="${key}" aria-pressed="${venue===key}"${s&&!valid?' title="자료 지연/미확인"':''}><strong>${name}</strong></button>`;}).join('')}</div>`;
  $('[data-map-legend]').innerHTML=full?'<span class="map-gradient" aria-hidden="true"></span><span>낮음 → 높음 · '+(native?'표본 포지션 가치':'모델 상대 강도')+'</span>':'<span class="map-yellow-key" aria-hidden="true"></span><span>모든 거래소의 노란 띠 · 겹치는 거래소가 많을수록 밝게</span>';
  if(full && usable && data?.peak===0){
   const note=document.createElement('span');note.textContent='이 기간에 관측된 청산띠 없음';
   $('[data-map-legend]').append(note);
  }
  if(full&&usable&&Number.isFinite(data?.peak)&&data.peak>0){
   const legend=$('[data-map-legend]'),scale=document.createElement('strong');
   scale.textContent=(native?'표본 가치':'청산맵 강도')+' 0 – '+compactMapValue(data.peak)+(native?' USDC':'');
   legend.append(scale);
  }
  canvas.setAttribute('aria-label',full?(selected?.name||venue)+' 전체 청산 히트맵':'모든 거래소 노란 띠 통합 청산맵');
  $('[data-map-cursor]').textContent=full?(native?'실제 스캔 열에 포인터를 올리면 가격과 표본 가치를 확인할 수 있습니다.':'히트맵에 마우스를 올리거나 터치하면 정확한 가격·K/M/B 강도·봉 정보를 확인할 수 있습니다. 클릭·터치로 고정하고 방향키로 이동합니다.'):'노란 구간에 포인터를 올리면 가격 범위와 거래소를 확인할 수 있습니다.';
  $('[data-map-note]').textContent=native?'Hyperliquid는 고정 공개 계정 표본입니다. 실제 스캔 시각의 청산가별 포지션 명목가치(USDC)이며, 전체 시장이나 청산 체결액이 아닙니다. 불완전 스캔과 청산가 미확인은 제외하고 스캔 사이를 보간하지 않습니다.':full?'기존 거래소 모델의 전체 색상 강도입니다. 원본 격자와 계산값을 유지하며, 노란색은 원본 구간 최대 강도의 85% 이상입니다. 실제 확정 청산액이 아닙니다.':'각 거래소의 노란 띠를 함께 표시합니다. 밝기는 겹치는 거래소 수이며 실제 전체 청산액을 합산한 값이 아닙니다. USDT·USDC 가격축은 환산 없이 비교합니다.';
  if(!data){$('[data-map-bands]').innerHTML='';return;}
  const bands=full?(usable?(data.currentProfile??[]).filter(c=>data.peak>0&&c[2]>=data.peak*.85).map(([low,high,value])=>({low,high,value})):[]):currentBands(data,live,minimum);
  $('[data-map-bands]').innerHTML=bands.map(b=>`<div class="map-band"><strong>${fmt(b.low)}–${fmt(b.high)}</strong><span>${full?escape(data.name)+' · '+(native?fmt(b.value)+' USDC':'상대 강도 '+(b.value/data.peak*100).toFixed(1)+'%'):escape(names(b.mask))+' · '+b.count+'곳'}</span></div>`).join('')||`<p class="muted">${usable?'현재 노란 구간이 없습니다.':'최신 자료를 준비 중입니다.'}</p>`;
  status.textContent=full?`${asset} · ${data.name} 전체 히트맵 · 기준가 ${fmt(mapReference(data))} · 가격 확인 ${time(data.currentMarkAt)} · 원본 기준 ${time(data.asOf)}${native?' · 실제 스캔 '+data.times.length+'개 · 제외 '+data.excludedPartialScans+'개':''}`:`${asset} · 모든 거래소 · 현재 기준가 ${fmt(mapReference(data))} · 가격 조회 ${time(data.currentMarkAt)} · 지도 생성 ${time(data.generatedAt)} · 사용 가능 ${count(live)}/${sources.length}곳`;
 }
 const client=createMapClient({fetcher,onData:next=>{data=next;inspection=indexMap(next);if(next)sources=next.sources??sources;else {sources=[];clearDetails();}paintDetails();draw();},onError:error=>{paintDetails();draw();status.textContent=error.message;if(!data){empty.hidden=false;empty.innerHTML=error.status===401||error.status===403?'<strong>청산맵 이용 안내</strong><p>첫 로그인부터 7일간 청산맵을 사용할 수 있어요. 체험이 끝나면 레퍼럴 인증과 유효한 회원 권한이 필요해요.</p><button type="button" data-radar-route="/account">이용 권한 확인</button>':'<strong>자료를 불러오지 못했습니다.</strong><p>'+escape(error.message)+'</p>';}}});
 async function refresh(){if(readOnlySource){await client.load(asset,venue);return;}
  if(refreshing||disposed)return;refreshing=true;refreshController=new AbortController();const currentAsset=asset;const button=$('[data-map-refresh]');button.disabled=true;status.textContent='기존 갱신 작업을 확인하고 있습니다…';
  try{const auth=await fetcher('/api/me',{credentials:'same-origin',cache:'no-store',signal:refreshController.signal});if(!auth.ok)throw Error('회원 권한 확인에 실패했습니다.');const me=await auth.json();
   const response=await fetcher('/api/liquidation-map/refresh?asset='+currentAsset,{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':me.csrf??''},signal:refreshController.signal});const body=await response.json();if(!response.ok)throw Object.assign(Error(body.error||'갱신 요청을 확인할 수 없습니다.'),{status:response.status});
   for(let i=0;i<90&&!disposed&&currentAsset===asset;i++){await new Promise(resolve=>setTimeout(resolve,2000));if(refreshController.signal.aborted)break;const res=await fetcher('/api/liquidation-map/status?asset='+currentAsset,{credentials:'same-origin',cache:'no-store',signal:refreshController.signal});const job=await res.json();if(!res.ok)throw Object.assign(Error(job.error||'갱신 상태를 확인할 수 없습니다.'),{status:res.status});if(job.job?.state==='running'||job.job?.result?.state==='busy')continue;await client.load(asset,venue);if(disposed||currentAsset!==asset)return;const outcome=job.job?.result;status.textContent+=' · '+(outcome?.errors?.length||outcome?.errorCount||['error','partial-error','stopped','disabled'].includes(outcome?.state)?'갱신 미완료 · 원본 시각을 확인하세요.':'갱신 작업 확인 · 표시된 원본 시각 기준');return;}
   if(!disposed&&currentAsset===asset)status.textContent='갱신 확인이 지연되고 있습니다. 기존 자료의 원본 시각을 확인해 주세요.';
  }catch(error){if(!disposed&&error.name!=='AbortError'){if([401,403].includes(error.status)){data=null;clearDetails();paintDetails();draw();empty.innerHTML='<strong>청산맵 이용 권한을 확인해 주세요.</strong>';}$('[data-map-status]').textContent='갱신 미확인 · '+error.message;}}
  finally{refreshing=false;if(!disposed)button.disabled=false;}
 }
 function select(nextAsset,nextVenue){drag=null;timeWindow=null;priceWindow=null;$('[data-map-period]').value=String(period);clearHover();refreshController?.abort();asset=nextAsset;venue=nextVenue;data=null;range=venue==='all'?.05:venue==='hyperliquid'?-1:0;$('[data-map-range]').value=String(range);container.querySelectorAll('[data-map-asset]').forEach(b=>b.classList.toggle('active',b.dataset.mapAsset===asset));status.textContent='선택한 청산맵 자료를 확인하고 있습니다.';paintDetails();draw();clearHover();void client.load(asset,venue);}
 container.onclick=e=>{if(e.target.closest('[data-map-back]'))onBack();const next=e.target.closest('[data-map-asset]')?.dataset.mapAsset;if(next&&next!==asset){sources=[];select(next,venue);}const nextVenue=e.target.closest('[data-map-venue]')?.dataset.mapVenue;if(nextVenue&&nextVenue!==venue)select(asset,nextVenue);if(e.target.closest('[data-map-refresh]'))void refresh();const zoom=e.target.closest('[data-map-zoom]')?.dataset.mapZoom;if(zoom)zoomTime(zoom==='in'?.75:1.333333333);if(e.target.closest('[data-map-reset]'))resetView();if(e.target.closest('[data-map-price-auto]')){priceWindow=null;$('[data-map-range]').value=String(range);clearHover();draw();}};
 container.onchange=e=>{clearHover();if(e.target.matches('[data-map-period]')){period=Number(e.target.value);timeWindow=null;priceWindow=null;$('[data-map-range]').value=String(range);}if(e.target.matches('[data-map-range]')){range=Number(e.target.value);priceWindow=null;}if(e.target.matches('[data-map-minimum]'))minimum=Number(e.target.value);paintDetails();draw();};
 const tip=$('[data-map-tooltip]'),cross=$('[data-map-crosshair]');(container.closest('dialog') ?? document.body).append(tip);
 const exact=value=>Number.isFinite(value)?value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8}):'—';
 function clearHover(){hover=null;const t=tip,c=cross;if(t)t.hidden=true;if(c)c.hidden=true;}
 function clearDetails(){for(const entry of detailCache.values())entry.controller?.abort();detailCache.clear();}
 function detailFor(source){
  const key=asset+':'+source.venue+':'+source.asOf;if(detailCache.has(key))return detailCache.get(key);
  // Retain only the current source version for each asset/venue.
  for(const [old,entry]of detailCache)if(old.startsWith(asset+':'+source.venue+':')){entry.controller?.abort();detailCache.delete(old);}
  const entry={state:'loading',controller:new AbortController()},requestedAsset=asset;detailCache.set(key,entry);
  void (async()=>{try{
   const response=await fetcher('/api/liquidation-map/venue?asset='+requestedAsset+'&venue='+encodeURIComponent(source.venue),{credentials:'same-origin',cache:'no-store',signal:entry.controller.signal});const body=await response.json();
   if(!response.ok)throw Object.assign(Error(body.error||'자료 확인 중'),{status:response.status});
   if(body.asset!==requestedAsset||body.venue!==source.venue||body.asOf!==source.asOf||!Array.isArray(body.cells))throw Error('원본 시각이 변경되었습니다.');
   entry.state='ready';entry.data=body;entry.index=indexMap(body);
  }catch(error){if(error.name==='AbortError')return;entry.state='unavailable';if([401,403].includes(error.status)&&!disposed){data=null;sources=[];inspection=indexMap(null);clearDetails();paintDetails();draw();status.textContent='청산맵 이용 권한을 확인해 주세요.';}}
  finally{entry.controller=null;if(!disposed&&hover&&asset===requestedAsset&&venue==='all')paintHover();}})();return entry;
 }
 function valueHtml(value,native){return `<b class="map-tooltip-value">${compactMapValue(value)}${native?' <small>USDC</small>':''}</b>${Number.isFinite(value)?`<span class="map-tooltip-raw">${value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</span>`:''}`;}
 function paintHover(){
  if(!hover||!geometry||!data)return;const {point,x,y}=hover,z=geometry,native=z.native,scroll=tip.scrollTop;tip.classList.toggle('pinned',!!hover.pinned);
  if(point.gap){cross.hidden=true;tip.innerHTML=(hover.pinned?'<button type="button" class="map-tooltip-close" data-map-tip-close aria-label="청산맵 상세 닫기">닫기</button>':'')+'<strong>스캔 사이 · 관측 자료 없음</strong><p>실제 완료된 스캔 열에서만 표본 가치를 표시합니다.</p>';}
  else{
   const cellBox=selectedCellBox(point,z,data.timeStep),cellHighlight=$('[data-map-cell-highlight]');cellHighlight.hidden=!cellBox;if(cellBox)Object.assign(cellHighlight.style,Object.fromEntries(Object.entries(cellBox).map(([k,v])=>[k,v+'px'])));
   cross.hidden=false;const cx=Math.max(z.left,Math.min(z.left+z.pw,z.left+((point.t+(native?0:data.timeStep/2))-z.start)/(z.finish-z.start)*z.pw)),cy=Math.max(z.top,Math.min(z.top+z.ph,z.top+(z.hi-point.price)/(z.hi-z.lo)*z.ph));
   const vx=$('[data-map-cross-x]'),hy=$('[data-map-cross-y]');Object.assign(vx.style,{left:cx+'px',top:z.top+'px',height:z.ph+'px'});Object.assign(hy.style,{left:z.left+'px',top:cy+'px',width:z.pw+'px'});
   const priceLabel=$('[data-map-cross-price]'),timeLabel=$('[data-map-cross-time]');priceLabel.textContent=exact(point.price);Object.assign(priceLabel.style,{left:(z.left+z.pw)+'px',top:cy+'px'});timeLabel.textContent=time(point.t);Object.assign(timeLabel.style,{left:Math.max(z.left,Math.min(z.left+z.pw-135,cx-65))+'px',top:(z.top+z.ph+14)+'px'});
   let body=`<header>${escape(data.name||'모든 거래소')} · ${asset}</header><strong class="map-tooltip-date">${time(point.t)}</strong><div class="map-tooltip-row"><span>${native||!z.full?'가격 구간 중심':'가격'}</span><b>${exact(point.price)}</b></div><div class="map-tooltip-range">${exact(point.low)} – ${exact(point.high)}</div>`;
   if(z.full){body+=`<div class="map-tooltip-row"><span>${native?'표본 포지션 가치':'청산맵 강도'}</span><div>${valueHtml(point.value,native)}</div></div><p class="map-tooltip-note">${!point.observed?'이 시각 자료 없음':point.value===undefined?'해당 가격에 표시값 없음':native?'고정 공개 계정 표본 · 현재 포지션 가치':'모델 상대 강도 · 실제 확정 청산액 아님'}</p>`;}
   else{
    const mask=point.mask&z.mask;body+=`<div class="map-tooltip-row"><span>노란 띠가 겹친 거래소</span><b>${count(mask)}곳</b></div>`;
    for(const [i,source]of sources.entries()){if(!(mask&(1<<i)))continue;const entry=detailFor(source);body+=`<section class="map-tooltip-source"><strong>${escape(source.name||source.venue)}</strong>`;
     if(entry.state==='ready'){const cells=contributingCells(entry.data,entry.index,point),c=cells[0];body+=c?`${valueHtml(c[3],entry.data.kind==='reported-position-sample')}<small>가격 ${exact((c[1]+c[2])/2)} · ${exact(c[1])}–${exact(c[2])}</small>${entry.data.kind==='reported-position-sample'?`<small>실제 스캔 ${time(c[0])}</small>`:''}${cells.length>1?`<small>같은 표시 칸의 원본 구간 ${cells.length}개 · 가장 가까운 구간 표시</small>`:''}`:'<small>원본 구간 변경 · 다음 지도 갱신 대기</small>';}
     else body+='<small>'+(entry.state==='loading'?'원본 강도 확인 중…':'원본 자료 확인 지연')+'</small>';body+='</section>';
    }
    body+='<p class="map-tooltip-note">거래소별 원본값 · 합산하지 않음<br>모델: 상대 강도 / Hyperliquid: 표본 가치 USDC</p>';
   }
   if(point.candle){const [o,c,l,h]=point.candle;body+=`<dl class="map-tooltip-ohlc"><div><dt>시가</dt><dd>${exact(o)}</dd></div><div><dt>고가</dt><dd>${exact(h)}</dd></div><div><dt>저가</dt><dd>${exact(l)}</dd></div><div><dt>종가</dt><dd>${exact(c)}</dd></div></dl>`;}
   tip.innerHTML=(hover.pinned?'<button type="button" class="map-tooltip-close" data-map-tip-close aria-label="청산맵 상세 닫기">닫기</button>':'')+body+'<div class="map-tooltip-hint">'+(hover.pinned?'고정됨 · 스크롤로 전체 보기 · Esc 닫기':'클릭·터치하면 상세를 고정합니다.')+'</div>';tip.scrollTop=scroll;
  }
  tip.hidden=false;const wrap=canvas.getBoundingClientRect(),tw=tip.offsetWidth,th=tip.offsetHeight;
  const px=wrap.left+x,py=wrap.top+y,vw=globalThis.innerWidth,vh=globalThis.innerHeight,tx=px+18+tw>vw?px-tw-18:px+18,ty=py+16+th>vh?py-th-16:py+16;
  tip.style.left=Math.max(6,Math.min(vw-tw-6,tx))+'px';tip.style.top=Math.max(6,Math.min(vh-th-6,ty))+'px';
  $('[data-map-cursor]').textContent=point.gap?'스캔 사이에는 관측 자료가 없습니다.':time(point.t)+' · 가격 '+exact(point.price)+' · '+(z.full?compactMapValue(point.value)+(native?' USDC':' · 모델 강도'):names(point.mask&z.mask));
 }
 function inspectAt(x,y){if(!geometry||!data){clearHover();return;}const z=geometry;if(x<z.left||x>=z.left+z.pw||y<z.top||y>z.top+z.ph){clearHover();return;}
  let point=inspectMapPoint(data,inspection,{at:z.start+(x-z.left)/z.pw*(z.finish-z.start),price:z.hi-(y-z.top)/z.ph*(z.hi-z.lo),pixelsPerMs:z.pw/(z.finish-z.start)});if(!point){clearHover();return;}
  // Very thin cells are drawn at least one CSS pixel tall. Inspect that same painted footprint.
  if(!point.gap&&!(z.full?point.value>0:count(point.mask&z.mask)>=minimum)){
   const pixelsPerMs=z.pw/(z.finish-z.start);
   const columnWidth=z.native?2:Math.max(1,data.timeStep*pixelsPerMs+.2);
   const times=z.native?[point.t]:[...z.cells.keys()].filter(t=>{
    const left=z.left+(t-z.start)*pixelsPerMs;
    return x>=left&&x<left+columnWidth;
   });
   for(const t of times){
    const cell=z.cells.get(t)?.findLast(c=>{
     const top=z.top+(z.hi-c.high)/(z.hi-z.lo)*z.ph;
     return y>=top&&y<top+Math.max(1,(c.high-c.low)/(z.hi-z.lo)*z.ph);
    });
    if(cell)point=inspectMapPoint(data,inspection,{at:t+(z.native?0:data.timeStep/2),price:(cell.low+cell.high)/2,pixelsPerMs});
   }
  }
  if(!z.full&&!point.gap){point.mask&=z.mask;if(count(point.mask)<minimum)point.mask=0;}hover={point,x,y,pinned:hover?.pinned===true};paintHover();}
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 canvas.onpointermove=e=>{
  const b=canvas.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top,z=geometry;
  if(drag&&drag.id===e.pointerId){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.moved||=Math.hypot(dx,dy)>4;if(!drag.moved)return;e.preventDefault();clearHover();
   if(drag.kind==='time-scale'){timeWindow=zoomTimeWindow(drag.view,drag.extent,Math.exp(clamp(-dx/drag.pw*3,-5,5)),drag.anchor);$('[data-map-period]').value='custom';}
   else if(drag.kind==='price-scale'){priceWindow=scalePriceWindow(drag.price,Math.exp(clamp(dy/drag.ph*3,-5,5)),drag.anchor,Math.max((data.lattice?.step??data.binSize??1)/2,.000001));$('[data-map-range]').value='custom';}
   else{const span=drag.view.finish-drag.view.start;timeWindow=clampTimeWindow({start:drag.view.start-dx/drag.pw*span,finish:drag.view.finish-dx/drag.pw*span},drag.extent);$('[data-map-period]').value='custom';drag.priceMoved||=Math.abs(dy)>4;if(drag.priceMoved){const offset=dy/drag.ph*(drag.price.hi-drag.price.lo),lo=Math.max(0,drag.price.lo+offset);priceWindow={lo,hi:lo+drag.price.hi-drag.price.lo};$('[data-map-range]').value='custom';}}
   draw();return;
  }
  canvas.style.cursor=z?(x>z.left+z.pw?'ns-resize':y>z.top+z.ph?'ew-resize':'crosshair'):'default';if(!hover?.pinned)inspectAt(x,y);
 };
 canvas.onpointerdown=e=>{
  if(e.button!==0||!geometry||drag)return;const b=canvas.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top,z=geometry;if(x<z.left||y<z.top)return;canvas.focus({preventScroll:true});
  const kind=x>z.left+z.pw?'price-scale':y>z.top+z.ph?'time-scale':'pan';drag={id:e.pointerId,kind,x:e.clientX,y:e.clientY,pw:z.pw,ph:z.ph,view:{start:z.start,finish:z.finish},price:{lo:z.lo,hi:z.hi},extent:z.extent,anchor:kind==='price-scale'?clamp((y-z.top)/z.ph,0,1):clamp((x-z.left)/z.pw,0,1),moved:false};canvas.setPointerCapture(e.pointerId);
 };
 canvas.onpointerup=e=>{const done=drag;if(!done||done.id!==e.pointerId)return;drag=null;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);if(!done.moved&&done.kind==='pan'){const b=canvas.getBoundingClientRect();inspectAt(e.clientX-b.left,e.clientY-b.top);if(hover){hover.pinned=true;paintHover();}}};
 canvas.onlostpointercapture=e=>{if(drag?.id===e.pointerId)drag=null;};
 canvas.onpointerleave=()=>{if(!drag&&!hover?.pinned)clearHover();};canvas.onpointercancel=()=>{drag=null;clearHover();};canvas.onblur=()=>{if(!drag&&!hover?.pinned)clearHover();};
 const wheel=e=>{if(!geometry)return;e.preventDefault();e.stopPropagation();drag=null;const b=canvas.getBoundingClientRect(),z=geometry,x=e.clientX-b.left,y=e.clientY-b.top,mult=e.deltaMode===1?16:e.deltaMode===2?z.ph:1,delta=clamp(e.deltaY*mult,-300,300);
  if(x>z.left+z.pw||e.shiftKey)zoomPrice(Math.exp(delta*.003),clamp((y-z.top)/z.ph,0,1));
  else if(Math.abs(e.deltaX)>Math.abs(e.deltaY)){clearHover();const offset=e.deltaX*mult/z.pw*(z.finish-z.start);timeWindow=clampTimeWindow({start:z.start+offset,finish:z.finish+offset},z.extent);$('[data-map-period]').value='custom';draw();}
  else zoomTime(Math.exp(delta*.003),clamp((x-z.left)/z.pw,0,1));
 };
 canvas.addEventListener('wheel',wheel,{passive:false});canvas.ondblclick=e=>{e.preventDefault();resetView();};
 tip.onclick=e=>{if(e.target.closest('[data-map-tip-close]'))clearHover();};tip.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();clearHover();canvas.focus({preventScroll:true});}};
 canvas.onkeydown=e=>{if(['+','=','-','0'].includes(e.key)){e.preventDefault();e.stopPropagation();if(e.key==='0')resetView();else zoomTime(e.key==='-'?1.25:.8);return;}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();clearHover();return;}if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)||!geometry||!data)return;e.preventDefault();e.stopPropagation();const z=geometry,times=(data.times??[...inspection.rows.keys()]).filter(t=>t>=z.start&&t<z.finish).sort((a,b)=>a-b);if(!times.length)return;
  let at=hover?.point?.t??times.at(-1),p=hover?.point?.price??mapReference(data);if(['ArrowLeft','ArrowRight'].includes(e.key)){let i=times.findIndex(t=>t>=at);if(i<0)i=times.length-1;at=times[Math.max(0,Math.min(times.length-1,i+(e.key==='ArrowRight'?1:-1)))];}else p+=(e.key==='ArrowUp'?1:-1)*(data.lattice?.step??data.binSize??(asset==='ETH'?1:25));
  const x=z.left+((at+(z.native?0:data.timeStep/2))-z.start)/(z.finish-z.start)*z.pw,y=Math.max(z.top,Math.min(z.top+z.ph,z.top+(z.hi-p)/(z.hi-z.lo)*z.ph));inspectAt(Math.min(z.left+z.pw-.001,x),y);
 };
 canvas.setAttribute('aria-describedby','coters-map-tooltip');canvas.setAttribute('aria-keyshortcuts','ArrowLeft ArrowRight ArrowUp ArrowDown Escape + - 0');
 const observer=new ResizeObserver(draw);observer.observe(canvas);container.querySelectorAll('[data-map-asset]').forEach(b=>b.classList.toggle('active',b.dataset.mapAsset===asset));const timer=setInterval(()=>{if(!document.hidden&&!refreshing)void client.load(asset,venue);},15000);paintDetails();void client.load(asset,venue);
 return {getBroadcastState(){return {asset,venue,period,range,minimum,timeWindow,priceWindow};},applyBroadcastState(value){const changed=asset!==value.asset||venue!==value.venue;asset=value.asset;venue=value.venue;period=value.period;range=value.range;minimum=value.minimum;timeWindow=value.timeWindow;priceWindow=value.priceWindow;container.querySelectorAll('[data-map-asset]').forEach(b=>b.classList.toggle('active',b.dataset.mapAsset===asset));$('[data-map-period]').value=String(period);$('[data-map-range]').value=String(range);$('[data-map-minimum]').value=String(minimum);if(changed){data=null;inspection=indexMap(null);void client.load(asset,venue);}paintDetails();draw();},dispose(){disposed=true;clearHover();clearDetails();tip.remove();client.dispose();refreshController?.abort();clearInterval(timer);observer.disconnect();container.onclick=null;container.onchange=null;canvas.onpointermove=null;canvas.onpointerdown=null;canvas.onpointerleave=null;canvas.onpointercancel=null;canvas.onpointerup=null;canvas.onlostpointercapture=null;canvas.ondblclick=null;canvas.removeEventListener('wheel',wheel);canvas.onblur=null;canvas.onkeydown=null;}};
}
