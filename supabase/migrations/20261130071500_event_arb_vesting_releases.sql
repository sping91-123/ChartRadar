-- An executed release is identified by its canonical transaction and release log index.
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes)
values ('arb_vesting_releases','{arb}','event',10);

alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_before_arb_releases;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 f jsonb:=p_item->'facts'; tx text:=f->>'tx'; ext text:=p_item->>'externalId';
 at_time timestamptz:=(p_item->>'published')::timestamptz; eid uuid; prev public.event_radar_release_versions;
begin
 if p_source<>'arb_vesting_releases' then return public.store_event_radar_before_arb_releases(p_source,p_item,p_seen); end if;
 if (p_item->'assets'='["arb"]'::jsonb and p_item->>'tag'='ARB' and tx~'^0x[a-f0-9]{64}$'
   and p_item->>'url'='https://arbiscan.io/tx/'||tx and p_seen is not null and at_time<=p_seen and at_time=(p_item->>'updated')::timestamptz
   and f->>'kind'='factor' and f->>'factor'='vesting_release' and f->>'status'='executed' and f->>'importance'='normal'
   and f->'chainId'='42161'::jsonb and f->>'blockHash'~'^0x[a-f0-9]{64}$' and f->>'height'~'^[1-9][0-9]{0,14}$'
   and f->>'owner'='0x15533b77981cda0f85c4f9a485237df4285d6844' and f->>'tokenContract'='0x912ce59144191c1204e64559fe8253a0e49e6548'
   and f->>'destination'~'^0x[a-f0-9]{40}$' and f->>'destination' not in (f->>'owner','0x0000000000000000000000000000000000000000')
   and jsonb_typeof(f->'releaseIndex')='number' and f->>'releaseIndex'~'^(0|[1-9][0-9]{0,7})$'
   and jsonb_typeof(f->'transferIndex')='number' and (f->>'releaseIndex')::int+1=(f->>'transferIndex')::int
   and ext=tx||':'||(f->>'releaseIndex') and f->>'amount'~'^(0|[1-9][0-9]{0,11})([.][0-9]{1,18})?$' and (f->>'amount')::numeric>0
   and exists(select 1 from public.event_radar_source_catalog c join public.event_radar_assets a on a.id='arb' and a.enabled
    where c.id=p_source and c.enabled and c.assets=array['arb'])
  ) is not true then raise exception 'invalid_arb_release'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source||ext,42161));
 select id into eid from public.event_radar_releases where source_id=p_source and external_id=ext;
 if eid is not null then
  select * into strict prev from public.event_radar_release_versions where event_id=eid and version=1;
  if prev.facts<>f or prev.published_at<>at_time then raise exception 'conflicting_arb_release'; end if;
  return 'unchanged';
 end if;
 insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at) values(p_source,ext,'arb',p_seen) returning id into eid;
 insert into public.event_radar_links(event_id,asset_id) values(eid,'arb');
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,1,'ARB',p_item->>'url',at_time,at_time,p_seen,'first',coalesce((p_item->>'live')::boolean,false) and at_time>=p_seen-interval '1 hour'
   and exists(select 1 from public.event_radar_source_state where id=p_source and page_etag like 'arb-v1:%' and covered_until<=at_time),f,at_time);
 return 'first';
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

create or replace function public.set_event_radar_preferences_v3(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_factors and (p_asset not in ('atom','xrp') and not exists(select 1 from public.event_radar_source_catalog c where c.id in ('arb_vesting_releases','baby_unlocks','tia_unlocks','op_foundation_supply') and c.enabled and p_asset=any(c.assets)) or not public.exchange_user_has_coin_pro(p_owner)) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v2(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents);
 if result='ok' then update public.event_radar_alert_settings set factor_alerts=p_factors where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;

create or replace view public.event_radar_coin_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'factor' then (r.facts->>'factor'='exchange_notice' and (case e.source_id when 'upbit_notices' then s.upbit_alerts when 'binance_notices' then s.binance_alerts when 'bithumb_notices' then s.bithumb_alerts else false end) and r.facts->>'status'<>'review' and r.change_kind in ('first','update','correction')) or s.factor_alerts and ((r.facts->>'factor'='escrow' and r.facts->>'status' in ('executed','cancelled')) or (e.source_id='arb_vesting_releases' and s.asset_id='arb' and r.facts->>'status'='executed') or r.facts->>'factor'='governance' or e.source_id in ('baby_unlocks','tia_unlocks','op_foundation_supply') and r.facts->>'status' in ('plan','unavailable') and s.asset_id=any(c.assets)) and r.change_kind in ('first','update','correction')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);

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
        when v.facts->>'factor' in ('escrow','vesting_release') then 'ledger' else 'published' end as basis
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
    when source_id='arb_vesting_releases' then 'ARB 재단 베스팅 지급'
    when source_id='sui_supply' then 'SUI 유통량 계획 · '||(facts->>'period')
    when left(source_id,10)='ownership_' then '내부자 거래 신고 · '||tag
    when facts->>'kind'='filing' then 'SEC 기업 공시 · '||tag
    when facts->>'kind'='incident' then '서비스 상태 공지 · '||tag
    else tag end),220),marker_at,basis from candidates
 where marker_at>=p_start and marker_at<=least(p_end,now())
 order by marker_at,id limit greatest(0,least(coalesce(p_limit,0),24))
$$;
notify pgrst,'reload schema';
