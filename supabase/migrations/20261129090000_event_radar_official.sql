-- Retain prior release UUIDs and all account-owned data.
insert into public.event_radar_assets(id,enabled) values ('eth',true) on conflict do nothing;
create table public.event_radar_source_catalog (
 id text primary key, assets text[] not null, family text not null, interval_minutes integer not null check(interval_minutes>0), enabled boolean not null default true
);
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('bitcoin_core','{btc}','event',15),('geth_releases','{eth}','event',15),('bitcoin_security','{btc}','event',20),
 ('geth_security','{eth}','event',15),('coinbase_status','{btc,eth}','event',5),
 ('midgard_btc','{btc}','pool',5),('midgard_eth','{eth}','pool',5),('cftc_tff','{btc,eth}','oi',360);

alter table public.event_radar_release_versions
 add column facts jsonb not null default '{"kind":"release","importance":"normal"}',
 add column source_event_at timestamptz;
alter table public.event_radar_release_versions drop constraint event_radar_release_versions_change_kind_check;
alter table public.event_radar_release_versions add check(change_kind in ('first','metadata','tag_changed','update','correction'));
create table public.event_radar_links (
 event_id uuid not null references public.event_radar_releases(id) on delete cascade, asset_id text not null references public.event_radar_assets(id),
 primary key(event_id,asset_id)
);
insert into public.event_radar_links select id,asset_id from public.event_radar_releases;
create index event_radar_links_by_asset on public.event_radar_links(asset_id,event_id);
create table public.event_radar_oi (
 asset_id text not null references public.event_radar_assets(id), report_date date not null, observed_at timestamptz not null,
 contracts bigint not null check(contracts>=0), weekly_change bigint, primary key(asset_id,report_date,observed_at)
);
create table public.event_radar_analysis (
 event_id uuid not null, version integer not null, mode text not null check(mode in ('ready','working','failed','done')),
 lease uuid, retry_at timestamptz, attempts int not null default 0, model text, result jsonb, completed_at timestamptz,
 primary key(event_id,version), foreign key(event_id,version) references public.event_radar_release_versions on delete cascade
);
alter table public.event_radar_source_catalog enable row level security;
alter table public.event_radar_links enable row level security;
alter table public.event_radar_oi enable row level security;
alter table public.event_radar_analysis enable row level security;
revoke all on public.event_radar_source_catalog,public.event_radar_links,public.event_radar_oi,public.event_radar_analysis from public,anon,authenticated;
grant select,insert,update,delete on public.event_radar_source_catalog,public.event_radar_links,public.event_radar_oi,public.event_radar_analysis to service_role;

create table public.event_radar_source_runs (
 id bigint generated always as identity primary key, source_id text not null references public.event_radar_source_catalog,
 started_at timestamptz not null, finished_at timestamptz not null, status text not null,
 item_count int not null, gap_from timestamptz, gap_until timestamptz
);
create index event_radar_run_history on public.event_radar_source_runs(source_id,finished_at desc);
alter table public.event_radar_source_runs enable row level security;
revoke all on public.event_radar_source_runs from public,anon,authenticated;
grant select,insert on public.event_radar_source_runs to service_role;
grant usage,select on sequence public.event_radar_source_runs_id_seq to service_role;

create table public.event_radar_observations (
 id bigint generated always as identity primary key, source_id text not null references public.event_radar_source_catalog,
 external_id text not null,subject text not null,source_at timestamptz not null,observed_at timestamptz not null,
 url text not null,facts jsonb not null,unique(source_id,external_id,facts)
);
create index event_radar_observation_recent on public.event_radar_observations(source_id,source_at desc);
alter table public.event_radar_observations enable row level security;
revoke all on public.event_radar_observations from public,anon,authenticated;
grant select,insert on public.event_radar_observations to service_role;
grant usage,select on sequence public.event_radar_observations_id_seq to service_role;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values ('dydx_funding','{btc,eth}','reference',30),('sec_nvda','{}','reference',360),('midgard_actions','{btc}','reference',15);
create table public.event_radar_citations(external_id text primary key,url text not null,original_url text,first_seen_at timestamptz not null);
alter table public.event_radar_citations enable row level security;
revoke all on public.event_radar_citations from public,anon,authenticated;
grant select,insert,update on public.event_radar_citations to service_role;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values ('geth_citations','{eth}','citation',60);
create or replace function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 ext text:=p_item->>'externalId'; tag_value text:=p_item->>'tag'; link text:=p_item->>'url'; fact jsonb:=p_item->'facts';
 v_asset_ids text[]; old_assets text[]; eid uuid; prev public.event_radar_release_versions; change text;
 pub timestamptz:=(p_item->>'published')::timestamptz; upd timestamptz:=(p_item->>'updated')::timestamptz;
 fact_time timestamptz:=coalesce((p_item->>'sourceEventTime')::timestamptz,upd);
