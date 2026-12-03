import { setTimeout as wait } from "node:timers/promises";
import { binanceAssetId,binanceUnderlying,listingAssets } from "../src/lib/eventRadar.ts";
import { jsonRequest } from "./event-radar-sources.mjs";

const upbit = "https://api-manager.upbit.com/api/v1/announcements";
const binance = "https://www.binance.com/bapi/composite/v1/public/cms/article/";
const upbitId = /^(?:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|[1-9]\d{0,11})$/;
const article = /^[a-f\d]{32}$/;
// Existing assets verified against both venues' spot market directories.
const shared=[
  {symbol:"BTC",name:"비트코인",alias:"Bitcoin"},
  {symbol:"ETH",name:"이더리움",alias:"Ethereum"},
  {symbol:"SOL",name:"솔라나",alias:"Solana"},
  {symbol:"XRP",name:"엑스알피",alias:"XRP"},
  {symbol:"BCH",name:"비트코인캐시",alias:"Bitcoin Cash"},
  {symbol:"AVAX",name:"아발란체",alias:"Avalanche"},
  {symbol:"DOT",name:"폴카닷",alias:"Polkadot"},
  {symbol:"STX",name:"스택스",alias:"Stacks"},
  {symbol:"ADA",name:"에이다",alias:"Cardano"},
  {symbol:"DOGE",name:"도지코인",alias:"Dogecoin"},
  {symbol:"ATOM",name:"코스모스",alias:"Cosmos"},
  {symbol:"XLM",name:"스텔라루멘",alias:"Stellar"},
  {symbol:"FIL",name:"파일코인",alias:"Filecoin"},
  {symbol:"ARB",name:"아비트럼",alias:"Arbitrum"},
  {symbol:"SUI",name:"수이",alias:"Sui"}
];
const byVenue = venue => new Map([...shared,...listingAssets.filter(a=>a.venue===venue)].map(a=>[a.symbol,a]));
const korean = byVenue("upbit"), international = byVenue("binance");
const references = {MANTRA:"KRW",HBD:"BTC",EPIC:"USDT",QUICK:"USDT",USDP:"USDT"};
const upAction = /^(.+?\([A-Z0-9]+\)(?:,\s*[^(),]+\([A-Z0-9]+\))*)\s+(신규 거래지원 안내|(?:KRW|BTC|USDT)(?:,\s*(?:KRW|BTC|USDT))* 마켓 디지털 자산 추가|거래지원 종료 안내)(?=\s|$)/;
const upWarning=/^([^()]+\([A-Z0-9]+\)(?:,\s*[^(),]+\([A-Z0-9]+\))*) 거래 유의 종목 (지정 기간 연장|지정 해제|지정) 안내$/;
const spotList = /^Binance Will List (.+?) \(([A-Z0-9\p{Script=Han}]+)\)(?: with Seed Tag Applied)?$/u;
const bStocksTitle=/^Binance Exchange Adds (?:New(?: (?<issuers>[A-Za-z0-9.,&’\x27 -]{1,150}))?|(?<issuer>[^()]{1,120}) \((?<ticker>[A-Z0-9]{1,15})\)) bStocks Trading Pairs? on Binance Spot\/Convert(?: and Extends Zero Maker Fee Promotion)? - \d{4}-\d\d-\d\d$/;
const spotRemove = /^Notice of Removal of Spot Trading Pairs\s*[-–]/i;
const fullRemove = /^Binance Will Delist ([A-Z0-9\p{Script=Han}]+(?:,\s*[A-Z0-9\p{Script=Han}]+)*) on \d{4}-\d{2}-\d{2}$/u;
const clean = s=>s.replace(/<[^>]+>/g,"").replace(/&nbsp;/g," ").trim();
function record(id,url,title,published,modified,now) {
  const pub=new Date(published).toISOString(), updated=new Date(modified||published).toISOString();
  if (typeof title!=="string" || !title.trim() || title.length>300 || updated<pub || Date.parse(updated)>now+300000) throw Error("invalid_notice_metadata");
  return {externalId:id,url,published:pub,updated,assets:[],facts:{kind:"factor",factor:"exchange_notice",title,status:"review",importance:"normal",noticeModifiedAt:updated}};
}
function identified(item,status,markets,terms=[]) {
  const assets=Object.keys(markets).sort();
  if (!assets.length) return item;
  const chartQuotes={};
  for (const id of assets) {
    const quotes=markets[id];
    const quote=["KRW","USDT","USDC","BTC"].find(q=>quotes.includes(q))??quotes[0]??references[id.toUpperCase()]??(shared.some(a=>a.symbol.toLowerCase()===id)?(item.url.startsWith("https://www.upbit.com/")?"KRW":"USDT"):undefined);
    if (quote) chartQuotes[id]=quote;
  }
  item.assets=assets;
  Object.assign(item.facts,{status,noticeAssets:assets,noticeMarkets:markets,chartQuotes,terms:[...new Set(terms)].sort(),importance:status==="spot_listing"?"normal":"high"});
  return item;
}
export function parseUpbit(detail, now, directory=korean) {
  if (!upbitId.test(detail.uuid) || detail.category!=="거래" || detail.share_url!=="https://www.upbit.com/service_center/notice?id="+detail.uuid+"&view=share" || typeof detail.body!=="string") throw Error("invalid_upbit_identity");
  const item=record(detail.uuid,detail.share_url,detail.title,detail.first_listed_at,detail.listed_at,now);
  const warning=upWarning.exec(detail.title);
  if (warning) {
    const markets={};
    const body=clean(detail.body.replace(/<\/?(?:p|li|div|br)\b[^>]*>/gi,"\n"));
    for (const pair of warning[1].split(/,\s*/)) {
      const [,name,symbol]=/^([^(),]+)\(([A-Z0-9]+)\)$/.exec(pair)??[];
      const asset=directory.get(symbol);
      if (!asset || asset.name!==name.trim() || !body.includes(pair)) continue;
      const quotes=[...body.matchAll(/대상 페어[ \t]*:[ \t]*([A-Z0-9]+\/(?:KRW|BTC|USDT)\b(?:[ \t]*,[ \t]*[A-Z0-9]+\/(?:KRW|BTC|USDT)\b)*)/g)].flatMap(m=>[...m[1].matchAll(/\b([A-Z0-9]+)\/(KRW|BTC|USDT)\b/g)].filter(p=>p[1]===symbol).map(p=>p[2]));
      if (quotes.length) markets[asset.id??symbol.toLowerCase()]=[...new Set(quotes)].sort();
    }
    if (warning[2]!=="지정") {
      const prior=[...body.matchAll(/\[([^\]\n]+) 거래 유의 종목 지정 안내\]\(https:\/\/www\.upbit\.com\/service_center\/notice\?id=([a-z0-9-]+)(?:&view=share)?\)/g)]
        .filter(m=>m[1]===warning[1] && upbitId.test(m[2]) && m[2]!==item.externalId);
      if (prior.length===1) item.priorWarning=prior[0][2];
    }
    return identified(item,warning[2]==="지정"?"warning":warning[2]==="지정 해제"?"warning_lifted":"warning_extended",markets);
  }
  const match=upAction.exec(detail.title);
  if (!match || /철회|취소|재검토/.test(detail.title)) return item;
  const listing=match[2]!=="거래지원 종료 안내", markets={},terms=[];
  const tables=[...detail.body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map(m=>m[1]);
  const rows=tables.filter(t=>/<th[^>]*>\s*마켓\s*<\/th>/i.test(t)).flatMap(t=>[...t.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r=>[...r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c=>clean(c[1]))));
  for (const pair of match[1].split(/,\s*/)) {
    const m=/^([^(),]+)\(([A-Z0-9]+)\)$/.exec(pair), asset=m&&directory.get(m[2]);
    if (!asset || asset.name!==m[1].trim()) continue;
    const id=asset.id??asset.symbol.toLowerCase();
    if (listing) {
      const row=rows.find(c=>c[0]?.replaceAll(" ","")===pair.replaceAll(" ","") && /^(KRW|BTC|USDT)(\s*,\s*(KRW|BTC|USDT))*$/.test(c[1]));
      if (!row) continue;
      markets[id]=row[1].split(/,\s*/).map(q=>q.trim());
      if (row[4]) terms.push(id+" "+row[4].slice(0,100));
    } else {
      if (!detail.body.includes(pair) || !/거래지원이 종료될 예정|거래지원을 종료합니다/.test(detail.body)) continue;
      markets[id]=[];
    }
  }
  if (!listing) terms.push(...detail.body.match(/\d{4}-\d\d-\d\d\([월화수목금토일]\)\s*\d\d:\d\d KST/g)??[]);
  if (/변경|정정|연기/.test(detail.title)) terms.push(detail.title.slice(match[0].length).trim());
  const event=identified(item,listing?"spot_listing":"delisting_notice",markets,terms);
  for (const asset of directory.values()) {
    const id=asset.id;
    if (id && event.assets.includes(id) && !listing && !event.facts.chartQuotes[id]) {
      const quote=["KRW","USDT","BTC"].find(q=>asset.quotes?.includes(q));
      if (quote) event.facts.chartQuotes[id]=quote;
    }
  }
  return event;
}
function paragraphs(node) {
  const flatten=n=>typeof n.text==="string"?n.text:(n.child??[]).map(flatten).join("");
  if (["p","li"].includes(node.tag)) return [flatten(node).trim()];
  return (node.child??[]).flatMap(paragraphs);
}
const postTitle=/^(.+?) \(([A-Z0-9\p{Script=Han}]+)\) Listing Will Be Postponed$/u;
export function binanceNoticeIdentities(rows) {
  if (!rows.length) return international;
  const directory=new Map(international);
  for (const row of rows) {
    const known=international.get(row.symbol),id=row.asset_id;
    if (row.conflict || !(id===binanceAssetId(row.symbol) || known && id===row.symbol.toLowerCase())) {directory.delete(row.symbol);continue;}
    directory.set(row.symbol,{id,symbol:row.symbol,alias:known?.alias??row.name,officialName:row.name,
      created:Date.parse(row.created),quotes:row.quotes,pretrade:row.pretrade===true,providerId:row.providerId,announced:row.announced});
  }
  return directory;
}
function binanceIdentity(directory,symbol,time,name) {
  const asset=directory.get(symbol);
  if (!asset || asset.id?.startsWith("binance-") && !(asset.created<=time) ||
      name!==undefined && name!==asset.alias && name!==asset.officialName) return null;
  return asset;
}
function postponeReference(detail,now,directory) {
  const match=postTitle.exec(detail.title);
  if (![48,49].includes(detail.firstCatalogId) || !article.test(detail.code) || !match || !binanceIdentity(directory,match[2],detail.publishDate,match[1])) return null;
  const tree=JSON.parse(detail.body);
  const identity=match[1]+" ("+match[2]+")";
  if (!paragraphs(tree).some(line=>line.includes(identity) && /trading start time/i.test(line) && /will be postponed (?:until further notice|indefinitely)\b/i.test(line))) return null;
  const ids=new Set();
  function visit(node) {
    if (node.tag==="a") {
      const href=node.attr?.href;
      const text=n=>typeof n.text==="string"?n.text:(n.child??[]).map(text).join("");
      const title=spotList.exec(text(node));
      const id=typeof href==="string" && /^https:\/\/www\.(?:binance\.com\/en|%suffixOrigin%\/%locale%)\/support\/announcement\/detail\/([a-f0-9]{32})$/.exec(href);
      if (id && title?.[1]===match[1] && title[2]===match[2] && id[1]!==detail.code) ids.add(id[1]);
    }
    for (const child of node.child??[]) visit(child);
  }
  visit(tree);
  if (ids.size!==1 || !Number.isSafeInteger(detail.publishDate)) return null;
  const item=record(detail.code,"https://www.binance.com/en/support/announcement/detail/"+detail.code,detail.title,detail.publishDate,detail.lastUpdateTime,now);
  return {...item,relatedListing:[...ids][0],assets:[directory.get(match[2]).id??match[2].toLowerCase()]};
}

