-- Official supply documents share one event across accounts and exchange identities.
create or replace function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled) then raise exception 'unknown source'; end if;
  if exists(select 1 from public.event_radar_source_state paused
    where paused.error_code in ('http_403','http_429') and paused.next_attempt_at>now()
    and ((left(p_source,8)='filings_' or left(p_source,9)='earnings_' or left(p_source,10)='ownership_' or p_source='sec_nvda')
      and (left(paused.id,8)='filings_' or left(paused.id,9)='earnings_' or left(paused.id,10)='ownership_' or paused.id='sec_nvda')
    or (p_source like 'project!_%' escape '!' or p_source in ('bitcoin_core','geth_releases','geth_security','geth_citations','baby_unlocks','tia_unlocks'))
      and (paused.id like 'project!_%' escape '!' or paused.id in ('bitcoin_core','geth_releases','geth_security','geth_citations','baby_unlocks','tia_unlocks'))))
    then return null; end if;
  insert into public.event_radar_source_state as s (id,last_attempt,ok,lease_id,lease_until)
    values (p_source,now(),false,gen_random_uuid(),now()+interval '2 minutes')
  on conflict(id) do update set last_attempt=now(),lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
    where (s.lease_until is null or s.lease_until <= now()) and (s.next_attempt_at is null or s.next_attempt_at <= now())
  returning * into claimed;
  if claimed.id is null then return null; end if;
  return jsonb_build_object('lease',claimed.lease_id,'lastSuccess',claimed.last_success,'page',claimed.cursor_page,'etag',claimed.page_etag,'coveredUntil',claimed.covered_until,'hashes',case when p_source='bitcoin_chain' then (select coalesce(jsonb_agg(sample.hash),'[]'::jsonb) from (
     select candidates.hash from (select o.facts->>'hash' as hash,max(o.source_at) as latest from public.event_radar_observations o where o.source_id='midgard_actions' group by 1 order by latest desc limit 12) candidates
     left join lateral(select obs.facts,obs.observed_at from public.event_radar_observations obs where obs.source_id='bitcoin_chain' and obs.external_id=candidates.hash order by obs.observed_at desc limit 1) prev on true
     where prev.observed_at is null or (prev.facts->>'confirmations')::bigint<6 or (prev.facts->>'status'='not_found' and (prev.facts->>'retryAfter')::timestamptz<=now()) order by prev.observed_at nulls first,candidates.latest desc limit 2) sample) end);
end
$$;

insert into public.event_radar_assets(id,enabled,market_scope) values ('op',true,'crypto') on conflict do nothing;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('baby_unlocks','{baby}','event',360),('tia_unlocks','{tia}','event',360),('op_foundation_supply','{op}','event',360);

create function public.refresh_foundation_supply_links() returns void language plpgsql security invoker set search_path='' as $$
declare r record; ids text[];
begin
 for r in select * from (values('baby_unlocks','baby','1485','Babylon'),('tia_unlocks','tia','1227','Celestia'),
    ('op_foundation_supply','op','965','Optimism')) as m(source,asset,provider,name) loop
  ids:=array[r.asset]||array(select d.asset_id from public.event_binance_directory d where d.provider_id=r.provider and d.symbol=upper(r.asset)
    and d.name=r.name and d.asset_id='binance-'||r.asset and not d.conflict and 'USDT'=any(d.quotes));
  update public.event_radar_source_catalog set assets=ids where id=r.source and assets is distinct from ids;
  delete from public.event_radar_links l using public.event_radar_releases e where e.id=l.event_id and e.source_id=r.source and not(l.asset_id=any(ids));
  insert into public.event_radar_links select e.id,a from public.event_radar_releases e cross join unnest(ids) a where e.source_id=r.source on conflict do nothing;
 end loop;
end $$;
revoke all on function public.refresh_foundation_supply_links() from public,anon,authenticated;
grant execute on function public.refresh_foundation_supply_links() to service_role;
select public.refresh_foundation_supply_links();

alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_before_foundation_supply;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 f jsonb:=p_item->'facts'; ext text:=p_item->>'externalId'; link text:=p_item->>'url'; stage text:=f->>'status';
 asset text; ids text[]; eid uuid; prev public.event_radar_release_versions; clock_at timestamptz:=(p_item->>'updated')::timestamptz; change text;
