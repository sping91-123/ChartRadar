-- A stock alert is a receipt for a validated issuer filing. Every accession has one stable event.
create function public.record_filing_event(observation public.event_radar_observations, live boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare asset text; eid uuid; f jsonb:=observation.facts; importance text;
begin
 select a.id into asset from public.event_radar_assets a join public.event_radar_source_catalog c on c.id='filings_'||a.id and c.enabled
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
create function public.index_verified_filing() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform public.record_filing_event(new,exists(select 1 from public.event_radar_source_state s where s.id=new.source_id and s.last_success is not null
   and new.source_at between greatest(s.last_success-interval '15 minutes',new.observed_at-interval '1 hour') and new.observed_at));
 return new;
end $$;
create trigger event_stock_filing after insert on public.event_radar_observations for each row
 when (left(new.source_id,8)='filings_' and left(new.source_id,12)<>'filings_etp_') execute function public.index_verified_filing();
do $$ declare obs public.event_radar_observations; begin
 for obs in select distinct on(o.source_id,o.external_id) o.* from public.event_radar_observations o
   where left(o.source_id,8)='filings_' and left(o.source_id,12)<>'filings_etp_' order by o.source_id,o.external_id,o.observed_at
 loop perform public.record_filing_event(obs,false); end loop;
end $$;
revoke all on function public.record_filing_event(public.event_radar_observations,boolean),public.index_verified_filing() from public,anon,authenticated;
grant execute on function public.record_filing_event(public.event_radar_observations,boolean) to service_role;

create function public.event_user_has_stock_access(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u where u.id=p_owner and u.raw_app_meta_data->>'role'='admin')
 or exists(select 1 from public.subscriptions s where s.user_id=p_owner and s.status in ('active','trialing','canceled')
   and s.revoked_at is null and s.current_period_end>now() and (s.market_scope in ('stocks','bundle') or
   coalesce(s.market_scope,'') not in ('stocks','bundle','crypto') and s.plan in ('member','premium','stocks_monthly','stocks_yearly','bundle_monthly','bundle_yearly')))
$$;
alter table public.event_radar_alert_settings add column filing_reports boolean not null default false,add column filing_current boolean not null default false,add column filing_amendments boolean not null default false;
create function public.set_event_filing_preferences(p_owner uuid,p_asset text,p_reports boolean,p_current boolean,p_amendments boolean,p_minimum text,p_quiet_from integer,p_quiet_to integer,p_revision integer)
returns text language plpgsql security definer set search_path='' as $$
declare prior int;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,719));
 if not exists(select 1 from public.event_watchlist w join public.event_radar_assets a on a.id=w.asset_id and a.enabled and a.market_scope='stocks'
   join public.event_radar_source_catalog c on c.id='filings_'||a.id and c.enabled where w.user_id=p_owner and w.asset_id=p_asset)
   or exists(select 1 from public.account_deletion_requests d where d.user_id=p_owner and d.status in ('pending','processing','failed')) then return 'unavailable'; end if;
 if (p_reports or p_current or p_amendments) and not public.event_user_has_stock_access(p_owner) then return 'forbidden'; end if;
 select revision into prior from public.event_radar_alert_settings where user_id=p_owner and asset_id=p_asset;
 if p_revision is distinct from coalesce(prior,0) then return 'conflict'; end if;
 insert into public.event_radar_alert_settings as s(user_id,asset_id,releases,corrections,minimum,quiet_from,quiet_to,filing_reports,filing_current,filing_amendments)
 values(p_owner,p_asset,false,false,p_minimum,p_quiet_from,p_quiet_to,p_reports,p_current,p_amendments)
 on conflict(user_id,asset_id) do update set filing_reports=excluded.filing_reports,filing_current=excluded.filing_current,filing_amendments=excluded.filing_amendments,
   minimum=excluded.minimum,quiet_from=excluded.quiet_from,quiet_to=excluded.quiet_to,changed_at=now(),revision=s.revision+1;
 return 'ok';
