-- Shared events retain their original UUID when a schedule is executed or revised.
insert into public.event_radar_assets(id,enabled,market_scope) values ('sui',true,'crypto'),('arb',true,'crypto'),('macro',true,'crypto');
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('bls_macro','{macro}','event',360),('filings_etp_ibit','{btc}','event',30),('filings_etp_etha','{eth}','event',30),
 ('arb_vesting','{arb}','event',360),('xrp_escrows','{xrp}','event',30),('sui_supply','{sui}','event',360),('avax_stake','{avax}','event',60),
 ('atom_gov','{atom}','event',15),('fed_monetary','{macro}','event',15),('tokenomist_cliffs','{sui,avax,sol,fil}','event',360);

alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_official_fact;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 f jsonb:=p_item->'facts'; k text:=f->>'factor'; stage text:=f->>'status'; ext text:=p_item->>'externalId';
 link text:=p_item->>'url'; asset text:=p_item->'assets'->>0; eid uuid; prev public.event_radar_release_versions;
 published timestamptz:=(p_item->>'published')::timestamptz; updated timestamptz:=(p_item->>'updated')::timestamptz;
 effective timestamptz; change text;
begin
 if p_source not in ('bls_macro','filings_etp_ibit','filings_etp_etha','arb_vesting','xrp_escrows','sui_supply','avax_stake','atom_gov','fed_monetary','tokenomist_cliffs') then
   return public.store_event_radar_official_fact(p_source,p_item,p_seen);
 end if;
 if f->>'kind' is distinct from 'factor' or jsonb_array_length(p_item->'assets') is distinct from 1
   or not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled and asset=any(assets))
   or not exists(select 1 from public.event_radar_assets where id=asset and enabled)
   or p_seen is null or published is null or updated is null or greatest(published,updated)>p_seen+interval '5 minutes'
   or length(f::text)>5000 or length(coalesce(p_item->>'tag','')) not between 1 and 180
   or coalesce(f->>'importance','') not in ('normal','high') then raise exception 'invalid_factor'; end if;
 if (case (case when p_source in ('filings_etp_ibit','filings_etp_etha') then 'etp' else p_source end)
  when 'etp' then k='etp' and stage='filed' and ext~'^\d{10}-\d{2}-\d{6}$'
    and f->>'accession'=ext and f->>'fund'=case p_source when 'filings_etp_ibit' then 'IBIT' else 'ETHA' end
    and f->>'form'~'^(8-K|10-Q|10-K|6-K|20-F|40-F)(/A)?$'
    and link~('^https://www\.sec\.gov/Archives/edgar/data/'||case p_source when 'filings_etp_ibit' then '1980994' else '2000638' end||'/'||replace(ext,'-','')||'/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.html?$')
  when 'bls_macro' then k='statistics' and stage='observed' and ext~'^20[0-9]{2}-(0[1-9]|1[0-2])$' and f->>'period'=ext
    and link='https://www.bls.gov/data/' and jsonb_typeof(f->'metrics')='object' and f->'metrics'<>'{}'::jsonb and not exists (
     select 1 from jsonb_each_text(f->'metrics') m where m.key not in ('CUSR0000SA0','CUSR0000SA0L1E','WPSFD4','WPSFD49116','LNS14000000','CES0000000001','CES0500000003') or m.value is null or m.value !~ '^[0-9]+(\.[0-9]+)?$')
  when 'arb_vesting' then k='vesting' and stage='observed' and ext='0x15533b77981cda0f85c4f9a485237df4285d6844'
    and link='https://arbiscan.io/address/'||ext||'#readContract' and f->>'blockHash'~'^0x[a-fA-F0-9]{64}$'
    and f->>'height'~'^[0-9]+$' and f->>'amount'~'^[0-9]+(\.[0-9]{1,18})?$' and f->>'vested'~'^[0-9]+(\.[0-9]{1,18})?$'
    and f->>'released'~'^[0-9]+(\.[0-9]{1,18})?$' and (f->>'vested')::numeric-(f->>'released')::numeric=(f->>'amount')::numeric and f ? 'effectiveAt'
  when 'xrp_escrows' then k='escrow' and stage in ('scheduled','executed','cancelled') and ext~'^[A-F0-9]{64}$'
    and f->>'objectId'=ext and f->>'tx'~'^[A-F0-9]{64}$' and link='https://livenet.xrpl.org/transactions/'||(f->>'tx')
    and f->>'owner'~'^r[1-9A-HJ-NP-Za-km-z]{24,34}$' and f->>'destination'~'^r[1-9A-HJ-NP-Za-km-z]{24,34}$'
    and f->>'amount'~'^[0-9]{1,16}(\.[0-9]{1,6})?$' and f->>'height'~'^[0-9]+$' and f ? 'effectiveAt'
  when 'sui_supply' then k='circulation' and stage='plan' and ext~'^20[0-9]{2}-(0[1-9]|1[0-2])$' and f->>'period'=ext
    and f->>'amount'~'^[0-9]{1,11}(\.[0-9]+)?$' and link='https://www.sui.io/token-schedule'
  when 'avax_stake' then k='stake' and stage='scheduled' and ext~'^[1-9A-HJ-NP-Za-km-z]{45,55}$'
    and link='https://subnets.avax.network/p-chain/tx/'||ext and f->>'amount'~'^[0-9]+(\.[0-9]{1,9})?$' and f ? 'effectiveAt'
  when 'atom_gov' then k='governance' and stage in ('passed','rejected','failed','deposit_period','voting_period')
    and ext~'^[0-9]+$' and link='https://rest.cosmos.directory/cosmoshub/cosmos/gov/v1/proposals/'||ext
  when 'fed_monetary' then k='monetary' and stage='published' and ext~'^monetary[0-9]{8}[a-z]$'
    and link='https://www.federalreserve.gov/newsevents/pressreleases/'||ext||'.htm'
  when 'tokenomist_cliffs' then k='cliff' and stage in ('plan','unavailable') and asset=case ext when 'avalanche' then 'avax' when 'solana' then 'sol' when 'filecoin' then 'fil' when 'sui' then 'sui' end
    and link='https://tokenomist.ai/'||ext and (stage='unavailable' or f->>'period'~'^20[0-9]{2}-(0[1-9]|1[0-2])$' and f->>'amount'~'^[0-9]+(\.[0-9]+)?$')
 end) is not true then raise exception 'unverified_factor'; end if;
 effective:=(f->>'effectiveAt')::timestamptz;
 insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at) values(p_source,ext,asset,p_seen) on conflict do nothing;
 select id into strict eid from public.event_radar_releases where source_id=p_source and external_id=ext for update;
 select * into prev from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 if prev.version is null and stage='unavailable' then
   delete from public.event_radar_releases where id=eid;
   return 'unchanged';
 end if;
 if prev.version is not null then
   if (f-'height')=(prev.facts-'height') and link=prev.source_url then return 'unchanged'; end if;
   if updated<prev.source_updated_at or (k='escrow' and prev.facts->>'status' in ('executed','cancelled') and stage='scheduled') then return 'unchanged'; end if;
   if updated=prev.source_updated_at then return 'conflict'; end if;
   published:=prev.published_at;
 end if;
 change:=case when prev.version is null then 'first' when k in ('cliff','circulation','statistics') or stage='cancelled' then 'correction' else 'update' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,coalesce(prev.version,0)+1,p_item->>'tag',link,published,updated,p_seen,change,
   coalesce((p_item->>'live')::boolean,false) and (k='governance' or k='escrow' and stage in ('executed','cancelled')),
   f,case when k='governance' and stage in ('passed','rejected','failed') then least(effective,updated) else updated end);
 insert into public.event_radar_links values(eid,asset) on conflict do nothing;
 return change;
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

