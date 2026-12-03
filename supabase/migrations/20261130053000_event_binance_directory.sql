-- Binance asset metadata supplies an exchange ID and creation date. Spot pairs alone do not identify a token.
create table public.event_binance_directory (
 symbol text primary key,asset_id text not null unique references public.event_radar_assets,
 provider_id text not null check(provider_id~'^[1-9][0-9]{0,15}$'),name text not null,created_at timestamptz not null,
 quotes text[] not null,listed boolean not null,conflict boolean not null default false,first_seen timestamptz not null,last_seen timestamptz not null
);
alter table public.event_binance_directory enable row level security;
revoke all on public.event_binance_directory from public,anon,authenticated;
grant select,insert,update on public.event_binance_directory to service_role;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values('binance_directory','{}','directory',60);

create function public.read_binance_notice_directory() returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('symbol',d.symbol,'asset_id',d.asset_id,'name',d.name,'created',d.created_at,
  'quotes',d.quotes,'listed',d.listed,'conflict',d.conflict) order by d.asset_id),'[]'::jsonb)
 from public.event_binance_directory d join public.event_radar_assets a on a.id=d.asset_id and a.enabled
$$;
revoke all on function public.read_binance_notice_directory() from public,anon,authenticated;
grant execute on function public.read_binance_notice_directory() to service_role;

alter function public.finish_event_radar_source(text,uuid,jsonb) rename to finish_event_radar_before_binance_directory;
create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare saved boolean; r jsonb; sym text; target_id text; existing_ids text[]; markets text[]; seen timestamptz;
begin
 saved:=public.finish_event_radar_before_binance_directory(p_source,p_lease,p_result);
 if not saved or p_source<>'binance_directory' or p_result ? 'error' or (p_result->>'directoryComplete')::boolean is not true then return saved; end if;
 seen:=(p_result->>'observed')::timestamptz;
 if seen is null or seen>clock_timestamp()+interval '5 minutes' or jsonb_array_length(p_result->'items') not between 1 and 5000 then raise exception 'invalid_binance_snapshot'; end if;
 select assets into strict existing_ids from public.event_radar_source_catalog where id='binance_notices' for update;
 for r in select value from jsonb_array_elements(p_result->'items') loop
   sym:=r->>'symbol';
   select array_agg(distinct q order by q) into markets from jsonb_array_elements_text(r->'quotes') q;
   if (length(sym) between 1 and 15 and sym!~'[[:cntrl:][:space:][:punct:]]' and sym=upper(sym)
     and r->>'providerId'~'^[1-9][0-9]{0,15}$' and length(r->>'name') between 1 and 120 and (r->>'name')!~'[<>[:cntrl:]]'
     and (r->>'created')::timestamptz<=seen and jsonb_typeof(r->'listed')='boolean' and cardinality(markets)>0
     and not exists(select 1 from unnest(markets) q where q!~'^[A-Z0-9]{1,12}$')) is not true then raise exception 'invalid_binance_asset'; end if;
   target_id:=case when lower(sym)=any(existing_ids) then lower(sym)
     when sym~'^[A-Z0-9]+$' then 'binance-'||lower(sym) else 'binance-utf8-'||encode(convert_to(sym,'UTF8'),'hex') end;
   insert into public.event_radar_assets(id,enabled,market_scope) values(target_id,true,'crypto') on conflict do nothing;
   insert into public.event_binance_directory as d(symbol,asset_id,provider_id,name,created_at,quotes,listed,first_seen,last_seen)
    values(sym,target_id,r->>'providerId',r->>'name',(r->>'created')::timestamptz,markets,(r->>'listed')::boolean,seen,seen)
    on conflict(symbol) do update set last_seen=excluded.last_seen,listed=excluded.listed,
     conflict=d.conflict or (d.provider_id,d.name,d.created_at) is distinct from (excluded.provider_id,excluded.name,excluded.created_at),
     quotes=case when (d.provider_id,d.name,d.created_at)=(excluded.provider_id,excluded.name,excluded.created_at) then excluded.quotes else d.quotes end;
 end loop;
 update public.event_binance_directory set listed=false where listed and last_seen<seen;
 update public.event_radar_source_catalog set assets=array(select distinct x from unnest(existing_ids||
   array(select d.asset_id from public.event_binance_directory d where not d.conflict)) x order by x) where id='binance_notices';
 return true;
