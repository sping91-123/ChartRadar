-- Reuse the verified issuer CIK and stock identity from the existing SEC filing source.
insert into public.event_radar_source_catalog(id,assets,family,interval_minutes,issuer_cik)
select 'ownership_'||a.id,array[a.id],'reference',15,c.issuer_cik
from public.event_radar_assets a join public.event_radar_source_catalog c on c.id='filings_'||a.id
where a.market_scope='stocks' and a.id in ('amzn','meta','mu','nflx','stock-coin','stock-hood','stock-pltr','stock-stx');
