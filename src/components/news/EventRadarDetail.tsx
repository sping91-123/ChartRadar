import Link from "next/link";
import { EventFactorCard } from "./EventFactorCard";
import { eventAssetSymbol,eventImportanceLabel,eventRadarAssets,type EventRadarFeed,type RadarRelease } from "@/lib/eventRadar";
import { bases,changes,eventTitle,factsText,impacts,sourceNames,states,time } from "./radarPresentation";

const number=new Intl.NumberFormat("ko-KR",{maximumFractionDigits:8});
const status=(value:string|undefined)=>states[value??""]??value??"미확인";
export function EventCard({release:r,detail,analysisEnabled,assetId,children}:{children?:React.ReactNode;release:RadarRelease;detail:boolean;analysisEnabled?:boolean;assetId?:string}) {
  const f=r.facts, a=r.analysis, symbol=r.assets.map(eventAssetSymbol).join(" · ");
  const title=eventTitle(r.source,r.tag,f,symbol);
  const result=a?.state==="done"?a.result:null;
  const importance=eventImportanceLabel(f,r.assets.length>1?assetId:undefined);
  const progress=a?.state==="failed"?"분석 지연":analysisEnabled?"분석 중":"해석 미확보";
  const when=f.dateOnly?r.publishedAt.slice(0,10)+" (날짜만 제공)":time(r.publishedAt);
  if (f.kind==="factor") return <EventFactorCard release={r} detail={detail} assetId={assetId}>{children}</EventFactorCard>;
  if (f.kind==="filing") return <article className="space-y-2 rounded-xl border border-ui-line p-4">
    <p className="text-xs font-semibold text-ui-muted">{symbol} · 미국 상장 주식 · {r.tag} · 중요도 {importance}</p>
    <h2 className="text-lg font-semibold">{detail?title:<Link href={"/?event="+r.id+"&asset="+r.assets[0]}>{title}</Link>}</h2>
    <p>{factsText(r.source,r.tag,f)}</p><a className="text-sm underline" data-radar-source={r.id} href={r.sourceUrl} target="_blank" rel="noopener noreferrer">SEC 공시 원문</a>
    <p className="text-xs text-ui-muted">공시 접수 {time(r.publishedAt)} · 최초 감지 {time(r.firstSeenAt)}</p>
    {detail && r.filingIndex && <p className="text-xs text-ui-muted">
      <a className="underline" href={r.filingIndex.url} target="_blank" rel="noopener noreferrer">SEC 접수 목록</a>
      {" · 목록 최초 감지 "+time(r.filingIndex.seen)+" · 원공시 대조 "+time(r.filingIndex.verified)}
    </p>}
    {r.filingSeries && <div className="space-y-2 border-l-2 border-ui-line pl-3 text-sm">
      <p className="font-semibold">{r.filingSeries[0].period} 보고 기간 · 정정 공시 {r.filingSeries.length-1}건</p>
      {detail && r.filingSeries.map(v=><div key={v.accession}>
        <Link className="underline" href={"/?event=sec-"+(r.assets[0]==="nvda"?"":r.assets[0]+"-")+v.accession+"&asset="+r.assets[0]}>{v.form} · {v.accession===v.original?"최초 공시":"정정 공시"}</Link>
        <span className="text-xs text-ui-muted"> · 접수 {time(v.posted)} · </span><a className="underline" href={v.url} target="_blank" rel="noopener noreferrer">해당 원문</a></div>)}
    </div>}
    {detail && r.filingSeriesUnavailable && <p className="text-xs text-ui-muted">관련 공시 이력을 불러오지 못했습니다.</p>}
    {detail && !r.filingSeriesUnavailable && !r.filingSeries && r.tag.endsWith("/A") && <p className="text-xs text-ui-muted">정정 양식입니다. 대응하는 최초 공시는 연결 미확인입니다.</p>}
    {detail && f.ownership && <div className="space-y-1 text-sm">
      {f.ownership.transactions.map(t=><p key={t.date+t.code}>거래일 {t.date} · {t.code==="P"?"매수":"매도"} {t.shares}주</p>)}
      {f.ownership.planned && <p>신고서에 10b5-1 사전계획 거래가 표시돼 있습니다.</p>}
      <p className="text-xs text-ui-muted">Form 4 표 I에 신고된 보통주의 공개시장·사적 거래를 거래일별로 합산했습니다. 체결 장소와 거래 동기는 미확인입니다.</p>
    </div>}
    {f.quarter && <dl className="space-y-1 text-sm">
      <div><dt className="inline">희석 주당순이익 </dt><dd className="inline font-semibold">{f.quarter.values.eps===undefined?"미확보":number.format(f.quarter.values.eps)+" USD/주"}</dd></div>
      <div><dt className="inline">고객 계약 수익 (징수 세금 제외) </dt><dd className="inline font-semibold">{f.quarter.values.contractRevenue===undefined?"미확보":number.format(f.quarter.values.contractRevenue)+" USD"}</dd></div>
    </dl>}
    {r.hadCorrection && <p className="text-xs">SEC 수정 공시 · {r.tag}</p>}
    {detail && r.history.slice(0,-1).map(item=><p key={item.detectedAt} className="text-xs">이전 관측 {time(item.detectedAt)}{(item.facts?.quarter?.values.eps??item.facts?.filing?.actual)!==undefined && " · 희석 주당순이익 "+(item.facts?.quarter?.values.eps??item.facts?.filing?.actual)+" USD/주"}{item.facts?.quarter?.values.contractRevenue!==undefined && " · 고객 계약 수익 "+number.format(item.facts.quarter.values.contractRevenue)+" USD"}</p>)}
    <p className="text-sm"><strong>영향 판단 보류</strong> · {f.ownership?"신고된 거래만으로 거래 동기와 향후 주가 방향을 판단하기 어렵습니다.":f.quarter?"비교 가능한 시장 예상치는 미확보입니다.":"공시 접수만으로 가격에 미칠 영향을 판단하기 어렵습니다."}</p>
    {detail && children}
  </article>;
  return <article className="space-y-2 break-words rounded-lg border border-ui-line p-4">
    <p className="text-xs font-semibold text-ui-muted">{symbol} · {f.kind==="incident"?"거래소 서비스":f.kind==="advisory"?"보안 권고":"소프트웨어 릴리스"} · {assetId && r.assets.length>1?assetId.toUpperCase()+" ":""}중요도 {importance}</p>
    <h2 className="text-lg font-semibold">{detail?title:<Link className="underline" href={"/?event="+r.id+(assetId?"&asset="+assetId:"")}>{title}</Link>}</h2>
    <p className="text-sm">{detail && <strong>확인된 사실 · </strong>}{factsText(r.source,r.tag,f)}</p>
    {f.kind==="incident" && f.timeline?.length && <p className="text-xs">최신 상태 발표 대상 · {f.timeline.at(-1)?.assets.join(" · ").toUpperCase()}</p>}
    <a data-radar-source={r.id} href={r.sourceUrl} className="text-sm underline" target="_blank" rel="noopener noreferrer">{sourceNames[r.source]} 원문</a>
    <p className="text-xs text-ui-muted">원문 게시 {when} · 최초 감지 {time(r.firstSeenAt)}</p>
    <p className="text-sm"><strong>{result?"영향 "+impacts[result.impact]:progress}</strong> · {result?bases[result.basis]:f.kind==="release"?bases.published_release:"공식 발표를 확인했습니다. 영향의 방향은 아직 확인되지 않았습니다."}</p>
    {(r.hadCorrection || (r.materialChange && r.materialChange!=="first") || (f.timeline?.length??0)>1) && <p className="text-xs text-ui-muted">{r.hadCorrection?"정정 있음":"추가 발표·갱신 있음"}</p>}
    {children}
    {detail && <div className="space-y-2 border-t border-ui-line pt-2 text-sm">
      <p>분석 상태 · {result ? "완료 · "+a?.model+" · "+time(a!.completedAt!) : a?.state==="failed"?"분석 지연":analysisEnabled?"분석 중":"분석 미확보"}</p>
      <p className="text-xs text-ui-muted">분석 근거 · 원문 출처와 게시 시각, 공식 발표 유형{f.status?"·상태":""}{f.severity && f.severity!=="unspecified"?"·심각도":""}. 원천 최종 갱신 {f.dateOnly?r.sourceUpdatedAt.slice(0,10):time(r.sourceUpdatedAt)}. 시장 수치는 아래의 별도 관측입니다.</p>
      <p>불확실성 · {f.kind==="incident"?"공지된 서비스 범위 외의 영향이나 피해 규모는 미확인입니다.":f.kind==="advisory"?"실제 피해나 개별 노드의 적용 여부는 미확인입니다.":"네트워크 참여자의 업데이트 적용 규모는 미확인입니다."} 가격 변화와의 인과관계는 확인되지 않았습니다.</p>
      {f.evidence?.filter(url=>url!==r.sourceUrl && /^https:\/\/(www\.cve\.org|bitcoincore\.org)\//.test(url)).map(url=><a key={url} href={url} className="block underline" target="_blank" rel="noopener noreferrer">관련 공식 색인 · {new URL(url).hostname}</a>)}
      {r.citations?.map(c=><p key={c.url}><a className="underline" href={c.url} target="_blank" rel="noopener noreferrer">원문을 재인용한 GitHub 권고 색인</a> · 확인 {time(c.firstSeenAt)}</p>)}
      <h3 className="font-semibold">추가 발표와 정정 이력</h3>
      {f.timeline?.map(point=><p key={point.id}>{time(point.at)} · {status(point.status)} · {point.assets.join("/").toUpperCase()}</p>)}
      {r.history.map((v,i)=><p key={i}>{time(v.detectedAt)} 감지 · {changes[v.change]} · {v.tag} {v.facts?.status && " · "+status(v.facts.status)}</p>)}
      {!r.history.length && !f.timeline?.length && <p className="text-ui-muted">표시할 정정 이력이 없습니다.</p>}
    </div>}
  </article>;
}
export function MarketDetail({data,assetId,now,showComparison}:{data:EventRadarFeed;assetId:string;now:number;showComparison:boolean}) {
  const asset=eventRadarAssets.find(a=>a.id===assetId);
  if (!asset?.pool) return null;
  const w=data.window, o=data.positioning;
  function isDelayed(sourceId:string,reference:string,maxAge:number) {
    const source=data.sources.find(s=>s.id===sourceId);
    return now-Date.parse(reference)>maxAge || Boolean(source && (!source.ok || !source.lastSuccess ||
      now-Date.parse(source.lastSuccess)>(source.minutes+5)*60000));
  }
  return <section className="space-y-2 rounded-lg border border-ui-line p-4 text-sm">
    <h2 className="font-semibold">함께 볼 시장 데이터</h2>
    <p>최근 확보된 관측값입니다. 사건 전후를 비교하려면 같은 상품의 양쪽 구간이 필요합니다.</p>
    <h3 className="font-semibold">{asset.market} · 네이티브 풀 · 5분</h3>
    {w?<><p>풀 가격 {number.format(Number(w.runePerAsset))} RUNE/{asset.symbol} · 스왑 거래량 {number.format(Number(w.nativeVolumeRune))} RUNE</p>
    {showComparison && <p>{w.changePercent===null?"직전 연속 5분 구간 미확보":`직전 연속 구간 대비 풀 가격 ${number.format(w.changePercent)}%`}</p>}
    <p className="text-xs text-ui-muted">Midgard / Liquify · {time(w.start)} ~ {time(w.end)} · 확보 {time(w.fetchedAt)} · {isDelayed("midgard_"+assetId,w.end,900000)?"갱신 지연":"닫힌 구간"}</p></>:<p>시장 수치 미확보</p>}
    <h3 className="font-semibold">CME {asset.symbol} 선물 · 주간 미결제약정</h3>
    {o?<><p>{number.format(o.contracts)}계약 · 전주 대비 {o.change===null?"미확보":number.format(o.change)+"계약"}</p>
      <p className="text-xs text-ui-muted">CFTC TFF Futures Only · 기준일 {o.date} · 확보 {time(o.observed)}{isDelayed("cftc_tff",o.date,11*86400000)?" · 갱신 지연":""}</p></>:<p>미결제약정 미확보</p>}
    <h3 className="font-semibold">dYdX Chain · {asset.symbol}-USD 무기한 선물</h3>
    {data.funding?<><p>시간당 정산 펀딩비 {number.format(Number(data.funding.rate)*100)}%</p>
      <p className="text-xs text-ui-muted">dYdX Indexer · 정산 {time(data.funding.at)} · 블록 {data.funding.height} · 확보 {time(data.funding.observed)}{isDelayed("dydx_funding",data.funding.at,5400000)?" · 갱신 지연":""}</p></>:<p>펀딩비 미확보</p>}
  </section>;
}