begin
 if p_source not in ('baby_unlocks','tia_unlocks','op_foundation_supply') then return public.store_event_radar_before_foundation_supply(p_source,p_item,p_seen); end if;
 select assets into strict ids from public.event_radar_source_catalog where id=p_source and enabled;
 asset:=ids[1];
 if (f->>'kind'='factor' and f->>'importance'='normal' and length(f::text)<4500 and length(p_item->>'tag') between 1 and 100
  and p_item->'assets'=jsonb_build_array(asset) and p_seen is not null and clock_at<=p_seen+interval '5 minutes'
  and clock_at=(p_item->>'published')::timestamptz and exists(select 1 from public.event_radar_assets where id=asset and enabled)
  and (case when p_source='op_foundation_supply' then
     link='https://docs.google.com/spreadsheets/d/1qVMhLmmch3s6XSbiBe8hgD4ntMkPIOhc1WrhsYsQc7M/edit' and f->>'factor'='op_supply'
     and f->'observationOnly'='true'::jsonb and (case stage
      when 'observed' then f->>'asOfDate'~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and ext='report-'||(f->>'asOfDate')
       and (f->>'asOfDate')::date<=(p_seen at time zone 'UTC')::date and f->>'amount'~'^(0|[1-9][0-9]{0,11})$'
       and f->>'committed'~'^(0|[1-9][0-9]{0,11})$' and (f->>'committed')::numeric>=(f->>'amount')::numeric
      when 'plan' then ext~'^fy-20[0-9]{2}$' and f->>'period'=right(ext,4)||'-04'
       and f->>'fromMonth'=((right(ext,4)::int-1)::text||'-05') and f->>'amount'~'^(0|[1-9][0-9]{0,11})$'
      when 'unavailable' then ext~'^fy-20[0-9]{2}$' and not(f ? 'amount')
      else false end)
    else f->>'factor'='foundation_unlock' and f->'documentSchedule'='true'::jsonb and stage='plan'
     and f->>'documentHash'~'^[a-f0-9]{40}$' and (f->>'documentUpdatedAt')::timestamptz=clock_at and (case p_source
      when 'baby_unlocks' then link='https://docs.babylonlabs.io/guides/overview/babylon_genesis/baby_tokenomics/' and ext='investors-team-advisors'
       and f->>'fromMonth'~'^20[0-9]{2}-(0[1-9]|1[012])$' and (f->>'parts')::int between 2 and 120
       and to_char(((f->>'fromMonth')||'-01')::date+make_interval(months=>(f->>'parts')::int-1),'YYYY-MM')=f->>'period'
       and to_char((f->>'firstDate')::date,'YYYY-MM')=f->>'fromMonth' and f->>'allocation'~'^[1-9][0-9]{0,13}$'
       and f->'groups'->>'investors'~'^[1-9][0-9]{0,13}$' and f->'groups'->>'team'~'^[1-9][0-9]{0,13}$' and f->'groups'->>'advisors'~'^[1-9][0-9]{0,13}$'
       and (f->'groups'->>'investors')::numeric+(f->'groups'->>'team')::numeric+(f->'groups'->>'advisors')::numeric=(f->>'allocation')::numeric
      when 'tia_unlocks' then link='https://docs.celestia.org/learn/TIA/staking-governance-supply/' and ext='rd-ecosystem-continuous'
       and f->>'genesisSupply'~'^[1-9][0-9]{0,13}$' and (f->>'shareBps')::int between 1 and 10000 and (f->>'remainingBps')::int between 1 and 10000
       and (f->>'endDate')::date>(f->>'startDate')::date and to_char((f->>'endDate')::date,'YYYY-MM')=f->>'period'
      else false end) end)) is not true then raise exception 'invalid_foundation_supply'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source||':'||ext,8623));
 select id into eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 if eid is null then
  if stage='unavailable' then return 'unchanged'; end if;
  insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at) values(p_source,ext,asset,p_seen) returning id into eid;
 end if;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 if prev.version is not null then
  if clock_at<prev.source_updated_at or (f-'documentHash'-'documentUpdatedAt')=(prev.facts-'documentHash'-'documentUpdatedAt') then return 'unchanged'; end if;
  if clock_at=prev.source_updated_at then return 'conflict'; end if;
 end if;
 change:=case when prev.version is null then 'first' else 'correction' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,p_item->>'tag',link,coalesce(prev.published_at,clock_at),clock_at,p_seen,change,
   coalesce((p_item->>'live')::boolean,false) and (change='correction' or (p_source='op_foundation_supply' and stage='plan'
     and (f->>'period')>=to_char(p_seen at time zone 'UTC','YYYY-MM') and exists(select 1 from public.event_factor_snapshots snap
       where snap.source_id=p_source and snap.observed_at between p_seen-interval '8 hours' and p_seen and not(ext=any(snap.external_ids))))),f,p_seen);
 insert into public.event_radar_links select eid,unnest(ids) on conflict do nothing;
 return change;
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

