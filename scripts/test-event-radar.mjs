import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { sendTestNotice } from "./event-radar-delivery.mjs";
import { runEventCycle } from "./event-radar-cycle.mjs";
import { validateInterpretation } from "./event-radar-analysis.mjs";
import { quarterEarnings,largeSwaps,readLicensedTokenIdentity,collectBitcoinConfirmations,collectTokenActions } from "./event-radar-reference.mjs";
import { normalizeRelease, collectReleases, combinePoolWindows, collectPool } from "./event-radar-sources.mjs";

const now = Date.UTC(2026, 10, 25, 12, 0, 30);
const start = Math.floor(now / 300000) * 300 - 300;
const tag = "v31.3";
const release = {draft:false, prerelease:false, tag_name:tag, id:99, html_url:"https://github.com/bitcoin/bitcoin/releases/tag/" + tag,
  url:"https://api.github.com/repos/bitcoin/bitcoin/releases/99", published_at:"2026-11-01T00:00:00Z", updated_at:"2026-11-01T00:01:00Z"};
const item = normalizeRelease(release, now);
assert.equal(item.tag, tag);
for (const bad of [{draft:true}, {prerelease:true}, {tag_name:"v32.0rc2"}]) assert.equal(normalizeRelease({...release,...bad},now),null);
assert.throws(()=>normalizeRelease({...release,html_url:"https://example.org/BTC"},now));
assert.throws(()=>normalizeRelease({...release,updated_at:"2099-01-01"},now));
const json = (data, headers = {}) => Response.json(data, {headers});
const partial = await collectReleases({page:3},now,async url => {
  if (url.endsWith("page=3")) return new Response(null,{status:429,headers:{"retry-after":"600"}});
  if (url.endsWith("page=1")) return json([release],{link:'<next>; rel="next"', etag:'"v1"'});
  return json({id:1181927,full_name:"bitcoin/bitcoin"});
});
assert.equal(partial.items.length,1); assert.equal(partial.page,3); assert.equal(partial.gap,true);
assert.equal(Date.parse(partial.retryAt),now+600000);
const depth = {startTime:String(start),endTime:String(start+300),assetPrice:"102.12345678"};
const swaps = {startTime:depth.startTime,endTime:depth.endTime,toAssetVolume:"0",toRuneVolume:"120000001",synthMintVolume:"9999999"};
const windows = (d,s) => combinePoolWindows({intervals:[d]},{intervals:[s]},now);
assert.equal(windows(depth,swaps)[0].volume,"1.20000001");
assert.equal(windows(depth,{...swaps,toRuneVolume:"0"})[0].volume,"0.00000000");
assert.deepEqual(windows(depth,{...swaps,toRuneVolume:undefined}),[]);
assert.deepEqual(windows(depth,{...swaps,endTime:String(start+299)}),[]);
assert.deepEqual(windows({...depth,assetPrice:"0"},swaps),[]);
await assert.rejects(collectPool({},now,async () => json({database:true,inSync:false})),/indexer_unavailable/);
const gapped = await collectPool({coveredUntil:new Date((start-300)*1000).toISOString()},now,async url => {
  if (url.endsWith("health")) return json({database:true,inSync:true,lastAggregated:{timestamp:start+300}});
  return json({intervals:[url.includes("depths") ? depth : swaps]});
});
assert.equal(gapped.items.length,1); assert.equal(gapped.gap,true);
assert.equal(Date.parse(gapped.coveredUntil),(start-300)*1000);
console.log("Official release identity, partial page/retry, indexer finality, pool units, explicit zero, missing windows passed");