end $$;
revoke all on function public.event_user_has_stock_access(uuid),public.set_event_filing_preferences(uuid,text,boolean,boolean,boolean,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.event_user_has_stock_access(uuid),public.set_event_filing_preferences(uuid,text,boolean,boolean,boolean,text,integer,integer,integer) to service_role;

alter view public.event_radar_eligible rename to event_radar_coin_eligible;
create view public.event_radar_eligible with (security_invoker=true) as
 select q.*,'crypto'::text as device_market,'crypto'::text as budget_market from public.event_radar_coin_eligible q
 union all
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,r.facts,r.change_kind,r.published_at,r.live_observation,r.published_at,
   'stocks'::text,'global'::text
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled and a.market_scope='stocks'
 join public.event_radar_releases e on e.asset_id=a.id and e.source_id='filings_'||a.id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id and r.version=1 and r.facts->>'kind'='filing'
 where (case when right(r.tag,2)='/A' then s.filing_amendments when r.tag in ('8-K','6-K') then s.filing_current else s.filing_reports end)
   and (s.minimum='normal' or r.facts->>'importance'='high')
   and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
     or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
   and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
   and public.event_user_has_stock_access(s.user_id);
revoke all on public.event_radar_eligible from public,anon,authenticated;
grant select on public.event_radar_eligible to service_role;

create or replace function public.deliver_event_radar_inbox(p_sources text[],p_owner uuid default null,p_replay uuid default null)
returns int language plpgsql security definer set search_path='' as $$
declare item record; inserted int:=0; budget_day date:=(now() at time zone 'Asia/Seoul')::date; critical boolean; can_push boolean; new_id uuid;
begin
 if p_replay is not null and p_owner is null then raise exception 'replay_requires_owner'; end if;
 for item in select distinct on(q.user_id,q.event_id) q.* from public.event_radar_eligible q
 where q.source_id=any(p_sources) and (p_owner is null or q.user_id=p_owner) and
 (q.event_id=p_replay or p_replay is null and q.live_observation and q.effective_at between greatest(q.changed_at,now()-interval '1 hour') and now())
 and not exists(select 1 from public.event_radar_inbox b where b.user_id=q.user_id and b.event_id=q.event_id and b.version=q.version and b.replay=(p_replay is not null))
 and (exists(select 1 from public.event_radar_inbox prev where prev.user_id=q.user_id and prev.event_id=q.event_id and prev.version<q.version and prev.replay=(p_replay is not null)) or not exists(select 1 from public.news_alert_budgets b where b.user_id=q.user_id and b.market=q.budget_market and b.budget_date=budget_day and
 (b.ordinary_count+b.critical_count>=3 or case when q.facts->>'importance'='high' then b.critical_count>=1 else b.ordinary_count>=2 or b.last_ordinary_claimed_at>now()-interval '6 hours' end)))
 order by q.user_id,q.event_id,(q.facts->>'importance'='high') desc,q.effective_at desc,q.asset_id limit 250
 loop
   perform pg_advisory_xact_lock(hashtextextended(item.user_id::text,719));
   if not exists(select 1 from public.event_radar_eligible q where q.user_id=item.user_id and q.event_id=item.event_id and q.version=item.version and q.asset_id=item.asset_id and q.changed_at=item.changed_at) then continue; end if;
   critical:=item.facts->>'importance'='high';
   insert into public.news_alert_budgets(user_id,market,budget_date) values(item.user_id,item.budget_market,budget_day) on conflict do nothing;
   perform 1 from public.news_alert_budgets where user_id=item.user_id and market=item.budget_market and budget_date=budget_day for update;
   can_push:=exists(select 1 from public.news_alert_budgets where user_id=item.user_id and market=item.budget_market and budget_date=budget_day and ordinary_count+critical_count<3 and
     (critical and critical_count<1 or not critical and ordinary_count<2 and (last_ordinary_claimed_at is null or last_ordinary_claimed_at<=now()-interval '6 hours')));
   if not can_push and not exists(select 1 from public.event_radar_inbox prev where prev.user_id=item.user_id and prev.event_id=item.event_id and prev.version<item.version and prev.replay=(p_replay is not null)) then continue; end if;
   insert into public.event_radar_inbox(user_id,event_id,version,asset_id,replay,push_eligible) values(item.user_id,item.event_id,item.version,item.asset_id,p_replay is not null,can_push) on conflict do nothing returning id into new_id;
   if found then
     inserted:=inserted+1;
     if can_push then update public.news_alert_budgets set ordinary_count=ordinary_count+case when critical then 0 else 1 end,
     critical_count=critical_count+case when critical then 1 else 0 end,last_ordinary_claimed_at=case when critical then last_ordinary_claimed_at else now() end,
     last_critical_claimed_at=case when critical then now() else last_critical_claimed_at end,updated_at=now() where user_id=item.user_id and market=item.budget_market and budget_date=budget_day;
     end if;
   end if;
 end loop;
 return inserted;
end $$;

create or replace function public.claim_event_radar_notice_core(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  setting public.event_radar_alert_settings;
  dest public.push_tokens;
  v public.event_radar_release_versions;
  notice public.event_radar_notices;
  today date := (now() at time zone 'Asia/Seoul')::date;
  local_hour integer := extract(hour from now() at time zone 'Asia/Seoul');
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,719));
  update public.event_radar_notices set status='unknown',failure_code='worker_interrupted'
    where user_id=p_owner and status='requested' and attempt_at<now()-interval '5 minutes';
  if exists(select 1 from public.account_deletion_requests
      where user_id=p_owner and status in ('pending','processing','failed')) then return null; end if;
  select * into dest from public.push_tokens where id=p_token and user_id=p_owner and platform='android' and provider='fcm' and enabled for update;
  if not found then return null; end if;
  select * into notice from public.event_radar_notices where user_id=p_owner and token_id=p_token and status='retry_pending'
    and replay=(p_replay_event is not null) and (p_replay_event is null or event_id=p_replay_event) and retry_at<=now()
    and exists(select 1 from public.event_radar_inbox b join public.event_radar_eligible q on q.user_id=b.user_id and q.asset_id=b.asset_id and (q.event_id,q.version)=(b.event_id,b.version)
      where (b.user_id,b.event_id,b.version,b.replay)=(public.event_radar_notices.user_id,public.event_radar_notices.event_id,public.event_radar_notices.version,public.event_radar_notices.replay)
      and q.device_market=any(dest.markets) and q.changed_at<=b.delivered_at)
    order by retry_at,id limit 1 for update;
  if found then
    update public.event_radar_notices set status='requested',attempt_at=now(),attempts=attempts+1 where id=notice.id returning * into notice;
    select * into strict v from public.event_radar_release_versions where event_id=notice.event_id and version=notice.version;
    return jsonb_build_object('id',notice.id,'bindingTime',floor(extract(epoch from dest.last_registered_at)*1000)::bigint,'attempts',notice.attempts,'receipt',notice.receipt_secret,'event',v.event_id,'asset',(select b.asset_id from public.event_radar_inbox b where (b.user_id,b.event_id,b.version,b.replay)=(notice.user_id,notice.event_id,notice.version,notice.replay)),'tag',v.tag,'published',v.published_at,'kind',v.facts->>'kind','source',(select source_id from public.event_radar_releases where id=v.event_id),'change',v.change_kind);
  end if;
  if p_replay_event is not null then perform public.deliver_event_radar_inbox(array(select id from public.event_radar_source_catalog where enabled),p_owner,p_replay_event); end if;
  select r.* into v from public.event_radar_inbox b join public.event_radar_release_versions r on (r.event_id,r.version)=(b.event_id,b.version)
    where b.user_id=p_owner and b.push_eligible and b.replay=(p_replay_event is not null) and (p_replay_event is null or b.event_id=p_replay_event) and b.delivered_at>=now()-interval '1 hour'
    and exists(select 1 from public.event_radar_eligible q where q.user_id=b.user_id and q.event_id=b.event_id and q.version=b.version and q.asset_id=b.asset_id and q.changed_at<=b.delivered_at and q.device_market=any(dest.markets))
    and not exists(select 1 from public.event_radar_notices n where n.user_id=b.user_id and n.event_id=b.event_id and n.version=b.version and n.replay=b.replay)
    order by (r.facts->>'importance'='high') desc,b.delivered_at desc limit 1;
  if not found then return null; end if;
  insert into public.event_radar_notices(user_id,event_id,version,token_id,replay) values(p_owner,v.event_id,v.version,p_token,p_replay_event is not null)
    returning * into notice;
  return jsonb_build_object('id',notice.id,'bindingTime',floor(extract(epoch from dest.last_registered_at)*1000)::bigint,'attempts',notice.attempts,'receipt',notice.receipt_secret,'event',v.event_id,'asset',(select b.asset_id from public.event_radar_inbox b where (b.user_id,b.event_id,b.version,b.replay)=(notice.user_id,notice.event_id,notice.version,notice.replay)),'tag',v.tag,'published',v.published_at,'kind',v.facts->>'kind','source',(select source_id from public.event_radar_releases where id=v.event_id),
    'change',v.change_kind);
