import { eventAssetSymbol,supplySources,isBinanceAsset,isUpbitAsset,eventRadarAssets, releaseProjects } from "../src/lib/eventRadar.ts";
import { radarPushBinding } from "../src/lib/server/radarPushBinding.ts";
import { sendFcmMessage } from "../src/lib/server/firebaseMessaging.ts";
import { setTimeout as delay } from "node:timers/promises";

const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value ?? "");
export function testPushReadiness(env=process.env) {
  const missing=[];
  if(env.EVENT_RADAR_TEST_PUSH!=="enabled") missing.push("EVENT_RADAR_TEST_PUSH");
  if(!uuid(env.EVENT_RADAR_TEST_USER_ID)) missing.push("EVENT_RADAR_TEST_USER_ID");
  if(!uuid(env.EVENT_RADAR_TEST_TOKEN_ID)) missing.push("EVENT_RADAR_TEST_TOKEN_ID");
  const project=env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID;
  if(!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project??"")) missing.push("EVENT_RADAR_TEST_FIREBASE_PROJECT_ID");
  let account;
  try {account=JSON.parse(env.EVENT_RADAR_TEST_FIREBASE_ACCOUNT_JSON??"null");} catch {}
  if (!account || account.project_id!==project || !account.client_email || !account.private_key) missing.push("EVENT_RADAR_TEST_FIREBASE_ACCOUNT_JSON");
  return {local:env.EVENT_RADAR_MODE==="local" && !env.VERCEL,missing};
}

export async function sendTestNotice(rpc, {replayEvent=null, interactiveOnce=false, send=sendFcmMessage, env=process.env, wait=delay}={}) {
  if (env.EVENT_RADAR_TEST_PUSH !== "enabled") {
    if (replayEvent) throw new Error("Test notifications are disabled");
    return "disabled";
  }
  const project = env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID;
  const owner = env.EVENT_RADAR_TEST_USER_ID;
  const token = env.EVENT_RADAR_TEST_TOKEN_ID;
  if (env.VERCEL || env.EVENT_RADAR_MODE !== "local" || !uuid(owner) || !uuid(token) || (replayEvent && !uuid(replayEvent)) ||
      !project || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error("Invalid development notification settings");
  if ((replayEvent || interactiveOnce) && env.EVENT_RADAR_TEST_FIREBASE_CLI_MODULE) {
    const {cliReplaySender}=await import("./event-radar-cli-replay.mjs");
    const authorizedSend=await cliReplaySender(project,env.EVENT_RADAR_TEST_FIREBASE_CLI_MODULE);
    return deliverNotice(rpc,{owner,token,replayEvent,send:authorizedSend,project,wait,development:true});
  }
  let account;
  try { account=JSON.parse(env.EVENT_RADAR_TEST_FIREBASE_ACCOUNT_JSON); } catch { throw new Error("Missing development Firebase credential"); }
  if (!account || account.project_id!==project || !account.client_email || !account.private_key) throw new Error("Development Firebase project mismatch");
  // This standalone worker uses a dedicated credential. Never fall back to the app's delivery project.
  return deliverNotice(rpc,{owner,token,replayEvent,send,account,project,wait,development:true});
}
export async function sendPublishedNotices(rpc,sources,env=process.env) {
  const batch=await drainPublishedNotices(rpc,sources,{env,maxTargets:12});
  return batch.status;
}

// The collector sends a small first wave. The independent push cron drains the same durable inbox.
export async function drainPublishedNotices(rpc,sources,{env=process.env,maxTargets=1000,send=sendFcmMessage,now=Date.now}={}) {
  const stats={status:"off",attempted:0,accepted:0,failed:0,unknown:0,retry_pending:0,no_eligible_event:0,stop:"disabled"};
  const approved=new Set((env.EVENT_RADAR_PUSH_SOURCES??"").split(",").map(id=>id.trim()));
  sources=sources.filter(s=>approved.has(s));
  if (!sources.length || env.EVENT_RADAR_MODE!=="published" || env.EVENT_RADAR_PUSH!=="enabled") return stats;
  let project=env.FIREBASE_PROJECT_ID;
  if (!project) {try {project=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON??"{}").project_id;} catch {}}
  if (!project) return {...stats,status:"unconfigured",stop:"configuration"};
  const deadline=now()+90000;
  stats.stop="limit";
  while (stats.attempted<maxTargets && now()<deadline) {
    const targets=await rpc("event_radar_dispatch_targets",{p_sources:sources,p_limit:Math.min(50,maxTargets-stats.attempted)});
    if (!targets.length) {stats.stop="empty";break;}
    let progress=false;
    for (let i=0;i<targets.length;i+=5) {
      if (now()>=deadline) {stats.stop="time";break;}
      const wave=targets.slice(i,i+5);
      const results=await Promise.allSettled(wave.map(t=>deliverNotice(rpc,{owner:t.owner_id,token:t.device_id,
        replayEvent:null,send,project,wait:delay,development:false,sources})));
      for (const result of results) {
        const status=result.status==="fulfilled"?result.value:"unknown";
        stats.attempted++;
        stats[status]++;
        if (status!=="no_eligible_event") progress=true;
      }
      if (stats.retry_pending || stats.unknown) {stats.stop="backoff";break;}
    }
    if (stats.stop==="time" || stats.stop==="backoff") break;
    if (!progress) {stats.stop="no_progress";break;}
  }
  if (now()>=deadline && stats.stop==="limit") stats.stop="time";
  stats.status=["unknown","retry_pending","failed","accepted"].find(key=>stats[key]>0)??"idle";
  return stats;
}
const exchangeClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone:"Asia/Seoul", year:"numeric", month:"2-digit", day:"2-digit",
  hour:"2-digit", minute:"2-digit", hourCycle:"h23"
});