begin
 select array_agg(distinct x order by x) into v_asset_ids from jsonb_array_elements_text(p_item->'assets') x;
 if not exists(select 1 from public.event_radar_source_catalog s where s.id=p_source and s.enabled and family='event' and cardinality(v_asset_ids)>0 and v_asset_ids<@s.assets)
   or p_seen is null or fact->>'kind' is null or ext is null or length(ext)>240 or tag_value is null or length(tag_value)>180 or link is null or pub is null or upd is null or fact is null
   or coalesce(fact->>'importance','') not in ('normal','high') or greatest(upd,pub,fact_time)>p_seen+interval '5 minutes'
   then raise exception 'invalid_event_evidence'; end if;
 if not (case p_source
   when 'bitcoin_core' then ext~'^[0-9]+$' and tag_value~'^v[0-9]+(\.[0-9]+){1,3}$' and link='https://github.com/bitcoin/bitcoin/releases/tag/'||tag_value and fact->>'kind'='release'
   when 'geth_releases' then ext~'^[0-9]+$' and tag_value~'^v[0-9]+(\.[0-9]+){1,3}$' and link='https://github.com/ethereum/go-ethereum/releases/tag/'||tag_value and fact->>'kind'='release'
   when 'geth_security' then ext~'^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$' and link='https://github.com/ethereum/go-ethereum/security/advisories/'||ext and fact->>'kind'='advisory'
   when 'bitcoin_security' then ext~'^/en/[0-9]{4}/[0-9]{2}/[0-9]{2}/[A-Za-z0-9-]+/$' and link='https://bitcoincore.org'||ext and fact->>'kind'='advisory'
   when 'coinbase_status' then ext~'^[a-z0-9]{12}$' and link='https://status.coinbase.com/incidents/'||ext and fact->>'kind'='incident'
   else false end) then raise exception 'unverified_event_source'; end if;
 insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at) values(p_source,ext,v_asset_ids[1],p_seen) on conflict do nothing;
 select id into strict eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 select array_agg(asset_id order by asset_id) into old_assets from public.event_radar_links where event_id=eid;
 if prev.version is not null and upd<=prev.source_updated_at then
   if upd=prev.source_updated_at and (fact<>prev.facts or pub<>prev.published_at or tag_value<>prev.tag or v_asset_ids is distinct from old_assets) then return 'conflict'; end if;
   return 'unchanged';
 end if;
 change:=case when prev.version is null then 'first' when tag_value<>prev.tag and fact->>'kind'='release' then 'tag_changed'
   when fact->>'status'='withdrawn' and fact->>'status' is distinct from prev.facts->>'status' then 'correction'
   when fact->>'kind'='incident' and (fact->'timeline'->-1->'assets') is distinct from (prev.facts->'timeline'->-1->'assets') then 'update'
   when fact->>'kind'='incident' and fact->'timeline'->-1->'highAssets' is distinct from prev.facts->'timeline'->-1->'highAssets' then 'update'
   when (fact->>'status',fact->>'importance',v_asset_ids) is distinct from (prev.facts->>'status',prev.facts->>'importance',old_assets) then 'update' else 'metadata' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,tag_value,link,pub,upd,p_seen,change,coalesce((p_item->>'live')::boolean,false),fact,fact_time);
 delete from public.event_radar_links where event_id=eid and not(asset_id=any(v_asset_ids));
 insert into public.event_radar_links select eid,unnest(v_asset_ids) on conflict do nothing;
 return change;
end $$;

create or replace function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled) then raise exception 'unknown source'; end if;
  insert into public.event_radar_source_state as s (id,last_attempt,ok,lease_id,lease_until)
    values (p_source,now(),false,gen_random_uuid(),now()+interval '2 minutes')
  on conflict(id) do update set last_attempt=now(),lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
    where (s.lease_until is null or s.lease_until <= now()) and (s.next_attempt_at is null or s.next_attempt_at <= now())
  returning * into claimed;
  if claimed.id is null then return null; end if;
  return jsonb_build_object('lease',claimed.lease_id,'lastSuccess',claimed.last_success,'page',claimed.cursor_page,'etag',claimed.page_etag,'coveredUntil',claimed.covered_until);
