import assert from "node:assert/strict";
import { binanceDirectory } from "./event-binance-directory.mjs";
import { binanceAssetId,eventAssetSymbol,isBinanceAsset } from "../src/lib/eventRadar.ts";
import { binanceNoticeIdentities } from "./event-exchange-listings.mjs";
import { upbitDirectory } from "./event-upbit-directory.mjs";
import { readSpotBars } from "./event-bithumb-prices.mjs";
import { upbitNoticeIdentities,parseUpbit,parseBinance,collectUpbit,collectBinance,readListingPostponement } from "./event-exchange-listings.mjs";
import { collectNoticePrices } from "./event-bithumb-prices.mjs";
import { eventRadarSourceIds } from "../src/lib/eventRadar.ts";

const stamp=Date.UTC(2026,9,15),uuid="00000000-0000-4000-8000-000000000001";
const tr=(name,q)=>"<tr><td>"+name+"</td><td>"+q+"</td></tr>";
const up={uuid,category:"거래",share_url:"https://www.upbit.com/service_center/notice?id="+uuid+"&view=share",
  title:"로켓풀(RPL), 오로치네트워크(ON) 신규 거래지원 안내",first_listed_at:stamp,listed_at:stamp+1000,
  body:"<table><tr><th>마켓</th></tr>"+tr("로켓풀(RPL)","BTC, USDT")+tr("오로치네트워크(ON)","KRW, BTC, USDT")+"</table>"};
