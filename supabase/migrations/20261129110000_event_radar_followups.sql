-- Keep each announced fact, its asset and its notification budget tied to the same revision.
alter table public.event_radar_inbox add column push_eligible boolean not null default true;

create or replace function public.event_radar_feed_v2(p_asset text,p_limit integer,p_event uuid,p_details boolean,p_sources text[])
returns jsonb language sql stable security invoker set search_path='' as $$
with released as (
 select e.id,e.first_seen_at,e.source_id,v.*,m.change_kind as material_change,case when m.change_kind='first' and m.facts->>'kind'<>'incident' then m.published_at else coalesce(m.source_event_at,m.published_at) end as activity_at from public.event_radar_releases e
 join public.event_radar_source_catalog s on s.id=e.source_id and s.enabled and s.id=any(p_sources)
 join lateral(select * from public.event_radar_release_versions where event_id=e.id order by version desc limit 1) v on true
 join lateral(select * from public.event_radar_release_versions where event_id=e.id and change_kind<>'metadata' order by version desc limit 1) m on true
 where (p_event is null or e.id=p_event) and exists(select 1 from public.event_radar_links l join public.event_radar_assets a on a.id=l.asset_id and a.enabled where l.event_id=e.id and (l.asset_id=p_asset or (p_event is not null and p_asset is null)))
 order by activity_at desc,e.id limit greatest(1,least(p_limit,50))
), selected as (select coalesce(p_asset,(select l.asset_id from released r join public.event_radar_links l on l.event_id=r.id join public.event_radar_assets a on a.id=l.asset_id and a.enabled order by l.asset_id limit 1)) asset),
windows as (
 select distinct on(w.start_at) w.* from public.event_radar_pool_windows w join selected x on x.asset=w.asset_id
 join public.event_radar_source_catalog s on s.id='midgard_'||w.asset_id and s.enabled and s.id=any(p_sources)
 where w.aggregated_until>=w.end_at order by w.start_at desc,w.observed_at desc limit 2
)
select jsonb_build_object('selectedAsset',(select asset from selected),'releases',coalesce((select jsonb_agg(jsonb_build_object(
 'id',r.id,'source',r.source_id,'tag',r.tag,'sourceUrl',r.source_url,'publishedAt',r.published_at,'firstSeenAt',r.first_seen_at,
 'activityAt',r.activity_at,'materialChange',r.material_change,'hadCorrection',exists(select 1 from public.event_radar_release_versions rev where rev.event_id=r.id and rev.change_kind='correction'),'sourceUpdatedAt',r.source_updated_at,'revision',r.version,'change',r.change_kind,'facts',r.facts,
 'assets',(select jsonb_agg(l.asset_id order by l.asset_id) from public.event_radar_links l join public.event_radar_assets a on a.id=l.asset_id and a.enabled where l.event_id=r.id),
 'citations',coalesce((select jsonb_agg(jsonb_build_object('url',c.url,'firstSeenAt',c.first_seen_at)) from public.event_radar_citations c
 join public.event_radar_source_catalog cat on cat.id='geth_citations' and cat.enabled and cat.id=any(p_sources)
 where r.source_id='geth_security' and c.original_url=r.source_url),'[]'::jsonb),
 'analysis',(select jsonb_build_object('state',j.mode,'result',j.result,'completedAt',j.completed_at,'model',j.model) from public.event_radar_analysis j where j.event_id=r.id and j.version=r.version),
 'history',coalesce((select jsonb_agg(jsonb_build_object('tag',h.tag,'change',h.change_kind,'detectedAt',h.detected_at,'publishedAt',h.published_at,'sourceUpdatedAt',h.source_updated_at,'facts',h.facts-'timeline') order by h.version desc)
 from public.event_radar_release_versions h where h.event_id=r.id and (p_details or h.change_kind in ('correction','tag_changed') or exists (
   select 1 from public.event_radar_release_versions k where k.event_id=h.event_id and k.version=h.version+1 and k.change_kind in ('correction','tag_changed')))),'[]'::jsonb))
 order by r.activity_at desc,r.id) from released r),'[]'::jsonb),
 'window',(select jsonb_build_object('start',w.start_at,'end',w.end_at,'fetchedAt',w.observed_at,'runePerAsset',w.rune_per_asset::text,'nativeVolumeRune',w.native_volume_rune::text,
 'changePercent',case when p_details then (select round((w.rune_per_asset/p.rune_per_asset-1)*100,6) from windows p where p.end_at=w.start_at) end) from windows w order by w.start_at desc limit 1),
 'funding',(select jsonb_build_object('ticker',o.facts->>'ticker','rate',o.facts->>'rate','height',o.facts->>'height','at',o.source_at,'observed',o.observed_at) from public.event_radar_observations o
 join selected x on x.asset=o.subject join public.event_radar_source_catalog s on s.id=o.source_id and s.enabled and s.id=any(p_sources)
 where o.source_id='dydx_funding' order by o.source_at desc,o.observed_at desc limit 1),
 'positioning',(select jsonb_build_object('date',o.report_date,'observed',o.observed_at,'contracts',o.contracts,'change',o.weekly_change) from public.event_radar_oi o
 join selected x on x.asset=o.asset_id join public.event_radar_source_catalog s on s.id='cftc_tff' and s.enabled and s.id=any(p_sources) order by o.report_date desc,o.observed_at desc limit 1),
 'sources',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'ok',coalesce(s.ok,false),'lastSuccess',s.last_success,'lastAttempt',s.last_attempt,'minutes',c.interval_minutes,'historyGap',exists(select 1 from public.event_radar_source_runs r where r.source_id=c.id and r.gap_from is not null)) order by c.id)
 from public.event_radar_source_catalog c join selected x on x.asset=any(c.assets) left join public.event_radar_source_state s on s.id=c.id where c.enabled and c.id=any(p_sources)),'[]'::jsonb))
