-- A settings refresh is not a new device binding. Keep last_registered_at as the heartbeat.
alter table public.push_tokens add column radar_bound_at timestamptz;
create function public.track_event_device_binding()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
   new.radar_bound_at:=new.last_registered_at;
 elsif (old.user_id,old.enabled,old.token) is distinct from (new.user_id,new.enabled,new.token) then
   new.radar_bound_at:=greatest(clock_timestamp(),coalesce(old.radar_bound_at,old.last_registered_at)+interval '1 millisecond');
 else
   new.radar_bound_at:=coalesce(old.radar_bound_at,old.last_registered_at);
 end if;
 return new;
end $$;
revoke all on function public.track_event_device_binding() from public,anon,authenticated;
create trigger event_device_binding before insert or update on public.push_tokens
for each row execute function public.track_event_device_binding();

create or replace function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare notice jsonb; headline text; market_list jsonb; stage text; bound_at timestamptz;
begin
 notice:=public.claim_event_radar_notice_core(p_owner,p_token,p_replay_event);
 if notice is null then return null; end if;
 select coalesce(t.radar_bound_at,t.last_registered_at) into strict bound_at from public.push_tokens t where t.id=p_token and t.user_id=p_owner and t.enabled;
 notice:=jsonb_set(notice,'{bindingTime}',to_jsonb(floor(extract(epoch from bound_at)*1000)::bigint));
 if notice->>'source' in ('upbit_notices','binance_notices','bithumb_notices') then
   select left(v.facts->>'title',120),v.facts->'noticeMarkets'->(notice->>'asset'),v.facts->>'status' into strict headline,market_list,stage from public.event_radar_notices n
   join public.event_radar_release_versions v on (v.event_id,v.version)=(n.event_id,n.version)
   where n.id=(notice->>'id')::uuid and n.user_id=p_owner;
   notice:=notice||jsonb_build_object('tag',headline,'stage',stage,'markets',market_list);
 end if;
 return notice;
end $$;
notify pgrst,'reload schema';
