import assert from "node:assert/strict";
import {
  perpetualAlertContextFromPushData,
  resolvePushTargetPath,
  sanitizePushTargetPath
} from "../src/lib/pushTargetPath";
import { allowsPerpetualPushMarket, isPerpetualSnapshotScopedStateCurrent, journalMonitorIdForSnapshot, monitorLinksSnapshot, pendingEventNeedsDelivery, perpetualPushDeliveryStatus } from "../src/lib/perpetualMonitor";
import {
  isPerpetualSnapshotGenerationEnabled,
  shouldRunPerpetualRevenueMaintenance
} from "../src/lib/server/perpetualRevenueCore";
import { collectPaginatedRows } from "../src/lib/pagination";
import { remainingNewsPushTargets, resolveNewsDeliveryStatus, selectLatestNewsReaction } from "../src/lib/newsImpactDelivery";
import { readOptionalJson } from "../src/lib/server/push/optionalJson";
import { resolvePushScannerOrigin } from "../src/lib/server/push/scannerOrigin";
import { shouldConnectPushAfterFirstMonitor } from "../src/lib/firstMonitorPush";
import type { AppPushDeviceState } from "../src/lib/appPush";
import { pushTestRequest } from "../src/lib/pushReceiptTest";
import { monitorEvaluationStatus } from "../src/lib/perpetualMonitoringStatus";
import type { PerpetualScenarioMonitor } from "../src/lib/perpetualMonitor";

const receiptToken = "fixture-current-device-token";
const radarEventId = "deadbeef-0000-4000-8000-000000000001";
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId}), "/crypto/news?feed=events&event="+radarEventId);
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"upbit-blur"}),"/crypto/news?feed=events&event="+radarEventId+"&asset=upbit-blur");
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"upbit-meta"}),"/crypto/news?feed=events&event="+radarEventId+"&asset=upbit-meta");
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"meta"}),"/?event="+radarEventId+"&asset=meta");
for (const symbol of ["stx","dash"]) {
  const payload={type:"event_radar",eventId:radarEventId};
  assert.equal(resolvePushTargetPath({...payload,asset:"stock-"+symbol}),"/?event="+radarEventId+"&asset=stock-"+symbol);
  assert.equal(resolvePushTargetPath({...payload,asset:symbol}),"/crypto/news?feed=events&event="+radarEventId+"&asset="+symbol);
}
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"upbit-blur/../"}),"/crypto/news?feed=events&event="+radarEventId);
for (const asset of ["binance-vana","binance-utf8-e7899be69da5"]) {
  assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset}),"/crypto/news?feed=events&event="+radarEventId+"&asset="+asset);
}
for (const asset of ["binance-utf8-2f","binance-utf8-41","binance-utf8-ff","binance-vana?asset=btc"]) {
  assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset}),"/crypto/news?feed=events&event="+radarEventId);
}
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"eth"}),"/crypto/news?feed=events&event="+radarEventId+"&asset=eth");
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"rei"}),"/crypto/news?feed=events&event="+radarEventId+"&asset=rei");
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:radarEventId,asset:"?redirect=external"}),"/crypto/news?feed=events&event="+radarEventId);
assert.equal(resolvePushTargetPath({type:"event_radar",eventId:"https://example.test"}), "/alerts");
assert.deepEqual(pushTestRequest({ kind: "default", token: receiptToken }, false), { kind: "default", token: receiptToken });
assert.equal(pushTestRequest({ kind: "crypto", token: receiptToken }, false), null, "ordinary users cannot send market examples");
assert.equal(pushTestRequest({ kind: "default" }, false), null, "ordinary tests must specify their current device");
assert.equal(pushTestRequest({ kind: "unknown", token: receiptToken }, true), null);
assert.equal(pushTestRequest({ kind: "default", token: "x".repeat(4097) }, false), null);
assert.equal(pushTestRequest({ kind: "default", token: "token&user_id=another-account" }, false), null);
assert.deepEqual(pushTestRequest({ kind: "crypto" }, true), { kind: "crypto", token: null }, "legacy administrator callers remain compatible");
assert.equal(resolvePushTargetPath({ type: "push_test", kind: "default", market: "crypto", targetPath: "/alerts" }), "/alerts", "receipt confirmation must not be redirected to Home");
assert.equal(resolvePushTargetPath({ type: "push_test", kind: "crypto", market: "crypto", targetPath: "/crypto" }), "/crypto");

