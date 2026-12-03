import { collectNoticePrices } from "./event-bithumb-prices.mjs";
import { parseNotice,collectBithumb } from "./event-radar-bithumb.mjs";
import { eventRadarSourceIds } from "../src/lib/eventRadar.ts";
import assert from "node:assert/strict";
import { factor,units,suiPlan,collectBls,collectGovernance } from "./event-radar-factors.mjs";
import { escrowWallets,escrowRecord,collectEscrows } from "./event-radar-escrow.mjs";
import { collectCliffs } from "./event-radar-cliffs.mjs";
import { collectArbVesting } from "./event-radar-arb-vesting.mjs";

const t=Date.parse("2026-11-29T14:00:00Z");
const wallet="r9UUEXn3cx2seufBkDa8F86usfjWM6HiYp";
assert.deepEqual([...escrowWallets('[[ACCOUNTS]]\naddress = "'+wallet+'"\ndesc = "Ripple Escrow Wallet #02"\n')],[wallet]);
assert.throws(()=>escrowWallets('[[ACCOUNTS]]\ndesc = "unknown"\n'));
const fields={Account:wallet,Destination:wallet,Amount:"100000000000001",FinishAfter:849484800};
const open=escrowRecord(wallet,fields,"A".repeat(64),"B".repeat(64),100,new Date(t).toISOString(),"scheduled");
const finished=escrowRecord(wallet,fields,"A".repeat(64),"C".repeat(64),200,new Date(t+1).toISOString(),"executed");
assert.equal(open.externalId,finished.externalId);
assert.equal(open.facts.amount,"100000000.000001");
assert.equal(open.live,false);
assert.equal(escrowRecord(wallet,{...fields,Amount:{currency:"USD"}},"x","y",1,"","scheduled"),null);
await assert.rejects(collectEscrows({},t,()=>assert.fail("no recurring reads on public server"),{endpoint:"https://s2.ripple.com:51234/"}),/dedicated_xrpl_required/);
assert.equal(units("1000000000000000001",18),"1.000000000000000001");
const rows=suiPlan([{year:2026,month:12,circulatingSupplyValue:150},{year:2026,month:11,circulatingSupplyValue:100},{year:2027,month:2,circulatingSupplyValue:200}],t);
assert.equal(rows[0].facts.delta,"50");
assert.equal(rows[0].facts.effectiveAt,undefined);
assert.equal(rows[2].facts.delta,undefined);
assert.throws(()=>suiPlan([{year:2026,month:13,circulatingSupplyValue:99}],t));
await assert.rejects(collectCliffs({},t,()=>assert.fail(),{}),/license_required/);
const now=new Date(t).toISOString();
const json=value=>new Response(JSON.stringify(value),{headers:{"Content-Type":"application/json"}});
const fallback={EVENT_RADAR_COSMOS_FALLBACK:"publicnode"};
const primary="https://rest.cosmos.directory/cosmoshub";
const replica="https://cosmos-rest.publicnode.com";
const govFetcher=(blockTime,chain="cosmoshub-4",height="71")=>async (url,options)=>{
  if(url.startsWith(primary))return new Response(null,{status:502});
  assert.ok(url.startsWith(replica+"/"));
  if(url.endsWith("/latest"))return json({block:{header:{chain_id:chain,height:"71",time:blockTime}}});
  assert.equal(options.headers["x-cosmos-block-height"],"71");
  return Response.json({proposals:[{id:"100",status:"PROPOSAL_STATUS_PASSED",submit_time:"2026-11-01T12:00:00Z",title:"Proposal"}]},{headers:{"x-cosmos-block-height":height}});
};
const gov=await collectGovernance({},t,govFetcher(now),fallback);
assert.equal(gov.transport,"cosmos-rest.publicnode.com");
assert.equal(gov.items[0].url,primary+"/cosmos/gov/v1/proposals/100");
assert.equal(gov.items[0].facts.height,"71");
assert.equal(gov.items[0].live,false);
await assert.rejects(collectGovernance({},t,govFetcher(now),{}),{code:"http_502"});
await assert.rejects(collectGovernance({},t,govFetcher(new Date(t-900000).toISOString()),fallback),{code:"governance_head_stale"});
await assert.rejects(collectGovernance({},t,govFetcher(now,"cosmoshub-3"),fallback),{code:"wrong_governance_chain"});
await assert.rejects(collectGovernance({},t,govFetcher(now,"cosmoshub-4","72"),fallback),{code:"wrong_governance_height"});
await assert.rejects(collectGovernance({},t,async url=>{assert.ok(url.startsWith(primary));return new Response(null,{status:429});},fallback),{code:"http_429"});
const cliff={tokenId:"solana",tokenSymbol:"SOL",listedMethod:"INTERNAL",upcomingEvent:{unlockDate:"2026-12-01T00:00:00Z",
  cliffUnlocks:{totalCliffAmount:100,allocationBreakdown:[{unlockPrecision:"month"}]}}};