end
$$;

create function public.store_event_pool_for_asset(p_asset text,p_window jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  pool_name text:=case p_asset when 'btc' then 'BTC.BTC' when 'eth' then 'ETH.ETH' end;
  latest public.event_radar_pool_windows;
  start_time timestamptz := (p_window->>'start')::timestamptz;
  price numeric := (p_window->>'price')::numeric;
  volume numeric := (p_window->>'volume')::numeric;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(pool_name || ':' || extract(epoch from start_time)::text, 723));
  select * into latest from public.event_radar_pool_windows where pool = pool_name and start_at = start_time order by observed_at desc limit 1;
  if latest.start_at is not null and latest.aggregated_until is not null and (latest.observed_at >= (p_window->>'observed')::timestamptz or (latest.rune_per_asset = price and latest.native_volume_rune = volume)) then return; end if;
  insert into public.event_radar_pool_windows (asset_id,pool,start_at,end_at,rune_per_asset,native_volume_rune,observed_at,aggregated_until)
    values (p_asset,pool_name,start_time,(p_window->>'end')::timestamptz,price,volume,(p_window->>'observed')::timestamptz,(p_window->>'aggregatedUntil')::timestamptz);
end
$$;

create or replace function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb; family_name text; poll_minutes int; prior_oi public.event_radar_oi;
  conflict_seen boolean := false; started timestamptz;
begin
  select last_attempt into started from public.event_radar_source_state where id=p_source and lease_id=p_lease and lease_until>now() for update;
  if not found then return false; end if;
  if p_result->>'error' is not null then
    insert into public.event_radar_source_runs(source_id,started_at,finished_at,status,item_count) values(p_source,started,clock_timestamp(),left(p_result->>'error',80),0);
    update public.event_radar_source_state set ok=false,error_code=left(p_result->>'error',80),
      next_attempt_at=(p_result->>'retryAt')::timestamptz,lease_id=null,lease_until=null where id=p_source;
    return true;
  end if;
  select family,interval_minutes into strict family_name,poll_minutes from public.event_radar_source_catalog where id=p_source and enabled;
  for item in select value from jsonb_array_elements(p_result->'items') loop
    if family_name='event' then
      if public.store_event_radar_fact(p_source,item,(p_result->>'observed')::timestamptz) = 'conflict' then conflict_seen := true; end if;
    elsif family_name='pool' then perform public.store_event_pool_for_asset(case p_source when 'midgard_btc' then 'btc' when 'midgard_eth' then 'eth' end,item);
    elsif family_name='citation' then
      if item->>'id' !~ '^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$' or item->>'url' is distinct from 'https://github.com/advisories/'||(item->>'id')
        or (item->>'original' is not null and item->>'original' is distinct from 'https://github.com/ethereum/go-ethereum/security/advisories/'||(item->>'id')) then raise exception 'invalid_citation'; end if;
      insert into public.event_radar_citations(external_id,url,original_url,first_seen_at) values(item->>'id',item->>'url',item->>'original',(p_result->>'observed')::timestamptz)
      on conflict(external_id) do update set original_url=excluded.original_url where public.event_radar_citations.original_url is distinct from excluded.original_url;
    elsif family_name='reference' then
      if (p_source='dydx_funding' and ((item->>'subject') not in ('btc','eth') or item->>'url' is distinct from 'https://indexer.dydx.trade/v4/historicalFunding/'||upper(item->>'subject')||'-USD?limit=2')) or (p_source='sec_nvda' and (item->>'subject'<>'sec:0001045810' or item->>'url' !~ '^https://www\.sec\.gov/Archives/edgar/data/1045810/'))
        or (p_source='midgard_actions' and (item->>'subject'<>'btc' or item->>'url' !~ '^https://mempool\.space/tx/[a-f0-9]{64}$'))
        then raise exception 'invalid_reference'; end if;
      insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts)
        values(p_source,item->>'id',item->>'subject',(item->>'at')::timestamptz,(p_result->>'observed')::timestamptz,item->>'url',item->'facts')
        on conflict(source_id,external_id,facts) do nothing;
    elsif family_name='oi' then
      select * into prior_oi from public.event_radar_oi where asset_id=item->>'asset' and report_date=(item->>'date')::date order by observed_at desc limit 1;
      if prior_oi.asset_id is null or (prior_oi.contracts,prior_oi.weekly_change) is distinct from ((item->>'contracts')::bigint,(item->>'change')::bigint) then
        insert into public.event_radar_oi values(item->>'asset',(item->>'date')::date,(p_result->>'observed')::timestamptz,(item->>'contracts')::bigint,(item->>'change')::bigint);
      end if;
    end if;
  end loop;
  insert into public.event_radar_source_runs(source_id,started_at,finished_at,status,item_count,gap_from,gap_until)
    values(p_source,started,clock_timestamp(),case when conflict_seen then 'source_conflict' when (p_result->>'gap')::boolean then 'partial' else 'stored' end,
    jsonb_array_length(coalesce(p_result->'items','[]')),(p_result->>'gapFrom')::timestamptz,(p_result->>'gapUntil')::timestamptz);
  update public.event_radar_source_state set ok=not (conflict_seen or coalesce((p_result->>'gap')::boolean,false)),last_success=now(),
    error_code=case when conflict_seen then 'source_conflict' when (p_result->>'gap')::boolean
      then case when p_source='bitcoin_core' then 'history_gap' else 'window_gap' end end,
    next_attempt_at=coalesce((p_result->>'retryAt')::timestamptz,last_attempt + make_interval(mins=>poll_minutes)),
    cursor_page=coalesce((p_result->>'page')::integer,cursor_page),
    page_etag=case when p_result ? 'etag' then p_result->>'etag' else page_etag end,
    covered_until=coalesce((p_result->>'coveredUntil')::timestamptz,covered_until),lease_id=null,lease_until=null where id=p_source;
  return true;
