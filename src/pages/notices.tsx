import type { GetServerSideProps } from "next";
import Head from "next/head";
import Link from "next/link";
import { EventFactorCard } from "@/components/news/EventFactorCard";
import { EventWorkspaceFrame } from "@/components/news/EventWorkspaceFrame";
import { eventRadarEnabled, eventRadarSourceIds, noticeVenues } from "@/lib/eventRadar";
import { noticeStatuses, readEventFactors } from "@/lib/server/eventFactorCards";
import { time } from "@/components/news/radarPresentation";
import { RadarVisit } from "@/components/news/useRadarActivity";
import { getSiteUrlWithLocalFallback } from "@/lib/siteUrl";

const title = "거래소 상장·거래지원 종료 공지";
const description = "코인 상장, 거래쌍 종료, 거래유의 지정 공지의 대상 종목과 거래소 원문을 확인하세요.";
const filters = [
  ["", "전체"], ["listing", "상장·마켓 추가"], ["ending", "거래지원 종료"], ["warning", "거래유의"]
] as const;

type Props = { type: string; feed: Awaited<ReturnType<typeof readEventFactors>> | null; index: boolean; canonical: string };

// Send the list as complete HTML, with no streaming fallback or stored response after a source is disabled.
export const getServerSideProps: GetServerSideProps<Props> = async ({ query, res }) => {
  const type = query.type ?? "";
  if (typeof type !== "string" || !filters.some(([key]) => key === type)) return { notFound: true };
  const sources = eventRadarEnabled() ? eventRadarSourceIds().filter(id => Object.hasOwn(noticeVenues, id)) : [];
  res.setHeader("Cache-Control", "private, no-store");
  let feed: Props["feed"] = null;
  try {
    feed = await readEventFactors({
      sources, asset: null, upcoming: false, statuses: type ? noticeStatuses[type] : null, perSource: 3
    });
  } catch {
    res.statusCode = 503;
    res.setHeader("Retry-After", "60");
    console.error("Exchange notice preview unavailable");
  }
  return { props: { type, feed, index: process.env.EVENT_RADAR_MODE === "published" && !!feed?.items.length,
    canonical: new URL("/notices", getSiteUrlWithLocalFallback()).href } };
};

export default function NoticesPage({ type, feed, index, canonical }: Props) {
  const href = (key: string) => key ? "/notices?type=" + key : "/notices";
  return <EventWorkspaceFrame view="factors">
    {!!feed?.coverage.length && <RadarVisit/>}
    <Head>
      <title>{title + " | 차트 레이더"}</title>
      <meta name="description" content={description}/><link rel="canonical" href={canonical}/>
      <meta name="robots" content={index ? "index, follow" : "noindex, follow"}/>
      <meta property="og:title" content={title}/><meta property="og:description" content={description}/>
      <meta property="og:type" content="website"/><meta property="og:url" content={canonical}/>
      <meta property="og:image" content={new URL("/brand/chart-radar-icon.png", canonical).href}/>
    </Head>
    <section className="space-y-5 p-4 pt-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">거래소 공지</h1>
        <p className="text-sm leading-6 text-ui-muted">확인하려는 공지를 열어 대상 종목, 거래쌍, 적용 시각을 살펴보세요.</p>
      </header>
      <nav aria-label="거래소 공지 유형" className="flex flex-wrap gap-2">
        {filters.map(([key, label]) => <Link key={key} href={href(key)} prefetch={false}
          aria-current={type === key ? "page" : undefined}
          className="rounded-lg border border-ui-line px-3 py-2 text-sm aria-[current=page]:border-[#75ebcb] aria-[current=page]:text-[#75ebcb]">
          {label}
        </Link>)}
      </nav>
      {!!feed?.coverage.length && <details className="text-sm text-ui-muted">
        <summary className="cursor-pointer">거래소별 마지막 확인{feed.coverage.some(c => c.delayed) ? " · 갱신 지연" : ""}</summary>
        {feed.coverage.map(c => <p key={c.id} className="mt-2">{noticeVenues[c.id]} · {c.at ? time(c.at) : "미확보"}{c.at && c.delayed ? " · 갱신 지연" : ""}</p>)}
      </details>}
      {feed === null ? <p role="alert">공지를 불러오지 못했습니다. <a className="underline" href={href(type)}>다시 확인</a></p>
        : !feed.coverage.length ? <p>현재 공개할 수 있는 거래소 공지가 없습니다.</p>
        : feed.items.length ? feed.items.map(release => <EventFactorCard key={release.id} release={release}/>)
        : <p>선택한 유형에서 확인된 공지가 없습니다.</p>}
      <div className="flex flex-wrap gap-x-5 gap-y-3 border-t border-ui-line pt-4 text-sm">
        <Link href="/?view=assets" className="underline">관심 종목 선택</Link>
        <Link href="/?view=coverage" className="underline">지원 거래소와 수집 상태</Link>
      </div>
    </section>
  </EventWorkspaceFrame>;
}