$$;

create or replace function public.finish_event_radar_analysis(p_id uuid,p_version integer,p_lease uuid,p_model text,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_result is not null and (jsonb_typeof(p_result)<>'object' or (p_result-array['impact','basis','counter'])<>'{}'::jsonb or
 coalesce(p_result->>'impact','') not in ('positive','negative','mixed','pending') or coalesce(p_result->>'basis','') not in ('published_release','security_review','service_disruption','service_recovery','incident_review','withdrawal') or
 p_result->>'counter' is distinct from 'price_causality_unknown') then raise exception 'invalid_analysis'; end if;
 if p_result is not null and exists(select 1 from public.event_radar_release_versions v where v.event_id=p_id and v.version=p_version and v.facts->>'status'='postmortem') and
   (p_result->>'basis'<>'incident_review' or p_result->>'impact'<>'pending') then raise exception 'invalid_analysis'; end if;
 update public.event_radar_analysis set mode=case when p_result is null then 'failed' else 'done' end,result=p_result,model=left(p_model,100),
 completed_at=case when p_result is not null then now() end,retry_at=now()+interval '10 minutes',lease=null
 where event_id=p_id and version=p_version and lease=p_lease and mode='working' and retry_at>now();
 return found;
end $$;

update public.event_radar_analysis j set mode='failed',attempts=0,retry_at=now(),lease=null,completed_at=null,model=null,result=null
 from public.event_radar_release_versions v where (v.event_id,v.version)=(j.event_id,j.version) and v.facts->>'status'='postmortem'
 and j.mode='done' and j.result->>'basis' is distinct from 'incident_review';

create or replace function public.claim_event_radar_analysis(p_sources text[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.event_radar_release_versions; job public.event_radar_analysis;
begin
 select r.* into v from public.event_radar_release_versions r join public.event_radar_releases e on e.id=r.event_id
 join public.event_radar_source_catalog s on s.id=e.source_id and s.enabled and s.id=any(p_sources)
 left join public.event_radar_analysis j on (j.event_id,j.version)=(r.event_id,r.version)
 where (j.mode is null or j.mode<>'done' and j.retry_at<=now() and j.attempts<5) and
 not exists(select 1 from public.event_radar_release_versions newer where newer.event_id=r.event_id and newer.version>r.version)
 order by (select case when m.change_kind='first' and m.facts->>'kind'<>'incident' then m.published_at else coalesce(m.source_event_at,m.published_at) end
   from public.event_radar_release_versions m where m.event_id=r.event_id and m.change_kind<>'metadata' order by m.version desc limit 1) desc,r.event_id limit 1 for update of r skip locked;
 if not found then return null; end if;
 insert into public.event_radar_analysis as j(event_id,version,mode,attempts,lease,retry_at) values(v.event_id,v.version,'working',1,gen_random_uuid(),now()+interval '3 minutes')
 on conflict(event_id,version) do update set mode='working',attempts=j.attempts+1,lease=gen_random_uuid(),retry_at=now()+interval '3 minutes' returning * into job;
 return jsonb_build_object('id',v.event_id,'revision',v.version,'lease',job.lease,'url',v.source_url,'facts',v.facts-'timeline','published',v.published_at,'tag',v.tag);
end $$;

create or replace view public.event_radar_eligible with (security_invoker=true) as
 select s.user_id,s.asset_id,s.changed_at,e.source_id,r.event_id,r.version,r.tag,jsonb_set(r.facts,'{importance}',to_jsonb((case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)::text)) as facts,r.change_kind,r.published_at,r.live_observation,
 case when r.change_kind='first' then r.published_at else coalesce(r.source_event_at,r.source_updated_at) end as effective_at
 from public.event_radar_alert_settings s join public.event_radar_assets a on a.id=s.asset_id and a.enabled
 join public.event_radar_links l on l.asset_id=s.asset_id join public.event_radar_releases e on e.id=l.event_id
 join public.event_radar_source_catalog c on c.id=e.source_id and c.enabled
 join public.event_radar_release_versions r on r.event_id=e.id
 where (s.minimum='normal' or (case when r.facts->>'kind'='incident' and r.facts->'timeline'->-1 ? 'highAssets' and not ((r.facts->'timeline'->-1->'highAssets') ? s.asset_id) then 'normal' else r.facts->>'importance' end)='high' or r.change_kind in ('update','correction','tag_changed') and exists(select 1 from public.event_radar_inbox prev where prev.user_id=s.user_id and prev.event_id=r.event_id and prev.asset_id=s.asset_id and prev.version<r.version and not prev.replay))
 and case r.facts->>'kind' when 'release' then (s.releases and r.change_kind='first' or s.corrections and r.change_kind='tag_changed')
 when 'advisory' then s.security_advisories and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction')
 when 'incident' then s.exchange_incidents and (r.facts->'timeline'->-1->'assets') ? s.asset_id and (r.change_kind in ('first','update') or s.corrections and r.change_kind='correction') else false end
 and (s.quiet_from is null or (s.quiet_from<s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') not between s.quiet_from and s.quiet_to-1)
 or (s.quiet_from>s.quiet_to and extract(hour from now() at time zone 'Asia/Seoul') between s.quiet_to and s.quiet_from-1))
 and not exists(select 1 from public.event_radar_release_versions n where n.event_id=r.event_id and n.version>r.version and n.change_kind<>'metadata')
 and not exists(select 1 from public.account_deletion_requests d where d.user_id=s.user_id and d.status in ('pending','processing','failed'))
 and public.exchange_user_has_coin_pro(s.user_id);

create or replace function public.deliver_event_radar_inbox(p_sources text[],p_owner uuid default null,p_replay uuid default null)
returns int language plpgsql security definer set search_path='' as $$
declare item record; inserted int:=0; budget_day date:=(now() at time zone 'Asia/Seoul')::date; critical boolean; can_push boolean; new_id uuid;
begin
 if p_replay is not null and p_owner is null then raise exception 'replay_requires_owner'; end if;
 for item in select distinct on(q.user_id,q.event_id) q.* from public.event_radar_eligible q
 where q.source_id=any(p_sources) and (p_owner is null or q.user_id=p_owner) and
 (q.event_id=p_replay or p_replay is null and q.live_observation and q.effective_at between greatest(q.changed_at,now()-interval '1 hour') and now())
 and not exists(select 1 from public.event_radar_inbox b where b.user_id=q.user_id and b.event_id=q.event_id and b.version=q.version and b.replay=(p_replay is not null))
 and (exists(select 1 from public.event_radar_inbox prev where prev.user_id=q.user_id and prev.event_id=q.event_id and prev.version<q.version and prev.replay=(p_replay is not null)) or not exists(select 1 from public.news_alert_budgets b where b.user_id=q.user_id and b.market='crypto' and b.budget_date=budget_day and
 (b.ordinary_count+b.critical_count>=3 or case when q.facts->>'importance'='high' then b.critical_count>=1 else b.ordinary_count>=2 or b.last_ordinary_claimed_at>now()-interval '6 hours' end)))
 order by q.user_id,q.event_id,(q.facts->>'importance'='high') desc,q.effective_at desc,q.asset_id limit 250
 loop
   perform pg_advisory_xact_lock(hashtextextended(item.user_id::text,719));
   if not exists(select 1 from public.event_radar_eligible q where q.user_id=item.user_id and q.event_id=item.event_id and q.version=item.version and q.asset_id=item.asset_id and q.changed_at=item.changed_at) then continue; end if;
   critical:=item.facts->>'importance'='high';
   insert into public.news_alert_budgets(user_id,market,budget_date) values(item.user_id,'crypto',budget_day) on conflict do nothing;
   perform 1 from public.news_alert_budgets where user_id=item.user_id and market='crypto' and budget_date=budget_day for update;
   can_push:=exists(select 1 from public.news_alert_budgets where user_id=item.user_id and market='crypto' and budget_date=budget_day and ordinary_count+critical_count<3 and
     (critical and critical_count<1 or not critical and ordinary_count<2 and (last_ordinary_claimed_at is null or last_ordinary_claimed_at<=now()-interval '6 hours')));
   if not can_push and not exists(select 1 from public.event_radar_inbox prev where prev.user_id=item.user_id and prev.event_id=item.event_id and prev.version<item.version and prev.replay=(p_replay is not null)) then continue; end if;
   insert into public.event_radar_inbox(user_id,event_id,version,asset_id,replay,push_eligible) values(item.user_id,item.event_id,item.version,item.asset_id,p_replay is not null,can_push) on conflict do nothing returning id into new_id;
   if found then
     inserted:=inserted+1;
     if can_push then update public.news_alert_budgets set ordinary_count=ordinary_count+case when critical then 0 else 1 end,
     critical_count=critical_count+case when critical then 1 else 0 end,last_ordinary_claimed_at=case when critical then last_ordinary_claimed_at else now() end,
     last_critical_claimed_at=case when critical then now() else last_critical_claimed_at end,updated_at=now() where user_id=item.user_id and market='crypto' and budget_date=budget_day;
     end if;
   end if;
 end loop;
 return inserted;
end $$;

create or replace function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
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
  if not public.exchange_user_has_coin_pro(p_owner) or exists(select 1 from public.account_deletion_requests
      where user_id=p_owner and status in ('pending','processing','failed')) then return null; end if;
  select * into dest from public.push_tokens where id=p_token and user_id=p_owner and platform='android' and provider='fcm' and enabled and 'crypto'=any(markets) for update;
  if not found then return null; end if;
  select * into notice from public.event_radar_notices where user_id=p_owner and token_id=p_token and status='retry_pending'
    and replay=(p_replay_event is not null) and (p_replay_event is null or event_id=p_replay_event) and retry_at<=now()
    order by retry_at,id limit 1 for update;
  if found then
    update public.event_radar_notices set status='requested',attempt_at=now(),attempts=attempts+1 where id=notice.id returning * into notice;
    select * into strict v from public.event_radar_release_versions where event_id=notice.event_id and version=notice.version;
    return jsonb_build_object('id',notice.id,'bindingTime',floor(extract(epoch from dest.last_registered_at)*1000)::bigint,'attempts',notice.attempts,'receipt',notice.receipt_secret,'event',v.event_id,'asset',(select b.asset_id from public.event_radar_inbox b where (b.user_id,b.event_id,b.version,b.replay)=(notice.user_id,notice.event_id,notice.version,notice.replay)),'tag',v.tag,'published',v.published_at,'kind',v.facts->>'kind','source',(select source_id from public.event_radar_releases where id=v.event_id),'change',v.change_kind);
  end if;
  if p_replay_event is not null then perform public.deliver_event_radar_inbox(array(select id from public.event_radar_source_catalog where enabled),p_owner,p_replay_event); end if;
  select r.* into v from public.event_radar_inbox b join public.event_radar_release_versions r on (r.event_id,r.version)=(b.event_id,b.version)
    where b.user_id=p_owner and b.push_eligible and b.replay=(p_replay_event is not null) and (p_replay_event is null or b.event_id=p_replay_event) and b.delivered_at>=now()-interval '1 hour'
    and exists(select 1 from public.event_radar_eligible q where q.user_id=b.user_id and q.event_id=b.event_id and q.version=b.version and q.asset_id=b.asset_id and q.changed_at<=b.delivered_at)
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
    and n.attempt_at>=now()-interval '2 minutes' and t.enabled and t.platform='android' and t.provider='fcm' and 'crypto'=any(t.markets)
    and exists(select 1 from public.event_radar_eligible q where q.user_id=n.user_id and q.event_id=n.event_id and q.version=n.version and q.asset_id=b.asset_id and q.changed_at<=n.claimed_at and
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
   left join lateral(select t.id from public.push_tokens t where t.user_id=b.user_id and t.enabled and t.platform='android' and t.provider='fcm' and 'crypto'=any(t.markets)
     and (n.id is null or t.id=n.token_id) order by t.last_registered_at desc,t.id limit 1) fresh on true
   where b.push_eligible and fresh.id is not null and not b.replay and b.delivered_at>=now()-interval '1 hour'
   and q.effective_at between now()-interval '1 hour' and now()
   and (n.id is null or n.status='retry_pending' and n.retry_at<=now())
 ) select user_id,device from candidates group by user_id,device order by min(delivered_at),user_id limit greatest(1,least(p_limit,50))
$$;

insert into public.event_radar_source_catalog(id,assets,family,interval_minutes) values
 ('bitcoin_chain','{btc}','reference',10),('xstocks_nvda','{}','reference',360);

create or replace function public.claim_event_radar_source(p_source text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  claimed public.event_radar_source_state;
begin
  if not exists(select 1 from public.event_radar_source_catalog where id=p_source and enabled) then raise exception 'unknown source'; end if;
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

create or replace function public.finish_event_radar_source(p_source text,p_lease uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb; family_name text; poll_minutes int; prior_oi public.event_radar_oi;
  conflict_seen boolean := false; started timestamptz;
begin
  select last_attempt into started from public.event_radar_source_state where id=p_source and lease_id=p_lease and lease_until>now() for update;
  if not found then return false; end if;
  if p_result->>'error' is not null then
    insert into public.event_radar_source_runs(source_id,started_at,finished_at,status,item_count) values(p_source,started,clock_timestamp(),left(p_result->>'error',80),0);
    update public.event_radar_source_state set ok=false,error_code=left(p_result->>'error',80),
      next_attempt_at=(p_result->>'retryAt')::timestamptz,lease_id=null,lease_until=null where id=p_source;
    return true;
  end if;
  select family,interval_minutes into strict family_name,poll_minutes from public.event_radar_source_catalog where id=p_source and enabled;
  for item in select value from jsonb_array_elements(p_result->'items') loop
    if family_name='event' then
      if public.store_event_radar_fact(p_source,item,(p_result->>'observed')::timestamptz) = 'conflict' then conflict_seen := true; end if;
    elsif family_name='pool' then perform public.store_event_pool_for_asset(case p_source when 'midgard_btc' then 'btc' when 'midgard_eth' then 'eth' end,item);
    elsif family_name='citation' then
      if item->>'id' !~ '^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$' or item->>'url' is distinct from 'https://github.com/advisories/'||(item->>'id')
        or (item->>'original' is not null and item->>'original' is distinct from 'https://github.com/ethereum/go-ethereum/security/advisories/'||(item->>'id')) then raise exception 'invalid_citation'; end if;
      insert into public.event_radar_citations(external_id,url,original_url,first_seen_at) values(item->>'id',item->>'url',item->>'original',(p_result->>'observed')::timestamptz)
      on conflict(external_id) do update set original_url=excluded.original_url where public.event_radar_citations.original_url is distinct from excluded.original_url;
    elsif family_name='reference' then
      if (p_source='bitcoin_chain' and (item->>'subject' is distinct from 'btc' or item->>'id' !~ '^[0-9a-f]{64}$' or item->>'url' is distinct from 'https://mempool.space/tx/'||(item->>'id') or (item->'facts'->>'hash') is distinct from item->>'id')) or
        (p_source='xstocks_nvda' and (item->>'subject' is distinct from 'xstocks:CH1436219195' or item->>'url' not in ('https://api.xstocks.fi/api/v2/public/assets/NVDAx','https://api.xstocks.fi/api/v2/public/corporate-actions/history?symbol=NVDAx&page=1&pageSize=25','https://api.xstocks.fi/api/v2/public/corporate-actions/upcoming?symbol=NVDAx&page=1&pageSize=25'))) or (p_source='dydx_funding' and ((item->>'subject') not in ('btc','eth') or item->>'url' is distinct from 'https://indexer.dydx.trade/v4/historicalFunding/'||upper(item->>'subject')||'-USD?limit=2')) or (p_source='sec_nvda' and (item->>'subject'<>'sec:0001045810' or item->>'url' !~ '^https://www\.sec\.gov/Archives/edgar/data/1045810/'))
        or (p_source='midgard_actions' and (item->>'subject'<>'btc' or item->>'url' !~ '^https://mempool\.space/tx/[a-f0-9]{64}$'))
        then raise exception 'invalid_reference'; end if;
      insert into public.event_radar_observations(source_id,external_id,subject,source_at,observed_at,url,facts)
        values(p_source,item->>'id',item->>'subject',(item->>'at')::timestamptz,(p_result->>'observed')::timestamptz,item->>'url',item->'facts')
        on conflict(source_id,external_id,facts) do nothing;
    elsif family_name='oi' then
      select * into prior_oi from public.event_radar_oi where asset_id=item->>'asset' and report_date=(item->>'date')::date order by observed_at desc limit 1;
      if prior_oi.asset_id is null or (prior_oi.contracts,prior_oi.weekly_change) is distinct from ((item->>'contracts')::bigint,(item->>'change')::bigint) then
        insert into public.event_radar_oi values(item->>'asset',(item->>'date')::date,(p_result->>'observed')::timestamptz,(item->>'contracts')::bigint,(item->>'change')::bigint);
      end if;
    end if;
  end loop;
  insert into public.event_radar_source_runs(source_id,started_at,finished_at,status,item_count,gap_from,gap_until)
    values(p_source,started,clock_timestamp(),case when conflict_seen then 'source_conflict' when (p_result->>'gap')::boolean then 'partial' else 'stored' end,
    jsonb_array_length(coalesce(p_result->'items','[]')),(p_result->>'gapFrom')::timestamptz,(p_result->>'gapUntil')::timestamptz);
  update public.event_radar_source_state set ok=not (conflict_seen or coalesce((p_result->>'gap')::boolean,false)),last_success=now(),
    error_code=case when conflict_seen then 'source_conflict' when (p_result->>'gap')::boolean
      then case when p_source='bitcoin_core' then 'history_gap' else 'window_gap' end end,
    next_attempt_at=coalesce((p_result->>'retryAt')::timestamptz,last_attempt + make_interval(mins=>poll_minutes)),
    cursor_page=coalesce((p_result->>'page')::integer,cursor_page),
    page_etag=case when p_result ? 'etag' then p_result->>'etag' else page_etag end,
    covered_until=coalesce((p_result->>'coveredUntil')::timestamptz,covered_until),lease_id=null,lease_until=null where id=p_source;
  return true;
end
$$;

create or replace function public.defer_event_radar_notice(p_id uuid,p_seconds integer)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.event_radar_notices set status='retry_pending',failure_code='provider_retryable',retry_at=now()+make_interval(secs=>greatest(p_seconds,60))
    where id=p_id and status='requested' and attempts<3 and (replay or claimed_at+interval '1 hour'>now()+make_interval(secs=>greatest(p_seconds,60))) and p_seconds between 0 and 86400;
  return found;
end $$;
