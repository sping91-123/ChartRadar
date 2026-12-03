import type { RadarFacts } from "@/lib/eventRadar";

const format=(n:string)=>BigInt(n).toLocaleString("ko-KR");
export function supplyTitle(f:RadarFacts) {
  if (f.factor==="op_supply") {
    if (f.status==="unavailable") return "OP 회계연도 유통량 전망 확인 보류";
    return f.status==="observed"?"OP 재단 유통량 보고 · "+f.asOfDate:"OP 회계연도 말 유통량 전망 · "+f.period;
  }
  return f.groups?"BABY 투자자·팀·자문 월별 락업 해제":"TIA 연구개발·생태계 물량의 연속 해제";
}
export function EventSupplyFacts({facts:f,detail=false}:{facts:RadarFacts;detail?:boolean}) {
  if (f.status==="unavailable") return <p>현재 공식 자료에서 이전 전망을 확인할 수 없습니다.</p>;
  if (f.factor==="op_supply") {
    if (!f.amount) return null;
    if (f.status==="observed") return <div className="space-y-1 text-sm"><p>자료 기준일 {f.asOfDate} · 유통량 {format(f.amount)} OP</p>
      {detail && f.committed && <p>재단이 보고한 총 약정량 {format(f.committed)} OP. 이미 유통 중인 물량과 조건부 약정을 포함합니다.</p>}</div>;
    return <div className="space-y-1 text-sm"><p>{f.fromMonth} ~ {f.period} · 기말 예상 누적 유통량 {format(f.amount)} OP</p>
      <p className="text-xs text-ui-muted">재단의 연간 추정치입니다. 월별 해제량과 특정 날짜의 이전량은 미확인입니다.</p></div>;
  }
  if (f.groups && f.parts && f.allocation && f.fromMonth && f.period) {
    const month=new Date().toISOString().slice(0,7),next=month<f.fromMonth?f.fromMonth:month;
    const approx=(BigInt(f.allocation)+BigInt(Math.floor(f.parts/2)))/BigInt(f.parts);
    return <div className="space-y-1 text-sm"><p>{f.fromMonth} ~ {f.period} · {f.parts}회 · 매월 약 {format(String(approx))} BABY 예정</p>
      <p className="text-xs text-ui-muted">{next<=f.period?next+" 월분 해제 일정 · 실제 이행 미확인":"예정 기간 경과 · 실제 이행 미확인"}</p>
      {detail && <><p>투자자 {format(f.groups.investors)} · 팀 {format(f.groups.team)} · 자문 {format(f.groups.advisors)} BABY</p>
        <p>공표된 세 배분의 합을 {f.parts}회로 나눠 월 예정량을 반올림했습니다. 최초 예정일은 {f.firstDate}이며 후속 일정은 월 단위입니다.</p></>}</div>;
  }
  if (f.genesisSupply && f.shareBps && f.remainingBps) {
    const estimated=BigInt(f.genesisSupply)*BigInt(f.shareBps)*BigInt(f.remainingBps)/BigInt(100000000);
    return <div className="space-y-1 text-sm"><p>{f.startDate} ~ {f.endDate} · 기간 전체 약 {format(String(estimated))} TIA 연속 해제 예정</p>
      {detail && <p>초기 공급량 {format(f.genesisSupply)} TIA 중 연구개발·생태계 배분 {f.shareBps/100}%의 {f.remainingBps/100}%에 해당합니다. 재단이나 거버넌스가 실제로 배분한 수량은 미확인입니다.</p>}</div>;
  }
  return null;
}
