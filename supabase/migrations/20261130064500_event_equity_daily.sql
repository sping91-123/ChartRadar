-- Private inputs for event-relative US regular-session charts. Raw prices have no client grants.
create table public.event_equity_daily_state (
 asset_id text primary key references public.event_radar_assets(id),
 instrument bigint, last_attempt timestamptz not null, last_success timestamptz, through_at timestamptz,
 next_attempt timestamptz not null, lease uuid, lease_until timestamptz, error_code text
);
create table public.event_equity_daily_closes (
 asset_id text not null references public.event_equity_daily_state(asset_id), trade_day date not null,
 close_usd numeric not null check(close_usd>0), observed_at timestamptz not null,
 available boolean not null default true, primary key(asset_id,trade_day)
);
alter table public.event_equity_daily_state enable row level security;
alter table public.event_equity_daily_closes enable row level security;
revoke all on public.event_equity_daily_state,public.event_equity_daily_closes from public,anon,authenticated;
grant select,insert,update on public.event_equity_daily_state,public.event_equity_daily_closes to service_role;

create function public.claim_event_equity_daily(p_sources text[]) returns jsonb language plpgsql security invoker set search_path='' as $$
declare chosen record; stamp timestamptz:=clock_timestamp(); token uuid:=gen_random_uuid();
begin
 if not pg_try_advisory_xact_lock(706281920215) then return null; end if;
 if exists(select 1 from public.event_equity_daily_state where last_attempt>stamp-interval '31 seconds'
  or error_code in ('http_403','http_429') and next_attempt>stamp) then return null; end if;
 select a.id,c.issuer_cik into chosen from public.event_radar_assets a
 join public.event_radar_source_catalog c on c.id='filings_'||a.id and c.enabled and c.id=any(p_sources)
 left join public.event_equity_daily_state s on s.asset_id=a.id
 where a.enabled and a.market_scope='stocks' and c.issuer_cik is not null
  and (s.next_attempt is null or s.next_attempt<=stamp) and (s.lease_until is null or s.lease_until<=stamp)
 order by exists(select 1 from public.event_watchlist w where w.asset_id=a.id) desc,s.last_attempt asc nulls first,a.id limit 1;
 if not found then return null; end if;
 insert into public.event_equity_daily_state(asset_id,last_attempt,next_attempt,lease,lease_until)
 values(chosen.id,stamp,stamp+interval '2 minutes',token,stamp+interval '2 minutes')
 on conflict(asset_id) do update set last_attempt=excluded.last_attempt,next_attempt=excluded.next_attempt,lease=token,lease_until=excluded.lease_until;
 return jsonb_build_object('asset',chosen.id,'cik',chosen.issuer_cik,'lease',token);
end $$;

