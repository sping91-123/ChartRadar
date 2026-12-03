create or replace function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 ext text:=p_item->>'externalId'; tag_value text:=p_item->>'tag'; link text:=p_item->>'url'; fact jsonb:=p_item->'facts';
 v_asset_ids text[]; old_assets text[]; eid uuid; prev public.event_radar_release_versions; change text;
 pub timestamptz:=(p_item->>'published')::timestamptz; upd timestamptz:=(p_item->>'updated')::timestamptz;
 metadata_enrichment boolean:=false;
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
 if p_source='coinbase_status' and upd=prev.source_updated_at and pub=prev.published_at and tag_value=prev.tag and link=prev.source_url
   and v_asset_ids=old_assets and fact-'timeline'=prev.facts-'timeline' and jsonb_array_length(fact->'timeline')>0
   and not exists(select 1 from jsonb_array_elements(prev.facts->'timeline') el where el ? 'highAssets')
   and not exists(select 1 from jsonb_array_elements(fact->'timeline') el where jsonb_typeof(el->'highAssets') is distinct from 'array')
   and (select jsonb_agg(el-'highAssets' order by pos) from jsonb_array_elements(fact->'timeline') with ordinality points(el,pos))=prev.facts->'timeline' then
   metadata_enrichment:=true;
 end if;
 if prev.version is not null and upd<=prev.source_updated_at and not metadata_enrichment then
   if upd=prev.source_updated_at and (fact<>prev.facts or pub<>prev.published_at or tag_value<>prev.tag or v_asset_ids is distinct from old_assets) then return 'conflict'; end if;
   return 'unchanged';
 end if;
 change:=case when metadata_enrichment then 'metadata' when prev.version is null then 'first' when tag_value<>prev.tag and fact->>'kind'='release' then 'tag_changed'
   when fact->>'status'='withdrawn' and fact->>'status' is distinct from prev.facts->>'status' then 'correction'
   when fact->>'kind'='incident' and (fact->'timeline'->-1->'assets') is distinct from (prev.facts->'timeline'->-1->'assets') then 'update'
   when fact->>'kind'='incident' and fact->'timeline'->-1->'highAssets' is distinct from prev.facts->'timeline'->-1->'highAssets' then 'update'
   when (fact->>'status',fact->>'importance',v_asset_ids) is distinct from (prev.facts->>'status',prev.facts->>'importance',old_assets) then 'update' else 'metadata' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,tag_value,link,pub,upd,p_seen,change,not metadata_enrichment and coalesce((p_item->>'live')::boolean,false),fact,fact_time);
 delete from public.event_radar_links where event_id=eid and not(asset_id=any(v_asset_ids));
 insert into public.event_radar_links select eid,unnest(v_asset_ids) on conflict do nothing;
 return change;
end $$;