end
$$;

create or replace function public.event_radar_feed_v2(p_asset text,p_limit integer,p_event uuid,p_details boolean,p_sources text[])
returns jsonb language sql stable security invoker set search_path='' as $$
with released as (
 select e.id,e.first_seen_at,e.source_id,v.* from public.event_radar_releases e
 join public.event_radar_source_catalog s on s.id=e.source_id and s.enabled and s.id=any(p_sources)
 join lateral(select * from public.event_radar_release_versions where event_id=e.id order by version desc limit 1) v on true
 where (p_event is null or e.id=p_event) and exists(select 1 from public.event_radar_links l join public.event_radar_assets a on a.id=l.asset_id and a.enabled where l.event_id=e.id and (l.asset_id=p_asset or (p_event is not null and p_asset is null)))
 order by greatest(v.published_at,coalesce(v.source_event_at,v.published_at)) desc,e.id limit greatest(1,least(p_limit,50))
), selected as (select coalesce(p_asset,(select l.asset_id from released r join public.event_radar_links l on l.event_id=r.id join public.event_radar_assets a on a.id=l.asset_id and a.enabled order by l.asset_id limit 1)) asset),
windows as (
 select distinct on(w.start_at) w.* from public.event_radar_pool_windows w join selected x on x.asset=w.asset_id
 join public.event_radar_source_catalog s on s.id='midgard_'||w.asset_id and s.enabled and s.id=any(p_sources)
 where w.aggregated_until>=w.end_at order by w.start_at desc,w.observed_at desc limit 2
)
select jsonb_build_object('releases',coalesce((select jsonb_agg(jsonb_build_object(
 'id',r.id,'source',r.source_id,'tag',r.tag,'sourceUrl',r.source_url,'publishedAt',r.published_at,'firstSeenAt',r.first_seen_at,
 'activityAt',greatest(r.published_at,coalesce(r.source_event_at,r.published_at)),'sourceUpdatedAt',r.source_updated_at,'revision',r.version,'change',r.change_kind,'facts',r.facts,
 'assets',(select jsonb_agg(l.asset_id order by l.asset_id) from public.event_radar_links l join public.event_radar_assets a on a.id=l.asset_id and a.enabled where l.event_id=r.id),
 'citations',coalesce((select jsonb_agg(jsonb_build_object('url',c.url,'firstSeenAt',c.first_seen_at)) from public.event_radar_citations c
 join public.event_radar_source_catalog cat on cat.id='geth_citations' and cat.enabled and cat.id=any(p_sources)
 where r.source_id='geth_security' and c.original_url=r.source_url),'[]'::jsonb),
 'analysis',(select jsonb_build_object('state',j.mode,'result',j.result,'completedAt',j.completed_at,'model',j.model) from public.event_radar_analysis j where j.event_id=r.id and j.version=r.version),
 'history',coalesce((select jsonb_agg(jsonb_build_object('tag',h.tag,'change',h.change_kind,'detectedAt',h.detected_at,'publishedAt',h.published_at,'sourceUpdatedAt',h.source_updated_at,'facts',h.facts-'timeline') order by h.version desc)
 from public.event_radar_release_versions h where h.event_id=r.id and (p_details or h.change_kind in ('correction','tag_changed') or exists (
   select 1 from public.event_radar_release_versions k where k.event_id=h.event_id and k.version=h.version+1 and k.change_kind in ('correction','tag_changed')))),'[]'::jsonb))
 order by greatest(r.published_at,coalesce(r.source_event_at,r.published_at)) desc,r.id) from released r),'[]'::jsonb),
 'window',(select jsonb_build_object('start',w.start_at,'end',w.end_at,'fetchedAt',w.observed_at,'runePerAsset',w.rune_per_asset::text,'nativeVolumeRune',w.native_volume_rune::text,
 'changePercent',case when p_details then (select round((w.rune_per_asset/p.rune_per_asset-1)*100,6) from windows p where p.end_at=w.start_at) end) from windows w order by w.start_at desc limit 1),
 'funding',(select jsonb_build_object('ticker',o.facts->>'ticker','rate',o.facts->>'rate','height',o.facts->>'height','at',o.source_at,'observed',o.observed_at) from public.event_radar_observations o
 join selected x on x.asset=o.subject join public.event_radar_source_catalog s on s.id=o.source_id and s.enabled and s.id=any(p_sources)
 where o.source_id='dydx_funding' order by o.source_at desc,o.observed_at desc limit 1),
 'positioning',(select jsonb_build_object('date',o.report_date,'observed',o.observed_at,'contracts',o.contracts,'change',o.weekly_change) from public.event_radar_oi o
 join selected x on x.asset=o.asset_id join public.event_radar_source_catalog s on s.id='cftc_tff' and s.enabled and s.id=any(p_sources) order by o.report_date desc,o.observed_at desc limit 1),
 'sources',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'ok',coalesce(s.ok,false),'lastSuccess',s.last_success,'lastAttempt',s.last_attempt,'minutes',c.interval_minutes,'historyGap',exists(select 1 from public.event_radar_source_runs r where r.source_id=c.id and r.gap_from is not null)) order by c.id)
 from public.event_radar_source_catalog c join selected x on x.asset=any(c.assets) left join public.event_radar_source_state s on s.id=c.id where c.enabled and c.id=any(p_sources)),'[]'::jsonb))
