// Chart Radar Pro 결제 모델과 구독 플랜을 보여주는 페이지입니다.
import { AppFooter } from "@/components/AppFooter";
import { Header } from "@/components/Header";
import { EventWorkspaceHeader } from "@/components/news/EventWorkspaceFrame";
import { ProPricingPanel } from "@/components/ProPricingPanel";
import { eventRadarEnabled, eventRadarSourceIds } from "@/lib/eventRadar";
import { isFirebaseMessagingConfigured } from "@/lib/server/firebaseMessaging";
import Link from "next/link";
import { RadarTopNav } from "@/components/RadarTopNav";
import { safeReturnTo } from "@/lib/authRedirect";
import type { BillingPageScope } from "@/lib/billing";
import {
  normalizeCoinProPlacement,
  normalizeCoinProRouteKey,
  normalizeCoinProSource,
  normalizeCoinSymbol,
  eventRadarStoreReturnTo,
  returnToFromRouteKey,
  routeKeyFromReturnTo
} from "@/lib/coinProConversion";
import { isNewsImpactUiEnabled, newsImpactMode } from "@/lib/server/newsImpactMode";

function normalizeBillingScope(market: string | undefined): BillingPageScope {
  if (market === "crypto" || market === "coin") return "crypto";
  if (market === "stocks" || market === "stock" || market === "global") return "stocks";
  return "all";
}

export default async function ProPage({ searchParams }: { searchParams: Promise<{
  market?: string | string[];
  source?: string | string[];
  placement?: string | string[];
  route?: string | string[];
  returnTo?: string | string[];
  symbol?: string | string[];
  funnel?: string | string[];
}> }) {
  const { market, source, placement, route, returnTo: rawReturnTo, symbol, funnel } = await searchParams;
  const marketScope = normalizeBillingScope(Array.isArray(market) ? market[0] : market);
  const attributionSource = normalizeCoinProSource(Array.isArray(source) ? source[0] : source);
  const attributionPlacement = normalizeCoinProPlacement(Array.isArray(placement) ? placement[0] : placement);
  const rawRoute = Array.isArray(route) ? route[0] : route;
  const rawReturn = Array.isArray(rawReturnTo) ? rawReturnTo[0] : rawReturnTo;
  const routeKey = rawRoute ? normalizeCoinProRouteKey(rawRoute) : routeKeyFromReturnTo(rawReturn);
  const eventPricing = eventRadarEnabled();
  const eventSources = eventPricing ? eventRadarSourceIds() : [];
  const eventPushSources = new Set((process.env.EVENT_RADAR_PUSH_SOURCES ?? "").split(",").map(source => source.trim()));
  const eventPushAvailable = eventPricing && (process.env.EVENT_RADAR_MODE === "local" || (
    process.env.EVENT_RADAR_PUSH === "enabled" && Boolean(process.env.CRON_SECRET) &&
    isFirebaseMessagingConfigured() && eventSources.some(source => eventPushSources.has(source))
  ));
  const exchangeNoticesAvailable = eventSources.some(source => ["upbit_notices", "bithumb_notices", "binance_notices"].includes(source));
  const fallbackReturnTo = eventPricing ? "/" : marketScope === "stocks"
    ? "/global"
    : marketScope === "crypto"
      ? returnToFromRouteKey(routeKey)
      : "/";
  const returnTo = safeReturnTo(rawReturn, fallbackReturnTo);
  const radarReturn = eventPricing ? eventRadarStoreReturnTo(returnTo) : null;
  const radarBackLabel = radarReturn?.includes("event=") ? "보던 사건으로" : radarReturn?.includes("asset=") ? "보던 종목으로" : radarReturn === "/?view=alerts" ? "알림함으로" : "사건 피드로";
  const attributionSymbol = normalizeCoinSymbol(Array.isArray(symbol) ? symbol[0] : symbol);
  const rawFunnel = Array.isArray(funnel) ? funnel[0] : funnel;
  const incomingFunnelSessionId = rawFunnel && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawFunnel)
    ? rawFunnel
    : null;
  const navMarket = marketScope === "stocks" ? "stocks" : marketScope === "crypto" ? "crypto" : "all";
  const headerMarket = marketScope === "stocks" ? "stocks" : marketScope === "crypto" ? "crypto" : undefined;

  return (
    <main className="min-h-full px-3 pb-[calc(3rem+env(safe-area-inset-bottom))] sm:px-5">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 sm:gap-5">
        {eventPricing ? <EventWorkspaceHeader /> : <Header market={headerMarket} />}
        {eventPricing ? <Link className="w-fit text-sm underline" href={radarReturn ?? "/"}>{radarBackLabel}</Link> : <RadarTopNav market={navMarket} newsImpactEnabled={isNewsImpactUiEnabled(newsImpactMode())} />}
        <ProPricingPanel
          eventPricing={eventPricing}
          eventPushAvailable={eventPushAvailable}
          exchangeNoticesAvailable={exchangeNoticesAvailable}
          marketScope={marketScope}
          attributionSource={attributionSource}
          attributionPlacement={attributionPlacement}
          routeKey={routeKey}
          symbol={attributionSymbol}
          incomingFunnelSessionId={incomingFunnelSessionId}
          returnTo={returnTo}
        />
        <AppFooter />
      </div>
    </main>
  );
}
