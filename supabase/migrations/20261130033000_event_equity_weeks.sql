alter table public.event_spot_weeks drop constraint event_spot_weeks_venue_check;
alter table public.event_spot_weeks add check (venue in ('binance','upbit','bithumb','alpaca_iex','alpaca_sip'));

create function public.schedule_event_equity_weeks(p_sources text[],p_venue text)
returns int language plpgsql security invoker set search_path='' as $$
declare added int;
begin
 if p_venue not in ('alpaca_iex','alpaca_sip') or p_venue is null then raise exception 'invalid_equity_venue'; end if;
 insert into public.event_spot_weeks(venue,asset,quote,week_start)
 select distinct p_venue,a.id,'USD',w from public.event_radar_observations o
 join public.event_radar_source_catalog c on c.id=o.source_id and c.enabled and c.id=any(p_sources)
 join public.event_radar_assets a on a.id=any(c.assets) and a.enabled and a.market_scope='stocks'
 cross join lateral generate_series(date_bin(interval '7 days',o.source_at-interval '1 hour',timestamptz '2000-01-03 00:00Z'),
   date_bin(interval '7 days',date_bin(interval '1 hour',o.source_at,timestamptz '2000-01-03 00:00Z')+interval '168 hours'-interval '1 second',timestamptz '2000-01-03 00:00Z'),interval '168 hours') w
 where (o.source_id='filings_'||a.id or o.source_id='earnings_'||a.id) and o.subject='sec:'||c.issuer_cik and o.source_at<=now()
 on conflict do nothing;
 get diagnostics added=row_count;
 return added;
end $$;
revoke all on function public.schedule_event_equity_weeks(text[],text) from public,anon,authenticated;
grant execute on function public.schedule_event_equity_weeks(text[],text) to service_role;
notify pgrst,'reload schema';
