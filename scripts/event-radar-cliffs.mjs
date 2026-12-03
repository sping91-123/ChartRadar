import { jsonRequest } from "./event-radar-sources.mjs";
import { factor } from "./event-radar-factors.mjs";

// Reviewed provider project slugs and native network symbols. Never resolve by symbol alone.
const tokens=new Map([["sui","sui"],["avalanche","avax"],["solana","sol"],["filecoin","fil"]]);
export async function collectCliffs(_state,now=Date.now(),fetcher=fetch,env=process.env) {
  if (env.EVENT_RADAR_TOKENOMIST_LICENSED!=="enabled" || !env.EVENT_RADAR_TOKENOMIST_KEY) throw Error("license_required");
  const items=[];
  for (let page=1;page<=20;page++) {
    const url="https://api.tokenomist.ai/v5/unlock/events/upcoming?pageSize=50&page="+page;
    const {data}=await jsonRequest(url,{"x-api-key":env.EVENT_RADAR_TOKENOMIST_KEY},fetcher,now);
    const meta=data?.metadata;
    if (!data.status || !Array.isArray(data.data) || meta?.page!==page || !Number.isInteger(meta.totalPages) || meta.totalPages<page || meta.totalPages>20) throw Error("invalid_unlock_page");
    for (const token of data.data) {
      const asset=tokens.get(token.tokenId), event=token.upcomingEvent;
      if (!asset || token.tokenSymbol!==asset.toUpperCase() || token.listedMethod!=="INTERNAL" || !event) continue;
      const amount=event.cliffUnlocks?.totalCliffAmount;
      if (!Number.isFinite(amount)||amount<=0||!(Date.parse(event.unlockDate)>=now)) continue;
      const parts=event.cliffUnlocks?.allocationBreakdown;
      if (!Array.isArray(parts)||!parts.length) continue;
      const period=event.unlockDate.slice(0,7);
      // The date precision may differ between allocations. Publish only the supported month.
      if (!parts.every(p=>["second","day","month"].includes(p.unlockPrecision)) || !/^\d{4}-\d\d$/.test(period)) continue;
      items.push(factor(asset,token.tokenId,"다음 클리프","https://tokenomist.ai/"+token.tokenId,new Date(now).toISOString(),
        {factor:"cliff",status:"plan",period,amount:String(amount),observationOnly:true}));
    }
    if (page===meta.totalPages) break;
  }
  // A complete snapshot can withdraw a forecast without claiming execution.
  for (const [slug,asset] of tokens) if (!items.some(row=>row.externalId===slug)) {
    items.push(factor(asset,slug,"다음 클리프","https://tokenomist.ai/"+slug,new Date(now).toISOString(),
      {factor:"cliff",status:"unavailable",observationOnly:true}));
  }
  return {items,snapshotComplete:true};
}