const item=parseUpbit(up,stamp+2000);
assert.deepEqual(item.assets,["on","rpl"]);
assert.deepEqual(item.facts.chartQuotes,{on:"KRW",rpl:"USDT"});
assert.notEqual(item.published,item.updated);
assert.deepEqual(parseUpbit({...up,title:"다른자산(ON) 신규 거래지원 안내"},stamp).assets,[]);
assert.deepEqual(parseUpbit({...up,title:up.title+" (취소)"},stamp).assets,[]);
assert.throws(()=>parseUpbit({...up,share_url:"https://example.test/"},stamp));
const warning={...up,title:"비트코인(BTC) 거래 유의 종목 지정 기간 연장 안내",body:"<p>비트코인(BTC)</p><p>대상 페어 : BTC/KRW, BTC/USDT</p><p>비교 BTC/BTC</p>"};
assert.deepEqual(parseUpbit(warning,stamp+2000).facts.noticeMarkets,{btc:["KRW","USDT"]});
assert.equal(parseUpbit(warning,stamp+2000).facts.status,"warning_extended");
assert.deepEqual(parseUpbit({...warning,body:"비트코인(BTC) 대상 페어 : ETH/KRW (참고 BTC/USDT)"},stamp+2000).assets,[]);
assert.deepEqual(parseUpbit({...warning,title:"다른 이름(BTC) 거래 유의 종목 지정 안내"},stamp+2000).assets,[]);
const priorLink="[비트코인(BTC) 거래 유의 종목 지정 안내](https://www.upbit.com/service_center/notice?id=12345&view=share)";
const priorFrom=link=>parseUpbit({...warning,body:warning.body+"\n"+link},stamp+2000).priorWarning;
assert.equal(priorFrom(priorLink),"12345");
for (const ambiguous of [
  priorLink.replace("비트코인(BTC)","이더리움(ETH)"),
  priorLink.replace("www.upbit.com","www.upbit.com.example.test"),
  priorLink.replace("12345",uuid),
  priorLink+"\n"+priorLink.replace("12345","67890")
]) assert.equal(priorFrom(ambiguous),undefined);
const market={market:"KRW-META",korean_name:"메타디움",english_name:"Metadium"};
assert.deepEqual(upbitDirectory([market,{...market,market:"BTC-META"}]),[{symbol:"META",name:"메타디움",alias:"Metadium",quotes:["BTC","KRW"]}]);
assert.throws(()=>upbitDirectory([market,market]),/invalid_upbit_market/);
assert.throws(()=>upbitDirectory([market,{...market,market:"BTC-META",korean_name:"다른 코인"}]),/ambiguous_upbit_market/);
const exchangeRow={symbol:"META",name:"메타디움",asset_id:"upbit-meta",quotes:["KRW"]};
const meta={...up,title:"메타디움(META) KRW, USDT 마켓 디지털 자산 추가",body:"<table><tr><th>마켓</th></tr>"+tr("메타디움(META)","KRW, USDT")+"</table>"};
assert.deepEqual(parseUpbit(meta,stamp,upbitNoticeIdentities([exchangeRow])).assets,["upbit-meta"]);
const legacy={...meta,id:1004,uuid:"955880118",share_url:"https://www.upbit.com/service_center/notice?id=955880118&view=share"};
const historic=await collectUpbit({lastSuccess:new Date(stamp).toISOString()},stamp,async url=>{
  if (url.endsWith("/1004")) return Response.json({data:legacy});
  assert.equal(new URL(url).searchParams.get("page"),"2");
  return Response.json({data:{notices:[{id:1004,uuid:legacy.uuid,title:legacy.title,first_listed_at:new Date(stamp).toISOString()}]}});
},upbitNoticeIdentities([exchangeRow]),2);
const collectedAt=stamp+2*3600000;
async function normalUpbit(modified) {
  const result=await collectUpbit({lastSuccess:new Date(collectedAt-300000).toISOString()},collectedAt,async url=>
    Response.json({data:url.endsWith("/1004")?{...legacy,listed_at:modified}:{notices:[{id:1004,uuid:legacy.uuid,title:legacy.title,first_listed_at:new Date(stamp).toISOString()}]}}),upbitNoticeIdentities([exchangeRow]));
  return result.items[0].live;
}
assert.equal(await normalUpbit(stamp+1000),false);
assert.equal(await normalUpbit(collectedAt-1000),true);
assert.equal(historic.items[0].live,false);assert.equal(historic.items[0].externalId,legacy.uuid);
assert.throws(()=>parseUpbit({...legacy,uuid:"001"},stamp),/invalid_upbit_identity/);
assert.deepEqual(parseUpbit(meta,stamp,upbitNoticeIdentities([{...exchangeRow,conflict:true}])).assets,[]);
await readSpotBars({venue:"upbit",asset:"upbit-meta",quote:"KRW",start:stamp,end:stamp+300000,minutes:5},stamp+600000,async u=>{
  assert.equal(u.searchParams.get("market"),"KRW-META");return Response.json([]);
});
await assert.rejects(readSpotBars({venue:"binance",asset:"upbit-meta",quote:"USDT",start:stamp,end:stamp+300000,minutes:5},stamp+600000),/invalid_market/);
const body=lines=>JSON.stringify({node:"root",child:lines.map(text=>({tag:"p",child:[{text}]}))});
const bin={code:"a".repeat(32),firstCatalogId:161,title:"Notice of Removal of Spot Trading Pairs - 2026-10-20",
  publishDate:stamp,lastUpdateTime:0,body:body(["Binance will remove and cease trading on the following spot trading pairs:",
  "At 2026-10-20 03:00 (UTC): GAS/TRY and HBAR/BNB","Further information on HIVE/USDT"] )};
