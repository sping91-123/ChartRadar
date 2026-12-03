import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { collectBithumb } from "./event-radar-bithumb.mjs";
import { runEventCycle } from "./event-radar-cycle.mjs";
import { drainPublishedNotices } from "./event-radar-delivery.mjs";
import { buildVenueTrace, fiveMinutes } from "../src/lib/eventPriceTrace.ts";

const first = "20261129010000_event_watchlist.sql";
const last = "20261203010000_event_unified_access.sql";
const migrations = new URL("../supabase/migrations/", import.meta.url);
const schema = (await readFile(new URL("../supabase/schema.sql", import.meta.url), "utf8")).replaceAll("\r", "");
const marker = "-- " + first + "\n";
assert.equal(schema.split(marker).length, 2, "expected one start of the event release in the schema");
const files = (await readdir(migrations)).filter(name => name.endsWith(".sql") && name >= first && name <= last).sort();
assert.equal(files[0], first);

// The rehearsal uses only an in-memory database and synthetic accounts.
const db = await PGlite.create({ extensions: { pgcrypto } });
const coin = "10000000-0000-4000-8000-000000000001";
const stock = "10000000-0000-4000-8000-000000000002";
const basic = "10000000-0000-4000-8000-000000000003";
const customers = [coin, stock, basic];
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const privileges = ["SELECT", "UPDATE", "USAGE"];

async function legacyRows() {
  const result = {};
  for (const table of ["auth.users", "public.profiles", "public.subscriptions", "public.push_tokens",
    "public.billing_entitlement_events", "public.journals", "public.product_events"]) {
    result[table] = await rows("select to_jsonb(r) as record from " + table + " r order by 1");
  }
  return result;
}

async function legacyFunctions() {
  return rows(`select p.oid, p.oid::regprocedure::text as signature, pg_get_functiondef(p.oid) as definition,
    p.proacl::text as acl from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' order by p.oid`);
}

async function coinAccess() {
  return (await rows("select public.exchange_user_has_coin_pro(id) as allowed from unnest($1::uuid[]) with ordinality u(id,n) order by n", [customers])).map(r => r.allowed);
}

async function eventNames() {
  const [constraint] = await rows(`select pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid='public.product_events'::regclass and conname='product_events_event_name_check'`);
  return [...constraint.definition.matchAll(/'([a-z_]+)'::text/g)].map(match => match[1]).sort();
}

const platform = `
    create schema auth;
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
    grant usage on schema auth to anon,authenticated,service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
    alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
  `;

async function publicCatalog(connection) {
  return (await connection.query(`
    select p.oid::regprocedure::text as object, pg_get_functiondef(p.oid) as definition, p.proacl::text as acl
    from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f'
    union all
    select c.relname || '.' || a.attname, format_type(a.atttypid,a.atttypmod), a.attacl::text
    from pg_class c join pg_attribute a on a.attrelid=c.oid
    where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v') and a.attnum>0 and not a.attisdropped
    union all
    select c.relname, c.relkind::text || '/' || c.relrowsecurity::text, c.relacl::text from pg_class c
    where c.relnamespace='public'::regnamespace and c.relkind in ('S','r','p','v')
    union all
    select c.relname || '/' || pc.conname, pg_get_constraintdef(pc.oid), null
    from pg_constraint pc join pg_class c on c.oid=pc.conrelid where c.relnamespace='public'::regnamespace
    order by 1,2,3
  `)).rows;
}

