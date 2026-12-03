import { isVenueAsset,eventRadarAssets } from "./eventRadar";
// 앱 푸시 알림 데이터에서 안전한 내부 이동 경로를 결정합니다.
import { isLiquidationAlertKey } from "./liquidationAlert";
export type PushTargetData = Record<string, unknown>;

const allowedPushTargetPaths = new Set([
  "/alerts",
  "/crypto",
  "/alts",
  "/global",
  "/global/assets",
  "/schedule",
  "/news?market=global",
  "/news?market=crypto",
  "/journal?market=global",
  "/journal?market=crypto"
]);

const cryptoMajorSymbols = new Set(["BTC", "BTCUSDT", "BTCUSDT.P", "ETH", "ETHUSDT", "ETHUSDT.P"]);
const globalAssetSymbols = new Set(["QQQ", "SPY", "NQ=F", "ES=F", "VIX", "^VIX", "VIXY", "NVDA", "SMH", "SOXX", "AMD", "GLD", "CL=F"]);

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizedValue(value: unknown) {
  return stringValue(value).toLowerCase().replace(/-/g, "_");
}

function normalizedSymbol(value: unknown) {
  return stringValue(value).toUpperCase();
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export interface PerpetualAlertContext {
  asset: "btc" | "eth";
  snapshotId: string;
  monitorId: string;
  conditionId: string | null;
}

export function perpetualAlertContextFromPushData(data: PushTargetData): PerpetualAlertContext | null {
  if (normalizedValue(data.destination) !== "perpetual_snapshot") return null;
  if (normalizedValue(data.type) !== "perpetual_scenario") return null;
  const asset = normalizedValue(data.asset);
  const snapshotId = stringValue(data.snapshotId ?? data.snapshot_id);
  const monitorId = stringValue(data.monitorId ?? data.monitor_id);
  const conditionId = stringValue(data.conditionId ?? data.condition_id);
  if ((asset !== "btc" && asset !== "eth") || !isUuid(snapshotId) || !isUuid(monitorId)) return null;
  return { asset, snapshotId, monitorId, conditionId: conditionId || null };
}

function perpetualSnapshotTarget(data: PushTargetData) {
  const context = perpetualAlertContextFromPushData(data);
  if (!context) return null;
  const { asset, snapshotId, monitorId } = context;
  const params = new URLSearchParams({ asset, snapshot: snapshotId, source: "alert", monitor: monitorId });
  return `/crypto/perpetual?${params.toString()}`;
}

function newsImpactTarget(data: PushTargetData) {
  const type = normalizedValue(data.type);
  const destination = normalizedValue(data.destination);
  if (type !== "news_impact" && destination !== "news_impact") return null;
  const eventId = stringValue(data.eventId ?? data.event_id);
  if (!isUuid(eventId)) return null;
  const market = normalizedValue(data.market);
  if (market === "global" || market === "stocks") {
    return `/news?market=global&event=${encodeURIComponent(eventId)}&source=alert`;
  }
  const asset = normalizedValue(data.asset);
  const safeAsset = asset === "eth" ? "eth" : "btc";
  return `/crypto/news?asset=${safeAsset}&event=${encodeURIComponent(eventId)}&source=alert`;
}

export function sanitizePushTargetPath(value: unknown) {
  const path = stringValue(value);
  if (!path) return null;
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return null;
  if (/[\u0000-\u001f]/.test(path)) return null;
  return allowedPushTargetPaths.has(path) ? path : null;
}

function isCryptoMajorSymbol(symbol: string) {
  return cryptoMajorSymbols.has(symbol);
}

function isGlobalAssetSymbol(symbol: string) {
  return globalAssetSymbols.has(symbol);
}

function isMacroLike(type: string, alertKind: string) {
  return (
    alertKind === "macro" ||
    alertKind === "macro_event" ||
    alertKind === "news" ||
    alertKind === "event_pressure" ||
    type === "macro_news" ||
    type === "macro_event" ||
    type === "news" ||
    type === "event_pressure"
  );
}

function routeFromPushMetadata(data: PushTargetData) {
  const type = normalizedValue(data.type);
  const alertKind = normalizedValue(data.alertKind ?? data.alert_kind ?? data.kind);
  const market = normalizedValue(data.market);
  const symbol = normalizedSymbol(data.symbol);

  if (alertKind === "liquidation" || type === "liquidation" || type === "liquidation_pressure") return "/crypto";
  if (isMacroLike(type, alertKind)) return market === "crypto" ? "/news?market=crypto" : "/news?market=global";
  if (alertKind === "global_momentum" || alertKind === "risk_off" || alertKind === "semiconductor_leadership") return "/global";
  if (alertKind === "global_asset" || market === "global_asset") return "/global/assets";
  if ((market === "global" || market === "stocks") && symbol && isGlobalAssetSymbol(symbol)) return "/global/assets";
  if (market === "global" || market === "stocks") return "/global";
  if (market === "alts") return "/alts";
  if ((market === "crypto" || alertKind === "market_scout" || alertKind === "watchlist") && symbol) {
    return isCryptoMajorSymbol(symbol) ? "/crypto" : "/alts";
  }
  if (market === "crypto") return "/crypto";
  if (type === "push_test") return "/alerts";

  return null;
}

export function resolvePushTargetPath(data: PushTargetData | null | undefined) {
  const payload = data ?? {};
  if (normalizedValue(payload.type) === "event_radar") {
    const id = stringValue(payload.eventId);
    const asset = stringValue(payload.asset).toLowerCase();
    if (isUuid(id) && eventRadarAssets.some(a=>a.scope==="stocks" && a.id===asset)) return "/?event="+id+"&asset="+asset;
    return isUuid(id) ? "/crypto/news?feed=events&event=" + id + (eventRadarAssets.some(c=>c.scope==="crypto" && c.id===asset) || isVenueAsset(asset) ? "&asset=" + asset : "") : "/alerts";
  }
  if (normalizedValue(payload.destination) === "liquidation_alert") {
    return isLiquidationAlertKey(payload.event_key)
      ? "/crypto/liquidation-alert?event=" + encodeURIComponent(payload.event_key)
      : "/crypto/alertlist";
  }
  if (normalizedValue(payload.destination) === "rapid_price_move" || normalizedValue(payload.type) === "rapid_price_move") {
    return typeof payload.event_key === "string" && /^rapid-price-move:(BTCUSDT|ETHUSDT):(up|down):\d{10}$/.test(payload.event_key)
      ? `/crypto/price-alert?event=${encodeURIComponent(payload.event_key)}`
      : "/crypto/alertlist";
  }
  if (normalizedValue(payload.destination) === "crypto_scout" && normalizedValue(payload.type) === "radar_grade" && normalizedValue(payload.market) === "crypto") {
    const symbol = normalizedSymbol(payload.symbol);
    const timeframe = stringValue(payload.timeframe);
    if (/^[A-Z0-9]{2,30}USDT\.P$/.test(symbol) && !isCryptoMajorSymbol(symbol) && ["15m", "1h", "4h", "1d"].includes(timeframe)) {
      const params = new URLSearchParams({ symbol, timeframe, source: "alert" });
      return `/crypto/perpetual/alts?${params.toString()}`;
    }
    return "/alts";
  }
  const newsTarget = newsImpactTarget(payload);
  if (newsTarget) return newsTarget;
  const perpetualTarget = perpetualSnapshotTarget(payload);
  if (perpetualTarget) return perpetualTarget;
  if (normalizedValue(payload.destination) === "perpetual_snapshot" || normalizedValue(payload.type) === "perpetual_scenario") {
    return "/alerts";
  }
  const explicitTargetPath = sanitizePushTargetPath(payload.targetPath);
  if (normalizedValue(payload.type) === "push_test" && normalizedValue(payload.kind) === "default") return "/alerts";
  if (explicitTargetPath && explicitTargetPath !== "/alerts") return explicitTargetPath;

  const metadataTargetPath = routeFromPushMetadata(payload);
  if (metadataTargetPath) return metadataTargetPath;
  if (explicitTargetPath) return explicitTargetPath;

  return sanitizePushTargetPath(payload.target) ?? "/alerts";
}