assert.deepEqual(parseBinance(bin,161,stamp).facts.noticeMarkets,{gas:["TRY"],hbar:["BNB"]});
const visited=[];
const binanceHistory=await collectBinance({lastSuccess:new Date(stamp).toISOString()},stamp,async url=>{
  const query=new URL(url).searchParams;
  if (query.get("articleCode")) return Response.json({data:{...bin,id:12}});
  const catalogId=Number(query.get("catalogId"));
  assert.equal(query.get("pageNo"),"2");
  visited.push(catalogId);
  const articles=catalogId===161?[{id:12,code:bin.code,title:bin.title,releaseDate:bin.publishDate}]:[];
  return Response.json({data:{catalogs:[{catalogId,articles}]}});
},undefined,2);
assert.deepEqual(visited,[48,161,49]);
assert.equal(binanceHistory.items.length,1);
assert.equal(binanceHistory.items[0].live,false);
assert.deepEqual(binanceHistory.items[0].assets,["gas","hbar"]);
await assert.rejects(collectBinance({},stamp,()=>assert.fail("unexpected request"),undefined,-1),/invalid_history_page/);
assert.equal(parseBinance(bin,161,stamp).facts.status,"spot_pair_removal");
assert.deepEqual(parseBinance({...bin,title:"Binance Futures Will Delist GASUSDT"},161,stamp).assets,[]);
assert.deepEqual(parseBinance({...bin,body:body(["At 2026-10-20 03:00 (UTC): GAS/TRY"])},161,stamp).assets,[]);
assert.throws(()=>parseBinance(bin,48,stamp));
const catalogRow={id:"42",assetCode:"牛来",assetName:"测试",createTime:stamp-1000,test:0,isLegalMoney:false};
const exchangePair={symbol:"牛来USDT",baseAsset:"牛来",quoteAsset:"USDT",status:"TRADING",isSpotTradingAllowed:true};
const snapshot=binanceDirectory([catalogRow],{symbols:[exchangePair]},stamp);
const id=binanceAssetId("牛来"),names=binanceNoticeIdentities(snapshot.map(r=>({...r,asset_id:id})));
assert.equal(eventAssetSymbol(id),"牛来");assert.equal(isBinanceAsset("binance-utf8-41"),false);
assert.throws(()=>binanceDirectory([catalogRow,{...catalogRow,id:"57"}],{symbols:[exchangePair]},stamp),/ambiguous/);
assert.throws(()=>binanceDirectory([{...catalogRow,tags:["bStocks"]}],{symbols:[exchangePair]},stamp),/product_identity/);
assert.throws(()=>binanceDirectory([{...catalogRow,isLegalMoney:true}],{symbols:[exchangePair]},stamp),/empty_binance/);
const notice=pair=>({...bin,body:body(["Binance will remove and cease trading on the following spot trading pairs:","At 2026-10-20 03:00 (UTC): "+pair])});
assert.deepEqual(parseBinance(notice("牛来/USDT"),161,stamp,names).assets,[id]);
assert.deepEqual(parseBinance(notice("牛来/BTC"),161,stamp,names).assets,[]);
assert.deepEqual(parseBinance({...notice("牛来/USDT"),publishDate:stamp-2000},161,stamp,names).assets,[]);
await readSpotBars({venue:"binance",asset:id,quote:"USDT",start:stamp,end:stamp+300000,minutes:5},stamp+600000,async url=>{assert.equal(url.searchParams.get("symbol"),"牛来USDT");return Response.json([]);});
const token={...snapshot[0],name:"Example（bStocks）",asset_id:"binance-foob",symbol:"FOOB"};
const bstock={...bin,firstCatalogId:48,title:"Binance Exchange Adds New bStocks Trading Pairs on Binance Spot/Convert - 2026-10-20",
  body:body(["Binance Exchange will open trading services for the bStocks Example (FOOB) trading pairs","Trading pairs: FOOB/USDT at 2026-10-20 10:00 (UTC)","Withdrawals open at 2026-10-20 13:00 (UTC)"])};
