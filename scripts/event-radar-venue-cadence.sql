-- psql -v worker_started='2026-11-30 16:23:49+09' -f scripts/event-radar-venue-cadence.sql
-- Compare adjacent poll starts within each period, excluding the restart-spanning interval.
with venue(source_id) as (values ('upbit_notices'),('binance_notices'),('bithumb_notices')),
runs as (
  select r.source_id,r.started_at,r.finished_at,r.status,
         case when r.started_at >= :'worker_started'::timestamptz then 'after' else 'before' end as period
  from public.event_radar_source_runs r join venue using(source_id)
  where r.started_at >= :'worker_started'::timestamptz - interval '3 hours'
), measured as (
  select *,extract(epoch from started_at - lag(started_at) over(partition by source_id,period order by started_at)) as gap
  from runs
)
select v.source_id,p.period,count(m.started_at) as completed_polls,count(m.gap) as intervals,
       round(avg(m.gap),1) as mean_seconds,round(max(m.gap),1) as max_seconds,
       max(m.finished_at) as last_finish,
       (array_agg(m.status order by m.started_at desc))[1] as latest_status
from venue v cross join (values ('before'),('after')) p(period)
left join measured m on m.source_id=v.source_id and m.period=p.period
group by v.source_id,p.period order by v.source_id,p.period desc;
