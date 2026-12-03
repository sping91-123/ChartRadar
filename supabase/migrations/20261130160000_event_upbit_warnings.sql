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
   if (stage not in ('spot_listing','spot_pair_removal','delisting_notice') and not (p_source='upbit_notices' and stage in ('warning','warning_extended','warning_lifted'))) or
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
