create index event_upbit_warning_refs_prior on public.event_upbit_warning_references(prior_id);
create function public.event_upbit_warning_followups(p_event uuid,p_asset text)
returns table(id uuid,stage text,published timestamptz)
language sql stable security invoker set search_path='' as $$
 select e.id,v.facts->>'status',v.published_at
 from public.event_radar_releases p
 join public.event_upbit_warning_references x on x.prior_id=p.external_id
 join public.event_radar_releases e on e.id=x.event_id and e.source_id=p.source_id
 join lateral(select r.version,r.facts,r.published_at from public.event_radar_release_versions r
   where r.event_id=e.id order by r.version desc limit 1) v on v.version=x.version
 where p.id=p_event and p.source_id='upbit_notices' and v.facts->>'status' in ('warning_extended','warning_lifted')
   and exists(select 1 from public.event_radar_links l where l.event_id=e.id and l.asset_id=p_asset)
   and exists(select 1 from public.event_radar_links l where l.event_id=p.id and l.asset_id=p_asset)
 order by v.published_at desc,e.id limit 8
$$;
revoke all on function public.event_upbit_warning_followups(uuid,text) from public,anon,authenticated;
grant execute on function public.event_upbit_warning_followups(uuid,text) to service_role;
notify pgrst,'reload schema';