function publisherTimestamp(value) {
  // A timestamp without an explicit offset cannot be attributed to Korean local time.
  if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}

function exchangeTiming(notice) {
  const published = publisherTimestamp(notice.published);
  let instant = published;
  let label = "원문 게시";
  if (notice.stage === "listing_postponed" || notice.followupPublished) {
    label = "후속 발표";
    instant = publisherTimestamp(notice.followupPublished);
  } else if (notice.change === "update" || notice.change === "correction") {
    label = "원문 수정";
    const modified = publisherTimestamp(notice.noticeModifiedAt);
    instant = modified > published ? modified : NaN;
  }
  return label + (Number.isFinite(instant) ? " " + exchangeClock.format(instant) + " KST" : " 시각 미확인");
}

async function deliverNotice(rpc,{owner,token,replayEvent,send,account,project,wait,development,sources}) {
  const notice=development ? await rpc("claim_event_radar_notice",{p_owner:owner,p_token:token,p_replay_event:replayEvent})
    : await rpc("claim_published_event_notice",{p_owner:owner,p_token:token,p_sources:sources});
  if (!notice) return "no_eligible_event";
  if (!development && !sources.includes(notice.source)) {
    await rpc("finish_event_radar_notice",{p_id:notice.id,p_status:"failed",p_ref:null,p_code:"source_disabled"});
    return "no_eligible_event";
  }
  let status="unknown", ref=null, code=null;
  try {
    const ownership=notice.source==="ownership_"+notice.asset;
    const filing=notice.kind==="filing" && (notice.source==="filings_"+notice.asset || ownership);
    const supply=Object.hasOwn(supplySources,notice.source);
    const label=filing?eventAssetSymbol(notice.asset)+" SEC 공시":({upbit_notices:"업비트 공식 공지",binance_notices:"바이낸스 공식 공지",bithumb_notices:"빗썸 공식 공지",geth_security:"Geth 보안 권고",bitcoin_security:"Bitcoin Core 보안 권고",coinbase_status:"Coinbase 서비스 상태",atom_gov:"Cosmos Hub 거버넌스",xrp_escrows:"XRP 에스크로",geth_releases:"Geth",bitcoin_core:"Bitcoin Core"})[notice.source]??releaseProjects.find(p=>"project_"+p.asset===notice.source)?.repo??"프로젝트";
    const exchange=["upbit_notices","binance_notices","bithumb_notices"].includes(notice.source);
    const scope=exchange?({
      spot_listing:"현물 거래지원 추가",krw_listing:"원화 마켓 추가",spot_pair_removal:"현물 거래쌍 종료",delisting_notice:"거래지원 종료",
      warning:"거래유의 지정",warning_extended:"거래유의 지정 연장",warning_lifted:"거래유의 지정 해제",
      wallet_pause_notice:"입출금 일시 중지 공지",deposit_pause_notice:"입금 일시 중지 공지",withdrawal_pause_notice:"출금 일시 중지 공지",
      wallet_resumption_notice:"입출금 재개 공지",deposit_resumption_notice:"입금 재개 공지",withdrawal_resumption_notice:"출금 재개 공지",
      notice_revision:"공지 변경"
    })[notice.stage]:null;
    const asset=eventAssetSymbol(String(notice.asset??""));
    const pairLabel=Array.isArray(notice.markets) && notice.markets.length?notice.markets.map(q=>asset+"/"+q).join(", "):asset;
    const headline=notice.source==="arb_vesting_releases"?"ARB 재단 베스팅 지급":supply?asset+" 공식 공급 일정":exchange && scope?label+" · "+asset+" "+scope:label+(notice.source==="xrp_escrows"?"":" "+notice.tag);
    const timing = exchange ? exchangeTiming(notice) : supply ? "실제 이행 미확인"
      : (notice.source === "arb_vesting_releases" ? "원장 실행일 " : "원 게시일 ") + notice.published.slice(0,10);
    const message={title:(replayEvent?"[개발 재생] ":development?"[개발] ":"")+headline,
      body:(notice.source==="arb_vesting_releases"?"확정 블록에서 재단 지갑의 ARB 전송 확인":supply?(notice.change==="correction"?"공식 일정·전망 변경 확인":"공식 자료의 예정 물량 확인"):ownership?"내부자 보통주 거래"+(notice.tag==="4/A"?" 정정":"")+" 신고":filing?(notice.tag.endsWith("/A")?"기업 정정 공시 접수":"기업 공시 접수"):notice.stage==="listing_postponed"?asset+" 현물 상장 연기":notice.change==="correction" ? "공식 발표 정정" : notice.change==="update" ? "공식 후속 발표" : notice.change==="tag_changed" ? "공식 버전 태그 변경" : notice.kind==="incident" ? "거래소 공식 상태 발표" : notice.kind==="advisory" ? "프로젝트 공식 보안 발표" : scope?pairLabel+" · "+scope:notice.kind==="factor"?"가격 영향 요인 공식 확인":"정식 릴리스 게시")+" · "+timing,
      tag:"event-radar-"+notice.event,ttlSeconds:1800,dataOnly:true,data:{type:"event_radar",eventId:notice.event,noticeId:notice.id,receipt:notice.receipt,binding:radarPushBinding(owner,notice.bindingTime)??"",...(eventRadarAssets.some(c=>c.id===notice.asset && (c.scope==="crypto" || filing)) || notice.source==="upbit_notices" && isUpbitAsset(notice.asset) || notice.source==="binance_notices" && isBinanceAsset(notice.asset) || supply && notice.asset==="binance-"+supplySources[notice.source]?{asset:notice.asset}:{})}};
    let result;
    async function deliver() {
      const currentToken=await rpc("prepare_event_radar_send",{p_id:notice.id,p_owner:owner,p_token:token});
      if (!currentToken) throw new Error("eligibility_changed");
      return send({...message,token:currentToken},account);
    }
    try { result=await deliver(); }
    catch (err) {
      if (err?.message!=="FCM authorization unavailable") throw err;
      await wait(1500);
      result=await deliver();
    }
    if (typeof result?.name==="string" && result.name.startsWith("projects/"+project+"/messages/") && result.name.split("/").length===4 && result.name.split("/")[3]) {
      status="accepted"; ref=result.name;
    } else code="missing_provider_ref";
  } catch (err) {
    const msg=String(err?.message ?? "");
    if (msg==="eligibility_changed") {status="failed";code="eligibility_changed";}
    else if ([429,500,503].includes(err?.httpStatus)) {
      const backoff=Math.min(3600,60*2**Math.min(6,Math.max(0,(notice.attempts??1)-1)));
      const seconds=Math.max(backoff,err.retrySeconds??60);
      if (seconds<=86400 && await rpc("defer_event_radar_notice",{p_id:notice.id,p_seconds:seconds})) return "retry_pending";
      status="failed"; code="provider_retry_exhausted";
    }
    else if (msg==="FCM authorization unavailable" || /^FCM HTTP 4\d\d /.test(msg)) {
      status="failed";code=err.providerCode && /^[A-Z_]{1,40}$/.test(err.providerCode) ? err.providerCode : "provider_rejected";
    }
    else code="unconfirmed_transport";
  }
  if (!await rpc("finish_event_radar_notice",{p_id:notice.id,p_status:status,p_ref:ref,p_code:code})) throw new Error("Delivery result could not be recorded");
  return status;
}
