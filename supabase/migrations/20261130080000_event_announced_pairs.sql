-- An asset-directory entry alone cannot create a public instrument or a market.
create table public.event_binance_candidates (
 symbol text primary key, asset_id text not null unique, provider_id text not null, name text not null,
 created_at timestamptz not null, last_seen timestamptz not null, active boolean not null, conflict boolean not null default false
);
create table public.event_binance_announced_pairs (
 external_id text not null, asset_id text not null references public.event_radar_assets, quote text not null,
 primary key(external_id,asset_id,quote)
);
alter table public.event_binance_candidates enable row level security;
alter table public.event_binance_announced_pairs enable row level security;
revoke all on public.event_binance_candidates,public.event_binance_announced_pairs from public,anon,authenticated;
grant select,insert,update on public.event_binance_candidates,public.event_binance_announced_pairs to service_role;
create index event_binance_announced_market on public.event_binance_announced_pairs(asset_id,quote);

alter function public.finish_event_radar_source(text,uuid,jsonb) rename to finish_event_radar_before_announced_pairs;
create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare saved boolean; r jsonb; sym text; id text; seen timestamptz;
begin
 saved:=public.finish_event_radar_before_announced_pairs(p_source,p_lease,p_result);
 if not saved or p_source<>'binance_directory' or p_result ? 'error' or not(p_result ? 'candidates')
  or (p_result->>'directoryComplete')::boolean is not true then return saved; end if;
 seen:=(p_result->>'observed')::timestamptz;
 if jsonb_typeof(p_result->'candidates')<>'array' or jsonb_array_length(p_result->'candidates')>5000 then raise exception 'invalid_binance_candidates'; end if;
 update public.event_binance_candidates set active=false where active;
 for r in select value from jsonb_array_elements(p_result->'candidates') loop
  sym:=r->>'symbol';
  if (length(sym) between 1 and 15 and sym!~'[[:cntrl:][:space:][:punct:]]' and sym=upper(sym)
   and r->>'providerId'~'^[1-9][0-9]{0,15}$' and length(r->>'name') between 1 and 120 and (r->>'name')!~'[<>[:cntrl:]]'
   and (r->>'created')::timestamptz<=seen) is not true then raise exception 'invalid_binance_candidate'; end if;
  id:=case when sym~'^[A-Z0-9]+$' then 'binance-'||lower(sym) else 'binance-utf8-'||encode(convert_to(sym,'UTF8'),'hex') end;
  insert into public.event_binance_candidates as c(symbol,asset_id,provider_id,name,created_at,last_seen,active)
  values(sym,id,r->>'providerId',r->>'name',(r->>'created')::timestamptz,seen,true)
  on conflict(symbol) do update set active=true,last_seen=excluded.last_seen,
   conflict=c.conflict or (c.provider_id,c.name,c.created_at) is distinct from (excluded.provider_id,excluded.name,excluded.created_at);
 end loop;
 -- A reused ticker must also suppress deliveries for the older instrument after launch.
 update public.event_binance_directory d set conflict=true from public.event_binance_candidates c
 where d.symbol=c.symbol and not d.conflict and (c.conflict or (c.provider_id,c.name,c.created_at) is distinct from (d.provider_id,d.name,d.created_at));
 if not(p_result ? 'retryAt') then
  update public.event_radar_source_state s set next_attempt_at=least(s.next_attempt_at,p.next_check)
  from (select min(greatest(seen+interval '5 minutes',(v.facts->>'effectiveAt')::timestamptz)) next_check
   from public.event_binance_announced_pairs ap join public.event_binance_directory d on d.asset_id=ap.asset_id and not d.conflict and not(ap.quote=any(d.quotes))
   join public.event_radar_releases e on e.source_id='binance_notices' and e.external_id=ap.external_id
   cross join lateral(select facts from public.event_radar_release_versions where event_id=e.id order by version desc limit 1) v
   where v.facts->>'status'='spot_listing' and not(v.facts ? 'listingFollowup') and (v.facts->>'effectiveAt')::timestamptz>seen-interval '48 hours') p
  where s.id=p_source and s.error_code is null and p.next_check is not null;
 end if;
 return true;
