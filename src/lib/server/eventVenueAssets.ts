import { binanceUnderlying,eventRadarAssets,eventRadarSourceIds,isBinanceAsset,isVenueAsset } from "@/lib/eventRadar";
import { supabaseAdminRest } from "./supabaseAdmin";

type Venue="upbit"|"binance";
interface DirectoryRow {asset_id:string;symbol:string;name:string;alias:string;listed:boolean;conflict:boolean;quotes:string[]}
async function readDirectory(sources:string[],venue:Venue,id?:string) {
  if (!sources.includes(venue+"_notices") || !sources.includes(venue+"_directory")) return [];
  const name=venue==="upbit"?"업비트":"바이낸스";
  const fields=venue==="upbit"?"name,alias":"name,alias:name";
  const query=new URLSearchParams({select:"asset_id,symbol,"+fields+",quotes,listed,conflict,event_radar_assets!inner(enabled)","event_radar_assets.enabled":"eq.true",asset_id:id?"eq."+id:"like."+venue+"-*",order:"symbol.asc"});
  const rows:DirectoryRow[]=[];
  query.set("limit",id?"1":"500");
  for (;;) {
    query.set("offset",String(rows.length));
    const page=await supabaseAdminRest<DirectoryRow[]>("event_"+venue+"_directory?"+query,{timeoutMs:5000});
    rows.push(...page);
    if (id || page.length<500) break;
  }
  return rows.map(r=>({id:r.asset_id,scope:"crypto" as const,symbol:r.symbol,name:r.name,alias:r.alias,source:name,pool:null,
    underlying:venue==="binance"?binanceUnderlying(r.name):null,
    market:name+(r.conflict?" 종목 정보 변경 · 새 공지 연결 보류":r.listed?(venue==="binance" && binanceUnderlying(r.name)?" 토큰화 증권 현물":" 현물"):venue==="binance" && r.quotes.length===0?" 상장 공지 · 현물 거래 개시 미확인":" 과거 지원 종목"),directoryConflict:r.conflict}));
}
export async function readVenueAssets(sources:string[]) {
  return (await Promise.all([readDirectory(sources,"upbit"),readDirectory(sources,"binance")])).flat();
}
export async function resolveEventAsset(id:string|null) {
  const existing=eventRadarAssets.find(a=>a.id===id);
  if (existing || !id || !isVenueAsset(id)) return existing;
  return (await readDirectory(eventRadarSourceIds(),isBinanceAsset(id)?"binance":"upbit",id))[0];
}