alter function public.finish_event_radar_source(text,uuid,jsonb) rename to finish_event_radar_before_foundation_supply;
create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare saved boolean; ids text[]; omitted text; seen timestamptz; prior timestamptz;
begin
 select last_success into prior from public.event_radar_source_state where id=p_source;
 saved:=public.finish_event_radar_before_foundation_supply(p_source,p_lease,p_result);
 if not saved or p_result ? 'error' then return saved; end if;
 if p_source='binance_directory' and (p_result->>'directoryComplete')::boolean then perform public.refresh_foundation_supply_links(); end if;
 if p_source in ('baby_unlocks','tia_unlocks','op_foundation_supply') and (p_result->>'snapshotComplete')::boolean then
  seen:=(p_result->>'observed')::timestamptz;
  ids:=array(select item->>'externalId' from jsonb_array_elements(p_result->'items') item where item->'facts'->>'status'='plan');
  if p_source='op_foundation_supply' then
   for omitted in select unnest(s.external_ids) from public.event_factor_snapshots s where s.source_id=p_source loop
    if not(omitted=any(ids)) then
     perform public.store_event_radar_fact(p_source,jsonb_build_object('externalId',omitted,'url','https://docs.google.com/spreadsheets/d/1qVMhLmmch3s6XSbiBe8hgD4ntMkPIOhc1WrhsYsQc7M/edit',
      'tag','Optimism Foundation','assets',jsonb_build_array('op'),'published',seen,'updated',seen,'live',prior>seen-interval '8 hours',
      'facts',jsonb_build_object('kind','factor','importance','normal','factor','op_supply','status','unavailable','observationOnly',true)),seen);
    end if;
   end loop;
  end if;
  insert into public.event_factor_snapshots values(p_source,ids,seen) on conflict(source_id) do update set external_ids=excluded.external_ids,observed_at=excluded.observed_at;
 end if;
 return saved;
end $$;
revoke all on function public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_event_radar_source(text,uuid,jsonb) to service_role;

create or replace function public.set_event_radar_preferences_v3(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_factors and (p_asset not in ('atom','xrp') and not exists(select 1 from public.event_radar_source_catalog c where c.id in ('baby_unlocks','tia_unlocks','op_foundation_supply') and c.enabled and p_asset=any(c.assets)) or not public.exchange_user_has_coin_pro(p_owner)) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v2(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents);
 if result='ok' then update public.event_radar_alert_settings set factor_alerts=p_factors where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;

create or replace view public.event_radar_coin_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'factor' then (r.facts->>'factor'='exchange_notice' and (case e.source_id when 'upbit_notices' then s.upbit_alerts when 'binance_notices' then s.binance_alerts when 'bithumb_notices' then s.bithumb_alerts else false end) and r.facts->>'status'<>'review' and r.change_kind in ('first','update','correction')) or s.factor_alerts and ((r.facts->>'factor'='escrow' and r.facts->>'status' in ('executed','cancelled')) or r.facts->>'factor'='governance' or e.source_id in ('baby_unlocks','tia_unlocks','op_foundation_supply') and r.facts->>'status' in ('plan','unavailable') and s.asset_id=any(c.assets)) and r.change_kind in ('first','update','correction')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);



create or replace function public.event_factor_cards(p_sources text[],p_asset text,p_upcoming boolean,p_limit int)
returns table(id uuid,source text,asset text,tag text,facts jsonb,original text,observed timestamptz,updated timestamptz,published timestamptz)
language sql stable security invoker set search_path='' as $$
 with latest as (
   select e.id,e.source_id,coalesce(p_asset,e.asset_id) as asset_id,e.external_id,v.*,e.first_seen_at
   from public.event_radar_releases e join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
   join public.event_radar_assets a on a.id=e.asset_id and a.enabled
   join lateral (select s.* from public.event_radar_release_versions s where s.event_id=e.id order by version desc limit 1) v on true
   where (p_asset is null or exists(select 1 from public.event_radar_links l where l.event_id=e.id and l.asset_id=p_asset)) and v.facts->>'kind'='factor'
 ), dated as (
   select l.*, case when source_id='baby_unlocks' then greatest(date_trunc('month',now() at time zone 'UTC') at time zone 'UTC',((facts->>'fromMonth')||'-01')::date::timestamp at time zone 'UTC') when source_id='tia_unlocks' then (facts->>'endDate')::date::timestamp at time zone 'UTC' when facts ? 'period' then ((facts->>'period')||'-01')::date::timestamp at time zone 'UTC' else (facts->>'effectiveAt')::timestamptz end target from latest l
 ), ranked as (
   select d.*,row_number() over(partition by source_id order by case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,case when p_upcoming then target end asc,
      case when not p_upcoming then case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end end desc,case when source_id='bls_macro' then facts->>'period' end desc,id) rank from dated d
   where not p_upcoming or ((source_id in ('arb_vesting','atom_gov') or exists(select 1 from public.event_factor_snapshots snap where snap.source_id=d.source_id and d.external_id=any(snap.external_ids))) and facts->>'status' in ('plan','scheduled','voting_period','observed') and
    case when source_id='tia_unlocks' then (facts->>'endDate')::date>=(now() at time zone 'UTC')::date when facts ? 'period' then facts->>'period'>=to_char(now() at time zone 'UTC','YYYY-MM') else target>=now() end)
 ) select id,source_id,asset_id,tag,facts,source_url,first_seen_at,source_updated_at,published_at from ranked
 where rank<=greatest(1,least(p_limit,50))
 order by case when p_upcoming then target end,
   case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,
   case when not p_upcoming then case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end end desc,
   case when source_id='bls_macro' then facts->>'period' end desc,id
$$;

notify pgrst,'reload schema';
