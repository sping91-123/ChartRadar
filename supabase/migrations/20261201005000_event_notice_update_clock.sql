-- Use the publisher clock on the exact release version selected for this device.
create or replace function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare notice jsonb; facts jsonb; followup jsonb;
begin
  notice:=public.claim_event_radar_bound_notice(p_owner,p_token,p_replay_event);
  if notice->>'source' in ('upbit_notices','binance_notices','bithumb_notices') then
    select v.facts into facts from public.event_radar_notices n
      join public.event_radar_release_versions v on (v.event_id,v.version)=(n.event_id,n.version)
      where n.id=(notice->>'id')::uuid and n.user_id=p_owner;
    if notice->>'change' in ('update','correction') and jsonb_typeof(facts->'noticeModifiedAt')='string' then
      notice:=notice||jsonb_build_object('noticeModifiedAt',facts->>'noticeModifiedAt');
    end if;
    followup:=facts->'listingFollowup';
    if notice->>'source'='binance_notices' and jsonb_typeof(followup)='object' then
      notice:=notice||jsonb_build_object('tag',left(followup->>'title',120),'stage','listing_postponed','followupPublished',followup->>'publishedAt');
    end if;
  end if;
  return notice;
end $$;
revoke all on function public.claim_event_radar_notice(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_event_radar_notice(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