const db = await PGlite.create();
const a=randomUUID(), b=randomUUID();
const value = async (sql,params=[]) => (await db.query(sql,params)).rows[0]?.v;
const write = (id,asset,enabled,limit) => value("select public.set_event_watch_asset($1,$2,$3,$4) v",[id,asset,enabled,limit]);
const store = (record,when) => value("select public.store_event_radar_release($1::jsonb,$2) v",[JSON.stringify(record),when]);
const feed = details => value("select public.read_event_radar_feed('btc',3,null,$1) v",[details]);
const claim = source => value("select public.claim_event_radar_source($1) v",[source]);
const finish = (source,lease,result) => value("select public.finish_event_radar_source($1,$2,$3::jsonb) v",[source,lease,JSON.stringify(result)]);
try {
  await db.exec(`
    create schema auth; create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public, auth to anon, authenticated, service_role;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table auth.users(id uuid primary key,raw_app_meta_data jsonb);
    create table public.subscriptions(user_id uuid, plan text, market_scope text, status text, revoked_at timestamptz,current_period_end timestamptz);
    create table public.account_deletion_requests(user_id uuid, status text);
    create table public.push_tokens(id uuid primary key,user_id uuid,token text,platform text,provider text,enabled boolean,markets text[],last_registered_at timestamptz default now());
    create table public.news_alert_budgets(user_id uuid, market text, budget_date date,ordinary_count int default 0,critical_count int default 0,last_ordinary_claimed_at timestamptz,updated_at timestamptz,primary key(user_id,market,budget_date));
    create table public.test_pro_accounts(user_id uuid primary key);
    create function public.exchange_user_has_coin_pro(p_user_id uuid) returns boolean language sql as $$ select exists(select 1 from public.test_pro_accounts where user_id=p_user_id) $$;
    grant select on public.account_deletion_requests to authenticated,service_role;
  `);
  for (const name of ["20261129010000_event_watchlist","20261129011000_event_radar_sources","20261129012000_event_radar_notices"]) {
    const sql = await readFile(new URL("../supabase/migrations/"+name+".sql", import.meta.url),"utf8");
    await db.exec(sql);
    const canonical = await readFile(new URL("../supabase/schema.sql", import.meta.url),"utf8");
    assert.ok(canonical.replaceAll("\r","").includes(sql.trim().replaceAll("\r","")));
  }
  await db.query("insert into auth.users values ($1),($2)",[a,b]);
  await db.exec("insert into public.event_radar_assets values ('test', true)");
  assert.equal(await write(a,"btc",true,1),"ok");
  assert.equal(await write(a,"btc",true,1),"ok");
  assert.equal(await write(a,"test",true,1),"limit");
  assert.equal(await write(b,"unknown",true,1),"unsupported");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[b]);
  await db.exec("set role authenticated");
  assert.equal(await value("select count(*)::int v from public.event_watchlist"),0);
  await assert.rejects(write(a,"btc",false,5),/permission denied/);
  await assert.rejects(db.exec("delete from public.event_watchlist"),/permission denied/);
  await assert.rejects(feed(true),/permission denied/);
  await db.exec("reset role; set role anon");
  await assert.rejects(db.exec("select * from public.event_watchlist"),/permission denied/);
  await db.exec("reset role");
  await db.query("insert into public.account_deletion_requests values ($1,'pending')",[a]);
  assert.equal(await write(a,"test",true,5),"deletion_pending");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[a]); await db.exec("set role authenticated");
  assert.equal(await value("select count(*)::int v from public.event_watchlist"),0); await db.exec("reset role");
  await db.query("select public.purge_account_application_data($1)",[a]);
  assert.equal(await value("select count(*)::int v from public.event_watchlist"),0);
  const detected=new Date(now).toISOString();
  const state = await claim("bitcoin_core");
  assert.equal(await claim("bitcoin_core"),null);
  assert.equal(await finish("bitcoin_core",randomUUID(),{items:[]}),false);
  await assert.rejects(finish("bitcoin_core",state.lease,{items:[item,{...item,tag:"invalid"}],observed:detected,page:5}),/invalid_release_metadata/);
  assert.equal(await value("select count(*)::int v from public.event_radar_releases"),0);
  assert.equal(await finish("bitcoin_core",state.lease,{items:[item],observed:detected,page:3}),true);
  const original=(await feed(false)).releases[0];
  assert.equal(Date.parse(original.firstSeenAt),now);
  assert.equal(Date.parse(original.publishedAt),Date.parse(release.published_at));
  assert.equal(await store(item,detected),"unchanged");
  const corrected={...item, tag:"v31.4",url:item.url.replace("31.3","31.4")};
  assert.equal(await store(corrected,detected),"conflict");
  corrected.updated=new Date(now+1000).toISOString();
  assert.equal(await store(corrected,corrected.updated),"tag_changed");
  assert.equal(await store(item,corrected.updated),"unchanged");
  const edited={...corrected,published:"2026-11-02T00:00:00Z",updated:new Date(now+2000).toISOString()};
  assert.equal(await store(edited,edited.updated),"metadata");
  assert.equal((await feed(false)).releases[0].history.length,0);
  const latest=(await feed(true)).releases[0];
  assert.equal(latest.id,original.id); assert.equal(latest.history.length,3);
  assert.notEqual(latest.history[0].publishedAt,latest.history[1].publishedAt);
  for(const row of gapped.items) {
    await db.query("select public.store_event_radar_window($1::jsonb)",[JSON.stringify(row)]);
    await db.query("select public.store_event_radar_window($1::jsonb)",[JSON.stringify(row)]);
  }
  assert.equal(await value("select count(*)::int v from public.event_radar_pool_windows"),1);
  assert.equal((await feed(true)).window.changePercent,null);
  await db.exec("update public.event_radar_assets set enabled=false where id='btc'");
  assert.equal((await feed(false)).releases.length,0); assert.equal((await feed(true)).window,null);
  console.log("Migration parity, A/B RLS, consent removal, tier cap, lease replay/rollback, immutable revisions and disabled assets passed");
  await db.exec("update public.event_radar_assets set enabled=true where id='btc'");
  const device=randomUUID(), foreignDevice=randomUUID();
  await db.query("insert into public.push_tokens (id,user_id,token,platform,provider,enabled,markets) values ($1,$2,'qa-device','android','fcm',true,'{crypto}'),($3,$4,'other-qa','android','fcm',true,'{crypto}')",[device,b,foreignDevice,a]);
  assert.equal(await write(b,"btc",true,1),"ok");
  const pref=(rev,min="normal",from=null,to=null)=>value("select public.set_event_radar_preferences($1,'btc',true,true,$2,$3,$4,$5) v",[b,min,from,to,rev]);
  const pick=(id=device,replay=null)=>value("select public.claim_event_radar_notice($1,$2,$3) v",[b,id,replay]);
  assert.equal(await pref(0),"forbidden");
  await db.query("insert into public.test_pro_accounts values ($1)",[b]);
  assert.equal(await pref(0),"ok"); assert.equal(await pref(0),"conflict");
  assert.equal(await pick(),null); // Historical first observations cannot notify.
  assert.equal(await pick(foreignDevice,original.id),null);
  assert.equal(await pref(1,"high"),"ok"); assert.equal(await pick(device,original.id),null);
  const h=await value("select extract(hour from now() at time zone 'Asia/Seoul')::int v");
  assert.equal(await pref(2,"normal",h,(h+1)%24),"ok"); assert.equal(await pick(device,original.id),null);
  assert.equal(await pref(3),"ok");
  await db.exec("delete from public.event_radar_pool_windows");
  const current=await value("select clock_timestamp() v");
  const fresh={...item,externalId:"100",published:current,updated:current,live:true};
  await store(fresh,current);
  const notice=await pick();
  assert.ok(notice?.id,"fresh subscribed fact without market data");
  const prepare=()=>value("select public.prepare_event_radar_send($1,$2,$3) v",[notice.id,b,device]);
  assert.equal(await prepare(),"qa-device");
  assert.equal(await value("select public.defer_event_radar_notice($1,300) v",[notice.id]),true);
  assert.equal(await pick(),null);
  await db.query("update public.event_radar_notices set retry_at=now() where id=$1",[notice.id]);
  assert.equal((await pick()).id,notice.id); assert.equal(await prepare(),"qa-device");
  await db.query("update public.push_tokens set user_id=$1 where id=$2",[a,device]);
  assert.equal(await prepare(),null);
  await db.query("update public.push_tokens set user_id=$1 where id=$2",[b,device]);
  assert.equal(await pick(),null);
  const ack=(owner,secret,kind)=>value("select public.ack_event_radar_notice($1,$2,$3,$4) v",[owner,notice.id,secret,kind]);
  assert.equal(await ack(a,notice.receipt,"opened"),false);
  assert.equal(await ack(b,randomUUID(),"received"),false);
  assert.equal(await value("select public.finish_event_radar_notice($1,'accepted','projects/test/messages/abc',null) v",[notice.id]),true);
  assert.equal(await value("select received_at is null and opened_at is null v from public.event_radar_notices where id=$1",[notice.id]),true);
  assert.equal(await ack(b,notice.receipt,"opened"),true);
  assert.equal(await value("select received_at is null and opened_at is not null v from public.event_radar_notices where id=$1",[notice.id]),true);
  assert.equal(await ack(b,notice.receipt,"received"),true);
  await db.exec("set role authenticated");
  await assert.rejects(pick(),/permission denied/);
  await assert.rejects(db.exec("select * from public.event_radar_notices"),/permission denied/);
  await db.exec("reset role");
  await db.query("insert into public.account_deletion_requests values ($1,'pending')",[b]);
  assert.equal(await ack(b,notice.receipt,"opened"),false);
  assert.equal(await pick(device,original.id),null);
  await db.query("select public.purge_account_application_data($1)",[b]);
  assert.equal(await value("select count(*)::int v from public.event_radar_notices"),0);
  console.log("Pro opt-in, blocked installation, quiet hours, historical suppression, fact-first claim, replay protection and private ACK passed");
  await db.exec("alter table public.news_alert_budgets add column if not exists last_critical_claimed_at timestamptz");
  let previousMigration=-1;
  for (const name of ["20261129090000_event_radar_official","20261129110000_event_radar_followups","20261129111500_event_radar_receipt_clock","20261129112500_event_radar_incident_metadata","20261129222000_event_stock_watch","20261129230000_event_universe","20261129235000_event_price_factors","20261130010000_event_bithumb_notices","20261130022000_event_exchange_listings","20261130023000_event_device_binding","20261130030000_event_price_weeks","20261130031500_event_sec_quarters","20261130033000_event_equity_weeks","20261130034500_event_source_cooldown","20261130040000_binance_listing_followup","20261130043000_event_stock_delivery","20261130044500_event_sec_amendments","20261130050000_event_sec_ownership","20261130051500_event_upbit_directory","20261130053000_event_binance_directory","20261130054500_event_foundation_supply","20261130060000_event_chart_markers","20261130061500_event_sec_current_filings","20261130064500_event_equity_daily","20261130071500_event_arb_vesting_releases","20261130080000_event_announced_pairs","20261130081500_event_factor_card_history"]) {
    const sql=await readFile(new URL("../supabase/migrations/"+name+".sql",import.meta.url),"utf8");
    await db.exec(sql);
    const schema=await readFile(new URL("../supabase/schema.sql",import.meta.url),"utf8");
    const index=schema.replaceAll("\r","").indexOf(sql.trim().replaceAll("\r",""));
    assert.ok(index>previousMigration,name+" must appear in dependency order in schema.sql");
    previousMigration=index;
  }
  // The same ticker belongs to independent instruments. An old listing remains identifiable after removal.
  {
    const rows=[{symbol:"META",name:"메타디움",alias:"Metadium",quotes:["KRW"]},{symbol:"BTC",name:"비트코인",alias:"Bitcoin",quotes:["KRW"]}];
    const sync=async entries=>{
      await db.query("update public.event_radar_source_state set next_attempt_at=null where id='upbit_directory'");
      const lock=await claim("upbit_directory");
      assert.ok(lock?.lease);
      return finish("upbit_directory",lock.lease,{items:entries,observed:new Date().toISOString(),directoryComplete:true});
    };
    await sync(rows);await sync(rows);
    const directory=()=>value("select public.read_upbit_notice_directory() v");
    assert.equal((await directory()).find(r=>r.symbol==="META").asset_id,"upbit-meta");
    assert.equal((await directory()).find(r=>r.symbol==="BTC").asset_id,"btc");
    assert.equal(await value("select market_scope v from public.event_radar_assets where id='meta'"),"stocks");
    assert.equal(await value("select market_scope v from public.event_radar_assets where id='upbit-meta'"),"crypto");
    await sync(rows.slice(1));assert.equal((await directory()).find(r=>r.symbol==="META").listed,false);
    await sync([{...rows[0],name:"제2의 토큰"},rows[1]]);
    const clash=(await directory()).find(r=>r.symbol==="META");
    assert.equal(clash.conflict,true);assert.equal(clash.name,"메타디움");
    await db.exec("set role anon");await assert.rejects(db.query("select public.read_upbit_notice_directory()"),/permission denied/);
    await db.exec("reset role");
  }
  // Sources that share a provider quota honor its cooldown across worker cycles.
  for (const [paused,other] of [["earnings_msft","filings_aapl"],["filings_aapl","earnings_msft"],["ownership_msft","filings_aapl"],["earnings_msft","ownership_msft"],["baby_unlocks","geth_releases"],["geth_citations","tia_unlocks"],["sec_current_6k","filings_stock-stx"],["ownership_aapl","sec_current_10q"]]) {
    const active=await claim(paused);
    assert.ok(active?.lease);
    await finish(paused,active.lease,{error:"http_429",retryAt:new Date(Date.now()+600000).toISOString()});
    assert.equal(await claim(other),null);
    await db.query("delete from public.event_radar_source_state where id=$1",[paused]);
  }

  // The free daily provider has a single shared clock and immutable first acquisition on unchanged days.
  {
    const source="filings_stock-stx",asset="stock-stx";
    const take=()=>value("select public.claim_event_equity_daily($1) v",[[source]]);
    const put=(lease,data)=>value("select public.finish_event_equity_daily($1,$2,$3) v",[asset,lease,JSON.stringify(data)]);
    const unlock=()=>db.query("update public.event_equity_daily_state set last_attempt=now()-interval '1 day',next_attempt=now()-interval '1 second' where asset_id=$1",[asset]);
    const job=await take();assert.equal(job.cik,"0001137789");assert.equal(await take(),null);
    const data={instrument:11008,through:"2025-01-09T21:00:00Z",days:[{day:"2025-01-06",close:100},{day:"2025-01-07",close:101},{day:"2025-01-09",close:103}]};
    assert.equal(await put(randomUUID(),data),false);assert.equal(await put(job.lease,data),true);
    const observation=()=>value("select observed_at::text v from public.event_equity_daily_closes where asset_id=$1 and trade_day='2025-01-06'",[asset]);
    const first=await observation();await unlock();const next=await take();
    await assert.rejects(put(next.lease,{...data,days:[{day:"2025-01-07",close:0}]}),/invalid_daily_close/);
    assert.equal(await put(next.lease,{...data,days:[data.days[0],{day:"2025-01-09",close:102}]}),true);
    assert.equal(await observation(),first);
    assert.equal(await value("select available v from public.event_equity_daily_closes where asset_id=$1 and trade_day='2025-01-07'",[asset]),false);
    await unlock();assert.equal(await put((await take()).lease,{...data,instrument:42}),false);
    assert.equal(await value("select error_code v from public.event_equity_daily_state where asset_id=$1",[asset]),"identity_mismatch");
    await unlock();assert.equal(await put((await take()).lease,{error:"http_429"}),true);
    await db.query("update public.event_equity_daily_state set last_attempt=now()-interval '1 hour' where asset_id=$1",[asset]);
    assert.equal(await value("select public.claim_event_equity_daily(array['filings_msft']) v"),null);
    for(const role of ["anon","authenticated"]) {
      await db.exec("set role "+role);await assert.rejects(take(),/permission denied/);
      await assert.rejects(db.query("select * from public.event_equity_daily_closes"),/permission denied/);await db.exec("reset role");
    }
  }

  // An Atom record reprioritizes the issuer's primary source; metadata alone cannot send a filing alert.
  {
    const index="sec_current_8k",asset="stock-stx",source="filings_"+asset,cik="0001137789",id="0001234567-26-000019";
    const stamp=new Date(Date.now()-1000).toISOString(),url="https://www.sec.gov/Archives/edgar/data/1137789/"+id.replaceAll("-","")+"/";
    const hint={cik,accession:id,form:"8-K",url:url+id+"-index.htm",at:stamp};
    const collect=async(name,items,rest={})=>{
      await db.query("update public.event_radar_source_state set next_attempt_at=null where id=$1",[name]);
      const lock=await claim(name);assert.ok(lock?.lease);
      return finish(name,lock.lease,{items,observed:new Date().toISOString(),...rest});
    };
    const due=async()=>value("select public.due_event_sec_sources(array['filings_stock-coin',$1,'earnings_stock-coin'],1) v",[source]);
    assert.equal(await collect(index,[hint]),true);
    assert.deepEqual(await due(),[source]);
    assert.equal(await value("select count(*)::int v from public.event_radar_releases where source_id=$1",[source]),0);
    assert.equal(await collect(index,[hint]),true);
    assert.equal(await value("select count(*)::int v from public.event_sec_filing_hints where source_id=$1",[source]),1);
    const primary={id,subject:"sec:"+cik,at:stamp,url:url+"verified.htm",facts:{cik,accession:id,form:"8-K",items:["3.01"]}};
    assert.equal(await collect(source,[primary]),true);
    const facts=await value("select v.facts v from public.event_radar_release_versions v join public.event_radar_releases e on e.id=v.event_id where e.source_id=$1 and e.external_id=$2",[source,id]);
    assert.equal(facts.importance,"high");
    const filingMarkers=(assetId,current,allowed)=>value("select count(*)::int v from public.related_event_chart_markers($1,$2,$3,now()-interval '1 hour',now(),3)",[assetId,current,allowed]);
    assert.equal(await filingMarkers(asset,"another",[source]),1);
    assert.equal(await filingMarkers(asset,"sec-"+asset+"-"+id,[source]),0);
    assert.equal(await filingMarkers(asset,"another",["filings_msft"]),0);
    assert.equal(await filingMarkers("stx","another",[source]),0);
    assert.equal(await value("select v.live_observation v from public.event_radar_release_versions v join public.event_radar_releases e on e.id=v.event_id where e.source_id=$1",[source]),true);
    const verification=()=>value("select verified_at>=first_seen_at as v from public.event_sec_filing_hints where source_id=$1 and accession=$2",[source,id]);
    assert.equal(await verification(),true);
    assert.equal(await value("select count(*)::int v from public.event_sec_filing_hints where source_id=$1 and verified_at is null",[source]),0);
    // A later scan cannot replace the first matched index evidence with a differently timed entry.
    const matchedAt=()=>value("select verified_at::text v from public.event_sec_filing_hints where source_id=$1 and accession=$2",[source,id]);
    const firstMatch=await matchedAt();
    await collect(index,[{...hint,at:new Date(Date.parse(stamp)-60000).toISOString()}]);
    assert.equal(await matchedAt(),firstMatch);
    await collect(index,[hint]);assert.notDeepEqual(await due(),[source]);
    assert.equal(await matchedAt(),firstMatch);
    await collect(source,[primary]);
    assert.equal(await value("select count(*)::int v from public.event_radar_releases where source_id=$1",[source]),1);
    assert.equal(await value("select count(*)::int v from public.event_radar_releases where source_id='project_stx' and external_id=$1",[id]),0);
    await db.exec("set role authenticated");await assert.rejects(due(),/permission denied/);
    await assert.rejects(db.query("select * from public.event_sec_filing_hints"),/permission denied/);
    await db.exec("reset role");
    console.log("Verified SEC index to issuer queue, historical namespace isolation, first fresh filing and private queue access passed.");
  }
  // One week, one lease and only observed trades. Stale workers cannot overwrite history.
  await db.exec("insert into public.event_spot_weeks(venue,asset,quote,week_start) values ('binance','btc','USDT','2025-01-06T00:00:00Z')");
  const week=await value("select public.claim_event_spot_week('binance') v");
  assert.ok(week.lease);
  assert.equal(await value("select public.claim_event_spot_week('binance') v"),null);
  const finishWeek=(lease,bars)=>value("select public.finish_event_spot_week($1,'2025-01-06T03:00:00Z',$2::jsonb) v",[lease,JSON.stringify(bars)]);
  const bar={start:"2025-01-06T01:00:00Z",close:92,volume:3};
  await assert.rejects(finishWeek(week.lease,[bar,bar]),/duplicate_spot_bar/);
  await assert.rejects(finishWeek(week.lease,[{...bar,start:"2025-01-06T03:00:00Z"}]),/invalid_spot_bar/);
  assert.equal(await finishWeek(week.lease,[bar]),true);
  assert.equal(await finishWeek(week.lease,[]),false);
  const stored=await value("select bars v from public.event_spot_weeks where venue='binance' and asset='btc'");
  assert.deepEqual(Object.keys(stored),[bar.start]);
  assert.ok(Date.parse(stored[bar.start].observed)>Date.parse(bar.start));
  await db.exec("set role authenticated");
  await assert.rejects(db.query("select bars from public.event_spot_weeks"),/permission denied/);
  await assert.rejects(db.query("select public.claim_event_spot_week('binance')"),/permission denied/);
  await db.exec("reset role");
  const clock=async()=>new Date(await value("select clock_timestamp() v")).toISOString();
  // Stock schedules use SEC acceptance time, the stock entitlement, and the global news budget.
  {
    const holder=randomUUID(),coinHolder=randomUUID(),device=randomUUID(),coinDevice=randomUUID();
    await db.query("insert into auth.users(id) values ($1),($2)",[holder,coinHolder]);
    await db.query("insert into public.subscriptions(user_id,plan,market_scope,status,current_period_end) values ($1,'stocks_monthly','stocks','active',now()+interval '1 day')",[holder]);
    await db.query("insert into public.test_pro_accounts values ($1)",[coinHolder]);
    for (const owner of [holder,coinHolder]) assert.equal(await write(owner,"msft",true,1),"ok");
    const prefs=(owner,rev=0,quiet=null,end=null)=>value("select public.set_event_filing_preferences($1,'msft',true,true,true,'normal',$2,$3,$4) v",[owner,quiet,end,rev]);
    assert.equal(await prefs(coinHolder),"forbidden");
    assert.equal(await prefs(holder),"ok");assert.equal(await prefs(holder),"conflict");
    const addFiling=async(id,at,form="10-Q",items=[],series={})=>{
      const facts={cik:"0000789019",accession:id,form,items,...series};
      const url="https://www.sec.gov/Archives/edgar/data/789019/"+id.replaceAll("-","")+"/report.htm";
      await db.query("insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts) values('filings_msft',$1,'sec:0000789019',$2,clock_timestamp(),$3,$4) on conflict do nothing",[id,at,url,JSON.stringify(facts)]);
      return value("select id v from public.event_radar_releases where source_id='filings_msft' and external_id=$1",[id]);
    };
    const deliver=()=>value("select public.deliver_event_radar_inbox(array['filings_msft'],$1) v",[holder]);
    const claimStock=t=>value("select public.claim_event_radar_notice($1,$2,null) v",[holder,t]);
    const prepare=(id,t)=>value("select public.prepare_event_radar_send($1,$2,$3) v",[id,holder,t]);
    await db.query("insert into public.event_radar_source_state(id,ok,last_success,last_attempt) values ('filings_msft',true,now()-interval '5 minutes',now()) on conflict(id) do update set last_success=excluded.last_success");
    const staleId="0001193125-25-000001";
    await addFiling(staleId,"2025-01-01T00:00:00Z");assert.equal(await deliver(),0);
    const annual="0001193125-24-000001",amend="0001193125-24-000002";
    const series={fileNumber:"001-12345",reportPeriod:"2023-12-31",periodOriginal:annual};
    await addFiling(annual,"2024-02-01T00:00:00Z","10-K",[],series);
    await addFiling(amend,"2024-03-01T00:00:00Z","10-K/A",[],series);
    const siblings=()=>db.query("select accession from public.event_filing_series('filings_msft',array[$1])",[amend]);
    assert.deepEqual((await siblings()).rows.map(r=>r.accession),[annual,amend]);
    await addFiling("0001193125-24-000003","2024-02-02T00:00:00Z","10-K",[],{fileNumber:series.fileNumber,reportPeriod:series.reportPeriod});
    assert.equal((await siblings()).rows.length,0);
    const currentHour=await value("select extract(hour from now() at time zone 'Asia/Seoul')::int v");
    assert.equal(await prefs(holder,1,currentHour,(currentHour+1)%24),"ok");
    const quietStamp=await clock();await addFiling("0001193125-26-000001",quietStamp);assert.equal(await deliver(),0);
    assert.equal(await prefs(holder,2),"ok");
    const fresh=await clock(),id="0001193125-26-000002",event=await addFiling(id,fresh,"8-K",["4.02"]);
    assert.equal(await addFiling(id,fresh,"8-K",["4.02"]),event);
    assert.equal(await deliver(),1);assert.equal(await deliver(),0);
    assert.equal(await value("select market v from public.news_alert_budgets where user_id=$1",[holder]),"global");
    await db.query("insert into public.push_tokens(id,user_id,token,platform,provider,enabled,markets) values($1,$3,'stock-token','android','fcm',true,'{stocks}'),($2,$3,'coin-token','android','fcm',true,'{crypto}')",[device,coinDevice,holder]);
    assert.equal(await claimStock(coinDevice),null);
    const targets=await db.query("select device_id from public.event_radar_dispatch_targets(array['filings_msft'],12) where owner_id=$1",[holder]);
    assert.deepEqual(targets.rows.map(x=>x.device_id),[device]);
    await db.exec(await readFile(new URL("../supabase/migrations/20261130223200_event_dispatch_sources.sql",import.meta.url),"utf8"));
    const hkMigration=await readFile(new URL("../supabase/migrations/20261201001000_event_hk_listings_bithumb_tezos.sql",import.meta.url),"utf8");
    for (let pass=0;pass<2;pass++) await db.exec(hkMigration);
    assert.equal(await value("select count(*)::int v from public.event_radar_source_catalog c cross join unnest(c.assets) asset where c.id='bithumb_notices' and asset='xtz'"),1);
    const publicClaim=sources=>value("select public.claim_published_event_notice($1,$2,$3::text[]) v",[holder,device,sources]);
    assert.equal(await publicClaim([]),null);
    assert.equal(await publicClaim(["bitcoin_core"]),null);
    assert.equal(await value("select has_function_privilege('authenticated','public.claim_published_event_notice(uuid,uuid,text[])','execute') v"),false);
    const notice=await publicClaim(["filings_msft"]);assert.equal(notice.event,event);assert.equal(notice.kind,"filing");
    assert.equal(await prepare(notice.id,coinDevice),null);
    assert.equal(await prepare(notice.id,device),"stock-token");
    const insider=(owner,enabled,revision)=>value("select public.set_event_stock_preferences($1,'msft',false,false,false,'normal',null,null,$2,$3) v",[owner,revision,enabled]);
    const formId="0000789019-26-000283";
    const formFacts={cik:"0000789019",accession:formId,form:"4",items:[],planned:true,transactions:[{date:"2025-01-13",code:"S",shares:"32.01"}]};
    const ownUrl="https://www.sec.gov/Archives/edgar/data/789019/"+formId.replaceAll("-","")+"/xslF345X06/form4.xml";
    const fileOwn=(f,link)=>db.query("insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts) values ('ownership_msft',$1,'sec:0000789019',now(),clock_timestamp(),$2,$3) on conflict do nothing",[formId,link,JSON.stringify(f)]);
    await assert.rejects(fileOwn({...formFacts,cik:"0000320193"},ownUrl),/invalid_ownership_evidence/);
    await assert.rejects(fileOwn(formFacts,ownUrl.replace("www.sec.gov","example.org")),/invalid_ownership_evidence/);
    await assert.rejects(fileOwn({...formFacts,transactions:[{date:"2025-01-13",code:"F",shares:"32"}]},ownUrl),/invalid_ownership_trade/);
    const ownDelivery=()=>value("select public.deliver_event_radar_inbox(array['ownership_msft'],$1) v",[holder]);
    await db.query("insert into public.event_radar_source_state(id,ok,last_success,last_attempt) values ('ownership_msft',true,now()-interval '2 minutes',now())");
    await fileOwn(formFacts,ownUrl); assert.equal(await ownDelivery(),0);
    assert.equal(await insider(coinHolder,true,0),"forbidden");
    assert.equal(await insider(holder,true,3),"ok"); assert.equal(await insider(holder,true,3),"conflict");
    const ownEvent=await value("select id v from public.event_radar_releases where source_id='ownership_msft' and external_id=$1",[formId]);
    const ownReplay=()=>value("select public.deliver_event_radar_inbox(array['ownership_msft'],$1,$2) v",[holder,ownEvent]);
    assert.equal(await ownReplay(),1); await fileOwn(formFacts,ownUrl); assert.equal(await ownReplay(),0);
    const ownNotice=await value("select public.claim_event_radar_notice($1,$2,$3) v",[holder,device,ownEvent]);
    assert.equal(ownNotice.asset,"msft");assert.equal(ownNotice.source,"ownership_msft");assert.equal(await prepare(ownNotice.id,device),"stock-token");
    assert.equal(await insider(holder,false,4),"ok");assert.equal(await prepare(ownNotice.id,device),null);
    // A separate stock-only owner gets a newly accepted filing with no observed market price.
    const freshHolder=randomUUID();
    await db.query("insert into auth.users(id) values($1)",[freshHolder]);
    await db.query("insert into public.subscriptions(user_id,plan,market_scope,status,current_period_end) values ($1,'stocks_monthly','stocks','active',now()+interval '1 day')",[freshHolder]);
    assert.equal(await write(freshHolder,"msft",true,1),"ok");assert.equal(await insider(freshHolder,true,0),"ok");
    const freshFormId="0000789019-26-000284";
    await db.query("insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts) values ('ownership_msft',$1,'sec:0000789019',clock_timestamp(),clock_timestamp(),$2,$3)",
      [freshFormId,ownUrl.replace(formId.replaceAll("-",""),freshFormId.replaceAll("-","")),JSON.stringify({...formFacts,accession:freshFormId})]);
    const liveOwn=()=>value("select public.deliver_event_radar_inbox(array['ownership_msft'],$1) v",[freshHolder]);
    assert.equal(await liveOwn(),1);assert.equal(await liveOwn(),0);
    await db.query("update public.subscriptions set revoked_at=now() where user_id=$1",[holder]);
    assert.equal(await prepare(notice.id,device),null);
    assert.equal(await claimStock(device),null);
    assert.equal(await value("select public.read_event_radar_inbox($1,array['filings_msft'],null) v",[coinHolder]).then(r=>r.length),0);
    console.log("SEC stock consent, cross-market denial, stale import, quiet hours, shared global budget, accession dedupe and rechecked entitlement passed.");
  }
  const actor=randomUUID();
  await db.query("insert into auth.users values ($1)",[actor]);
  await db.query("insert into public.test_pro_accounts values ($1)",[actor]);
  assert.equal(await write(actor,"nvda",true,1),"ok");
  assert.equal(await write(actor,"btc",true,1),"ok");
  assert.equal(await write(actor,"eth",true,1),"limit");
  for (const asset of ["btc","eth"]) {
    assert.equal(await write(actor,asset,true,5),"ok");
    assert.equal(await value("select public.set_event_radar_preferences_v2($1,$2,false,true,'high',null,null,0,true,true) v",[actor,asset]),"ok");
  }
  const put=(source,row)=>value("select public.store_event_radar_fact($1,$2::jsonb,clock_timestamp()) v",[source,JSON.stringify(row)]);
  const getInbox=()=>value("select public.read_event_radar_inbox($1,array['coinbase_status','geth_security']) v",[actor]);
  const distribute=()=>value("select public.deliver_event_radar_inbox(array['coinbase_status','geth_security']) v");
  const factorOwner=randomUUID();
  await db.query("insert into auth.users values ($1)",[factorOwner]);
  await db.query("insert into public.test_pro_accounts values ($1)",[factorOwner]);
  assert.equal(await write(factorOwner,"xrp",true,5),"ok");
  const pushed=()=>value("select public.deliver_event_radar_inbox(array['xrp_escrows'],$1) v",[factorOwner]);
  {
    const source="arb_vesting_releases", recipient=randomUUID(), hash="0x"+"a".repeat(64), captured=await clock();
    await db.query("insert into auth.users values ($1)",[recipient]);
    assert.equal(await write(recipient,"arb",true,5),"ok");
    const prefs=()=>value("select public.set_event_radar_preferences_v3($1,'arb',false,false,'normal',null,null,0,false,false,true) v",[recipient]);
    assert.equal(await prefs(),"forbidden");
    await db.query("insert into public.test_pro_accounts values ($1)",[recipient]);
    assert.equal(await prefs(),"ok");
    const send=()=>value("select public.deliver_event_radar_inbox(array[$1],$2) v",[source,recipient]);
    const facts={kind:"factor",importance:"normal",factor:"vesting_release",status:"executed",chainId:42161,tx:hash,height:"42",
      blockHash:"0x"+"b".repeat(64),amount:"10.000000000000000001",owner:"0x15533b77981cda0f85c4f9a485237df4285d6844",
      destination:"0x"+"c".repeat(40),tokenContract:"0x912ce59144191c1204e64559fe8253a0e49e6548",releaseIndex:1,transferIndex:2};
    const old=new Date(Date.parse(captured)-86400000).toISOString();
    const record={externalId:hash+":1",url:"https://arbiscan.io/tx/"+hash,tag:"ARB",assets:["arb"],published:old,updated:old,live:true,facts};
    const lease=await claim(source);
    assert.ok(await finish(source,lease.lease,{items:[record],etag:"arb-v1:42:"+facts.blockHash,coveredUntil:old,observed:captured}));
    assert.equal(await send(),0);
    const freshTime=await clock(),fresh={...record,externalId:hash+":3",updated:freshTime,published:freshTime,facts:{...facts,releaseIndex:3,transferIndex:4}};
    await assert.rejects(put(source,{...fresh,assets:["eth"]}),/invalid_arb_release/);
    await assert.rejects(put(source,{...fresh,facts:{...fresh.facts,tokenContract:facts.owner}}),/invalid_arb_release/);
    assert.equal(await put(source,fresh),"first");
    assert.equal(await send(),1);
    assert.equal(await put(source,fresh),"unchanged");
    await assert.rejects(put(source,{...fresh,facts:{...fresh.facts,amount:"1"}}),/conflicting_arb_release/);
    assert.equal(await send(),0);
    await db.exec("set role authenticated");
    await assert.rejects(put(source,fresh),/permission denied/);
    await db.exec("reset role");
  }
  const stamp=await clock(),object="A".repeat(64),openTx="B".repeat(64),owner="r9UUEXn3cx2seufBkDa8F86usfjWM6HiYp";
  const pending={externalId:object,tag:object,url:"https://livenet.xrpl.org/transactions/"+openTx,assets:["xrp"],published:stamp,updated:stamp,live:false,
    facts:{kind:"factor",importance:"normal",factor:"escrow",status:"scheduled",amount:"100.05",tx:openTx,objectId:object,owner,destination:owner,height:"10",effectiveAt:new Date(Date.now()+86400000).toISOString(),observationOnly:true}};
  await assert.rejects(put("xrp_escrows",{...pending,url:"https://example.test/"}),/unverified_factor/);
  await assert.rejects(put("xrp_escrows",{...pending,assets:["eth"]}),/invalid_factor/);
  const collectSnapshot=async items=>{
    await db.query("update public.event_radar_source_state set next_attempt_at=null where id='xrp_escrows'");
    const claimed=await value("select public.claim_event_radar_source('xrp_escrows') v");
    return value("select public.finish_event_radar_source('xrp_escrows',$1,$2::jsonb) v",[claimed.lease,JSON.stringify({items,observed:await clock(),snapshotComplete:true})]);
  };
  const upcoming=()=>value("select count(*)::int v from public.event_factor_cards(array['xrp_escrows'],'xrp',true,3)");
  await collectSnapshot([pending]);assert.equal(await upcoming(),1);
  assert.equal(await put("xrp_escrows",pending),"unchanged");
  await collectSnapshot([]);assert.equal(await upcoming(),0);
  assert.equal(await pushed(),0);
  assert.equal(await value("select public.set_event_radar_preferences_v3($1,'xrp',false,false,'normal',null,null,0,false,false,true) v",[factorOwner]),"ok");
  const closedAt=await clock(),closeTx="C".repeat(64);
  const closed={...pending,updated:closedAt,live:true,url:"https://livenet.xrpl.org/transactions/"+closeTx,
    facts:{...pending.facts,tx:closeTx,height:"11",status:"executed",observationOnly:false}};
  assert.equal(await put("xrp_escrows",closed),"update");assert.equal(await pushed(),1);
  assert.equal(await put("xrp_escrows",closed),"unchanged");assert.equal(await pushed(),0);
  assert.equal(await put("xrp_escrows",{...pending,updated:await clock()}),"unchanged");
  const eventKey=await value("select id v from public.event_radar_releases where source_id='xrp_escrows' and external_id=$1",[object]);
  const chainDetail=await value("select public.event_radar_feed_v2('xrp',1,$1,true,array['xrp_escrows']) v",[eventKey]);
  assert.deepEqual(chainDetail.releases[0].history.map(v=>v.facts.status),["executed","scheduled"]);
  await db.exec("set role authenticated");
  await assert.rejects(upcoming(),/permission denied/);
  await db.exec("reset role");
  console.log("Price factor schema, schedule removal, validated execution, immutable history and opted-in delivery only once passed.");
  {
    const source="bithumb_notices";
    const noticeOwner=randomUUID();
    await db.query("insert into auth.users values ($1)",[noticeOwner]);
    for (const asset of ["cvc","rei"]) assert.equal(await write(noticeOwner,asset,true,5),"ok");
    const configure=asset=>value("select public.set_event_radar_preferences_v4($1,$2,false,false,'normal',null,null,0,false,false,false,true) v",[noticeOwner,asset]);
    assert.equal(await configure("cvc"),"forbidden");
    await db.query("insert into public.test_pro_accounts values ($1)",[noticeOwner]);
    const dispatch=()=>value("select public.deliver_event_radar_inbox(array['bithumb_notices'],$1) v",[noticeOwner]);
    const bithumbStamp=await clock();
    const notice={externalId:"123",url:"https://feed.bithumb.com/notice/123",published:bithumbStamp,updated:bithumbStamp,assets:["cvc","rei"],live:true,
      facts:{kind:"factor",factor:"exchange_notice",noticeAssets:["cvc","rei"],title:"시빅(CVC), 레이(REI) 거래유의종목 지정",noticeModifiedAt:bithumbStamp,status:"warning",importance:"high"}};
    assert.equal(await put(source,notice),"first");
    assert.equal(await dispatch(),0);
    for (const asset of notice.assets) assert.equal(await configure(asset),"ok");
    const newer=await clock(), revised={...notice,updated:newer,facts:{...notice.facts,status:"warning_lifted",title:"시빅(CVC), 레이(REI) 거래유의종목 지정 해제",noticeModifiedAt:newer}};
    assert.equal(await put(source,revised),"update");
    assert.equal(await dispatch(),1);
    assert.equal(await put(source,revised),"unchanged");assert.equal(await dispatch(),0);
    const linked=asset=>value("select id v from public.event_factor_cards(array['bithumb_notices'],$1,false,3)",[asset]);
    assert.equal(await linked("cvc"),await linked("rei"));
    const bd=await value("select public.event_radar_feed_v2('rei',1,$1,true,array['bithumb_notices']) v",[await linked("rei")]);
    assert.deepEqual(bd.releases[0].assets,["cvc","rei"]);assert.equal(bd.releases[0].history.length,2);
    const later=await clock(), cosmetic={...revised,updated:later,facts:{...revised.facts,title:revised.facts.title+" 안내",noticeModifiedAt:later}};
    assert.equal(await put(source,cosmetic),"metadata");assert.equal(await dispatch(),0);
    const calendarRevision=await db.query("select revision,change,material_change,had_correction from public.event_factor_cards_v2(array[$1],'rei',false,3)",[source]);
    assert.deepEqual(calendarRevision.rows,[{revision:3,change:"metadata",material_change:"update",had_correction:false}]);
    const unknown={...notice,externalId:"124",url:"https://feed.bithumb.com/notice/124",assets:[],facts:{...notice.facts,status:"review",noticeAssets:[]}};
    assert.equal(await put(source,unknown),"unchanged");
    assert.equal(await value("select count(*)::int v from public.event_bithumb_review"),1);
    assert.equal(await value("select count(*)::int v from public.event_radar_releases where source_id='bithumb_notices'"),1);
    await assert.rejects(put(source,{...notice,assets:["btc"],url:"https://example.test"}),/invalid_bithumb/);
    await assert.rejects(put(source,{...notice,externalId:"125",url:"https://feed.bithumb.com/notice/125",assets:["aapl"],facts:{...notice.facts,noticeAssets:["aapl"]}}),/unverified_bithumb/);
    const job=await value("select public.claim_bithumb_frame() v");
    assert.ok(["cvc","rei"].includes(job.asset));
    const closeEnd=Math.floor(Date.parse(job.published)/300000)*300000;
    const bar={start:new Date(closeEnd-300000).toISOString(),close:135.5,volume:804};
    const settle=(lease,bars)=>value("select public.finish_bithumb_frame($1,$2,$3,$4::jsonb) v",[job.id,job.asset,lease,JSON.stringify({end:new Date(closeEnd).toISOString(),bars})]);
    assert.equal(await settle(randomUUID(),[bar]),false);
    await assert.rejects(settle(job.lease,[{...bar,volume:null}]),/invalid_bithumb_candle/);
    await assert.rejects(settle(job.lease,[{...bar,start:new Date(closeEnd).toISOString()}]),/invalid_bithumb_candle/);
    assert.equal(await settle(job.lease,[bar]),true);
    assert.equal(await settle(job.lease,[bar]),false);
    const snapshot=await value("select bars v from public.event_bithumb_frames where event_id=$1 and asset_id=$2",[job.id,job.asset]);
    assert.equal(snapshot[bar.start].volume,804);assert.equal(snapshot[bar.start].close,135.5);
    await db.exec("set role authenticated");
    await assert.rejects(db.exec("select * from public.event_bithumb_frames"),/permission denied/);
    await assert.rejects(db.exec("select * from public.event_bithumb_review"),/permission denied/);
    await db.exec("reset role");
    console.log("Bithumb shared identity, multi-watch opt-in dedupe, immutable corrections, metadata-only changes, pending association and RLS passed.");
  }
  // A project schedule and its verified exchange identity share the same release and delivery.
  {
    const source="baby_unlocks",account=randomUUID(),basic=randomUUID(),alias="binance-baby";
    await db.query("insert into public.event_radar_assets(id,enabled,market_scope) values ($1,true,'crypto')",[alias]);
    await db.query("insert into public.event_binance_directory values ('BABY',$1,'1485','Babylon','2025-01-01','{USDT}',true,false,now(),now())",[alias]);
    await db.query("select public.refresh_foundation_supply_links()");
    const prefs=(id,asset)=>value("select public.set_event_radar_preferences_v5($1,$2,false,false,'normal',null,null,0,false,false,true,false,false,false) v",[id,asset]);
    for (const id of [account,basic]) await db.query("insert into auth.users values ($1)",[id]);
    await db.query("insert into public.test_pro_accounts values ($1)",[account]);
    for(const asset of ["baby",alias]) {
      assert.equal(await write(account,asset,true,5),"ok");
      assert.equal(await prefs(account,asset),"ok");
    }
    assert.equal(await write(basic,"baby",true,5),"ok");
    assert.equal(await prefs(basic,"baby"),"forbidden");
    const old="2026-06-02T12:29:33Z",fresh=await clock(),original="https://docs.babylonlabs.io/guides/overview/babylon_genesis/baby_tokenomics/";
    const item={externalId:"investors-team-advisors",assets:["baby"],url:original,tag:"BABY schedule",published:old,updated:old,live:false,
      facts:{kind:"factor",importance:"normal",factor:"foundation_unlock",documentSchedule:true,documentUpdatedAt:old,documentHash:"a".repeat(40),
        status:"plan",fromMonth:"2026-05",period:"2029-04",firstDate:"2026-05-10",parts:36,groups:{investors:"120",team:"60",advisors:"36"},allocation:"216"}};
    const deliver=()=>value("select public.deliver_event_radar_inbox(array[$1],$2,null) v",[source,account]);
    assert.equal(await put(source,item),"first");assert.equal(await deliver(),0);
    assert.equal(await put(source,{...item,updated:fresh,published:fresh,facts:{...item.facts,documentHash:"b".repeat(40),documentUpdatedAt:fresh}}),"unchanged");
    const revision={...item,updated:fresh,published:fresh,live:true,facts:{...item.facts,allocation:"228",groups:{...item.facts.groups,team:"72"},documentUpdatedAt:fresh,documentHash:"c".repeat(40)}};
    assert.equal(await put(source,revision),"correction");assert.equal(await deliver(),1);
    assert.equal(await put(source,revision),"unchanged");assert.equal(await put(source,item),"unchanged");assert.equal(await deliver(),0);
    await assert.rejects(put(source,{...revision,facts:{...revision.facts,allocation:"229"}}),/invalid_foundation_supply/);
    assert.equal(await value("select count(*)::int v from public.event_radar_release_versions v join public.event_radar_releases e on e.id=v.event_id where e.source_id=$1",[source]),2);
    await db.query("update public.event_binance_directory set conflict=true where asset_id=$1",[alias]);
    await db.query("select public.refresh_foundation_supply_links()");
    assert.deepEqual(await value("select assets v from public.event_radar_source_catalog where id=$1",[source]),["baby"]);
    assert.equal(await value("select count(*)::int v from public.event_radar_links l join public.event_radar_releases e on e.id=l.event_id where e.source_id=$1 and l.asset_id=$2",[source,alias]),0);
  }
  {
    const source="op_foundation_supply",year=new Date().getUTCFullYear()+2;
    const item=(y,at)=>({externalId:"fy-"+y,assets:["op"],url:"https://docs.google.com/spreadsheets/d/1qVMhLmmch3s6XSbiBe8hgD4ntMkPIOhc1WrhsYsQc7M/edit",
      tag:"OP fiscal estimate",published:at,updated:at,live:true,facts:{kind:"factor",importance:"normal",factor:"op_supply",status:"plan",observationOnly:true,amount:"1000",fromMonth:(y-1)+"-05",period:y+"-04"}});
    async function snapshot(years,complete) {
      await db.query("update public.event_radar_source_state set next_attempt_at=null where id=$1",[source]);
      const lock=await claim(source),at=await clock();
      return finish(source,lock.lease,{items:years.map(y=>item(y,at)),observed:at,snapshotComplete:complete});
    }
    const versions=y=>value("select jsonb_agg(jsonb_build_array(v.facts->>'status',v.live_observation) order by v.version) v from public.event_radar_releases e join public.event_radar_release_versions v on v.event_id=e.id where e.source_id=$1 and e.external_id=$2",[source,"fy-"+y]);
    assert.equal(await snapshot([year],true),true);
    assert.deepEqual(await versions(year),[["plan",false]]);
    await snapshot([],false);
    assert.deepEqual(await versions(year),[["plan",false]]);
    await snapshot([year,year+1],true);
    assert.deepEqual(await versions(year+1),[["plan",true]]);
    await snapshot([year+1],true);await snapshot([year+1],true);
    assert.deepEqual(await versions(year),[["plan",false],["unavailable",true]]);
    const cards=await db.query("select * from public.event_factor_cards(array[$1],'op',true,3)",[source]);
    assert.deepEqual(cards.rows.map(row=>row.facts.period),[(year+1)+"-04"]);
    const current=cards.rows[0].id;
    const markers=(asset,ids,hours=24,limit=3)=>db.query("select * from public.related_event_chart_markers($1,$2,$3,clock_timestamp()-interval '1 hour',clock_timestamp()+make_interval(hours=>$4),$5)",[asset,current,ids,hours,limit]);
    const neighbors=(await markers("op",[source])).rows;
    assert.equal(neighbors.length,1);assert.notEqual(neighbors[0].id,current);
    assert.equal(neighbors[0].time_basis,"detected");assert.equal(neighbors[0].title,"OP 회계연도 말 유통량 전망 · "+year+"-04");
    for(const [asset,sources,hours,limit] of [["btc",[source],24,3],["op",[],24,3],["op",[source],169,3],["op",[source],24,0]]) {
      assert.equal((await markers(asset,sources,hours,limit)).rows.length,0);
    }
    await db.exec("set role authenticated");
    await assert.rejects(markers("op",[source]),/permission denied/);
    await db.exec("reset role");
    console.log("Related chart events preserve source time precision, source rights, asset, window, view cap and service-role access.");
    console.log("Supply identity, historical silence, material changes, opt-in, alias dedupe, forecast withdrawal and calendar passed.");
  }
  // A reused venue ticker keeps its previous identity and stops generating deliveries.
  {
    const row={symbol:"META",providerId:"77",name:"Example",created:"2021-03-01T00:00:00Z",listed:true,quotes:["USDT"]};
    const unicode={...row,symbol:"牛来",providerId:"78"};
    const sync=async (entries,candidates=[])=>{
      await db.query("update public.event_radar_source_state set next_attempt_at=null where id='binance_directory'");
      const lock=await claim("binance_directory");
      assert.ok(lock?.lease);return finish("binance_directory",lock.lease,{items:entries,candidates,observed:new Date().toISOString(),directoryComplete:true});
    };
    await sync([row,unicode]);await sync([row,unicode]);
    const directory=()=>value("select public.read_binance_notice_directory() v");
    assert.equal((await directory()).find(r=>r.symbol==="牛来").asset_id,"binance-utf8-e7899be69da5");
    const account=randomUUID(),asset="binance-meta",source="binance_notices",ext="d".repeat(32);
    assert.equal(await value("select market_scope v from public.event_radar_assets where id='meta'"),"stocks");
    await db.query("insert into auth.users values ($1)",[account]);await db.query("insert into public.test_pro_accounts values ($1)",[account]);
    assert.equal(await write(account,asset,true,5),"ok");
    assert.equal(await value("select public.set_event_radar_preferences_v5($1,$2,false,false,'normal',null,null,0,false,false,false,false,false,true) v",[account,asset]),"ok");
    const stamp=await clock(),item={directoryVerified:true,externalId:ext,url:"https://www.binance.com/en/support/announcement/detail/"+ext,published:stamp,updated:stamp,live:true,assets:[asset],
      facts:{kind:"factor",factor:"exchange_notice",title:"Notice of Removal of Spot Trading Pairs",noticeModifiedAt:stamp,status:"spot_pair_removal",
        noticeAssets:[asset],importance:"high",noticeMarkets:{[asset]:["USDT"]},chartQuotes:{[asset]:"USDT"},terms:[]}};
    await assert.rejects(put(source,{...item,published:"2020-01-01T00:00:00Z"}),/unverified_binance_asset/);
    assert.equal(await put(source,item),"first");assert.equal(await put(source,item),"unchanged");
    const eligible=()=>value("select count(*)::int v from public.event_radar_eligible where user_id=$1 and source_id=$2",[account,source]);
    assert.equal(await eligible(),1);
    await assert.rejects(put(source,{...item,facts:{...item.facts,noticeProduct:"bstocks",effectiveAt:stamp}}),/unverified_binance_product/);
    await assert.rejects(put(source,{...item,facts:{...item.facts,noticeMarkets:{[asset]:["FDUSD"]},chartQuotes:{[asset]:"FDUSD"}}}),/unverified_binance_pair/);
    const basket=(await value("select assets v from public.event_radar_source_catalog where id='binance_notices'")).filter(id=>!id.startsWith("binance-")).slice(0,14).sort();
    assert.equal(basket.length,14);
    const full={...item,externalId:"5".repeat(32),url:item.url.replace(ext,"5".repeat(32)),assets:basket,
      facts:{...item.facts,noticeAssets:basket,noticeMarkets:Object.fromEntries(basket.map(id=>[id,["USDT"]])),chartQuotes:Object.fromEntries(basket.map(id=>[id,"USDT"]))}};
    assert.equal(await put(source,full),"first");assert.equal(await put(source,full),"unchanged");
    const stale={...item,directoryVerified:false,assets:[],facts:{...item.facts,status:"review"}};
    assert.equal(await put(source,stale),"unchanged");assert.equal(await eligible(),1);
    const next={symbol:"FIRSTB",providerId:"1906",name:"First（bStocks）",created:"2021-03-01T00:00:00Z"};
    const aid="binance-firstb",code="a1".repeat(16);
    await sync([row,unicode],[next]);
    assert.equal(await value("select count(*)::int v from public.event_radar_assets where id=$1",[aid]),0);
    const pre={...item,externalId:code,url:item.url.replace(ext,code),assets:[aid],plannedAssets:[{...next,id:aid}],live:false,
      facts:{...item.facts,title:"Binance Exchange Adds First (FIRSTB) bStocks Trading Pair",status:"spot_listing",importance:"normal",
        effectiveAt:new Date(Date.parse(stamp)+3600000).toISOString(),noticeProduct:"bstocks",noticeAssets:[aid],noticeMarkets:{[aid]:["USDT"]},chartQuotes:{[aid]:"USDT"}}};
    await assert.rejects(put(source,{...pre,plannedAssets:[{...next,id:aid,providerId:"99"}]}),/unverified_binance_candidate/);
    assert.equal(await put(source,pre),"first");
    assert.deepEqual((await directory()).find(r=>r.asset_id===aid).quotes,[]);
    const captured=await value("select id v from public.event_radar_releases where source_id=$1 and external_id=$2",[source,code]);
    assert.equal(await put(source,{...pre,plannedAssets:pre.plannedAssets}),"unchanged");
    const stalePre={...pre,facts:{...pre.facts,status:"review"},assets:[]};delete stalePre.plannedAssets;
    assert.equal(await put(source,stalePre),"unchanged");
    const changedCode="b1".repeat(16),other={...pre,externalId:changedCode,url:pre.url.replace(code,changedCode)};delete other.plannedAssets;
    await assert.rejects(put(source,other),/unverified_binance_pair/);
    assert.equal(await value("select count(*)::int v from public.event_radar_release_versions where event_id=$1 and live_observation",[captured]),0);
    await sync([row,unicode,{...next,listed:true,quotes:["USDT"]}]);
    const after={...pre};delete after.plannedAssets;
    assert.equal(await put(source,after),"unchanged");
    assert.equal(await value("select id v from public.event_radar_releases where source_id=$1 and external_id=$2",[source,code]),captured);
    assert.equal(await value("select count(*)::int v from public.event_radar_release_versions where event_id=$1",[captured]),1);
    assert.deepEqual((await directory()).find(r=>r.asset_id===aid).quotes,["USDT"]);
    await db.exec("set role authenticated");await assert.rejects(db.query("select * from public.event_binance_candidates"),/permission denied/);await db.exec("reset role");
    await sync([{...row,providerId:"999"}]);assert.equal((await directory()).find(r=>r.symbol==="META").conflict,true);
    assert.equal((await directory()).find(r=>r.symbol==="牛来").listed,false);
    assert.equal(await eligible(),0);await assert.rejects(put(source,item),/unverified_binance_asset/);
    await db.exec("set role authenticated");await assert.rejects(db.query("select public.read_binance_notice_directory()"),/permission denied/);
    await db.exec("reset role");
  }
  {
    const account=randomUUID(),asset="upbit-meta",source="upbit_notices",ext="955880118";
    await db.query("insert into auth.users values ($1)",[account]);
    await db.query("insert into public.test_pro_accounts values ($1)",[account]);
    assert.equal(await write(account,asset,true,5),"ok");
    assert.equal(await value("select public.set_event_radar_preferences_v5($1,$2,false,false,'normal',null,null,0,false,false,false,false,true,false) v",[account,asset]),"ok");
    const stamp=await clock(),url="https://www.upbit.com/service_center/notice?id="+ext+"&view=share";
    const item={externalId:ext,url,published:stamp,updated:stamp,live:true,assets:[asset],facts:{kind:"factor",factor:"exchange_notice",importance:"high",title:"메타디움(META) 거래지원 종료 안내",
      status:"delisting_notice",noticeModifiedAt:stamp,noticeAssets:[asset],chartQuotes:{[asset]:"KRW"},noticeMarkets:{[asset]:[]},terms:[]}};
    await assert.rejects(put(source,item),/unverified_bithumb_asset/);
    await db.query("update public.event_upbit_directory set conflict=false where asset_id=$1",[asset]);
    await assert.rejects(put(source,{...item,url:url.replace(ext,"112")}),/invalid_bithumb_notice/);
    assert.equal(await put(source,item),"first");assert.equal(await put(source,item),"unchanged");
    const eligible=()=>value("select count(*)::int v from public.event_radar_eligible where user_id=$1 and source_id=$2",[account,source]);
    assert.equal(await eligible(),1);
    await db.query("update public.event_upbit_directory set conflict=true where asset_id=$1",[asset]);
    assert.equal(await eligible(),0);
  }
  {
    const source="binance_notices",owner=randomUUID(),deviceId=randomUUID(),code="a".repeat(32);
    await db.query("insert into auth.users values ($1)",[owner]);
    await db.query("insert into public.test_pro_accounts values ($1)",[owner]);
    for (const asset of ["gas","hbar"]) assert.equal(await write(owner,asset,true,5),"ok");
    const configure=(asset,upbit,binance)=>value("select public.set_event_radar_preferences_v5($1,$2,false,false,'normal',null,null,0,false,false,false,false,$3,$4) v",[owner,asset,upbit,binance]);
    assert.equal(await configure("gas",true,false),"forbidden");
    assert.equal(await configure("gas",false,true),"ok");
    assert.equal(await configure("hbar",false,true),"ok");
    const stamp=await clock(), item={externalId:code,url:"https://www.binance.com/en/support/announcement/detail/"+code,published:stamp,updated:stamp,
      assets:["gas","hbar"],live:true,facts:{kind:"factor",factor:"exchange_notice",title:"Removal of spot pairs",status:"spot_pair_removal",importance:"high",
        noticeAssets:["gas","hbar"],noticeMarkets:{gas:["TRY"],hbar:["BNB"]},chartQuotes:{gas:"TRY",hbar:"BNB"},noticeModifiedAt:stamp}};
    assert.equal(await put(source,item),"first");
    const dispatch=()=>value("select public.deliver_event_radar_inbox(array['binance_notices'],$1) v",[owner]);
    assert.equal(await dispatch(),1);assert.equal(await put(source,item),"unchanged");assert.equal(await dispatch(),0);
    await assert.rejects(put(source,{...item,facts:{...item.facts,chartQuotes:{gas:"USDT",hbar:"BNB"}}}),/invalid_notice_markets/);
    await db.query("insert into public.push_tokens(id,user_id,token,platform,provider,enabled,markets,last_registered_at) values($1,$2,'listing-device','android','fcm',true,'{crypto}',now())",[deviceId,owner]);
    const binding=()=>value("select radar_bound_at::text v from public.push_tokens where id=$1",[deviceId]);
    const before=await binding();
    await db.query("update public.push_tokens set last_registered_at=clock_timestamp() where id=$1",[deviceId]);
    assert.equal(await binding(),before);
    await db.query("update public.push_tokens set enabled=false where id=$1",[deviceId]);
    assert.notEqual(await binding(),before);
    const parentCode="2".repeat(32),followCode="3".repeat(32);
    const parent={...item,externalId:parentCode,url:item.url.replace(code,parentCode),assets:["gas"],facts:{...item.facts,title:"Binance Will List Gas (GAS)",effectiveAt:new Date(Date.parse(stamp)+86400000).toISOString(),status:"spot_listing",noticeAssets:["gas"],noticeMarkets:{gas:["TRY"]},chartQuotes:{gas:"TRY"}}};
    const later=new Date(Date.parse(stamp)+2000).toISOString();
    const follow={externalId:followCode,relatedListing:parentCode,url:item.url.replace(code,followCode),published:later,updated:later,live:false,assets:["gas"],facts:{title:"Gas (GAS) Listing Will Be Postponed"}};
    assert.equal(await put(source,parent),"first");
    const calendar=async (upcoming,asset="gas")=>(await db.query("select id,revision,change,original,had_correction from public.event_factor_cards_v2(array[$1],$2,$3,3) where original=$4",[source,asset,upcoming,parent.url])).rows;
    const [scheduled]=await calendar(true);
    assert.equal(scheduled.revision,1);assert.equal(scheduled.change,"first");
    const expiredCode="ae".repeat(16);
    const expired={...parent,externalId:expiredCode,url:parent.url.replace(parentCode,expiredCode),
      facts:{...parent.facts,effectiveAt:new Date(Date.parse(stamp)-1000).toISOString()}};
    assert.equal(await put(source,expired),"first");
    assert.equal(await value("select count(*)::int v from public.event_factor_cards_v2(array[$1],'gas',true,50) where original=$2",[source,expired.url]),0);
    assert.equal(await value("select count(*)::int v from public.event_factor_cards_v2(array[$1],'gas',false,50) where original=$2",[source,expired.url]),1);
    assert.deepEqual(await calendar(true,"hbar"),[]);
    await assert.rejects(put(source,{...follow,assets:["hbar"]}),/listing_followup_parent_mismatch/);
    assert.equal(await put(source,follow),"update");
    assert.equal(await put(source,follow),"unchanged");assert.equal(await put(source,parent),"unchanged");
    const updates=await db.query("select v.* from public.event_radar_release_versions v join public.event_radar_releases e on e.id=v.event_id where e.external_id=$1 order by v.version",[parentCode]);
    assert.equal(updates.rows.length,2);assert.equal(updates.rows[1].source_url,parent.url);
    assert.deepEqual(await calendar(true),[]);
    assert.deepEqual(await calendar(false),[{...scheduled,revision:2,change:"update"}]);
    await db.exec("set role authenticated");await assert.rejects(calendar(true),/permission denied/);await db.exec("reset role");
    assert.equal(updates.rows[1].facts.listingFollowup.code,followCode);
    assert.equal(updates.rows[1].live_observation,false);
    console.log("Listing consent, pair validation, multi-watch dedupe and stable same-owner binding with revocation passed.");
  }
  const accession="0000123456-26-000001";
  const documentUrl="https://www.sec.gov/Archives/edgar/data/320193/000012345626000001/report.htm";
  const saveDocument=url=>db.query("insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts) values ('filings_aapl',$1,'sec:0000320193',now(),now(),$2,$3) on conflict do nothing",
    [accession,url,{accession,cik:"0000320193",form:"8-K",items:["2.02"]}]);
  await assert.rejects(saveDocument(documentUrl.replace("/320193/","/1045810/")),/invalid_issuer_evidence/);
  await saveDocument(documentUrl);
  await saveDocument(documentUrl);
  assert.equal(await value("select count(*)::int v from public.event_radar_observations where source_id='filings_aapl'"),1);
  const solTime=await clock();
  const solRelease={externalId:"100",tag:"v1.2.3",url:"https://github.com/anza-xyz/agave/releases/tag/v1.2.3",
    assets:["sol"],published:solTime,updated:solTime,live:true,facts:{kind:"release",importance:"normal"}};
  await assert.rejects(put("project_sol",{...solRelease,assets:["eth"]}),/invalid_event_evidence/);
  await assert.rejects(put("project_sol",{...solRelease,url:solRelease.url.replace("agave","other")}),/unverified_event_source/);
  const solOwner=randomUUID();
  await db.query("insert into auth.users values ($1)",[solOwner]);
  await db.query("insert into public.test_pro_accounts values ($1)",[solOwner]);
  assert.equal(await write(solOwner,"sol",true,5),"ok");
  assert.equal(await value("select public.set_event_radar_preferences_v2($1,'sol',true,false,'normal',null,null,0,false,false) v",[solOwner]),"ok");
  const releaseAt=await clock();
  assert.equal(await put("project_sol",{...solRelease,published:releaseAt,updated:releaseAt}),"first");
  assert.equal(await value("select public.deliver_event_radar_inbox(array['project_sol'],$1) v",[solOwner]),1);
  assert.equal(await value("select public.deliver_event_radar_inbox(array['project_sol'],$1) v",[solOwner]),0);
  console.log("Expanded catalog validated at storage and delivery: issuer, pinned repo, original, repeat import and one SOL inbox delivery.");
  const t=await clock(),url="https://status.coinbase.com/incidents/abcdefghijkl";
  const facts={kind:"incident",status:"identified",severity:"major",importance:"high",timeline:[{id:"abcdefghijkl",at:t,status:"identified",assets:["eth"],highAssets:["eth"]}],evidence:[url]};
  const incident={externalId:"abcdefghijkl",tag:"abcdefghijkl",url,assets:["btc","eth"],published:t,updated:t,sourceEventTime:t,live:true,facts};
  assert.equal(await put("coinbase_status",incident),"first");
  assert.equal(await put("coinbase_status",incident),"unchanged");
  assert.equal(await distribute(),1,"high incident without market observation/AI");
  assert.equal(await distribute(),0);
  const notices=await getInbox();
  assert.equal(notices.length,1);assert.equal(notices[0].asset,"eth");
  assert.equal(await value("select public.read_event_radar_inbox($1,array['coinbase_status'],$2) v",[randomUUID(),notices[0].id]),null);
  assert.ok((await value("select public.read_event_radar_inbox($1,array['coinbase_status'],$2) v",[actor,notices[0].id]))[0].readAt);
  const detail=(id)=>value("select public.event_radar_feed_v2(null,1,$1,true,array['coinbase_status','geth_security']) v",[id]);
  assert.equal((await detail(notices[0].eventId)).window,null);
  const resolvedAt=await clock();
  await db.query("update public.news_alert_budgets set ordinary_count=2 where user_id=$1",[actor]);
  assert.equal(await put("coinbase_status",{...incident,updated:resolvedAt,sourceEventTime:resolvedAt,
    facts:{...facts,status:"resolved",importance:"normal",timeline:[...facts.timeline,{id:"bcdefghijklm",at:resolvedAt,status:"resolved",assets:["eth"],highAssets:[]}]}}),"update");
  assert.equal(await distribute(),1,"an existing subscriber receives a lower-importance follow-up in the inbox");
  assert.equal(await distribute(),0);
  assert.equal(await value("select push_eligible v from public.event_radar_inbox where user_id=$1 and version=2",[actor]),false);
  assert.equal(await value("select ordinary_count+critical_count v from public.news_alert_budgets where user_id=$1",[actor]),3);
  assert.equal((await getInbox()).find(x=>x.change==="update").readAt,null);
  const selected=await value("select public.event_radar_feed_v2('eth',1,$1,true,array['coinbase_status']) v",[notices[0].eventId]);
  assert.equal(selected.selectedAsset,"eth");
  await db.exec("insert into public.event_radar_oi values ('btc',current_date,now(),123,null),('eth',current_date,now(),456,null)");
  for (const [asset,expected] of [["btc",123],["eth",456]]) {
    const view=await value("select public.event_radar_feed_v2($1,1,$2,true,array['cftc_tff','coinbase_status']) v",[asset,notices[0].eventId]);
    assert.equal(view.selectedAsset,asset); assert.equal(view.positioning.contracts,expected);
  }
  const legacyIncident={...incident,tag:"zzzzzzzzzzzz",externalId:"zzzzzzzzzzzz",url:"https://status.coinbase.com/incidents/zzzzzzzzzzzz",live:false};
  const oldFacts=structuredClone(facts);
  delete oldFacts.timeline[0].highAssets;
  assert.equal(await put("coinbase_status",{...legacyIncident,facts:oldFacts}),"first");
  assert.equal(await put("coinbase_status",legacyIncident),"metadata");
  assert.equal(await put("coinbase_status",legacyIncident),"unchanged");
  assert.equal(await put("coinbase_status",{...legacyIncident,facts:{...facts,status:"resolved"}}),"conflict");
  assert.equal(await distribute(),0);
  const historic="2005-01-01T00:00:00Z";
  const advisory={externalId:"GHSA-xxxx-yyyy-zzzz",tag:"GHSA-xxxx-yyyy-zzzz",url:"https://github.com/ethereum/go-ethereum/security/advisories/GHSA-xxxx-yyyy-zzzz",
    assets:["eth"],published:historic,updated:historic,live:true,facts:{kind:"advisory",status:"published",importance:"high",severity:"high"}};
  assert.equal(await put("geth_security",advisory),"first");assert.equal(await distribute(),0);
  const update=await clock();
  assert.equal(await put("geth_security",{...advisory,updated:update,facts:{...advisory.facts,status:"withdrawn"}}),"correction");
  const id=await value("select id v from public.event_radar_releases where external_id=$1",[advisory.externalId]);
  const advisoryDetail=(await detail(id)).releases[0];
  assert.deepEqual(advisoryDetail.history.map(v=>v.facts.status),["withdrawn","published"]);
  const basic=await value("select public.event_radar_feed_v2(null,1,$1,false,array['geth_security']) v",[id]);
  assert.deepEqual(basic.releases[0].history.map(row=>row.facts.status),["withdrawn","published"]);
  assert.throws(()=>validateInterpretation({impact:"positive",basis:"service_recovery",counter:"price_causality_unknown",probability:99},facts));
  assert.throws(()=>validateInterpretation({impact:"positive",basis:"service_recovery",counter:"price_causality_unknown"},facts));
  const olderEdit=await clock();
  const metadataAdvisory={...advisory,externalId:"GHSA-bbbb-cccc-dddd",tag:"GHSA-bbbb-cccc-dddd",
    url:"https://github.com/ethereum/go-ethereum/security/advisories/GHSA-bbbb-cccc-dddd"};
  assert.equal(await put("geth_security",metadataAdvisory),"first");
  assert.equal(await put("geth_security",{...metadataAdvisory,updated:olderEdit}),"metadata");
  const ranked=await value("select public.event_radar_feed_v2('eth',2,null,false,array['geth_security']) v");
  assert.equal(ranked.releases[0].id,id);
  assert.equal(ranked.releases[0].hadCorrection,true);
  assert.equal(Date.parse(ranked.releases[1].activityAt),Date.parse(historic));
  assert.equal(ranked.releases[1].materialChange,"first");
  assert.throws(()=>validateInterpretation({impact:"negative",basis:"service_disruption",counter:"price_causality_unknown"},{kind:"incident",status:"postmortem"}));
  assert.equal(validateInterpretation({impact:"pending",basis:"incident_review",counter:"price_causality_unknown"},{kind:"incident",status:"postmortem"}).impact,"pending");
  const subscriber=randomUUID();
  await db.query("insert into auth.users values ($1)",[subscriber]);
  await db.query("insert into public.test_pro_accounts values ($1)",[subscriber]);
  assert.equal(await write(subscriber,"eth",true,5),"ok");
  await value("select public.set_event_radar_preferences_v2($1,'eth',false,true,'high',null,null,0,true,false) v",[subscriber]);
  const advisoryAt=await clock();
  const firstNotice={...advisory,externalId:"GHSA-eeee-ffff-gggg",tag:"GHSA-eeee-ffff-gggg",
    url:"https://github.com/ethereum/go-ethereum/security/advisories/GHSA-eeee-ffff-gggg",published:advisoryAt,updated:advisoryAt};
  const deliverOne=()=>value("select public.deliver_event_radar_inbox(array['geth_security'],$1) v",[subscriber]);
  assert.equal(await put("geth_security",firstNotice),"first"); assert.equal(await deliverOne(),1);
  await db.query("update public.news_alert_budgets set ordinary_count=2 where user_id=$1",[subscriber]);
  assert.equal(await put("geth_security",{...firstNotice,updated:await clock(),facts:{...advisory.facts,status:"withdrawn",importance:"normal"}}),"correction");
  assert.equal(await deliverOne(),1);assert.equal(await deliverOne(),0);
  assert.equal(await value("select push_eligible v from public.event_radar_inbox where user_id=$1 and version=2",[subscriber]),false);
  const quarter={start:"2026-04-27",end:"2026-07-26",accn:"0001045810-26-000075",form:"10-Q",fp:"Q2",val:2.46};
  const filing={cik:1045810,filings:{recent:{accessionNumber:[quarter.accn],form:["10-Q"],reportDate:[quarter.end],primaryDocument:["a.htm"],acceptanceDateTime:["2026-08-26T13:00:00Z"]}}};
  const concept={cik:1045810,taxonomy:"us-gaap",tag:"EarningsPerShareDiluted",units:{"USD/shares":[quarter,{...quarter,start:"2026-01-26",val:4.85}]}};
  assert.equal(quarterEarnings(filing,concept)[0].facts.actual,2.46);
  assert.equal(quarterEarnings(filing,{...concept,units:{"USD/shares":[{...quarter,start:"2026-01-26"}]}}).length,0);
  assert.deepEqual(largeSwaps({actions:[{type:"swap",status:"pending"}]},Date.now(),"100000000"),[]);
  assert.deepEqual(await readLicensedTokenIdentity({},()=>{throw Error("unexpected request");}),{state:"unconnected"});
  const badFiling=structuredClone(filing);
  badFiling.filings.recent.acceptanceDateTime[0]="2099-01-01T00:00:00Z";
  assert.equal(quarterEarnings(badFiling,concept).length,0);
  const tx="b".repeat(64), block="c".repeat(64), tip="d".repeat(64);
  const swap={type:"swap",status:"success",date:String(BigInt(now)*1000000n),height:"100",in:[{coins:[{asset:"BTC.BTC",amount:"100000000"}],txID:tx,address:"1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"}]};
  assert.equal(largeSwaps({actions:[swap]},now,"100000000").length,1);
  swap.in[0].address="0x"+"a".repeat(40);
  assert.equal(largeSwaps({actions:[swap]},now,"100000000").length,0);
  const explorer=(confirmed,canonical=true)=>async url=>json(url.endsWith("/blocks")?[{id:tip,height:105}]:url.includes("/tx/")?{confirmed,block_height:100,block_hash:block}:{in_best_chain:canonical,height:url.includes(tip)?105:100});
  assert.equal((await collectBitcoinConfirmations({hashes:[tx]},now,explorer(true))).items[0].facts.confirmations,6);
  assert.equal((await collectBitcoinConfirmations({hashes:[tx]},now,explorer(false))).items[0].facts.confirmations,0);
  await assert.rejects(collectBitcoinConfirmations({hashes:[tx]},now,explorer(true,false)),/chain_changed/);
  const missing="e".repeat(64);
  const both=await collectBitcoinConfirmations({hashes:[tx,missing]},now,url=>url.includes(missing)?new Response(null,{status:404}):explorer(true)(url));
  assert.equal(both.items[0].facts.confirmations,6); assert.equal(both.items[1].facts.confirmations,null);
  const license={EVENT_RADAR_XSTOCKS_LICENSED:"enabled"};
  const identity={symbol:"NVDAx",isin:"CH1436219195",underlying:{isin:"US67066G1040"},deployments:[{network:"Ethereum",chainId:1,address:"0x"+"a".repeat(40)}]};
  await assert.rejects(readLicensedTokenIdentity(license,async()=>json({...identity,deployments:[]})),/invalid_token_identity/);
  await assert.rejects(readLicensedTokenIdentity(license,async()=>json({...identity,deployments:[{...identity.deployments[0],chainId:137}]})),/invalid_contract/);
  const row={eventId:a,version:2,xstockSymbol:"NVDAx",xstockIsin:identity.isin,caType:"CashDividend",status:"Corrected",createdTimeUtc:"2026-10-01T00:00:00Z",effectiveTimeUtc:null};
  const tokenData=await collectTokenActions({},now,async url=>json(url.includes("/assets/")?identity:{nodes:url.includes("/history")?[row,{...row,xstockIsin:"other"}]:[]}),license);
  assert.equal(tokenData.items.length,2); assert.equal(tokenData.items[0].facts.deployments[0].chainId,1);
  assert.equal(tokenData.items[1].facts.status,"Corrected"); assert.equal(tokenData.items[1].facts.effectiveAt,null);
  console.log("Current SQL, high ETH-only incident without market/AI, stale replay, issuer correction, inbox ownership, unsupported metrics and licensed adapter guards passed");
} finally { await db.close(); }