end $$;
revoke all on function public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_event_radar_source(text,uuid,jsonb) to service_role;

alter view public.event_radar_eligible rename to event_radar_before_binance_eligible;
create view public.event_radar_eligible with (security_invoker=true) as select e.* from public.event_radar_before_binance_eligible e
 where e.source_id<>'binance_notices' or not exists(select 1 from public.event_binance_directory d where d.asset_id=e.asset_id and d.conflict);
revoke all on public.event_radar_eligible from public,anon,authenticated;
grant select on public.event_radar_eligible to service_role;

alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_before_binance_directory;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz) returns text language plpgsql security invoker set search_path='' as $$
begin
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
    where exists(select 1 from jsonb_array_elements_text(p_item->'facts'->'noticeMarkets'->a) q where not(q=any(d.quotes)))
     or (p_item->'facts'->'chartQuotes') ? a and not((p_item->'facts'->'chartQuotes'->>a)=any(d.quotes)))
   then raise exception 'unverified_binance_pair'; end if;
  if p_item->'facts' ? 'noticeProduct' and ((p_item->'facts'->>'noticeProduct'='bstocks'
     and p_item->'facts'->>'status'='spot_listing' and jsonb_typeof(p_item->'facts'->'effectiveAt')='string'
     and not exists(select 1 from jsonb_array_elements_text(p_item->'assets') a where not exists(
       select 1 from public.event_binance_directory d where d.asset_id=a and translate(d.name,'（）','()') like '%(bStocks)'))) is not true)
   then raise exception 'unverified_binance_product'; end if;
 end if;
 return public.store_event_radar_before_binance_directory(p_source,p_item,p_seen);
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

-- A single Binance pair-removal notice can cover dozens of supported instruments.
create or replace function public.store_event_radar_listing_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 f jsonb:=p_item->'facts'; ext text:=p_item->>'externalId'; link text:=p_item->>'url'; stage text:=f->>'status';
 posted timestamptz:=(p_item->>'published')::timestamptz; updated timestamptz:=(p_item->>'updated')::timestamptz;
 ids text[]; eid uuid; prev public.event_radar_release_versions; queued public.event_bithumb_review; change text;
