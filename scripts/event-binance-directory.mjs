import { binanceAssetId,binanceUnderlying } from "../src/lib/eventRadar.ts";
import { jsonRequest } from "./event-radar-sources.mjs";

const catalogUrl="https://www.binance.com/bapi/asset/v2/public/asset/asset/get-all-asset";
const marketsUrl="https://data-api.binance.vision/api/v3/exchangeInfo?permissions=SPOT&showPermissionSets=false";

export function binanceDirectory(metadata,exchange,now,candidates=[]) {
  if (!Array.isArray(metadata) || !Array.isArray(exchange?.symbols) || !metadata.length || metadata.length>5000 ||
      !exchange.symbols.length || exchange.symbols.length>15000) throw Error("invalid_binance_catalog");
  const markets=new Map(),pairs=new Set();
  for (const p of exchange.symbols) {
    if (!p.isSpotTradingAllowed || !["TRADING","HALT","BREAK"].includes(p.status)) continue;
    if (typeof p.baseAsset!=="string" || typeof p.quoteAsset!=="string" || p.symbol!==p.baseAsset+p.quoteAsset || pairs.has(p.symbol)) throw Error("invalid_binance_pair");
    pairs.add(p.symbol);
    if (!binanceAssetId(p.baseAsset) || !/^[A-Z0-9]{1,12}$/.test(p.quoteAsset)) continue;
    const market=markets.get(p.baseAsset)??{quotes:[],listed:false};
    market.quotes.push(p.quoteAsset);
    market.listed ||= p.status==="TRADING";
    markets.set(p.baseAsset,market);
  }
  const seen=new Set(),ids=new Set(),items=[];
  for (const row of metadata) {
    const {assetCode:symbol,assetName:name,id,createTime}=row, market=markets.get(symbol);
    if (row.test!==0 || row.isLegalMoney!==false || !binanceAssetId(symbol)) continue;
    const announcedTokenCandidate=row.tags?.includes("bStocks") && typeof name==="string" && binanceUnderlying(name);
    if (!market && !row.tags?.includes("newListing") && !announcedTokenCandidate) continue;
    if (!/^[1-9]\d{0,15}$/.test(id) || typeof name!=="string" || name.trim()!==name || !name || name.length>120 || /[<>\x00-\x1f]/.test(name)) continue;
    if (Boolean(binanceUnderlying(name))!==Boolean(row.tags?.includes("bStocks"))) throw Error("binance_product_identity_mismatch");
    if (!Number.isSafeInteger(createTime) || createTime<=0 || createTime>now) continue;
    if (seen.has(symbol) || ids.has(id)) throw Error("ambiguous_binance_asset");
    seen.add(symbol);ids.add(id);
    const identity={symbol,name,providerId:String(id),created:new Date(createTime).toISOString()};
    if (market) items.push({...identity,listed:market.listed,quotes:market.quotes.sort()});
    else candidates.push(identity);
  }
  if (!items.some(row=>row.listed)) throw Error("empty_binance_directory");
  return items;
}
export async function collectBinanceDirectory(_state,now=Date.now(),fetcher=fetch) {
  const markets=await jsonRequest(marketsUrl,{},fetcher,now,12*1024*1024);
  const catalog=await jsonRequest(catalogUrl,{},fetcher,now,3*1024*1024);
  const candidates=[];
  return {items:binanceDirectory(catalog.data?.data,markets.data,now,candidates),candidates,directoryComplete:true};
}
