"use client";
// Pro 구독 플랜과 결제 시작 버튼을 보여주는 판매 패널입니다.
import Link from "next/link";
import { useRadarForeground } from "./news/useRadarActivity";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bell, BookOpen, CheckCircle2, Gauge, Loader2, ShieldAlert, ShieldCheck, Sparkles, type LucideIcon } from "lucide-react";
import {
  type BillingEntitlementPlan,
  type BillingPlanId,
  type BillingPageScope,
  type BillingPlan,
  billingPlans,
  getBillingPlansForPage,
  formatKrw,
  getEntitlementLabel,
  hasMarketEntitlement,
  subscriptionTrustNotes
} from "@/lib/billing";
import {
  fetchNativePlanOffers,
  getNativePurchasePlatform,
  isNativePurchaseAvailable,
  NativePurchaseError,
  purchaseNativePlan,
  restoreNativeEntitlement,
  type NativeEntitlementPendingCode,
  type NativePlanOffer,
  type NativePurchaseStageEvent
} from "@/lib/mobilePurchases";
import { supabaseAuthRefreshEvent } from "@/lib/supabase";
import { useSupabaseAuth } from "@/lib/useSupabaseAuth";
import { retainPurchaseOperation } from "@/lib/nativePurchaseErrors";
import { adoptFunnelSessionId, getFunnelSessionId, trackProductEvent } from "@/lib/trackProductEvent";
import {
  buildCoinProPlayStoreUrl,
  buildEventRadarPlayStoreUrl,
  type CoinProPlacement,
  type CoinProRouteKey,
  type CoinProSource
} from "@/lib/coinProConversion";
import { ActionButton, AppSurface, DataRow, MetricRow, PanelCard, SectionHeader, StatusPill } from "@/components/ui/DesignPrimitives";
import { ProgressiveDetails } from "@/components/ProgressiveDetails";
import { ConditionWalkthrough } from "@/components/coin/ConditionWalkthrough";
import { CoinProValueComparison } from "@/components/coin/CoinProValueComparison";
import { DecisionWorkspace } from "@/components/coin/DecisionWorkspace";

type CheckoutState =
  | { status: "idle" }
  | { status: "loading"; planId: string; stageText?: string }
  | { status: "restoring" }
  | { status: "entitlement_sync_pending"; planId: string; code: NativeEntitlementPendingCode; text: string }
  | { status: "message"; tone: "info" | "error"; text: string; planId?: string };

type ValueCardTone = "info" | "watch" | "risk" | "long" | "locked";

const NATIVE_CHECKOUT_TIMEOUT_MS = 60_000;
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.staronlabs.chartradar";
const NATIVE_CHECKOUT_TIMEOUT_MESSAGE = "Google Play 결제창을 여는 데 시간이 오래 걸리고 있습니다. 앱을 다시 열거나 잠시 후 다시 시도해 주세요.";

class NativeCheckoutTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeCheckoutTimeoutError";
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  shouldReject = () => true,
  onTimeout = () => undefined
) {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timeoutId = setTimeout(() => {
      if (shouldReject()) {
        onTimeout();
        reject(new NativeCheckoutTimeoutError(message));
      }
    }, timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function nativeStageText(event: NativePurchaseStageEvent) {
  switch (event.stage) {
    case "native_start":
      return "결제 단계: Android 결제 환경을 확인하는 중입니다.";
    case "configure_start":
      return "결제 단계: 결제 서비스를 연결하는 중입니다.";
    case "configure_success":
      return "결제 단계: 결제 서비스 연결이 확인됐습니다.";
    case "configure_cached":
      return "결제 단계: 기존 결제 서비스 연결을 사용합니다.";
    case "get_products_start":
      return "결제 단계: Google Play 상품 정보를 확인하는 중입니다.";
    case "get_products_success":
      return `결제 단계: Google Play 상품 ${event.details?.productCount ?? 0}개를 확인했습니다.`;
    case "product_matched":
      return event.details?.matched
        ? "결제 단계: 요청한 Google Play 상품을 찾았습니다."
        : "결제 단계: 요청한 Google Play 상품을 찾지 못했습니다.";
    case "base_plan_matched":
      return event.details?.matched
        ? "결제 단계: Google Play 기본 요금제를 확인했습니다."
        : "결제 단계: Google Play 기본 요금제를 찾지 못했습니다.";
    case "purchase_start":
      return "결제 단계: Google Play 결제창을 요청했습니다.";
    case "purchase_success":
      return "결제 단계: Google Play 결제가 완료됐습니다.";
    case "entitlement_sync_start":
      return "결제 단계: 계정에 Pro 권한을 연결하는 중입니다.";
    case "entitlement_sync_success":
      return "결제 단계: Pro 권한이 확인됐습니다.";
    case "entitlement_sync_pending":
      return "결제 단계: 결제는 완료됐고 Pro 권한 반영을 확인 중입니다.";
    case "purchase_cancel":
      return "결제 단계: 결제가 취소되었습니다.";
    case "purchase_error":
      return "결제 단계: 결제창 요청 중 오류가 발생했습니다.";
    default:
      return "결제 단계: Google Play 결제 상태를 확인하는 중입니다.";
  }
}

function nativeCheckoutErrorMessage(error: unknown, lastStage?: NativePurchaseStageEvent) {
  if (error instanceof NativeCheckoutTimeoutError) {
    if (lastStage?.stage === "purchase_start") {
      return "상품과 기본 요금제는 확인됐지만 Google Play 결제창 요청 단계에서 지연되고 있습니다. 앱을 다시 열거나 잠시 후 다시 시도해 주세요.";
    }
    if (lastStage?.stage === "get_products_start") {
      return "Google Play 상품 정보를 불러오는 단계에서 응답이 지연되고 있습니다. Play 스토어 계정과 네트워크 상태를 확인한 뒤 다시 시도해 주세요.";
    }
    if (lastStage?.stage === "base_plan_matched" || lastStage?.stage === "product_matched" || lastStage?.stage === "get_products_success") {
      return "상품 정보는 확인됐지만 Google Play 결제창을 여는 단계로 넘어가는 데 시간이 오래 걸리고 있습니다. 잠시 후 다시 시도해 주세요.";
    }
    return NATIVE_CHECKOUT_TIMEOUT_MESSAGE;
  }

  if (error instanceof NativePurchaseError) {
    if (error.diagnostic) return error.diagnostic.message;
    if (error.code === "purchase_cancelled") return "결제가 취소되었습니다.";
    if (error.code === "configure_timeout") {
      return "Android 결제 서비스 연결 단계에서 응답이 지연되고 있습니다. 앱을 완전히 닫았다가 다시 열고, Play 스토어 계정 상태를 확인한 뒤 다시 시도해 주세요.";
    }
    if (error.code === "product_load_failed" || error.code === "product_not_found" || error.code === "base_plan_not_found") {
      return "Google Play 상품 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
    }
  }

  return "결제창을 열지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

function logNativeCheckout(event: string, details: Record<string, string | boolean | number> = {}) {
  console.info(`[ChartRadar billing] ${event}`, details);
}

function scopeCopy(scope: BillingPageScope, placement: CoinProPlacement = "direct_paywall") {
  if (scope === "crypto") {
    const contextual = placement === "alt_daily_limit" || placement === "alt_usage_banner" || placement === "alt_scout_results" || placement === "watchlist_limit"
      ? {
          title: "보던 알트 판단을 감시와 복기로 이어가세요",
          body: "알트 상세 분석 제한을 풀고 관심 코인 50개를 추적합니다. 확인 조건을 감시로 저장하면 알림 당시 가격·뉴스·근거를 복기할 수 있습니다."
        }
      : placement === "perpetual_monitor_lock" || placement === "alert_limit"
        ? {
            title: "두 번째 조건부터 앱이 대신 확인합니다",
            body: "Basic 감시 1개를 20개로 늘리고, 조건이 오면 알림 당시의 가격·근거·뉴스를 같은 복기 흐름으로 연결합니다."
          }
        : placement === "perpetual_ai_lock" || placement === "ai_daily_limit"
          ? {
              title: "AI 설명을 한 번의 체험에서 반복 워크플로로 바꾸세요",
              body: "Basic 새 AI 브리핑 1회에서 Coin Pro 하루 24회로 늘리고, 조건 감시·알림·당시 근거 복기로 이어갑니다."
            }
          : {
              title: "차트를 다시 볼 기준과 근거를 한곳에.",
              body: "BTC·ETH의 상위 시간대 신호 가격·시각과 고급 구간을 확인하고, 여러 조건의 추적과 당시 판단 기록을 이어갑니다."
            };
    return {
      eyebrow: "COIN PRO",
      ...contextual
    };
  }

  if (scope === "stocks") {
    return {
      eyebrow: "GLOBAL PRO",
      title: "Global Pro에서 확인할 글로벌 맥락",
      body: "Basic은 미국장 30초 체크와 핵심 리스크를 보여주고, Global Pro는 먼저 볼 자산, 지수선물·매크로·섹터·이벤트 맥락까지 엽니다."
    };
  }

  return {
    eyebrow: "ALL MARKET PRO",
    title: "Pro에서 확인할 시장 기준",
    body: "Basic은 오늘 결론과 가장 큰 위험을 확인하는 흐름입니다. Pro는 결론이 강해지는 조건과 현재 판단이 달라지는 조건, 알림과 당시 판단 기록을 열어 코인과 글로벌 위험을 함께 비교하도록 돕습니다."
  };
}

function checkoutCtaLabel(
  plan: BillingPlan,
  nativePurchaseAvailable: boolean,
  isCovered: boolean,
  authenticated: boolean,
  trialEligible: boolean | null
) {
  if (isCovered) return "현재 권한으로 이용 중";
  if (!nativePurchaseAvailable && plan.id === "crypto_monthly") return "Google Play에서 14일 체험 가능 여부 확인";
  if (!nativePurchaseAvailable) return "Google Play에서 차트 레이더 열기";
  if (!authenticated) return "로그인하고 Pro 시작";
  if (plan.id === "crypto_monthly" && trialEligible === true) return "14일 무료 체험 시작";
  if (plan.id === "crypto_monthly" && trialEligible === false) return "Coin Pro 월간 시작";
  if (plan.marketScope === "crypto") return "Coin Pro로 코인 기준 보기";
  if (plan.marketScope === "stocks") return "Global Pro로 글로벌 맥락 보기";
  if (plan.marketScope === "bundle") return "All Market Pro로 시장 간 리스크 보기";
  return "Pro 시작하기";
}

function planScopeLabel(plan: BillingPlan) {
  if (plan.marketScope === "crypto") return "Coin Pro";
  if (plan.marketScope === "stocks") return "Global Pro";
  if (plan.marketScope === "bundle") return "All Market Pro";
  return "Basic";
}

function planScopeTone(plan: BillingPlan) {
  if (plan.marketScope === "trial") return "locked" as const;
  if (plan.marketScope === "bundle") return "watch" as const;
  return "info" as const;
}

function AccessValue({ open }: { open: boolean }) {
  return <span className={open ? "text-ui-long" : "text-ui-locked"}>{open ? "열림" : "Basic"}</span>;
}

const planDepthRows: Array<{ label: string; value: string; detail: string; tone: ValueCardTone }> = [
  {
    label: "Basic",
    value: "매일 쓸 수 있는 핵심 판단",
    detail: "현재 상태·위험·다음 조건, 시간대별 방향, 최근 15분 추세 신호, 조건 감시 1개를 제공합니다.",
    tone: "locked"
  },
  {
    label: "Coin Pro",
    value: "더 깊은 근거·감시·복기",
    detail: "1시간·4시간 신호 가격과 시각, 고급 구간·수치, AI 해설, 조건 20개와 알림 당시 선물 판단 복기를 엽니다.",
    tone: "info"
  },
  {
    label: "Global Pro",
    value: "글로벌 리스크 맥락",
    detail: "미국장 30초 체크 이후 먼저 볼 자산, 매크로 압력, 이벤트 맥락을 엽니다.",
    tone: "info"
  },
  {
    label: "All Market Pro",
    value: "시장 간 리스크 흐름",
    detail: "코인과 글로벌 리스크를 비교하고 알림·복기 흐름으로 이어 봅니다.",
    tone: "watch"
  }
];

const proUnlockItems: Array<{ icon: LucideIcon; title: string; detail: string }> = [
  {
    icon: Gauge,
    title: "추적 조건",
    detail: "오늘 결론 뒤에 어떤 조건을 다시 확인해야 하는지 코인과 글로벌 화면에서 더 자세히 봅니다."
  },
  {
    icon: ShieldAlert,
    title: "현재 판단이 달라지는 조건",
    detail: "지금 보고 있는 흐름을 계속 참고해도 되는지, 어떤 가격에서 다시 확인해야 하는지 분리해서 보여줍니다."
  },
  {
    icon: BookOpen,
    title: "세부 리스크",
    detail: "변동성, 체결 흐름, 매크로 압력, 섹터와 대장주 흐름을 첫 결론 아래에서 나눠 봅니다."
  },
  {
    icon: Bell,
    title: "알림·판단 기록 연결",
    detail: "확인 조건을 알림과 당시 판단 기록으로 이어가며 같은 기준으로 다시 점검합니다."
  }
];

const cryptoProUnlockItems: Array<{ icon: LucideIcon; title: string; detail: string }> = [
  {
    icon: Gauge,
    title: "1시간·4시간 신호의 발생 지점",
    detail: "Basic의 방향 요약을 넘어 추세 확인(MSB)과 흐름 전환(CHoCH)이 나온 가격·시각을 시간대별로 확인합니다."
  },
  {
    icon: ShieldAlert,
    title: "중요 가격대와 위험 구간",
    detail: "OB·FVG·Sweep·CISD·POC·고평가/저평가 구간을 쉬운 설명과 실제 가격으로 함께 봅니다."
  },
  {
    icon: Sparkles,
    title: "숫자를 연결하는 AI 해설",
    detail: "구조·체결·청산·포지션 데이터를 따로 읽지 않아도 현재 판단을 지지하거나 방해하는 근거를 한 흐름으로 풉니다."
  },
  {
    icon: Bell,
    title: "20개 조건 감시와 판단 복기",
    detail: "중요 조건을 최대 20개까지 감시하고, 알림 당시의 선물 분석과 확인 조건을 판단 기록에서 다시 확인합니다."
  }
];

const preSubscriptionNotes = [
  "Pro는 판단 보조 범위를 넓히는 구독이며 특정 거래 권유가 아닙니다.",
  "확인 조건과 세부 리스크를 더 자세히 보여주지만 결과를 보장하지 않습니다.",
  "가격과 시장 데이터는 제공처, 갱신 주기, 실제 거래 화면에 따라 차이가 날 수 있습니다.",
  "최종 판단과 책임은 사용자 본인에게 있습니다."
];

const planDisplayCopy: Partial<Record<BillingPlanId, { description: string; highlights: string[] }>> = {
  free: {
    description: "Basic도 현재 상태·위험·다음 조건과 시간대별 방향, 조건 감시 1개를 제공합니다.",
    highlights: ["현재 상태와 핵심 위험", "15분·1시간·4시간 방향", "조건 감시 1개와 판단 기록"]
  },
  crypto_monthly: {
    description: "BTC·ETH의 시간대별 신호 발생 가격·시각, 고급 가격 구간과 AI 해설을 보고 최대 20개 조건 감시·알림·당시 판단 복기로 이어갑니다.",
    highlights: ["1시간·4시간 신호 가격과 시각", "고급 구간·수치와 AI 해설", "조건 20개·알림 당시 판단 복기"]
  },
  crypto_yearly: {
    description: "코인 조건과 리스크를 반복 점검하는 사용자를 위한 연간 플랜입니다.",
    highlights: ["Coin Pro 전체 기준과 리스크", "반복 점검에 맞춘 연간 플랜", "코인 알림과 복기 흐름 연결"]
  },
  stocks_monthly: {
    description: "미국장 30초 체크 이후 지수선물, 매크로, 이벤트, 섹터·대장주 맥락을 확인합니다.",
    highlights: ["지수선물·매크로 리스크 맥락", "이벤트와 섹터 흐름 확인", "글로벌 알림과 복기 흐름 연결"]
  },
  stocks_yearly: {
    description: "미국장과 매크로 흐름을 꾸준히 점검하는 사용자를 위한 연간 플랜입니다.",
    highlights: ["Global Pro 전체 맥락", "반복 점검에 맞춘 연간 플랜", "이벤트와 자산 흐름 확인"]
  },
  bundle_monthly: {
    description: "Coin Pro와 Global Pro 범위를 함께 열어 코인·글로벌 리스크를 비교하고 혼합 알림·리뷰로 이어갑니다.",
    highlights: ["코인·글로벌 리스크 비교", "복수 시장 알림 조건", "통합 리뷰 흐름"]
  },
  bundle_yearly: {
    description: "코인과 글로벌 리스크를 6개월 단위로 함께 추적하는 자동 갱신 통합 구독입니다.",
    highlights: ["All Market Pro 전체 기준", "시장 간 리스크 비교", "복수 시장 알림과 통합 리뷰"]
  }
};

function getPlanDisplayCopy(plan: BillingPlan) {
  return planDisplayCopy[plan.id] ?? { description: plan.description, highlights: plan.highlights };
}

function getPlanPayoffCopy(plan: BillingPlan) {
  if (plan.marketScope === "crypto") {
    return {
      title: "무료 판단 위에 더 깊은 근거와 반복 감시가 열립니다.",
      items: ["1시간·4시간 신호 가격·시각", "고급 구간·AI 해설", "최대 20개 감시와 알림 당시 복기"]
    };
  }

  if (plan.marketScope === "stocks") {
    return {
      title: "미국장 판단 이후의 시장 맥락까지 열립니다.",
      items: ["지수·선물 리스크 맥락", "이벤트와 섹터 흐름", "글로벌 Pro 알림 기준"]
    };
  }

  if (plan.marketScope === "bundle") {
    return {
      title: "코인과 글로벌 리스크를 한 화면 기준으로 묶어 봅니다.",
      items: ["Coin Pro 전체 기준", "Global Pro 전체 맥락", "시장 간 리스크 비교"]
    };
  }

  return {
    title: "Pro 판단 보조 기준이 열립니다.",
    items: ["추가 강화·무효화 기준", "세부 가격·수치", "알림·복기 흐름"]
  };
}

function ValueCard({
  label,
  value,
  detail,
  tone = "info"
}: {
  label: string;
  value: string;
  detail: string;
  tone?: ValueCardTone;
}) {
  return (
    <div className="border-t border-ui-line py-4">
      <StatusPill tone={tone}>{label}</StatusPill>
      <p className="mt-2 text-base font-semibold leading-6 text-ui-text [word-break:keep-all]">{value}</p>
      <p className="mt-2 text-ui-body leading-6 text-ui-muted [word-break:keep-all]">{detail}</p>
    </div>
  );
}

function ProUnlocksSection({ marketScope }: { marketScope: BillingPageScope }) {
  const items = marketScope === "crypto" ? cryptoProUnlockItems : proUnlockItems;
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        eyebrow="PRO UNLOCKS"
        title="Pro에서 열리는 것"
        description="가격보다 먼저 확인할 것은 Pro가 여는 판단 깊이입니다. 새 기능을 과장하지 않고, 이미 연결된 판단 보조 흐름을 기준으로 정리합니다."
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <article key={item.title} className="border-t border-ui-line py-4">
              <Icon size={18} className="text-ui-brand" aria-hidden />
              <h3 className="mt-3 text-sm font-semibold text-ui-text">{item.title}</h3>
              <p className="mt-2 text-ui-body leading-6 text-ui-muted [word-break:keep-all]">{item.detail}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

const eventBenefits = (push: boolean) => "코인·주식 합산 관심 종목 10개 · 종목별 사건 최대 50건 · " +
  (push ? "지원 사건 유형별 푸시와 후속 추적" : "후속 발표와 정정 추적");

function PlanCard({
  eventPricing,
  eventPushAvailable,
  plan,
  isBusy,
  isCurrent,
  isCovered,
  authenticated,
  loginHref,
  nativePurchaseAvailable,
  offer,
  storeHref,
  message,
  busyStageText,
  onCheckout,
  onStoreOpen,
  onAuthStart
}: {
  eventPricing: boolean;
  eventPushAvailable: boolean;
  plan: BillingPlan;
  isBusy: boolean;
  isCurrent: boolean;
  isCovered: boolean;
  authenticated: boolean;
  loginHref: string;
  nativePurchaseAvailable: boolean;
  offer?: NativePlanOffer;
  storeHref: string;
  message?: { tone: "info" | "error"; text: string };
  busyStageText?: string;
  onCheckout: (plan: BillingPlan) => void;
  onStoreOpen: (plan: BillingPlan) => void;
  onAuthStart: () => void;
}) {
  const hasMonthlyValue = plan.monthlyValue > 0 && plan.billingPeriodMonths > 1;
  const displayCopy = getPlanDisplayCopy(plan);
  const payoffCopy = getPlanPayoffCopy(plan);

  return (
    <AppSurface
      as="article"
      tone={plan.marketScope === "bundle" ? "elevated" : "panel"}
      variant="flat"
      padding="none"
      className="flex h-full min-w-0 flex-col rounded-ui border border-ui-line/60 bg-ui-panel/45 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {plan.id !== "crypto_monthly" ? <StatusPill tone={planScopeTone(plan)}>{eventPricing ? "코인 · 주식" : planScopeLabel(plan)}</StatusPill> : null}
            {isCurrent ? <StatusPill tone="long">현재 플랜</StatusPill> : null}
            {isCovered && !isCurrent ? <StatusPill tone="long">현재 권한에 포함</StatusPill> : null}
          </div>
          <h3 className="mt-1 break-keep text-ui-title font-semibold tracking-tight text-ui-text">{eventPricing ? "차트레이더 Pro 월간 구독" : plan.id === "crypto_monthly" ? "Coin Pro 월간 구독" : plan.displayName}</h3>
          {!eventPricing && plan.id !== "crypto_monthly" ? <p className="mt-1 text-ui-label font-semibold text-ui-subtle">{plan.periodLabel}</p> : null}
        </div>
      </div>

      {eventPricing && plan.marketScope !== "trial" && <p className="mt-3 text-sm leading-6 text-ui-text">{eventBenefits(eventPushAvailable)}</p>}
      {eventPricing && <p className="mt-2 text-xs text-ui-muted">스토어에는 기존 상품명 Global Pro 월간으로 표시됩니다. 기존 유료 구독에도 사건 Pro가 포함됩니다.</p>}
      <p className="mt-4 break-keep text-[1.35rem] font-semibold leading-tight tracking-tight text-ui-text min-[360px]:text-2xl">{offer?.priceLabel ?? (nativePurchaseAvailable && authenticated && getNativePurchasePlatform() === "android" ? "Google Play에서 가격 확인" : plan.priceLabel)}</p>
      {plan.id === "crypto_monthly" ? (
        <p className="mt-2 text-sm font-black leading-6 text-ui-brand [word-break:keep-all]">
          {offer?.trialEligible === true
            ? `14일 무료, 이후 월 ${offer.priceLabel} 자동 갱신 · 갱신 전 Google Play에서 언제든 해지`
            : "14일 무료 체험 가능 여부와 갱신일은 Google Play 결제 화면에서 확인됩니다."}
        </p>
      ) : null}
      {hasMonthlyValue ? (
        <p className="mt-1 text-ui-label font-semibold text-ui-muted">월 환산 {formatKrw(plan.monthlyValue)}</p>
      ) : null}
      <div className="mt-4">
        {isCovered ? (
          <ActionButton tone="secondary" disabled className="w-full whitespace-normal break-keep px-2 text-center leading-5 min-[360px]:px-3">
            {checkoutCtaLabel(plan, nativePurchaseAvailable, true, authenticated, offer?.trialEligible ?? null)}
          </ActionButton>
        ) : !nativePurchaseAvailable ? (
          <ActionButton tone="primary" href={storeHref} onNavigate={() => onStoreOpen(plan)} className="w-full whitespace-normal break-keep px-2 text-center leading-5 min-[360px]:px-3">
            {checkoutCtaLabel(plan, false, false, authenticated, offer?.trialEligible ?? null)}
          </ActionButton>
        ) : !authenticated ? (
          <ActionButton tone="primary" href={loginHref} onNavigate={onAuthStart} className="w-full whitespace-normal break-keep px-2 text-center leading-5 min-[360px]:px-3">
            {checkoutCtaLabel(plan, true, false, false, offer?.trialEligible ?? null)}
          </ActionButton>
        ) : (
          <ActionButton tone="primary" onClick={() => onCheckout(plan)} disabled={isBusy} className="w-full whitespace-normal break-keep px-2 text-center leading-5 min-[360px]:px-3">
            {isBusy ? <Loader2 className="mr-2 animate-spin" size={16} aria-hidden /> : null}
            {eventPricing && plan.id !== "crypto_monthly" ? "차트레이더 Pro 구독하기" : checkoutCtaLabel(plan, true, false, true, offer?.trialEligible ?? null)}
          </ActionButton>
        )}
      </div>

      <p className="mt-3 text-xs font-semibold leading-5 text-ui-subtle [word-break:keep-all]">{plan.renewalText}</p>
      {!eventPricing && <ProgressiveDetails title="포함 기능과 이용 범위">
      <p className="text-xs font-semibold text-ui-muted">{plan.displayName}</p>
      <p className="text-ui-body text-ui-muted [word-break:keep-all]">{displayCopy.description}</p>
      <ul className="mt-4 space-y-2 text-sm text-ui-muted">
        {displayCopy.highlights.map((item) => (
          <li key={item} className="flex gap-2 [word-break:keep-all]">
            <CheckCircle2 className="mt-0.5 shrink-0 text-ui-long" size={15} aria-hidden />
            <span>{item}</span>
          </li>
        ))}
      </ul>

      <div className="mt-4 border-y border-ui-line py-3">
        <StatusPill tone="long">업그레이드 즉시 열림</StatusPill>
        <p className="mt-2 text-sm font-semibold leading-6 text-ui-text [word-break:keep-all]">{payoffCopy.title}</p>
        <ul className="mt-3 grid gap-2 text-sm text-ui-muted">
          {payoffCopy.items.map((item) => (
            <li key={item} className="flex gap-2 [word-break:keep-all]">
              <CheckCircle2 className="mt-0.5 shrink-0 text-ui-long" size={15} aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      <AppSurface tone="inset" variant="list" padding="none" className="mt-4 border-y border-ui-line py-2">
        <MetricRow label="시장" value={<span className="block max-w-[9rem] whitespace-normal break-keep">{plan.limits.markets}</span>} />
        <MetricRow label="레이더" value={<span className="block max-w-[9rem] whitespace-normal break-keep">{plan.limits.radarScans}</span>} />
        <MetricRow label="관심목록" value={<span className="block max-w-[9rem] whitespace-normal break-keep">{plan.limits.watchlist}</span>} />
        <MetricRow label="알림" value={<span className="block max-w-[9rem] whitespace-normal break-keep">{plan.limits.alerts}</span>} />
      </AppSurface>
      </ProgressiveDetails>}

      <div className="mt-auto pt-5">
        {isBusy && busyStageText ? (
          <div role="status" aria-live="polite">
            <AppSurface tone="inset" variant="report" padding="md" className="mt-3 text-ui-muted">
              <StatusPill tone="info">결제 진행</StatusPill>
              <p className="mt-2 text-ui-body font-semibold [word-break:keep-all]">{busyStageText}</p>
            </AppSurface>
          </div>
        ) : null}
        {message ? (
          <div role={message.tone === "error" ? "alert" : "status"} aria-live="polite">
            <AppSurface tone="inset" variant="report" padding="md" className={`mt-3 ${message.tone === "error" ? "text-ui-short" : "text-ui-muted"}`}>
              <StatusPill tone={message.tone === "error" ? "risk" : "info"}>{message.tone === "error" ? "확인 필요" : "결제 상태"}</StatusPill>
              <p className="mt-2 text-ui-body font-semibold [word-break:keep-all]">{message.text}</p>
            </AppSurface>
          </div>
        ) : null}
      </div>
    </AppSurface>
  );
}

export function ProPricingPanel({
  eventPricing = false,
  eventPushAvailable = true,
  exchangeNoticesAvailable = true,
  marketScope = "all",
  attributionSource = "direct",
  attributionPlacement = "direct_paywall",
  routeKey = "crypto_home",
  symbol = null,
  incomingFunnelSessionId = null,
  returnTo = null
}: {
  marketScope?: BillingPageScope;
  attributionSource?: CoinProSource;
  attributionPlacement?: CoinProPlacement;
  routeKey?: CoinProRouteKey;
  symbol?: string | null;
  incomingFunnelSessionId?: string | null;
  returnTo?: string | null;
  eventPricing?: boolean;
  eventPushAvailable?: boolean;
  exchangeNoticesAvailable?: boolean;
} = {}) {
  const { session, user, profile, entitlementState, isLoading } = useSupabaseAuth();
  const [checkoutState, setCheckoutState] = useState<CheckoutState>({ status: "idle" });
  const [offerSnapshot, setOfferSnapshot] = useState<{owner: string; offers: Partial<Record<BillingPlanId, NativePlanOffer>>} | null>(null);
  const nativeOffers = offerSnapshot && offerSnapshot.owner === user?.id ? offerSnapshot.offers : {};
  const [funnelSessionId, setFunnelSessionId] = useState<string | null>(null);
  const checkoutRunRef = useRef(0);
  const isMountedRef = useRef(true);
  const lastNativeStageRef = useRef<NativePurchaseStageEvent | undefined>(undefined);
  const radarPriceSeen=useRef(false);
  const radarForeground=useRadarForeground();
  useEffect(()=>{
    if (eventPricing && radarForeground && !radarPriceSeen.current) {
      radarPriceSeen.current=true;
      void trackProductEvent({eventName:"radar_activity",surface:"news",properties:{action:"pricing"}});
    }
  },[eventPricing,radarForeground]);
  const trackedPaywallRef = useRef<string | null>(null);
  const trackedPaywallOfferRef = useRef<string | null>(null);
  const visiblePlans = useMemo(() => eventPricing ? billingPlans.filter(plan => plan.id === "free" || plan.id === "stocks_monthly") : getBillingPlansForPage(marketScope), [eventPricing, marketScope]);
  const freePlan = visiblePlans.find((plan) => plan.id === "free");
  const paidPlans = visiblePlans.filter((plan) => plan.id !== "free");
  const visiblePlanIds = useMemo(() => visiblePlans.map((plan) => plan.id).join("|"), [visiblePlans]);
  const copy = eventPricing ? {
    eyebrow: "ChartRadar Pro",
    title: "관심 종목의 사건과 알림",
    body: "무료로 관심 종목 2개를 저장하고 종목별 최근 사건 3건을 확인하세요." +
      (eventPushAvailable ? " 선택한 1개 종목의 중요한 공식 발표와 정정 알림을 받을 수 있습니다." : "")
  } : scopeCopy(marketScope, attributionPlacement);
  const eventSource = attributionSource;
  const nativePurchaseAvailable = isNativePurchaseAvailable();
  const currentPlanId = (profile?.plan ?? "free") as BillingEntitlementPlan;
  const currentPlanLabel = isLoading
    ? "확인 중"
    : entitlementState === "unavailable"
      ? "권한 확인 지연"
      : entitlementState === "deletion_pending"
        ? "계정 삭제 처리 대기"
        : session
          ? getEntitlementLabel(currentPlanId)
          : "로그인 필요";
  const hasCryptoAccess = hasMarketEntitlement(currentPlanId, "crypto");
  const hasGlobalAccess = hasMarketEntitlement(currentPlanId, "stocks");
  const pageParams = new URLSearchParams();
  if (marketScope !== "all") pageParams.set("market", marketScope);
  if (!eventPricing && attributionSource) pageParams.set("source", attributionSource);
  pageParams.set("placement", attributionPlacement);
  pageParams.set("route", routeKey);
  if (symbol) pageParams.set("symbol", symbol);
  if (returnTo) pageParams.set("returnTo", returnTo);
  const paywallReturnTo = `/pro${pageParams.size > 0 ? `?${pageParams.toString()}` : ""}`;
  const loginHref = `/login?returnTo=${encodeURIComponent(paywallReturnTo)}`;
  const plansDescription = nativePurchaseAvailable
    ? "표시된 가격과 결제 버튼은 기존 플랜 정보를 그대로 사용합니다. 필요한 시장 기준과 리뷰 흐름만 선택하세요."
    : marketScope === "crypto"
      ? "표시 가격은 앱 구독 기준이며, 버튼을 누르면 Google Play로 이동합니다."
      : "표시된 가격은 앱 구독 기준입니다. 웹에서는 Google Play의 차트 레이더 앱으로 이동해 구독할 수 있습니다.";
  const visibleDepthRows = marketScope === "crypto"
    ? planDepthRows.filter((item) => item.label === "Basic" || item.label === "Coin Pro")
    : marketScope === "stocks"
      ? planDepthRows.filter((item) => item.label !== "Coin Pro")
      : planDepthRows;
  const platform = getNativePurchasePlatform() ?? "web";
  const storeHref = eventPricing
    ? buildEventRadarPlayStoreUrl(marketScope, returnTo, funnelSessionId)
    : marketScope === "crypto" && funnelSessionId
      ? buildCoinProPlayStoreUrl({ source: eventSource, placement: attributionPlacement, routeKey, funnelSessionId, symbol })
      : PLAY_STORE_URL;
  const expectedTrialRenewalDate = useMemo(
    () => new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "long",
      day: "numeric"
    }).format(new Date(Date.now() + 14 * 24 * 60 * 60 * 1000)),
    []
  );
  const coinTrialEligibility = nativeOffers.crypto_monthly?.trialEligible ?? null;
  const coinMonthlyPrice = nativeOffers.crypto_monthly?.priceLabel;
  const coinTrialHero = coinTrialEligibility === true
    ? {
        badge: "신규 적격 계정 1회",
        title: `14일 무료, 이후 월 ${coinMonthlyPrice} 자동 갱신`,
        body: `오늘 시작하면 예상 첫 결제일은 ${expectedTrialRenewalDate}입니다. 실제 갱신일은 Google Play 결제창에서 확정되며, 갱신 전 Google Play 구독 관리에서 언제든 해지할 수 있습니다.`
      }
    : coinTrialEligibility === false
      ? {
          badge: "월간 구독",
          title: `월 ${coinMonthlyPrice} 자동 갱신`,
          body: "첫 결제일과 금액은 Google Play 결제창에서 확인할 수 있습니다."
        }
      : {
          badge: "Google Play에서 확인",
          title: "14일 무료 체험 대상 및 월 구독료",
          body: "신규 적격 계정은 14일 무료 체험을 받을 수 있습니다. 실제 체험 적용 여부, 첫 결제일과 갱신 금액은 로그인 후 Google Play 결제창에서 확정됩니다."
        };

  function funnelProperties(extra: Record<string, string | number | boolean> = {}) {
    return {
      source: eventSource,
      placement: attributionPlacement,
      routeKey,
      ...(symbol ? { symbol } : {}),
      platform,
      authState: session ? "authenticated" : "anonymous",
      variant: "coin-pro-v2",
      ...extra
    };
  }

  function trackAuthStart() {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem("chartRadar.coinPro.authPending.v1", JSON.stringify({ createdAt: Date.now() }));
    }
    void trackProductEvent({
      eventName: "auth_started",
      surface: "paywall",
      properties: funnelProperties()
    });
  }

  function trackStoreOpen(plan: BillingPlan) {
    void trackProductEvent({
      eventName: "store_opened",
      surface: "billing",
      properties: funnelProperties({
        planId: plan.id,
        provider: "google_play",
        ...(nativeOffers[plan.id]?.offerId ? { offerId: nativeOffers[plan.id]!.offerId! } : {})
      })
    });
  }

  function isPlanCovered(plan: BillingPlan) {
    if (eventPricing) return hasCryptoAccess || hasGlobalAccess;
    if (plan.marketScope === "crypto") return hasCryptoAccess;
    if (plan.marketScope === "stocks") return hasGlobalAccess;
    if (plan.marketScope === "bundle") return hasCryptoAccess && hasGlobalAccess;
    return false;
  }

  useEffect(() => {
    isMountedRef.current = true;
    setCheckoutState({ status: "idle" });
    setFunnelSessionId(incomingFunnelSessionId ? adoptFunnelSessionId(incomingFunnelSessionId) : getFunnelSessionId());
    return () => {
      isMountedRef.current = false;
      checkoutRunRef.current += 1;
    };
  }, [incomingFunnelSessionId, user?.id]);

  useEffect(() => {
    if (isLoading) return;
    const trackingKey = `${eventSource}:${attributionPlacement}:${routeKey}:${symbol ?? ""}`;
    if (trackedPaywallRef.current !== trackingKey) {
      trackedPaywallRef.current = trackingKey;
      void trackProductEvent({
        eventName: "paywall_viewed",
        surface: "paywall",
        properties: {
          source: eventSource,
          placement: attributionPlacement,
          routeKey,
          ...(symbol ? { symbol } : {}),
          platform,
          authState: session ? "authenticated" : "anonymous",
          variant: "coin-pro-v2"
        }
      });
    }
  }, [attributionPlacement, eventSource, isLoading, platform, routeKey, session, symbol]);

  useEffect(() => {
    if (isLoading || platform !== "android" || marketScope !== "crypto") return;
    const offer = nativeOffers.crypto_monthly;
    if (!offer || offer.trialEligible === null) return;
    const eligibilityVariant = offer.trialEligible
      ? "coin-pro-v2-trial-eligible"
      : "coin-pro-v2-trial-ineligible";
    const trackingKey = `${eligibilityVariant}:${offer.offerId ?? "no-offer"}:${user?.id ?? "anonymous"}`;
    if (trackedPaywallOfferRef.current === trackingKey) return;
    trackedPaywallOfferRef.current = trackingKey;
    void trackProductEvent({
      eventName: "paywall_viewed",
      surface: "paywall",
      properties: funnelProperties({
        variant: eligibilityVariant,
        ...(offer.offerId ? { offerId: offer.offerId } : {})
      })
    });
    // funnelProperties is intentionally evaluated only when the verified
    // native offer eligibility changes for this account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, marketScope, nativeOffers.crypto_monthly, platform, user?.id]);

  useEffect(() => {
    if (!session || typeof window === "undefined") return;
    const raw = window.sessionStorage.getItem("chartRadar.coinPro.authPending.v1");
    if (!raw) return;
    window.sessionStorage.removeItem("chartRadar.coinPro.authPending.v1");
    void trackProductEvent({
      eventName: "auth_completed",
      surface: "paywall",
      properties: funnelProperties()
    });
    // This event is tied to the one-shot continuation marker, not auth refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    if (!nativePurchaseAvailable || !user?.id) {
      setOfferSnapshot(null);
      return;
    }

    let cancelled = false;
    fetchNativePlanOffers(visiblePlans, user.id)
      .then((offers) => {
        if (!cancelled) setOfferSnapshot({owner: user.id, offers});
      })
      .catch(() => {
        if (!cancelled) setOfferSnapshot(null);
      });

    return () => {
      cancelled = true;
    };
  }, [nativePurchaseAvailable, user?.id, visiblePlanIds, visiblePlans]);

  async function startCheckout(plan: BillingPlan) {
    if (isPlanCovered(plan)) {
      setCheckoutState({ status: "message", tone: "info", text: "현재 구독 권한에 이미 포함된 상품입니다. 중복 결제를 시작하지 않았습니다.", planId: plan.id });
      return;
    }
    if (!nativePurchaseAvailable) {
      setCheckoutState({ status: "message", tone: "info", text: "Google Play의 차트 레이더 앱에서 구독을 시작해 주세요.", planId: plan.id });
      return;
    }

    if (entitlementState === "unavailable") {
      setCheckoutState({ status: "message", tone: "error", text: "구독 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." });
      return;
    }

    if (isLoading) {
      setCheckoutState({ status: "message", tone: "info", text: "계정 상태를 확인하고 있습니다. 잠시 후 다시 눌러 주세요." });
      return;
    }

    if (entitlementState === "deletion_pending") {
      setCheckoutState({ status: "message", tone: "info", text: "계정 삭제 요청이 처리 중이어서 새 구독을 시작할 수 없습니다." });
      return;
    }

    if (!session?.accessToken) {
      setCheckoutState({ status: "message", tone: "info", text: "결제 후 Pro 기능을 바로 이용하려면 먼저 로그인해야 합니다. 로그인 후 같은 화면에서 결제를 다시 시작해 주세요." });
      return;
    }

    const checkoutRunId = checkoutRunRef.current + 1;
    const purchaseAttributionId = crypto.randomUUID();
    const checkoutFunnelSessionId = funnelSessionId ?? getFunnelSessionId();
    let storeSucceeded = false;
    let pendingTracked = false;
    let checkoutActive = true;
    checkoutRunRef.current = checkoutRunId;
    lastNativeStageRef.current = undefined;
    setCheckoutState({ status: "loading", planId: plan.id, stageText: "결제 단계: Android 결제 요청을 시작합니다." });
    void trackProductEvent({
      eventName: "store_opened",
      surface: "billing",
      properties: funnelProperties({
        planId: plan.id,
        provider: "google_play",
        ...(nativeOffers[plan.id]?.offerId ? { offerId: nativeOffers[plan.id]!.offerId! } : {})
      })
    });
    await Promise.race([
      trackProductEvent({
        eventId: purchaseAttributionId,
        eventName: "purchase_started",
        surface: "billing",
        properties: funnelProperties({
          planId: plan.id,
          provider: "revenuecat",
          ...(nativeOffers[plan.id]?.offerId ? { offerId: nativeOffers[plan.id]!.offerId! } : {})
        })
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 1_500))
    ]);
    logNativeCheckout("native purchase start", { planId: plan.id });
    const handleNativeStage = (event: NativePurchaseStageEvent) => {
      lastNativeStageRef.current = retainPurchaseOperation(lastNativeStageRef.current, event);
      if (event.stage === "purchase_success" && !storeSucceeded) {
        storeSucceeded = true;
        void trackProductEvent({
          attributionId: purchaseAttributionId,
          eventName: "store_purchase_succeeded",
          surface: "billing",
          properties: funnelProperties({
            planId: plan.id,
            provider: "revenuecat",
            ...(nativeOffers[plan.id]?.offerId ? { offerId: nativeOffers[plan.id]!.offerId! } : {})
          })
        });
      }
      if (event.stage === "entitlement_sync_pending" && !pendingTracked) {
        pendingTracked = true;
        void trackProductEvent({
          attributionId: purchaseAttributionId,
          eventName: "entitlement_sync_pending",
          surface: "billing",
          properties: funnelProperties({
            planId: plan.id,
            provider: "revenuecat",
            code: typeof event.details?.code === "string" ? event.details.code : "sync_pending"
          })
        });
      }
      if (!isMountedRef.current || checkoutRunRef.current !== checkoutRunId) return;
      setCheckoutState((current) => {
        if (current.status !== "loading" || current.planId !== plan.id) return current;
        return { ...current, stageText: nativeStageText(event) };
      });
    };
    const currentNativeStage = () => lastNativeStageRef.current?.stage ?? "";

    try {
      if (!user?.id) throw new Error("앱 구독을 연결하려면 로그인 정보를 먼저 확인해야 합니다.");
      const result = await withTimeout(
        purchaseNativePlan({
          plan,
          userId: user.id,
          accessToken: session.accessToken,
          displayedOffer: nativeOffers[plan.id] ?? null,
          attributionId: purchaseAttributionId,
          attributionSource: eventSource,
          funnelSessionId: checkoutFunnelSessionId,
          isCheckoutActive: () => checkoutActive && isMountedRef.current && checkoutRunRef.current === checkoutRunId,
          onStage: handleNativeStage
        }),
        NATIVE_CHECKOUT_TIMEOUT_MS,
        NATIVE_CHECKOUT_TIMEOUT_MESSAGE,
        () => !["purchase_start", "purchase_success", "entitlement_sync_start", "entitlement_sync_success", "entitlement_sync_pending"].includes(currentNativeStage()),
        () => {
          checkoutActive = false;
        }
      );
      checkoutActive = false;
      if (!isMountedRef.current || checkoutRunRef.current !== checkoutRunId) return;
      if (result.status === "offer_updated") {
        setOfferSnapshot(current => ({owner: user.id, offers: {
          ...(current?.owner === user.id ? current.offers : {}), [plan.id]: result.offer
        }}));
        setCheckoutState({ status: "message", tone: "info", planId: plan.id,
          text: "Google Play의 현재 가격과 체험 조건을 표시했습니다. 확인 후 구독 버튼을 다시 눌러 주세요." });
        return;
      }
      logNativeCheckout(result.status === "active" ? "native purchase success" : "native entitlement sync pending", { planId: plan.id });
      if (result.status === "entitlement_sync_pending") {
        setCheckoutState({ status: "entitlement_sync_pending", planId: plan.id, code: result.code, text: result.message });
      } else {
        setCheckoutState({ status: "message", tone: "info", text: result.message, planId: plan.id });
        if (returnTo && typeof window !== "undefined") {
          window.setTimeout(() => window.location.assign(returnTo), 700);
        }
      }
    } catch (error) {
      checkoutActive = false;
      if (!isMountedRef.current || checkoutRunRef.current !== checkoutRunId) return;
      const isTimeout = error instanceof NativeCheckoutTimeoutError;
      logNativeCheckout(isTimeout ? "native purchase timeout" : "native purchase error", {
        planId: plan.id,
        timeout: isTimeout,
        errorCode: error instanceof NativePurchaseError ? error.code : "unknown"
      });
      const cancelled = error instanceof NativePurchaseError && error.code === "purchase_cancelled";
      const storeAlreadySucceeded = storeSucceeded || ["purchase_success", "entitlement_sync_start", "entitlement_sync_success", "entitlement_sync_pending"].includes(currentNativeStage());
      if (storeAlreadySucceeded) {
        if (!pendingTracked) {
          pendingTracked = true;
          void trackProductEvent({
            attributionId: purchaseAttributionId,
            eventName: "entitlement_sync_pending",
            surface: "billing",
            properties: funnelProperties({ planId: plan.id, provider: "revenuecat", code: "sync_unreachable" })
          });
        }
        setCheckoutState({
          status: "entitlement_sync_pending",
          planId: plan.id,
          code: "sync_unreachable",
          text: "Google Play 결제는 완료됐고 Pro 권한을 확인 중입니다. 중복 결제하지 말고 ‘구독 권한 다시 확인’을 이용해 주세요."
        });
        return;
      }
      void trackProductEvent({
        attributionId: purchaseAttributionId,
        eventName: cancelled ? "purchase_cancelled" : "purchase_failed",
        surface: "billing",
        properties: funnelProperties({
          planId: plan.id,
          provider: "revenuecat",
          ...(cancelled ? {} : {
            code: error instanceof NativePurchaseError ? error.code : isTimeout ? "timeout" : "unknown",
            ...(error instanceof NativePurchaseError && error.diagnostic ? {
              ...(error.diagnostic.sdkCode ? { sdkCode: error.diagnostic.sdkCode } : {}),
              category: error.diagnostic.category,
              retryable: error.diagnostic.retryable
            } : {}),
            stage: currentNativeStage() || "unknown"
          })
        })
      });
      setCheckoutState({ status: "message", tone: "error", text: nativeCheckoutErrorMessage(error, lastNativeStageRef.current), planId: plan.id });
    }
  }

  async function restoreCheckout() {
    if (!nativePurchaseAvailable) return;

    if (entitlementState === "unavailable") {
      setCheckoutState({ status: "message", tone: "error", text: "구독 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." });
      return;
    }

    if (isLoading) {
      setCheckoutState({ status: "message", tone: "info", text: "계정 상태를 확인하고 있습니다. 잠시 후 다시 눌러 주세요." });
      return;
    }


    if (!session?.accessToken || !user?.id) {
      setCheckoutState({ status: "message", tone: "info", text: "구독 권한을 불러오려면 먼저 로그인해야 합니다." });
      return;
    }

    setCheckoutState({ status: "restoring" });

    try {
      const result = await restoreNativeEntitlement({ userId: user.id, accessToken: session.accessToken });
      setCheckoutState({ status: "message", tone: "info", text: result.message });
    } catch (error) {
      setCheckoutState({ status: "message", tone: "error", text: error instanceof Error ? error.message : "구독 권한 상태를 확인하지 못했습니다." });
    }
  }

  return (
    <section className="flex flex-col gap-4 sm:gap-5">
      {entitlementState === "unavailable" ? (
        <div role="status">
          <AppSurface tone="inset" variant="report" padding="md" className="text-ui-short">
            <StatusPill tone="risk">권한 확인 지연</StatusPill>
            <p className="mt-2 text-ui-body font-semibold">계정 서버에 연결하지 못해 구독 상태를 확인할 수 없습니다.</p>
            <ActionButton onClick={() => window.dispatchEvent(new Event(supabaseAuthRefreshEvent))} tone="secondary" className="mt-3">계정 연결 다시 확인</ActionButton>
          </AppSurface>
        </div>
      ) : null}
      <AppSurface tone="panel" variant="flat" padding="none" className="border-y border-ui-line py-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-ui-label font-semibold uppercase tracking-[0.12em] text-ui-subtle">{copy.eyebrow}</p>
            <h1 className="text-ui-heading font-semibold tracking-tight text-ui-text [word-break:keep-all]">{copy.title}</h1>
            <p className="mt-1 max-w-3xl text-ui-body text-ui-muted [word-break:keep-all]">{copy.body}</p>
          </div>
          {session ? <StatusPill tone="info" className="self-start">{eventPricing && (hasCryptoAccess || hasGlobalAccess) ? "차트레이더 Pro" : currentPlanLabel}</StatusPill> : null}
        </div>
        {!eventPricing && marketScope === "crypto" ? <p className="mt-3 text-xs leading-5 text-ui-muted">{coinTrialHero.title} · 적용 여부는 스토어에서 확인</p> : null}
        {!eventPricing && marketScope !== "crypto" ? <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="border-t border-ui-line pt-3">
            <StatusPill tone="locked">Basic</StatusPill>
            <p className="mt-2 text-sm font-semibold leading-6 text-ui-text [word-break:keep-all]">오늘 결론과 핵심 리스크를 먼저 확인</p>
          </div>
          <div className="border-t border-ui-line pt-3">
            <StatusPill tone="info">Pro</StatusPill>
            <p className="mt-2 text-sm font-semibold leading-6 text-ui-text [word-break:keep-all]">추가 강화·무효화 기준, 세부 가격·수치와 근거까지 확인</p>
          </div>
          <div className="border-t border-ui-line pt-3">
            <StatusPill tone="watch" icon={Sparkles}>All Market</StatusPill>
            <p className="mt-2 text-sm font-semibold leading-6 text-ui-text [word-break:keep-all]">코인과 미국장을 함께 보는 통합 판단 흐름</p>
          </div>
        </div> : null}
        {!eventPricing && marketScope !== "crypto" ? <ActionButton href="#pro-plans" tone="secondary" className="mt-5 min-h-10 w-full text-sm sm:w-auto">
          현재 플랜과 가격 보기
        </ActionButton> : null}
      </AppSurface>

      {eventPricing ? <div className="text-sm leading-6 text-ui-muted">
        <p>{exchangeNoticesAvailable ? "상장·거래지원 종료와 공시 등 종목마다 지원하는 소식이 다릅니다." : "종목별 지원 소식은 사건 피드에서 확인할 수 있습니다."} {eventPushAvailable ? "푸시는 지원 기기에서 알림을 켜면 받을 수 있습니다." : "기기 푸시는 준비 중입니다."}</p>
        <Link className="underline" href="/?view=coverage">정보원과 데이터 지원 범위</Link>
      </div> : marketScope === "crypto" ? <CoinProValueComparison /> : null}

      <div id="pro-plans" className="flex scroll-mt-24 flex-col gap-3">
        {!eventPricing && marketScope !== "crypto" ? <SectionHeader eyebrow="AVAILABLE PLANS" title="현재 플랜과 가격 선택" description={plansDescription} /> : null}
        <div className={eventPricing ? "max-w-2xl" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"}>
          {paidPlans.map((plan) => (
            <PlanCard
              key={plan.id}
              eventPricing={eventPricing}
              eventPushAvailable={eventPushAvailable}
              plan={plan}
              isBusy={checkoutState.status === "loading" && checkoutState.planId === plan.id}
              isCurrent={currentPlanId === plan.id}
              isCovered={isPlanCovered(plan)}
              authenticated={Boolean(session?.accessToken)}
              loginHref={loginHref}
              nativePurchaseAvailable={nativePurchaseAvailable}
              offer={nativeOffers[plan.id]}
              storeHref={storeHref}
              busyStageText={checkoutState.status === "loading" && checkoutState.planId === plan.id ? checkoutState.stageText : undefined}
              message={checkoutState.status === "message" && checkoutState.planId === plan.id
                ? { tone: checkoutState.tone, text: checkoutState.text }
                : checkoutState.status === "entitlement_sync_pending" && checkoutState.planId === plan.id
                  ? { tone: "info", text: checkoutState.text }
                  : undefined}
              onCheckout={startCheckout}
              onStoreOpen={trackStoreOpen}
              onAuthStart={trackAuthStart}
            />
          ))}
        </div>
      </div>

      {checkoutState.status === "message" || checkoutState.status === "entitlement_sync_pending" ? (
        <AppSurface tone="inset" variant="report" padding="md" className={checkoutState.status === "message" && checkoutState.tone === "error" ? "text-ui-short" : "text-ui-muted"}>
          <StatusPill tone={checkoutState.status === "message" && checkoutState.tone === "error" ? "risk" : "info"}>
            {checkoutState.status === "entitlement_sync_pending" ? "권한 반영 중" : checkoutState.tone === "error" ? "확인 필요" : "결제 상태"}
          </StatusPill>
          <p className="mt-2 text-ui-body font-semibold [word-break:keep-all]">{checkoutState.text}</p>
          {checkoutState.status === "message" && checkoutState.tone === "info" && checkoutState.planId && returnTo ? <ActionButton href={returnTo} tone="primary" className="mt-3 w-full sm:w-auto">{eventPricing ? "보던 화면으로 돌아가기" : "보던 분석으로 돌아가기"}</ActionButton> : null}
          {checkoutState.status === "entitlement_sync_pending" ? (
            <ActionButton onClick={restoreCheckout} tone="primary" className="mt-3 w-full sm:w-auto">구독 권한 다시 확인</ActionButton>
          ) : null}
        </AppSurface>
      ) : null}

      {eventPricing ? null : marketScope === "crypto" ? <>
        <section aria-labelledby="coin-pro-try-own-condition" className="space-y-3 border-t border-ui-line pt-4">
          <h2 id="coin-pro-try-own-condition" className="text-base font-bold text-ui-text">결제 전에 내 조건으로 확인하세요</h2>
          <p className="text-sm leading-6 text-ui-muted">분석에서 조건 하나를 저장하고, 검사 상태와 당시 근거를 이어보세요. 다음에 확인할 기준도 같은 판단 기록에 남길 수 있습니다.</p>
          <ActionButton href="/crypto/perpetual?asset=btc#monitor-condition" tone="secondary" className="w-full">무료 조건 1개 직접 사용하기</ActionButton>
          <DecisionWorkspace compact />
          <p className="text-xs leading-5 text-ui-muted">Basic에서도 조건 1개와 내 판단 기록을 사용할 수 있습니다. 여러 조건을 함께 추적하거나 상위 시간대의 신호 가격·시각, 고급 구간과 AI 해설이 필요할 때 Pro로 넓히세요.</p>
        </section>
        <ProgressiveDetails title="사용 흐름을 예시로 미리 보기"><ConditionWalkthrough /></ProgressiveDetails>
        <ProgressiveDetails title="판단 기준과 알림의 한계 확인">
          <p className="text-sm leading-6 text-ui-muted">Binance USDT-M BTC·ETH의 시장 자료를 사용합니다. 공식 방향은 확정된 캔들 기준이며, 진행 중인 가격만으로 확정 방향을 뒤집지 않습니다. 각 분석의 기준 시각과 데이터 상태를 화면에서 확인할 수 있습니다.</p>
          <p className="text-sm leading-6 text-ui-muted">조건은 최대 5분 간격으로 평가합니다. 데이터가 늦거나 앱 알림 권한이 꺼져 있으면 확인·수신이 지연될 수 있습니다. 조건 충족은 매매 지시가 아니며 이후 위험과 판단 변경 기준을 다시 확인해야 합니다.</p>
          <ProUnlocksSection marketScope={marketScope} />
        </ProgressiveDetails>
      </> : <>
      <section className="flex flex-col gap-3">
        <SectionHeader
          eyebrow="BASIC VS PRO"
          title="Basic과 Pro의 차이"
          description="Basic은 첫 판단을 빠르게 보여주고, Pro는 그 판단이 왜 나왔는지와 언제 다시 봐야 하는지를 더 깊게 엽니다."
        />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {visibleDepthRows.map((item) => (
            <ValueCard key={item.label} label={item.label} value={item.value} detail={item.detail} tone={item.tone} />
          ))}
        </div>
      </section>

      <ProUnlocksSection marketScope={marketScope} />

      </>}

      <ProgressiveDetails title="현재 계정과 이용 권한 확인">
      <div className={`grid gap-4 ${marketScope === "crypto" ? "" : "lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"}`}>
        <PanelCard variant="flat" padding="none" className="border-t border-ui-line py-5">
          <SectionHeader
            eyebrow="CURRENT PLAN"
            title="현재 이용 상태"
            description="로그인된 계정에서 지금 열려 있는 시장 범위를 확인합니다."
          />
          <div className="mt-4">
            <DataRow label="현재 플랜" value={currentPlanLabel} detail={session ? "구독 권한은 계정 기준으로 적용됩니다." : "결제 전 Google 로그인이 필요합니다."} />
            {eventPricing ? <DataRow label="사건 Pro" value={<AccessValue open={hasCryptoAccess || hasGlobalAccess} />} detail={eventBenefits(eventPushAvailable)} /> : <><DataRow label="코인 Pro" value={<AccessValue open={hasCryptoAccess} />} detail="Binance USDT-M BTC·ETH 조건 감시, 알림, 복기." />{marketScope !== "crypto" && <DataRow label="글로벌 Pro" value={<AccessValue open={hasGlobalAccess} />} detail="미국장 30초 체크, 지수선물, 매크로 압력." />}</>}
          </div>
          {freePlan ? (
            <ActionButton href={eventPricing ? "/" : "/crypto/home"} tone="secondary" className="mt-4 w-full">
              Basic으로 먼저 둘러보기
            </ActionButton>
          ) : null}
        </PanelCard>

        {!eventPricing && marketScope !== "crypto" ? <PanelCard variant="flat" padding="none" className="border-t border-ui-line py-5">
          <SectionHeader
            eyebrow="WHY ALL MARKET"
            title="All Market Pro가 필요한 흐름"
            description="코인만 보거나 미국장만 보는 날도 있지만, 리스크가 커지는 날에는 두 시장의 조건과 알림, 복기를 한 흐름으로 확인하는 편이 끊기지 않습니다."
          />
          <div className="mt-4">
            <DataRow label="코인 리스크" value="Coin Pro" detail="BTC·ETH 선물 상태, 위험, 확인·판단 변경 조건을 확인합니다." />
            <DataRow label="글로벌 맥락" value="Global Pro" detail="지수선물, 달러·금리, 섹터와 대장주 흐름을 확인합니다." />
            <DataRow label="통합 리뷰" value="All Market" detail="두 시장의 리스크, 알림 조건, 복기 흐름을 한곳에서 이어 봅니다." />
          </div>
        </PanelCard> : null}
      </div>

      </ProgressiveDetails>

      {nativePurchaseAvailable ? (
        <ActionButton onClick={restoreCheckout} disabled={checkoutState.status === "restoring"} tone="secondary" className="w-full sm:w-auto">
          {checkoutState.status === "restoring" ? <Loader2 className="mr-2 animate-spin" size={16} aria-hidden /> : null}
          구독 권한 다시 확인
        </ActionButton>
      ) : null}

      <PanelCard variant="flat" padding="none" className="border-t border-ui-line py-5">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-ui-brand" aria-hidden />
          <h3 className="text-ui-title font-semibold text-ui-text">구독 전 확인할 점</h3>
        </div>
        <ul className="mt-3 space-y-2 text-ui-body text-ui-muted">
          {(eventPricing ? ["지원 정보원과 종목에 따라 받을 수 있는 사건과 수집 시간이 달라집니다.", "가격 변화의 집계 구간과 거래소는 사건 상세에서 확인할 수 있습니다.", "구독 가격과 다음 결제일은 Google Play 결제창에서 확인하세요."] : preSubscriptionNotes).map((note) => (
            <li key={note} className="flex gap-2 [word-break:keep-all]">
              <span className="text-ui-subtle" aria-hidden>·</span>
              <span>{note}</span>
            </li>
          ))}
          {(eventPricing ? ["같은 차트레이더 계정으로 로그인하면 웹과 앱에서 구독 권한을 이어서 이용할 수 있습니다."] : subscriptionTrustNotes).map((note) => (
            <li key={note} className="flex gap-2 [word-break:keep-all]">
              <span className="text-ui-subtle" aria-hidden>·</span>
              <span>{note}</span>
            </li>
          ))}
        </ul>
      </PanelCard>
    </section>
  );
}