export async function readListingPostponement(detail,now,getParent,directory=international) {
  const follow=postponeReference(detail,now,directory);
  if (!follow) return [];
  const original=await getParent(follow.relatedListing);
  if (original.code!==follow.relatedListing || original.firstCatalogId!==48) throw Error("listing_reference_mismatch");
  const parent=parseBinance(original,48,now,directory);
  if (parent.facts.status!=="spot_listing" || parent.assets.length!==1 || parent.assets[0]!==follow.assets[0] || follow.published<=parent.published) return [];
  return [parent,follow];
}
export function parseBinance(detail,catalog,now,directory=international) {
  if (!article.test(detail.code) || detail.firstCatalogId!==catalog || !Number.isSafeInteger(detail.publishDate)) throw Error("invalid_binance_identity");
  const item=record(detail.code,"https://www.binance.com/en/support/announcement/detail/"+detail.code,detail.title,detail.publishDate,detail.lastUpdateTime,now);
  item.directoryVerified=directory!==international;
  const lines=paragraphs(JSON.parse(detail.body)), markets={},terms=[];
  function addPairs(s,expected,scheduled=false) {
    const list=s.trim().replace(/\.$/,"").replace(/,?\s+and\s+/g,", ").split(/,\s*/);
    if (!list.every(pair=>/^[A-Z0-9\p{Script=Han}]{1,15}\/[A-Z0-9]{1,12}$/u.test(pair))) return;
    for (const pair of list) {
      const [base,quote]=pair.split("/");
      const asset=binanceIdentity(directory,base,detail.publishDate);
      if (!asset || expected && expected!==base || asset.id?.startsWith("binance-") && !asset.quotes.includes(quote) && !(scheduled && (asset.pretrade || asset.announced?.[detail.code]?.includes(quote)))) continue;
      const quotes=markets[asset.id??base.toLowerCase()]??=[];
      if (!quotes.includes(quote)) quotes.push(quote);
    }
  }
  function plannedListing(at,terms,product) {
    const result=identified(item,"spot_listing",markets,terms);
    if (!result.assets.length || !at) return result;
    result.facts.effectiveAt=at;
    if (product) result.facts.noticeProduct=product;
    const planned=[...directory.values()].filter(a=>a.pretrade && result.assets.includes(a.id) && markets[a.id].some(q=>!a.quotes.includes(q)));
    if (planned.length) result.plannedAssets=planned.map(a=>({id:a.id,symbol:a.symbol,name:a.officialName,providerId:a.providerId,created:new Date(a.created).toISOString()}));
    return result;
  }
  const tokenListing=catalog===48 && bStocksTitle.exec(detail.title);
  if (tokenListing) {
    const intro=lines.find(line=>line.includes("Binance Exchange will open trading") && /for the (?:bStocks |.{1,350} bStocks trading pairs?\b)/i.test(line))?.replaceAll("&amp;","&");
    const records=lines.map(line=>/^Trading pairs?: (.+?) at (\d{4}-\d\d-\d\d \d\d:\d\d) \(UTC\)\.?$/.exec(line)).filter(Boolean);
    if (!intro || records.length!==1) return item;
    const [,pairs,scheduled]=records[0];
    const at=scheduled.replace(" ","T")+":00.000Z";
    if (!Number.isFinite(Date.parse(at)) || new Date(at).toISOString()!==at) return item;
    const {issuers,issuer,ticker}=tokenListing.groups;
    const titleIssuers=issuers?.split(/,\s*(?:and\s+)?|\s+and\s+/);
    addPairs(pairs,ticker,true);
    for (const [symbol,entry] of directory) {
      if (!entry.id || !Object.hasOwn(markets,entry.id)) continue;
      const underlying=binanceUnderlying(entry.officialName??"");
      if (!underlying || issuer && issuer!==underlying || titleIssuers && !titleIssuers.includes(underlying) || !intro.includes(underlying+" ("+symbol+")")) delete markets[entry.id];
    }
    // Each pair must also identify a venue-local tokenized product in the opening clause.
    for (const id of Object.keys(markets)) if (!id.startsWith("binance-")) delete markets[id];
    return plannedListing(at,[at],"bstocks");
  }
  const listing=spotList.exec(detail.title),delist=fullRemove.exec(detail.title);
  if (catalog===48 && listing && binanceIdentity(directory,listing[2],detail.publishDate,listing[1])) {
    const opening=lines.flatMap(line=>[...line.matchAll(/\bopen (?:spot )?trading(?: for (?:the following|these) (?:spot )?trading pairs)? at (\d{4}-\d\d-\d\d \d\d:\d\d) \(UTC\)/gi)].map(m=>m[1]));
    const date=opening.length===1?opening[0].replace(" ","T")+":00.000Z":null;
    const at=date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString()===date?date:null;
    for (const line of lines) if (/^New Spot Trading Pairs:\s*/i.test(line)) addPairs(line.replace(/^New Spot Trading Pairs:\s*/i,""),listing[2],!!at);
    return plannedListing(at,lines.flatMap(l=>l.match(/\d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)/g)??[]));
  }
  if (catalog===161 && spotRemove.test(detail.title)) {
    const marker=lines.findIndex(l=>l.includes("cease trading on the following spot trading pairs:"));
    if (marker<0) return item;
    for (const line of lines.slice(marker+1)) {
      const m=/^At (\d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)):\s*(.+)$/.exec(line);
      if (!m) break;
      addPairs(m[2]);terms.push(m[1]);
    }
    return identified(item,"spot_pair_removal",markets,terms);
  }
  if (catalog===161 && delist && lines.some(l=>l.includes("cease trading on all spot trading pairs"))) {
    for (const symbol of delist[1].split(/,\s*/)) {
      const asset=binanceIdentity(directory,symbol,detail.publishDate);
      if (asset && !asset.pretrade && [asset.alias,asset.officialName].some(name=>name && lines.includes(name+" ("+symbol+")"))) markets[asset.id??symbol.toLowerCase()]=[];
    }
    const event=identified(item,"delisting_notice",markets,lines.filter(l=>l.includes("cease trading on all spot trading pairs")).flatMap(l=>l.match(/\d{4}-\d\d-\d\d \d\d:\d\d \(UTC\)/g)??[]));
    for (const symbol of delist[1].split(/,\s*/)) {
      const asset=directory.get(symbol);
      if (!asset?.id || !event.assets.includes(asset.id) || event.facts.chartQuotes[asset.id]) continue;
      const quote=["USDT","USDC","BTC","BNB"].find(q=>asset.quotes?.includes(q));
      if (quote) event.facts.chartQuotes[asset.id]=quote;
    }
    return event;
  }
  return item;
}
function windowResult(items,oldest,state,now) {
  const gap=!!state.lastSuccess && oldest>Date.parse(state.lastSuccess);
  const freshAfter=Math.max(Date.parse(state.lastSuccess??"")-300000,now-3600000);
  for (const item of items) {
    const updated=Date.parse(item.updated);
    item.live=!gap && Number.isFinite(freshAfter) && updated>=freshAfter && updated<=now;
  }
  return {items,gap,...(gap?{gapFrom:state.lastSuccess,gapUntil:new Date(oldest).toISOString()}:{})};
}
// A short outage can cross the first page. Bound catch-up and surface any remaining gap.
async function readWindow(loadPage,identity,published,lastSuccess,historyPage=null) {
  if (historyPage!==null && (!Number.isSafeInteger(historyPage) || historyPage<1 || historyPage>1000)) throw Error("invalid_history_page");
  const entries=new Map();
  let oldest=0;
  for (let page=historyPage??1;page<=(historyPage??3);page++) {
    if (page>(historyPage??1)) await wait(200);
    const rows=await loadPage(page);
    if (!Array.isArray(rows) || (page===1 && !rows.length) || rows.length>20) throw Error("invalid_notice_window");
    for (const row of rows) {
      const key=identity(row),stamp=published(row);
      if (!key || !Number.isFinite(stamp)) throw Error("invalid_notice_index");
      if (!entries.has(key)) entries.set(key,row);
    }
    oldest=rows.length===20?Math.min(...rows.map(published)):0;
    if (!lastSuccess || oldest<=Date.parse(lastSuccess)) break;
  }
  return {rows:[...entries.values()],oldest};
}
export function upbitNoticeIdentities(rows) {
  const map=new Map(korean);
  for (const r of rows) {
    if (!/^[A-Z0-9]{1,12}$/.test(r.symbol)) continue;
    if (r.conflict) {map.delete(r.symbol);continue;}
    const known=korean.get(r.symbol),id=r.asset_id;
    if (id==="upbit-"+r.symbol.toLowerCase() || known && id===r.symbol.toLowerCase() && known.name===r.name) {
      map.set(r.symbol,{id,symbol:r.symbol,name:r.name,quotes:r.quotes});
    } else map.delete(r.symbol);
  }
  return map;
}
export async function collectUpbit(state,now=Date.now(),fetcher=fetch,directory=korean,historyPage=null) {
  const get=async url=>(await jsonRequest(url,{},fetcher,now,500000)).data.data;
  const loadPage=async page=>(await get(upbit+"?os=web&page="+page+"&per_page=20&category=trade"))?.notices;
  const {rows:list,oldest}=await readWindow(loadPage,r=>r.uuid,r=>Date.parse(r.first_listed_at),state.lastSuccess,historyPage);
  if (!Array.isArray(list) || list.length>20) throw Error("invalid_notice_window");
  const items=[];
  for (const row of list) {
    if (!Number.isSafeInteger(row.id)||!upbitId.test(row.uuid)||!Number.isFinite(Date.parse(row.first_listed_at))) throw Error("invalid_upbit_index");
    if (!/거래지원|마켓 디지털 자산 추가/.test(row.title) && !upWarning.test(row.title)) continue;
    await wait(200);
    const detail=await get(upbit+"/"+row.id);
    if (detail.id!==row.id || detail.uuid!==row.uuid) throw Error("upbit_index_mismatch");
    items.push(parseUpbit(detail,now,directory));
  }
  return windowResult(items,oldest,historyPage===null?state:{},now);
}
export async function historicalBinanceNotice(code,directory,now=Date.now(),fetcher=fetch) {
  if (!article.test(code)) throw Error("invalid_binance_code");
  const {data}=await jsonRequest(binance+"detail/query?articleCode="+code,{},fetcher,now,700000);
  const detail=data.data;
  if (detail?.code!==code || ![48,161].includes(detail.firstCatalogId)) throw Error("binance_reference_mismatch");
  return {...parseBinance(detail,detail.firstCatalogId,now,directory),live:false};
}
export async function historicalBinancePostponement(code,now=Date.now(),fetcher=fetch) {
  if (!article.test(code)) throw Error("invalid_binance_code");
  async function read(id) {
    const {data}=await jsonRequest(binance+"detail/query?articleCode="+id,{},fetcher,now,700000);
    if (data.data?.code!==id) throw Error("binance_index_mismatch");
    return data.data;
  }
  const detail=await read(code);
  const items=await readListingPostponement(detail,now,async id=>{await wait(200);return read(id);});
  if (items.length!==2) throw Error("no_verified_listing_reference");
  return items.map(item=>({...item,live:false}));
}
export async function collectBinance(state,now=Date.now(),fetcher=fetch,directory=international,historyPage=null) {
  const continuity=historyPage===null?state:{};
  const get=async path=>(await jsonRequest(binance+path,{},fetcher,now,700000)).data.data;
  const items=[], starts=[];
  const details=new Map();
  async function readDetail(code) {
    if (!details.has(code)) {
      await wait(200);
      const detail=await get("detail/query?articleCode="+code);
      if (detail.code!==code) throw Error("binance_index_mismatch");
      details.set(code,detail);
    }
    return details.get(code);
  }
  for (const id of [48,161,49]) {
    const {rows,oldest}=await readWindow(async page=>(await get("list/query?type=1&pageNo="+page+"&pageSize=20&catalogId="+id))?.catalogs?.find(c=>c.catalogId===id)?.articles,
      r=>r.code,r=>r.releaseDate,continuity.lastSuccess,historyPage);
    starts.push(oldest);
    const catalogItems=[];
    for (const row of rows) {
      if (!article.test(row.code) || !Number.isSafeInteger(row.releaseDate)) throw Error("invalid_binance_index");
      const follow=postTitle.test(row.title);
      // Retain bounded official metadata for plausible unsupported formats in the private review queue.
      const reviewCandidate=(id===48 && /\bbStocks\b/i.test(row.title) && /trading pairs? on Binance Spot/i.test(row.title))
        || (id===49 && /^Binance Wallet to Discontinue Support for\b/i.test(row.title));
      if (!follow && !reviewCandidate && !bStocksTitle.test(row.title) && (id===49 || !/^Binance Will (?:List |Delist )|^Notice of Removal of Spot Trading Pairs/i.test(row.title))) continue;
      const detail=await readDetail(row.code);
      if (detail.id!==row.id || detail.firstCatalogId!==id) throw Error("binance_index_mismatch");
      const linked=follow?await readListingPostponement(detail,now,readDetail,directory):[];
      if (linked.length) catalogItems.push(...linked);
      else catalogItems.push(parseBinance(detail,id,now,directory));
    }
    items.push(...windowResult(catalogItems,oldest,continuity,now).items);
  }
  return {...windowResult([],Math.max(...starts),continuity,now),items:items.sort((a,b)=>Date.parse(a.published)-Date.parse(b.published))};
}