$$;

create function public.claim_event_radar_analysis(p_sources text[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.event_radar_release_versions; job public.event_radar_analysis;
begin
 select r.* into v from public.event_radar_release_versions r join public.event_radar_releases e on e.id=r.event_id
 join public.event_radar_source_catalog s on s.id=e.source_id and s.enabled and s.id=any(p_sources)
 left join public.event_radar_analysis j on (j.event_id,j.version)=(r.event_id,r.version)
 where (j.mode is null or j.mode<>'done' and j.retry_at<=now() and j.attempts<5) and
 not exists(select 1 from public.event_radar_release_versions newer where newer.event_id=r.event_id and newer.version>r.version)
 order by r.published_at desc,r.event_id limit 1 for update of r skip locked;
 if not found then return null; end if;
 insert into public.event_radar_analysis as j(event_id,version,mode,attempts,lease,retry_at) values(v.event_id,v.version,'working',1,gen_random_uuid(),now()+interval '3 minutes')
 on conflict(event_id,version) do update set mode='working',attempts=j.attempts+1,lease=gen_random_uuid(),retry_at=now()+interval '3 minutes' returning * into job;
 return jsonb_build_object('id',v.event_id,'revision',v.version,'lease',job.lease,'url',v.source_url,'facts',v.facts-'timeline','published',v.published_at,'tag',v.tag);
end $$;
create function public.finish_event_radar_analysis(p_id uuid,p_version integer,p_lease uuid,p_model text,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_result is not null and (jsonb_typeof(p_result)<>'object' or (p_result-array['impact','basis','counter'])<>'{}'::jsonb or
 coalesce(p_result->>'impact','') not in ('positive','negative','mixed','pending') or coalesce(p_result->>'basis','') not in ('published_release','security_review','service_disruption','service_recovery','withdrawal') or
 p_result->>'counter' is distinct from 'price_causality_unknown') then raise exception 'invalid_analysis'; end if;
 update public.event_radar_analysis set mode=case when p_result is null then 'failed' else 'done' end,result=p_result,model=left(p_model,100),
 completed_at=case when p_result is not null then now() end,retry_at=now()+interval '10 minutes',lease=null
 where event_id=p_id and version=p_version and lease=p_lease and mode='working' and retry_at>now();
 return found;
end $$;
alter table public.event_radar_alert_settings add column security_advisories boolean not null default false,add column exchange_incidents boolean not null default false;
create function public.set_event_radar_preferences_v2(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if (p_security or p_incidents) and not public.exchange_user_has_coin_pro(p_owner) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision);
 if result='ok' then update public.event_radar_alert_settings set security_advisories=p_security,exchange_incidents=p_incidents where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;
create table public.event_radar_inbox(
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 event_id uuid not null, version integer not null, asset_id text not null, replay boolean not null,
 delivered_at timestamptz not null default now(),read_at timestamptz,
 unique(user_id,event_id,version,replay),foreign key(event_id,version) references public.event_radar_release_versions,
 foreign key(user_id,asset_id) references public.event_watchlist on delete cascade);
alter table public.event_radar_inbox enable row level security;
revoke all on public.event_radar_inbox from public,anon,authenticated;
grant select,insert,update on public.event_radar_inbox to service_role;
create index event_radar_inbox_owner_date on public.event_radar_inbox(user_id,delivered_at desc);
create view public.event_radar_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high')
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);
revoke all on public.event_radar_eligible from public,anon,authenticated;
grant select on public.event_radar_eligible to service_role;

create function public.deliver_event_radar_inbox(p_sources text[],p_owner uuid default null,p_replay uuid default null)
returns int language plpgsql security definer set search_path='' as $$
declare item record; inserted int:=0; budget_day date:=(now() at time zone 'Asia/Seoul')::date; critical boolean; new_id uuid;
begin
 if p_replay is not null and p_owner is null then raise exception 'replay_requires_owner'; end if;
 for item in select distinct on(q.user_id,q.event_id) q.* from public.event_radar_eligible q
 where q.source_id=any(p_sources) and (p_owner is null or q.user_id=p_owner) and
 (q.event_id=p_replay or p_replay is null and q.live_observation and q.effective_at between greatest(q.changed_at,now()-interval '1 hour') and now())
 and not exists(select 1 from public.event_radar_inbox b where b.user_id=q.user_id and b.event_id=q.event_id and b.version=q.version and b.replay=(p_replay is not null))
 and not exists(select 1 from public.news_alert_budgets b where b.user_id=q.user_id and b.market='crypto' and b.budget_date=budget_day and
 (b.ordinary_count+b.critical_count>=3 or case when q.facts->>'importance'='high' then b.critical_count>=1 else b.ordinary_count>=2 or b.last_ordinary_claimed_at>now()-interval '6 hours' end))
 order by q.user_id,q.event_id,q.asset_id limit 250
 loop
   perform pg_advisory_xact_lock(hashtextextended(item.user_id::text,719));
   if not exists(select 1 from public.event_radar_eligible q where q.user_id=item.user_id and q.event_id=item.event_id and q.version=item.version and q.changed_at=item.changed_at) then continue; end if;
   critical:=item.facts->>'importance'='high';
   insert into public.news_alert_budgets(user_id,market,budget_date) values(item.user_id,'crypto',budget_day) on conflict do nothing;
   perform 1 from public.news_alert_budgets where user_id=item.user_id and market='crypto' and budget_date=budget_day for update;
   if not exists(select 1 from public.news_alert_budgets where user_id=item.user_id and market='crypto' and budget_date=budget_day and ordinary_count+critical_count<3 and
     (critical and critical_count<1 or not critical and ordinary_count<2 and (last_ordinary_claimed_at is null or last_ordinary_claimed_at<=now()-interval '6 hours'))) then continue; end if;
   insert into public.event_radar_inbox(user_id,event_id,version,asset_id,replay) values(item.user_id,item.event_id,item.version,item.asset_id,p_replay is not null) on conflict do nothing returning id into new_id;
   if found then update public.news_alert_budgets set ordinary_count=ordinary_count+case when critical then 0 else 1 end,
     critical_count=critical_count+case when critical then 1 else 0 end,last_ordinary_claimed_at=case when critical then last_ordinary_claimed_at else now() end,
     last_critical_claimed_at=case when critical then now() else last_critical_claimed_at end,updated_at=now() where user_id=item.user_id and market='crypto' and budget_date=budget_day;
     inserted:=inserted+1; end if;
 end loop;
 return inserted;
end $$;

create function public.read_event_radar_inbox(p_owner uuid,p_sources text[],p_open uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.account_deletion_requests where user_id=p_owner and status in ('pending','processing','failed')) then return '[]'::jsonb; end if;
 if p_open is not null then update public.event_radar_inbox b set read_at=coalesce(read_at,now()) from public.event_radar_releases e
   join public.event_radar_source_catalog s on s.id=e.source_id and s.enabled and s.id=any(p_sources)
   where b.event_id=e.id and b.id=p_open and b.user_id=p_owner; if not found then return null; end if; end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x."deliveredAt" desc),'[]'::jsonb) from
 (select b.id,b.event_id as "eventId",b.asset_id as asset,b.replay,b.delivered_at as "deliveredAt",b.read_at as "readAt",e.source_id as source,r.tag,r.change_kind as change,r.facts-'timeline'-'evidence' as facts
 from public.event_radar_inbox b join public.event_radar_releases e on e.id=b.event_id join public.event_radar_source_catalog s on s.id=e.source_id and s.enabled and s.id=any(p_sources)
 join public.event_radar_release_versions r on (r.event_id,r.version)=(b.event_id,b.version)
 where b.user_id=p_owner order by b.delivered_at desc limit 50)x);