begin
 if p_source not in ('bithumb_notices','upbit_notices','binance_notices') then return public.store_event_radar_prior_fact(p_source,p_item,p_seen); end if;
 if ((case p_source
   when 'bithumb_notices' then ext~'^[1-9][0-9]{0,11}$' and link='https://feed.bithumb.com/notice/'||ext
   when 'upbit_notices' then ext~'^([a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}|[1-9][0-9]{0,11})$' and link='https://www.upbit.com/service_center/notice?id='||ext||'&view=share'
   when 'binance_notices' then ext~'^[a-f0-9]{32}$' and link='https://www.binance.com/en/support/announcement/detail/'||ext end) and f->>'kind'='factor' and f->>'factor'='exchange_notice'
  and length(f->>'title') between 1 and 300 and length(f::text)<(case when p_source='binance_notices' then 32000 else 3000 end) and f->>'importance' in ('normal','high')
  and jsonb_typeof(p_item->'assets')='array' and p_seen is not null and posted<=updated and updated<=p_seen+interval '5 minutes'
  and (f->>'noticeModifiedAt')::timestamptz<=updated and stage in ('spot_listing','spot_pair_removal','review','unrelated','notice_revision','krw_listing','delisting_notice','warning','warning_extended','warning_lifted',
   'wallet_resumption_notice','deposit_resumption_notice','withdrawal_resumption_notice','wallet_pause_notice','deposit_pause_notice','withdrawal_pause_notice')) is not true
 then raise exception 'invalid_bithumb_notice'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(ext,3331));
 select * into queued from public.event_bithumb_review where external_id=ext and source_id=p_source;
 select id into eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 if updated<greatest(queued.source_updated_at,prev.source_updated_at) then return 'unchanged'; end if;
 if stage in ('review','unrelated') then
   if stage='review' or eid is not null then
     insert into public.event_bithumb_review values(ext,f->>'title',posted,updated,p_seen,p_source)
     on conflict(source_id,external_id) do update set title=excluded.title,source_updated_at=excluded.source_updated_at;
   elsif queued.external_id is not null then delete from public.event_bithumb_review where external_id=ext and source_id=p_source; end if;
   if eid is null then return 'unchanged'; end if;
   ids:=array(select asset_id from public.event_radar_links where event_id=eid order by asset_id);
   f:=f||jsonb_build_object('status','review','importance','normal','noticeAssets',ids);
 else
   ids:=array(select distinct a from jsonb_array_elements_text(p_item->'assets') a order by a);
   if p_source='upbit_notices' and exists(select 1 from public.event_upbit_directory d where d.asset_id=any(ids) and d.conflict)
    or cardinality(ids) not between 1 and (case when p_source='binance_notices' then 128 else 12 end) or f->'noticeAssets' is distinct from to_jsonb(ids)
    or not exists(select 1 from public.event_radar_source_catalog c where c.id=p_source and c.enabled and ids<@c.assets)
    or exists(select 1 from unnest(ids) a where not exists(select 1 from public.event_radar_assets s where s.id=a and s.enabled))
    then raise exception 'unverified_bithumb_asset'; end if;
 end if;
 if p_source<>'bithumb_notices' and stage not in ('review','unrelated') then
   if stage not in ('spot_listing','spot_pair_removal','delisting_notice') or
      jsonb_typeof(f->'chartQuotes') is distinct from 'object' or jsonb_typeof(f->'noticeMarkets') is distinct from 'object' or
      exists(select 1 from unnest(ids) a where jsonb_typeof(f->'noticeMarkets'->a) is distinct from 'array'
        or (stage<>'delisting_notice' or (f->'chartQuotes') ? a) and not coalesce((f->'chartQuotes'->>a)~'^[A-Z0-9]{1,12}$',false)
        or stage<>'delisting_notice' and not ((f->'noticeMarkets'->a) ? (f->'chartQuotes'->>a))) then raise exception 'invalid_notice_markets'; end if;
 end if;
 if prev.version is not null and f=prev.facts then return 'unchanged'; end if;
 if prev.version is not null and p_source<>'binance_notices' and updated=prev.source_updated_at and f->>'status'<>'review' and prev.facts->>'status'<>'review' then return 'conflict'; end if;
 if stage not in ('review','unrelated') then delete from public.event_bithumb_review where external_id=ext and source_id=p_source; end if;
 if eid is null then
   insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at)
    values(p_source,ext,ids[1],coalesce(queued.first_seen_at,p_seen)) returning id into eid;
 else
   update public.event_radar_releases set asset_id=ids[1] where id=eid;
 end if;
 change:=case when prev.version is null then 'first' when f->'noticeAssets' is distinct from prev.facts->'noticeAssets'
   or stage='notice_revision' and f->>'title'<>prev.facts->>'title' then 'correction'
   when f->'noticeMarkets' is distinct from prev.facts->'noticeMarkets' or f->'terms' is distinct from prev.facts->'terms' then 'update'
   when f->>'status'<>prev.facts->>'status' then 'update' else 'metadata' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,(case p_source when 'upbit_notices' then '업비트' when 'binance_notices' then '바이낸스' else '빗썸' end)||' 공지 '||ext,link,coalesce(prev.published_at,queued.published_at,posted),updated,p_seen,change,
  coalesce((p_item->>'live')::boolean,false) and (p_source<>'binance_notices' or prev.version is null or updated>prev.source_updated_at) and stage not in ('review','unrelated') and queued.external_id is null, f,updated);
 delete from public.event_radar_links where event_id=eid and not(asset_id=any(ids));
 insert into public.event_radar_links select eid,unnest(ids) on conflict do nothing;
 return change;
end $$;
notify pgrst,'reload schema';
