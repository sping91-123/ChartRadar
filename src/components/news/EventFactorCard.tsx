import Link from "next/link";
import { eventScheduleMarker } from "@/lib/eventScheduleMarker";
import { changes } from "./radarPresentation";
import { EventSupplyFacts,supplyTitle } from "./EventSupplyFacts";
import type { RadarFacts,RadarRelease } from "@/lib/eventRadar";
import { eventAssetSymbol,eventImportanceLabel,factorSources } from "@/lib/eventRadar";

const time=(stamp:string)=>new Intl.DateTimeFormat("ko-KR",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Seoul"}).format(new Date(stamp))+" KST";
function amount(value:string|undefined) {
  if (value===undefined) return "미확보";
  const [whole,fraction]=value.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g,",")+(fraction?"."+fraction:"");
}
const blsUnits:Record<string,[string,string]>={CUSR0000SA0:["소비자물가","지수"],CUSR0000SA0L1E:["근원 소비자물가","지수"],WPSFD4:["최종수요 생산자물가","지수"],WPSFD49116:["식품·에너지·유통서비스 제외 생산자물가","지수"],LNS14000000:["실업률","%"],CES0000000001:["비농업 고용","천 명"],CES0500000003:["민간 평균 시간당 임금","USD"]};
const names:Record<string,string>={spot_listing:"현물 거래지원 예정 공지",spot_pair_removal:"일부 현물 거래쌍 종료",krw_listing:"원화 마켓 추가 공지",delisting_notice:"거래지원 종료 공지",warning:"거래유의 지정",warning_extended:"거래유의 연장",warning_lifted:"거래유의 해제",notice_revision:"변경 공지",review:"종목·내용 재확인 중",
  wallet_pause_notice:"입출금 중지 공지",deposit_pause_notice:"입금 중지 공지",withdrawal_pause_notice:"출금 중지 공지",wallet_resumption_notice:"입출금 재개 공지",deposit_resumption_notice:"입금 재개 공지",withdrawal_resumption_notice:"출금 재개 공지",filed:"공시 접수",observed:"확정 블록 관측",scheduled:"예정",executed:"실행 확인",cancelled:"취소 확인",plan:"공급 계획",passed:"가결",rejected:"부결",failed:"실패",voting_period:"투표 중",deposit_period:"예치 중",published:"공식 발표",unavailable:"일정 미확보"};
