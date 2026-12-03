-- Resolve periodic amendments only within one SEC issuer, registration file, form and period.
create index event_periodic_source_reports on public.event_radar_observations(source_id,(facts->>'periodOriginal'),external_id)
 where facts ? 'periodOriginal';
create index event_periodic_original_candidates on public.event_radar_observations(source_id,(facts->>'fileNumber'),(facts->>'reportPeriod'),(facts->>'form'))
 where facts ? 'fileNumber';
create function public.event_filing_series(p_source text,p_accessions text[])
returns table(original text,period text,accession text,form text,posted timestamptz,detected timestamptz,url text)
language sql stable security invoker set search_path='' as $$
 with requested as (
  select distinct o.facts->>'periodOriginal' root from public.event_radar_observations o
  join public.event_radar_source_catalog c on c.id=o.source_id and c.enabled
  join public.event_radar_assets a on a.id=c.assets[1] and a.enabled and a.market_scope='stocks' and c.id='filings_'||a.id
  where o.source_id=p_source and o.external_id=any(p_accessions[1:60]) and o.facts ? 'periodOriginal'
   and o.facts->>'cik'=c.issuer_cik and o.subject='sec:'||c.issuer_cik
 ), roots as (
  select distinct on(o.external_id) o.external_id root,o.facts->>'form' base,o.facts->>'reportPeriod' period,o.facts->>'fileNumber' file,o.source_at first_at
  from requested g join public.event_radar_observations o on o.source_id=p_source and o.external_id=g.root
  where o.facts->>'periodOriginal'=o.external_id and o.facts->>'form' in ('10-K','10-Q','20-F','40-F') and
   o.facts->>'fileNumber' ~ '^[0-9]{3}-[0-9]{4,8}$' and o.facts->>'reportPeriod' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   and not exists(select 1 from public.event_radar_observations other where other.source_id=o.source_id and other.external_id<>o.external_id
    and other.facts ? 'fileNumber' and other.facts->>'fileNumber'=o.facts->>'fileNumber' and other.facts->>'reportPeriod'=o.facts->>'reportPeriod' and other.facts->>'form'=o.facts->>'form')
  order by o.external_id,o.observed_at desc
 ), members as (
  select distinct on(o.external_id) g.root,g.period,o.external_id,o.facts->>'form' form,o.source_at,e.first_seen_at,o.url
  from roots g join public.event_radar_observations o on o.source_id=p_source and o.facts ? 'periodOriginal' and o.facts->>'periodOriginal'=g.root
  join public.event_radar_releases e on (e.source_id,e.external_id)=(o.source_id,o.external_id)
  where o.facts->>'fileNumber'=g.file and o.facts->>'reportPeriod'=g.period and
   (o.external_id=g.root and o.facts->>'form'=g.base or o.source_at>g.first_at and o.facts->>'form'=g.base||'/A')
  order by o.external_id,o.observed_at desc
 ) select m.* from members m where exists(select 1 from members amendment where amendment.root=m.root and amendment.external_id<>m.root)
 order by m.root,m.source_at,m.external_id
$$;
revoke all on function public.event_filing_series(text,text[]) from public,anon,authenticated;
grant execute on function public.event_filing_series(text,text[]) to service_role;
notify pgrst,'reload schema';
