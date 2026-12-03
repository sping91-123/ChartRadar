-- Keep a separate official follow-up on the original spot listing's event and receipt URL.
alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_listing_fact;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
 parent text:=p_item->>'relatedListing'; code text:=p_item->>'externalId'; eid uuid;
 prior public.event_radar_release_versions; first_version public.event_radar_release_versions;
 follow jsonb; facts jsonb; posted timestamptz; modified timestamptz; material text;
begin
 if p_source<>'binance_notices' then return public.store_event_radar_listing_fact(p_source,p_item,p_seen); end if;
 if parent is null then
   if (p_item->'facts') ? 'listingFollowup' then raise exception 'unexpected_listing_followup'; end if;
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(code,3331));
   select v.* into prior from public.event_radar_releases e join public.event_radar_release_versions v on v.event_id=e.id
    where e.source_id=p_source and e.external_id=code order by v.version desc limit 1;
   -- Re-fetching the original article cannot undo an independently published postponement.
   if prior.facts ? 'listingFollowup' and p_item->'facts'->>'status'='spot_listing' then
     if (p_item->>'updated')::timestamptz<=prior.source_updated_at then return 'unchanged'; end if;
     p_item:=jsonb_set(p_item,'{facts}',(p_item->'facts')||jsonb_build_object('listingFollowup',prior.facts->'listingFollowup','importance','high'));
   end if;
   return public.store_event_radar_listing_fact(p_source,p_item,p_seen);
 end if;
 posted:=(p_item->>'published')::timestamptz;
 modified:=(p_item->>'updated')::timestamptz;
 if (parent~'^[0-9a-f]{32}$' and code~'^[0-9a-f]{32}$' and parent<>code
   and p_item->>'url'='https://www.binance.com/en/support/announcement/detail/'||code
   and p_item->'facts'->>'title' like '% Listing Will Be Postponed' and length(p_item->'facts'->>'title') between 1 and 300
   and posted<=modified and modified<=p_seen+interval '5 minutes') is not true then raise exception 'invalid_listing_followup'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(parent,3331));
 select id into strict eid from public.event_radar_releases where source_id=p_source and external_id=parent for update;
 select v.* into strict first_version from public.event_radar_release_versions v where v.event_id=eid and v.facts->>'status'='spot_listing' order by v.version asc limit 1;
 select * into strict prior from public.event_radar_release_versions where event_id=eid order by version desc limit 1;
 if (first_version.published_at<posted and prior.facts->>'status'='spot_listing' and p_item->'assets'=prior.facts->'noticeAssets'
     and jsonb_array_length(p_item->'assets')=1 and exists(select 1 from public.event_radar_source_catalog c
        where c.id=p_source and c.enabled and p_item->'assets'->>0=any(c.assets))) is not true then raise exception 'listing_followup_parent_mismatch'; end if;
 follow:=jsonb_build_object('code',code,'title',p_item->'facts'->>'title','publishedAt',posted,'modifiedAt',modified,'status','postponed');
 if prior.facts->'listingFollowup'=follow or (prior.facts->'listingFollowup'->>'publishedAt')::timestamptz>posted
   or (prior.facts->'listingFollowup'->>'code'=code and (prior.facts->'listingFollowup'->>'modifiedAt')::timestamptz>=modified) then return 'unchanged'; end if;
 material:=case when prior.facts ? 'listingFollowup' then 'metadata' else 'update' end;
 facts:=prior.facts||jsonb_build_object('listingFollowup',follow,'importance','high');
 insert into public.event_radar_release_versions(event_id,version,tag,source_url,published_at,source_updated_at,detected_at,change_kind,live_observation,facts,source_event_at)
 values(eid,prior.version+1,prior.tag,first_version.source_url,first_version.published_at,greatest(prior.source_updated_at,modified),p_seen,material,
   coalesce((p_item->>'live')::boolean,false) and material='update',facts,posted);
 return material;
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;

-- Select the headline belonging to the claimed immutable version.
alter function public.claim_event_radar_notice(uuid,uuid,uuid) rename to claim_event_radar_bound_notice;
create function public.claim_event_radar_notice(p_owner uuid,p_token uuid,p_replay_event uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare notice jsonb; change jsonb;
begin
 notice:=public.claim_event_radar_bound_notice(p_owner,p_token,p_replay_event);
 if notice->>'source'='binance_notices' then
   select v.facts->'listingFollowup' into change from public.event_radar_notices n
    join public.event_radar_release_versions v on (n.event_id,n.version)=(v.event_id,v.version)
    where n.id=(notice->>'id')::uuid and n.user_id=p_owner;
   if change is not null then notice:=notice||jsonb_build_object('tag',left(change->>'title',120),'stage','listing_postponed','followupPublished',change->>'publishedAt'); end if;
 end if;
 return notice;
end $$;
revoke all on function public.claim_event_radar_notice(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_event_radar_notice(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
