import { NextResponse } from "next/server";
import { resolveEventAsset } from "@/lib/server/eventVenueAssets";
import { isVenueAsset,eventRadarEnabled } from "@/lib/eventRadar";
import { getRequestEntitlement } from "@/lib/server/requestEntitlement";
import { supabaseRest } from "@/lib/supabase";
import { supabaseAdminRpc } from "@/lib/server/supabaseAdmin";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
}

async function handle(request: Request) {
  if (!eventRadarEnabled()) return json({ error: "현재 이용할 수 없는 기능입니다." }, 404);
  const asset = new URL(request.url).searchParams.get("asset");
  let definition;
  try {definition=await resolveEventAsset(asset);} catch {return json({error:"종목 정보를 불러오지 못했습니다."},503);}
  const actor = await getRequestEntitlement(request, "all");
  if (!actor.userId) return json({ error: "로그인이 필요합니다." }, 401);
  if (actor.state === "unavailable") return json({ error: "계정 상태를 확인할 수 없습니다." }, 503);
  if (actor.state === "deletion_pending") return json({ error: "삭제 요청 처리 중입니다." }, 403);
  try {
    if (request.method === "GET") {
      const rows = await supabaseRest<{ asset_id: string; focus_since: string | null }[]>(
        "event_watchlist?select=asset_id,focus_since&user_id=eq." + encodeURIComponent(actor.userId) + "&order=created_at",
        { accessToken: request.headers.get("authorization")!.replace(/^Bearer\s+/i, "") }
      );
      return json({ assets: rows.map(row => row.asset_id), focus: rows.find(row => row.focus_since)?.asset_id ?? null });
    }
    if (!definition && !(request.method==="DELETE" && isVenueAsset(asset))) return json({ error: "지원하지 않는 종목입니다." }, 400);
    if (request.method === "PATCH") {
      const enabled = new URL(request.url).searchParams.get("focus");
      if (!asset || (enabled !== "on" && enabled !== "off")) return json({}, 400);
      const result = await supabaseAdminRpc<string>("set_event_focus", { p_owner: actor.userId, p_asset: asset, p_enabled: enabled === "on" });
      return result === "ok" ? json({ saved: true }) : json({error:"저장한 관심 종목을 확인해 주세요."}, 409);
    }
    const status = await supabaseAdminRpc<string>("set_event_watch_asset", {
      p_user_id: actor.userId, p_asset_id: asset, p_enabled: request.method === "PUT",
      p_limit: actor.isPaid ? 10 : 2
    });
    if (status === "ok") return json({ saved: request.method === "PUT" });
    if (status === "deletion_pending") return json({ error: "삭제 요청 처리 중입니다." }, 403);
    if (status === "limit") return json({ error: "관심 종목 한도에 도달했습니다." }, 409);
    return json({ error: "종목을 저장할 수 없습니다." }, 400);
  } catch {
    return json({ error: "관심 종목 저장소에 연결하지 못했습니다." }, 503);
  }
}
export { handle as GET, handle as PUT, handle as DELETE, handle as PATCH };
