-- Preserve an exchange-local identity even when a stock, or a token elsewhere, uses the same ticker.
create table public.event_upbit_directory (
 symbol text primary key check(symbol~'^[A-Z0-9]{1,12}$'),asset_id text not null unique references public.event_radar_assets,
 name text not null,alias text not null,quotes text[] not null,listed boolean not null,conflict boolean not null default false,
 first_seen timestamptz not null,last_seen timestamptz not null
);
alter table public.event_upbit_directory enable row level security;
revoke all on public.event_upbit_directory from public,anon,authenticated;
grant select,insert,update on public.event_upbit_directory to service_role;
grant insert(id,enabled,market_scope) on public.event_radar_assets to service_role;
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values('upbit_directory','{}','directory',60);

create function public.read_upbit_notice_directory() returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('symbol',d.symbol,'name',d.name,'alias',d.alias,'asset_id',d.asset_id,'quotes',d.quotes,'listed',d.listed,'conflict',d.conflict) order by d.asset_id),'[]'::jsonb)
 from public.event_upbit_directory d join public.event_radar_assets a on a.id=d.asset_id and a.enabled
$$;
revoke all on function public.read_upbit_notice_directory() from public,anon,authenticated;
grant execute on function public.read_upbit_notice_directory() to service_role;

alter function public.finish_event_radar_source(text,uuid,jsonb) rename to finish_event_radar_before_directory;
create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare saved boolean; r jsonb; sym text; target_id text; old_ids text[]; seen timestamptz; markets text[];
begin
 saved:=public.finish_event_radar_before_directory(p_source,p_lease,p_result);
 if not saved or p_source<>'upbit_directory' or p_result ? 'error' or (p_result->>'directoryComplete')::boolean is not true then return saved; end if;
 seen:=(p_result->>'observed')::timestamptz;
 if seen is null or seen>clock_timestamp()+interval '5 minutes' or jsonb_array_length(p_result->'items') not between 1 and 5000 then raise exception 'invalid_upbit_snapshot'; end if;
 select assets into strict old_ids from public.event_radar_source_catalog where id='upbit_notices' for update;
 for r in select value from jsonb_array_elements(p_result->'items') loop
   sym:=r->>'symbol';
   select array_agg(distinct q order by q) into markets from jsonb_array_elements_text(r->'quotes') q;
   if (sym~'^[A-Z0-9]{1,12}$' and length(r->>'name') between 1 and 120 and length(r->>'alias') between 1 and 120
     and not ((r->>'name')||(r->>'alias') ~ '[<>[:cntrl:]]') and cardinality(markets)>0
     and markets<@array['BTC','KRW','USDT']) is not true then raise exception 'invalid_upbit_market'; end if;
   target_id:=case when lower(sym)=any(old_ids) then lower(sym) else 'upbit-'||lower(sym) end;
   insert into public.event_radar_assets(id,enabled,market_scope) values(target_id,true,'crypto') on conflict do nothing;
   insert into public.event_upbit_directory as d(symbol,asset_id,name,alias,quotes,listed,first_seen,last_seen)
     values(sym,target_id,r->>'name',r->>'alias',markets,true,seen,seen)
     on conflict(symbol) do update set last_seen=excluded.last_seen,listed=true,
       conflict=d.conflict or (d.name,d.alias) is distinct from (excluded.name,excluded.alias),
       quotes=case when (d.name,d.alias)=(excluded.name,excluded.alias) then excluded.quotes else d.quotes end;
 end loop;
 update public.event_upbit_directory set listed=false where listed and last_seen<seen;
 update public.event_radar_source_catalog set assets=array(select distinct x from unnest(old_ids||array(select d.asset_id from public.event_upbit_directory d where not d.conflict)) x order by x) where id='upbit_notices';
 return true;
end $$;
revoke all on function public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_event_radar_source(text,uuid,jsonb) to service_role;

create or replace view public.event_radar_eligible with (security_invoker=true) as
 select q.*,'crypto'::text as device_market,'crypto'::text as budget_market from public.event_radar_coin_eligible q
 where q.source_id<>'upbit_notices' or not exists(select 1 from public.event_upbit_directory d where d.asset_id=q.asset_id and d.conflict)
 union all
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,r.facts,r.change_kind,r.published_at,r.live_observation,r.published_at,
   'stocks'::text,'global'::text
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled and a.market_scope='stocks'
 join public.event_radar_releases e on e.asset_id=a.id and e.source_id in ('filings_'||a.id,'ownership_'||a.id)
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id and r.version=1 and r.facts->>'kind'='filing'
 where (case when e.source_id='ownership_'||a.id then s.filing_ownership when right(r.tag,2)='/A' then s.filing_amendments when r.tag in ('8-K','6-K') then s.filing_current else s.filing_reports end)
   and (s.minimum='normal' or r.facts->>'importance'='high')
   and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
     or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
   and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
   and public.event_user_has_stock_access(s.user_id);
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
  and length(f->>'title') between 1 and 300 and length(f::text)<3000 and f->>'importance' in ('normal','high')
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
    or cardinality(ids) not between 1 and 12 or f->'noticeAssets' is distinct from to_jsonb(ids)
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
