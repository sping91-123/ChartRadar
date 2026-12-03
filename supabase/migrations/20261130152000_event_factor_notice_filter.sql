create function public.event_factor_cards_v3(p_sources text[],p_asset text,p_upcoming boolean,p_limit int,p_statuses text[])
returns table(id uuid,source text,asset text,tag text,facts jsonb,original text,observed timestamptz,updated timestamptz,published timestamptz,
 revision integer,change text,material_change text,had_correction boolean)
language sql stable security invoker set search_path='' as $$
 with latest as (
  select e.id,e.source_id,coalesce(p_asset,e.asset_id) asset_id,e.external_id,v.*,e.first_seen_at
  from public.event_radar_releases e
  join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
  join public.event_radar_assets a on a.id=e.asset_id and a.enabled
  cross join lateral (select s.* from public.event_radar_release_versions s where s.event_id=e.id order by version desc limit 1) v
  where (p_asset is null or exists(select 1 from public.event_radar_links l where l.event_id=e.id and l.asset_id=p_asset))
    and v.facts->>'kind'='factor'
    and (p_statuses is null or (v.facts->>'factor'='exchange_notice' and v.facts->>'status'=any(p_statuses)))
 ), dated as (
  select l.*,case when source_id='baby_unlocks' then greatest(date_trunc('month',now() at time zone 'UTC') at time zone 'UTC',((facts->>'fromMonth')||'-01')::date::timestamp at time zone 'UTC')
   when source_id='tia_unlocks' then (facts->>'endDate')::date::timestamp at time zone 'UTC'
   when facts ? 'period' then ((facts->>'period')||'-01')::date::timestamp at time zone 'UTC'
   else (facts->>'effectiveAt')::timestamptz end target,
   case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end activity
  from latest l
 ), available as (
  select d.* from dated d where not p_upcoming
   or (source_id='binance_notices' and facts->>'status'='spot_listing' and not(facts ? 'listingFollowup') and target>=now()
       and not exists(select 1 from public.event_radar_links l join public.event_binance_directory b on b.asset_id=l.asset_id and b.conflict
           where l.event_id=d.id and (p_asset is null or l.asset_id=p_asset)))
   or ((source_id in ('arb_vesting','atom_gov') or exists(select 1 from public.event_factor_snapshots s where s.source_id=d.source_id and d.external_id=any(s.external_ids)))
       and facts->>'status' in ('plan','scheduled','voting_period','observed')
       and case when source_id='tia_unlocks' then (facts->>'endDate')::date>=(now() at time zone 'UTC')::date
         when facts ? 'period' then facts->>'period'>=to_char(now() at time zone 'UTC','YYYY-MM') else target>=now() end)
 ), ranked as (
  select d.*,row_number() over(partition by source_id order by
   case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,
   case when p_upcoming then target end,case when not p_upcoming then activity end desc,
   case when source_id='bls_macro' then facts->>'period' end desc,id) rank from available d
 )
 select r.id,r.source_id,r.asset_id,r.tag,r.facts,r.source_url,r.first_seen_at,r.source_updated_at,r.published_at,
  r.version,r.change_kind,
  (select v.change_kind from public.event_radar_release_versions v where v.event_id=r.id and v.change_kind<>'metadata' order by v.version desc limit 1),
  exists(select 1 from public.event_radar_release_versions v where v.event_id=r.id and v.change_kind='correction')
 from ranked r where rank<=greatest(1,least(p_limit,50))
 order by case when p_upcoming then target end,case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,
  case when not p_upcoming then activity end desc,case when source_id='bls_macro' then facts->>'period' end desc,r.id
$$;
revoke all on function public.event_factor_cards_v3(text[],text,boolean,int,text[]) from public,anon,authenticated;
grant execute on function public.event_factor_cards_v3(text[],text,boolean,int,text[]) to service_role;

create or replace function public.event_factor_cards_v2(p_sources text[],p_asset text,p_upcoming boolean,p_limit int)
returns table(id uuid,source text,asset text,tag text,facts jsonb,original text,observed timestamptz,updated timestamptz,published timestamptz,
 revision integer,change text,material_change text,had_correction boolean)
language sql stable security invoker set search_path='' as $$
 select * from public.event_factor_cards_v3(p_sources,p_asset,p_upcoming,p_limit,null)
$$;
notify pgrst,'reload schema';
