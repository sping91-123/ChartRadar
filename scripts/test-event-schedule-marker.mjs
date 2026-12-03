import assert from "node:assert/strict";
import {eventScheduleMarker} from "../src/lib/eventScheduleMarker.ts";
const effectiveAt="2026-11-30T12:00:00Z";
for (const [factor,label] of [["stake","스테이킹 종료 예정"],["escrow","에스크로 해제 가능"],["vesting","베스팅 종료 예정"],["governance","투표 종료"]]) {
  assert.deepEqual(eventScheduleMarker({factor,effectiveAt}),{at:Date.parse(effectiveAt),label});
}
assert.match(eventScheduleMarker({factor:"escrow",status:"cancelled",conditional:true,effectiveAt}).label,/취소된/);
assert.match(eventScheduleMarker({factor:"escrow",status:"scheduled",conditional:true,effectiveAt}).label,/조건 충족 시/);
assert.equal(eventScheduleMarker({factor:"circulation",period:"2026-11"}),null);
assert.equal(eventScheduleMarker({factor:"escrow",effectiveAt:"invalid"}),null);
assert.equal(eventScheduleMarker({factor:"exchange_notice",status:"spot_listing",effectiveAt,listingFollowup:{}}).label,"연기 전 거래 시작 예정");
const {listingTradeEvidence,hourMs}=await import("../src/lib/eventSpotHistory.ts");
const at=Date.parse(effectiveAt),release={source:"binance_notices",facts:{status:"spot_listing",effectiveAt,noticeMarkets:{sample:["USDT"]}}};
const history={market:{venue:"binance",asset:"sample",quote:"USDT"},points:[{at},{at:at+hourMs}]};
assert.equal(listingTradeEvidence(release,history,at-1),null);
assert.deepEqual(listingTradeEvidence(release,history,at),{close:null});
assert.deepEqual(listingTradeEvidence(release,history,at+hourMs),{close:at+hourMs});
assert.equal(listingTradeEvidence(release,{...history,market:{...history.market,quote:"BTC"}},at),null);
assert.equal(listingTradeEvidence({...release,facts:{...release.facts,listingFollowup:{}}},history,at),null);
console.log("Schedule marker timestamps, labels, precision and postponement passed.");