const licensed=await collectCliffs({},t,async()=>json({status:true,metadata:{page:1,totalPages:1},data:[cliff,{...cliff,tokenId:"same-symbol"}]}),
  {EVENT_RADAR_TOKENOMIST_KEY:"mock",EVENT_RADAR_TOKENOMIST_LICENSED:"enabled"});
assert.equal(licensed.items.filter(r=>r.facts.status==="plan").length,1);
assert.equal(licensed.items.find(r=>r.externalId==="filecoin").facts.status,"unavailable");
assert.equal(licensed.items[0].facts.period,"2026-12");
const timeHex="0x"+Math.floor(t/1000).toString(16);
const numbers={"0x9852595c":200n,"0x810ec23b":300n,"0xbe9a6555":1600000000n,"0x0fb5a6b4":126230400n,"0x313ce567":18n};
const block={number:"0x3344",hash:"0x"+"a".repeat(64),timestamp:timeHex};
const makeRpc=chain=>async(_,opts)=>{
  const {method,params}=JSON.parse(opts.body);
  if(method==="eth_chainId") return json({result:chain});
  if(method==="eth_getBlockByNumber") return json({result:block});
  assert.equal(method,"eth_call");assert.equal(params[1],block.number);
  return json({result:"0x"+numbers[params[0].data.slice(0,10)].toString(16).padStart(64,"0")});
};
const arb=(await collectArbVesting({},t,makeRpc("0xa4b1"))).items[0];
assert.equal(arb.facts.amount,"0.0000000000000001");
assert.equal(arb.facts.height,"13124");
await assert.rejects(collectArbVesting({},t,makeRpc("0x1")),/wrong_arb_chain/);
const rawSeries=["CUSR0000SA0","CUSR0000SA0L1E","WPSFD4","WPSFD49116","LNS14000000","CES0000000001","CES0500000003"];
const bls=await collectBls({},t,async()=>json({status:"REQUEST_SUCCEEDED",Results:{series:rawSeries.map((seriesID,i)=>({seriesID,
  data:[{year:"2026",period:"M10",value:i===0?"-":"1.5"},{year:"2026",period:"M13",value:"99"}]}))}}));
assert.equal(bls.items.length,1);
assert.equal(bls.items[0].facts.metrics.CUSR0000SA0,undefined);
assert.equal(bls.items[0].facts.metrics.LNS14000000,"1.5");
assert.equal(factor("atom","1","test","source",now,{}).live,false);
console.log("Price factors: validated custody and chain, raw-unit precision, month-only schedules, forecast withdrawal, license gates and finalized ARB accounting passed.");

const listing={categories:["마켓 추가"],title:"비트웨이(BTW) 원화 마켓 추가 (거래 오픈 오후 10시 예정)",
  pc_url:"https://feed.bithumb.com/notice/1655883",published_at:"2026-11-27 13:52:29",modified_at:"2026-11-27 19:55:03"};