create function public.finish_event_equity_daily(p_asset text,p_lease uuid,p_result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare state public.event_equity_daily_state; seen timestamptz:=clock_timestamp(); item jsonb; day date;
 prior date; first_day date; last_day date; instrument_id bigint; through_at timestamptz; code text; retry timestamptz;
begin
 select * into state from public.event_equity_daily_state where asset_id=p_asset and lease=p_lease and lease_until>seen for update;
 if not found then return false; end if;
 code:=p_result->>'error';
 if code is not null then
  if code!~'^[a-z0-9_]{1,48}$' then raise exception 'invalid_daily_error'; end if;
  retry:=greatest(seen+case when code in ('http_429','http_403') then interval '30 minutes' when code in ('identity_mismatch','http_404') then interval '1 day' else interval '30 minutes' end,(p_result->>'retryAt')::timestamptz);
  update public.event_equity_daily_state set error_code=code,next_attempt=retry,lease=null,lease_until=null where asset_id=p_asset;
  return true;
 end if;
 instrument_id:=(p_result->>'instrument')::bigint;through_at:=(p_result->>'through')::timestamptz;
 if (instrument_id>0 and through_at<=seen and jsonb_typeof(p_result->'days')='array'
  and jsonb_array_length(p_result->'days') between 1 and 100) is not true then raise exception 'invalid_daily_window'; end if;
 if state.instrument is not null and state.instrument<>instrument_id then
  update public.event_equity_daily_state set error_code='identity_mismatch',next_attempt=seen+interval '1 day',lease=null,lease_until=null where asset_id=p_asset;
  return false;
 end if;
 if state.through_at>through_at then raise exception 'daily_watermark_regressed'; end if;
 for item in select value from jsonb_array_elements(p_result->'days') loop
  day:=(item->>'day')::date;
  if (item->>'day'=to_char(day,'YYYY-MM-DD') and day<=(through_at at time zone 'America/New_York')::date
   and extract(isodow from day)<=5 and jsonb_typeof(item->'close')='number' and (item->>'close')::numeric>0
   and (prior is null or day>prior)) is not true then raise exception 'invalid_daily_close'; end if;
  first_day:=coalesce(first_day,day);last_day:=day;prior:=day;
  insert into public.event_equity_daily_closes as old(asset_id,trade_day,close_usd,observed_at) values(p_asset,day,(item->>'close')::numeric,seen)
  on conflict(asset_id,trade_day) do update set close_usd=excluded.close_usd,observed_at=seen,available=true
   where old.close_usd<>excluded.close_usd or not old.available;
 end loop;
 update public.event_equity_daily_closes b set available=false,observed_at=seen where b.asset_id=p_asset and b.available
  and b.trade_day between first_day and last_day and not exists(select 1 from jsonb_array_elements(p_result->'days') i where (i->>'day')::date=b.trade_day);
 update public.event_equity_daily_state set error_code=null,last_success=seen,next_attempt=seen+interval '22 hours',instrument=instrument_id,
  through_at=(p_result->>'through')::timestamptz,lease=null,lease_until=null where asset_id=p_asset;
 return true;
end $$;
revoke all on function public.claim_event_equity_daily(text[]),public.finish_event_equity_daily(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_event_equity_daily(text[]),public.finish_event_equity_daily(text,uuid,jsonb) to service_role;

-- SEC filings carry their verified issuer on the release itself.
create or replace function public.related_event_chart_markers(p_asset text,p_current text,p_sources text[],p_start timestamptz,p_end timestamptz,p_limit integer)
returns table(id uuid,source text,title text,at_time timestamptz,time_basis text)
language sql stable security invoker set search_path='' as $$
 with linked as (
  select l.event_id,l.asset_id from public.event_radar_links l where l.asset_id=p_asset
  union
  select e.id,e.asset_id from public.event_radar_releases e
  join public.event_radar_assets a on a.id=e.asset_id and a.market_scope='stocks' and a.enabled
  join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.issuer_cik is not null
  where e.asset_id=p_asset and c.id in ('filings_'||p_asset,'ownership_'||p_asset) and c.id=any(p_sources)
   and e.external_id~'^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
 ), candidates as (
  select e.id,e.source_id,v.tag,v.facts,
   case when v.facts->>'observationOnly'='true' or v.facts->>'dateOnly'='true' then e.first_seen_at
        else v.published_at end as marker_at,
   case when v.facts->>'observationOnly'='true' or v.facts->>'dateOnly'='true' then 'detected'
        when v.facts->>'documentSchedule'='true' then 'document'
        when v.facts->>'factor'='governance' then 'submitted'
        when v.facts->>'factor'='escrow' then 'ledger' else 'published' end as basis
  from linked l
  join public.event_radar_assets a on a.id=l.asset_id and a.enabled
  join public.event_radar_releases e on e.id=l.event_id
  join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
  join public.event_radar_release_versions v on v.event_id=e.id and v.version=1
  join lateral (select n.facts from public.event_radar_release_versions n where n.event_id=e.id order by version desc limit 1) latest on true
  where l.asset_id=p_asset and p_start<p_end and p_end-p_start<=interval '169 hours'
    and e.id::text<>p_current and (p_asset<>'nvda' or 'sec-'||e.external_id<>p_current) and ('sec-'||p_asset||'-'||e.external_id)<>p_current
    and coalesce(latest.facts->>'status','')<>'review' and coalesce(v.facts->>'status','')<>'review'
    and (v.facts->>'kind'<>'incident' or (v.facts->'timeline'->0->'assets') ? p_asset)
    and (v.facts->>'factor' is distinct from 'exchange_notice' or (v.facts->'noticeAssets') ? p_asset)
    and (a.market_scope='stocks' or not exists(select 1 from public.event_binance_directory d where d.asset_id=l.asset_id and d.conflict))
    and (a.market_scope='stocks' or not exists(select 1 from public.event_upbit_directory d where d.asset_id=l.asset_id and d.conflict))
 ) select id,source_id,left(coalesce(nullif(facts->>'title',''),case
    when source_id='op_foundation_supply' and facts->>'status'='observed' then 'OP 재단 유통량 보고 · '||(facts->>'asOfDate')
    when source_id='op_foundation_supply' and facts->>'status'='plan' then 'OP 회계연도 말 유통량 전망 · '||(facts->>'period')
    when source_id='sui_supply' then 'SUI 유통량 계획 · '||(facts->>'period')
    when left(source_id,10)='ownership_' then '내부자 거래 신고 · '||tag
    when facts->>'kind'='filing' then 'SEC 기업 공시 · '||tag
    when facts->>'kind'='incident' then '서비스 상태 공지 · '||tag
    else tag end),220),marker_at,basis from candidates
 where marker_at>=p_start and marker_at<=least(p_end,now())
 order by marker_at,id limit greatest(0,least(coalesce(p_limit,0),24))
$$;
notify pgrst,'reload schema';