end $$;
revoke all on function public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_event_radar_source(text,uuid,jsonb) to service_role;

create or replace function public.read_binance_notice_directory() returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(rows) order by asset_id),'[]'::jsonb) from (
  select d.symbol,d.asset_id,d.name,d.created_at as created,d.provider_id as "providerId",d.quotes,d.listed,d.conflict,
   cardinality(d.quotes)=0 as pretrade, (select jsonb_object_agg(p.external_id,p.quotes) from (
    select external_id,array_agg(quote order by quote) as quotes from public.event_binance_announced_pairs where asset_id=d.asset_id group by external_id
   ) p) as announced
  from public.event_binance_directory d join public.event_radar_assets a on a.id=d.asset_id and a.enabled
  union all
  select c.symbol,c.asset_id,c.name,c.created_at,c.provider_id,'{}'::text[],false,c.conflict,true,null::jsonb
  from public.event_binance_candidates c where c.active and c.last_seen>now()-interval '2 hours'
  and not exists(select 1 from public.event_binance_directory d where d.symbol=c.symbol)
  and not exists(select 1 from public.event_radar_source_catalog s where s.id='binance_notices' and lower(c.symbol)=any(s.assets))
 ) rows
$$;

-- The adapter has matched the original Spot listing clause, name, pair and opening time.
-- Repeat the directory identity check within the same transaction as the event write.
create function public.record_binance_announced_pairs(p_item jsonb,p_seen timestamptz)
returns void language plpgsql security invoker set search_path='' as $$
declare r jsonb; c public.event_binance_candidates; d public.event_binance_directory;
 ext text:=p_item->>'externalId'; f jsonb:=p_item->'facts'; aid text; q text; pair_list jsonb;
begin
 if (p_item->>'directoryVerified'='true' and ext~'^[a-f0-9]{32}$'
  and p_item->>'url'='https://www.binance.com/en/support/announcement/detail/'||ext
  and f->>'status'='spot_listing' and (f->>'effectiveAt')::timestamptz>=(p_item->>'published')::timestamptz
  and jsonb_typeof(p_item->'plannedAssets')='array' and jsonb_array_length(p_item->'plannedAssets') between 1 and 128)
  is not true then raise exception 'invalid_binance_listing_evidence'; end if;
 perform 1 from public.event_radar_source_catalog where id='binance_notices' and enabled for update;
 if not found then raise exception 'disabled_binance_notices'; end if;
 for r in select value from jsonb_array_elements(p_item->'plannedAssets') loop
  aid:=r->>'id';
  select * into c from public.event_binance_candidates where asset_id=aid;
  select * into d from public.event_binance_directory where asset_id=aid;
  if (c.asset_id is not null and not c.conflict and (c.active and c.last_seen>now()-interval '2 hours' or d.asset_id=aid)
   and not coalesce(d.conflict,false) and c.created_at<=(p_item->>'published')::timestamptz
   and (c.symbol,c.provider_id,c.name,c.created_at)=(r->>'symbol',r->>'providerId',r->>'name',(r->>'created')::timestamptz)
   and (d.asset_id is null or (d.symbol,d.provider_id,d.name,d.created_at)=(c.symbol,c.provider_id,c.name,c.created_at))
   and (p_item->'assets') ? aid) is not true then raise exception 'unverified_binance_candidate'; end if;
  pair_list:=f->'noticeMarkets'->aid;
  if (jsonb_typeof(pair_list)='array' and jsonb_array_length(pair_list) between 1 and 32 and pair_list ? (f->'chartQuotes'->>aid)) is not true
   then raise exception 'unverified_binance_pair'; end if;
  insert into public.event_radar_assets(id,enabled,market_scope) values(aid,true,'crypto') on conflict do nothing;
  insert into public.event_binance_directory(symbol,asset_id,provider_id,name,created_at,quotes,listed,first_seen,last_seen)
   values(c.symbol,aid,c.provider_id,c.name,c.created_at,'{}',false,p_seen,p_seen) on conflict(symbol) do nothing;
  update public.event_radar_source_catalog set assets=array_append(assets,aid) where id='binance_notices' and not(aid=any(assets));
  for q in select jsonb_array_elements_text(pair_list) loop
   if (q~'^[A-Z0-9]{1,12}$' and q<>c.symbol) is not true then raise exception 'invalid_binance_announced_pair'; end if;
   insert into public.event_binance_announced_pairs values(ext,aid,q) on conflict do nothing;
  end loop;
 end loop;