const env={EVENT_RADAR_MODE:"local",EVENT_RADAR_TEST_PUSH:"enabled",EVENT_RADAR_TEST_USER_ID:a,EVENT_RADAR_TEST_TOKEN_ID:b,
  EVENT_RADAR_TEST_FIREBASE_PROJECT_ID:"qa-radar",EVENT_RADAR_TEST_FIREBASE_ACCOUNT_JSON:JSON.stringify({project_id:"qa-radar",client_email:"fixture@example.test",private_key:"fixture"})};
let releaseMarket;
const slowMarket=new Promise(resolve=>{releaseMarket=resolve;});
let signalDispatch;
const dispatchStarted=new Promise(resolve=>{signalDispatch=resolve;});
let queued=2,dispatchPasses=0;
const run=runEventCycle({env:{EVENT_RADAR_MODE:"published",EVENT_RADAR_PUBLIC_SOURCES:"coinbase_status,cftc_tff"},
  rpc:async(name)=>name==="claim_event_radar_source"?{lease:"local-fixture"}:name==="deliver_event_radar_inbox"?queued-- >0?1:0:true,
  adapters:{coinbase_status:async()=>({items:[{}]}),cftc_tff:async()=>{await slowMarket;return {items:[]};}},
  notify:async()=>{dispatchPasses++;signalDispatch();return dispatchPasses===1?"accepted":"idle";}});
