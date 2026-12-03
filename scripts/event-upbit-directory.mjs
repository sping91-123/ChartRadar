import { jsonRequest } from "./event-radar-sources.mjs";

export function upbitDirectory(rows) {
  if (!Array.isArray(rows) || rows.length===0 || rows.length>5000) throw Error("invalid_upbit_directory");
  const assets=new Map(),pairs=new Set();
  for (const row of rows) {
    const match=/^(KRW|BTC|USDT)-([A-Z0-9]{1,12})$/.exec(row.market);
    const name=row.korean_name,alias=row.english_name;
    if (!match || pairs.has(row.market) || [name,alias].some(v=>typeof v!=="string" || !v.trim() || v.length>120 || /[<>\x00-\x1f]/.test(v))) throw Error("invalid_upbit_market");
    pairs.add(row.market);
    const [,quote,symbol]=match;
    const prior=assets.get(symbol)??{symbol,name,alias,quotes:[]};
    if (prior.name!==name || prior.alias!==alias) throw Error("ambiguous_upbit_market");
    prior.quotes.push(quote);assets.set(symbol,prior);
  }
  return [...assets.values()].map(asset=>({...asset,quotes:asset.quotes.sort()}));
}
export async function collectUpbitDirectory(state,now=Date.now(),fetcher=fetch) {
  const {data,res}=await jsonRequest("https://api.upbit.com/v1/market/all",state.etag?{"If-None-Match":state.etag}:{},fetcher,now,2*1024*1024);
  if (res.status===304) return {items:[]};
  return {items:upbitDirectory(data),directoryComplete:true,etag:res.headers.get("etag")};
}
