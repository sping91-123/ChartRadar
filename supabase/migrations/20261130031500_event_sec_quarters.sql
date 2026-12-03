insert into public.event_radar_source_catalog(id,assets,family,interval_minutes,issuer_cik)
select 'earnings_'||a.id,array[a.id],'reference',360,c.issuer_cik from public.event_radar_assets a
join public.event_radar_source_catalog c on c.id='filings_'||a.id
where a.market_scope='stocks' and a.id not in ('tsm','asml','nvo','tte','bhp');

create function public.validate_event_quarter() returns trigger language plpgsql set search_path='' as $$
declare cik text; f jsonb:=new.facts; numbers jsonb:=f->'values'; base text;
begin
 select c.issuer_cik into strict cik from public.event_radar_source_catalog c where c.id=new.source_id and c.enabled;
 base:='https://www.sec.gov/Archives/edgar/data/'||cik::bigint::text||'/'||replace(new.external_id,'-','')||'/';
 if (new.subject='sec:'||cik and f->>'cik'=cik and f->>'accession'=new.external_id and new.external_id~'^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
   and f->>'form' in ('10-Q','10-K','10-Q/A','10-K/A') and starts_with(new.url,base) and substr(new.url,length(base)+1)~'^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.html?$'
   and f->>'start'~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and f->>'end'~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   and (f->>'end')::date-(f->>'start')::date between 77 and 99 and (f->>'end')::date<=(new.source_at at time zone 'UTC')::date
   and new.source_at<=new.observed_at+interval '5 minutes' and jsonb_typeof(numbers)='object' and numbers<>'{}' and numbers-'eps'-'contractRevenue'='{}'
   and (not numbers ? 'eps' or jsonb_typeof(numbers->'eps')='number') and (not numbers ? 'contractRevenue' or jsonb_typeof(numbers->'contractRevenue')='number')
   and jsonb_typeof(f->'items')='array') is not true then raise exception 'invalid_quarter_evidence'; end if;
 return new;
end $$;
create trigger event_quarter_evidence before insert or update on public.event_radar_observations
 for each row when (left(new.source_id,9)='earnings_') execute function public.validate_event_quarter();
revoke all on function public.validate_event_quarter() from public,anon,authenticated;
notify pgrst,'reload schema';
