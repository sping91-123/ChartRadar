import type { RadarFacts } from "./eventRadar";

export function eventScheduleMarker(facts:RadarFacts) {
  if (!facts.effectiveAt) return null;
  const at=Date.parse(facts.effectiveAt);
  if (!Number.isFinite(at)) return null;
  let label:string;
  switch(facts.factor) {
    case "exchange_notice":
      if (facts.status!=="spot_listing") return null;
      label=facts.listingFollowup?"연기 전 거래 시작 예정":"현물 거래 시작 예정";
      break;
    case "escrow":
      label=facts.status==="cancelled"?"취소된 에스크로의 원래 해제 가능":facts.conditional?"조건 충족 시 에스크로 해제 가능":"에스크로 해제 가능";
      break;
    case "vesting": label="베스팅 종료 예정"; break;
    case "stake": label="스테이킹 종료 예정"; break;
    case "governance": label="투표 종료"; break;
    default: return null;
  }
  return {at,label};
}
