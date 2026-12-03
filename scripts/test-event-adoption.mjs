import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Time-relative, isolated fixtures exercise the same weekly report used on the live schema.
const db=new PGlite();
try {
  await db.exec(`
    create table product_events(user_id text, anonymous_id_hash text,event_id serial,
      occurred_at timestamptz,traffic_class text,event_source text,event_name text,properties jsonb);
    create table event_radar_links(asset_id text,event_id text);
    create table event_radar_releases(id text,source_id text,external_id text,first_seen_at timestamptz);
    create table event_radar_release_versions(event_id text,version int,published_at timestamptz,facts jsonb);
    insert into event_radar_releases values ('one','venue','one',now()-interval '4 days'),
      ('two','filings_nvda','0001045810-26-000075',now()-interval '2 days'),
      ('late','venue','late',now()-interval '1 day'),('hidden','restricted','hidden',now()-interval '3 days');
    insert into event_radar_links values ('btc','one'),('nvda','two'),('btc','late'),('btc','hidden');
    insert into event_radar_release_versions select id,1,
      case when id='late' then now()-interval '2 years' else first_seen_at end,
      case when id='two' then '{"kind":"filing"}' else '{}' end::jsonb from event_radar_releases;
  `);
  const report=(await readFile(new URL("./event-radar-adoption.sql",import.meta.url),"utf8")).replace(":'source_ids'","'venue,filings_nvda'");
  async function log(actor,action,days,instrument=null,reference=null,revision=1,traffic="user",source="client",name="radar_activity") {
    await db.query(`insert into product_events(user_id,occurred_at,traffic_class,event_source,event_name,properties)
      values($1,now()-$2::int*interval '1 day'+interval '1 minute',$3,$4,$5,$6::jsonb)`,
      [actor,days,traffic,source,name,JSON.stringify({action,instrument,reference,revision})]);
  }
  for (const actor of ["return","browse"]) {
    await log(actor,"visit",6);await log(actor,"save",6,"btc");await log(actor,"save",6,"nvda");
    await log(actor,"detail",4,"btc","one");
  }
  await log("return","detail",2,"nvda","sec-0001045810-26-000075");
  await log("return","detail",1,"btc","one",2);
  await log("return","chart",1,"btc","one");await log("return","source",1,"btc","one");
  await log("return","pricing",3);
  await log("return","conversion",2,null,null,1,"user","server","trial_converted");
  // Old reimports may still be read, but are ineligible for the new-event return numerator.
  await log("browse","detail",1,"btc","late");
  await log("removed","save",6,"btc");await log("removed","remove",5,"btc");
  await log("removed","detail",1,"btc","one");
  await log("qa","visit",3,null,null,1,"internal");
  const [row]=(await db.query(report)).rows;
  for(const [key,expected] of Object.entries({visited:2,saved:3,watched_detail:2,opened_original:1,saw_chart:1,
    two_new_linked_events_available:2,readers_of_distinct_watched_events_on_distinct_days:2,
    returned_to_two_distinct_new_events:1,revisited_revised_actor_event_pairs:1,saw_pricing:1,verified_trial_conversions_after_pricing:1})) {
    assert.equal(Number(row[key]),expected,key);
  }
  console.log("Weekly adoption: saved interval, later SEC detail, backlog, removal, corrections, internal exclusion and verified conversion passed");
} finally {await db.close();}