alter table public.event_radar_alert_settings add column factor_alerts boolean not null default false;
create function public.set_event_radar_preferences_v3(p_owner uuid,p_asset text,p_releases boolean,p_corrections boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_security boolean,p_incidents boolean,p_factors boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_factors and (p_asset not in ('atom','xrp') or not public.exchange_user_has_coin_pro(p_owner)) then return 'forbidden'; end if;
 result:=public.set_event_radar_preferences_v2(p_owner,p_asset,p_releases,p_corrections,p_minimum,p_quiet_from,p_quiet_to,p_revision,p_security,p_incidents);
 if result='ok' then update public.event_radar_alert_settings set factor_alerts=p_factors where user_id=p_owner and asset_id=p_asset; end if;
 return result;
end $$;
revoke all on function public.set_event_radar_preferences_v3(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.set_event_radar_preferences_v3(uuid,text,boolean,boolean,text,integer,integer,integer,boolean,boolean,boolean) to service_role;
create or replace view public.event_radar_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'factor' then s.factor_alerts and ((r.facts->>'factor'='escrow' and r.facts->>'status' in ('executed','cancelled')) or r.facts->>'factor'='governance') and r.change_kind in ('first','update','correction')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);

create table public.event_factor_snapshots (
 source_id text primary key references public.event_radar_source_catalog(id), external_ids text[] not null, observed_at timestamptz not null
);
alter table public.event_factor_snapshots enable row level security;
revoke all on public.event_factor_snapshots from public,anon,authenticated;
grant select,insert,update on public.event_factor_snapshots to service_role;

alter function public.finish_event_radar_source(text,uuid,jsonb) rename to finish_event_radar_evidence;
create function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare saved boolean;
begin
 saved:=public.finish_event_radar_evidence(p_source,p_lease,p_result);
 if saved and not (p_result ? 'error') and (p_result->>'snapshotComplete')::boolean and
    p_source in ('xrp_escrows','sui_supply','avax_stake','tokenomist_cliffs') then
    insert into public.event_factor_snapshots values(p_source,array(select distinct item->>'externalId' from jsonb_array_elements(p_result->'items') item
      where item->'facts'->>'status' in ('scheduled','plan')),(p_result->>'observed')::timestamptz)
    on conflict(source_id) do update set external_ids=excluded.external_ids,observed_at=excluded.observed_at;
 end if;
 return saved;
end $$;
revoke all on function public.finish_event_radar_source(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_event_radar_source(text,uuid,jsonb) to service_role;

-- Return bounded, source-specific summaries. Detailed evidence uses the existing event UUID and permission checks.
create function public.event_factor_cards(p_sources text[],p_asset text,p_upcoming boolean,p_limit int)
returns table(id uuid,source text,asset text,tag text,facts jsonb,original text,observed timestamptz,updated timestamptz,published timestamptz)
language sql stable security invoker set search_path='' as $$
 with latest as (
   select e.id,e.source_id,e.asset_id,e.external_id,v.*,e.first_seen_at
   from public.event_radar_releases e join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled and c.id=any(p_sources)
   join public.event_radar_assets a on a.id=e.asset_id and a.enabled
   join lateral (select s.* from public.event_radar_release_versions s where s.event_id=e.id order by version desc limit 1) v on true
   where (p_asset is null or e.asset_id=p_asset) and v.facts->>'kind'='factor'
 ), dated as (
   select l.*, case when facts ? 'period' then ((facts->>'period')||'-01')::date::timestamp at time zone 'UTC' else (facts->>'effectiveAt')::timestamptz end target from latest l
 ), ranked as (
   select d.*,row_number() over(partition by source_id order by case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,case when p_upcoming then target end asc,
      case when not p_upcoming then case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end end desc,case when source_id='bls_macro' then facts->>'period' end desc,id) rank from dated d
   where not p_upcoming or ((source_id in ('arb_vesting','atom_gov') or exists(select 1 from public.event_factor_snapshots snap where snap.source_id=d.source_id and d.external_id=any(snap.external_ids))) and facts->>'status' in ('plan','scheduled','voting_period','observed') and
    case when facts ? 'period' then facts->>'period'>=to_char(now() at time zone 'UTC','YYYY-MM') else target>=now() end)
 ) select id,source_id,asset_id,tag,facts,source_url,first_seen_at,source_updated_at,published_at from ranked
 where rank<=greatest(1,least(p_limit,50))
 order by case when p_upcoming then target end,
   case when not p_upcoming and source_id='xrp_escrows' and facts->>'status'='scheduled' then 1 else 0 end,
   case when not p_upcoming then case when version=1 and not coalesce((facts->>'observationOnly')::boolean,false) then published_at else source_updated_at end end desc,
   case when source_id='bls_macro' then facts->>'period' end desc,id
$$;
revoke all on function public.event_factor_cards(text[],text,boolean,int) from public,anon,authenticated;
grant execute on function public.event_factor_cards(text[],text,boolean,int) to service_role;
notify pgrst,'reload schema';