const monitorNow = Date.parse("2026-09-07T14:00:00Z");
const monitored = {
  id: "monitor", snapshotId: "snapshot", lastSnapshotId: "last", conditionId: "condition",
  condition: { id: "condition", kind: "decision_state_change", role: "primary", timeframe: "15m", label: "방향 정렬 확인", threshold: null, expiresAt: "2026-09-08T00:00:00Z" },
  asset: "btc", symbol: "BTCUSDT", timeframe: "15m", conditionKind: "decision_state_change", conditionRole: "primary", status: "active",
  expiresAt: "2026-09-08T00:00:00Z", lastEvaluatedAt: "2026-09-07T13:59:00Z", triggeredAt: null, createdAt: "2026-09-07T13:50:00Z", updatedAt: "2026-09-07T13:59:00Z",
  lastEvaluation: { quality: "ready", generatedAt: "2026-09-07T13:58:00Z", headline: "1시간과 15분 방향이 엇갈립니다." }
} satisfies PerpetualScenarioMonitor;
assert.match(monitorEvaluationStatus(monitored, monitorNow).detail, /1시간과 15분/);
assert.equal(monitorEvaluationStatus(monitored, monitorNow).nextAt, "2026-09-07T14:04:00.000Z");
assert.equal(monitorEvaluationStatus({ ...monitored, lastEvaluatedAt: null }, monitorNow).label, "첫 검사 대기");
assert.equal(monitorEvaluationStatus({ ...monitored, lastEvaluatedAt: "2026-09-07T13:50:00Z" }, monitorNow).delayed, true);
assert.equal(monitorEvaluationStatus({ ...monitored, lastEvaluation: { ...monitored.lastEvaluation, quality: "partial" } }, monitorNow).label, "일부 데이터 부족", "insufficient data must not be called a non-trigger");
assert.equal(monitorEvaluationStatus({ ...monitored, lastEvaluation: null }, monitorNow).label, "최근 검사 완료");
assert.equal(monitorEvaluationStatus({ ...monitored, status: "paused" }, monitorNow).nextAt, null);
assert.equal(monitorEvaluationStatus({ ...monitored, expiresAt: "2026-09-07T13:00:00Z" }, monitorNow).label, "감시 기간 종료");

function pushState(patch: Partial<AppPushDeviceState>): AppPushDeviceState {
  return {
    supported: true,
    platform: "android",
    permission: "prompt",
    token: null,
    markets: [],
    synced: false,
    registrationStage: "idle",
    lastFailureStage: null,
    updatedAt: null,
    lastError: null,
    lastNotificationTitle: null,
    ...patch
  };
}

assert.equal(shouldConnectPushAfterFirstMonitor(pushState({})), true, "the first monitor may request a not-yet-decided permission");
assert.equal(shouldConnectPushAfterFirstMonitor(pushState({ permission: "granted", registrationStage: "failed" })), true, "a granted but failed token sync is retryable");
assert.equal(shouldConnectPushAfterFirstMonitor(pushState({ permission: "granted", registrationStage: "enabled", synced: false })), true, "an enabled but unsynced device is retryable");
assert.equal(shouldConnectPushAfterFirstMonitor(pushState({ permission: "denied", registrationStage: "denied" })), false, "an explicit denial must not be prompted again");
assert.equal(shouldConnectPushAfterFirstMonitor(pushState({ permission: "granted", registrationStage: "enabled", synced: true })), false, "an already connected device needs no retry");

const payload = {
  type: "perpetual_scenario",
  destination: "perpetual_snapshot",
  asset: "btc",
  snapshotId: "70000000-0000-4000-8000-000000000001",
  monitorId: "70000000-0000-4000-8000-000000000002",
  conditionId: "perpetual-v1:btc:primary",
  targetPath: "https://example.invalid/steal"
};
assert.equal(
  resolvePushTargetPath(payload),
  "/crypto/perpetual?asset=btc&snapshot=70000000-0000-4000-8000-000000000001&source=alert&monitor=70000000-0000-4000-8000-000000000002"
);
assert.deepEqual(perpetualAlertContextFromPushData(payload), {
  asset: "btc",
  snapshotId: payload.snapshotId,
  monitorId: payload.monitorId,
  conditionId: payload.conditionId
});