end $$;

create or replace function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  setting public.event_radar_alert_settings;
  dest public.push_tokens;
  v public.event_radar_release_versions;
  notice public.event_radar_notices;
  today date := (now() at time zone 'Asia/Seoul')::date;
  local_hour integer := extract(hour from now() at time zone 'Asia/Seoul');
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,719));
  update public.event_radar_notices set status='unknown',failure_code='worker_interrupted'
    where user_id=p_owner and status='requested' and attempt_at<now()-interval '5 minutes';
  if not public.exchange_user_has_coin_pro(p_owner) or exists(select 1 from public.account_deletion_requests
      where user_id=p_owner and status in ('pending','processing','failed')) then return null; end if;
  select * into dest from public.push_tokens where id=p_token and user_id=p_owner and platform='android' and provider='fcm' and enabled and 'crypto'=any(markets) for update;
  if not found then return null; end if;
  select * into notice from public.event_radar_notices where user_id=p_owner and token_id=p_token and status='retry_pending'
    and replay=(p_replay_event is not null) and (p_replay_event is null or event_id=p_replay_event) and retry_at<=now()
    order by retry_at,id limit 1 for update;
  if found then
    update public.event_radar_notices set status='requested',attempt_at=now(),attempts=attempts+1 where id=notice.id;
    select * into strict v from public.event_radar_release_versions where event_id=notice.event_id and version=notice.version;
    return jsonb_build_object('id',notice.id,'receipt',notice.receipt_secret,'event',v.event_id,'tag',v.tag,'published',v.published_at,'kind',v.facts->>'kind','source',(select source_id from public.event_radar_releases where id=v.event_id),'change',v.change_kind);
  end if;
  if p_replay_event is not null then perform public.deliver_event_radar_inbox(array(select id from public.event_radar_source_catalog where enabled),p_owner,p_replay_event); end if;
  select r.* into v from public.event_radar_inbox b join public.event_radar_release_versions r on (r.event_id,r.version)=(b.event_id,b.version)
    where b.user_id=p_owner and b.replay=(p_replay_event is not null) and (p_replay_event is null or b.event_id=p_replay_event) and b.delivered_at>=now()-interval '1 hour'
    and exists(select 1 from public.event_radar_eligible q where q.user_id=b.user_id and q.event_id=b.event_id and q.version=b.version and q.changed_at<=b.delivered_at)
    and not exists(select 1 from public.event_radar_notices n where n.user_id=b.user_id and n.event_id=b.event_id and n.version=b.version and n.replay=b.replay)
    order by (r.facts->>'importance'='high') desc,b.delivered_at desc limit 1;
  if not found then return null; end if;
  insert into public.event_radar_notices(user_id,event_id,version,token_id,replay) values(p_owner,v.event_id,v.version,p_token,p_replay_event is not null)
    returning * into notice;
  return jsonb_build_object('id',notice.id,'receipt',notice.receipt_secret,'event',v.event_id,'tag',v.tag,'published',v.published_at,'kind',v.facts->>'kind','source',(select source_id from public.event_radar_releases where id=v.event_id),
    'change',v.change_kind);