async function rehearsePublishedNotice() {
  const source = "bithumb_notices";
  const asset = "rei";
  const subscriber = randomUUID();
  const optedOut = randomUUID();
  const env = {
    EVENT_RADAR_MODE:"published",
    EVENT_RADAR_PUBLIC_SOURCES:source,
    EVENT_RADAR_BITHUMB_DISPLAY_RIGHTS:"enabled",
    EVENT_RADAR_PUSH:"enabled",
    EVENT_RADAR_PUSH_SOURCES:source,
    FIREBASE_PROJECT_ID:"release-rehearsal"
  };
  const value = async (sql, params) => (await rows(sql, params))[0]?.value ?? null;
  const sql = {
    claim_event_radar_source:"select public.claim_event_radar_source($1) value",
    finish_event_radar_source:"select public.finish_event_radar_source($1,$2,$3::jsonb) value",
    deliver_event_radar_inbox:"select public.deliver_event_radar_inbox($1::text[]) value",
    event_radar_dispatch_targets:"select * from public.event_radar_dispatch_targets($1::text[],$2)",
    claim_published_event_notice:"select public.claim_published_event_notice($1,$2,$3::text[]) value",
    prepare_event_radar_send:"select public.prepare_event_radar_send($1,$2,$3) value",
    finish_event_radar_notice:"select public.finish_event_radar_notice($1,$2,$3,$4) value"
  };
  const rpc = async (name, args) => {
    assert.ok(Object.hasOwn(sql,name),name);
    const params = Object.values(args).map(arg => arg && !Array.isArray(arg) && typeof arg === "object" ? JSON.stringify(arg) : arg);
    if (name === "event_radar_dispatch_targets") return rows(sql[name],params);
    return value(sql[name],params);
  };
  for (const owner of [subscriber,optedOut]) {
    await rows("insert into auth.users(id,email) values ($1,$1::uuid::text || '@example.invalid')",[owner]);
    await rows("insert into public.subscriptions(user_id,status,plan,market_scope,current_period_end) values ($1,'active','stocks_monthly','stocks',now()+interval '1 month')",[owner]);
    assert.equal(await value("select public.set_event_watch_asset($1,$2,true,10) value",[owner,asset]),"ok");
    await rows("insert into public.push_tokens(user_id,token,enabled,platform,provider,markets,radar_bound_at) values ($1,$2,true,'android','fcm','{crypto}',now())",
      [owner,owner===subscriber?"subscribed-test-device":"opt-out-test-device"]);
  }
  assert.equal(await value("select public.set_event_radar_preferences_v5($1,$2,false,true,'normal',null,null,0,false,false,false,true,false,false) value",[subscriber,asset]),"ok");
  await rows("update public.event_radar_alert_settings set changed_at=now()-interval '2 minutes' where user_id=$1 and asset_id=$2",[subscriber,asset]);
  await rows(`insert into public.event_radar_source_state(id,ok,last_attempt,last_success) values ($1,true,now()-interval '10 minutes',now()-interval '10 minutes')
    on conflict (id) do update set ok=true,last_attempt=excluded.last_attempt,last_success=excluded.last_success,next_attempt_at=null`,[source]);

  const toKst = ms => new Date(ms+9*3600000).toISOString().replace("T"," ").slice(0,19);
  const published = Date.now()-30000;
  const original = "https://feed.bithumb.com/notice/987654321";
  const notice = (pc_url, at) => ({title:"레이(REI) 거래유의종목 지정 안내",categories:["거래유의"],pc_url,published_at:toKst(at),modified_at:toKst(at)});
  const item = notice(original,published);
  const history = notice("https://feed.bithumb.com/notice/987654320",published-2*3600000);
  const messages = [];
  const cycle = () => runEventCycle({
    rpc,env,
    adapters:{[source]:state=>collectBithumb(state,Date.now(),async url=>{
      assert.equal(url,"https://api.bithumb.com/v1/notices?count=20");
      return Response.json([item,history]);
    })},
    notify:async()=>(await drainPublishedNotices(rpc,[source],{env,send:async message=>{
      messages.push(message);
      return {name:"projects/release-rehearsal/messages/test-only"};
    }})).status
  });
  const firstPass = await cycle();
  assert.equal(firstPass.ok,true,JSON.stringify(firstPass));
  assert.equal(firstPass.inbox,1);
  assert.equal(firstPass.delivery,"accepted");
  const [message] = messages;
  assert.equal(message.token,"subscribed-test-device");
  assert.match(message.title,/빗썸 공식 공지 · REI 거래유의 지정/);
  const {eventId,noticeId,receipt} = message.data;
  assert.equal(message.data.asset,asset);
  assert.equal(await value("select count(*)::int value from public.event_radar_releases where source_id=$1",[source]),2);
  assert.deepEqual(await rows("select status,replay,attempts from public.event_radar_notices where event_id=$1",[eventId]),
    [{status:"accepted",replay:false,attempts:1}]);
  assert.equal(await value("select count(*)::int value from public.event_radar_inbox where user_id=$1",[optedOut]),0);

  const ack = (owner,kind) => value("select public.ack_event_radar_callback($1,$2,$3,$4,clock_timestamp()) value",[owner,noticeId,receipt,kind]);
  assert.equal(await ack(optedOut,"opened"),false);
  assert.equal(await ack(subscriber,"received"),true);
  assert.equal(await ack(subscriber,"opened"),true);
  assert.equal(await value(`select provider_accepted_at is not null and client_received_at is not null
    and client_opened_at is not null value from public.event_radar_notices where id=$1`,[noticeId]),true);
  const detail = await value("select public.event_radar_feed_v2($1,1,$2,true,array[$3]) value",[asset,eventId,source]);
  assert.equal(detail.releases[0].id,eventId);
  assert.equal(detail.releases[0].sourceUrl,original);
  assert.equal(detail.selectedAsset,asset);
  const job = await value("select public.claim_bithumb_frame() value");
  assert.equal(job.id,eventId);
  assert.equal(job.asset,asset);
  const at = Date.parse(job.published);
  const close = Math.floor(at/fiveMinutes)*fiveMinutes;
  const bar = {start:new Date(close-fiveMinutes).toISOString(),close:25,volume:13};
  assert.equal(await value("select public.finish_bithumb_frame($1,$2,$3,$4::jsonb) value",
    [job.id,asset,job.lease,JSON.stringify({end:new Date(close).toISOString(),bars:[bar]})]),true);
  const [frame] = await rows("select bars,checked_at::text,complete,error_code,quote_asset from public.event_bithumb_frames where event_id=$1 and asset_id=$2",[eventId,asset]);
  assert.equal(frame.quote_asset,"KRW");
  const trace = buildVenueTrace(frame,Date.parse(detail.releases[0].publishedAt),Date.parse(detail.releases[0].firstSeenAt),true);
  assert.equal(trace.eventAt,at);
  assert.equal(trace.points[0].value,bar.close);
  assert.equal(trace.points[0].volume,bar.volume);

  await rows("update public.event_radar_source_state set next_attempt_at=null where id=$1",[source]);
  const repeat = await cycle();
  assert.equal(repeat.ok,true,JSON.stringify(repeat));
  assert.equal(repeat.inbox,0);
  assert.equal(messages.length,1);
  console.log("PASS published schedule rehearsal: new Bithumb event, eligible device only, no duplicate, scoped receipts and same event/price data");
}