assert.equal(resolvePushTargetPath({ ...payload, asset: "doge" }), "/alerts");
assert.equal(resolvePushTargetPath({ ...payload, snapshotId: "not-a-uuid" }), "/alerts");
assert.equal(resolvePushTargetPath({ ...payload, monitorId: "not-a-uuid" }), "/alerts");
assert.equal(resolvePushTargetPath({ ...payload, asset: "doge", targetPath: "/crypto" }), "/alerts");
assert.equal(
  resolvePushTargetPath({ ...payload, type: "other", destination: "other", targetPath: "/crypto" }),
  "/crypto"
);
assert.equal(sanitizePushTargetPath("//evil.invalid"), null);
assert.equal(sanitizePushTargetPath("/crypto\\evil"), null);

const now = Date.now();
assert.equal(pendingEventNeedsDelivery({ delivery_status: "pending", delivery_lease_until: null }, now), true);
assert.equal(pendingEventNeedsDelivery({ delivery_status: "failed", delivery_lease_until: null }, now), true);
assert.equal(pendingEventNeedsDelivery({ delivery_status: "sending", delivery_lease_until: new Date(now - 1_000).toISOString() }, now), true);
assert.equal(pendingEventNeedsDelivery({ delivery_status: "sending", delivery_lease_until: new Date(now + 1_000).toISOString() }, now), false);
assert.equal(pendingEventNeedsDelivery({ delivery_status: "sent", delivery_lease_until: null }, now), false);
assert.equal(allowsPerpetualPushMarket(null), true, "legacy tokens without scoped markets remain eligible");
assert.equal(allowsPerpetualPushMarket([]), true);
assert.equal(allowsPerpetualPushMarket(["crypto"]), true);
assert.equal(allowsPerpetualPushMarket(["stocks"]), false, "a global-only token must not receive a crypto scenario push");
assert.equal(perpetualPushDeliveryStatus(0, 0), "in_app_only", "a monitor without FCM tokens must still complete as an in-app alert");
assert.equal(perpetualPushDeliveryStatus(2, 2), "sent");
assert.equal(perpetualPushDeliveryStatus(2, 1), "partial");
assert.equal(perpetualPushDeliveryStatus(2, 0), "failed");

const stagedReactions = [
  { id: "detected", stage: "detected" as const, created_at: "2026-07-20T12:00:00.000Z" },
  { id: "provisional", stage: "provisional_15m" as const, created_at: "2026-07-20T12:15:00.000Z" },
  { id: "final", stage: "final_60m" as const, created_at: "2026-07-20T13:00:00.000Z" }
];
assert.equal(selectLatestNewsReaction(stagedReactions)?.id, "final", "delivery revalidation must use the latest reaction stage");
assert.deepEqual(
  remainingNewsPushTargets([{ id: "token-a" }, { id: "token-b" }], ["token-a"]),
  [{ id: "token-b" }],
  "a retry must not resend to a token that already succeeded"
);
assert.equal(resolveNewsDeliveryStatus({ deliveryEnabled: true, targetCount: 2, sentBefore: 1, sentNow: 0, failedNow: 1, attempt: 2 }), "failed");
assert.equal(resolveNewsDeliveryStatus({ deliveryEnabled: true, targetCount: 2, sentBefore: 1, sentNow: 0, failedNow: 1, attempt: 3 }), "partial");
assert.equal(resolveNewsDeliveryStatus({ deliveryEnabled: true, targetCount: 1, sentBefore: 0, sentNow: 0, failedNow: 1, attempt: 3 }), "in_app_only");
assert.equal(
  resolveNewsDeliveryStatus({ deliveryEnabled: true, targetCount: 1, sentBefore: 0, sentNow: 0, failedNow: 1, attempt: 1, allowRetry: false }),
  "in_app_only",
  "an uncertain NEWS FCM attempt is not retried because duplicate alerts are more harmful than a missed push"
);
assert.equal(resolveNewsDeliveryStatus({ deliveryEnabled: false, targetCount: 2, sentBefore: 0, sentNow: 0, failedNow: 0, attempt: 1 }), "in_app_only");

