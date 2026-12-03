-- KRW-XTZ is listed as 테조스 / Tezos by the official Bithumb spot market directory.
insert into public.event_radar_assets(id,enabled,market_scope) values('xtz',true,'crypto') on conflict(id) do nothing;
update public.event_radar_source_catalog set assets=array_append(assets,'xtz')
 where id='bithumb_notices' and not ('xtz'=any(assets));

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
       select 1 from public.event_binance_directory d where d.asset_id=a and translate(d.name,'（）','()') ~ '.+\(bStocks\)( - HK [0-9]{5})?$'))) is not true)
   then raise exception 'unverified_binance_product'; end if;
 end if;
 return public.store_event_radar_before_binance_directory(p_source,p_item,p_seen);
end $$;
notify pgrst,'reload schema';