end $$;

create or replace function public.prepare_event_radar_send(p_id uuid,p_owner uuid,p_token uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  active_token text;
  registration timestamptz;
  hour_now integer := extract(hour from now() at time zone 'Asia/Seoul');
begin
  select t.token,t.last_registered_at into active_token,registration from public.event_radar_notices n
  join public.push_tokens t on t.id=n.token_id and t.user_id=n.user_id
  join public.event_radar_release_versions v on v.event_id=n.event_id and v.version=n.version
  join public.event_radar_releases e on e.id=n.event_id
  join public.event_radar_inbox b on (b.user_id,b.event_id,b.version,b.replay)=(n.user_id,n.event_id,n.version,n.replay) and b.push_eligible
  where n.id=p_id and n.user_id=p_owner and n.token_id=p_token and n.status='requested'
    and n.attempt_at>=now()-interval '2 minutes' and t.enabled and t.platform='android' and t.provider='fcm'
    and exists(select 1 from public.event_radar_eligible q where q.user_id=n.user_id and q.event_id=n.event_id and q.version=n.version and q.asset_id=b.asset_id and q.changed_at<=n.claimed_at and q.device_market=any(t.markets) and
      (n.replay or q.effective_at between now()-interval '1 hour' and now()))
  for update of n,t;
  if found then update public.event_radar_notices set requested_at=coalesce(requested_at,now()),
    prepared_token_hash=pg_catalog.sha256(convert_to(active_token,'UTF8')),prepared_registration_at=registration where id=p_id; end if;
  return active_token;
end $$;

create or replace function public.event_radar_dispatch_targets(p_sources text[],p_limit integer)
returns table(owner_id uuid,device_id uuid) language sql stable security definer set search_path='' as $$
 with candidates as (
   select b.user_id,b.delivered_at,coalesce(n.token_id,fresh.id) device from public.event_radar_inbox b
   join public.event_radar_releases e on e.id=b.event_id and e.source_id=any(p_sources)
   join public.event_radar_eligible q on (q.user_id,q.event_id,q.version)=(b.user_id,b.event_id,b.version) and q.asset_id=b.asset_id and q.changed_at<=b.delivered_at
   left join public.event_radar_notices n on (n.user_id,n.event_id,n.version)=(b.user_id,b.event_id,b.version) and not n.replay
   left join lateral(select t.id from public.push_tokens t where t.user_id=b.user_id and t.enabled and t.platform='android' and t.provider='fcm' and q.device_market=any(t.markets)
     and (n.id is null or t.id=n.token_id) order by t.last_registered_at desc,t.id limit 1) fresh on true
   where b.push_eligible and fresh.id is not null and not b.replay and b.delivered_at>=now()-interval '1 hour'
   and q.effective_at between now()-interval '1 hour' and now()
   and (n.id is null or n.status='retry_pending' and n.retry_at<=now())
 ) select user_id,device from candidates group by user_id,device order by min(delivered_at),user_id limit greatest(1,least(p_limit,50))
$$;

notify pgrst,'reload schema';
