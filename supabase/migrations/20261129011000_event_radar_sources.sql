-- Isolated development ledger. Legacy news collectors never enumerate these rows.
create table public.event_radar_releases (
  id uuid primary key default gen_random_uuid(),
  source_id text not null,
  external_id text not null,
  asset_id text not null references public.event_radar_assets(id),
  first_seen_at timestamptz not null,
  unique(source_id, external_id)
);
create table public.event_radar_release_versions (
  event_id uuid not null references public.event_radar_releases(id) on delete cascade,
  version integer not null,
  tag text not null,
  source_url text not null,
  published_at timestamptz not null,
  source_updated_at timestamptz not null,
  detected_at timestamptz not null,
  change_kind text not null check (change_kind in ('first','metadata','tag_changed')),
  live_observation boolean not null default false,
  primary key(event_id, version)
);
create table public.event_radar_pool_windows (
  asset_id text not null references public.event_radar_assets(id),
  pool text not null,
  start_at timestamptz not null, end_at timestamptz not null,
  rune_per_asset numeric not null check (rune_per_asset > 0),
  native_volume_rune numeric not null check (native_volume_rune >= 0),
  observed_at timestamptz not null,
  aggregated_until timestamptz not null check (aggregated_until >= end_at),
  check (end_at - start_at = interval '5 minutes' and end_at <= observed_at),
  primary key(pool, start_at, observed_at)
);
create table public.event_radar_source_state (
  id text primary key, last_attempt timestamptz not null, last_success timestamptz,
  ok boolean not null, error_code text, next_attempt_at timestamptz, cursor_page integer not null default 2
);
alter table public.event_radar_releases enable row level security;
alter table public.event_radar_release_versions enable row level security;
alter table public.event_radar_pool_windows enable row level security;
alter table public.event_radar_source_state enable row level security;
revoke all on public.event_radar_releases, public.event_radar_release_versions, public.event_radar_pool_windows, public.event_radar_source_state from public, anon, authenticated;
grant select, insert, update, delete on public.event_radar_releases, public.event_radar_release_versions, public.event_radar_pool_windows, public.event_radar_source_state to service_role;

create function public.store_event_radar_release(p_item jsonb, p_detected_at timestamptz)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  eid uuid;
  previous public.event_radar_release_versions;
  new_tag text := p_item->>'tag';
  new_url text := p_item->>'url';
  posted timestamptz := (p_item->>'published')::timestamptz;
  updated timestamptz := (p_item->>'updated')::timestamptz;
  change_kind text;
begin
  if (p_item->>'externalId') !~ '^[0-9]{1,20}$' or new_tag !~ '^v[0-9]+(\.[0-9]+){1,3}$'
    or new_url <> 'https://github.com/bitcoin/bitcoin/releases/tag/' || new_tag then
    raise exception 'invalid_release_metadata';
  end if;
  insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at)
    values ('bitcoin_core',p_item->>'externalId','btc',p_detected_at) on conflict do nothing;
  select id into strict eid from public.event_radar_releases
    where source_id = 'bitcoin_core' and external_id = p_item->>'externalId' for update;
  select * into previous from public.event_radar_release_versions where event_id = eid order by version desc limit 1;
  if previous.version is not null and updated <= previous.source_updated_at then
    if updated = previous.source_updated_at and (new_tag <> previous.tag or posted <> previous.published_at) then return 'conflict'; end if;
    return 'unchanged';
  end if;
  change_kind := case when previous.version is null then 'first' when new_tag <> previous.tag then 'tag_changed' else 'metadata' end;
  insert into public.event_radar_release_versions values
    (eid,coalesce(previous.version,0)+1,new_tag,new_url,posted,updated,p_detected_at,change_kind,coalesce((p_item->>'live')::boolean,false));
  return change_kind;
end
$$;

create function public.store_event_radar_window(p_window jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  latest public.event_radar_pool_windows;
  start_time timestamptz := (p_window->>'start')::timestamptz;
  price numeric := (p_window->>'price')::numeric;
  volume numeric := (p_window->>'volume')::numeric;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('BTC.BTC:' || extract(epoch from start_time)::text, 723));
  select * into latest from public.event_radar_pool_windows where pool = 'BTC.BTC' and start_at = start_time order by observed_at desc limit 1;
  if latest.start_at is not null and latest.aggregated_until is not null and (latest.observed_at >= (p_window->>'observed')::timestamptz or (latest.rune_per_asset = price and latest.native_volume_rune = volume)) then return; end if;
  insert into public.event_radar_pool_windows (asset_id,pool,start_at,end_at,rune_per_asset,native_volume_rune,observed_at,aggregated_until)
    values ('btc','BTC.BTC',start_time,(p_window->>'end')::timestamptz,price,volume,(p_window->>'observed')::timestamptz,(p_window->>'aggregatedUntil')::timestamptz);
end
$$;