const bd=binanceNoticeIdentities([token]), bs=parseBinance(bstock,48,stamp,bd);
const named={...bstock,title:bstock.title.replace("New bStocks","Example (FOOB) bStocks"),body:bstock.body.replace("Trading pairs:","Trading pair:")};
assert.deepEqual(parseBinance(named,48,stamp,bd).assets,["binance-foob"]);
assert.deepEqual(parseBinance({...named,title:named.title.replace("Example (FOOB)","Other (FOOB)")},48,stamp,bd).assets,[]);
assert.deepEqual(parseBinance({...named,title:bstock.title.replace("Trading Pairs on","Trading Pair on")},48,stamp,bd).assets,["binance-foob"]);
assert.deepEqual(bs.assets,["binance-foob"]);assert.equal(bs.facts.effectiveAt,"2026-10-20T10:00:00.000Z");
assert.deepEqual(parseBinance({...bstock,body:bstock.body.replace("Example (FOOB)","Other (FOOB)")},48,stamp,bd).assets,[]);
assert.deepEqual(parseBinance({...bstock,body:bstock.body.replace("Trading pairs:","Convert:")},48,stamp,bd).assets,[]);
assert.deepEqual(parseBinance(bstock,48,stamp,binanceNoticeIdentities([{...token,conflict:true}])).assets,[]);
// Catalog candidates have an exchange identity but no observed spot market.
const candidates=[];
binanceDirectory([catalogRow,{...catalogRow,id:"1906",assetCode:"FOOB",assetName:token.name,tags:["bStocks","newListing"]}],{symbols:[exchangePair]},stamp,candidates);
assert.deepEqual(candidates.map(c=>[c.symbol,c.providerId]),[["FOOB","1906"]]);
const hkMeta={...catalogRow,id:"1907",assetCode:"MINIMAXB",assetName:"Minimax (bStocks) - HK 00100",tags:["bStocks"]};
const hkCandidates=[];
binanceDirectory([catalogRow,hkMeta],{symbols:[exchangePair]},stamp,hkCandidates);
assert.deepEqual(hkCandidates.map(c=>[c.symbol,c.providerId]),[["MINIMAXB","1907"]]);
const unverifiedProducts=[];
binanceDirectory([catalogRow,{...hkMeta,assetName:"Minimax (bStocks) - HK 100"}],{symbols:[exchangePair]},stamp,unverifiedProducts);
assert.deepEqual(unverifiedProducts,[]);
const hkDir=binanceNoticeIdentities([{...token,symbol:"MINIMAXB",asset_id:"binance-minimaxb",name:hkMeta.assetName,quotes:[],pretrade:true,providerId:"1907"}]);
const hkNotice={...bstock,title:bstock.title.replace("New bStocks","New Tencent, Minimax, and Z.AI bStocks"),
  body:body(["Binance Exchange will open trading and Rebalancing Bots services for the Tencent (TENCENTB), Minimax (MINIMAXB) and Z.AI (ZHIPUB) bStocks trading pairs according to the following schedule:",
    "Trading pairs: TENCENTB/USDT, MINIMAXB/USDT, and ZHIPUB/USDT at 2026-10-20 10:00 (UTC)"])};