export function factorTitle(f:RadarFacts,symbol:string) {
  switch(f.factor) {
    case "op_supply": case "foundation_unlock": return supplyTitle(f);
    case "exchange_notice": return f.listingFollowup?.title??f.title??"거래소 공식 공지";
    case "statistics": return f.period+" 미국 물가·고용 통계";
    case "etp": return f.fund+" 현물 ETF · "+f.form+" 공시";
    case "vesting_release": return "ARB 재단 베스팅 지갑에서 지급";
    case "vesting": return "ARB 재단 선형 베스팅 · 인출 가능 물량";
    case "escrow": return "XRP 에스크로 · "+(names[f.status??""]??"상태 미확인");
    case "circulation": return f.period+" SUI 유통량 계획";
    case "stake": return "AVAX 검증인 스테이킹 종료 예정";
    case "governance": return f.title??"Cosmos Hub 거버넌스";
    case "cliff": return symbol+" 다음 클리프 락업 해제";
    default: return f.title??"연준 통화정책 발표";
  }
}
const interpretations:Record<string,string>={
 op_supply:"시장에 유통될 수 있는 OP의 규모가 달라질 수 있습니다. 실제 매도와 유통량 변동의 가격 영향은 별도 확인이 필요합니다.",
 foundation_unlock:"보유 제한이 완화되면 이전 가능한 물량이 늘어날 수 있습니다. 개별 지갑의 청구·거래소 입금·매도 여부는 미확인입니다.",
 exchange_notice:"해당 거래소에서 이용할 수 있는 마켓이나 입출금 조건이 달라질 수 있습니다. 적용 시각·조건은 원문에서 확인하며, 실제 체결·자금 이동과 다른 거래소의 상태는 별도입니다.",
 statistics:"물가와 고용 통계는 금리 기대에 영향을 줄 수 있습니다. 대상 월의 계절조정 수치이며 시장 예상치와의 차이는 미확보입니다.",
 etp:"해당 현물 ETF의 운용·보고 내용이 바뀔 수 있습니다. 공시 접수만으로 자금 순유입·순유출이나 기초자산 매매는 확인되지 않습니다.",
 vesting_release:"재단의 베스팅 지갑에서 수령 주소로 ARB가 이전됐습니다. 수령자의 이후 사용처, 거래소 입금, 매도와 가격 영향은 미확인입니다.",
 vesting:"베스팅 계약상 귀속되어 인출할 수 있는 잔량입니다. 실제 인출은 누적 인출량으로 별도 확인하며 인출 뒤 사용처와 매도 여부는 미확인입니다.",
 escrow:"수령 가능한 물량이나 보유 주체의 가용 잔고가 바뀔 수 있습니다. 유통량 증가, 거래소 입금, 실제 매도 여부는 별도 근거가 필요합니다.",
 circulation:"계획이 이행되면 유통 가능한 공급량이 달라질 수 있습니다. 월별 전망은 재단이 수정할 수 있으며 실제 이전 물량과 매도 여부는 미확인입니다.",
 stake:"스테이킹 기간이 끝나면 운용할 수 있는 자금이 달라질 수 있습니다. 재예치와 실제 자금 이동 여부는 미확인입니다.",
 governance:"제안이 집행되면 해당 네트워크의 운영 조건이나 자금 사용이 달라질 수 있습니다. 실제 집행과 가격 반응은 따로 확인해야 합니다.",
 monetary:"통화정책은 금리 기대와 시장 유동성에 영향을 줄 수 있습니다. 개별 종목에 미친 방향과 크기는 미확인입니다.",
 cliff:"공급자 일정상 특정 시점에 보유 제한이 풀릴 수 있습니다. 예정량의 실제 청구·이전·매도는 미확인입니다."
};
function warningInterpretation(status:string|undefined) {
  switch(status) {
    case "warning": return "거래소가 공지한 위험 요인은 해당 마켓의 거래 판단에 영향을 줄 수 있습니다. 거래지원 종료 여부와 실제 매매 반응은 별도 확인이 필요합니다.";
    case "warning_extended": return "거래소가 유의 지정을 유지해 해당 마켓의 불확실성이 이어질 수 있습니다. 연장 공지만으로 거래지원 종료 여부나 가격 방향을 판단하기 어렵습니다.";
    case "warning_lifted": return "해당 거래소의 유의 지정이 해제돼 참여자의 위험 인식이 달라질 수 있습니다. 이후 수요와 가격 반응은 별도 확인이 필요합니다.";
    default: return undefined;
  }
}
function noticeCardTitle(f:RadarFacts,asset:string) {
  const symbol=eventAssetSymbol(asset);
  if (f.listingFollowup) return symbol+" 현물 거래 시작 연기";
  const markets=f.noticeMarkets?.[asset];
  const instrument=markets?.length===1?symbol+"/"+markets[0]:symbol;
  if (f.status==="spot_listing") return instrument+" 현물 거래지원 공지";
  if (f.status==="spot_pair_removal") return instrument+" 현물 거래쌍 종료 공지";
  if (f.status==="delisting_notice") return symbol+" 거래지원 종료 공지";
  return f.title;
}
function NoticeMarketsAtVersion({facts}:{facts:RadarFacts}) {
  const assets=facts.noticeAssets;
  if (!assets?.length) return null;
  return <details className="text-xs text-ui-muted">
    <summary>당시 앱이 연결한 종목 {assets.length}개</summary>
    <ul>{assets.map(id=>{
      const symbol=eventAssetSymbol(id);
      const quotes=facts.noticeMarkets?.[id];
      return <li key={id}>{quotes?.length?quotes.map(q=>symbol+"/"+q).join(", "):symbol}</li>;
    })}</ul>
  </details>;
}
function Statistics({metrics}:{metrics:NonNullable<RadarFacts["metrics"]>}) {
  return <dl className="space-y-1 text-sm">{Object.entries(blsUnits).map(([id,[label,unit]])=>
    <div key={id} className="flex justify-between gap-3">
      <dt><a className="underline" target="_blank" rel="noopener noreferrer" href={"https://data.bls.gov/timeseries/"+id}>{label}</a></dt>
      <dd>{metrics[id]===undefined?"미확보":amount(metrics[id])+" "+unit}</dd>
    </div>)}</dl>;
}
function factStatus(f:RadarFacts|undefined) {
  if (f?.factor==="op_supply" && f.status==="observed") return "재단 보고";
  if (f?.factor==="foundation_unlock" && f.status==="plan") return "공식 해제 계획";
  if (f?.listingFollowup) return "현물 상장 연기";
  if (f?.status==="observed") return f.factor==="statistics"?"공식 통계 확인":"확정 블록 관측";
  return names[f?.status??""];
}
export function EventFactorCard({release:r,detail=false,assetId,children}:{release:RadarRelease;assetId?:string;detail?:boolean;children?:React.ReactNode}) {
  const f=r.facts, asset=assetId && r.assets.includes(assetId)?assetId:r.assets[0], symbol=eventAssetSymbol(asset);
  const warning=f.factor==="exchange_notice"?warningInterpretation(f.status):undefined;
  const interpretation=warning??interpretations[f.factor??""]??"이 사건의 가격 영향을 판단할 근거가 아직 부족합니다.";
  const title=(!detail && f.factor==="exchange_notice" && noticeCardTitle(f,asset)) || factorTitle(f,symbol);
  const otherAssetCount=new Set(f.noticeAssets?.filter(id=>id!==asset)).size;
  const label=asset==="macro"?"시장 공통":otherAssetCount?symbol+" 외 "+otherAssetCount+"종목":symbol;
  const stageLabel=f.status==="scheduled" && f.effectiveAt && Date.parse(f.effectiveAt)<Date.now()?"일정 경과 · 실행 미확인":factStatus(f)??"미확인";
  const revisionLabels=[
    r.hadCorrection?"정정 이력 있음":null,
    r.materialChange==="update"?"추가 발표 있음":null,
    r.change==="metadata"?"게시 정보 수정":null
  ].filter(Boolean);
  const schedule=eventScheduleMarker(f);
  const supply=f.factor==="op_supply" || f.factor==="foundation_unlock";
  const execution=f.factor==="vesting_release" || f.factor==="escrow" && f.status!=="scheduled";
  const timeLabel=f.documentSchedule?"공식 문서 수정":execution?"원장 실행":f.observationOnly?"자료 관측":f.factor==="governance"?"제안 제출":"원문 게시";
  const stamp=f.documentSchedule?f.documentUpdatedAt??r.sourceUpdatedAt:f.observationOnly || f.factor==="escrow" && f.status!=="scheduled"?r.sourceUpdatedAt:r.publishedAt;
  return <article className="space-y-2 break-words rounded-xl border border-ui-line p-4">
    <p className="text-xs font-semibold text-ui-muted">{label}{f.noticeProduct==="bstocks"?" · 토큰화 증권":""} · {factorSources[r.source]} · {stageLabel} · 중요도 {eventImportanceLabel(f)}</p>
    <h2 className="text-lg font-semibold">{detail?title:<Link className="underline" href={"/?event="+r.id+"&asset="+asset}>{title}</Link>}</h2>
    {r.revision>1 && <p className="text-xs text-ui-muted">{revisionLabels.join(" · ") || changes[r.change]} · 버전 {r.revision}</p>}
    {schedule && f.effectiveAt && <p>{schedule.label} 시각 · {time(f.effectiveAt)}</p>}
    {supply && <EventSupplyFacts facts={f} detail={detail}/>}
    {!supply && f.period && <p>대상 월 · {f.period} (월 단위)</p>}
    {!supply && f.amount!==undefined && <p>{f.factor==="circulation"?"계획 유통량":f.factor==="stake"?"검증인 자체 예치량":f.factor==="vesting_release"?"실제 지급량":f.factor==="vesting"?"인출 가능 잔량":"대상 물량"} · {amount(f.amount)} {symbol}</p>}
    {f.factor==="vesting" && <p>누적 귀속 {amount(f.vested)} ARB · 누적 실제 인출 {amount(f.released)} ARB</p>}
    {f.metrics && <Statistics metrics={f.metrics}/>}
    {f.factor==="exchange_notice" && <p className="text-xs text-ui-muted">거래소 공식 발표 기준{f.noticeModifiedAt?" · 원문 수정 기록 "+time(f.noticeModifiedAt):""}</p>}
    {detail && f.documentSchedule && f.documentHash && <a className="block text-sm underline" target="_blank" rel="noopener noreferrer" href={r.source==="baby_unlocks"?"https://github.com/babylonlabs-io/babylonlabs.github.io/blob/"+f.documentHash+"/docs/guides/overview/babylon_genesis/baby_tokenomics.mdx":"https://github.com/celestiaorg/docs/blob/"+f.documentHash+"/app/learn/TIA/staking-governance-supply/page.mdx"}>확인한 문서 버전</a>}
    {f.listingFollowup && <p className="text-sm">거래 시작이 다음 공지까지 연기됐습니다. 후속 발표 {time(f.listingFollowup.publishedAt)} · <a className="underline" target="_blank" rel="noopener noreferrer" href={"https://www.binance.com/en/support/announcement/detail/"+f.listingFollowup.code}>바이낸스 연기 공지 원문</a></p>}
    {!detail && <p className="text-sm"><strong>가격 영향 판단 보류</strong> · {interpretation}</p>}
    {detail && f.noticeProduct==="bstocks" && <p>바이낸스 bStocks 토큰화 증권의 현물 거래지원 공지입니다. 기초 발행사의 기업 공시는 별도로 확인할 수 있습니다.</p>}
    {f.noticeMarkets?.[asset]?.length ? <p>{symbol} 대상 거래쌍 · {f.noticeMarkets[asset].map(q=>symbol+"/"+q).join(", ")}</p> : null}
    {f.accession && <p>SEC 접수번호 · {f.accession}</p>}
    {f.delta!==undefined && <p>직전 월 계획 대비 · {amount(f.delta)} SUI</p>}
    {f.factor==="escrow" && f.conditional && <p>시간 외에 충족해야 할 실행 조건이 있습니다.</p>}
    {f.factor==="governance" && <p>{r.tag} · {names[f.status??""]} · 집행 여부 미확인</p>}
    <a className="text-sm underline" target="_blank" rel="noopener noreferrer" data-radar-source={r.id} href={r.sourceUrl}>{factorSources[r.source]} 원문</a>
    <p className="text-xs text-ui-muted">{timeLabel} {time(stamp)} · 최초 감지 {time(r.firstSeenAt)}</p>
    {children}
    {detail && r.warningLinksUnavailable && <p role="status" className="text-sm text-ui-muted">관련 거래유의 공지를 불러오지 못했습니다.</p>}
    {detail && r.warningFollowups?.length===0 && <p className="text-sm text-ui-muted">현재 이 지정 공지에 연결된 후속 발표가 없습니다.</p>}
    {detail && r.warningFollowups?.map(next=><Link key={next.id} className="block text-sm underline" href={"/?event="+next.id+"&asset="+encodeURIComponent(asset)}>후속 공지 · {names[next.stage]} · {time(next.published)}</Link>)}
    {detail && r.source==="upbit_notices" && r.priorWarningId && <a className="block text-sm underline" href={"https://www.upbit.com/service_center/notice?id="+encodeURIComponent(r.priorWarningId)+"&view=share"} target="_blank" rel="noopener noreferrer">이 공지가 인용한 거래유의 지정 원문</a>}
    {detail && <div className="space-y-2 border-t border-ui-line pt-2 text-sm">
      <h3 className="font-semibold">가능한 영향 · 판단 보류</h3><p>{interpretation}</p>
      {f.observationOnly && <p>공식 게시 시각 미확보 · 마지막 변경 관측 {time(r.sourceUpdatedAt)}</p>}
      {f.height && <p>{f.factor==="escrow"?"근거 거래의 원장 번호":"확인 블록"} · {f.height}{f.blockHash && <a className="ml-2 underline" target="_blank" rel="noopener noreferrer" href={"https://arbiscan.io/block/"+f.height}>확정 블록 원문</a>}</p>}{f.owner && <p className="break-all">{f.factor==="vesting_release"?"재단 베스팅 지갑":"에스크로 소유 주소"} · {f.owner}</p>}{f.destination && <p className="break-all">지정 수령 주소 · {f.destination}</p>}
      {f.factor==="vesting_release" && <><p className="break-all">Arbitrum One · 체인 {f.chainId} · ARB 계약 {f.tokenContract}</p><p>지급 로그 #{f.releaseIndex} · 전송 로그 #{f.transferIndex}</p><a className="underline" target="_blank" rel="noopener noreferrer" href="https://docs.arbitrum.foundation/deployment-addresses">재단 공식 지갑 목록</a></>}
      {f.tx && <p className="break-all">근거 거래 · {f.tx}</p>}{f.node && <p className="break-all">검증인 · {f.node}</p>}
      {f.messages?.map((m,i)=><p key={i} className="break-all">제안 동작 · {m}</p>)}
      {r.history.length>0 && <h3 className="font-semibold">관측·변경 이력</h3>}
      {r.history.map(v=><div key={[v.detectedAt,v.sourceUpdatedAt,v.change].join("/")}>
        <p>{time(v.detectedAt)} · {changes[v.change]??v.change} · {factStatus(v.facts)??v.tag}{!supply && v.facts?.amount!==undefined?" · "+amount(v.facts.amount)+" "+symbol:""} {supply?"":v.facts?.period??""}</p>
        {v.facts?.factor==="exchange_notice" && <>
          <p>{v.facts.listingFollowup?.title??v.facts.title}</p>
          <NoticeMarketsAtVersion facts={v.facts}/>
        </>}
        {v.facts && (v.facts.factor==="op_supply" || v.facts.factor==="foundation_unlock") && <EventSupplyFacts facts={v.facts}/>}
        {v.facts?.metrics && <details><summary>당시 통계 수치</summary><Statistics metrics={v.facts.metrics}/></details>}
      </div>)}
    </div>}
  </article>;
}
