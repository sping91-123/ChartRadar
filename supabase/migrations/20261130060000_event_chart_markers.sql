-- A marker belongs to a verified asset and an enabled source. Expose the observed time when the original has no time of day.
create function public.related_event_chart_markers(p_asset text,p_current text,p_sources text[],p_start timestamptz,p_end timestamptz,p_limit integer)
returns table(id uuid,source text,title text,at_time timestamptz,time_basis text)
language sql stable security invoker set search_path='' as $$
 with candidates as (
  select e.id,e.source_id,v.tag,v.facts,
   case when v.facts->>'observationOnly'='true' or v.facts->>'dateOnly'='true' then e.first_seen_at
        else v.published_at end as marker_at,
   case when v.facts->>'observationOnly'='true' or v.facts->>'dateOnly'='true' then 'detected'
        when v.facts->>'documentSchedule'='true' then 'document'
        when v.facts->>'factor'='governance' then 'submitted'
        when v.facts->>'factor'='escrow' then 'ledger' else 'published' end as basis
  from public.event_radar_links l
  join public.event_radar_assets a on a.id=l.asset_id and a.enabled
  join public.event_radar_releases e on e.id=l.event_id
  join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
  join public.event_radar_release_versions v on v.event_id=e.id and v.version=1
  join lateral (select n.facts from public.event_radar_release_versions n where n.event_id=e.id order by version desc limit 1) latest on true
  where l.asset_id=p_asset and p_start<p_end and p_end-p_start<=interval '169 hours'
    and e.id::text<>p_current and ('sec-'||p_asset||'-'||e.external_id)<>p_current
    and coalesce(latest.facts->>'status','')<>'review' and coalesce(v.facts->>'status','')<>'review'
    and (v.facts->>'kind'<>'incident' or (v.facts->'timeline'->0->'assets') ? p_asset)
    and (v.facts->>'factor' is distinct from 'exchange_notice' or (v.facts->'noticeAssets') ? p_asset)
    and not exists(select 1 from public.event_binance_directory d where d.asset_id=l.asset_id and d.conflict)
    and not exists(select 1 from public.event_upbit_directory d where d.asset_id=l.asset_id and d.conflict)
 ) select id,source_id,left(coalesce(nullif(facts->>'title',''),case
    when source_id='op_foundation_supply' and facts->>'status'='observed' then 'OP 재단 유통량 보고 · '||(facts->>'asOfDate')
    when source_id='op_foundation_supply' and facts->>'status'='plan' then 'OP 회계연도 말 유통량 전망 · '||(facts->>'period')
    when source_id='sui_supply' then 'SUI 유통량 계획 · '||(facts->>'period')
    when facts->>'kind'='filing' then upper(p_asset)||' · '||tag||' 공시'
    when facts->>'kind'='incident' then '서비스 상태 공지 · '||tag
    else tag end),220),marker_at,basis from candidates
 where marker_at>=p_start and marker_at<=least(p_end,now())
 order by marker_at,id limit greatest(0,least(coalesce(p_limit,0),24))
$$;
revoke all on function public.related_event_chart_markers(text,text,text[],timestamptz,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.related_event_chart_markers(text,text,text[],timestamptz,timestamptz,integer) to service_role;
notify pgrst,'reload schema';