const hk=parseBinance(hkNotice,48,stamp,hkDir);
assert.deepEqual(hk.assets,["binance-minimaxb"]);
assert.equal(hk.facts.noticeProduct,"bstocks");
assert.equal(hk.plannedAssets[0].name,hkMeta.assetName);
assert.deepEqual(parseBinance({...hkNotice,body:hkNotice.body.replace("Minimax (MINIMAXB)","Other (MINIMAXB)")},48,stamp,hkDir).assets,[]);
assert.deepEqual(parseBinance({...hkNotice,title:hkNotice.title.replace("Minimax","Other")},48,stamp,hkDir).assets,[]);
const pending=binanceNoticeIdentities([{...token,quotes:[],pretrade:true,providerId:"1906"}]);
const early=parseBinance(named,48,stamp,pending);
assert.equal(early.plannedAssets[0].id,token.asset_id);
assert.deepEqual(early.facts,parseBinance(named,48,stamp,bd).facts);
assert.deepEqual(parseBinance({...named,body:named.body.replace("Example (FOOB)","Other (FOOB)")},48,stamp,pending).assets,[]);
assert.deepEqual(parseBinance(notice("FOOB/USDT"),161,stamp,pending).assets,[]);
const coin=binanceNoticeIdentities([{...token,name:"Example",quotes:[],pretrade:true,providerId:"1907"}]);
const opening={...named,title:"Binance Will List Example (FOOB)",body:body(["Binance will list Example (FOOB) and open trading for the following spot trading pairs at 2026-10-20 10:00 (UTC).","New Spot Trading Pairs: FOOB/USDT"])};
assert.equal(parseBinance(opening,48,stamp,coin).facts.effectiveAt,early.facts.effectiveAt);
assert.deepEqual(parseBinance({...opening,body:opening.body.replace("open trading","open withdrawals")},48,stamp,coin).assets,[]);
const original={...bin,firstCatalogId:48,title:"Binance Will List Predict (PREDICT) with Seed Tag Applied",body:body(["New Spot Trading Pairs: PREDICT/USDT"])};
const postponed={...bin,firstCatalogId:49,code:"b".repeat(32),title:"Predict (PREDICT) Listing Will Be Postponed",publishDate:stamp+1000};
const anchor={tag:"a",attr:{href:"https://www.%suffixOrigin%/%locale%/support/announcement/detail/"+original.code},child:[{text:original.title}]};
function postponeBody(link) {return JSON.stringify({child:[{tag:"p",child:[{text:"The trading start time for Predict (PREDICT) will be postponed until further notice."}]},link]});}
postponed.body=postponeBody(anchor);
const linked=await readListingPostponement(postponed,stamp+2000,async code=>{assert.equal(code,original.code);return original;});
assert.deepEqual(linked.map(r=>r.externalId),[original.code,postponed.code]);
assert.equal(linked[1].relatedListing,original.code);
assert.deepEqual(await readListingPostponement({...postponed,body:postponeBody({...anchor,attr:{href:"https://example.test/"+original.code}})},stamp+2000,()=>assert.fail()),[]);
assert.deepEqual(await readListingPostponement(postponed,stamp+2000,async()=>({...original,title:"Binance Will List Other (PREDICT)"})),[]);
const job={source:"binance_notices",asset:"hbar",quote:"BNB",published:new Date(stamp).toISOString()};
const kline=[stamp,"1","1","1","0.00011","35",stamp+299999,"0",2,"0","0","0"];
const get=async rows=>collectNoticePrices(job,stamp+7200000,async url=>{
  assert.equal(url.searchParams.get("symbol"),"HBARBNB");
  return Response.json(rows);
});
assert.equal((await get([kline])).bars[0].volume,35);
assert.equal((await get([[...kline.slice(0,5),"0",...kline.slice(6,8),0,...kline.slice(9)]])).bars.length,0);
await assert.rejects(get([kline,kline]));
const rejectedMarket=async()=>new Response(null,{status:400});
const later=stamp+3*86400000;
assert.deepEqual(await collectNoticePrices(job,later,rejectedMarket),{error:"http_400",retryAt:new Date(later+86400000).toISOString()});
await assert.rejects(collectNoticePrices(job,stamp+7200000,rejectedMarket),{code:"http_400"});
const unavailableMarket=async()=>new Response(null,{status:404});
for (const source of ["upbit_notices","bithumb_notices"]) {
  const historical={...job,source,asset:"btc",quote:"KRW"};
  assert.deepEqual(await collectNoticePrices(historical,later,unavailableMarket),{error:"http_404",retryAt:new Date(later+86400000).toISOString()});
  await assert.rejects(collectNoticePrices(historical,stamp+7200000,unavailableMarket),{code:"http_404"});
  await assert.rejects(collectNoticePrices(historical,later,rejectedMarket),{code:"http_400"});
}
// An outage spanning the newest page must fetch the next page before resuming live delivery.
const indexRows=Array.from({length:20},(_,i)=>({id:i+1,uuid:"00000000-0000-4000-8000-"+String(i).padStart(12,"0"),first_listed_at:new Date(stamp+i*1000).toISOString(),title:"거래 유의 종목 지정"}));
const pages=[];
const recovered=await collectUpbit({lastSuccess:new Date(stamp-1).toISOString()},stamp+60000,async url=>{
  const page=new URL(url).searchParams.get("page");pages.push(page);
  return Response.json({data:{notices:page==="1"?indexRows:[]}});
});
assert.deepEqual(pages,["1","2"]);assert.equal(recovered.gap,false);
for (const name of ["upbit","binance"]) {
  const source=name+"_notices",env={EVENT_RADAR_MODE:"published",EVENT_RADAR_PUBLIC_SOURCES:source};
  assert.ok(!eventRadarSourceIds(env).includes(source));
  assert.ok(eventRadarSourceIds({...env,["EVENT_RADAR_"+name.toUpperCase()+"_DISPLAY_RIGHTS"]:"enabled"}).includes(source));
}
console.log("Exchange notice identity, source clocks, multi-market scope, restricted spot clauses, zero-trade gaps and rights gates passed.");
