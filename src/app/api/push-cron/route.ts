// Vercel Cron에서 호출해 서버가 알림 조건을 스캔하고 Android 앱 푸시를 발송합니다.
import { NextResponse } from "next/server";
import { isFirebaseMessagingConfigured } from "@/lib/server/firebaseMessaging";
import { resolvePushScannerOrigin } from "@/lib/server/push/scannerOrigin";
import { drainPublishedNotices } from "../../../../scripts/event-radar-delivery.mjs";
import { eventRadarEnabled,eventRadarSourceIds } from "@/lib/eventRadar";
import { isSupabaseAdminConfigured,supabaseAdminRpc } from "@/lib/server/supabaseAdmin";
import { runPushAlertScan } from "@/lib/server/pushAlertScanner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

function scanSummaryLog(result: Awaited<ReturnType<typeof runPushAlertScan>>, scannedAt: string, dryRun: boolean) {
  return {
    scannedAt,
    dryRun,
    users: result.users,
    events: result.events,
    sent: result.sent,
    skipped: result.skipped,
    failed: result.failed,
    sources: result.sources,
    diagnostics: result.diagnostics,
    warningCount: result.warnings?.length ?? 0
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const dryRun =
    url.searchParams.get("dryRun") === "1" ||
    url.searchParams.get("dryRun") === "true" ||
    url.searchParams.get("diagnostics") === "1";
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: "Supabase 관리자 환경변수가 필요합니다." }, { status: 503 });
  }
  const origin = resolvePushScannerOrigin(request.url);
  const dispatchEvents=!dryRun && Boolean(process.env.CRON_SECRET) && process.env.EVENT_RADAR_MODE==="published" && eventRadarEnabled();
  const [legacy,radar]=await Promise.all([
    runPushAlertScan({origin,dryRun,pushDeliveryEnabled:dryRun || isFirebaseMessagingConfigured()})
      .then(value=>({ok:true as const,value}),()=>({ok:false as const})),
    dispatchEvents ? drainPublishedNotices((name,payload)=>supabaseAdminRpc(name,payload,{timeoutMs:8000}),eventRadarSourceIds())
      .catch(()=>({status:"failed",stop:"database"})) : null
  ]);
  if (radar) console.info("[push-cron] event dispatch",radar);
  const scannedAt = new Date().toISOString();
  if (!legacy.ok) return NextResponse.json({ok:false,scannedAt,radar,error:"push_scan_failed"},{status:503});
  const result=legacy.value;
  console.info("[push-cron] scan summary", JSON.stringify(scanSummaryLog(result, scannedAt, dryRun)));
  return NextResponse.json({
    radar,
    dryRun,
    scannedAt,
    ...result,
    ok: !radar || !["failed","unknown","unconfigured"].includes(radar.status)
  },{status:radar && ["failed","unknown","unconfigured"].includes(radar.status)?503:200});
}