try {
  await db.exec(platform);
  await db.exec(schema.slice(0, schema.indexOf(marker)));
  await db.query("insert into auth.users(id,email) select id, id::text || '@example.invalid' from unnest($1::uuid[]) u(id)", [customers]);
  await db.query(`insert into public.subscriptions(user_id,status,plan,market_scope,current_period_end)
    values ($1,'active','crypto_monthly','crypto',now()+interval '1 month'),
           ($2,'active','stocks_monthly','stocks',now()+interval '1 month')`, [coin, stock]);
  await db.query("insert into public.journals(user_id,title) values ($1,'rehearsal')", [basic]);
  await db.query("insert into public.push_tokens(user_id,token,enabled) values ($1,'fixture-only',true)", [coin]);
  await db.query(`insert into public.billing_entitlement_events(provider,event_id,user_id,event_type,observed_at)
    values ('manual','fixture-only',$1,'grant',now())`, [coin]);
  await db.query(`insert into public.product_events(event_id,event_name,event_source,user_id,surface,occurred_at)
    values (gen_random_uuid(),'news_source_opened','client',$1,'news',now())`, [stock]);
  const before = await legacyRows();
  const previousFunctions = await legacyFunctions();
  const previousNames = await eventNames();
  const oldSequences = await rows("select oid from pg_class where relnamespace='public'::regnamespace and relkind='S'");
  assert.deepEqual(await coinAccess(), [true, false, false]);
  const digest = createHash("sha256");
  for (const name of files) {
    const sql = (await readFile(new URL(name, migrations), "utf8")).replaceAll("\r", "");
    assert.ok(schema.includes(sql.trim()), name + " disagrees with schema.sql");
    digest.update(name + "\n" + sql.trimEnd() + "\n");
    try {
      await db.exec(sql);
    } catch (error) {
      throw new Error(name + " failed: " + error.message);
    }
  }
  // Existing installations need an explicit event notification binding.
  before["public.push_tokens"][0].record.radar_bound_at = null;
  assert.deepEqual(await legacyRows(), before, "an existing account record changed");
  assert.deepEqual(await coinAccess(), [true, false, false]);
  const stockAccess = await rows("select public.event_user_has_stock_access(id) as allowed from unnest($1::uuid[]) with ordinality u(id,n) order by n", [customers]);
  assert.deepEqual(stockAccess.map(row => row.allowed), [false, true, false]);
  assert.deepEqual(await eventNames(), [...previousNames, "radar_activity"].sort());
  const currentFunctions = new Map((await legacyFunctions()).map(fn => [fn.oid, fn]));
  for (const old of previousFunctions) {
    const current = currentFunctions.get(old.oid);
    assert.ok(current, old.signature);
    assert.equal(current.acl, old.acl, old.signature);
    const expected = old.signature === "purge_account_application_data(uuid)"
      ? old.definition.replace("'news_alert_budgets'\n", "'news_alert_budgets', 'event_radar_notices', 'event_watchlist'\n")
      : old.definition;
    assert.equal(current.definition, expected, old.signature);
  }
  const seqs = await rows(`select c.oid,c.relname from pg_class c where relnamespace='public'::regnamespace
    and relkind='S' and not (c.oid=any($1::oid[])) order by relname`, [oldSequences.map(row => row.oid)]);
  assert.ok(seqs.length > 0);
  for (const seq of seqs) {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const actual = await rows("select perm, has_sequence_privilege($1::name,$2::oid,perm) as allowed from unnest($3::text[]) p(perm)", [role, seq.oid, privileges]);
      const expected = role === "service_role" ? ["SELECT", "USAGE"] : [];
      assert.deepEqual(actual.filter(r => r.allowed).map(r => r.perm).sort(), expected, role + " / " + seq.relname);
    }
  }
  try {
    await db.exec(await readFile(new URL("./test-event-unified-access.sql",import.meta.url),"utf8"));
  } catch (error) { throw new Error("Unified event SQL test: "+error.message+" "+(error.where??"")); }
  console.log("PASS unified Pro, Basic focus selection, limits, delivery, duplicate prevention, corrections and pre-send revocation");
  assert.equal(files.at(-1), last);
  const fresh = await PGlite.create({ extensions: { pgcrypto } });
  try {
    await fresh.exec(platform);
    await fresh.exec(schema);
    const upgradedCatalog = await publicCatalog(db);
    const freshCatalog = await publicCatalog(fresh);
    assert.equal(freshCatalog.length, upgradedCatalog.length, "fresh schema object count");
    for (const [index, object] of upgradedCatalog.entries()) {
      assert.deepEqual(freshCatalog[index], object, "fresh schema differs at " + object.object);
    }
  } finally {
    await fresh.close();
  }
  try {
    await rehearsePublishedNotice();
  } catch (error) {
    throw new Error("Published notice rehearsal: "+error.message);
  }
  console.log(`PASS ${files.length} event migrations and fresh schema, ${customers.length} synthetic accounts, ${Object.keys(before).length} legacy tables, ${seqs.length} protected sequences; release SHA-256 ${digest.digest("hex")}`);
} finally {
  await db.close();
}