end $$;
revoke all on function public.record_binance_announced_pairs(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.record_binance_announced_pairs(jsonb,timestamptz) to service_role;

create or replace function public.store_event_radar_before_foundation_supply(p_source text,p_item jsonb,p_seen timestamptz) returns text language plpgsql security invoker set search_path='' as $$
begin
 if p_source='binance_notices' and p_item ? 'plannedAssets' then
  perform public.record_binance_announced_pairs(p_item,p_seen);
 end if;
 if p_source='binance_notices' and p_item->'facts'->>'status'='review' and exists(
  select 1 from public.event_binance_announced_pairs p join public.event_radar_releases e on e.external_id=p.external_id and e.source_id=p_source
  cross join lateral(select source_updated_at from public.event_radar_release_versions where event_id=e.id order by version desc limit 1) v
  where p.external_id=p_item->>'externalId' and v.source_updated_at>=(p_item->>'updated')::timestamptz) then return 'unchanged'; end if;
 -- A worker still using its older fixed allowlist cannot retract an event matched by the full directory.
 if p_source='binance_notices' and not (p_item ? 'relatedListing') and coalesce((p_item->>'directoryVerified')::boolean,false)=false then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_item->>'externalId',3331));
  if exists(select 1 from public.event_radar_releases e join public.event_radar_links l on l.event_id=e.id
    where e.source_id=p_source and e.external_id=p_item->>'externalId' and l.asset_id like 'binance-%')
   then return 'unchanged'; end if;
 end if;
 if p_source='binance_notices' and exists(select 1 from jsonb_array_elements_text(p_item->'assets') a
  join public.event_binance_directory d on d.asset_id=a where d.conflict or (p_item->>'published')::timestamptz<d.created_at and d.asset_id like 'binance-%')
 then raise exception 'unverified_binance_asset'; end if;
 if p_source='binance_notices' and p_item->'facts'->>'status' in ('spot_listing','spot_pair_removal','delisting_notice') then
  if exists(select 1 from jsonb_array_elements_text(p_item->'assets') a
    join public.event_binance_directory d on d.asset_id=a and a like 'binance-%'
    where exists(select 1 from (select jsonb_array_elements_text(p_item->'facts'->'noticeMarkets'->a) quote
       union select p_item->'facts'->'chartQuotes'->>a) market where market.quote is not null and not(market.quote=any(d.quotes))
       and not (p_item->'facts'->>'status'='spot_listing' and exists(select 1 from public.event_binance_announced_pairs p
         where p.external_id=p_item->>'externalId' and p.asset_id=d.asset_id and p.quote=market.quote))))
   then raise exception 'unverified_binance_pair'; end if;
  if p_item->'facts' ? 'noticeProduct' and ((p_item->'facts'->>'noticeProduct'='bstocks'
     and p_item->'facts'->>'status'='spot_listing' and jsonb_typeof(p_item->'facts'->'effectiveAt')='string'
     and not exists(select 1 from jsonb_array_elements_text(p_item->'assets') a where not exists(
       select 1 from public.event_binance_directory d where d.asset_id=a and translate(d.name,'（）','()') like '%(bStocks)'))) is not true)
   then raise exception 'unverified_binance_product'; end if;
 end if;
 return public.store_event_radar_before_binance_directory(p_source,p_item,p_seen);
