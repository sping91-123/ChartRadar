import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { eventRadarAssets } from "../src/lib/eventRadar.ts";

const projects = {btc:{name:"bitcoin/bitcoin",id:1181927},eth:{name:"ethereum/go-ethereum",id:15452919}};
const midgard = "https://gateway.liquify.com/chain/thorchain_midgard/v2";
const secondsPerWindow = 300;

function providerError(code, retryAt) {
  return Object.assign(new Error(code), { code, retryAt });
}

export async function jsonRequest(url, headers, fetcher, now, maxBytes=1024*1024) {
  const res = await fetcher(url, { headers, redirect: "error", signal: AbortSignal.timeout(9000) });
  if (res.status === 304) return { res, data: null };
  checkProviderResponse(res,now);
  const body = await readBoundedOfficialResponseText(res, {
    maxBytes, contentType: /application\/(?:[\w.+-]+\+)?json\b/i,
    contentTypeError: "unexpected_content_type", tooLargeError: "response_too_large"
  });
  return { res, data: JSON.parse(body) };
}

export function checkProviderResponse(res,now) {
  if (!res.ok) {
    const retry = res.headers.get("retry-after");
    const reset = res.headers.get("x-ratelimit-remaining") === "0" && Number(res.headers.get("x-ratelimit-reset"));
    const retryTime = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? "");
    const deadline = Math.max(now + 300000, Number.isFinite(retryTime) ? retryTime : 0, reset ? reset * 1000 : 0);
    throw providerError("http_" + res.status, new Date(deadline).toISOString());
  }
}

export function normalizeRelease(row, now, asset="btc") {
  const name=projects[asset].name;
  const repository="https://api.github.com/repos/"+name;
  if (row.draft !== false || row.prerelease !== false || !/^v\d+(?:\.\d+){1,3}$/.test(row.tag_name)) return null;
  if (!Number.isSafeInteger(row.id) || row.id <= 0 || row.html_url !== "https://github.com/"+name+"/releases/tag/" + row.tag_name ||
      row.url !== repository + "/releases/" + row.id) throw providerError("invalid_release_identity");
  const published = Date.parse(row.published_at);
  const updated = Date.parse(row.updated_at);
  if (!Number.isFinite(published) || !Number.isFinite(updated) || Math.max(updated, published) > now + 300000) throw providerError("invalid_release_time");
  return { externalId: String(row.id), tag: row.tag_name, url: row.html_url, published: new Date(published).toISOString(), updated: new Date(updated).toISOString() };
}

export async function collectReleases(state, now = Date.now(), fetcher = fetch, asset="btc") {
  const project=projects[asset];
  const repository="https://api.github.com/repos/"+project.name;
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "ChartRadar-event-development" };
  if (process.env.EVENT_GITHUB_TOKEN) headers.Authorization = "Bearer " + process.env.EVENT_GITHUB_TOKEN;
  const repo = await jsonRequest(repository, headers, fetcher, now);
  if (repo.data?.id !== project.id || repo.data?.full_name !== project.name) throw providerError("repository_mismatch");
  const list = repository + "/releases?per_page=15&page=";
  const head = await jsonRequest(list + "1", state.etag ? { ...headers, "If-None-Match": state.etag } : headers, fetcher, now);
  const rows = [];
  if (head.res.status !== 304) {
    if (!Array.isArray(head.data)) throw providerError("invalid_release_page");
    rows.push(...head.data);
  }
  const currentIds = new Set(rows.map(row => String(row.id)));
  const page = Math.max(2, state.page ?? 2);
  let next = 2;
  let historyError;
  if (head.res.status === 304 || /rel="next"/.test(head.res.headers.get("link") ?? "")) {
    try {
      const older = await jsonRequest(list + page, headers, fetcher, now);
      if (!Array.isArray(older.data)) throw providerError("invalid_release_page");
      rows.push(...older.data);
      if (/rel="next"/.test(older.res.headers.get("link") ?? "")) next = page + 1;
    } catch (err) {
      next = page;
      historyError = err;
    }
  }
  const seen = new Set();
  const items = rows.map(row => normalizeRelease(row, now, asset)).filter(item => {
    if (!item || seen.has(item.externalId)) return false;
    item.live = Boolean(state.etag) && currentIds.has(item.externalId);
    item.assets=[asset];
    item.facts={kind:"release",importance:"normal"};
    seen.add(item.externalId); return true;
  });
  return { items, observed: new Date(now).toISOString(), page: next, gap: Boolean(historyError),
    retryAt: historyError?.retryAt, etag: head.res.headers.get("etag") ?? (head.res.status === 304 ? state.etag : null) };
}

function integerField(value) {
  return typeof value === "string" && /^\d{1,32}$/.test(value);
}

