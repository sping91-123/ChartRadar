create or replace function public.event_asset_activity(p_sources text[])
returns jsonb language sql stable security invoker set search_path='' as $$
  with sources as (
    select c.id,c.assets,c.issuer_cik,c.interval_minutes,s.last_success,s.ok
    from public.event_radar_source_catalog c left join public.event_radar_source_state s on s.id=c.id
    where c.enabled and c.id=any(p_sources)
  ), checks as (
    select a.asset,max(s.last_success) checked,
      bool_or(s.ok is false or (s.last_success is not null and s.last_success < now()-make_interval(mins=>s.interval_minutes+5))) delayed,
      bool_or(s.last_success is null) missing
    from sources s cross join lateral unnest(s.assets) a(asset)
    where s.id not in ('binance_directory','upbit_directory')
    group by a.asset
  ), published as (
    select l.asset_id asset,max(v.published_at) published from public.event_radar_links l
    join public.event_radar_releases e on e.id=l.event_id join sources s on s.id=e.source_id
    join public.event_radar_release_versions v on v.event_id=e.id group by l.asset_id
    union all
    select s.assets[1],max(o.source_at) from public.event_radar_observations o join sources s on s.id=o.source_id
    where o.subject='sec:'||s.issuer_cik and o.facts?'form' group by s.assets[1]
  ), latest as (select asset,max(published) published from published group by asset)
  select coalesce(jsonb_object_agg(c.asset,jsonb_build_object('published',l.published,'checked',c.checked,'delayed',c.delayed,'missing',c.missing)),'{}'::jsonb)
  from checks c left join latest l using(asset)
$$;
revoke all on function public.event_asset_activity(text[]) from public,anon,authenticated;
grant execute on function public.event_asset_activity(text[]) to service_role;
notify pgrst,'reload schema';