const timeout=AbortSignal.timeout(2500);
try {await Promise.race([dispatchStarted,new Promise((_,reject)=>timeout.addEventListener("abort",()=>reject(Error("dispatch waited for market"))))]);}
finally {releaseMarket();}
assert.equal((await run).delivery,"accepted");
assert.equal(dispatchPasses,2,"A later inbox insert triggers a second bounded dispatch in the same cycle");
const isolated=await runEventCycle({
  env:{EVENT_RADAR_MODE:"published",EVENT_RADAR_PUBLIC_SOURCES:"coinbase_status,filings_aapl"},
  adapters:{coinbase_status:async()=>({items:[{}]})},
  rpc:async name=>{
    if(name==="due_event_sec_sources") throw Error("schedule unavailable");
    if(name==="deliver_event_radar_inbox") return 1;
    return name==="claim_event_radar_source"?{lease:"fixture"}:true;
  },
  notify:async()=>"accepted"
});
assert.equal(isolated.ok,false);
assert.equal(isolated.delivery,"accepted");
assert.ok(isolated.sources.some(row=>row.source==="filings_aapl" && row.status==="schedule_failed"));
assert.ok(isolated.sources.some(row=>row.source==="coinbase_status" && row.status==="stored"));
const timedOut=await runEventCycle({env:{EVENT_RADAR_MODE:"published",EVENT_RADAR_PUBLIC_SOURCES:"coinbase_status"},
  adapters:{coinbase_status:async()=>{throw new DOMException("timed out","TimeoutError");}},
  rpc:async name=>name==="claim_event_radar_source"?{lease:"local-fixture"}:name==="deliver_event_radar_inbox"?0:true,
  notify:async()=>"idle"});
