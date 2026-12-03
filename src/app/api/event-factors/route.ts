import { NextResponse } from "next/server";
import { resolveEventAsset } from "@/lib/server/eventVenueAssets";
import { eventRadarEnabled,eventRadarSourceIds,factorSources } from "@/lib/eventRadar";
import { noticeStatuses, readEventFactors } from "@/lib/server/eventFactorCards";
import { getRequestEntitlement } from "@/lib/server/requestEntitlement";

export const dynamic="force-dynamic";
export async function GET(request:Request) {
  const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Authorization"}});
  if (!eventRadarEnabled()) return reply({},404);
  const query=new URL(request.url).searchParams;
  const source=query.get("source"), asset=query.get("asset"), mode=query.get("mode")??"upcoming";
  const group=query.get("group");
  if (group!==null && group!=="supply") return reply({},400);
  const notice=query.get("notice");
  const statuses=notice && Object.hasOwn(noticeStatuses,notice)?noticeStatuses[notice]:null;
  if (notice!==null && !statuses) return reply({},400);
  let definition;
  try {definition=await resolveEventAsset(asset);} catch {return reply({},503);}
  if (source && !Object.hasOwn(factorSources,source) || asset && asset!=="macro" && !definition || !["upcoming","recent"].includes(mode)) return reply({},400);
  const actor=await getRequestEntitlement(request, "all");
  if (request.headers.has("authorization") && !actor.userId) return reply({},401);
  if (actor.state==="deletion_pending") return reply({},403);
  if (actor.state==="unavailable") return reply({},503);
  try {
    const sources=eventRadarSourceIds().filter(s=>Object.hasOwn(factorSources,s));
    return reply(await readEventFactors({sources,asset,source,group,upcoming:mode==="upcoming",statuses,perSource:actor.isPaid?50:3}));
  } catch {return reply({error:"가격 영향 요인을 불러오지 못했습니다."},503);}
}