end $$;

create or replace function public.claim_listing_frame(p_source text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job record; key uuid:=gen_random_uuid();
begin
 if not pg_catalog.pg_try_advisory_xact_lock(82615013) then return null; end if;
 select e.id,l.asset_id,v.published_at,v.facts->'chartQuotes'->>l.asset_id as quote into job from public.event_radar_releases e
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_links l on l.event_id=e.id
 join lateral(select r.published_at,r.facts from public.event_radar_release_versions r where r.event_id=e.id order by r.version desc limit 1) v on true
 left join public.event_bithumb_frames b on b.event_id=e.id and b.asset_id=l.asset_id
 where e.source_id=p_source and p_source in ('upbit_notices','binance_notices') and v.facts->'chartQuotes' ? l.asset_id and v.facts->>'status'<>'review' and (b.quote_asset is distinct from v.facts->'chartQuotes'->>l.asset_id or not coalesce(b.complete,false) and (b.next_attempt is null or b.next_attempt<=now())) and (b.lease_until is null or b.lease_until<=now())
 and (p_source<>'binance_notices' or not exists(select 1 from public.event_binance_directory d
     where d.asset_id=l.asset_id and not ((v.facts->'chartQuotes'->>l.asset_id)=any(d.quotes))
     and exists(select 1 from public.event_binance_announced_pairs p where p.asset_id=d.asset_id and p.quote=v.facts->'chartQuotes'->>l.asset_id)))
 order by b.next_attempt nulls first,v.published_at desc,e.id,l.asset_id limit 1;
 if not found then return null; end if;
 insert into public.event_bithumb_frames as existing(event_id,asset_id,quote_asset,lease,lease_until) values(job.id,job.asset_id,job.quote,key,now()+interval '2 minutes')
 on conflict(event_id,asset_id) do update set bars=case when existing.quote_asset=job.quote then existing.bars else '{}'::jsonb end,
  checked_at=case when existing.quote_asset=job.quote then existing.checked_at end,complete=false,quote_asset=job.quote,lease=key,lease_until=excluded.lease_until;
 return jsonb_build_object('id',job.id,'asset',job.asset_id,'published',job.published_at,'lease',key,'source',p_source,'quote',job.quote);
end $$;

create or replace function public.claim_event_spot_week(p_venue text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job public.event_spot_weeks; last_closed timestamptz:=date_bin(interval '1 hour',now(),timestamptz '2000-01-03 00:00Z');
begin
 select * into job from public.event_spot_weeks
 where venue=p_venue and week_start<last_closed and coalesce(covered_until,week_start)<least(week_start+interval '168 hours',last_closed)
   and (next_attempt is null or next_attempt<=now()) and (lease_until is null or lease_until<=now())
 and (p_venue<>'binance' or not exists(select 1 from public.event_binance_directory d
     where d.asset_id=event_spot_weeks.asset and not(event_spot_weeks.quote=any(d.quotes))
     and exists(select 1 from public.event_binance_announced_pairs p where p.asset_id=d.asset_id and p.quote=event_spot_weeks.quote)))
 order by week_start desc,checked_at nulls first,asset,quote limit 1 for update skip locked;
 if not found then return null; end if;
 update public.event_spot_weeks set lease=gen_random_uuid(),lease_until=now()+interval '90 seconds'
 where (venue,asset,quote,week_start)=(job.venue,job.asset,job.quote,job.week_start) returning * into job;
 return jsonb_build_object('venue',job.venue,'asset',job.asset,'quote',job.quote,'week',job.week_start,'lease',job.lease,
   'start',coalesce(job.covered_until,job.week_start),'end',least(job.week_start+interval '168 hours',last_closed));
end $$;
notify pgrst,'reload schema';