const notice=(categories,title)=>parseNotice({...listing,categories,title},t);
assert.equal(parseNotice(listing,t).published,"2026-11-27T04:52:29.000Z");
assert.deepEqual(parseNotice(listing,t).assets,["btw"]);
assert.equal(notice(["마켓 추가"],"비트웨이(BTW) 원화 마켓 추가").facts.status,"krw_listing");
assert.equal(notice(["거래지원종료"],"시빅(CVC) 거래지원 종료").facts.status,"delisting_notice");
assert.equal(notice(["거래지원종료"],"시빅(CVC) 거래지원 종료 철회").facts.status,"notice_revision");
assert.deepEqual(notice(["거래유의"],"시빅(CVC), 레이(REI) 거래유의종목 지정").assets,["cvc","rei"]);
assert.deepEqual(notice(["입출금"],"테조스(XTZ) 입출금 일시 중지 안내").assets,["xtz"]);
assert.equal(notice(["입출금"],"테조스(XTZ) 입출금 일시 중지 안내").facts.status,"wallet_pause_notice");
assert.deepEqual(notice(["입출금"],"다른 체인(XTZ) 입출금 일시 중지 안내").assets,[]);
assert.equal(notice(["입출금"],"바빌론(BABY) 입출금 일시 중지 안내 (11/27 재개)").facts.status,"wallet_resumption_notice");
assert.equal(notice(["거래유의"],"시빅(CVC) 거래유의종목 지정 및 레이(REI) 거래지원 종료").facts.status,"review");
assert.deepEqual(notice(["입출금"],"다른이름(AI) 입출금 일시 중지 안내").assets,[]);
assert.deepEqual(notice(["이벤트"],listing.title+" 기념 에어드랍").assets,[]);
assert.throws(()=>parseNotice({...listing,pc_url:"https://example.org/notice/1655883"},t));
assert.throws(()=>parseNotice({...listing,published_at:"2026-02-30 10:22:00"},t));
assert.throws(()=>parseNotice({...listing,modified_at:"2030-11-27 10:22:00"},t));
assert.equal(parseNotice({...listing,modified_at:"2026-11-27 09:00:00"},t).updated,parseNotice(listing,t).published);
const firstWindow=await collectBithumb({},t,async()=>Response.json([listing]));
assert.equal(firstWindow.items[0].live,false);
const missing=await collectBithumb({lastSuccess:"2026-11-25T09:00:00Z"},t,async()=>Response.json(
  Array.from({length:20},(_,i)=>({...listing,pc_url:"https://feed.bithumb.com/notice/"+(200+i)}))));
assert.ok(missing.gap && missing.items.every(i=>!i.live));
const pub={EVENT_RADAR_MODE:"published",EVENT_RADAR_PUBLIC_SOURCES:"bithumb_notices"};
assert.ok(!eventRadarSourceIds(pub).includes("bithumb_notices"));
assert.ok(eventRadarSourceIds({...pub,EVENT_RADAR_BITHUMB_DISPLAY_RIGHTS:"enabled"}).includes("bithumb_notices"));
console.log("Bithumb identity, KRW listing, wallet reopening, mixed and promotional notices, source clocks, window gaps and publication gate passed.");
const when="2026-11-27T03:05:00Z", job={asset:"tia",published:when};
const candle={market:"KRW-TIA",unit:5,candle_date_time_utc:"2026-11-27T03:00:00",candle_date_time_kst:"2026-11-27T12:00:00",
 timestamp:Date.parse("2026-11-27T03:04:59Z"),trade_price:452,candle_acc_trade_volume:13.5};
const frames=rows=>collectNoticePrices(job,t,async url=>{
  assert.equal(url.searchParams.get("to"),"2026-11-27T13:10:00");
  return Response.json(rows);
});
assert.deepEqual((await frames([candle])).bars,[{start:"2026-11-27T03:00:00.000Z",close:452,volume:13.5}]);
assert.deepEqual((await frames([])).bars,[]);
for(const invalid of [{market:"KRW-BTC"},{unit:1},{trade_price:0},{candle_acc_trade_volume:null},{candle_date_time_kst:"2026-11-27T03:00:00"}])
  await assert.rejects(frames([{...candle,...invalid}]));
await assert.rejects(frames([candle,candle]));
await assert.rejects(collectBithumb({},t,async()=>new Response(null,{status:302,headers:{location:"https://unrelated.example/v1/notices?count=20"}})));
console.log("Venue, candle unit, KST query, UTC alignment, turnover versus volume, missing bars and redirect checks passed.");
