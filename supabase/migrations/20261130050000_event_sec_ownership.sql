-- Verified Table I common-share purchases and sales. Separate opt-in from corporate filings.
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes,issuer_cik)
select 'ownership_'||a.id,array[a.id],'reference',15,c.issuer_cik
from public.event_radar_assets a join public.event_radar_source_catalog c on c.id='filings_'||a.id
where a.market_scope='stocks' and a.id in ('msft','aapl','nvda','amd','tsla','intc','qcom','avgo');

create function public.validate_event_ownership() returns trigger language plpgsql set search_path='' as $$
declare cik text; base text; f jsonb:=new.facts; t jsonb;
begin
 select issuer_cik into strict cik from public.event_radar_source_catalog where id=new.source_id and enabled;
 base:='https://www.sec.gov/Archives/edgar/data/'||cik::bigint||'/'||replace(new.external_id,'-','')||'/';
 if (new.subject='sec:'||cik and f->>'cik'=cik and f->>'accession'=new.external_id and new.external_id~'^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
   and f->>'form' in ('4','4/A') and starts_with(new.url,base) and substr(new.url,length(base)+1)~'^(xslF345X[0-9]{2}/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*\.xml$'
   and new.source_at<=new.observed_at and jsonb_typeof(f->'transactions')='array' and jsonb_array_length(f->'transactions')>0
   and jsonb_typeof(f->'planned')='boolean' and f->'items'='[]'::jsonb
   and f-array['accession','cik','form','items','transactions','planned']='{}'::jsonb) is not true then raise exception 'invalid_ownership_evidence'; end if;
 for t in select value from jsonb_array_elements(f->'transactions') loop
   if (t-array['code','date','shares']='{}'::jsonb and t->>'code' in ('P','S') and t->>'date'~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     and (t->>'date')::date<=(new.source_at at time zone 'UTC')::date and jsonb_typeof(t->'shares')='string'
     and t->>'shares'~'^[0-9]{1,22}(\.[0-9]{1,8})?$' and (t->>'shares')::numeric>0) is not true then raise exception 'invalid_ownership_trade'; end if;
 end loop;
 return new;
end $$;
create trigger event_ownership_evidence before insert or update on public.event_radar_observations
 for each row when (left(new.source_id,10)='ownership_') execute function public.validate_event_ownership();
revoke all on function public.validate_event_ownership() from public,anon,authenticated;

create or replace function public.record_filing_event(observation public.event_radar_observations, live boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare asset text; eid uuid; f jsonb:=observation.facts; importance text;
begin
 select a.id into asset from public.event_radar_assets a join public.event_radar_source_catalog c on c.id in ('filings_'||a.id,'ownership_'||a.id) and c.enabled
 where a.market_scope='stocks' and a.enabled and c.id=observation.source_id and c.issuer_cik=f->>'cik'
   and f->>'accession'=observation.external_id and observation.subject='sec:'||c.issuer_cik;
 if not found then return; end if;
 insert into public.event_radar_releases(source_id,external_id,asset_id,first_seen_at)
 values(observation.source_id,observation.external_id,asset,observation.observed_at)
 on conflict(source_id,external_id) do nothing returning id into eid;
 if eid is null then return; end if;
 importance:=case when f->>'form' in ('8-K','8-K/A') and (f->'items') ?| array['1.03','3.01','4.02'] then 'high' else 'normal' end;
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,1,f->>'form',observation.url,observation.source_at,observation.source_at,observation.observed_at,'first',live,
   jsonb_build_object('kind','filing','importance',importance,'disclosure',jsonb_build_object('issuer',upper(asset),'form',f->>'form','accession',observation.external_id,'items',f->'items')),observation.source_at);
end $$;

create trigger event_stock_ownership after insert on public.event_radar_observations for each row
 when (left(new.source_id,10)='ownership_') execute function public.index_verified_filing();

alter table public.event_radar_alert_settings add column filing_ownership boolean not null default false;
create function public.set_event_stock_preferences(p_owner uuid,p_asset text,p_reports boolean,p_current boolean,p_amendments boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer,p_ownership boolean)
returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if p_ownership and (not public.event_user_has_stock_access(p_owner) or not exists(select 1 from public.event_radar_source_catalog where id='ownership_'||p_asset and enabled)) then return 'forbidden'; end if;
 result:=public.set_event_filing_preferences(p_owner,p_asset,p_reports,p_current,p_amendments,p_minimum,p_quiet_from,p_quiet_to,p_revision);
 if result='ok' and p_ownership is not null then
   update public.event_radar_alert_settings set filing_ownership=p_ownership where user_id=p_owner and asset_id=p_asset;
 end if;
 return result;