export function combinePoolWindows(depths, swaps, now) {
  if (!Array.isArray(depths?.intervals) || !Array.isArray(swaps?.intervals)) throw providerError("invalid_pool_response");
  const volumes = new Map(swaps.intervals.map(row => [row.startTime + ":" + row.endTime, row]));
  return depths.intervals.flatMap(row => {
    const start = Number(row.startTime);
    const end = Number(row.endTime);
    const amount = volumes.get(row.startTime + ":" + row.endTime);
    if (!Number.isSafeInteger(start) || start <= 0 || start % secondsPerWindow || end - start !== secondsPerWindow || end * 1000 > now ||
      typeof row.assetPrice !== "string" || !/^\d{1,20}(?:\.\d{1,24})?$/.test(row.assetPrice) || Number(row.assetPrice) <= 0 ||
      !integerField(amount?.toAssetVolume) || !integerField(amount?.toRuneVolume)) return [];
    const digits = (BigInt(amount.toAssetVolume) + BigInt(amount.toRuneVolume)).toString().padStart(9, "0");
    return [{ start: new Date(start*1000).toISOString(), end: new Date(end*1000).toISOString(), observed: new Date(now).toISOString(),
      price: row.assetPrice, volume: digits.slice(0,-8) + "." + digits.slice(-8) }];
  });
}

async function poolRange({pool,headers,fetcher,now,aggregated}, from, to) {
    const query = new URLSearchParams({ interval: "5min", from: String(from), to: String(to) });
    const [depth, swap] = await Promise.all([
      jsonRequest(midgard + "/history/depths/" + pool + "?" + query, headers, fetcher, now),
      jsonRequest(midgard + "/history/swaps?pool=" + pool + "&" + query, headers, fetcher, now)
    ]);
    return combinePoolWindows(depth.data, swap.data, now)
      .filter(row => Date.parse(row.start)/1000 >= from && Date.parse(row.end)/1000 <= to)
      .map(row => ({...row, aggregatedUntil:new Date(aggregated*1000).toISOString()}));
  }

export async function historicalPool(asset, publishedAt, now=Date.now(), fetcher=fetch) {
  const pool = eventRadarAssets.find(a=>a.id===asset)?.pool;
  const bucket = Math.floor(Date.parse(publishedAt)/300000)*300;
  if (!pool || !Number.isFinite(bucket) || bucket<=0 || bucket*1000>now) throw providerError("invalid_anchor");
  const headers = {Accept:"application/json","x-client-id":"ChartRadar-dev"};
  const {data:health} = await jsonRequest(midgard+"/health",headers,fetcher,now);
  const aggregated = health?.lastAggregated?.timestamp;
  if (!health?.inSync || !health.database || !Number.isSafeInteger(aggregated) || aggregated<=0 || aggregated>now/1000+60) throw providerError("indexer_unavailable");
  const end = Math.min(bucket+13*300,Math.floor(Math.min(now/1000,aggregated)/300)*300);
  if (end<=bucket-12*300) return [];
  return poolRange({pool,headers,fetcher,now,aggregated},bucket-12*300,end);
}

export async function collectPool(state, now = Date.now(), fetcher = fetch, asset="btc") {
  const pool=eventRadarAssets.find(a=>a.id===asset).pool;
  const headers = { Accept: "application/json", "x-client-id": "ChartRadar-dev" };
  const { data: health } = await jsonRequest(midgard + "/health", headers, fetcher, now);
  const aggregated = health?.lastAggregated?.timestamp;
  if (health?.database !== true || health.inSync !== true || !Number.isSafeInteger(aggregated) ||
      aggregated <= 0 || aggregated > now / 1000 + 60) throw providerError("indexer_unavailable");
  const latestEnd = Math.floor(Math.min(now / 1000, aggregated) / 300) * 300;
  const covered = state.coveredUntil ? Date.parse(state.coveredUntil)/1000 : latestEnd-3*300;
  const range = (from,to) => poolRange({pool,headers,fetcher,now,aggregated},from,to);
  // Include the present even while a bounded page of older missing windows catches up.
  const recentStart = latestEnd - 3*300;
  const recent = await range(recentStart, latestEnd);
  const backfillEnd = Math.min(recentStart, covered + 48*300);
  const older = covered < recentStart ? await range(covered, backfillEnd) : [];
  const items = [...older, ...recent].sort((a,b)=>a.start.localeCompare(b.start));
  let cursor = covered;
  for (const item of items) if (Date.parse(item.start)/1000 === cursor) cursor = Date.parse(item.end)/1000;
  if (!recent.length) throw providerError("missing_closed_windows");
  return { items, observed: new Date(now).toISOString(), coveredUntil: new Date(cursor*1000).toISOString(),
    gap: cursor < latestEnd || now / 1000 - latestEnd >= 900 || !recent.some(item => Date.parse(item.end)/1000 === latestEnd) };
}