const monitorLink = {
  snapshot_id: "70000000-0000-4000-8000-000000000010",
  last_snapshot_id: payload.snapshotId
};
assert.equal(monitorLinksSnapshot(monitorLink, payload.snapshotId), false);
assert.equal(
  monitorLinksSnapshot(monitorLink, payload.snapshotId, true),
  true,
  "alert Journal and scenario events must accept the evaluated trigger snapshot"
);
assert.equal(
  journalMonitorIdForSnapshot("snapshot-current", { monitorId: "monitor-current", snapshotId: "snapshot-current" }, null, false),
  "monitor-current",
  "Journal may link a monitor created from the current snapshot"
);
assert.equal(
  journalMonitorIdForSnapshot("snapshot-refreshed", { monitorId: "monitor-old", snapshotId: "snapshot-old" }, null, false),
  null,
  "Journal must not link a monitor from an older refreshed snapshot"
);
assert.equal(
  journalMonitorIdForSnapshot("snapshot-alert", null, "monitor-alert", true),
  "monitor-alert",
  "exact alert continuity may preserve its monitor link"
);
assert.equal(
  journalMonitorIdForSnapshot("snapshot-refreshed", null, "monitor-alert", false),
  null,
  "refreshed alert continuity must drop its stale monitor link"
);
assert.equal(isPerpetualSnapshotScopedStateCurrent("snapshot-a", { snapshotId: "snapshot-a" }), true);
assert.equal(
  isPerpetualSnapshotScopedStateCurrent("snapshot-b", { snapshotId: "snapshot-a" }),
  false,
  "a Journal result from snapshot A must not appear as the saved state for refreshed snapshot B"
);

assert.equal(isPerpetualSnapshotGenerationEnabled("off"), false, "off must be a real snapshot generation kill switch");
assert.equal(isPerpetualSnapshotGenerationEnabled("shadow"), true);
assert.equal(shouldRunPerpetualRevenueMaintenance("shadow"), true, "shadow data must still receive retention maintenance");
assert.equal(shouldRunPerpetualRevenueMaintenance("off"), true, "retention must continue after the feature kill switch is turned off");
assert.equal(
  resolvePushScannerOrigin("https://protected-deployment.vercel.app/api/push-cron", "https://chartradar.kr/", "production"),
  "https://chartradar.kr",
  "production optional sources must use the public canonical host"
);
assert.equal(
  resolvePushScannerOrigin("http://127.0.0.1:3000/api/push-cron", undefined, "development"),
  "http://127.0.0.1:3000",
  "local development may self-fetch its request origin"
);
assert.throws(
  () => resolvePushScannerOrigin("https://protected-deployment.vercel.app/api/push-cron", "http://chartradar.kr", "production"),
  /canonical HTTPS production host/
);
assert.throws(
  () => resolvePushScannerOrigin("https://protected-deployment.vercel.app/api/push-cron", "https://chartradar.ai", "production"),
  /canonical HTTPS production host/
);
assert.throws(
  () => resolvePushScannerOrigin("https://protected-deployment.vercel.app/api/push-cron", "not a URL", "production"),
  /Invalid URL/
);

const paginationSource = Array.from({ length: 1_001 }, (_, index) => index);
const pageOffsets: number[] = [];
async function runAsyncAssertions() {
  const paginated = await collectPaginatedRows(async (offset, limit) => {
    pageOffsets.push(offset);
    return paginationSource.slice(offset, offset + limit);
  }, 500);
  assert.equal(paginated.length, 1_001, "service-role scans must not silently stop at the REST 1,000-row boundary");
  assert.deepEqual(pageOffsets, [0, 500, 1_000]);

  const jsonPayload = await readOptionalJson<{ briefing?: { headline?: string } }>(new Response(
    JSON.stringify({ briefing: { headline: "fixture headline" } }),
    { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
  ), "radar-news-crypto");
  assert.equal(jsonPayload?.briefing?.headline, "fixture headline", "a JSON optional source must remain readable");
  await assert.rejects(
    () => readOptionalJson(new Response("<!doctype html><title>Vercel Login</title>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" }
    }), "radar-news-crypto"),
    /non-JSON response/,
    "deployment protection HTML must be reported as a controlled optional-source failure"
  );

  console.log("Structured Perpetual push target and delivery recovery contract passed.");
}

void runAsyncAssertions().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