end $$;
revoke all on function public.set_event_stock_preferences(uuid,text,boolean,boolean,boolean,text,integer,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public.set_event_stock_preferences(uuid,text,boolean,boolean,boolean,text,integer,integer,integer,boolean) to service_role;

create or replace view public.event_radar_eligible with (security_invoker=true) as
 select q.*,'crypto'::text as device_market,'crypto'::text as budget_market from public.event_radar_coin_eligible q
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

create or replace function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled) then raise exception 'unknown source'; end if;
  if exists(select 1 from public.event_radar_source_state paused
    where paused.error_code in ('http_403','http_429') and paused.next_attempt_at>now()
    and ((left(p_source,8)='filings_' or left(p_source,9)='earnings_' or left(p_source,10)='ownership_' or p_source='sec_nvda')
      and (left(paused.id,8)='filings_' or left(paused.id,9)='earnings_' or left(paused.id,10)='ownership_' or paused.id='sec_nvda')
    or (p_source like 'project!_%' escape '!' or p_source in ('bitcoin_core','geth_releases','geth_security','geth_citations'))
      and (paused.id like 'project!_%' escape '!' or paused.id in ('bitcoin_core','geth_releases','geth_security','geth_citations'))))
    then return null; end if;
  insert into public.event_radar_source_state as s (id,last_attempt,ok,lease_id,lease_until)
    values (p_source,now(),false,gen_random_uuid(),now()+interval '2 minutes')
  on conflict(id) do update set last_attempt=now(),lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
    where (s.lease_until is null or s.lease_until <= now()) and (s.next_attempt_at is null or s.next_attempt_at <= now())
  returning * into claimed;
  if claimed.id is null then return null; end if;
  return jsonb_build_object('lease',claimed.lease_id,'lastSuccess',claimed.last_success,'page',claimed.cursor_page,'etag',claimed.page_etag,'coveredUntil',claimed.covered_until,'hashes',case when p_source='bitcoin_chain' then (select coalesce(jsonb_agg(sample.hash),'[]'::jsonb) from (
     select candidates.hash from (select o.facts->>'hash' as hash,max(o.source_at) as latest from public.event_radar_observations o where o.source_id='midgard_actions' group by 1 order by latest desc limit 12) candidates
     left join lateral(select obs.facts,obs.observed_at from public.event_radar_observations obs where obs.source_id='bitcoin_chain' and obs.external_id=candidates.hash order by obs.observed_at desc limit 1) prev on true
     where prev.observed_at is null or (prev.facts->>'confirmations')::bigint<6 or (prev.facts->>'status'='not_found' and (prev.facts->>'retryAfter')::timestamptz<=now()) order by prev.observed_at nulls first,candidates.latest desc limit 2) sample) end);
end
$$;

create or replace function public.schedule_event_equity_weeks(p_sources text[],p_venue text)
returns int language plpgsql security invoker set search_path='' as $$
declare added int;
begin
 if p_venue not in ('alpaca_iex','alpaca_sip') or p_venue is null then raise exception 'invalid_equity_venue'; end if;
 insert into public.event_spot_weeks(venue,asset,quote,week_start)
 select distinct p_venue,a.id,'USD',w from public.event_radar_observations o
 join public.event_radar_source_catalog c on c.id=o.source_id and c.enabled and c.id=any(p_sources)
 join public.event_radar_assets a on a.id=any(c.assets) and a.enabled and a.market_scope='stocks'
 cross join lateral generate_series(date_bin(interval '7 days',o.source_at-interval '1 hour',timestamptz '2000-01-03 00:00Z'),
   date_bin(interval '7 days',date_bin(interval '1 hour',o.source_at,timestamptz '2000-01-03 00:00Z')+interval '168 hours'-interval '1 second',timestamptz '2000-01-03 00:00Z'),interval '168 hours') w
 where (o.source_id='filings_'||a.id or o.source_id='earnings_'||a.id or o.source_id='ownership_'||a.id) and o.subject='sec:'||c.issuer_cik and o.source_at<=now()
 on conflict do nothing;
 get diagnostics added=row_count;
 return added;
end $$;
revoke all on function public.schedule_event_equity_weeks(text[],text) from public,anon,authenticated;
grant execute on function public.schedule_event_equity_weeks(text[],text) to service_role;
notify pgrst,'reload schema';
