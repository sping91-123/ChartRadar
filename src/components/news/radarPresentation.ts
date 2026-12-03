import { issuers,ownershipIssuers,releaseProjects,factorSources } from "@/lib/eventRadar";
import type { RadarFacts } from "@/lib/eventRadar";

export const sourceNames:Record<string,string>={
  ...factorSources,
  ...Object.fromEntries(ownershipIssuers.map(i=>["ownership_"+i.asset,"SEC 내부자 거래"])),
  ...Object.fromEntries(issuers.map(i=>["earnings_"+i.asset,"SEC 분기 실적"])),
  ...Object.fromEntries(issuers.map(i=>["filings_"+i.asset,"SEC EDGAR"])),
  ...Object.fromEntries(releaseProjects.map(p=>["project_"+p.asset,p.repo])),
  bitcoin_chain:"mempool.space Bitcoin 블록 확인",xstocks_nvda:"xStocks NVDAx",
  dydx_funding:"dYdX 무기한 펀딩비",geth_citations:"GitHub 권고 색인",midgard_actions:"THORChain BTC 대형 스왑",sec_nvda:"SEC NVIDIA 분기 실적",
  bitcoin_core:"Bitcoin Core",bitcoin_security:"Bitcoin Core 보안 공지",geth_releases:"Geth",geth_security:"Geth 보안 권고",
  coinbase_status:"Coinbase Status",midgard_btc:"THORChain BTC/RUNE",midgard_eth:"THORChain ETH/RUNE",cftc_tff:"CFTC · CME 선물"
};
export const states:Record<string,string>={investigating:"조사 중",identified:"원인 파악",monitoring:"복구 모니터링",resolved:"해결",postmortem:"사후 보고",published:"게시",withdrawn:"철회"};
export const changes:Record<string,string>={first:"최초 확인",update:"추가 발표",correction:"정정",metadata:"게시 정보 수정",tag_changed:"공식 버전 태그 변경"};
export const impacts:Record<string,string>={positive:"긍정",negative:"부정",mixed:"혼재",pending:"판단 보류"};
export const bases:Record<string,string>={incident_review:"거래소가 장애 사후보고를 게시했습니다. 현재 서비스 영향은 이 보고만으로 확인하기 어렵습니다.",service_recovery:"거래소가 서비스 복구 상황을 발표했습니다.",service_disruption:"이용자는 해당 거래소에서 서비스 지연을 겪을 수 있습니다.",withdrawal:"공식 권고가 철회되어 이전 평가를 재검토할 필요가 있습니다.",security_review:"운영자는 영향을 받는 버전과 대응 공지를 확인할 필요가 있습니다.",published_release:"게시 정보만으로 네트워크나 가격에 미칠 영향을 확인하기 어렵습니다."};
const formatter=new Intl.DateTimeFormat("ko-KR",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Seoul"});
export function time(value:string){return formatter.format(new Date(value))+" KST";}
const formNames:Record<string,string>={"4":"내부자 보통주 거래","8-K":"주요사항 보고","10-Q":"분기 보고","10-K":"연차 보고","6-K":"해외 발행사 보고","20-F":"해외 발행사 연차 보고","40-F":"캐나다 발행사 보고"};
const itemNames:Record<string,string>={"1.01":"주요 계약","1.03":"파산·법정관리","3.01":"상장폐지 통지·상장 기준 관련 사항","4.02":"기존 재무제표·감사보고서 신뢰 관련 사항","2.01":"자산 취득·처분","2.02":"영업 실적·재무 상태","5.02":"임원·이사 변동 또는 보상","7.01":"공정공시","8.01":"기타 사항","9.01":"재무제표·첨부자료"};
export function eventTitle(source:string,tag:string,facts:RadarFacts,symbol:string) {
  const issuer=facts.disclosure?.issuer===("STOCK-"+symbol)?symbol:facts.disclosure?.issuer??symbol;
  if (facts.factor==="foundation_unlock") return facts.groups?"BABY 투자자·팀·자문 월별 락업 해제":"TIA 연구개발·생태계 연속 해제";
  if (facts.factor==="op_supply") return facts.status==="observed"?"OP 재단 유통량 보고":"OP 기말 유통량 전망";
  if (facts.kind==="factor") return facts.title??(symbol+" · "+sourceNames[source]);
  if (facts.ownership) return issuer+" · 내부자 보통주 거래"+(tag==="4/A"?" 정정 공시":" 공시");
  if (facts.quarter) return issuer+" "+facts.quarter.end+" 분기 실적 공시";
  if (facts.kind==="filing" && facts.filing) return "NVIDIA "+facts.filing.end+" 분기 실적 공시";
  if (facts.disclosure) return issuer+" · "+(formNames[tag.replace("/A","")]??tag)+(tag.endsWith("/A")?" 수정 공시":" 공시");
  if (facts.kind==="incident") return "Coinbase "+symbol+" 서비스 · "+(states[facts.status??""]??"상태 공지");
  if (facts.kind==="advisory") return sourceNames[source]+" · "+(facts.cve??tag);
  return sourceNames[source]+" "+tag+" 공개";
}
export function factsText(source:string,tag:string,facts:RadarFacts) {
  if (facts.ownership) {
    const trades=facts.ownership.transactions;
    const types=Array.from(new Set(trades.map(t=>t.code==="P"?"매수":"매도"))).join("·");
    return trades.length===1?trades[0].date+" 보통주 "+trades[0].shares+"주 "+types+" 신고":"보통주 "+types+" 거래가 신고됐습니다. 거래일별 수량은 상세에서 확인할 수 있습니다.";
  }
  if (facts.quarter) return facts.quarter.start+" ~ "+facts.quarter.end+" 분기 · SEC 접수 공시의 미국 회계기준 실제 발표치";
  if (facts.kind==="filing" && facts.filing) return `${facts.filing.start} ~ ${facts.filing.end} 분기 · 미국 회계기준 희석 주당순이익 ${facts.filing.actual} USD/주`;
  if (facts.disclosure) {const codes=facts.disclosure.items.map(code=>itemNames[code]??code); return facts.disclosure.issuer+"의 "+tag+" 공시가 SEC에 접수됐습니다."+(codes.length?" 공시 항목 · "+codes.join(", "):"");}
  if (facts.kind==="incident") return "Coinbase가 해당 자산 서비스 상태를 ‘"+(states[facts.status??""]??"확인 중")+"’으로 게시했습니다.";
  if (facts.kind==="advisory") return sourceNames[source]+"에 "+(facts.cve??tag)+"의 "+(facts.status==="withdrawn"?"철회":"공식 권고")+"가 게시됐습니다.";
  return "공식 저장소에 "+tag+" 정식 릴리스가 게시됐습니다.";
}
