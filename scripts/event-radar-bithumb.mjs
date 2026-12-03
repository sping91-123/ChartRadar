import { bithumbNoticeAssets } from "../src/lib/eventRadar.ts";
import { jsonRequest } from "./event-radar-sources.mjs";

const names = new Map([
  ["BTC","비트코인"],["ETH","이더리움"],["XRP","엑스알피"],["BCH","비트코인캐시"],["ADA","에이다"],
  ["XLM","스텔라루멘"],["DOT","폴카닷"],["ATOM","코스모스"],["DOGE","도지코인"],["SOL","솔라나"],
  ["AVAX","아발란체"],["STX","스택스"],["ARB","아비트럼"],["SUI","수이"],["FIL","파일코인"],
  ...bithumbNoticeAssets.map(asset=>[asset.symbol,asset.name])
]);
const relevant = new Set(["마켓추가","거래지원종료","거래유의","입출금"]);
const root = "https://feed.bithumb.com/notice/";

function kst(value) {
  if (typeof value!=="string" || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) throw Error("invalid_notice_clock");
  const local=value.replace(" ","T");
  const stamp=Date.parse(local+"+09:00");
  if (!Number.isFinite(stamp) || new Date(stamp+9*3600000).toISOString().slice(0,19)!==local) throw Error("invalid_notice_clock");
  return stamp;
}

// Actions must follow one explicit subject list. Mixed actions go to review.
function classify(category,action) {
  const core=action.split(/\s*[(*]/,1)[0].replaceAll(" ","");
  if (/철회|취소|연기|정정|일정변경/.test(action)) return "notice_revision";
  if (category==="마켓추가" && /^원화마켓추가(?:안내)?$/.test(core)) return "krw_listing";
  if (category==="거래지원종료" && /^거래지원종료(?:안내)?$/.test(core)) return "delisting_notice";
  if (category==="거래유의") return ({거래유의종목지정:"warning",거래유의종목지정연장:"warning_extended",거래유의종목지정해제:"warning_lifted"})[core.replace(/안내$/,"")];
  if (category==="입출금") {
    const m=/^(입출금|출금|입금)(일시중지|일시중단|재개)(?:안내)?$/.exec(core);
    if (m) return ({입출금:"wallet",출금:"withdrawal",입금:"deposit"})[m[1]]+
      (m[2]==="재개" || /[(（][^()（）]*재개[^()（）]*[)）]/.test(action)?"_resumption_notice":"_pause_notice");
  }
}

export function parseNotice(row,now) {
  const id=/^https:\/\/feed\.bithumb\.com\/notice\/([1-9][0-9]{0,11})$/.exec(row.pc_url)?.[1];
  if (!id || !Array.isArray(row.categories) || !row.categories.every(c=>typeof c==="string") ||
      typeof row.title!=="string" || !row.title.trim() || row.title.length>300) throw Error("invalid_notice");
  const published=kst(row.published_at), modified=kst(row.modified_at);
  if (Math.max(published,modified)>now+300000) throw Error("future_notice");
  const title=row.title.trim();
  const categories=row.categories.map(c=>c.replaceAll(" ","")).filter(c=>relevant.has(c));
  const record={externalId:id,url:root+id,published:new Date(published).toISOString(),updated:new Date(Math.max(published,modified)).toISOString(),
    tag:"빗썸 공지 "+id,assets:[],facts:{kind:"factor",factor:"exchange_notice",title,status:categories.length?"review":"unrelated",importance:"normal",
      noticeModifiedAt:new Date(modified).toISOString()}};
  if (categories.length!==1 || row.categories.some(c=>c.includes("이벤트"))) return record;
  const match=/^(.+?\([A-Z0-9]{1,12}\)(?:,\s*[^(),]+\([A-Z0-9]{1,12}\))*)\s+(.+)$/.exec(title);
  if (!match || /[A-Za-z0-9가-힣]\([A-Z0-9]{1,12}\)/.test(match[2])) return record;
  for (const part of match[1].split(/,\s*/)) {
    const pair=/^([^(),]+)\(([A-Z0-9]{1,12})\)$/.exec(part);
    if (!pair || names.get(pair[2])!==pair[1].trim()) return record;
  }
  const status=classify(categories[0],match[2]);
  if (!status) return record;
  record.assets=[...new Set([...match[1].matchAll(/\(([A-Z0-9]+)\)/g)].map(m=>m[1].toLowerCase()))].sort();
  record.facts={...record.facts,status,noticeAssets:record.assets,importance:["delisting_notice","warning","withdrawal_pause_notice","wallet_pause_notice"].includes(status)?"high":"normal"};
  return record;
}
export async function collectBithumb(state,now=Date.now(),fetcher=fetch) {
  const endpoint="https://api.bithumb.com/v1/notices?count=20";
  const {data}=await jsonRequest(endpoint,{},async(url,options)=>{
    const response=await fetcher(url,{...options,redirect:"manual"});
    if (![301,302,307,308].includes(response.status)) return response;
    const next=new URL(response.headers.get("location")??"",url);
    if (next.href!=="https://feed-api.bithumb.com/v1/notices?count=20") throw Error("unexpected_notice_redirect");
    return fetcher(next.href,options);
  },now,200000);
  if (!Array.isArray(data) || data.length===0 || data.length>20) throw Error("invalid_notice_window");
  const items=data.map(row=>parseNotice(row,now));
  if (new Set(items.map(i=>i.externalId)).size!==items.length) throw Error("duplicate_notice");
  const oldest=Math.min(...items.map(i=>Date.parse(i.published)));
  const gap=data.length===20 && !!state.lastSuccess && oldest>Date.parse(state.lastSuccess);
  for (const item of items) item.live=!!state.lastSuccess && !gap;
  return {items,gap,...(gap?{gapFrom:state.lastSuccess,gapUntil:new Date(oldest).toISOString()}:{})};
}