assert.equal(timedOut.sources[0].status,"source_timeout");
const {fcmRetrySeconds}=await import("../src/lib/server/firebaseMessaging.ts");
assert.equal(fcmRetrySeconds("120"),120);
assert.equal(fcmRetrySeconds("Tue, 01 Dec 2026 00:02:00 GMT",Date.UTC(2026,11,1)),120);
assert.equal(fcmRetrySeconds(null),60);
assert.equal(fcmRetrySeconds("invalid"),60);
const {analyzeNext}=await import("./event-radar-analysis.mjs");
const modelEnv={EVENT_RADAR_AI:"ollama",EVENT_RADAR_MODE:"local",EVENT_RADAR_AI_MODEL:"fixture"};
assert.equal(await analyzeNext(()=>assert.fail("filing was routed to release model"),["filings_aapl","ownership_aapl"],modelEnv),"idle");
await analyzeNext((name,args)=>{assert.deepEqual(args.p_sources,["coinbase_status","project_sol"]);return null;},["filings_aapl","coinbase_status","project_sol","upbit_notices"],modelEnv);
const calls=[];
const mockRpc=async(name,body)=>{
  calls.push({name,body});
  return name.startsWith("claim") ? {id:a,event:b,tag:"v31.3",change:"first",receipt:a,published:release.published_at} : name.startsWith("prepare") ? "qa" : true;
};
assert.equal(await sendTestNotice(mockRpc,{env:{}}),"disabled");
await assert.rejects(sendTestNotice(mockRpc,{env:{...env,EVENT_RADAR_TEST_FIREBASE_PROJECT_ID:"other-project"}}),/mismatch/);
assert.equal(calls.length,0);
let sends=0;
const send=async(message)=>{
  assert.match(message.title,/개발 재생/); sends++;
  if (sends===1) throw new Error("FCM authorization unavailable");
  return {name:"projects/qa-radar/messages/ok"};
};
assert.equal(await sendTestNotice(mockRpc,{env,replayEvent:b,send,wait:async()=>{}}),"accepted");
assert.equal(sends,2);
for (const [stage,action] of [["wallet_pause_notice","입출금 일시 중지 공지"],["wallet_resumption_notice","입출금 재개 공지"]]) {
  const walletRpc=(name,body)=>name.startsWith("claim")?{id:a,event:b,source:"bithumb_notices",asset:"xtz",stage,
    kind:"factor",tag:"원문",change:"first",receipt:a,published:release.published_at}:mockRpc(name,body);
  assert.equal(await sendTestNotice(walletRpc,{env,send:async message=>{
    assert.equal(message.title,"[개발] 빗썸 공식 공지 · XTZ "+action);
    assert.equal(message.data.asset,"xtz");
    return {name:"projects/qa-radar/messages/wallet"};
  }}),"accepted");
}
const firstPublished="2026-11-27T09:20:00Z";
for (const [fields,expected] of [
  [{change:"first",published:"2026-11-30T15:02:00Z"},"원문 게시 2026-12-01 00:02 KST"],
  [{change:"first",published:null},"원문 게시 시각 미확인"],
  [{change:"update",noticeModifiedAt:"2026-12-01T09:59:02+09:00"},"원문 수정 2026-12-01 09:59 KST"],
  [{change:"correction",noticeModifiedAt:"2026-11-30T16:03:00Z"},"원문 수정 2026-12-01 01:03 KST"],
  [{change:"update",noticeModifiedAt:firstPublished},"원문 수정 시각 미확인"],
  [{change:"update",noticeModifiedAt:"2026-11-26T01:01:00Z"},"원문 수정 시각 미확인"],
  [{change:"correction",noticeModifiedAt:"2026-12-01T09:59:02"},"원문 수정 시각 미확인"],
  [{change:"update"},"원문 수정 시각 미확인"],
  [{source:"binance_notices",change:"update",stage:"listing_postponed",followupPublished:"2026-12-01T00:30:00Z",
    noticeModifiedAt:"2026-12-01T01:00:00Z"},"후속 발표 2026-12-01 09:30 KST"]
]) {
  const exchangeRpc=(name,body)=>name.startsWith("claim")?{id:a,event:b,source:"bithumb_notices",asset:"xpla",
    stage:"wallet_resumption_notice",kind:"factor",receipt:a,published:firstPublished,...fields}:mockRpc(name,body);
  let payload;
  assert.equal(await sendTestNotice(exchangeRpc,{env,send:async message=>{
    payload=message;
    return {name:"projects/qa-radar/messages/clock"};
  }}),"accepted");
  assert.ok(payload.body.endsWith(" · "+expected),payload.body);
  assert.equal(payload.data.asset,"xpla");
  assert.equal(payload.data.eventId,b);
}
for (const [stage,expected] of [["warning","거래유의 지정"],["warning_extended","거래유의 지정 연장"],["warning_lifted","거래유의 지정 해제"]]) {
  const warningRpc=async(name,body)=>name.startsWith("claim")?{id:a,event:b,source:"upbit_notices",asset:"upbit-init",stage,
    markets:["BTC","USDT"],kind:"factor",tag:"원문",change:"first",receipt:a,published:release.published_at}:mockRpc(name,body);
  let payload;
  assert.equal(await sendTestNotice(warningRpc,{env,send:async message=>{payload=message;return {name:"projects/qa-radar/messages/test"};}}),"accepted");
  assert.ok(payload.title.endsWith("INIT "+expected));
  assert.ok(payload.body.includes("INIT/BTC, INIT/USDT"));
  assert.equal(payload.data.eventId,b);
  assert.equal(payload.data.asset,"upbit-init");
}
let eligible=true, sentOnce=0;
assert.equal(await sendTestNotice(async (name,body)=>name.startsWith("prepare") && !eligible ? null : mockRpc(name,body),
  {env,send:async()=>{sentOnce++;throw new Error("FCM authorization unavailable");},wait:async()=>{eligible=false;}}),"failed");
assert.equal(sentOnce,1);
assert.equal(await sendTestNotice(mockRpc,{env,send:async()=>{throw new Error("FCM REQUEST_TIMEOUT");}}),"unknown");
assert.equal(await sendTestNotice(mockRpc,{env,send:async()=>({})}),"unknown");
assert.equal(await sendTestNotice(mockRpc,{env,send:async()=>{throw Object.assign(new Error("FCM HTTP 429 QUOTA_EXCEEDED"),{httpStatus:429,retrySeconds:120});}}),"retry_pending");
assert.equal(await sendTestNotice(mockRpc,{env,send:async()=>{throw Object.assign(new Error("FCM HTTP 503 UNAVAILABLE"),{httpStatus:503,retrySeconds:95});}}),"retry_pending");
assert.equal(calls.at(-1).body.p_seconds,95);
assert.equal(await sendTestNotice(mockRpc,{env,send:async()=>{throw new Error("FCM HTTP 404 UNREGISTERED");}}),"failed");
console.log("Dedicated Firebase project guard, pre-send auth retry, accepted/failed/ambiguous transports passed (provider double)");