end $$;

create or replace function public.prepare_event_radar_send(p_id uuid,p_owner uuid,p_token uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  active_token text;
  registration timestamptz;
  hour_now integer := extract(hour from now() at time zone 'Asia/Seoul');
begin
  select t.token,t.last_registered_at into active_token,registration from public.event_radar_notices n
  join public.push_tokens t on t.id=n.token_id and t.user_id=n.user_id
  join public.event_radar_release_versions v on v.event_id=n.event_id and v.version=n.version
  join public.event_radar_releases e on e.id=n.event_id
  where n.id=p_id and n.user_id=p_owner and n.token_id=p_token and n.status='requested'
    and n.attempt_at>=now()-interval '2 minutes' and t.enabled and t.platform='android' and t.provider='fcm' and 'crypto'=any(t.markets)
    and exists(select 1 from public.event_radar_eligible q where q.user_id=n.user_id and q.event_id=n.event_id and q.version=n.version and q.changed_at<=n.claimed_at and
      (n.replay or q.effective_at between now()-interval '1 hour' and now()))
  for update of n,t;
  if found then update public.event_radar_notices set requested_at=coalesce(requested_at,now()),
    prepared_token_hash=pg_catalog.sha256(convert_to(active_token,'UTF8')),prepared_registration_at=registration where id=p_id; end if;
  return active_token;
end $$;
revoke all on function public.prepare_event_radar_send(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.prepare_event_radar_send(uuid,uuid,uuid) to service_role;


revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz), public.store_event_pool_for_asset(text,jsonb), public.event_radar_feed_v2(text,integer,uuid,boolean,text[]), public.claim_event_radar_analysis(text[]), public.finish_event_radar_analysis(uuid,integer,uuid,text,jsonb), public.set_event_radar_preferences_v2(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean), public.deliver_event_radar_inbox(text[],uuid,uuid), public.read_event_radar_inbox(uuid,text[],uuid) from public, anon, authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz), public.store_event_pool_for_asset(text,jsonb), public.event_radar_feed_v2(text,integer,uuid,boolean,text[]), public.claim_event_radar_analysis(text[]), public.finish_event_radar_analysis(uuid,integer,uuid,text,jsonb), public.set_event_radar_preferences_v2(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean), public.deliver_event_radar_inbox(text[],uuid,uuid), public.read_event_radar_inbox(uuid,text[],uuid) to service_role;
create or replace function public.event_radar_dispatch_targets(p_sources text[],p_limit integer)
returns table(owner_id uuid,device_id uuid) language sql stable security definer set search_path='' as $$
 with candidates as (
   select b.user_id,b.delivered_at,coalesce(n.token_id,fresh.id) device from public.event_radar_inbox b
   join public.event_radar_releases e on e.id=b.event_id and e.source_id=any(p_sources)
   join public.event_radar_eligible q on (q.user_id,q.event_id,q.version)=(b.user_id,b.event_id,b.version) and q.changed_at<=b.delivered_at
   left join public.event_radar_notices n on (n.user_id,n.event_id,n.version)=(b.user_id,b.event_id,b.version) and not n.replay
   left join lateral(select t.id from public.push_tokens t where t.user_id=b.user_id and t.enabled and t.platform='android' and t.provider='fcm' and 'crypto'=any(t.markets)
     and (n.id is null or t.id=n.token_id) order by t.last_registered_at desc,t.id limit 1) fresh on true
   where fresh.id is not null and not b.replay and b.delivered_at>=now()-interval '1 hour'
   and q.effective_at between now()-interval '1 hour' and now()
   and (n.id is null or n.status='retry_pending' and n.retry_at<=now())
 ) select user_id,device from candidates group by user_id,device order by min(delivered_at),user_id limit greatest(1,least(p_limit,50))
$$;
revoke all on function public.event_radar_dispatch_targets(text[],integer) from public,anon,authenticated;
grant execute on function public.event_radar_dispatch_targets(text[],integer) to service_role;
