create table public.event_upbit_warning_references (
 event_id uuid not null, version integer not null, prior_id text not null,
 primary key(event_id,version),
 foreign key(event_id,version) references public.event_radar_release_versions(event_id,version) on delete cascade,
 check(prior_id ~ '^([a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}|[1-9][0-9]{0,11})$')
);
alter table public.event_upbit_warning_references enable row level security;
revoke all on public.event_upbit_warning_references from public,anon,authenticated;
grant select,insert on public.event_upbit_warning_references to service_role;

alter function public.store_event_radar_fact(text,jsonb,timestamptz) rename to store_event_radar_before_warning_reference;
create function public.store_event_radar_fact(p_source text,p_item jsonb,p_seen timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare result text;
begin
 result:=public.store_event_radar_before_warning_reference(p_source,p_item,p_seen);
 if p_source='upbit_notices' and p_item ? 'priorWarning' and result in ('first','update','correction','metadata','unchanged') then
   insert into public.event_upbit_warning_references(event_id,version,prior_id)
   select e.id,v.version,p_item->>'priorWarning' from public.event_radar_releases e
   join public.event_radar_release_versions v on v.event_id=e.id
   where e.source_id=p_source and e.external_id=p_item->>'externalId' and e.external_id<>p_item->>'priorWarning'
     and v.facts=p_item->'facts' and v.source_updated_at=(p_item->>'updated')::timestamptz
     and v.facts->>'status' in ('warning_extended','warning_lifted')
   order by v.version desc limit 1 on conflict do nothing;
 end if;
 return result;
end $$;
revoke all on function public.store_event_radar_fact(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_event_radar_fact(text,jsonb,timestamptz) to service_role;
notify pgrst,'reload schema';
