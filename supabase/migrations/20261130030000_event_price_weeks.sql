-- Share each observed spot candle across events that refer to the same market.
create table public.event_spot_weeks (
 venue text not null check (venue in ('upbit','bithumb','binance')),
 asset text not null references public.event_radar_assets(id),
 quote text not null check (quote ~ '^[A-Z0-9]{1,12}$'),
 week_start timestamptz not null,
 bars jsonb not null default '{}',
 covered_until timestamptz, checked_at timestamptz, next_attempt timestamptz,
 lease uuid, lease_until timestamptz, error_code text,
 primary key(venue,asset,quote,week_start),
 check (week_start=date_bin(interval '7 days',week_start,timestamptz '2000-01-03 00:00Z')),
 check (covered_until between week_start and week_start+interval '168 hours')
);
alter table public.event_spot_weeks enable row level security;
revoke all on public.event_spot_weeks from public,anon,authenticated;
grant select,insert,update on public.event_spot_weeks to service_role;

create function public.schedule_event_spot_weeks(p_sources text[],p_reference_assets text[])
returns int language plpgsql security invoker set search_path='' as $$
declare added int;
begin
 with markets as (
  select l.asset_id,case when e.source_id in ('bithumb_notices','upbit_notices','binance_notices') then split_part(e.source_id,'_',1) else 'binance' end venue,
    case when e.source_id='bithumb_notices' then 'KRW' when e.source_id in ('upbit_notices','binance_notices') then v.facts->'chartQuotes'->>l.asset_id else 'USDT' end quote,
    case when v.facts->>'dateOnly'='true' or v.facts->>'observationOnly'='true' then e.first_seen_at else v.published_at end anchor
  from public.event_radar_releases e join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
  join public.event_radar_links l on l.event_id=e.id join public.event_radar_assets a on a.id=l.asset_id and a.enabled and a.market_scope='crypto'
  cross join lateral(select facts,published_at from public.event_radar_release_versions where event_id=e.id order by version desc limit 1) v
  where e.source_id=any(p_sources) and coalesce(v.facts->>'status','')<>'review'
    and (e.source_id in ('upbit_notices','binance_notices','bithumb_notices') or l.asset_id=any(p_reference_assets))
 )
 insert into public.event_spot_weeks(venue,asset,quote,week_start)
 select distinct m.venue,m.asset_id,m.quote,w from markets m
 cross join lateral generate_series(date_bin(interval '7 days',m.anchor-interval '1 hour',timestamptz '2000-01-03 00:00Z'),
   date_bin(interval '7 days',date_bin(interval '1 hour',m.anchor,timestamptz '2000-01-03 00:00Z')+interval '168 hours'-interval '1 second',timestamptz '2000-01-03 00:00Z'),interval '168 hours') w
 where m.quote ~ '^[A-Z0-9]{1,12}$' and m.anchor<=now()
 on conflict do nothing;
 get diagnostics added=row_count;
 return added;
end $$;

create function public.claim_event_spot_week(p_venue text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job public.event_spot_weeks; last_closed timestamptz:=date_bin(interval '1 hour',now(),timestamptz '2000-01-03 00:00Z');
begin
 select * into job from public.event_spot_weeks
 where venue=p_venue and week_start<last_closed and coalesce(covered_until,week_start)<least(week_start+interval '168 hours',last_closed)
   and (next_attempt is null or next_attempt<=now()) and (lease_until is null or lease_until<=now())
 order by week_start desc,checked_at nulls first,asset,quote limit 1 for update skip locked;
 if not found then return null; end if;
 update public.event_spot_weeks set lease=gen_random_uuid(),lease_until=now()+interval '90 seconds'
 where (venue,asset,quote,week_start)=(job.venue,job.asset,job.quote,job.week_start) returning * into job;
 return jsonb_build_object('venue',job.venue,'asset',job.asset,'quote',job.quote,'week',job.week_start,'lease',job.lease,
   'start',coalesce(job.covered_until,job.week_start),'end',least(job.week_start+interval '168 hours',last_closed));
end $$;

create function public.finish_event_spot_week(p_lease uuid,p_end timestamptz,p_bars jsonb,p_error text default null,p_retry timestamptz default null)
returns boolean language plpgsql security invoker set search_path='' as $$
declare job public.event_spot_weeks; observed timestamptz:=clock_timestamp(); item jsonb; t timestamptz; additions jsonb:='{}'; key text;
begin
 select * into job from public.event_spot_weeks where lease=p_lease and lease_until>observed for update;
 if not found then return false; end if;
 if p_error is not null then
   update public.event_spot_weeks set error_code=left(p_error,60),next_attempt=greatest(observed+interval '5 minutes',p_retry),lease=null,lease_until=null where lease=p_lease;
   return true;
 end if;
 if (jsonb_typeof(p_bars)='array' and jsonb_array_length(p_bars)<=168 and p_end>coalesce(job.covered_until,job.week_start)
   and p_end<=least(observed,job.week_start+interval '168 hours') and p_end=date_bin(interval '1 hour',p_end,job.week_start)) is not true then raise exception 'invalid_spot_interval'; end if;
 for item in select value from jsonb_array_elements(p_bars) loop
   t:=(item->>'start')::timestamptz;
   if (t>=coalesce(job.covered_until,job.week_start) and t+interval '1 hour'<=p_end and t=date_bin(interval '1 hour',t,job.week_start)
    and jsonb_typeof(item->'close')='number' and (item->>'close')::numeric>0 and jsonb_typeof(item->'volume')='number' and (item->>'volume')::numeric>0) is not true
     then raise exception 'invalid_spot_bar'; end if;
   key:=to_char(t at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
   if additions ? key then raise exception 'duplicate_spot_bar'; end if;
   additions:=additions||jsonb_build_object(key,jsonb_build_object('close',item->'close','volume',item->'volume','observed',observed));
 end loop;
 update public.event_spot_weeks set bars=additions||bars,covered_until=p_end,checked_at=observed,error_code=null,next_attempt=null,lease=null,lease_until=null where lease=p_lease;
 return true;
end $$;
create unique index event_spot_weeks_active_lease on public.event_spot_weeks(lease) where lease is not null;
revoke all on function public.schedule_event_spot_weeks(text[],text[]),public.claim_event_spot_week(text),public.finish_event_spot_week(uuid,timestamptz,jsonb,text,timestamptz) from public,anon,authenticated;
grant execute on function public.schedule_event_spot_weeks(text[],text[]),public.claim_event_spot_week(text),public.finish_event_spot_week(uuid,timestamptz,jsonb,text,timestamptz) to service_role;
notify pgrst,'reload schema';