create function public.read_event_radar_feed(p_asset text, p_limit integer, p_event uuid default null, p_details boolean default false)
returns jsonb language sql stable security invoker set search_path = '' as $$
with releases as (
  select e.id, e.first_seen_at, v.* from public.event_radar_releases e
  cross join lateral (select * from public.event_radar_release_versions where event_id=e.id order by version desc limit 1) v
  where e.asset_id=p_asset and exists (select 1 from public.event_radar_assets where id=p_asset and enabled)
    and (p_event is null or e.id=p_event)
  order by v.published_at desc,e.id limit least(greatest(p_limit,1),50)
), windows as (
  select distinct on (start_at) * from public.event_radar_pool_windows
  where asset_id=p_asset and pool='BTC.BTC' and aggregated_until>=end_at and exists (select 1 from public.event_radar_assets where id=p_asset and enabled)
  order by start_at desc, observed_at desc limit 2
)
select jsonb_build_object(
 'releases', coalesce((select jsonb_agg(jsonb_build_object(
   'id',r.id,'tag',r.tag,'sourceUrl',r.source_url,'publishedAt',r.published_at,'firstSeenAt',r.first_seen_at,
   'sourceUpdatedAt',r.source_updated_at,'revision',r.version,
   'history',coalesce((select jsonb_agg(jsonb_build_object('tag',v.tag,'change',v.change_kind,'detectedAt',v.detected_at,
     'publishedAt',v.published_at,'sourceUpdatedAt',v.source_updated_at) order by v.version desc)
     from public.event_radar_release_versions v where p_details and v.event_id=r.id),'[]'::jsonb)
 ) order by r.published_at desc,r.id) from releases r),'[]'::jsonb),
 'window',(select jsonb_build_object('start',w.start_at,'end',w.end_at,'fetchedAt',w.observed_at,
   'runePerAsset',w.rune_per_asset::text,'nativeVolumeRune',w.native_volume_rune::text,
   'changePercent',case when p_details then (select round((w.rune_per_asset/prior.rune_per_asset-1)*100,6) from windows prior where prior.end_at=w.start_at) end)
   from windows w order by w.start_at desc limit 1),
 'sources',coalesce((select jsonb_agg(jsonb_build_object('id',id,'lastAttempt',last_attempt,'lastSuccess',last_success,'ok',ok) order by id)
   from public.event_radar_source_state),'[]'::jsonb))
$$;
revoke all on function public.store_event_radar_release(jsonb,timestamptz), public.store_event_radar_window(jsonb), public.read_event_radar_feed(text,integer,uuid,boolean) from public,anon,authenticated;
grant execute on function public.store_event_radar_release(jsonb,timestamptz), public.store_event_radar_window(jsonb), public.read_event_radar_feed(text,integer,uuid,boolean) to service_role;

alter table public.event_radar_source_state add column lease_id uuid, add column lease_until timestamptz,
  add column page_etag text, add column covered_until timestamptz;

create function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if p_source not in ('bitcoin_core','midgard_btc') then raise exception 'unknown source'; end if;
  insert into public.event_radar_source_state as s (id,last_attempt,ok,lease_id,lease_until)
    values (p_source,now(),false,gen_random_uuid(),now()+interval '2 minutes')
  on conflict(id) do update set last_attempt=now(),lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
    where (s.lease_until is null or s.lease_until <= now()) and (s.next_attempt_at is null or s.next_attempt_at <= now())
  returning * into claimed;
  if claimed.id is null then return null; end if;
  return jsonb_build_object('lease',claimed.lease_id,'page',claimed.cursor_page,'etag',claimed.page_etag,'coveredUntil',claimed.covered_until);
end
$$;

create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  conflict_seen boolean := false;
begin
  perform 1 from public.event_radar_source_state where id=p_source and lease_id=p_lease and lease_until>now() for update;
  if not found then return false; end if;
  if p_result->>'error' is not null then
    update public.event_radar_source_state set ok=false,error_code=left(p_result->>'error',80),
      next_attempt_at=(p_result->>'retryAt')::timestamptz,lease_id=null,lease_until=null where id=p_source;
    return true;
  end if;
  for item in select value from jsonb_array_elements(p_result->'items') loop
    if p_source='bitcoin_core' then
      if public.store_event_radar_release(item,(p_result->>'observed')::timestamptz) = 'conflict' then conflict_seen := true; end if;
    else perform public.store_event_radar_window(item); end if;
  end loop;
  update public.event_radar_source_state set ok=not (conflict_seen or coalesce((p_result->>'gap')::boolean,false)),last_success=now(),
    error_code=case when conflict_seen then 'source_conflict' when (p_result->>'gap')::boolean
      then case when p_source='bitcoin_core' then 'history_gap' else 'window_gap' end end,
    next_attempt_at=coalesce((p_result->>'retryAt')::timestamptz,now()+interval '5 minutes'),
    cursor_page=coalesce((p_result->>'page')::integer,cursor_page),
    page_etag=case when p_result ? 'etag' then p_result->>'etag' else page_etag end,
    covered_until=coalesce((p_result->>'coveredUntil')::timestamptz,covered_until),lease_id=null,lease_until=null where id=p_source;
  return true;
end
$$;
revoke all on function public.claim_event_radar_source(text), public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_event_radar_source(text), public.finish_event_radar_source(text,uuid,jsonb) to service_role;
