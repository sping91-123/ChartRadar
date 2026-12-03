create or replace function public.claim_event_radar_notice_core(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  -- Only the published dispatcher sets this transaction-local scope. Development replays keep their original path.
  allowed text[] := string_to_array(nullif(current_setting('chartradar.push_sources',true),''),',');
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
      and (allowed is null or exists(select 1 from public.event_radar_releases e where e.id=b.event_id and e.source_id=any(allowed)))
      and (b.replay or q.effective_at between now()-interval '1 hour' and now())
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
    and (allowed is null or exists(select 1 from public.event_radar_releases e where e.id=b.event_id and e.source_id=any(allowed)))
    and not exists(select 1 from public.event_radar_notices n where n.user_id=b.user_id and n.event_id=b.event_id and n.version=b.version and n.replay=b.replay)
    order by (r.facts->>'importance'='high') desc,b.delivered_at desc limit 1;
  if not found then return null; end if;
  insert into public.event_radar_notices(user_id,event_id,version,token_id,replay) values(p_owner,v.event_id,v.version,p_token,p_replay_event is not null)
    returning * into notice;
  return jsonb_build_object('id',notice.id,'bindingTime',floor(extract(epoch from dest.last_registered_at)*1000)::bigint,'attempts',notice.attempts,'receipt',notice.receipt_secret,'event',v.event_id,'asset',(select b.asset_id from public.event_radar_inbox b where (b.user_id,b.event_id,b.version,b.replay)=(notice.user_id,notice.event_id,notice.version,notice.replay)),'tag',v.tag,'published',v.published_at,'kind',v.facts->>'kind','source',(select source_id from public.event_radar_releases where id=v.event_id),
    'change',v.change_kind);
end $$;

create or replace function public.claim_published_event_notice(p_owner uuid,p_token uuid,p_sources text[])
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if coalesce(cardinality(p_sources),0)=0 then return null; end if;
  perform set_config('chartradar.push_sources',array_to_string(p_sources,','),true);
  return public.claim_event_radar_notice(p_owner,p_token,null);
end $$;
revoke all on function public.claim_published_event_notice(uuid,uuid,text[]) from public,anon,authenticated;
grant execute on function public.claim_published_event_notice(uuid,uuid,text[]) to service_role;

-- Page from the durable inbox first. Expanding the full eligibility view across every owner
-- before LIMIT caused the first page to exceed the dispatcher RPC timeout at 1,000 owners.
create or replace function public.event_radar_dispatch_targets(p_sources text[],p_limit integer)
returns table(owner_id uuid,device_id uuid) language plpgsql stable security definer set search_path='' as $$
declare
  pending record;
  selected_device uuid;
  devices uuid[] := '{}';
  batch_size integer := greatest(1, least(coalesce(p_limit,50),50));
begin
  for pending in
    select b.user_id,b.event_id,b.asset_id,b.version,b.delivered_at,n.token_id
    from public.event_radar_inbox b
    join public.event_radar_releases e on e.id=b.event_id and e.source_id=any(p_sources)
    left join public.event_radar_notices n on n.user_id=b.user_id and n.event_id=b.event_id and n.version=b.version and not n.replay
    where b.push_eligible and not b.replay and b.delivered_at>=now()-interval '1 hour'
      and (n.id is null or (n.status='retry_pending' and n.retry_at<=now()))
      and exists(select 1 from public.push_tokens t where t.user_id=b.user_id and t.enabled and t.platform='android' and t.provider='fcm')
    order by b.delivered_at,b.user_id,b.event_id,b.version
  loop
    select t.id into selected_device
    from public.push_tokens t
    where t.user_id=pending.user_id and t.enabled and t.platform='android' and t.provider='fcm'
      and (pending.token_id is null or t.id=pending.token_id)
      and exists(select 1 from public.event_radar_eligible q
        where q.user_id=pending.user_id and q.event_id=pending.event_id and q.asset_id=pending.asset_id
          and q.version=pending.version and q.changed_at<=pending.delivered_at and q.device_market=any(t.markets)
          and q.effective_at between now()-interval '1 hour' and now())
    order by t.last_registered_at desc,t.id limit 1;
    if selected_device is not null and not (selected_device=any(devices)) then
      owner_id:=pending.user_id;
      device_id:=selected_device;
      return next;
      devices:=array_append(devices,selected_device);
      exit when cardinality(devices)>=batch_size;
    end if;
  end loop;
end $$;
revoke all on function public.event_radar_dispatch_targets(text[],integer) from public,anon,authenticated;
grant execute on function public.event_radar_dispatch_targets(text[],integer) to service_role;

notify pgrst,'reload schema';
