import {spotHistory,spotRange,spotMarket,hourMs} from "../src/lib/eventSpotHistory.ts";
import assert from "node:assert/strict";
import { buildTrace, buildVenueTrace, fiveMinutes as step, traceRange } from "../src/lib/eventPriceTrace.ts";
const eventAt = Date.parse("2026-11-20T11:30:35Z");
const range = traceRange("published",eventAt), first=range.start;
const stamp = t=>new Date(t).toISOString();
function windowAt(at,value,observed) {
  return {start_at:stamp(at-step),end_at:stamp(at),observed_at:stamp(observed),rune_per_asset:value,aggregated_until:stamp(at)};
}
const observed=eventAt+10*86400000;
const rows=[windowAt(first+step,2,observed),windowAt(first+step,3,observed+1),
  windowAt(first+3*step,4,observed),windowAt(first+4*step,0,observed),
  {...windowAt(first+5*step,5,observed),aggregated_until:null},windowAt(first+6*step,9,first)];
const frame={...range,eventAt,detectedAt:observed,precise:true,anchor:"published"};
assert.deepEqual(buildTrace(rows,frame,observed+1).points.map(p=>[p.at,p.value]),[[first+step,3],[first+3*step,4]]);
assert.deepEqual(buildTrace(rows,{...frame,precise:false},observed+1).points.map(p=>p.value),[0,1]);
assert.deepEqual(buildTrace(rows,frame,observed-1).points,[]);
assert.equal(buildTrace(rows,frame,observed).points[0].value,2);
const venueBar={...windowAt(first+step,2,observed),venue_close:9,volume:1};
for(const precise of [true,false]){
  const scope={...frame,precise};
  assert.equal(buildTrace([venueBar],scope,observed).points.length,1);
  for(const volume of [0,-1,NaN]) assert.deepEqual(buildTrace([{...venueBar,volume}],scope,observed).points,[]);
  assert.deepEqual(buildTrace([{...venueBar,aggregated_until:stamp(observed+1)}],scope,observed).points,[]);
}
const baseline=Math.floor(eventAt/step)*step;
const sequence=Array.from({length:5},(_,i)=>windowAt(baseline+i*step,100+i,observed));
const preview=buildTrace(sequence,{...frame,precise:false},observed);
assert.ok(Math.abs(preview.comparison.percent-4)<1e-9);
assert.equal(preview.comparison.start,baseline);assert.equal(preview.comparison.end,baseline+4*step);
assert.equal(buildTrace(sequence.filter((_,i)=>i!==2),{...frame,precise:false},observed).comparison,undefined);
assert.equal(buildTrace([],{...frame,eventAt:null}).eventAt,null);
assert.equal(traceRange("latest",first).end,first);
assert.ok(eventAt>range.start && eventAt<range.end);
console.log("Event marker time, revisions, precise vs Basic values, closed windows and missing intervals passed");
const checkedAt=stamp(observed);
const storedFrame={
  checked_at:checkedAt, complete:false, error_code:null,
  bars:{
    [stamp(first)]:{close:9, volume:4, observed:checkedAt},
    [stamp(first+step)]:{close:8, volume:0, observed:checkedAt},
    [stamp(first+2*step)]:{close:7, volume:1, observed:stamp(observed+1)}
  }
};
const venueTrace=(updates,age=0,precise=true)=>buildVenueTrace({...storedFrame,...updates},eventAt,eventAt+1000,precise,observed+age);
assert.equal(venueTrace({},2*step-1).venueCollection.delayed,false);
assert.equal(venueTrace({},2*step).venueCollection.delayed,true);
const interrupted=venueTrace({error_code:"http_429"},100);
assert.deepEqual(interrupted.venueCollection,{checkedAt,complete:false,delayed:true});
assert.deepEqual(interrupted.points,[{at:first+step,value:9,observed:checkedAt,volume:4}]);
assert.deepEqual(venueTrace({},100,false).points,[{at:first+step,value:0,observed:checkedAt}]);
assert.equal(venueTrace({complete:true},365*86400000).venueCollection.delayed,false);
assert.deepEqual(venueTrace({complete:true,bars:{}}).points,[]);
assert.equal(venueTrace({checked_at:null}),null);
assert.equal(venueTrace({checked_at:stamp(observed+1)}),null);
assert.throws(()=>venueTrace({checked_at:null,error_code:"http_503"}),/venue_candles_unavailable/);
console.log("Venue first failure, interrupted collection, stale partials, recovery and empty completed frames passed.");
const {start:hourStart,firstWeek}=spotRange(eventAt);
const market={venue:"upbit",asset:"haedal",quote:"KRW"};
const weekly={week_start:stamp(firstWeek),covered_until:stamp(hourStart+6*hourMs),error_code:null,
  bars:Object.fromEntries([[0,5],[2,9],[3,4]].map(([h,close])=>[stamp(hourStart+h*hourMs),{close,volume:7,observed:stamp(observed)}]))};
assert.deepEqual(spotHistory(market,eventAt,false,true,[weekly],observed).points.map(p=>p.value),[5,9,4]);
const current=hourStart+2*hourMs+30000;
const skewed={...weekly,bars:{
  [stamp(hourStart)]:{close:5,volume:7,observed:stamp(current)},
  [stamp(hourStart+hourMs)]:{close:3,volume:0,observed:stamp(current)},
  [stamp(hourStart+2*hourMs)]:{close:8,volume:4,observed:stamp(current+hourMs)}
}};
const bounded=spotHistory(market,eventAt,false,true,[skewed],current);
assert.equal(bounded.checkedThrough,hourStart+2*hourMs);
assert.deepEqual(bounded.points.map(p=>p.value),[5]);
assert.deepEqual(spotHistory(market,eventAt,false,true,[weekly],current).points,[]);
const basic=spotHistory(market,eventAt,false,false,[weekly],observed);
assert.deepEqual(basic.points.map(p=>p.value),[0,1,-1]);assert.ok(basic.points.every(p=>!("volume" in p)));
assert.equal(spotHistory(market,eventAt,false,true,[]).checkedThrough,null);
assert.equal(spotHistory(market,eventAt,false,true,[weekly],hourStart+6*hourMs+60000).delayed,false);
assert.equal(spotHistory(market,eventAt,false,true,[weekly],hourStart+8*hourMs).delayed,true);
assert.equal(spotHistory(market,eventAt,false,true,[{...weekly,error_code:"http_429"}],eventAt).delayed,true);
const notice={assets:["haedal"],source:"upbit_notices",facts:{chartQuotes:{haedal:"KRW"}}};
assert.deepEqual(spotMarket(notice,"haedal",["upbit_notices"]),market);
assert.equal(spotMarket(notice,"haedal",["binance_notices"]),null);
assert.equal(spotMarket({...notice,source:"project_sol",assets:["sol"]},"sol",[]),null);
console.log("Hourly market identity, license scope, missing hours and Basic redaction passed.");
